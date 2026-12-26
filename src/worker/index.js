import {
  DEFAULT_USER_ID,
  SESSION_TTL_SEC,
  CHALLENGE_TTL_SEC,
  KST_OFFSET_MS,
  CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  SAFE_INLINE_MIMES,
  UPLOAD_IMAGE_MAX,
  UPLOAD_VIDEO_MAX,
  UPLOAD_IMAGE_MIMES,
  UPLOAD_VIDEO_MIMES,
  UPLOAD_FILE_MAX,
  UPLOAD_FILE_MIMES,
  EVENT_DATE_RE,
  ISO_DATE_RE,
  EVENT_PRIORITIES,
  EVENT_FOCUSES,
  NOTE_KINDS,
  SETTING_KEY_RE,
  PROTECTED_SETTING_KEYS,
  D1_STORAGE_LIMIT_BYTES,
  STORAGE_WARN_PCT,
  enc,
  dec,
} from "./config.js";
import {
  HttpError,
  json,
  staticCacheControl,
  withStaticHeaders,
  withSecurityHeaders,
  readTextLimited,
  parseJsonBody,
  parsePositiveInt,
  clampInt,
  pageParams,
  numOrNull,
  b64u,
  b64ToBytes,
  b64uDecode,
  timingSafeEq,
} from "./lib/http.js";
import {
  isValidDateStr,
  isValidDateTimeStr,
  likePat,
  nextMonthIso,
  addDaysIsoStr,
  nextMinuteIso,
  snippetSql,
  validatePriorityFocus,
  validateEvent,
  normalizeExpenseMemo,
  validateExpense,
  validateNote,
  kstNow,
  kstToday,
} from "./lib/validate.js";
import {
  uidOf,
  withUserDb,
  ensureOnce,
  isDuplicateColErr,
  isMissingSchemaErr,
  readWithSchemaFallback,
  trackedDb,
  execBatch,
  IDEMPOTENCY_DDL,
  ensureIdempotency,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  fetchRowById,
  VERSIONED_TABLES,
  ensureVersionColumns,
  ensureNotePins,
  versionConflict,
  versionGuardSql,
  FILE_REFS_DDL,
  ensureFileRefs,
  ensureFilesSchema,
  extractFileIds,
  fileRefSyncDescs,
  ensureRegistry,
} from "./lib/db.js";
import {
  HISTORY_DDL,
  HISTORY_IDX_DDL,
  HISTORY_BYTES_EXPR,
  ensureHistory,
  NOTE_KIND_LABELS,
  ENTITY_COLUMNS,
  ENTITY_META,
  HISTORY_FIELD_LABELS,
  changedFields,
  historyInsertDesc,
  recordHistory,
  HISTORY_RETENTION_DAYS,
  historyCutoffIso,
  markHistoryPruned,
  maybePruneHistory,
  rowChangeDesc,
  recordRowChange,
  atomicWrite,
  isUnrestorableSettingRow,
  inverseDescs,
  currentStateOf,
  RESTORE_POINT_LIMIT,
} from "./lib/history.js";

