import { STORAGE_WARN_PCT } from "../config.js";
import { kstNow, kstToday } from "./validate.js";
import { uidOf, ensureOnce, readWithSchemaFallback } from "./db.js";
import { HISTORY_BYTES_EXPR } from "./history.js";
import { sessionPayload } from "./auth.js";

// API 실패 원인 기록 (D1 api_errors, 30일 보관). Pages 로그를 API로 볼 수 없어
// 500뿐 아니라 뉴스처럼 내부에서 잡아 502로 반환하는 실패도 여기에 남긴다.
const apiErrorsReadyByDb = new WeakSet();
let lastApiErrorPruneAt = 0;
export async function recordApiError(db, { root, method = "GET", actor = "사용자", status = null, message, stack = "" }) {
  if (!db) return;
  try {
    await ensureOnce(apiErrorsReadyByDb, db, async () => {
      await db.prepare(`CREATE TABLE IF NOT EXISTS api_errors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        root TEXT, method TEXT, actor TEXT, message TEXT, stack TEXT, status INTEGER)`).run();
      try { await db.prepare("ALTER TABLE api_errors ADD COLUMN status INTEGER").run(); }
      catch { /* 이미 있음 */ }
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_api_errors_created ON api_errors(created_at DESC)").run();
    });
    await db.prepare(
      "INSERT INTO api_errors (root, method, actor, status, message, stack) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(root, method, actor, status,
      String(message).slice(0, 1000),
      String(stack || "").slice(0, 4000)).run();
    const now = Date.now();
    if (now - lastApiErrorPruneAt >= 3600_000) {
      lastApiErrorPruneAt = now;
      await db.prepare(
        "DELETE FROM api_errors WHERE created_at < datetime('now', '-30 days')").run();
    }
  } catch { /* 기록 실패가 응답을 막지 않음 */ }
}

// 같은 에러가 반복될 때 기록이 폭증하지 않게 isolate당 키별 10분에 1번만 남긴다.
// (건수 자체는 req_stats 상태코드 집계가 따로 세므로, 여기서는 원인 종류를 남기는 게 목적)
const API_ERROR_LOG_MAX = 500;
const apiErrorLoggedAt = new Map();
export async function recordApiErrorThrottled(db, entry) {
  const key = `${entry.root}|${entry.status}|${String(entry.message).slice(0, 120)}`;
  const now = Date.now();
  if (now - (apiErrorLoggedAt.get(key) || 0) < 10 * 60 * 1000) return;
  if (apiErrorLoggedAt.size >= API_ERROR_LOG_MAX && !apiErrorLoggedAt.has(key)) {
    apiErrorLoggedAt.delete(apiErrorLoggedAt.keys().next().value);
  }
  apiErrorLoggedAt.set(key, now);
  await recordApiError(db, entry);
}

// 에러 메시지를 원인 종류로 해석한다 (관리 페이지 그룹핑용).
// 반환: { kind: 짧은 원인 이름, cause: 한 줄 해석 }
export function classifyApiError(root, status, message) {
  const m = String(message || "");
  if (root === "client-error" || /null is not|undefined is not|is not a function|Cannot read/i.test(m))
    return { kind: "화면(클라이언트) 오류", cause: "브라우저 JS 예외 — 화면 렌더 경합이나 사라진 엘리먼트 접근 등" };
  if (/all sources failed|rss (403|429|503)|Sorry\.\.\./i.test(m))
    return { kind: "외부 소스 차단·제한", cause: "구글 뉴스 등 외부 RSS가 엣지 요청을 막거나(503/429) 응답하지 않음" };
  if (/timeout|aborted|timed out/i.test(m))
    return { kind: "외부 응답 시간 초과", cause: "외부 API·RSS 응답이 제한 시간 안에 오지 않음" };
  if (/rss \d{3}|HTTP \d{3}|status \d{3}/i.test(m))
    return { kind: "외부 소스 HTTP 오류", cause: "외부 API·RSS가 오류 상태코드를 반환함" };
  if (/no such table|no such column|SQLITE|D1_ERROR|constraint|UNIQUE/i.test(m))
    return { kind: "DB 스키마·쿼리 오류", cause: "D1 테이블/컬럼이 없거나 쿼리·제약 조건이 어긋남" };
  if (/unauthorized|forbidden|session|passkey|인증/i.test(m) || status === 401 || status === 403)
    return { kind: "인증·권한", cause: "로그인 세션 만료나 토큰 권한 범위 밖 요청" };
  if (/not found|찾을 수 없/i.test(m) || status === 404)
    return { kind: "없는 데이터 요청", cause: "삭제됐거나 존재하지 않는 항목을 조회·수정하려 함" };
  if (/필요합니다|유효하지|형식|범위|validation|invalid/i.test(m) || status === 400 || status === 422)
    return { kind: "입력값 검증", cause: "요청 값 누락·형식 오류로 서버가 거부함" };
  if (/fetch failed|network|ECONN|DNS|socket/i.test(m))
    return { kind: "네트워크 오류", cause: "외부 서버 연결 자체가 실패함" };
  if (status >= 500)
    return { kind: "서버 내부 오류", cause: "예상하지 못한 예외가 발생함 (예시 메시지와 스택 확인 필요)" };
  return { kind: "기타 클라이언트 오류", cause: "요청이 거부됐으나 알려진 패턴에 해당하지 않음" };
}

