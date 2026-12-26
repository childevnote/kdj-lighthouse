import { DEFAULT_USER_ID, SECURITY_HEADERS } from "../config.js";
import {
  HttpError,
  json,
  readTextLimited,
  parseJsonBody,
  parsePositiveInt,
  clampInt,
} from "../lib/http.js";
import { likePat, kstNow, kstToday } from "../lib/validate.js";
import {
  uidOf,
  execBatch,
  ensureIdempotency,
  ensureVersionColumns,
  ensureNotePins,
  ensureFileRefs,
  ensureFilesSchema,
  fileRefSyncDescs,
  ensureRegistry,
} from "../lib/db.js";
import {
  HISTORY_BYTES_EXPR,
  ensureHistory,
  historyInsertDesc,
  recordHistory,
  HISTORY_RETENTION_DAYS,
  historyCutoffIso,
  markHistoryPruned,
  rowChangeDesc,
  atomicWrite,
  isUnrestorableSettingRow,
  inverseDescs,
  currentStateOf,
  RESTORE_POINT_LIMIT,
} from "../lib/history.js";
import {
  currentSessionVersion,
  setSessionVersionCache,
  sessionValid,
} from "../lib/auth.js";
import {
  ensureWorkouts,
  ensureAssets,
  ensureBenefitLedger,
  ensureExpenseSource,
} from "../lib/schema.js";
import {
  PERF_DAILY_LIMIT,
  PERF_RETENTION_DAYS,
  PERF_API_DEF,
  ensurePerfSamples,
  perfInt,
  perfMedian,
  perfHistory,
  evaluateAdminCondition,
  adminStats,
  recordApiErrorThrottled,
} from "../lib/telemetry.js";