import {
  authorized,
  tokenAllowed,
  currentSessionVersion,
  setSessionVersionCache,
  sessionPayload,
  sessionValid,
  sessionCookie,
  ensureAuthAttempts,
  authRateRetryAfter,
  recordAuthFailure,
  clearAuthFailures,
  tooManyAttempts,
  csrfDenied,
  authRoute,
} from "./lib/auth.js";
import {
  ensureWorkouts,
  ensureAssets,
  ensureShortcutTokens,
  ensureBenefitLedger,
  ensureExpenseSource,
  parseNameAliases,
  withNameAlias,
  expenseNameKey,
  expenseNamesMatch6,
  expenseRowNameMatches6,
  EXPENSE_LOCKABLE_FIELDS,
  parseLockedFields,
  isFieldLocked,
  withLockedFields,
  expenseFieldEq,
} from "./lib/schema.js";
import {
  recordApiError,
  recordApiErrorThrottled,
  classifyApiError,
  summarizeApiErrors,
  ensureReqStats,
  ensureD1Usage,
  CF_LIMITS,
  PERF_BASELINE,
  PERF_DAILY_LIMIT,
  PERF_RETENTION_DAYS,
  ensurePerfSamples,
  perfInt,
  perfMedian,
  perfHistory,
  pathGroup,
  skipTelemetry,
  recordTelemetry,
  fetchTableCounts,
  skillStatuses,
  evaluateAdminCondition,
  adminStats,
} from "./lib/telemetry.js";
import { handleWorkouts } from "./domains/workouts.js";
import { handleNotes } from "./domains/notes.js";
import { handleEvents } from "./domains/events.js";
import { handleAssets } from "./domains/assets.js";
import { handleSettings } from "./domains/settings.js";
import { handleRegistry } from "./domains/registry.js";
import { handleGlobalSearch } from "./domains/search.js";
import {
  handleFileUpload,
  handleFiles,
  handleAdminStorage,
  handleAdminFileDelete,
  handleAdminMigrateR2,
} from "./domains/files.js";
import { getWeather, getWeatherLastError } from "./domains/weather.js";
import { NEWS_SOURCES, getNews } from "./domains/news.js";
import {
  fxAverages,
  getSummary,
  getIndices,
  getIndicesLastError,
  getFx,
  getFxLastError,
  handleHoldings,
  handleTransactions,
  handleReports,
} from "./domains/finance.js";
import {
  handleShortcutExpense,
  handleShortcutBenefit,
  handleAdminShortcutToken,
  handleExpenses,
} from "./domains/expenses.js";