// api_errors 행들을 원인 종류별로 묶어 건수·최근 발생·해석을 만든다.
export function summarizeApiErrors(rows) {
  const groups = new Map();
  for (const row of rows) {
    const { kind, cause } = classifyApiError(row.root, row.status, row.message);
    const key = `${row.root || "?"}|${kind}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        root: row.root || "?", kind, cause, count: 0,
        status: row.status ?? null,
        first_at: row.created_at, last_at: row.created_at,
        sample: String(row.message || "").slice(0, 300),
      };
      groups.set(key, g);
    }
    g.count++;
    if (row.created_at < g.first_at) g.first_at = row.created_at;
    if (row.created_at >= g.last_at) {
      g.last_at = row.created_at;
      g.sample = String(row.message || "").slice(0, 300);
      if (row.status != null) g.status = row.status;
    }
  }
  return [...groups.values()].sort((a, b) =>
    b.count - a.count || String(b.last_at).localeCompare(String(a.last_at)));
}


// ============================================================================
// Layer 5: Request Telemetry & Admin Observability
// ============================================================================

const REQ_STATS_DDL = `CREATE TABLE IF NOT EXISTS req_stats (
  day TEXT NOT NULL, hour INTEGER NOT NULL, path_group TEXT NOT NULL,
  method TEXT NOT NULL, status_class TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hour, path_group, method, status_class))`;

const reqStatsReadyByDb = new WeakSet();
export async function ensureReqStats(env) {
  if (!env?.DB) return;
  try {
    await ensureOnce(reqStatsReadyByDb, env.DB, () => env.DB.prepare(REQ_STATS_DDL).run());
  } catch { /* 다음 요청에서 재시도 */ }
}

const D1_USAGE_DDL = `CREATE TABLE IF NOT EXISTS d1_usage (
  day TEXT PRIMARY KEY,
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  queries INTEGER NOT NULL DEFAULT 0)`;

const d1UsageReadyByDb = new WeakSet();
export async function ensureD1Usage(env) {
  if (!env?.DB) return;
  try {
    await ensureOnce(d1UsageReadyByDb, env.DB, () => env.DB.prepare(D1_USAGE_DDL).run());
  } catch { /* 다음 요청에서 재시도 */ }
}



// Cloudflare Workers Free 플랜 한도 (공식 문서 기준, 2026-12 확인)
export const CF_LIMITS = {
  workers_requests_day: 100000,
  d1_rows_read_day: 5000000,
  d1_rows_written_day: 100000,
  d1_storage_total_bytes: 5 * 1024 ** 3,
  d1_storage_per_db_bytes: 500 * 1024 ** 2,
  pages_builds_month: 500,
  pages_files_per_site: 20000,
  pages_max_file_bytes: 25 * 1024 ** 2,
  workers_cpu_ms_per_request: 10,
};



// 성능 실측 적재: 성능 탭에 진입할 때마다 1건, 상한 없이 365일 보관.
// 실시간 계측만으로는 개선 추이를 볼 수 없어 DB에 쌓는다 (RULES.md).
export const PERF_RETENTION_DAYS = 365;
// api_ms 정의 버전: 1=관리 통계+핑 합산(구), 2=핑 3회 순차 측정 중앙값(현행).
// 정의가 다른 값은 중앙값·개선치에서 섞지 않는다.
export const PERF_API_DEF = 2;
const PERF_SAMPLES_DDL = `CREATE TABLE IF NOT EXISTS perf_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ttfb_ms INTEGER,
  api_ms INTEGER,
  api_def INTEGER NOT NULL DEFAULT 1,
  db_ms INTEGER,
  stats_ms INTEGER,
  font_bytes INTEGER,
  viewport_w INTEGER
)`;
const PERF_SAMPLES_IDX_DDL =
  "CREATE INDEX IF NOT EXISTS idx_perf_samples_user_day ON perf_samples(user_id, day, id)";
const perfSamplesReadyByDb = new WeakSet();
export function ensurePerfSamples(db) {
  return ensureOnce(perfSamplesReadyByDb, db, async () => {
    await db.prepare(PERF_SAMPLES_DDL).run();
    try { await db.prepare("ALTER TABLE perf_samples ADD COLUMN api_def INTEGER NOT NULL DEFAULT 1").run(); }
    catch { /* 이미 있음 */ }
    await db.prepare(PERF_SAMPLES_IDX_DDL).run();
  });
}
export const perfInt = (v, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : null;
};
export const perfMedian = (vals) => {
  const a = vals.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : Math.round((a[mid - 1] + a[mid]) / 2);
};
// 최근 30일 일별 중앙값 + 최근 샘플 행 목록(최신순 최대 100건, 카드 최신값·행 목록용)
export async function perfHistory(db) {
  const today = kstToday();
  const since = new Date(kstNow().getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const [rows, totalRow, sampleRows] = await Promise.all([
    readWithSchemaFallback(
      () => db.prepare(
        `SELECT day, ttfb_ms, api_ms, api_def, db_ms, stats_ms, font_bytes FROM perf_samples
         WHERE user_id = ? AND day >= ? ORDER BY day, id`
      ).bind(uidOf(db), since).all().then((r) => r.results),
      () => ensurePerfSamples(db),
    ),
    readWithSchemaFallback(
      () => db.prepare(
        "SELECT COUNT(*) AS c, MIN(day) AS since FROM perf_samples WHERE user_id = ?"
      ).bind(uidOf(db)).first(),
      () => ensurePerfSamples(db),
    ),
    readWithSchemaFallback(
      () => db.prepare(
        `SELECT created_at, ttfb_ms, api_ms, api_def, db_ms, stats_ms FROM perf_samples
         WHERE user_id = ? ORDER BY id DESC LIMIT 100`
      ).bind(uidOf(db)).all().then((r) => r.results),
      () => ensurePerfSamples(db),
    ),
  ]);
  const byDay = new Map();
  for (const r of rows) {
    if (!byDay.has(r.day)) byDay.set(r.day, []);
    byDay.get(r.day).push(r);
  }
  const daily = [...byDay.entries()].map(([day, rs]) => ({
    day,
    count: rs.length,
    ttfb_ms: perfMedian(rs.map((r) => r.ttfb_ms)),
    api_ms: perfMedian(rs.filter((r) => Number(r.api_def) === PERF_API_DEF).map((r) => r.api_ms)),
    db_ms: perfMedian(rs.map((r) => r.db_ms)),
    stats_ms: perfMedian(rs.map((r) => r.stats_ms)),
    font_bytes: perfMedian(rs.map((r) => r.font_bytes)),
  }));
  const windowMedian = (fromAgo, toAgo, key) => {
    const vals = rows.filter((r) => {
      if (key === "api_ms" && Number(r.api_def) !== PERF_API_DEF) return false;
      const ago = Math.round((Date.parse(today) - Date.parse(r.day)) / 86400000);
      return ago >= fromAgo && ago <= toAgo;
    }).map((r) => r[key]);
    return { median: perfMedian(vals), count: vals.filter((v) => Number.isFinite(v)).length };
  };
  return {
    retention_days: PERF_RETENTION_DAYS,
    today,
    today_count: byDay.get(today)?.length ?? 0,
    total: totalRow?.c ?? 0,
    since: totalRow?.since ?? null,
    daily,
    // 구 정의(api_def=1) API 값은 현행 측정과 섞지 않고 null로 내린다.
    samples: sampleRows.map((r) => ({
      created_at: r.created_at,
      ttfb_ms: r.ttfb_ms ?? null,
      api_ms: Number(r.api_def) === PERF_API_DEF ? (r.api_ms ?? null) : null,
      db_ms: r.db_ms ?? null,
      stats_ms: r.stats_ms ?? null,
    })),
    recent7_api: windowMedian(0, 6, "api_ms"),
    prev7_api: windowMedian(7, 13, "api_ms"),
  };
}

// 알려진 경로만 그룹으로 남기고 나머지는 other로 묶는다 (가짜 경로로 행 부풀리기 방지)
export const KNOWN_API_ROOTS = new Set([
  "summary", "fx", "indices", "weather", "news", "holdings", "transactions", "reports", "events", "expenses",
  "notes", "search", "assets", "workouts", "registry", "settings", "files", "ping", "admin", "client-error", "shortcut",
]);
export const KNOWN_PAGES = new Set([
  "stocks", "assets", "schedule", "expenses", "transactions", "reports",
  "qt", "sermon", "resume", "worklog", "projects", "briefing", "mail", "workout", "admin",
]);
export const KNOWN_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export function pathGroup(pathname) {
  const seg = pathname.split("/").filter(Boolean);
  if (!seg.length) return "/";
  if (seg[0] === "api") return KNOWN_API_ROOTS.has(seg[1]) ? "/api/" + seg[1] : "/api/other";
  if (seg[0] === "auth") return "/auth";
  if (seg[0] === "login") return "/login";
  if (KNOWN_PAGES.has(seg[0])) return "/" + seg[0];
  return "other";
}

// 정적 자산·파비콘·카탈로그 JSON은 통계 대상에서 제외한다 (요청당 D1 쓰기 절감).
// 봇성 404(알 수 없는 경로)도 제외하되, 알려진 경로의 404는 남긴다.
const STATIC_ASSET_RE = /\.(?:js|css|png|ico|svg|jpe?g|webp|gif|woff2?|webmanifest|map|json)$/i;
const TELEMETRY_NOISE_PATHS = new Set(["/api/ping", "/api/client-error", "/api/admin/perf-samples"]);
export function skipTelemetry(pathname, status) {
  if (STATIC_ASSET_RE.test(pathname)) return true;
  if (pathname.startsWith("/fonts/") || pathname.startsWith("/vendor/") ||
      pathname.startsWith("/js/") || pathname.startsWith("/assets/") ||
      pathname.startsWith("/data/")) return true;
  // 정상 응답(2xx/3xx)의 핑·클라이언트 오류 수집·성능 샘플 적재는 D1 쓰기 절감을 위해 제외
  if (status < 400 && TELEMETRY_NOISE_PATHS.has(pathname)) return true;
  if (status === 404) {
    const g = pathGroup(pathname);
    if (g === "other" || g === "/api/other") return true;
  }
  return false;
}

// 요청 통계 + D1 사용량을 isolate 메모리에 버퍼링한 뒤 일정 건수/시간마다 batch로 플러시한다.
// env.ANALYTICS(Workers Analytics Engine)가 바인딩되면 D1 쓰기 없이 엣지로 전송한다.
const REQ_STATS_RETENTION_DAYS = 365;
const TELEMETRY_FLUSH_COUNT = 10;
const TELEMETRY_FLUSH_MS = 30 * 1000;
let lastReqStatsPruneAt = 0;
const telemetryBuf = {
  reqs: new Map(),   // `${day}|${hour}|${group}|${method}|${statusClass}` -> { day, hour, group, method, statusClass, count }
  d1: new Map(),     // utcDay -> { rows_read, rows_written, queries }
  events: 0,
  lastFlushAt: Date.now(),
};

export async function flushTelemetry(env) {
  const rawDb = env?.DB?.__historyKey || env?.DB;
  if (!rawDb || (!telemetryBuf.reqs.size && !telemetryBuf.d1.size)) return;
  const reqEntries = [...telemetryBuf.reqs.values()];
  const d1Entries = [...telemetryBuf.d1.entries()];
  telemetryBuf.reqs.clear();
  telemetryBuf.d1.clear();
  telemetryBuf.events = 0;
  telemetryBuf.lastFlushAt = Date.now();
  const k = kstNow();
  const writeBatch = async () => {
    const stmts = [];
    for (const r of reqEntries) {
      stmts.push(rawDb.prepare(
        `INSERT INTO req_stats (day, hour, path_group, method, status_class, count)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(day, hour, path_group, method, status_class)
         DO UPDATE SET count = count + excluded.count`
      ).bind(r.day, r.hour, r.group, r.method, r.statusClass, r.count));
    }
    const selfWrites = reqEntries.length + d1Entries.length;
    for (let i = 0; i < d1Entries.length; i++) {
      const [utcDay, u] = d1Entries[i];
      const extra = i === d1Entries.length - 1 ? selfWrites : 0;
      stmts.push(rawDb.prepare(
        `INSERT INTO d1_usage (day, rows_read, rows_written, queries)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(day) DO UPDATE SET
           rows_read = rows_read + excluded.rows_read,
           rows_written = rows_written + excluded.rows_written,
           queries = queries + excluded.queries`
      ).bind(utcDay, u.rows_read + extra, u.rows_written + extra, u.queries + extra));
    }
    const nowMs = Date.now();
    if (nowMs - lastReqStatsPruneAt >= 6 * 3600000) {
      lastReqStatsPruneAt = nowMs;
      const cutoffDay = new Date(k.getTime() - REQ_STATS_RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
      stmts.push(rawDb.prepare("DELETE FROM req_stats WHERE day < ?").bind(cutoffDay));
    }
    if (!stmts.length) return;
    if (typeof rawDb.batch === "function") await rawDb.batch(stmts);
    else for (const st of stmts) await st.run();
  };
  try {
    await writeBatch();
  } catch (e) {
    if (!/no such table/i.test(String(e?.message || e))) throw e;
    const rawEnv = { ...env, DB: rawDb };
    await Promise.all([ensureReqStats(rawEnv), ensureD1Usage(rawEnv)]);
    await writeBatch();
  }
}

export async function recordTelemetry(env, request, status, usage, { buffer = false } = {}) {
  try {
    const pathname = new URL(request.url).pathname;
    if (skipTelemetry(pathname, status)) return;
    const k = kstNow();
    const day = k.toISOString().slice(0, 10);
    const hour = k.getUTCHours();
    const group = pathGroup(pathname);
    const method = KNOWN_METHODS.has(request.method) ? request.method : "OTHER";
    const statusClass = Math.floor(status / 100) + "xx";
    if (typeof env.ANALYTICS?.writeDataPoint === "function") {
      env.ANALYTICS.writeDataPoint({
        blobs: [group, method, statusClass, day],
        doubles: [1, usage?.rows_read || 0, usage?.rows_written || 0, usage?.queries || 0, hour],
        indexes: [day],
      });
      return;
    }
    const rKey = `${day}|${hour}|${group}|${method}|${statusClass}`;
    const cur = telemetryBuf.reqs.get(rKey);
    if (cur) cur.count += 1;
    else telemetryBuf.reqs.set(rKey, { day, hour, group, method, statusClass, count: 1 });
    if (usage?.queries) {
      const utcDay = new Date().toISOString().slice(0, 10);
      const u = telemetryBuf.d1.get(utcDay) || { rows_read: 0, rows_written: 0, queries: 0 };
      u.rows_read += usage.rows_read || 0;
      u.rows_written += usage.rows_written || 0;
      u.queries += usage.queries || 0;
      telemetryBuf.d1.set(utcDay, u);
    }
    telemetryBuf.events += 1;
    const shouldFlush = !buffer
      || status >= 500
      || telemetryBuf.events >= TELEMETRY_FLUSH_COUNT
      || Date.now() - telemetryBuf.lastFlushAt >= TELEMETRY_FLUSH_MS;
    if (shouldFlush) {
      await flushTelemetry(env);
    }
  } catch { /* 카운팅 실패는 응답에 영향 주지 않음 */ }
}

export const ADMIN_TABLES = [
  "users", "settings", "holdings", "transactions", "reports",
  "events", "expenses", "notes", "files", "file_refs", "passkeys", "auth_attempts", "req_stats", "d1_usage", "history", "registry",
  "assets", "asset_snapshots",
  "workout_logs", "exercise_muscle_targets", "exercise_target_aliases",
  "shortcut_tokens", "shortcut_benefit_lines", "api_errors", "news_items", "idempotency_keys", "perf_samples",
];

const ADMIN_MENU_DEFS = [
  ["주식 보유", "SELECT COUNT(*) AS c, MAX(updated_at) AS fresh FROM holdings WHERE user_id = ? AND qty > 0"],
  ["거래내역", "SELECT COUNT(*) AS c, MAX(date) AS fresh FROM transactions WHERE user_id = ?"],
  ["리포트", "SELECT COUNT(*) AS c, MAX(date) AS fresh FROM reports WHERE user_id = ?"],
  ["일정", "SELECT COUNT(*) AS c, MAX(date) AS fresh FROM events WHERE user_id = ?"],
  ["지출", "SELECT COUNT(*) AS c, MAX(paid_at) AS fresh, MAX(updated_at) AS updated FROM expenses WHERE user_id = ?"],
  ["운동", "SELECT COUNT(*) AS c, MAX(date) AS fresh, MAX(updated_at) AS updated FROM workout_logs WHERE user_id = ?"],
  ["파일", "SELECT COUNT(*) AS c, MAX(created_at) AS fresh, COALESCE(SUM(COALESCE(size, length(data) * 3 / 4)), 0) AS bytes FROM files WHERE user_id = ?"],
  ["자산", "SELECT COUNT(*) AS c, MAX(updated_at) AS fresh FROM assets WHERE user_id = ?"],
];

const TABLE_COUNTS_SQL = "SELECT " + ADMIN_TABLES.map((t) => `(SELECT COUNT(*) FROM ${t}) AS "${t}"`).join(", ");

export async function fetchTableCounts(db) {
  try {
    return await db.prepare(TABLE_COUNTS_SQL).first();
  } catch {
    // 일부 테이블이 아직 생성되지 않았더라도 나머지 테이블 행수는 정상 집계한다
    const entries = await Promise.all(ADMIN_TABLES.map(async (t) => {
      try {
        const r = await db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).first();
        return [t, r?.c ?? null];
      } catch {
        return [t, null];
      }
    }));
    return Object.fromEntries(entries);
  }
}


// 자동 스킬 크론 일정 (KST)과 사이트에 남는 실행 근거.
// 근거 날짜는 노트 제목의 날짜 접두(YYYY-MM-DD)를 쓴다. notes.date는 2026-12-28에
// qt·briefing 등에서 제거돼 근거로 쓸 수 없다 (제목 접두가 없으면 date 폴백).
const SKILL_SCHEDULES = [
  { id: "dq", name: "dq 매일묵상", label: "매일 05:00", days: [0,1,2,3,4,5,6], hour: 5, min: 0, evidence: "qt_date", tier: "core", graceMin: 120 },
  { id: "gm", name: "gm 아침브리핑", label: "매일 08:30", days: [0,1,2,3,4,5,6], hour: 8, min: 30, evidence: "briefing_date", tier: "core", graceMin: 120 },
  { id: "ts", name: "ts 주식리포트", label: "평일 11:00 생성 · 16/19/23 데이터 · 익일 06:00 최종", days: [1,2,3,4,5], hour: 11, min: 0, evidence: "report_date", tier: "core", graceMin: 120 },
  { id: "mo", name: "mo 메일정리", label: "화·목·토·일 19:00", days: [0,2,4,6], hour: 19, min: 0, evidence: "mail_date", tier: "aux", graceMin: 240 },
  { id: "cs", name: "cs 일정동기화", label: "즉시 훅 (변경 시 실행)", days: null, hour: null, min: null, evidence: "cs_date", tier: "aux", eventDriven: true },
];
export function lastExpectedRun(skill, k) {
  if (!Array.isArray(skill.days) || !skill.days.length) return null;
  for (let back = 0; back < 14; back++) {
    const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - back, skill.hour, skill.min));
    if (!skill.days.includes(d.getUTCDay())) continue;
    if (d.getTime() <= k.getTime()) return d;
  }
  return null;
}
export function nextExpectedRun(skill, k) {
  if (!Array.isArray(skill.days) || !skill.days.length) return null;
  for (let fwd = 0; fwd < 14; fwd++) {
    const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + fwd, skill.hour, skill.min));
    if (!skill.days.includes(d.getUTCDay())) continue;
    if (d.getTime() > k.getTime()) return d;
  }
  return null;
}
const fmtRunAt = (d, skill) => d
  ? `${d.toISOString().slice(0, 10)} ${String(skill.hour).padStart(2, "0")}:${String(skill.min).padStart(2, "0")}`
  : null;
export function skillStatuses(evidence, k) {
  return SKILL_SCHEDULES.map((skill) => {
    const ev = skill.evidence ? (evidence?.[skill.evidence] || null) : null;
    const evDate = ev ? String(ev).slice(0, 10) : null;
    if (skill.eventDriven) {
      return {
        id: skill.id, name: skill.name, schedule: skill.label, tier: skill.tier, event_driven: true,
        expected_at: null, next_expected_at: null, last_expected_at: null,
        evidence_at: evDate, delay_hours: null, status: evDate ? "ok" : "unknown",
      };
    }
    const lastExpected = lastExpectedRun(skill, k);
    const nextExpected = nextExpectedRun(skill, k);
    const lastExpectedDate = lastExpected ? lastExpected.toISOString().slice(0, 10) : null;
    const elapsedMin = lastExpected ? Math.max(0, (k.getTime() - lastExpected.getTime()) / 60000) : 0;
    let status = "unknown";
    let delayHours = null;
    // 평일 전용 스킬(ts)은 주말에 실행하지 않는다. 금요일 예정 이후 다음
    // 예정(월요일) 전까지는 근거 날짜가 금요일보다 오래됐어도 지연으로 보지
    // 않는다. 월요일 예정 시각이 지나면 유예 시간 뒤부터 지연 판정이 재개된다.
    const weekdayOnly = Array.isArray(skill.days) && skill.days.length === 5
      && [1, 2, 3, 4, 5].every((d) => skill.days.includes(d));
    const weekendGap = weekdayOnly && lastExpected && nextExpected
      && nextExpected.getTime() - lastExpected.getTime() >= 48 * 3600000
      && k.getTime() < nextExpected.getTime();
    if (skill.evidence) {
      if (evDate && lastExpectedDate && evDate >= lastExpectedDate) status = "ok";
      else if (weekendGap) status = "ok";
      else if (lastExpected && elapsedMin < (skill.graceMin ?? 120)) status = "due";
      else {
        status = "late";
        delayHours = lastExpected ? Math.round((elapsedMin / 60) * 10) / 10 : null;
      }
    }
    const nextAt = fmtRunAt(nextExpected, skill);
    return {
      id: skill.id, name: skill.name, schedule: skill.label, tier: skill.tier,
      expected_at: nextAt,
      next_expected_at: nextAt,
      last_expected_at: fmtRunAt(lastExpected, skill),
      evidence_at: evDate, delay_hours: delayHours, status,
    };
  });
}



// 4단계(정상·관찰·주의·이상) 현업 SRE 5영역 컨디션 판정.
// 오류율은 최근 1시간 회복 창(또는 기준 시각 초기화 이후)만 현재 등급에 반영하고,
// 24시간 누적은 이력 참고로만 표시한다. 스킬 지연은 최대 '관찰'까지만 올린다.
export const CONDITION_LEVELS = ["정상", "관찰", "주의", "이상"];
export function evaluateAdminCondition(stats, { dbMedian7d = null, statsMedian7d = null, apiMedian7d = null } = {}) {
  const h = stats.health || {}, hx = stats.health_extra || {}, q = stats.quota || {};
  const lim = q.limits || {};
  const err24B = hx.errors_24h_breakdown || {};
  const errLive = hx.errors_live_breakdown || err24B;
  const skills = stats.skills || [];
  const pctOf = (used, limit) => (used != null && limit > 0) ? (used / limit) * 100 : null;
  const maxPctLabel = (p) => p == null ? "-" : `${p.toFixed(1)}%`;

  const areas = [];
  const allReasons = [];
  const record = (name, level, detail, reasons = []) => {
    areas.push({ name, status: CONDITION_LEVELS[level], level, detail });
    for (const r of reasons) {
      if (typeof r === "string") allReasons.push({ level, text: r });
      else allReasons.push(r);
    }
  };

  // ① 가용성
  if (!h.db_ok) {
    record("가용성", 3, "D1 연결 실패", [{ level: 3, text: "D1 연결 실패" }]);
  } else {
    record("가용성", 0, `D1 연결 정상 (${h.db_ms ?? "-"}ms)`);
  }

  // ② 오류율 (최근 1h 회복 창 또는 기준 시각 초기화 이후 기준 · 외부 프록시·클라/4xx 제외)
  const internal5xx = errLive.internal_5xx ?? 0;
  const externalErr = errLive.external ?? 0;
  const clientIgnored = errLive.client_ignored ?? 0;
  const resetActive = errLive.reset_active === true;
  const windowLabel = errLive.window_label || (resetActive ? "초기화 이후" : "최근 1h");
  const reqWinTotal = errLive.req_1h_total ?? 0;
  const reqWinInternal5xx = errLive.req_1h_internal_5xx ?? errLive.req_1h_5xx ?? 0;
  // 내부 5xx가 실제로 있을 때만 비율 판정 (외부 502·초기화 직전 버킷 오탐 방지)
  const errRatePct = !resetActive && internal5xx > 0 && reqWinTotal >= 20
    ? (reqWinInternal5xx / reqWinTotal) * 100 : null;
  let errLvl = 0;
  const errReasons = [];
  if (errRatePct != null) {
    if (errRatePct >= 5) { errLvl = Math.max(errLvl, 3); errReasons.push({ level: 3, text: `${windowLabel} 5xx 비율 ${errRatePct.toFixed(1)}%` }); }
    else if (errRatePct >= 2) { errLvl = Math.max(errLvl, 2); errReasons.push({ level: 2, text: `${windowLabel} 5xx 비율 ${errRatePct.toFixed(1)}%` }); }
    else if (errRatePct >= 1) { errLvl = Math.max(errLvl, 1); errReasons.push({ level: 1, text: `${windowLabel} 5xx 비율 ${errRatePct.toFixed(1)}%` }); }
  }
  if (internal5xx >= 5) { errLvl = Math.max(errLvl, 3); errReasons.push({ level: 3, text: `${windowLabel} 내부 5xx ${internal5xx}건` }); }
  else if (internal5xx >= 3) { errLvl = Math.max(errLvl, 2); errReasons.push({ level: 2, text: `${windowLabel} 내부 5xx ${internal5xx}건` }); }
  else if (internal5xx >= 1) { errLvl = Math.max(errLvl, 1); errReasons.push({ level: 1, text: `${windowLabel} 내부 5xx ${internal5xx}건` }); }
  if (externalErr >= 1) { errLvl = Math.max(errLvl, 1); errReasons.push({ level: 1, text: `${windowLabel} 외부(RSS 등) ${externalErr}건` }); }
  const errRateText = errRatePct != null ? ` (${errRatePct.toFixed(1)}%)` : "";
  const hist5xx24 = err24B.internal_5xx ?? 0;
  const histNote = hist5xx24 > internal5xx ? ` · 24h 5xx 이력 ${hist5xx24}건` : "";
  record(
    "오류율", errLvl,
    `${windowLabel} 내부 5xx ${internal5xx}건${errRateText} · 외부 ${externalErr}건 · 클라/4xx ${clientIgnored}건(제외)${histNote}`,
    errReasons,
  );

  // ③ 지연시간 (단일 콜드 스타트 스파이크 대신 최근 7일 중앙값 우선, 표본 없을 때만 실측 폴백)
  const dbMs = h.db_ms;
  const statsMs = stats.perf?.current?.stats_ms;
  const dbEval = dbMedian7d ?? dbMs;
  const statsEval = statsMedian7d ?? statsMs;
  const dbEvalTag = dbMedian7d != null ? "DB 7일 중앙" : "DB 응답";
  const statsEvalTag = statsMedian7d != null ? "통계 7일 중앙" : "통계 집계";
  let latLvl = 0;
  const latReasons = [];
  if (dbEval != null) {
    if (dbEval >= 2500) { latLvl = Math.max(latLvl, 3); latReasons.push({ level: 3, text: `${dbEvalTag} ${Math.round(dbEval)}ms` }); }
    else if (dbEval >= 1000) { latLvl = Math.max(latLvl, 2); latReasons.push({ level: 2, text: `${dbEvalTag} ${Math.round(dbEval)}ms` }); }
    else if (dbEval >= 300) { latLvl = Math.max(latLvl, 1); latReasons.push({ level: 1, text: `${dbEvalTag} ${Math.round(dbEval)}ms` }); }
  }
  if (statsEval != null) {
    if (statsEval >= 5000) { latLvl = Math.max(latLvl, 3); latReasons.push({ level: 3, text: `${statsEvalTag} ${Math.round(statsEval)}ms` }); }
    else if (statsEval >= 2500) { latLvl = Math.max(latLvl, 2); latReasons.push({ level: 2, text: `${statsEvalTag} ${Math.round(statsEval)}ms` }); }
    else if (statsEval >= 1000) { latLvl = Math.max(latLvl, 1); latReasons.push({ level: 1, text: `${statsEvalTag} ${Math.round(statsEval)}ms` }); }
  }
  if (apiMedian7d != null) {
    if (apiMedian7d >= 3000) { latLvl = Math.max(latLvl, 3); latReasons.push({ level: 3, text: `API 7일 중앙 ${Math.round(apiMedian7d)}ms` }); }
    else if (apiMedian7d >= 1500) { latLvl = Math.max(latLvl, 2); latReasons.push({ level: 2, text: `API 7일 중앙 ${Math.round(apiMedian7d)}ms` }); }
    else if (apiMedian7d >= 600) { latLvl = Math.max(latLvl, 1); latReasons.push({ level: 1, text: `API 7일 중앙 ${Math.round(apiMedian7d)}ms` }); }
  }
  record(
    "지연시간", latLvl,
    `DB ${dbMs ?? "-"}ms${dbMedian7d != null ? `(7d중앙 ${Math.round(dbMedian7d)}ms)` : ""}`
    + ` · 통계 ${statsMs ?? "-"}ms${statsMedian7d != null ? `(7d중앙 ${Math.round(statsMedian7d)}ms)` : ""}`
    + `${apiMedian7d != null ? ` · API 7일 중앙 ${Math.round(apiMedian7d)}ms` : ""}`,
    latReasons,
  );

  // ④ 포화도 / 한도
  const d1Bytes = q.d1_storage_bytes ?? q.d1_storage_est_bytes ?? null;
  const d1Pct = pctOf(d1Bytes, lim.d1_storage_per_db_bytes);
  const wPct = pctOf(q.workers_requests_today_utc, lim.workers_requests_day);
  const rPct = pctOf(q.d1_rows_read_today_utc, lim.d1_rows_read_day);
  const wrPct = pctOf(q.d1_rows_written_today_utc, lim.d1_rows_written_day);
  const bPct = pctOf(q.pages_builds_used, lim.pages_builds_month);
  let satLvl = 0;
  const satReasons = [];
  const checkSat = (label, pct, obs, warn, crit) => {
    if (pct == null) return;
    if (pct >= crit) { satLvl = Math.max(satLvl, 3); satReasons.push({ level: 3, text: `${label} ${pct.toFixed(1)}%` }); }
    else if (pct >= warn) { satLvl = Math.max(satLvl, 2); satReasons.push({ level: 2, text: `${label} ${pct.toFixed(1)}%` }); }
    else if (pct >= obs) { satLvl = Math.max(satLvl, 1); satReasons.push({ level: 1, text: `${label} ${pct.toFixed(1)}%` }); }
  };
  checkSat("D1 용량", d1Pct, 50, 75, 90);
  checkSat("Workers 요청", wPct, 60, 80, 95);
  checkSat("D1 읽기", rPct, 60, 80, 95);
  checkSat("D1 쓰기", wrPct, 60, 80, 95);
  checkSat("Pages 빌드", bPct, 70, 85, 95);
  record(
    "포화도", satLvl,
    `D1 ${maxPctLabel(d1Pct)} · Workers ${maxPctLabel(wPct)} · 빌드 ${maxPctLabel(bPct)}`,
    satReasons,
  );

  // ⑤ 배치 신선도 (스킬 지연은 최대 '관찰'까지만 올림)
  const lateSkills = skills.filter((x) => x.status === "late");
  const coreSkills = skills.filter((x) => x.tier === "core");
  const coreOk = coreSkills.filter((x) => x.status === "ok" || x.status === "due").length;
  const newsCount = hx.news?.count ?? 0;
  const newsRecent = hx.news?.recent_26h ?? 0;
  let freshLvl = 0;
  const freshReasons = [];
  if (lateSkills.length) {
    freshLvl = Math.max(freshLvl, 1);
    const label = lateSkills.map((x) => x.id + (x.delay_hours != null ? ` ${x.delay_hours}h` : "")).join(", ");
    freshReasons.push({ level: 1, text: `스킬 지연(${label})` });
  }
  if (newsCount > 0) {
    if (newsRecent === 0) {
      freshLvl = Math.max(freshLvl, 2);
      freshReasons.push({ level: 2, text: "뉴스 26시간 수집 중단" });
    } else if (newsRecent <= 2) {
      freshLvl = Math.max(freshLvl, 1);
      freshReasons.push({ level: 1, text: `뉴스 26시간 수집 부족(${newsRecent}건)` });
    }
  }
  const newsText = newsCount > 0 ? ` · 뉴스 26h ${newsRecent}건` : " · 뉴스 표본 없음";
  record(
    "배치 신선도", freshLvl,
    `핵심 ${coreOk}/${coreSkills.length} · 지연 ${lateSkills.length}개${newsText}`,
    freshReasons,
  );

  const maxLevel = areas.reduce((m, a) => Math.max(m, a.level), 0);
  const condition = CONDITION_LEVELS[maxLevel];
  const reasons = maxLevel > 0
    ? allReasons.filter((r) => r.level === maxLevel).map((r) => r.text)
    : [];
  return {
    condition,
    reasons,
    areas: areas.map(({ name, status, detail }) => ({ name, status, detail })),
  };
}


export async function adminStats(env, request, userDb = null, preloadedSession = undefined) {
  await flushTelemetry(env).catch(() => {});
  const db = userDb || env.DB;
  const uid = uidOf(db);
  const t0 = Date.now();
  let dbOk = true;
  let dbSizeBytes = null; // D1 meta.size_after 실측 (없으면 추정 사용)
  try {
    const ping = await db.prepare("SELECT 1 AS ok").all();
    const n = ping?.meta?.size_after;
    if (Number.isFinite(n) && n > 0) dbSizeBytes = n;
  } catch { dbOk = false; }
  const dbMs = Date.now() - t0;

  const one = async (sql, ...binds) => {
    try { return await db.prepare(sql).bind(...binds).first(); }
    catch { return null; }
  };
  const all = async (sql, ...binds) => {
    try { return (await db.prepare(sql).bind(...binds).all()).results; }
    catch { return []; }
  };

  const k = kstNow();
  const today = k.toISOString().slice(0, 10);
  const dayAgo = (n) => new Date(k.getTime() - n * 86400 * 1000).toISOString().slice(0, 10);
  const d7Start = dayAgo(6);
  const d14Start = dayAgo(13);
  const d30Start = dayAgo(29);
  const kstHour = k.getUTCHours();
  const utcWindowStartDay = kstHour >= 9 ? today : dayAgo(1);
  const utcToday = new Date().toISOString().slice(0, 10);

  // 모든 독립 집계 쿼리를 병렬 실행 + 스칼라 쿼리 병합으로 팬아웃 축소
  const tStats = Date.now();
  const [
    reqRows30d,
    byGroup,
    errDetail,
    apiErrorRows,
    reqMeta,
    noteKinds,
    scalarStats,
    newsHealth,
    shortcutHealth,
    tableCountsRow,
    storage,
    sess,
    pagesUsageRow,
    perfHist,
    ...menuRows
  ] = await Promise.all([
    all(`SELECT day, hour, status_class, SUM(count) AS c
         FROM req_stats WHERE day >= ?
         GROUP BY day, hour, status_class`, d30Start),
    all(`SELECT path_group, SUM(count) AS c FROM req_stats WHERE day >= ?
         GROUP BY path_group ORDER BY c DESC LIMIT 15`, d7Start),
    all(`SELECT day, hour, path_group, method, status_class, SUM(count) AS c
         FROM req_stats
         WHERE day >= ? AND status_class IN ('4xx', '5xx')
         GROUP BY day, hour, path_group, method, status_class
         ORDER BY day DESC, hour DESC, c DESC LIMIT 50`, d14Start),
    all(`SELECT root, status, message, created_at FROM api_errors
         WHERE created_at >= datetime('now', '-30 days')
         ORDER BY created_at DESC LIMIT 1000`),
    one("SELECT MIN(day) AS since, COALESCE(SUM(count), 0) AS total FROM req_stats"),
    all(`SELECT kind, COUNT(*) AS c, MAX(updated_at) AS fresh, MAX(date) AS max_date,
                MAX(CASE WHEN title GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                         THEN substr(title, 1, 10) END) AS max_title_date,
                COALESCE(SUM(length(COALESCE(body, ''))), 0) AS chars
         FROM notes WHERE user_id = ? GROUP BY kind`, uid),
    one(`SELECT
           (SELECT COUNT(*) FROM users) AS users,
           (SELECT COUNT(*) FROM passkeys WHERE user_id = ?) AS passkeys,
           (SELECT MAX(created_at) FROM passkeys WHERE user_id = ?) AS passkey_fresh,
           (SELECT rows_read FROM d1_usage WHERE day = ?) AS d1_rows_read,
           (SELECT rows_written FROM d1_usage WHERE day = ?) AS d1_rows_written,
           (SELECT queries FROM d1_usage WHERE day = ?) AS d1_queries,
           (SELECT MIN(day) FROM d1_usage) AS d1_since,
           (SELECT MAX(date) FROM reports WHERE user_id = ?) AS report_date,
           (SELECT MAX(created_at) FROM history WHERE user_id = ? AND actor = '스킬' AND entity = 'events') AS cs_date`,
        uid, uid, utcToday, utcToday, utcToday, uid, uid),
    one(`SELECT COUNT(*) AS c, MAX(collected_at) AS fresh,
           COALESCE(SUM(CASE WHEN collected_at >= datetime('now', '-26 hours') THEN 1 ELSE 0 END), 0) AS recent
         FROM news_items`),
    one(`SELECT (SELECT COUNT(*) FROM shortcut_tokens WHERE user_id = ?) AS tokens,
           (SELECT MAX(last_used_at) FROM shortcut_tokens WHERE user_id = ?) AS token_fresh,
           (SELECT MAX(created_at) FROM history WHERE user_id = ? AND actor = '단축어') AS history_fresh`,
        uid, uid, uid),
    fetchTableCounts(db),
    dbSizeBytes != null ? Promise.resolve(null) : one(`SELECT
           (SELECT COALESCE(SUM(length(CAST(COALESCE(body, '') AS BLOB))
                              + length(CAST(COALESCE(title, '') AS BLOB))
                              + length(CAST(COALESCE(meta, '') AS BLOB))), 0) FROM notes)
         + (SELECT COALESCE(SUM(length(COALESCE(data, ''))), 0) FROM files)
         + (SELECT COALESCE(SUM(length(CAST(COALESCE(body, '') AS BLOB))), 0) FROM reports)
         + (SELECT COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) FROM history)
           AS bytes`),
    preloadedSession !== undefined ? Promise.resolve(preloadedSession) : sessionPayload(request, env),
    all("SELECT key, value FROM settings WHERE user_id = ? AND key IN ('pages_usage', 'condition_reset_at')", uid),
    perfHistory(db).catch(() => null),
    ...ADMIN_MENU_DEFS.map(([, sql]) => one(sql, uid)),
  ]);
  const misc = { users: scalarStats?.users, passkeys: scalarStats?.passkeys, passkey_fresh: scalarStats?.passkey_fresh };
  const d1Today = scalarStats?.d1_rows_read != null
    ? { rows_read: scalarStats.d1_rows_read, rows_written: scalarStats.d1_rows_written, queries: scalarStats.d1_queries }
    : null;
  const d1Since = { since: scalarStats?.d1_since ?? null };
  const skillExtra = { report_date: scalarStats?.report_date ?? null, cs_date: scalarStats?.cs_date ?? null };

  // 단일 req_stats(30일) 결과에서 기간·상태·시간별 지표를 JS로 집계
  const totals = { today: 0, d7: 0, d30: 0, total: reqMeta?.total ?? 0 };
  const statusMap = new Map();
  const hourlyMap = new Map();
  const dailyMap = new Map();
  const daily30Map = new Map();
  const errDailyMap = new Map();
  const yesterday = dayAgo(1);
  const prevHourDate = new Date(k.getTime() - 3600 * 1000);
  const prevHourDay = prevHourDate.toISOString().slice(0, 10);
  const prevHour = prevHourDate.getUTCHours();
  let workersTodayCount = 0;
  let req24Total = 0;
  let req24_5xx = 0;
  let req1hTotal = 0;
  let req1h_5xx = 0;
  for (const row of reqRows30d) {
    const c = Number(row.c) || 0;
    totals.d30 += c;
    daily30Map.set(row.day, (daily30Map.get(row.day) || 0) + c);
    if (row.day > yesterday || (row.day === yesterday && Number(row.hour) >= kstHour)) {
      req24Total += c;
      if (row.status_class === "5xx") req24_5xx += c;
    }
    if ((row.day === today && Number(row.hour) === kstHour)
        || (row.day === prevHourDay && Number(row.hour) === prevHour)) {
      req1hTotal += c;
      if (row.status_class === "5xx") req1h_5xx += c;
    }
    if (row.day >= d14Start) {
      dailyMap.set(row.day, (dailyMap.get(row.day) || 0) + c);
      if (row.status_class === "4xx" || row.status_class === "5xx") {
        errDailyMap.set(row.day, (errDailyMap.get(row.day) || 0) + c);
      }
    }
    if (row.day >= d7Start) {
      totals.d7 += c;
      statusMap.set(row.status_class, (statusMap.get(row.status_class) || 0) + c);
    }
    if (row.day === today) {
      totals.today += c;
      hourlyMap.set(row.hour, (hourlyMap.get(row.hour) || 0) + c);
    }
    if ((row.day === utcWindowStartDay && row.hour >= 9) || row.day > utcWindowStartDay) {
      workersTodayCount += c;
    }
  }
  const byStatus = [...statusMap.entries()]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .map(([status_class, c]) => ({ status_class, c }));
  const hourly = [...hourlyMap.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([hour, c]) => ({ hour, c }));
  const daily = [...dailyMap.entries()]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .map(([day, c]) => ({ day, c }));
  const daily30 = [...daily30Map.entries()]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .map(([day, c]) => ({ day, c }));
  const errDaily = [...errDailyMap.entries()]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .map(([day, c]) => ({ day, c }));
  const counting = { since: reqMeta?.since ?? null };
  const workersToday = { c: workersTodayCount };
  const noteDateByKind = new Map(noteKinds.map((n) => [n.kind, n.max_title_date || n.max_date || null]));
  const skillEvidence = {
    qt_date: noteDateByKind.get("qt") || null,
    briefing_date: noteDateByKind.get("briefing") || null,
    mail_date: noteDateByKind.get("mail") || null,
    admindoc_date: noteDateByKind.get("admindoc") || null,
    report_date: skillExtra?.report_date || null,
    cs_date: skillExtra?.cs_date || null,
  };

  const menus = ADMIN_MENU_DEFS.map(([label], i) => {
    const r = menuRows[i];
    return {
      label,
      count: r?.c ?? null,
      fresh: r?.fresh ?? null,
      updated: r?.updated ?? null,
      bytes: r?.bytes ?? null,
    };
  });

  const tables = ADMIN_TABLES.map((name) => ({
    name,
    rows: tableCountsRow?.[name] ?? null,
  }));

  const nextReset = new Date();
  nextReset.setUTCHours(24, 0, 0, 0);
  // Pages 빌드·파일 수 및 컨디션 기준 시각 초기화 값 조회
  const adminSettingMap = new Map((Array.isArray(pagesUsageRow) ? pagesUsageRow : []).map((r) => [r.key, r.value]));
  let pagesUsage = null;
  try {
    const rawPages = adminSettingMap.get("pages_usage");
    pagesUsage = rawPages ? JSON.parse(rawPages) : null;
  } catch { pagesUsage = null; }
  let conditionResetAt = null;
  try {
    const rawReset = adminSettingMap.get("condition_reset_at");
    const parsedReset = rawReset ? JSON.parse(rawReset) : null;
    if (typeof parsedReset === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(parsedReset)) {
      conditionResetAt = parsedReset;
    }
  } catch { conditionResetAt = null; }
  const utcMonth = new Date().toISOString().slice(0, 7);
  const quota = {
    limits: CF_LIMITS,
    pages_builds_used: pagesUsage?.month === utcMonth && Number.isFinite(pagesUsage.builds) ? pagesUsage.builds : null,
    pages_files_used: Number.isFinite(pagesUsage?.files) ? pagesUsage.files : null,
    pages_usage_synced_at: pagesUsage?.synced_at ?? null,
    reset_at: nextReset.toISOString(), // 다음 UTC 자정 = KST 오전 9시
    workers_requests_today_utc: workersToday?.c ?? 0,
    d1_rows_read_today_utc: d1Today?.rows_read ?? 0,
    d1_rows_written_today_utc: d1Today?.rows_written ?? 0,
    d1_queries_today_utc: d1Today?.queries ?? 0,
    d1_counting_since: d1Since?.since ?? null,
    d1_storage_est_bytes: storage?.bytes ?? null,
    d1_storage_bytes: dbSizeBytes,
    d1_storage_warn_pct: STORAGE_WARN_PCT,
    d1_storage_warn:
      ((dbSizeBytes ?? storage?.bytes ?? 0) / CF_LIMITS.d1_storage_per_db_bytes) * 100
        >= STORAGE_WARN_PCT,
  };

  const EXTERNAL_PROXY_ROOTS = new Set(["news", "weather", "fx", "indices"]);
  const classifyErrors = (rows) => {
    let internal5xx = 0, external = 0, clientIgnored = 0;
    for (const x of rows) {
      const st = Number(x.status);
      const msg = String(x.message || "");
      if (x.root === "client-error" || (st >= 400 && st < 500)) {
        clientIgnored++;
      } else if (EXTERNAL_PROXY_ROOTS.has(x.root) || /rss\s*(?:429|502|503|504)|timeout|upstream|fetch failed/i.test(msg)) {
        external++;
      } else if (!Number.isFinite(st) || st >= 500 || st === 0) {
        internal5xx++;
      } else {
        clientIgnored++;
      }
    }
    return { internal_5xx: internal5xx, external, client_ignored: clientIgnored };
  };
  const cutoff24 = new Date(Date.now() - 86400000).toISOString().slice(0, 19).replace("T", " ");
  const cutoff1h = new Date(Date.now() - 3600000).toISOString().slice(0, 19).replace("T", " ");
  const errors24Rows = apiErrorRows.filter((x) => x.created_at >= cutoff24);
  const resetActive = !!(conditionResetAt && conditionResetAt >= cutoff1h);
  const errorsLiveRows = resetActive
    ? apiErrorRows.filter((x) => x.created_at > conditionResetAt)
    : apiErrorRows.filter((x) => x.created_at >= cutoff1h);
  const b24 = classifyErrors(errors24Rows);
  const bLive = classifyErrors(errorsLiveRows);
  // 외부 프록시(news/weather/fx/indices)의 502를 제외한 최근 1시간 내부 5xx 건수
  const ext1h5xx = errDetail.reduce((sum, x) => {
    const isWin = (x.day === today && Number(x.hour) === kstHour)
      || (x.day === prevHourDay && Number(x.hour) === prevHour);
    const root = String(x.path_group || "").replace(/^\/api\//, "").split("/")[0];
    return isWin && x.status_class === "5xx" && EXTERNAL_PROXY_ROOTS.has(root)
      ? sum + (Number(x.c) || 0) : sum;
  }, 0);
  const req1hInternal5xx = Math.max(0, req1h_5xx - ext1h5xx);

  return {
    server_time: new Date().toISOString(),
    health: { db_ok: dbOk, db_ms: dbMs, session_exp: sess?.exp ?? null },
    health_extra: {
      news: { count: newsHealth?.c ?? null, recent_26h: newsHealth?.recent ?? null, fresh: newsHealth?.fresh ?? null },
      shortcut: { tokens: shortcutHealth?.tokens ?? null,
        fresh: shortcutHealth?.token_fresh || shortcutHealth?.history_fresh || null },
      condition_reset_at: conditionResetAt,
      errors_24h: errors24Rows.length,
      errors_24h_breakdown: {
        ...b24,
        req_24h_total: req24Total,
        req_24h_5xx: req24_5xx,
      },
      errors_live_breakdown: {
        window_label: resetActive ? "초기화 이후" : "최근 1h",
        reset_active: resetActive,
        reset_at: resetActive ? conditionResetAt : null,
        ...bLive,
        req_1h_total: req1hTotal,
        req_1h_5xx: req1h_5xx,
        req_1h_internal_5xx: req1hInternal5xx,
      },
    },
    skills: skillStatuses(skillEvidence, k),
    // 성능 실측: 이번 요청의 서버 실측값(DB·통계 집계)과 저장된 실측 이력
    perf: {
      current: { db_ms: dbMs, stats_ms: Date.now() - tStats },
      history: perfHist,
    },
    requests: {
      counting_since: counting?.since ?? null,
      today: totals?.today ?? 0,
      d7: totals?.d7 ?? 0,
      d30: totals?.d30 ?? 0,
      total: totals?.total ?? 0,
      by_group_7d: byGroup,
      by_status_7d: byStatus,
      hourly_today: hourly,
      daily_14d: daily,
      daily_30d: daily30,
      errors_14d: errDaily,
      errors_detail: errDetail,
    },
    // 에러 원인 정리: api_errors(30일)를 종류별로 묶은 그룹 + 해석
    error_summary: (() => {
      const cutoff7 = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 19).replace("T", " ");
      return {
        total_30d: apiErrorRows.length,
        total_7d: apiErrorRows.filter((x) => x.created_at >= cutoff7).length,
        groups: summarizeApiErrors(apiErrorRows).slice(0, 20),
      };
    })(),
    quota,
    menus,
    note_kinds: noteKinds,
    users: misc?.users ?? null,
    passkeys: misc?.passkeys ?? null,
    passkey_fresh: misc?.passkey_fresh ?? null,
    tables,
  };
}


