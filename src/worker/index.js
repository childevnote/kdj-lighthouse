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
import { ICON_PATHS, iconResponse, LOGIN_PAGE } from "./lib/static_assets.js";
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
import {
  handleAdminHistory,
  handleBackup,
  handleBackupImport,
  handleLogoutAll,
  handlePerfSample,
  handleConditionReset,
  handleWeeklyDoc,
} from "./domains/admin.js";


// ============================================================================
// Layer 4: Domain Services & API Handlers
// ============================================================================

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