async function handleAdminHistory(request, env, db, url, segs) {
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

// ============================================================================
// Layer 4: Domain Services & API Handlers
// ============================================================================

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

async function handleBackup(db) {
  const uid = uidOf(db);
  await Promise.all([ensureHistory(db), ensureRegistry(db), ensureAssets(db), ensureWorkouts(db),
    ensureVersionColumns(db), ensureNotePins(db), ensureBenefitLedger(db), ensureExpenseSource(db),
    ensureFilesSchema(db)]);
  const tables = {};
  const failedTables = [];
  for (const t of BACKUP_TABLES) {
    try {
      if (t === "users") {
        tables[t] = (await db.prepare("SELECT * FROM users WHERE id = ?").bind(uid).all()).results;
      } else if (SHARED_BACKUP_TABLES.has(t)) {
        tables[t] = (await db.prepare(`SELECT * FROM ${t}`).all()).results;
      } else {
        tables[t] = (await db.prepare(`SELECT * FROM ${t} WHERE user_id = ?`).bind(uid).all()).results;
      }
    } catch { tables[t] = []; failedTables.push(t); }
  }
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
    counts: Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, rows.length])),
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
async function handleBackupImport(request, db) {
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
  const plans = [];
  for (const t of BACKUP_TABLES) {
    if (t === "users") continue; // 사용자 행은 교체하지 않는다 (세션·FK 유지)
    const rows = data.tables[t];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) {
      return json({ error: `백업 테이블 형식이 올바르지 않습니다: ${t}` }, 400);
    }
    const cols = (await db.prepare(`PRAGMA table_info(${t})`).all()).results
      .map((c) => c.name);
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

async function handleLogoutAll(env, db) {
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

// ---- API Dispatcher ----

async function onRequest(context) {
  const { request, env, params, ctx } = context;
  const segs = (params.path || []).filter(Boolean);
  const root = segs[0] || "";
  const url = new URL(request.url);
  const sess = context.session !== undefined ? context.session : await sessionPayload(request, env);
  const reqUid = context.userId ?? sess?.userId ?? DEFAULT_USER_ID;
  const db = withUserDb(env.DB, reqUid);
  let actor = "사용자";

  try {
    // 주체 구분: API 토큰 단독(스킬) vs 로그인 세션(사용자)
    actor = authorized(request, env) && !sess
      ? "스킬" : "사용자";
    let res = null;
    if (root === "summary" && request.method === "GET" && segs.length === 1) {
      res = json(await getSummary(db));
    } else if (root === "fx" && request.method === "GET" && segs.length === 1) {
      const fx = await getFx(db);
      res = fx ? json(fx) : json({ error: "환율 데이터를 가져오지 못했습니다.", detail: getFxLastError() }, 502);
    } else if (root === "indices" && request.method === "GET" && segs.length === 1) {
      const indices = await getIndices(db);
      res = indices ? json(indices) : json({ error: "지수 데이터를 가져오지 못했습니다.", detail: getIndicesLastError() }, 502);
    } else if (root === "weather" && request.method === "GET" && segs.length === 1) {
      const weather = await getWeather(env, db);
      res = weather ? json(weather) : json({ error: "날씨 데이터를 가져오지 못했습니다.", detail: getWeatherLastError() }, 502);
    } else if (root === "news" && request.method === "GET" && segs.length === 1) {
      const tab = url.searchParams.get("tab") || "stocks";
      if (tab !== "stocks" && !NEWS_SOURCES[tab]) {
        res = json({ error: "tab은 stocks|macro|domestic|popular 중 하나여야 합니다." }, 400);
      } else {
        const news = await getNews(tab, { ctx, origin: url.origin, db });
        res = news ? json(news) : json({ error: "뉴스를 가져오지 못했습니다." }, 502);
      }
    } else if (root === "holdings") {
      res = await (request.method === "GET"
        ? readWithSchemaFallback(() => handleHoldings(request, env, db, segs, actor),
            () => ensureVersionColumns(db))
        : handleHoldings(request, env, db, segs, actor));
    } else if (root === "transactions") {
      res = await handleTransactions(request, db, url, segs, actor);
    } else if (root === "reports") {
      res = await handleReports(request, env, db, url, segs, actor);
    } else if (root === "events") {
      res = await (request.method === "GET"
        ? readWithSchemaFallback(() => handleEvents(request, db, url, segs, actor),
            () => ensureVersionColumns(db))
        : handleEvents(request, db, url, segs, actor));
    } else if (root === "shortcut" && segs[1] === "expense" &&
        request.method === "POST" && segs.length === 2) {
      actor = "단축어";
      res = await handleShortcutExpense(request, env, db);
    } else if (root === "shortcut" && segs[1] === "benefit" &&
        request.method === "POST" && segs.length === 2) {
      actor = "단축어";
      res = await handleShortcutBenefit(request, env, db);
    } else if (root === "expenses") {
      res = await (request.method === "GET"
        ? readWithSchemaFallback(() => handleExpenses(request, db, url, segs, actor),
            () => Promise.all([ensureVersionColumns(db), ensureExpenseSource(db)]))
        : handleExpenses(request, db, url, segs, actor));
    } else if (root === "notes") {
      res = await (request.method === "GET"
        ? readWithSchemaFallback(() => handleNotes(request, db, url, segs, actor),
            () => Promise.all([ensureVersionColumns(db), ensureNotePins(db)]))
        : handleNotes(request, db, url, segs, actor));
    } else if (root === "search" && segs.length === 1) {
      res = await readWithSchemaFallback(() => handleGlobalSearch(request, db, url),
        () => ensureExpenseSource(db));
    } else if (root === "assets") {
      res = await (request.method === "GET"
        ? readWithSchemaFallback(() => handleAssets(request, db, segs, actor),
            () => Promise.all([ensureVersionColumns(db), ensureAssets(db)]))
        : handleAssets(request, db, segs, actor));
    } else if (root === "workouts") {
      res = await handleWorkouts(request, env, db, url, segs, actor);
    } else if (root === "registry") {
      res = await handleRegistry(request, env, db, segs, actor);
    } else if (root === "settings") {
      res = await handleSettings(request, db, segs, actor);
    } else if (root === "files") {
      res = await handleFiles(request, db, segs, actor, env);
    } else if (root === "client-error" && request.method === "POST" && segs.length === 1) {
      // 화면 JS 오류 원문 기록 (세션 전용 — API 토큰 화이트리스트에도 없음).
      // 화면에는 공통 안내만 보이고, 원문은 여기서 api_errors로 남긴다.
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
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
        res = json({ ok: true, ignored: true });
      } else {
        if (message) {
          const ctxLabel = [body?.context, body?.path].filter(Boolean).join(" ").slice(0, 160);
          await recordApiErrorThrottled(db, {
            root: "client-error", method: "POST", actor, status: null,
            message: ctxLabel ? `[${ctxLabel}] ${message}` : message,
            stack: String(body?.stack || "").slice(0, 4000),
          });
        }
        res = json({ ok: true });
      }
    } else if (root === "ping" && request.method === "GET" && segs.length === 1) {
      res = json({ ok: true, server_time: new Date().toISOString() });
    } else if (root === "admin" && segs[1] === "history") {
      res = await handleAdminHistory(request, env, db, url, segs);
    } else if (root === "admin" && segs[1] === "backup" && request.method === "GET" && segs.length === 2) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handleBackup(db);
    } else if (root === "admin" && segs[1] === "backup" && segs[2] === "import"
        && request.method === "POST" && segs.length === 3) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handleBackupImport(request, db);
    } else if (root === "admin" && segs[1] === "logout-all" && request.method === "POST" && segs.length === 2) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handleLogoutAll(env, db);
    } else if (root === "admin" && segs[1] === "stats" && request.method === "GET" && segs.length === 2) {
      // 관리 통계는 로그인 세션 전용 (API 토큰 단독 접근 차단)
      if (!sess) return json({ error: "unauthorized" }, 401);
      res = json(await adminStats(env, request, db));
    } else if (root === "admin" && segs[1] === "weekly-doc" && request.method === "POST" && segs.length === 2) {
      // 주간 관리 문서 생성/갱신은 로그인 세션 또는 md 스킬 API 토큰
      if (!(await sessionValid(request, env)) && !authorized(request, env))
        return json({ error: "unauthorized" }, 401);
      res = await handleWeeklyDoc(request, env, db, actor);
    } else if (root === "admin" && segs[1] === "condition-reset" && request.method === "POST" && segs.length === 2) {
      // 컨디션 기준 시각 초기화는 로그인 세션 전용 (과거 에러 로그는 보존)
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handleConditionReset(db, actor);
    } else if (root === "admin" && segs[1] === "perf-samples" && request.method === "POST" && segs.length === 2) {
      // 성능 실측 적재는 로그인 세션 전용 (API 토큰 단독 접근 차단)
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handlePerfSample(request, db);
    } else if (root === "admin" && segs[1] === "storage" && request.method === "GET" && segs.length === 2) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = json(await handleAdminStorage(db, env));
    } else if (root === "admin" && segs[1] === "passkeys" && segs.length === 2 && request.method === "GET") {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      const rows = (await db.prepare(
        "SELECT id, credential_id, transports, counter, created_at FROM passkeys WHERE user_id = ? ORDER BY id"
      ).bind(uidOf(db)).all()).results;
      res = json({ passkeys: rows.map((r) => ({
        id: r.id, tail: String(r.credential_id || "").slice(-6),
        transports: r.transports, counter: r.counter, created_at: r.created_at,
      })) });
    } else if (root === "admin" && segs[1] === "passkeys" && segs.length === 3 && request.method === "DELETE") {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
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
      res = json({ ok: true });
    } else if (root === "admin" && segs[1] === "shortcut-token" && segs.length === 2) {
      res = await handleAdminShortcutToken(request, env, db);
    } else if (root === "admin" && segs[1] === "files" && segs[2] === "migrate-r2" && request.method === "POST" && segs.length === 3) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handleAdminMigrateR2(request, db, env);
    } else if (root === "admin" && segs[1] === "files" && request.method === "DELETE" && segs.length === 3) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      const fileId = parsePositiveInt(segs[2]);
      if (!fileId) return json({ error: "bad id" }, 400);
      res = await handleAdminFileDelete(db, fileId, env);
    }
    res = res || json({ error: "not found" }, 404);
    // 모든 에러 응답(4xx·5xx)을 원인 메시지와 함께 기록한다.
    // 뉴스는 상세 원인(소스별 실패 사유)을 getNews 쪽에서 이미 기록하므로 중복 방지.
    if (res.status >= 400 && root !== "news") {
      let message = `HTTP ${res.status}`;
      try {
        const body = await res.clone().json();
        if (body?.error) message = body.error;
        if (body?.detail) message += ` (${body.detail})`;
      } catch { /* 본문이 JSON이 아니면 상태코드만 기록 */ }
      await recordApiErrorThrottled(db, {
        root: root || "?", method: request.method, actor,
        status: res.status, message,
      });
    }
    return res;
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.status >= 400) {
        await recordApiErrorThrottled(db, {
          root: root || "?", method: request.method, actor,
          status: e.status, message: e.message, stack: e.stack || "",
        });
      }
      return json({ error: e.message }, e.status);
    }
    console.error("[api]", root, e);
    await recordApiError(db, {
      root, method: request.method, actor, status: 500,
      message: e?.message || e, stack: e?.stack || "",
    });
    return json({ error: "요청 처리 중 오류가 발생했습니다." }, 500);
  }
}