export async function handleAdminHistory(request, env, db, url, segs) {
  // 관리 기록/복원은 로그인 세션 전용 (API 토큰 단독 접근 차단)
  if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
  await Promise.all([ensureHistory(db), ensureNotePins(db), ensureFileRefs(db)]);

  if (request.method === "GET" && segs.length === 2) {
    const limit = clampInt(url.searchParams.get("limit"), 50, 1, 200);
    const offset = clampInt(url.searchParams.get("offset"), 0, 0, 100000);
    const menu = (url.searchParams.get("menu") || "").trim();
    const actor = (url.searchParams.get("actor") || "").trim();
    const q = (url.searchParams.get("q") || "").trim();
    const from = (url.searchParams.get("from") || "").trim();
    const to = (url.searchParams.get("to") || "").trim();
    let where = "user_id = ?";
    const binds = [uidOf(db)];
    if (menu) { where += " AND menu = ?"; binds.push(menu); }
    if (actor) { where += " AND actor = ?"; binds.push(actor); }
    if (q) {
      where += " AND (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\')";
      binds.push(likePat(q), likePat(q));
    }
    if (from) { where += " AND created_at >= ?"; binds.push(from); }
    if (to) { where += " AND created_at <= ?"; binds.push(to); }
    const [rowsRes, countRes, menusRes] = await Promise.all([
      db.prepare(`SELECT id, created_at, actor, entity, entity_id, menu, title, action,
                    summary, batch_id, restored_from,
                    (before_json IS NOT NULL) AS has_before,
                    (after_json IS NOT NULL) AS has_after
                  FROM history WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
        .bind(...binds, limit, offset).all(),
      db.prepare(`SELECT COUNT(*) AS c FROM history WHERE ${where}`).bind(...binds).first(),
      db.prepare("SELECT DISTINCT menu FROM history WHERE user_id = ? ORDER BY menu")
        .bind(uidOf(db)).all(),
    ]);
    return json({
      history: rowsRes.results,
      total: countRes?.c ?? 0,
      menus: menusRes.results.map((r) => r.menu),
    });
  }

  // 오래된 변경 기록 수동 정리 (90일 지난 기록 전체 삭제, 세션 전용은 위에서 검사)
  if (segs.length === 3 && segs[2] === "prune" && request.method === "POST") {
    const cutoff = historyCutoffIso();
    const stat = await db.prepare(
      `SELECT COUNT(*) AS c, MIN(created_at) AS oldest, MAX(created_at) AS newest,
              COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) AS bytes
       FROM history WHERE user_id = ? AND created_at < ?`
    ).bind(uidOf(db), cutoff).first();
    const count = stat?.c ?? 0;
    if (count > 0) {
      await db.prepare("DELETE FROM history WHERE user_id = ? AND created_at < ?")
        .bind(uidOf(db), cutoff).run();
      markHistoryPruned(uidOf(db));
      await recordHistory(db, {
        actor: "사용자", entity: "history", entityId: null,
        menu: "관리", title: "변경 기록 정리", action: "삭제",
        summary: `오래된 변경 기록 ${count}건 정리 (${HISTORY_RETENTION_DAYS}일 이전, 복원 불가)`,
        before: { pruned: count, cutoff, oldest: stat.oldest, newest: stat.newest },
        after: null,
      });
    }
    return json({
      ok: true, deleted: count, cutoff,
      retention_days: HISTORY_RETENTION_DAYS,
      freed_est_bytes: stat?.bytes ?? 0,
      oldest: stat?.oldest ?? null, newest: stat?.newest ?? null,
    });
  }

  if (segs.length === 4 && segs[3] === "preview" && request.method === "GET") {
    const id = parsePositiveInt(segs[2]);
    if (!id) return json({ error: "bad id" }, 400);
    const mode = url.searchParams.get("mode") === "point" ? "point" : "single";
    const target = await db.prepare("SELECT * FROM history WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), id).first();
    if (!target) return json({ error: "not found" }, 404);
    if (target.entity === "passkeys") {
      return json({ error: "패스키 등록 기록은 복원할 수 없습니다." }, 400);
    }
    if (target.entity === "files") {
      return json({ error: "삭제된 파일은 데이터가 보관되지 않아 복원할 수 없습니다." }, 400);
    }
    if (target.entity === "history") {
      return json({ error: "변경 기록 정리 기록은 복원할 수 없습니다." }, 400);
    }
    if (mode === "single" && isUnrestorableSettingRow(target)) {
      return json({ error: "보안·전용 설정 기록은 복원할 수 없습니다." }, 400);
    }
    const rows = mode === "point"
      ? (await db.prepare(
          "SELECT id, created_at, actor, menu, title, action, summary FROM history WHERE user_id = ? AND id >= ? ORDER BY id DESC LIMIT ?")
          .bind(uidOf(db), id, RESTORE_POINT_LIMIT + 1).all()).results
      : [target];
    const laterSame = mode === "single"
      ? (await db.prepare(
          "SELECT COUNT(*) AS c FROM history WHERE user_id = ? AND entity = ? AND entity_id IS ? AND id > ?")
          .bind(uidOf(db), target.entity, target.entity_id, id).first())?.c ?? 0
      : 0;
    return json({
      mode, count: rows.length, over_limit: rows.length > RESTORE_POINT_LIMIT,
      later_same_entity: laterSame,
      items: rows.slice(0, 50).map((r) => ({
        id: r.id, created_at: r.created_at, actor: r.actor, menu: r.menu,
        title: r.title, action: r.action, summary: r.summary,
      })),
    });
  }

  if (segs.length === 4 && segs[3] === "restore" && request.method === "POST") {
    const id = parsePositiveInt(segs[2]);
    if (!id) return json({ error: "bad id" }, 400);
    const b = await parseJsonBody(request).catch(() => ({}));
    const mode = b.mode === "point" ? "point" : "single";
    const rows = mode === "point"
      ? (await db.prepare(
          "SELECT * FROM history WHERE user_id = ? AND id >= ? ORDER BY id DESC LIMIT ?")
          .bind(uidOf(db), id, RESTORE_POINT_LIMIT + 1).all()).results
      : (await db.prepare("SELECT * FROM history WHERE user_id = ? AND id = ?")
          .bind(uidOf(db), id).all()).results;
    if (!rows.length) return json({ error: "not found" }, 404);
    if (rows.length > RESTORE_POINT_LIMIT) {
      return json({ error: `한 번에 ${RESTORE_POINT_LIMIT}건까지만 복원할 수 있습니다. 더 최근 시점을 선택해주세요.` }, 400);
    }
    if (rows.some((r) => r.entity === "passkeys")) {
      return json({ error: "패스키 등록 기록이 포함돼 있어 복원할 수 없습니다." }, 400);
    }
    if (rows.some((r) => r.entity === "files" || r.entity === "history")) {
      return json({ error: "파일 삭제·변경 기록 정리 기록이 포함돼 있어 복원할 수 없습니다." }, 400);
    }
    if (mode === "single" && isUnrestorableSettingRow(rows[0])) {
      return json({ error: "보안·전용 설정 기록은 복원할 수 없습니다." }, 400);
    }
    const restorableRows = mode === "point"
      ? rows.filter((r) => !isUnrestorableSettingRow(r))
      : rows;
    if (!restorableRows.length) {
      return json({ error: "보안·전용 설정 기록은 복원할 수 없습니다." }, 400);
    }
    const batchId = "restore-" + Date.now().toString(36) + "-" +
      crypto.randomUUID().slice(0, 8);
    // 현재 상태는 역적용 전에 전부 읽어 복원 기록의 before로 남긴다.
    // 같은 대상이 여러 번 바뀌었으면 역순 적용이므로 첫(최신) 현재 상태만 정확하면 된다.
    const descs = [];
    for (const row of restorableRows) {
      const current = await currentStateOf(db, row);
      descs.push(...inverseDescs(row, current, batchId, uidOf(db)));
    }
    await execBatch(db, descs);
    return json({ ok: true, restored: restorableRows.length, batch_id: batchId });
  }

  return null;
}


// ---- 백업 내보내기 · 전 기기 로그아웃 (세션 전용) ----

// 백업 범위 정본 (RULES.md): 사용자 데이터 전체 + 혜택 원장.
// 제외: 인증 비밀(passkeys·shortcut_tokens·session_version), 단기 운영 데이터
// (auth_attempts·req_stats·d1_usage·api_errors·news_items·perf_samples).
const BACKUP_TABLES = [
  "users", "settings", "holdings", "transactions", "reports", "events",
  "expenses", "notes", "files", "registry", "assets", "asset_snapshots", "history", "workout_logs",
  "exercise_muscle_targets", "exercise_target_aliases", "shortcut_benefit_lines",
];
const BACKUP_EXCLUDED_TABLES = {
  passkeys: "인증 비밀 — 새 기기에서 재등록",
  shortcut_tokens: "인증 비밀(해시) — 관리 페이지에서 재발급",
  auth_attempts: "단기 운영 데이터",
  req_stats: "단기 운영 통계",
  d1_usage: "단기 운영 통계",
  api_errors: "30일 보관 에러 기록",
  perf_samples: "성능 실측 적재 (하루 최대 20건 · 365일 보관 운영 데이터)",
  news_items: "7일 보관 뉴스 정리본(재수집 가능)",
};

const SHARED_BACKUP_TABLES = new Set(["exercise_muscle_targets", "exercise_target_aliases"]);

export async function handleBackup(db) {
  const uid = uidOf(db);
  await Promise.all([ensureHistory(db), ensureRegistry(db), ensureAssets(db), ensureWorkouts(db),
    ensureVersionColumns(db), ensureNotePins(db), ensureBenefitLedger(db), ensureExpenseSource(db),
    ensureFilesSchema(db)]);
  const tables = {};
  const failedTables = [];
  await Promise.all(BACKUP_TABLES.map(async (t) => {
    try {
      if (t === "users") {
        tables[t] = (await db.prepare("SELECT * FROM users WHERE id = ?").bind(uid).all()).results;
      } else if (SHARED_BACKUP_TABLES.has(t)) {
        tables[t] = (await db.prepare(`SELECT * FROM ${t}`).all()).results;
      } else {
        tables[t] = (await db.prepare(`SELECT * FROM ${t} WHERE user_id = ?`).bind(uid).all()).results;
      }
    } catch { tables[t] = []; failedTables.push(t); }
  }));
  // 불완전 백업이 성공으로 보이면 안 된다 — 실패 테이블을 본문에 명시
  // 세션 버전은 백업에 넣지 않는다 (복원 시 옛 세션 부활 방지)
  if (Array.isArray(tables.settings)) {
    tables.settings = tables.settings.filter((r) => r.key !== "session_version");
  }
  const body = JSON.stringify({
    exported_at: new Date().toISOString(),
    app: "kdj-lighthouse",
    user_id: uid,
    schema_version: 2,
    complete: failedTables.length === 0,
    ...(failedTables.length ? { failed_tables: failedTables } : {}),
    included_tables: BACKUP_TABLES,
    excluded_tables: BACKUP_EXCLUDED_TABLES,
    counts: Object.fromEntries(BACKUP_TABLES.map((t) => [t, (tables[t] || []).length])),
    tables,
  });
  const day = kstToday().replace(/-/g, "");
  return new Response(body, {
    headers: {
      ...SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="kdj-backup-${day}.json"`,
      "cache-control": "no-store",
    },
  });
}

// 백업 가져오기 복원 (세션 전용). 백업에 든 테이블만 통째로 교체한다.
// 전체를 한 batch(트랜잭션)로 실행해 중간 실패 시 기존 데이터가 그대로 남는다.
// 인증 비밀(passkeys·shortcut_tokens·session_version)은 백업에 없어 건드리지 않는다.
export async function handleBackupImport(request, db) {
  let raw = "";
  try {
    raw = await readTextLimited(request, 64 * 1024 * 1024);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: "백업 파일이 너무 큽니다." }, e.status);
    raw = "";
  }
  if (!raw) {
    return json({ error: "백업 파일이 비었거나 너무 큽니다." }, 400);
  }
  let data;
  try { data = JSON.parse(raw); } catch {
    return json({ error: "백업 JSON 형식이 올바르지 않습니다." }, 400);
  }
  if (!data || data.app !== "kdj-lighthouse" || !data.tables
      || typeof data.tables !== "object" || Array.isArray(data.tables)) {
    return json({ error: "KDJ Lighthouse 백업 파일이 아닙니다." }, 400);
  }
  if (data.complete === false) {
    return json({ error: "불완전한 백업이라 복원할 수 없습니다. 완전한 백업을 다시 받아 주세요." }, 400);
  }
  await Promise.all([ensureHistory(db), ensureRegistry(db), ensureAssets(db),
    ensureWorkouts(db), ensureVersionColumns(db), ensureNotePins(db), ensureBenefitLedger(db),
    ensureExpenseSource(db), ensureIdempotency(db), ensureFilesSchema(db), ensureFileRefs(db)]);
  const uid = uidOf(db);
  const targetTables = BACKUP_TABLES.filter((t) => t !== "users" && data.tables[t] !== undefined);
  const pragmaCols = new Map(await Promise.all(targetTables.map(async (t) => [
    t,
    (await db.prepare(`PRAGMA table_info(${t})`).all()).results.map((c) => c.name),
  ])));
  const plans = [];
  for (const t of targetTables) {
    const rows = data.tables[t];
    if (!Array.isArray(rows)) {
      return json({ error: `백업 테이블 형식이 올바르지 않습니다: ${t}` }, 400);
    }
    const cols = pragmaCols.get(t) || [];
    if (!cols.length) continue;
    const hasUserId = cols.includes("user_id");
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        return json({ error: `백업 행 형식이 올바르지 않습니다: ${t}` }, 400);
      }
      if (hasUserId && "user_id" in row && Number(row.user_id) !== uid) {
        return json({ error: `백업 user_id가 일치하지 않습니다: ${t}` }, 400);
      }
      if (t === "notes" && typeof row.meta === "string" && row.meta !== "") {
        try { JSON.parse(row.meta); } catch {
          return json({ error: "노트 meta JSON 형식이 올바르지 않습니다." }, 400);
        }
      }
    }
    plans.push({ t, cols, rows, hasUserId });
  }
  const descs = [];
  const counts = {};
  // FK 자식 테이블부터 삭제(예: shortcut_benefit_lines → expenses). 사용자 테이블은 user_id로 격리한다.
  for (let i = plans.length - 1; i >= 0; i--) {
    const { t, hasUserId } = plans[i];
    if (t === "settings") {
      // 세션 버전은 삭제·복원하지 않는다 (복원 시 옛 세션 부활 및 현재 세션 만료 방지)
      descs.push({
        sql: "DELETE FROM settings WHERE user_id = ? AND key != 'session_version'",
        binds: [uid],
      });
    } else if (hasUserId) {
      descs.push({ sql: `DELETE FROM ${t} WHERE user_id = ?`, binds: [uid] });
    } else if (uid === DEFAULT_USER_ID) {
      descs.push({ sql: `DELETE FROM ${t}`, binds: [] });
    }
  }
  for (const { t, cols, rows, hasUserId } of plans) {
    const isSharedNonOwner = !hasUserId && uid !== DEFAULT_USER_ID;
    for (const row of rows) {
      // 세션 버전은 복원하지 않는다 (옛 세션 부활 방지)
      if (t === "settings" && row.key === "session_version") continue;
      const useCols = cols.filter((c) => c in row);
      if (!useCols.length) continue;
      if (hasUserId && !useCols.includes("user_id")) useCols.push("user_id");
      const binds = useCols.map((c) => {
        if (c === "user_id" && hasUserId && !(c in row)) return uid;
        const v = row[c];
        return v === undefined || typeof v === "object" && v !== null ? null : v;
      });
      descs.push({
        sql: `${isSharedNonOwner ? "INSERT OR IGNORE" : "INSERT"} INTO ${t} (${useCols.join(", ")}) VALUES (${useCols.map(() => "?").join(", ")})`,
        binds,
      });
      counts[t] = (counts[t] || 0) + 1;
    }
  }
  // 노트/리포트가 복원되면 file_refs를 함께 동기화한다
  const restoredEntities = plans.filter((p) => p.t === "notes" || p.t === "reports");
  for (const { t, rows } of restoredEntities) {
    descs.push({ sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ?", binds: [uid, t] });
    for (const row of rows) {
      if (row.id != null && row.body) {
        descs.push(...fileRefSyncDescs(uid, t, Number(row.id), row.body, { deleteOld: false }));
      }
    }
  }
  descs.push(historyInsertDesc({
    userId: uid,
    actor: "사용자", entity: "backup", entityId: null,
    menu: "관리", title: "백업 가져오기", action: "복원",
    summary: `백업 가져오기 복원 (${Object.entries(counts)
      .map(([t, n]) => `${t} ${n}건`).join(" · ")})`,
    before: null, after: null,
  }));
  await execBatch(db, descs);
  return json({ ok: true, counts });
}

export async function handleLogoutAll(env, db) {
  const uid = uidOf(db);
  const cur = await currentSessionVersion(env, uid);
  const next = cur + 1;
  await db.prepare(
    `INSERT INTO settings (user_id, key, value) VALUES (?, 'session_version', ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`
  ).bind(uid, JSON.stringify(next)).run();
  setSessionVersionCache(uid, next);
  await recordHistory(db, {
    userId: uid,
    actor: "사용자", entity: "settings", entityId: null,
    menu: "인증", title: "세션", action: "수정",
    summary: "전 기기 로그아웃 (세션 버전 " + cur + " → " + next + ")",
    before: { session_version: cur }, after: { session_version: next },
  }).catch(() => {});
  return json({ ok: true, session_version: next }, 200, [
    ["set-cookie", "kdj_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"],
  ]);
}


export async function handlePerfSample(request, db) {
  const body = await parseJsonBody(request, 16 * 1024).catch(() => ({}));
  const sample = {
    ttfb_ms: perfInt(body?.ttfb_ms, 60000),
    api_ms: perfInt(body?.api_ms, 60000),
    db_ms: perfInt(body?.db_ms, 60000),
    stats_ms: perfInt(body?.stats_ms, 60000),
    font_bytes: perfInt(body?.font_bytes, 10 * 1024 * 1024),
    viewport_w: perfInt(body?.viewport_w, 10000),
    // 구 클라이언트(정의 미전송)는 1로 기록해 현행 중앙값에서 제외한다.
    api_def: Number(body?.api_def) === PERF_API_DEF ? PERF_API_DEF : 1,
  };
  if (sample.api_ms == null && sample.db_ms == null && sample.ttfb_ms == null) {
    return json({ error: "성능 실측 값이 없습니다." }, 400);
  }
  await ensurePerfSamples(db);
  const today = kstToday();
  // 하루 상한을 INSERT 한 문장 안에서 검사해 동시 요청에도 20건을 넘지 않는다.
  const ins = await db.prepare(
    `INSERT INTO perf_samples
       (user_id, day, created_at, ttfb_ms, api_ms, api_def, db_ms, stats_ms, font_bytes, viewport_w)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE (SELECT COUNT(*) FROM perf_samples WHERE user_id = ? AND day = ?) < ?`
  ).bind(uidOf(db), today, new Date().toISOString(),
    sample.ttfb_ms, sample.api_ms, sample.api_def, sample.db_ms, sample.stats_ms,
    sample.font_bytes, sample.viewport_w,
    uidOf(db), today, PERF_DAILY_LIMIT).run();
  const recorded = (ins.meta?.changes ?? 0) > 0;
  if (recorded) {
    const cutoff = new Date(kstNow().getTime() - PERF_RETENTION_DAYS * 86400000)
      .toISOString().slice(0, 10);
    await db.prepare("DELETE FROM perf_samples WHERE user_id = ? AND day < ?")
      .bind(uidOf(db), cutoff).run().catch(() => {});
  }
  return json({ ok: true, recorded, history: await perfHistory(db) });
}


// ---- 주간·수동 관리 문서 ----
// 매주 전체 컨디션·인프라 구성도 상태·성능 실측을 하나의 문서(admindoc)로
// 쌓는다. 관리 화면 성능 탭을 열 때 이번 주 문서가 없으면 자동 생성하고(멱등),
// 성능 탭의 「수동 생성」으로 그 시점의 성능 실측 스냅샷을 새 문서로 추가할 수 있다.
// 개선치는 이전 기록(수동=직전 admindoc, 주간=직전 주간 문서·없으면 지난 7일 중앙값)
// 대비 %이며, 좋아지면 양수·나빠지면 음수다.
const WEEKLY_PERF_KEYS = [
  ["ttfb_ms", "TTFB", "ms"], ["api_ms", "API 왕복", "ms"],
  ["db_ms", "DB 응답", "ms"], ["stats_ms", "통계 집계", "ms"],
  ["font_bytes", "폰트 전송", "bytes"],
];
function weeklyDocMonday() {
  const k = kstNow();
  const monday = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(),
    k.getUTCDate() - ((k.getUTCDay() + 6) % 7)));
  return monday.toISOString().slice(0, 10);
}
const fmtWeeklyVal = (v, unit) => v == null ? "측정 없음"
  : unit === "bytes" ? `${(v / 1024).toFixed(1)}KB` : `${Math.round(v)}ms`;