async function handlePerfSample(request, db) {
  const body = await request.json().catch(() => ({}));
  const sample = {
    ttfb_ms: perfInt(body?.ttfb_ms, 60000),
    api_ms: perfInt(body?.api_ms, 60000),
    db_ms: perfInt(body?.db_ms, 60000),
    stats_ms: perfInt(body?.stats_ms, 60000),
    font_bytes: perfInt(body?.font_bytes, 10 * 1024 * 1024),
    viewport_w: perfInt(body?.viewport_w, 10000),
  };
  if (sample.api_ms == null && sample.db_ms == null && sample.ttfb_ms == null) {
    return json({ error: "성능 실측 값이 없습니다." }, 400);
  }
  await ensurePerfSamples(db);
  const today = kstToday();
  // 하루 상한을 INSERT 한 문장 안에서 검사해 동시 요청에도 20건을 넘지 않는다.
  const ins = await db.prepare(
    `INSERT INTO perf_samples
       (user_id, day, created_at, ttfb_ms, api_ms, db_ms, stats_ms, font_bytes, viewport_w)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE (SELECT COUNT(*) FROM perf_samples WHERE user_id = ? AND day = ?) < ?`
  ).bind(uidOf(db), today, new Date().toISOString(),
    sample.ttfb_ms, sample.api_ms, sample.db_ms, sample.stats_ms,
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
// 쌓는다. 관리 화면 문서 탭을 열 때 이번 주 문서가 없으면 자동 생성하고(멱등),
// 문서 탭의 「수동 생성」으로 그 시점의 성능 실측 스냅샷을 새 문서로 추가할 수 있다.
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
async function handleConditionReset(db, actor) {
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

async function handleWeeklyDoc(request, env, db, actor) {
  const body = await parseJsonBody(request).catch(() => ({}));
  const manual = body?.manual === true;
  const monday = weeklyDocMonday();
  await Promise.all([ensureVersionColumns(db), ensureNotePins(db), ensurePerfSamples(db)]);
  if (!manual) {
    // 주간 문서는 date = monday(YYYY-MM-DD)로 저장되므로 idx_notes_user_kind(user_id, kind, date)를 직접 탄다.
    const existing = await db.prepare(
      `SELECT * FROM notes WHERE user_id = ? AND kind = 'admindoc' AND date = ?
       ORDER BY id DESC LIMIT 1`).bind(uidOf(db), monday).first();
    if (existing) return json({ ok: true, created: false, id: existing.id, week_key: monday });
  }

  const stats = await adminStats(env, request, db);
  const today = kstToday();
  const since14 = new Date(Date.parse(today) - 13 * 86400000).toISOString().slice(0, 10);
  const [samples, prevDoc] = await Promise.all([
    db.prepare(
      `SELECT day, ttfb_ms, api_ms, db_ms, stats_ms, font_bytes FROM perf_samples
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
    const ago = Math.round((Date.parse(today) - Date.parse(r.day)) / 86400000);
    return ago >= fromAgo && ago <= toAgo;
  }).map((r) => r[key]));
  const perfValues = {}, perfPrev7 = {};
  const clientPerf = manual && body?.perf && typeof body.perf === "object" ? body.perf : null;
  const latestSample = samples.length ? samples[samples.length - 1] : null;
  const serverPerf = {
    db_ms: pickPerfNum(stats.perf?.current?.db_ms ?? stats.health?.db_ms),
    stats_ms: pickPerfNum(stats.perf?.current?.stats_ms),
  };
  for (const [key] of WEEKLY_PERF_KEYS) {
    if (manual) {
      if (key === "db_ms" || key === "stats_ms") {
        perfValues[key] = serverPerf[key] ?? pickPerfNum(clientPerf?.[key]) ?? pickPerfNum(latestSample?.[key]);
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
  try {
    const pm = prevDoc?.meta ? JSON.parse(prevDoc.meta) : null;
    if (pm?.perf_values && typeof pm.perf_values === "object") {
      prevValues = { ...perfPrev7, ...pm.perf_values };
      prevDocTitle = prevDoc.title || null;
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
    `- Cloudflare Pages·Worker: 요청 카운팅 오늘 ${stats.requests?.today ?? "-"}건`,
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
    perf_improvement: improvement, generated_at: new Date().toISOString(),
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
  });
}

// 아이콘은 public/ 정적 파일로 서빙한다 (_routes.json에서 워커 우회, 폴백은 ASSETS)
const ICON_PATHS = new Set(["/favicon.ico", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/logo.png"]);
// 아이콘은 바이너리라 GitHub 텍스트 푸시로 repo에 못 올라간다 (정적 파일이 없으면
// Pages SPA fallback HTML이 반환돼 모바일에서 아이콘이 깨짐). 워커에 내장해 직접 서빙한다.
const ICON_B64 = {
  "/favicon.ico": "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",
  "/apple-touch-icon.png": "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",
  "/icon-192.png": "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",
  "/icon-512.png": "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",
  "/logo.png": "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",
};
function iconResponse(pathname) {
  const bin = atob(ICON_B64[pathname]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: {
      "content-type": pathname.endsWith(".ico") ? "image/x-icon" : "image/png",
      "cache-control": "public, max-age=86400",
      ...SECURITY_HEADERS,
    },
  });
}


// 폰트(Pretendard Variable)는 jsDelivr 공식 CDN 동적 서브셋으로 로드한다 (워커 base64 내장 제거).
const LOGIN_PAGE = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>로그인 · KDJ Lighthouse</title>
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f7f8f9">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#111111">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="KDJ Lighthouse">
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="stylesheet" crossorigin href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css">
<style>
:root{color-scheme:light dark}
body{font-family:"Pretendard Variable",Pretendard,-apple-system,"Segoe UI",sans-serif;display:flex;min-height:100dvh;align-items:center;justify-content:center;margin:0;background:#f7f8f9;color:#171717;padding:calc(16px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left));box-sizing:border-box;-webkit-tap-highlight-color:transparent;letter-spacing:-.01em}
@media(prefers-color-scheme:dark){body{background:#111;color:#f2f2f2}.card{background:#1a1a1a!important;border-color:#2b2b2b!important}input{background:#1a1a1a;color:#f2f2f2;border-color:#3a3a3a!important}}
.card{border:1px solid #e3e6ea;border-radius:12px;padding:32px;width:min(380px,92vw);background:#fff;box-sizing:border-box}.logo{width:52px;height:52px;border-radius:10px;border:1px solid #e3e6ea;object-fit:cover;margin-bottom:16px}
h1{font-size:21px;font-weight:800;margin:0 0 6px;letter-spacing:-.02em}h1 span{font-weight:600;color:#5f666d}p{color:#5f666d;font-size:14px;font-weight:500;margin:0 0 24px}
button{width:100%;min-height:48px;padding:13px;border:1px solid #111;border-radius:8px;background:#111;color:#fff;font-size:15px;font-weight:700;cursor:pointer;font-family:inherit}
@media(prefers-color-scheme:dark){button{background:#f2f2f2;color:#111;border-color:#f2f2f2}}
button:disabled{opacity:.5}
input{width:100%;min-height:46px;padding:12px 14px;border:1px solid #d4d9de;border-radius:8px;box-sizing:border-box;margin-bottom:10px;font-size:16px;background:#fff;font-family:inherit}
details{margin-top:22px;font-size:14px;color:#6b6b6b}summary{cursor:pointer;min-height:32px}
#msg{margin-top:16px;font-size:14px;color:#dc2626;min-height:20px}
</style></head><body>
<div class="card">
<img class="logo" src="/logo.png" alt=""><h1>KDJ <span>Lighthouse</span></h1><p>패스키로 로그인해주세요</p>
<button id="login">패스키로 로그인</button>
<details><summary>이 기기에 패스키 등록하기</summary>
<div style="margin-top:12px">
<input id="code" type="password" placeholder="설정 코드" autocomplete="off">
<button id="register">패스키 등록</button>
</div></details>
<div id="msg"></div>
</div>
<script>
const msg=document.getElementById('msg');
const nextPath=()=>{const n=new URLSearchParams(location.search).get('next');return n&&n.startsWith('/')&&!n.startsWith('//')&&!n.includes('\\\\')?n:'/'};
const b64uToBuf=s=>{s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';const b=atob(s);const o=new Uint8Array(b.length);for(let i=0;i<b.length;i++)o[i]=b.charCodeAt(i);return o.buffer};
const bufToB64u=b=>{const u=new Uint8Array(b);let s='';for(const x of u)s+=String.fromCharCode(x);return btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')};
async function post(path,body){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body||{})});const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d}
document.getElementById('login').onclick=async e=>{
  e.target.disabled=true;msg.textContent='';
  try{
    const o=await post('/auth/login/options');
    o.challenge=b64uToBuf(o.challenge);
    o.allowCredentials=o.allowCredentials.map(c=>({...c,id:b64uToBuf(c.id)}));
    const cred=await navigator.credentials.get({publicKey:o});
    await post('/auth/login/verify',{id:cred.id,response:{
      clientDataJSON:bufToB64u(cred.response.clientDataJSON),
      authenticatorData:bufToB64u(cred.response.authenticatorData),
      signature:bufToB64u(cred.response.signature)}});
    location.href=nextPath();
  }catch(err){msg.textContent=err.message;e.target.disabled=false}
};
document.getElementById('register').onclick=async e=>{
  e.target.disabled=true;msg.textContent='';
  const code=document.getElementById('code').value.trim();
  try{
    const o=await post('/auth/register/options',{setup_code:code});
    o.challenge=b64uToBuf(o.challenge);
    o.user.id=b64uToBuf(o.user.id);
    o.excludeCredentials=o.excludeCredentials.map(c=>({...c,id:b64uToBuf(c.id)}));
    const cred=await navigator.credentials.create({publicKey:o});
    await post('/auth/register/verify',{setup_code:code,response:{
      clientDataJSON:bufToB64u(cred.response.clientDataJSON),
      attestationObject:bufToB64u(cred.response.attestationObject),
      transports:cred.response.getTransports?cred.response.getTransports():undefined}});
    location.href=nextPath();
  }catch(err){msg.textContent=err.message;e.target.disabled=false}
};
</script></body></html>`;

// ============================================================================
// Layer 6: Main Entry Pipeline
// ============================================================================

async function handleFetch(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/auth/")) return authRoute(request, env, url);
  if (url.pathname === "/login") {
    return new Response(LOGIN_PAGE, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        ...SECURITY_HEADERS,
      },
    });
  }
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (isRead && ICON_PATHS.has(url.pathname)) return iconResponse(url.pathname);
  if (isRead && url.pathname === "/sw.js") {
    // 서비스워커 스크립트는 세션 만료 시에도 업데이트 확인이 되게 비인증 허용,
    // 항상 재검증(no-cache)해 새 버전이 바로 반영되게 한다.
    const res = await env.ASSETS.fetch(request);
    const out = withSecurityHeaders(res);
    const headers = new Headers(out.headers);
    headers.set("cache-control", "no-cache");
    return new Response(out.body, { status: out.status, headers });
  }
  if (isRead && url.pathname === "/manifest.webmanifest") {
    return withStaticHeaders(await env.ASSETS.fetch(request), url.pathname);
  }
  const session = await sessionPayload(request, env);
  const authed = session !== null;
  if (url.pathname.startsWith("/api/")) {
    const path = url.pathname.slice(5).split("/").filter(Boolean);
    const isShortcutPost = request.method === "POST" &&
      path.length === 2 && path[0] === "shortcut" &&
      (path[1] === "expense" || path[1] === "benefit");
    if (!authed && !isShortcutPost) {
      if (!authorized(request, env)) {
        // API 토큰 무차별 대입 방지: Authorization 헤더가 있는 실패만 카운트
        if (request.headers.get("authorization") && env.DB) {
          const retry = await authRateRetryAfter(env.DB, "api-token", request);
          if (retry > 0) {
            return json({ error: "too many attempts" }, 429, [["retry-after", String(retry)]]);
          }
          await recordAuthFailure(env.DB, "api-token", request).catch(() => {});
        }
        return json({ error: "unauthorized" }, 401);
      }
      if (!tokenAllowed(request.method, path)) {
        return json({ error: "forbidden" }, 403);
      }
    }
    if (!isShortcutPost && authed && !authorized(request, env)) {
      const denied = csrfDenied(request, url.origin);
      if (denied) return denied;
    }
    return onRequest({ request, env, ctx, params: { path }, session, userId: session?.userId ?? DEFAULT_USER_ID });
  }
  if (!authed) {
    const next = url.pathname + url.search;
    const loc = next === "/" ? "/login" : "/login?next=" + encodeURIComponent(next);
    return new Response(null, {
      status: 302,
      headers: { ...SECURITY_HEADERS, "cache-control": "no-store", location: loc },
    });
  }
  const res = await env.ASSETS.fetch(request);
  // SPA fallback: 확장자 없는 경로(/stocks, /projects/123 등)는 index.html 서빙
  if (res.status === 404 && request.method === "GET" && !/\.[a-z0-9]+$/i.test(url.pathname)) {
    return withStaticHeaders(
      await env.ASSETS.fetch(new Request(new URL("/index.html", url), request)),
      "/index.html"
    );
  }
  return withStaticHeaders(res, url.pathname);
}

export { onRequest, fxAverages };

export default {
  async fetch(request, env, ctx) {
    const usage = { rows_read: 0, rows_written: 0, queries: 0 };
    const tdb = env.DB ? trackedDb(env.DB, usage) : null;
    const trackedEnv = tdb
      ? new Proxy(env, {
          get(target, prop) {
            if (prop === "DB") return tdb;
            const val = Reflect.get(target, prop, target);
            return typeof val === "function" ? val.bind(target) : val;
          },
        })
      : env;
    const res = await handleFetch(request, trackedEnv, ctx);
    // 비인증 차단(401)은 카운팅 기록을 만들지 않는다 (한도 소진 DoS 방지)
    const counting = res.status === 401 ? Promise.resolve()
      : recordTelemetry(env, request, res.status, usage);
    if (ctx?.waitUntil) ctx.waitUntil(counting);
    else counting.catch(() => {});
    return res;
  },
};