const fmtWeeklyPct = (v) => v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const pickPerfNum = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1e9 ? Math.round(n) : null;
};
export async function handleConditionReset(db, actor) {
  const resetAt = new Date().toISOString().slice(0, 19).replace("T", " ");
  const before = await db.prepare(
    "SELECT key, value FROM settings WHERE user_id = ? AND key = 'condition_reset_at'")
    .bind(uidOf(db)).first();
  await atomicWrite(db, [{
    sql: `INSERT INTO settings (user_id, key, value) VALUES (?, 'condition_reset_at', ?)
          ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
    binds: [uidOf(db), JSON.stringify(resetAt)],
  }], [rowChangeDesc(actor, "settings", before,
    { key: "condition_reset_at", value: JSON.stringify(resetAt) }, "수정", true, false, uidOf(db))]);
  return json({ ok: true, condition_reset_at: resetAt });
}

export async function handleWeeklyDoc(request, env, db, actor) {
  const body = await parseJsonBody(request).catch(() => ({}));
  const manual = body?.manual === true;
  const monday = weeklyDocMonday();
  await Promise.all([ensureVersionColumns(db), ensureNotePins(db), ensurePerfSamples(db)]);
  if (!manual) {
    // 주간 문서는 date = monday(YYYY-MM-DD)로 저장되므로 idx_notes_user_kind(user_id, kind, date)를 직접 탄다.
    const existing = await db.prepare(
      `SELECT id FROM notes WHERE user_id = ? AND kind = 'admindoc' AND date = ?
       ORDER BY id DESC LIMIT 1`).bind(uidOf(db), monday).first();
    if (existing) return json({ ok: true, created: false, id: existing.id, week_key: monday });
  }

  const stats = await adminStats(env, request, db);
  const today = kstToday();
  const since14 = new Date(Date.parse(today) - 13 * 86400000).toISOString().slice(0, 10);
  const [samples, prevDoc] = await Promise.all([
    db.prepare(
      `SELECT day, ttfb_ms, api_ms, api_def, db_ms, stats_ms, font_bytes FROM perf_samples
       WHERE user_id = ? AND day >= ? ORDER BY day, id`).bind(uidOf(db), since14).all().then((r) => r.results),
    // 수동 생성은 직전 문서(같은 날 포함)와, 주간 생성은 이전 주간 문서와 비교
    manual
      ? db.prepare(
          `SELECT id, title, date, meta FROM notes WHERE user_id = ? AND kind = 'admindoc'
           ORDER BY id DESC LIMIT 1`).bind(uidOf(db)).first()
      : db.prepare(
          `SELECT id, title, date, meta FROM notes WHERE user_id = ? AND kind = 'admindoc' AND date < ?
           ORDER BY date DESC, id DESC LIMIT 1`).bind(uidOf(db), monday).first(),
  ]);
  const medianWindow = (fromAgo, toAgo, key) => perfMedian(samples.filter((r) => {
    if (key === "api_ms" && Number(r.api_def) !== PERF_API_DEF) return false;
    const ago = Math.round((Date.parse(today) - Date.parse(r.day)) / 86400000);
    return ago >= fromAgo && ago <= toAgo;
  }).map((r) => r[key]));
  const perfValues = {}, perfPrev7 = {};
  const clientPerf = manual && body?.perf && typeof body.perf === "object" ? body.perf : null;
  const latestSample = samples.length ? samples[samples.length - 1] : null;
  const latestApiSample = [...samples].reverse()
    .find((r) => Number(r.api_def) === PERF_API_DEF) || null;
  const serverPerf = {
    db_ms: pickPerfNum(stats.perf?.current?.db_ms ?? stats.health?.db_ms),
    stats_ms: pickPerfNum(stats.perf?.current?.stats_ms),
  };
  for (const [key] of WEEKLY_PERF_KEYS) {
    if (manual) {
      if (key === "db_ms" || key === "stats_ms") {
        perfValues[key] = serverPerf[key] ?? pickPerfNum(clientPerf?.[key]) ?? pickPerfNum(latestSample?.[key]);
      } else if (key === "api_ms") {
        // 현행 정의(핑 3회 중앙값)로 잰 값만 문서에 기록한다.
        perfValues[key] = Number(clientPerf?.api_def) === PERF_API_DEF
          ? pickPerfNum(clientPerf?.api_ms) ?? pickPerfNum(latestApiSample?.api_ms)
          : pickPerfNum(latestApiSample?.api_ms);
      } else {
        perfValues[key] = pickPerfNum(clientPerf?.[key]) ?? pickPerfNum(latestSample?.[key]);
      }
    } else {
      perfValues[key] = medianWindow(0, 6, key);
    }
    perfPrev7[key] = medianWindow(7, 13, key);
  }
  let prevValues = perfPrev7;
  let prevDocTitle = null;
  let prevApiDef = null;
  try {
    const pm = prevDoc?.meta ? JSON.parse(prevDoc.meta) : null;
    if (pm?.perf_values && typeof pm.perf_values === "object") {
      prevValues = { ...perfPrev7, ...pm.perf_values };
      prevDocTitle = prevDoc.title || null;
      prevApiDef = Number(pm.perf_api_def) || 1;
      // 정의가 다른 이전 API 값은 이전 기록·개선치 모두 표시하지 않는다.
      if (prevApiDef !== PERF_API_DEF) prevValues = { ...prevValues, api_ms: null };
    }
  } catch { /* 이전 문서 메타가 깨졌으면 지난 7일 기준 */ }
  const improvement = {};
  for (const [key] of WEEKLY_PERF_KEYS) {
    const cur = perfValues[key], prev = prevValues[key];
    improvement[key] = cur != null && prev > 0 ? Math.round(((prev - cur) / prev) * 1000) / 10 : null;
  }

  const h = stats.health || {}, hx = stats.health_extra || {}, q = stats.quota || {};
  const skills = stats.skills || [];
  const err24 = hx.errors_24h ?? 0;
  const condEval = evaluateAdminCondition(stats, {
    dbMedian7d: medianWindow(0, 6, "db_ms"),
    statsMedian7d: medianWindow(0, 6, "stats_ms"),
    apiMedian7d: medianWindow(0, 6, "api_ms"),
  });
  const condition = condEval.condition;
  const condReasonText = condEval.reasons.length ? ` (판정 근거: ${condEval.reasons.join(", ")})` : "";
  const condRows = condEval.areas.map((a) => `| ${a.name} | ${a.status} | ${a.detail} |`).join("\n");
  const quotaPct = (used, limit) => limit ? Math.round(((used || 0) / limit) * 1000) / 10 : null;
  const lim = q.limits || {};
  const skillLabel = { ok: "정상", due: "실행 대기", late: "지연", unknown: "확인 불가" };
  const perfRows = WEEKLY_PERF_KEYS.map(([key, label, unit]) =>
    `| ${label} | ${fmtWeeklyVal(perfValues[key], unit)} | ${fmtWeeklyVal(prevValues[key], unit)} | ${fmtWeeklyPct(improvement[key])} |`).join("\n");
  const k = kstNow();
  const hh = String(k.getUTCHours()).padStart(2, "0");
  const mm = String(k.getUTCMinutes()).padStart(2, "0");
  const perfHeading = manual
    ? "## 성능 실측 (수동 기록 · 직전 버전 대비)"
    : "## 성능 실측 (최근 7일 중앙값 vs 이전 기록)";
  const perfNote = manual
    ? `기록 시각: ${today} ${hh}:${mm} KST · 비교 기준: ${prevDocTitle || "지난 7일 중앙값"}. 개선치는 양수면 개선, 음수면 악화입니다.`
    : `표본: 최근 14일 ${samples.length}건 (관리 화면을 열 때마다 적재, 하루 최대 20건). 개선치는 양수면 개선, 음수면 악화입니다.`;
  const bodyMd = [
    `## 전체 컨디션: ${condition}${condReasonText}`,
    "",
    "| 영역 | 상태 | 요약 |",
    "|---|---|---|",
    condRows,
    "",
    `- 데이터베이스(D1): ${h.db_ok ? "정상" : "이상"} · 응답 ${h.db_ms ?? "-"}ms`,
    `- 최근 24시간 에러: 전체 ${err24}건 · 최근 7일 요청 ${stats.requests?.d7 ?? "-"}건${hx.errors_live_breakdown?.reset_active ? ` · 기준 시각 초기화 ${hx.condition_reset_at} UTC` : ""}`,
    `- DB 저장공간: ${q.d1_storage_bytes != null ? (q.d1_storage_bytes / 1048576).toFixed(1) + "MB" : "확인 불가"} / 500MB`,
    `- Pages 빌드(이번 달): ${q.pages_builds_used ?? "확인 불가"} / ${lim.pages_builds_month ?? 500}회`,
    "",
    "## 인프라 구성도 상태",
    "",
    `- Cloudflare Pages·Worker (esbuild 해시 번들·SW v5·버퍼 텔레메트리): 요청 카운팅 오늘 ${stats.requests?.today ?? "-"}건`,
    `- D1: Workers 요청 오늘(UTC) ${q.workers_requests_today_utc ?? "-"}건 (${quotaPct(q.workers_requests_today_utc, lim.workers_requests_day) ?? "-"}%) · 행 읽기 ${q.d1_rows_read_today_utc ?? "-"} · 행 쓰기 ${q.d1_rows_written_today_utc ?? "-"}`,
    `- 뉴스 크론: 수집 ${hx.news?.count ?? "-"}건 · 최근 수집 ${hx.news?.fresh ?? "기록 없음"}`,
    `- 단축어: 토큰 ${hx.shortcut?.tokens ?? "-"}개 · 최근 사용 ${hx.shortcut?.fresh ?? "기록 없음"}`,
    ...skills.map((x) => `- 스킬 ${x.name} (${x.schedule}): ${skillLabel[x.status] || x.status}${x.delay_hours != null ? ` (${x.delay_hours}h)` : ""}${x.evidence_at ? ` · 근거 ${x.evidence_at}` : ""}`),
    "",
    perfHeading,
    "",
    "| 항목 | 이번 기록 | 이전 기록 | 개선치 |",
    "|---|---|---|---|",
    perfRows,
    "",
    perfNote,
  ].join("\n");
  const docDate = manual ? today : monday;
  const title = manual ? `${today} ${hh}:${mm} 성능실측` : `${monday} 주간 점검`;
  const meta = {
    week_key: monday, condition,
    condition_reasons: condEval.reasons,
    condition_areas: condEval.areas,
    trigger: manual ? "manual" : "weekly",
    ...(prevDoc?.id ? { prev_doc_id: prevDoc.id, prev_doc_title: prevDocTitle } : {}),
    perf_values: perfValues, perf_prev_values: prevValues,
    perf_improvement: improvement, perf_api_def: PERF_API_DEF,
    generated_at: new Date().toISOString(),
  };
  const created = { id: null, user_id: uidOf(db), kind: "admindoc", title, date: docDate,
    meta: JSON.stringify(meta), body: bodyMd, notion_url: null, pinned_at: null, version: 1 };
  const results = await atomicWrite(db, [{
    sql: `INSERT INTO notes (user_id, kind, title, date, meta, body, notion_url, pinned_at)
          VALUES (?, 'admindoc', ?, ?, ?, ?, NULL, NULL)`,
    binds: [uidOf(db), title, docDate, created.meta, bodyMd],
  }], [rowChangeDesc(actor, "notes", null, created, null, false, true)]);
  const rowId = Number(results[0]?.meta?.last_row_id);
  return json({
    ok: true, created: true, manual, id: rowId, title, week_key: monday, condition,
    condition_reasons: condEval.reasons,
    condition_areas: condEval.areas,
    ...(prevDoc?.id ? { prev_doc_id: prevDoc.id, prev_doc_title: prevDocTitle } : {}),
    perf_values: perfValues, perf_prev_values: prevValues, perf_improvement: improvement,
    perf_api_def: PERF_API_DEF,
  });
}

export async function handleClientError(request, db, actor) {
  let body = {};
  try {
    body = await parseJsonBody(request, 16 * 1024);
  } catch (e) {
    if (e instanceof HttpError && e.status === 413) {
      return json({ error: e.message }, 413);
    }
  }
  const message = String(body?.message || "").trim().slice(0, 1000);
  if (/^ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/i.test(message)) {
    return json({ ok: true, ignored: true });
  }
  if (message) {
    const ctxLabel = [body?.context, body?.path].filter(Boolean).join(" ").slice(0, 160);
    await recordApiErrorThrottled(db, {
      root: "client-error", method: "POST", actor, status: null,
      message: ctxLabel ? `[${ctxLabel}] ${message}` : message,
      stack: String(body?.stack || "").slice(0, 4000),
    });
  }
  return json({ ok: true });
}

export async function handleAdminPasskeys(request, db, segs) {
  if (segs.length === 2 && request.method === "GET") {
    const rows = (await db.prepare(
      "SELECT id, credential_id, transports, counter, created_at FROM passkeys WHERE user_id = ? ORDER BY id"
    ).bind(uidOf(db)).all()).results;
    return json({ passkeys: rows.map((r) => ({
      id: r.id, tail: String(r.credential_id || "").slice(-6),
      transports: r.transports, counter: r.counter, created_at: r.created_at,
    })) });
  }
  if (segs.length === 3 && request.method === "DELETE") {
    const pkId = parsePositiveInt(segs[2]);
    if (!pkId) return json({ error: "bad id" }, 400);
    const cnt = await db.prepare("SELECT COUNT(*) AS c FROM passkeys WHERE user_id = ?")
      .bind(uidOf(db)).first();
    if ((cnt?.c || 0) <= 1) return json({ error: "마지막 패스키는 삭제할 수 없습니다." }, 400);
    const del = await db.prepare("DELETE FROM passkeys WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), pkId).run();
    if (!del.meta?.changes) return json({ error: "not found" }, 404);
    await recordHistory(db, {
      actor: "사용자", entity: "passkeys", entityId: pkId,
      menu: "인증", title: "패스키 삭제", action: "삭제",
    }).catch(() => {});
    return json({ ok: true });
  }
  return null;
}

