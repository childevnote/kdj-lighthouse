// KDJ Lighthouse API (Cloudflare Pages _worker.js, advanced mode)
// 개인 단계: user_id=1 고정. 인증은 패스키(WebAuthn), 등록은 SETUP_CODE 필요.
// 자동화 쓰기 API(POST /reports, PUT /holdings/:id)는 Authorization: Bearer <API_TOKEN> 필요.

const DEFAULT_USER_ID = 1;
function uidOf(dbOrCtx) {
  const n = Number(dbOrCtx?.__userId);
  return Number.isSafeInteger(n) && n >= 1 ? n : DEFAULT_USER_ID;
}
function withUserDb(db, userId) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  if (!db) return db;
  if (db.__userId === uid) return db;
  if ("__historyKey" in db) return { ...db, __userId: uid };
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "__userId") return uid;
      if (prop === "__historyKey") return target;
      const val = Reflect.get(target, prop, target);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}
const SESSION_TTL_SEC = 30 * 24 * 3600;
const CHALLENGE_TTL_SEC = 5 * 60;
const KST_OFFSET_MS = 9 * 3600 * 1000;

// CSP: 스크립트는 자기 출처 + 인라인 스크립트 2개(테마 초기화·로그인)의 해시만 허용.
// 인라인 스크립트를 수정하면 해시도 다시 계산해야 한다 (tests/security_hardening.test.mjs가 검증).
// 스타일은 인라인 style 속성이 많아 'unsafe-inline' 유지. 폰트는 Pretendard 공식 CDN(jsDelivr) 동적 서브셋.
// 폰트 CSS는 .min.css가 아니라 원본 .css를 쓴다 — jsDelivr 자동 압축본은 끝에
// sourceMappingURL=/sm/*.map을 붙여 개발자도구가 connect-src 'self'에 막혀 CSP 오류를 낸다.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'sha256-khPGEmeA4wLN/h5sBluAhWwqwp+v1sJKKyRhISDvTu8=' 'sha256-7MLOMM59F4r1PF3md48PjfABHkdVRPmMArxiG1ed3aM='",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "font-src 'self' data: https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  // 임베드 허용 목록(rich.js embedSrc와 동일 범위) + 자기 출처 PDF iframe
  "frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com " +
    "https://player.vimeo.com https://platform.twitter.com https://www.instagram.com " +
    "https://www.google.com https://maps.google.com https://docs.google.com " +
    "https://drive.google.com https://www.figma.com https://codepen.io " +
    "https://open.spotify.com https://w.soundcloud.com https://www.loom.com " +
    "https://player.twitch.tv https://clips.twitch.tv https://www.tiktok.com " +
    "https://www.facebook.com https://codesandbox.io https://stackblitz.com " +
    "https://embed.music.apple.com https://widget.deezer.com https://www.mixcloud.com " +
    "https://airtable.com https://miro.com https://www.canva.com " +
    "https://www.redditmedia.com https://observablehq.com",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
].join("; ");

const SECURITY_HEADERS = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), " +
    "publickey-credentials-get=(self), publickey-credentials-create=(self)",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

const SAFE_INLINE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  // image/svg+xml은 스크립트 주입 방지로 inline 제외 (attachment+sandbox 서빙,
  // <img> 표시는 disposition과 무관하게 동작)
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "application/pdf",
  "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/x-wav",
  "audio/webm", "audio/flac", "audio/aac",
]);

// 편집기 미디어 업로드 상한 (원본 그대로 저장, DB 500MB 보호)
const UPLOAD_IMAGE_MAX = 15 * 1024 * 1024;
const UPLOAD_VIDEO_MAX = 20 * 1024 * 1024;
const UPLOAD_IMAGE_MIMES = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
  "image/bmp", "image/svg+xml",
]);
// 재생 불가 형식(MKV/AVI 등)도 업로드는 받고 다운로드로 제공
const UPLOAD_VIDEO_MIMES = new Set([
  "video/mp4", "video/webm", "video/quicktime", "video/x-matroska",
  "video/x-msvideo", "video/x-ms-wmv", "video/mpeg", "video/3gpp",
]);
const UPLOAD_FILE_MAX = 20 * 1024 * 1024;
const UPLOAD_FILE_MIMES = new Set([
  "application/pdf", "text/plain", "text/csv", "text/markdown",
  "application/zip", "application/json",
  "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/x-wav",
  "audio/webm", "audio/flac", "audio/aac",
]);

const EVENT_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// 자릿수만이 아니라 실제 달력 날짜인지 검증한다 (2026-13-40, 2026-02-30 차단).
function isValidDateStr(v) {
  if (typeof v !== "string" || !ISO_DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function isValidDateTimeStr(v) {
  if (typeof v !== "string" || !EVENT_DATE_RE.test(v)) return false;
  if (!isValidDateStr(v.slice(0, 10))) return false;
  if (v.length > 10) {
    const hh = Number(v.slice(11, 13)), mm = Number(v.slice(14, 16));
    const ss = v.length > 16 ? Number(v.slice(17, 19)) : 0;
    if (hh > 23 || mm > 59 || ss > 59) return false;
  }
  return true;
}
const EVENT_PRIORITIES = new Set(["중요도1", "중요도2", "기록"]);
const EVENT_FOCUSES = new Set(["집중", "여유"]);
const NOTE_KINDS = new Set(["qt", "sermon", "resume", "project", "worklog", "briefing", "mail", "admindoc"]);
const SETTING_KEY_RE = /^[a-z0-9_.-]{1,64}$/i;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ============================================================================
// Layer 1: HTTP · Error · Encoding Utilities
// ============================================================================

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200, extraHeaders = null) {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...SECURITY_HEADERS,
  });
  if (extraHeaders) {
    for (const [k, v] of extraHeaders) headers.append(k, v);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

// 정적 파일 캐시 정책 (데이터 API·인증 응답은 no-store 유지)
// JS/CSS는 파일명 해시가 없어 배포 후 옛 파일이 남지 않도록 max-age=0 +
// must-revalidate로 두고, Pages ASSETS의 ETag 재검증(304)으로 본문 재전송만 막는다.
// HTML은 no-cache(매번 재검증), 아이콘·이미지는 하루, 폰트는 immutable(별도 응답).
function staticCacheControl(pathname) {
  if (/\.(?:js|css)$/i.test(pathname)) return "private, max-age=0, must-revalidate";
  if (["/favicon.ico", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/logo.png"].includes(pathname))
    return "public, max-age=86400";
  if (/\.(?:png|ico|svg|jpe?g|webp|gif)$/i.test(pathname)) return "private, max-age=86400";
  if (pathname.endsWith(".webmanifest")) return "public, max-age=3600, must-revalidate";
  return "no-cache";
}

function withStaticHeaders(res, pathname) {
  const out = withSecurityHeaders(res);
  const headers = new Headers(out.headers);
  headers.set("cache-control", staticCacheControl(pathname));
  return new Response(out.body, {
    status: out.status,
    statusText: out.statusText,
    headers,
  });
}

function withSecurityHeaders(res) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  const body = res.status === 204 || res.status === 304 ? null : res.body;
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function readTextLimited(request, maxBytes) {
  const cl = Number(request.headers.get("content-length") || "");
  if (Number.isFinite(cl) && cl > maxBytes) {
    throw new HttpError(413, "요청 본문이 너무 큽니다.");
  }
  if (!request.body || typeof request.body.getReader !== "function") {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new HttpError(413, "요청 본문이 너무 큽니다.");
    }
    return text;
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new HttpError(413, "요청 본문이 너무 큽니다.");
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
  return new TextDecoder().decode(merged);
}

async function parseJsonBody(request, maxBytes = 4 * 1024 * 1024) {
  try {
    const raw = await readTextLimited(request, maxBytes);
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new HttpError(400, "JSON 객체가 필요합니다.");
    }
    return data;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "JSON 형식이 올바르지 않습니다.");
  }
}

function parsePositiveInt(raw) {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function clampInt(raw, fallback, min, max) {
  const n = parseInt(raw || "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(n, max));
}

// 페이징 파라미터: page(1부터)+per_page 우선, 없으면 limit/offset. 기본값은 기존 동작 유지.
function pageParams(url, defLimit, maxLimit = 1000) {
  const per = clampInt(url.searchParams.get("per_page") || url.searchParams.get("limit"), defLimit, 1, maxLimit);
  const pageRaw = url.searchParams.get("page");
  if (pageRaw != null) {
    const page = clampInt(pageRaw, 1, 1, 100000);
    return { limit: per, offset: (page - 1) * per, page, per_page: per };
  }
  const offset = clampInt(url.searchParams.get("offset"), 0, 0, 1000000);
  return { limit: per, offset, page: Math.floor(offset / per) + 1, per_page: per };
}

function numOrNull(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function b64u(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(chunks.join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64ToBytes(b64) {
  const bin = atob(b64 || "");
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64uDecode(str) {
  let s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return b64ToBytes(s);
}

// 상수시간 비교: 길이 불일치 시에도 전체를 순회해 내용 기반 타이밍 누출 방지
// (API 토큰·설정 코드·세션 서명 비교에 사용)
function timingSafeEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ba.length ^ bb.length;
  const len = Math.max(ba.length, bb.length);
  for (let i = 0; i < len; i++) {
    diff |= (ba[i % Math.max(ba.length, 1)] || 0) ^ (bb[i % Math.max(bb.length, 1)] || 0);
  }
  return diff === 0;
}

// ============================================================================
// Layer 2: Authentication · Session · WebAuthn (Passkey)
// ============================================================================

const hmacKeyCache = new Map();

async function getHmacKey(secret) {
  let key = hmacKeyCache.get(secret);
  if (!key) {
    key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    if (hmacKeyCache.size >= 8) hmacKeyCache.clear();
    hmacKeyCache.set(secret, key);
  }
  return key;
}

async function hmac(secret, msg) {
  const key = await getHmacKey(secret);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}

async function signedToken(env, payload) {
  if (!env.AUTH_SECRET) {
    console.error("[auth] AUTH_SECRET environment variable is not configured");
    throw new HttpError(500, "서버 인증 설정이 완료되지 않았습니다. 관리자에게 문의해주세요.");
  }
  return payload + "." + (await hmac(env.AUTH_SECRET, payload));
}

async function verifyToken(env, token) {
  if (!token || !env.AUTH_SECRET) return null;
  const i = token.lastIndexOf(".");
  if (i < 0) return null;
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  return timingSafeEq(sig, await hmac(env.AUTH_SECRET, payload)) ? payload : null;
}

function authorized(request, env) {
  const token = env.API_TOKEN;
  if (!token) return false;
  const header = request.headers.get("authorization") || "";
  return timingSafeEq(header, `Bearer ${token}`);
}

// API 토큰(스킬 자동화) 허용 범위: 스킬이 실제 쓰는 엔드포인트·메서드만.
// DELETE·admin·files·search·assets 쓰기 등은 로그인 세션 전용.
const TOKEN_GET_ROOTS = new Set([
  "summary", "fx", "indices", "weather", "holdings", "transactions", "reports", "events",
  "expenses", "notes", "settings", "registry", "assets", "ping",
]);
function tokenAllowed(method, segs) {
  const root = segs[0] || "";
  if (method === "GET") return TOKEN_GET_ROOTS.has(root) && segs.length <= 2;
  if (method === "POST" && root === "holdings" && segs.length === 1) return true;
  if (method === "PUT" && root === "holdings" && segs.length === 2) return true;
  if (method === "POST" && root === "reports" && segs.length === 1) return true;
  if (method === "POST" && root === "transactions" && segs.length === 1) return true;
  if (method === "POST" && root === "notes" && segs.length === 1) return true;
  if (method === "PUT" && root === "notes" && segs.length === 2) return true;
  if (method === "POST" && root === "expenses" && segs.length === 1) return true;
  if (method === "PATCH" && root === "expenses" && segs.length === 2) return true;
  if (method === "PATCH" && root === "events" && segs.length === 2) return true;
  if (method === "PUT" && root === "settings" && segs.length <= 2) return true;
  if (method === "POST" && root === "registry" && segs.length === 3 && segs[2] === "applied") return true;
  // md 스킬 주간 점검 문서 생성만 admin 중 유일하게 토큰 허용
  if (method === "POST" && root === "admin" && segs.length === 2 && segs[1] === "weekly-doc") return true;
  return false;
}

function cookieVal(request, name) {
  const c = request.headers.get("cookie") || "";
  for (const part of c.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return part.slice(idx + 1).trim();
  }
  return null;
}

// 세션 버전: settings.session_version과 대조해 사용자별 전 기기 로그아웃(무효화) 지원.
// 구 토큰(v1.<exp>, v1.<exp>.<ver>)은 user_id=1로 취급, 멀티유저 토큰은 v1.<exp>.<ver>.<uid>.
const sessionVerCache = new Map(); // userId -> { ver, at }
async function currentSessionVersion(env, userId = DEFAULT_USER_ID) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  const cached = sessionVerCache.get(uid);
  if (cached && Date.now() - cached.at < 10000) return cached.ver;
  let ver = 1;
  try {
    const row = await env.DB.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'session_version'"
    ).bind(uid).first();
    const n = row ? Number(JSON.parse(row.value)) : 1;
    if (Number.isSafeInteger(n) && n >= 1) ver = n;
  } catch { /* 조회 실패 시 캐시값 유지 */ return cached?.ver ?? 1; }
  sessionVerCache.set(uid, { ver, at: Date.now() });
  return ver;
}

async function sessionPayload(request, env) {
  const payload = await verifyToken(env, cookieVal(request, "kdj_session"));
  if (!payload) return null;
  const [v, expStr, verStr, uidStr] = payload.split(".");
  const exp = Number(expStr);
  if (v !== "v1" || !Number.isFinite(exp) || exp <= Date.now()) return null;
  const ver = verStr === undefined ? 1 : Number(verStr);
  const userId = uidStr === undefined ? DEFAULT_USER_ID : Number(uidStr);
  if (!Number.isSafeInteger(ver) || ver < 1) return null;
  if (!Number.isSafeInteger(userId) || userId < 1) return null;
  if (ver !== (await currentSessionVersion(env, userId))) return null;
  return { exp, userId };
}

async function sessionValid(request, env) {
  return (await sessionPayload(request, env)) !== null;
}

async function sessionCookie(env, userId = DEFAULT_USER_ID) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  const exp = Date.now() + SESSION_TTL_SEC * 1000;
  const ver = await currentSessionVersion(env, uid);
  const raw = uid === DEFAULT_USER_ID ? `v1.${exp}.${ver}` : `v1.${exp}.${ver}.${uid}`;
  const token = await signedToken(env, raw);
  return `kdj_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SEC}`;
}

async function challengeCookie(env, purpose, challenge) {
  const token = await signedToken(env, `${purpose}.${challenge}.${Date.now() + CHALLENGE_TTL_SEC * 1000}`);
  return `kdj_chal=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${CHALLENGE_TTL_SEC}`;
}

function clearChallengeCookie() {
  return "kdj_chal=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
}

async function readChallenge(request, env, purpose) {
  const payload = await verifyToken(env, cookieVal(request, "kdj_chal"));
  if (!payload) return null;
  const [p, challenge, exp] = payload.split(".");
  if (p !== purpose || Number(exp) <= Date.now()) return null;
  return challenge;
}

// --- 인증 시도 횟수 제한 (IP별, D1 저장) ---
// 실패 10회/10분 → 15분 차단. IP 원본은 저장하지 않고 해시 키만 남긴다.
// 성공 시 카운터 초기화. 제한 저장소 오류 시에는 정상 사용자를 잠그지 않기 위해
// fail-open 하되 로그를 남긴다 (D1 자체 장애 시 패스키 검증도 어차피 불가능).
const AUTH_RATE_WINDOW_MS = 10 * 60 * 1000;
const AUTH_RATE_MAX_FAILS = 10;
const AUTH_RATE_BLOCK_MS = 15 * 60 * 1000;
const AUTH_OPTIONS_MAX = 30; // 로그인 옵션 발급 자체의 남용 방지 (10분당)

const AUTH_ATTEMPTS_DDL = `CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
)`;

// Cloudflare Workers의 handle_cross_request_promise_resolution 호환:
// 진행 중인 Promise를 모듈 전역 WeakMap/변수에 캐시하면 생성 요청이 끝난 뒤
// 다른 요청이 await할 때 영구 오류("created by a request that has since ended")가 발생한다.
// 완료된 사실(WeakSet)만 기록하고, 실행 중 Promise는 항상 현재 요청 내부에서만 생성한다.
async function ensureOnce(doneSet, db, fn) {
  const cacheKey = db.__historyKey || db;
  if (doneSet.has(cacheKey)) return;
  await fn();
  doneSet.add(cacheKey);
}
const isDuplicateColErr = (e) => /duplicate column/i.test(String(e?.message || e));
const isMissingSchemaErr = (e) => /no such (?:column|table)/i.test(String(e?.message || e));
// 읽기(GET) 경로는 이미 존재하는 스키마를 전제로 PRAGMA/DDL 왕복 없이 바로 조회한다.
// 구 스키마·빈 DB에서 컬럼/테이블 누락 오류가 난 경우에만 1회 ensure 후 재시도한다.
async function readWithSchemaFallback(queryFn, ensureFn) {
  try {
    return await queryFn();
  } catch (e) {
    if (!isMissingSchemaErr(e)) throw e;
    await ensureFn();
    return queryFn();
  }
}

const authAttemptsReadyByDb = new WeakSet();
function ensureAuthAttempts(db) {
  return ensureOnce(authAttemptsReadyByDb, db, async () => {
    await db.prepare(AUTH_ATTEMPTS_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_auth_attempts_updated ON auth_attempts(updated_at)").run();
  });
}

function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "unknown";
}

// 제한 단위: 설정 코드(register)는 단일 사용자 사이트 특성상 전역 카운터로
// IP 회전 우회를 막고, 로그인 계열은 서브넷(IPv4 /24 · IPv6 /64) 단위로 묶는다.
function authRateIdentity(scope, request) {
  if (scope === "register") return "global";
  const ip = clientIp(request);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.split(".").slice(0, 3).join(".") + ".0/24";
  if (ip.includes(":")) return ip.split(":").slice(0, 4).join(":") + "::/64";
  return ip;
}

async function authRateKey(scope, request) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(`${scope}:${authRateIdentity(scope, request)}`));
  return `${scope}:${b64u(digest)}`;
}

// 차단 중이면 남은 초, 아니면 0
async function authRateRetryAfter(db, scope, request) {
  try {
    await ensureAuthAttempts(db);
    const key = await authRateKey(scope, request);
    const row = await db.prepare("SELECT blocked_until FROM auth_attempts WHERE key = ?")
      .bind(key).first();
    const remain = (row?.blocked_until || 0) - Date.now();
    return remain > 0 ? Math.ceil(remain / 1000) : 0;
  } catch (e) {
    console.error("[auth-rate] check failed", e);
    return 0;
  }
}

async function recordAuthFailure(db, scope, request, maxFails = AUTH_RATE_MAX_FAILS) {
  for (let attempt = 0; attempt < 2; attempt++) {
   try {
    await ensureAuthAttempts(db);
    const key = await authRateKey(scope, request);
    const now = Date.now();
    const fresh = `CASE WHEN ? - window_start >= ? THEN 1 ELSE fails + 1 END`;
    await db.prepare(
      `INSERT INTO auth_attempts (key, fails, window_start, blocked_until, updated_at)
       VALUES (?, 1, ?, CASE WHEN 1 >= ? THEN ? ELSE 0 END, ?)
       ON CONFLICT(key) DO UPDATE SET
         fails = ${fresh},
         window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END,
         blocked_until = CASE WHEN (${fresh}) >= ? THEN ? ELSE blocked_until END,
         updated_at = ?`
    ).bind(
      key, now, maxFails, now + AUTH_RATE_BLOCK_MS, now,
      now, AUTH_RATE_WINDOW_MS,
      now, AUTH_RATE_WINDOW_MS, now,
      now, AUTH_RATE_WINDOW_MS, maxFails, now + AUTH_RATE_BLOCK_MS,
      now
    ).run();
    // 오래된 기록 정리 (하루 지난 행)
    await db.prepare("DELETE FROM auth_attempts WHERE updated_at < ?")
      .bind(now - 24 * 3600 * 1000).run().catch(() => {});
    return;
   } catch (e) {
    if (attempt === 1) console.error("[auth-rate] record failed", e);
    else await new Promise((r) => setTimeout(r, 100));
   }
  }
}

async function clearAuthFailures(db, scope, request) {
  try {
    await ensureAuthAttempts(db);
    const key = await authRateKey(scope, request);
    await db.prepare("DELETE FROM auth_attempts WHERE key = ?").bind(key).run();
  } catch (e) {
    console.error("[auth-rate] clear failed", e);
  }
}

function tooManyAttempts(retryAfterSec) {
  return json(
    { error: "시도가 너무 많습니다. 잠시 후 다시 시도해주세요." },
    429,
    [["retry-after", String(retryAfterSec)]]
  );
}

// 최소 CBOR 디코더 (attestationObject / COSE 키용)
function cborDecode(buf, offset = 0) {
  if (offset >= buf.length) throw new Error("cbor: unexpected end");
  const first = buf[offset++];
  const major = first >> 5;
  const ai = first & 0x1f;
  let arg;
  if (ai < 24) arg = ai;
  else if (ai === 24) arg = buf[offset++];
  else if (ai === 25) { arg = (buf[offset] << 8) | buf[offset + 1]; offset += 2; }
  else if (ai === 26) {
    arg = buf[offset] * 2 ** 24 + (buf[offset + 1] << 16) + (buf[offset + 2] << 8) + buf[offset + 3];
    offset += 4;
  } else if (ai === 27) {
    arg = Number(new DataView(buf.buffer, buf.byteOffset + offset, 8).getBigUint64(0));
    offset += 8;
  } else throw new Error("cbor: unsupported ai " + ai);
  switch (major) {
    case 0: return [arg, offset];
    case 1: return [-1 - arg, offset];
    case 2: return [buf.slice(offset, offset + arg), offset + arg];
    case 3: return [dec.decode(buf.slice(offset, offset + arg)), offset + arg];
    case 4: {
      const arr = [];
      for (let i = 0; i < arg; i++) { const [v, o] = cborDecode(buf, offset); arr.push(v); offset = o; }
      return [arr, offset];
    }
    case 5: {
      const map = new Map();
      for (let i = 0; i < arg; i++) {
        const [k, o1] = cborDecode(buf, offset);
        const [v, o2] = cborDecode(buf, o1);
        map.set(k, v); offset = o2;
      }
      return [map, offset];
    }
    case 7:
      if (ai === 20) return [false, offset];
      if (ai === 21) return [true, offset];
      if (ai === 22) return [null, offset];
      return [arg, offset];
    default: throw new Error("cbor: unsupported major " + major);
  }
}

function coseToJwk(cose) {
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (kty === 2) {
    return { alg, jwk: { kty: "EC", crv: "P-256", x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) } };
  }
  if (kty === 3) {
    return { alg, jwk: { kty: "RSA", n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) } };
  }
  if (kty === 1) {
    return { alg, jwk: { kty: "OKP", crv: "Ed25519", x: b64u(cose.get(-2)) } };
  }
  throw new Error("unsupported COSE kty " + kty);
}

function derToRaw(der) {
  // ECDSA DER 서명 -> raw r||s (P-256, 각 32바이트)
  let offset = 2;
  if (der[1] & 0x80) offset += der[1] & 0x7f;
  const readInt = () => {
    const len = der[offset + 1];
    let v = der.slice(offset + 2, offset + 2 + len);
    offset += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

async function verifyAssertion(stored, authData, clientDataJSON, signature) {
  const { jwk, alg } = JSON.parse(stored);
  const clientHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataJSON));
  const signed = new Uint8Array(authData.length + clientHash.length);
  signed.set(authData, 0);
  signed.set(clientHash, authData.length);
  let key, algo, sig = signature;
  if (alg === -7) {
    key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    algo = { name: "ECDSA", hash: "SHA-256" };
    sig = derToRaw(signature);
  } else if (alg === -257) {
    key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    algo = { name: "RSASSA-PKCS1-v1_5" };
  } else if (alg === -8) {
    key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
    algo = { name: "Ed25519" };
  } else throw new Error("unsupported alg " + alg);
  return crypto.subtle.verify(algo, key, sig, signed);
}

function checkClientData(clientDataJSON, expectedType, expectedChallenge, origin) {
  const cd = JSON.parse(dec.decode(clientDataJSON));
  return cd.type === expectedType && cd.challenge === expectedChallenge && cd.origin === origin;
}

async function verifyRpHash(authData, rpId) {
  if (authData.length < 37) return false;
  const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(rpId)));
  return timingSafeEq(b64u(authData.slice(0, 32)), b64u(rpHash));
}

function csrfDenied(request, origin) {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") {
    return null;
  }
  const sfs = (request.headers.get("sec-fetch-site") || "").toLowerCase();
  if (sfs === "cross-site") {
    return json({ error: "교차 출처 요청은 거부됩니다." }, 403);
  }
  const reqOrigin = request.headers.get("origin");
  if (reqOrigin && reqOrigin !== origin) {
    return json({ error: "교차 출처 요청은 거부됩니다." }, 403);
  }
  return null;
}

async function authRoute(request, env, url) {
  const db = env.DB;
  const rpId = url.hostname;
  const origin = url.origin;
  const path = url.pathname;
  try {
    if (path === "/auth/logout") {
      // CSRF 방지: POST 전용 + 교차 출처 요청 거부 (GET 로그아웃 링크 공격 차단)
      if (request.method !== "POST") {
        return json({ error: "POST로만 로그아웃할 수 있습니다." }, 405);
      }
      const denied = csrfDenied(request, origin);
      if (denied) return json({ error: "교차 출처 로그아웃 요청은 거부됩니다." }, 403);
      return new Response(null, {
        status: 302,
        headers: {
          ...SECURITY_HEADERS,
          location: "/login",
          "cache-control": "no-store",
          "set-cookie": "kdj_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0",
        },
      });
    }
    const denied = csrfDenied(request, origin);
    if (denied) return denied;
    if (request.method === "POST" && path === "/auth/login/options") {
      const retry = await authRateRetryAfter(db, "login", request)
        || await authRateRetryAfter(db, "login-options", request);
      if (retry) return tooManyAttempts(retry);
      await recordAuthFailure(db, "login-options", request, AUTH_OPTIONS_MAX);
      const body = await parseJsonBody(request).catch(() => ({}));
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      let allowCredentials = [];
      if (email) {
        // 이메일이 지정되면 해당 사용자 패스키만 반환 (없어도 사용자 존재 여부를 노출하지 않도록 빈 목록으로 진행)
        const rows = (await db.prepare(
          `SELECT p.credential_id, p.transports FROM passkeys p
           JOIN users u ON u.id = p.user_id WHERE lower(u.email) = ?`
        ).bind(email).all()).results;
        allowCredentials = rows.map((r) => ({
          type: "public-key",
          id: r.credential_id,
          transports: r.transports ? JSON.parse(r.transports) : undefined,
        }));
      } else {
        const rows = (await db.prepare("SELECT user_id, credential_id, transports FROM passkeys").all()).results;
        if (!rows.length) return json({ error: "등록된 패스키가 없습니다. 먼저 패스키를 등록해주세요." }, 400);
        // 멀티유저 환경(등록 사용자가 2명 이상)에서는 비인증 요청에 타인의 credential_id를
        // 노출하지 않고 WebAuthn discoverable credential(빈 allowCredentials) 모드로 전환한다.
        const distinctUsers = new Set(rows.map((r) => r.user_id));
        if (distinctUsers.size === 1) {
          allowCredentials = rows.map((r) => ({
            type: "public-key",
            id: r.credential_id,
            transports: r.transports ? JSON.parse(r.transports) : undefined,
          }));
        }
      }
      const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
      return json({
        challenge,
        rpId,
        timeout: 60000,
        userVerification: "preferred",
        allowCredentials,
      }, 200, [["set-cookie", await challengeCookie(env, "login", challenge)]]);
    }
    if (request.method === "POST" && path === "/auth/login/verify") {
      const retry = await authRateRetryAfter(db, "login", request);
      if (retry) return tooManyAttempts(retry);
      // 실패 사유는 외부에 구분해 알리지 않는다 (자격증명 존재 여부 등 정보 노출 방지)
      const fail = async () => {
        await recordAuthFailure(db, "login", request);
        return json({ error: "인증에 실패했습니다. 다시 시도해주세요." }, 400);
      };
      const challenge = await readChallenge(request, env, "login");
      if (!challenge) return json({ error: "인증 세션이 만료됐습니다. 다시 시도해주세요." }, 400);
      const body = await parseJsonBody(request);
      if (!body.id || !body.response) return fail();
      const row = await db.prepare("SELECT * FROM passkeys WHERE credential_id = ?")
        .bind(body.id).first();
      if (!row) return fail();
      let clientDataJSON, authData, signature, counter;
      try {
        clientDataJSON = b64uDecode(body.response.clientDataJSON);
        authData = b64uDecode(body.response.authenticatorData);
        signature = b64uDecode(body.response.signature);
        if (!checkClientData(clientDataJSON, "webauthn.get", challenge, origin)) return fail();
        if (!(await verifyRpHash(authData, rpId))) return fail();
        if (!(authData[32] & 0x01)) return fail();
        if (!(await verifyAssertion(row.public_key, authData, clientDataJSON, signature))) return fail();
        counter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
      } catch {
        return fail();
      }
      // WebAuthn signCount 검증: 동기화 패스키(둘 다 0)는 허용, 비영 카운터 역행/재사용 차단
      if ((row.counter > 0 || counter > 0) && counter <= row.counter) return fail();
      await db.prepare("UPDATE passkeys SET counter = ? WHERE id = ?").bind(counter, row.id).run();
      await clearAuthFailures(db, "login", request);
      return json({ ok: true }, 200, [
        ["set-cookie", await sessionCookie(env, row.user_id)],
        ["set-cookie", clearChallengeCookie()],
      ]);
    }
    if (request.method === "POST" && path === "/auth/register/options") {
      const retry = await authRateRetryAfter(db, "register", request);
      if (retry) return tooManyAttempts(retry);
      const body = await parseJsonBody(request);
      if (!env.SETUP_CODE || !timingSafeEq(body.setup_code || "", env.SETUP_CODE)) {
        await recordAuthFailure(db, "register", request);
        return json({ error: "설정 코드가 올바르지 않습니다." }, 403);
      }
      await clearAuthFailures(db, "register", request);
      const regSession = await sessionPayload(request, env);
      const regUid = regSession?.userId ?? DEFAULT_USER_ID;
      const rows = (await db.prepare("SELECT credential_id FROM passkeys WHERE user_id = ?")
        .bind(regUid).all()).results;
      const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
      return json({
        challenge,
        rp: { id: rpId, name: "KDJ Lighthouse" },
        user: { id: b64u(enc.encode("user-" + regUid)), name: "kim", displayName: "kim" },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
          { type: "public-key", alg: -8 },
        ],
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
        attestation: "none",
        timeout: 60000,
        excludeCredentials: rows.map((r) => ({ type: "public-key", id: r.credential_id })),
      }, 200, [["set-cookie", await challengeCookie(env, "register", challenge)]]);
    }
    if (request.method === "POST" && path === "/auth/register/verify") {
      const retry = await authRateRetryAfter(db, "register", request);
      if (retry) return tooManyAttempts(retry);
      const fail = async () => {
        await recordAuthFailure(db, "register", request);
        return json({ error: "등록에 실패했습니다. 다시 시도해주세요." }, 400);
      };
      const challenge = await readChallenge(request, env, "register");
      if (!challenge) return json({ error: "인증 세션이 만료됐습니다. 다시 시도해주세요." }, 400);
      const body = await parseJsonBody(request);
      if (!env.SETUP_CODE || !timingSafeEq(body.setup_code || "", env.SETUP_CODE)) {
        await recordAuthFailure(db, "register", request);
        return json({ error: "설정 코드가 올바르지 않습니다." }, 403);
      }
      if (!body.response) return fail();
      let authData, credId, stored, initialCounter;
      try {
        const clientDataJSON = b64uDecode(body.response.clientDataJSON);
        if (!checkClientData(clientDataJSON, "webauthn.create", challenge, origin)) return fail();
        const attObj = cborDecode(b64uDecode(body.response.attestationObject))[0];
        authData = attObj.get("authData");
        if (!(await verifyRpHash(authData, rpId))) return fail();
        if (!(authData[32] & 0x40)) return fail();
        const credIdLen = (authData[53] << 8) | authData[54];
        credId = authData.slice(55, 55 + credIdLen);
        const cose = cborDecode(authData, 55 + credIdLen)[0];
        stored = JSON.stringify(coseToJwk(cose));
        initialCounter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
      } catch {
        return fail();
      }
      const regSession = await sessionPayload(request, env);
      const regUid = regSession?.userId ?? DEFAULT_USER_ID;
      await db.prepare(
        `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(credential_id) DO UPDATE SET public_key = excluded.public_key`
      ).bind(
        regUid,
        b64u(credId),
        stored,
        initialCounter,
        body.response.transports ? JSON.stringify(body.response.transports) : null
      ).run();
      // 패스키 등록도 변경 기록에 남긴다 (자격증명 자체는 저장하지 않음, 복원 불가)
      await recordHistory(db, {
        userId: regUid,
        actor: "사용자", entity: "passkeys", entityId: null,
        menu: "인증", title: "패스키", action: "생성",
        summary: "패스키 등록", before: null, after: { registered: true },
      }).catch(() => { /* 기록 실패가 등록을 막지 않음 */ });
      await clearAuthFailures(db, "register", request);
      return json({ ok: true }, 200, [
        ["set-cookie", await sessionCookie(env, regUid)],
        ["set-cookie", clearChallengeCookie()],
      ]);
    }
    return json({ error: "not found" }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error("[authRoute]", e);
    return json({ error: "인증 처리 중 오류가 발생했습니다." }, 500);
  }
}

// ============================================================================
// Layer 3: Validation & SQL Search Helpers
// ============================================================================

const likePat = (q) => "%" + String(q).replace(/[\\%_]/g, (c) => "\\" + c) + "%";
// 인덱스 친화적 ISO 날짜 범위 경계 헬퍼 (substr/COALESCE 제거용)
function nextMonthIso(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
function addDaysIsoStr(ymd, delta) {
  const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}
function nextMinuteIso(ymhm) {
  const str = String(ymhm).slice(0, 16);
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})([T ])(\d{2}):(\d{2})$/);
  if (!m) return str + "\uffff";
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[5], +m[6] + 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}${m[4]}${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
}

const snippetSql = (col) => `CASE WHEN instr(lower(COALESCE(${col}, '')), lower(?)) > 0
  THEN substr(${col}, max(1, instr(lower(${col}), lower(?)) - 40), 140)
  ELSE substr(COALESCE(${col}, ''), 1, 140) END`;

function validatePriorityFocus(b) {
  if (b.priority != null && b.priority !== "" && !EVENT_PRIORITIES.has(b.priority)) {
    return "중요도(priority) 값이 올바르지 않습니다.";
  }
  if (b.focus != null && b.focus !== "" && !EVENT_FOCUSES.has(b.focus)) {
    return "집중(focus) 값이 올바르지 않습니다.";
  }
  return null;
}

function validateEvent(b) {
  if (!b || !b.title || !String(b.title).trim()) return "제목을 입력해주세요.";
  if (!isValidDateTimeStr(b.date || "")) return "시작 날짜 형식이 올바르지 않습니다.";
  if (b.end_date && !isValidDateTimeStr(b.end_date)) return "종료 날짜 형식이 올바르지 않습니다.";
  if (b.end_date && b.end_date.slice(0, 10) < b.date.slice(0, 10)) return "종료일이 시작일보다 빠릅니다.";
  return null;
}

const normalizeExpenseMemo = (v) =>
  typeof v === "string" && v.trim() ? v.trim() : null;

function validateExpense(b) {
  if (!b || !b.name || !String(b.name).trim()) return "이름을 입력해주세요.";
  if (b.paid_at && !isValidDateTimeStr(String(b.paid_at).slice(0, 16))) {
    return "결제일시 형식이 올바르지 않습니다.";
  }
  for (const f of ["amount", "actual", "card_discount", "prime"]) {
    if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
      return `${f} 값은 숫자여야 합니다.`;
    }
    if (b[f] !== null && b[f] !== undefined && b[f] !== "" && Number(b[f]) < 0) {
      return `${f} 값은 0 이상이어야 합니다.`;
    }
  }
  // 실지출 산식 보장: 할인+적립은 결제 금액(또는 혜택 차감 전 기준액)을
  // 넘을 수 없다. 택시처럼 기준액(actual)이 0인 건은 amount 기준으로 본다.
  if (b.memo !== null && b.memo !== undefined && b.memo !== "") {
    if (typeof b.memo !== "string") return "메모는 문자열이어야 합니다.";
    if ([...b.memo.trim()].length > 100) return "메모는 최대 100자까지 입력할 수 있습니다.";
  }
  const benefit = (Number(b.card_discount) || 0) + (Number(b.prime) || 0);
  const base = Math.max(Number(b.amount) || 0, Number(b.actual) || 0);
  if (benefit > 0 && base > 0 && benefit > base) {
    return "할인+적립 합계가 결제 금액을 넘을 수 없습니다.";
  }
  return null;
}

function validateNote(b, isUpdate = false) {
  if (!b || !b.title || !String(b.title).trim()) return "제목을 입력해주세요.";
  if (!isUpdate && !NOTE_KINDS.has(b.kind)) return "문서 종류(kind)가 올바르지 않습니다.";
  if (b.date && !isValidDateStr(b.date)) return "날짜 형식이 올바르지 않습니다.";
  if (b.body !== undefined && b.body !== null && typeof b.body !== "string") {
    return "본문은 문자열이어야 합니다.";
  }
  if (typeof b.meta === "string" && b.meta.trim() !== "") {
    try { JSON.parse(b.meta); } catch { return "메타데이터(meta) JSON 형식이 올바르지 않습니다."; }
  }
  return null;
}


// ============================================================================
// Layer 3.5: 변경 기록 (history) · 시점 복원
// 모든 쓰기(사용자 UI + 스킬 API 토큰)는 변경 전/후 스냅샷을 history에 남긴다.
// 복원은 역적용이며, 복원 자체도 새 history 행으로 기록돼 다시 되돌릴 수 있다.
// 대량 시드 적재(SQL 직접 적용)는 API를 거치지 않으므로 기록 대상이 아니다.
// ============================================================================

const HISTORY_DDL = `CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  menu TEXT NOT NULL,
  title TEXT,
  action TEXT NOT NULL,
  summary TEXT,
  before_json TEXT,
  after_json TEXT,
  batch_id TEXT,
  restored_from INTEGER
)`;
const HISTORY_IDX_DDL = `CREATE INDEX IF NOT EXISTS idx_history_user_id ON history(user_id, id DESC)`;

// history 행 추정 바이트 (스냅샷 JSON이 대부분)
const HISTORY_BYTES_EXPR =
  "length(CAST(COALESCE(before_json, '') AS BLOB))" +
  " + length(CAST(COALESCE(after_json, '') AS BLOB))" +
  " + length(CAST(COALESCE(summary, '') AS BLOB))" +
  " + length(CAST(COALESCE(title, '') AS BLOB))";

const historyReadyByDb = new WeakSet();
function ensureHistory(db) {
  return ensureOnce(historyReadyByDb, db, async () => {
    await db.prepare(HISTORY_DDL).run();
    await db.prepare(HISTORY_IDX_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_created ON history(user_id, created_at DESC)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_actor_created ON history(user_id, actor, created_at DESC)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_actor_entity_created ON history(user_id, actor, entity, created_at DESC)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_menu ON history(user_id, menu)").run();
  });
}

const NOTE_KIND_LABELS = {
  qt: "매일묵상", sermon: "설교노트", resume: "이력서", project: "프로젝트",
  worklog: "업무", briefing: "보고", mail: "메일",
};

// 복원 시 INSERT OR REPLACE에 쓸 컬럼 화이트리스트 (스냅샷 키 주입 방지)
const ENTITY_COLUMNS = {
  notes: ["id", "user_id", "kind", "title", "date", "meta", "body", "notion_url", "pinned_at", "created_at", "updated_at", "version"],
  expenses: ["id", "user_id", "name", "paid_at", "amount", "actual", "card_discount", "prime",
    "total_spend_cum", "total_actual_cum", "month_perf_cum", "month_benefit_cum",
    "category", "method", "io", "month", "notion_url", "source", "name_locked", "name_aliases", "locked_fields", "memo", "created_at", "updated_at", "version"],
  events: ["id", "user_id", "title", "date", "end_date", "category", "priority", "focus", "done", "notion_url", "version"],
  holdings: ["id", "user_id", "name", "ticker", "market", "account", "qty", "avg_price",
    "currency", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate", "updated_at", "version"],
  reports: ["id", "user_id", "date", "kind", "total_eval_krw", "principal_krw", "return_rate",
    "fx_rate", "fx_pnl_krw", "body", "created_at"],
  transactions: ["id", "user_id", "date", "section", "type", "name", "code", "fx", "qty",
    "amount_krw", "settle_krw", "price_krw", "fee_krw", "tax_krw",
    "amount_usd", "settle_usd", "price_usd", "fee_usd", "tax_usd",
    "balance_qty", "balance_krw", "balance_usd", "row_hash"],
  assets: ["id", "user_id", "name", "kind", "balance", "monthly", "base_date",
    "maturity", "memo", "sort", "created_at", "updated_at", "version"],
  workout_logs: ["id", "user_id", "date", "exercise", "exercise_id", "set_no", "weight", "reps",
    "to_failure", "done", "created_at", "updated_at"],
  registry: ["id", "user_id", "menu", "name", "data_desc", "add_method", "skill",
    "skill_path", "schedule", "cron_id", "content", "status", "created_at",
    "updated_at", "applied_at"],
};

const ENTITY_META = {
  notes: { menu: (r) => NOTE_KIND_LABELS[r?.kind] || "노트", title: (r) => r?.title },
  expenses: { menu: () => "지출", title: (r) => r?.name },
  events: { menu: () => "일정", title: (r) => r?.title },
  holdings: { menu: () => "주식", title: (r) => r?.name },
  reports: { menu: () => "리포트", title: (r) => (r ? `${r.date} ${r.kind}` : null) },
  transactions: {
    menu: () => "거래내역",
    title: (r) => (r ? `${r.date} ${r.type}${r.name ? " " + r.name : ""}` : null),
  },
  settings: {
    menu: (r) => (r?.key === "layout" ? "카드 배치" : "관리"),
    title: (r) => ({
      layout: "카드 배치", theme: "테마", fx_card_mode: "환율 카드 표시", month_budget: "월 예산",
      asset_goal_amount: "자산 목표액", asset_goal_date: "자산 목표일",
      asset_checklist: "자산 체크리스트", asset_prescriptions: "포트폴리오 처방 메모",
    }[r?.key] || r?.key),
  },
  passkeys: { menu: () => "인증", title: () => "패스키" },
  registry: { menu: () => "관리", title: (r) => (r ? `레지스트리 ${r.menu} · ${r.name}` : null) },
  workout_logs: { menu: () => "운동", title: (r) => (r ? `${r.date} ${r.exercise} ${r.set_no}세트` : null) },
  assets: { menu: () => "자산", title: (r) => r?.name },
  // 파일 삭제 기록: 데이터(base64)는 보관하지 않으므로 복원 불가 (용량 관리 목적)
  files: { menu: () => "관리", title: (r) => r?.name },
  history: { menu: () => "관리", title: () => "변경 기록 정리" },
};

const HISTORY_FIELD_LABELS = {
  title: "제목", body: "본문", date: "날짜", end_date: "종료일", meta: "메타",
  name: "이름", paid_at: "결제일시", amount: "금액", actual: "실지출",
  card_discount: "할인", prime: "적립", category: "분류",
  method: "결제수단", io: "지출/수익", source: "기록 출처", name_locked: "이름 잠금", name_aliases: "이름 별칭", locked_fields: "수동 수정 잠금", done: "완료", priority: "중요도",
  focus: "집중", qty: "수량", avg_price: "평균매수가", current_price: "현재가",
  eval_krw: "평가금액", return_rate: "수익률", target_weight: "목표비중",
  total_eval_krw: "총평가", principal_krw: "원금", fx_rate: "환율",
  fx_pnl_krw: "환차손익", value: "값", notion_url: "노션 링크",
  schedule: "주기", content: "스킬 내용", status: "상태", skill: "담당 스킬",
  kind: "종류", balance: "잔액", monthly: "월 납입액", base_date: "잔액 기준일",
  maturity: "만기일", memo: "메모", pinned_at: "고정",
};

function changedFields(before, after) {
  if (!before || !after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete("updated_at");
  keys.delete("version");
  return [...keys].filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
}

function historyInsertDesc({ userId = DEFAULT_USER_ID, actor, entity, entityId, menu, title, action, summary, before, after, batchId, restoredFrom, guardChanges = false, useLastInsertId = false }) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  const cols = `user_id, created_at, actor, entity, entity_id, menu, title,
            action, summary, before_json, after_json, batch_id, restored_from`;
  if (useLastInsertId) {
    const afterExpr = after == null ? "NULL" : "json_set(?, '$.id', last_insert_rowid())";
    const binds = [
      uid, new Date().toISOString(), actor, entity,
      menu, title || null, action, summary || null,
      before == null ? null : JSON.stringify(before),
      ...(after == null ? [] : [JSON.stringify(after)]),
      batchId || null, restoredFrom ?? null,
    ];
    const vals = `?, ?, ?, ?, CAST(last_insert_rowid() AS TEXT), ?, ?, ?, ?, ?, ${afterExpr}, ?, ?`;
    return {
      sql: guardChanges
        ? `INSERT INTO history (${cols}) SELECT ${vals} WHERE changes() > 0`
        : `INSERT INTO history (${cols}) VALUES (${vals})`,
      binds,
    };
  }
  return {
    // guardChanges: 직전 쓰기가 실제로 행을 바꿨을 때만 기록한다.
    // version 가드에 걸려 UPDATE가 0행이면 history도 남지 않는다.
    sql: guardChanges
      ? `INSERT INTO history (${cols}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0`
      : `INSERT INTO history (${cols}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    binds: [
      uid, new Date().toISOString(), actor, entity,
      entityId == null ? null : String(entityId), menu, title || null, action, summary || null,
      before == null ? null : JSON.stringify(before),
      after == null ? null : JSON.stringify(after),
      batchId || null, restoredFrom ?? null,
    ],
  };
}

async function recordHistory(db, entry) {
  await ensureHistory(db);
  const d = historyInsertDesc({ userId: uidOf(db), ...entry });
  await db.prepare(d.sql).bind(...d.binds).run();
  await maybePruneHistory(db);
}

// 변경 기록 보관 정책: 최근 90일만 유지 (복원은 최근 90일 기록만 가능).
// 쓰기 시점에 기회적으로 소량 정리한다 (isolate당 6시간에 1회, 1회 최대 500건).
// 수동 전체 정리는 관리 페이지 버튼(POST /api/admin/history/prune).
const HISTORY_RETENTION_DAYS = 90;
const historyCutoffIso = () =>
  new Date(Date.now() - HISTORY_RETENTION_DAYS * 86400000).toISOString();
const lastHistoryPruneByUser = new Map();
async function maybePruneHistory(db) {
  const uid = uidOf(db);
  const now = Date.now();
  if (now - (lastHistoryPruneByUser.get(uid) || 0) < 6 * 3600000) return;
  lastHistoryPruneByUser.set(uid, now);
  try {
    const cutoff = historyCutoffIso();
    await db.prepare(
      `DELETE FROM history WHERE user_id = ? AND created_at < ?
         AND id IN (SELECT id FROM history
                    WHERE user_id = ? AND created_at < ? ORDER BY id LIMIT 500)`
    ).bind(uid, cutoff, uid, cutoff).run();
  } catch { /* 정리 실패는 본 쓰기에 영향 주지 않음 */ }
}

// 행 단위 변경 기록 문장 생성. 실질 변경이 없으면( updated_at만) null.
function rowChangeDesc(actor, entity, before, after, actionOverride = null, guardChanges = false, useLastInsertId = false, userId = null) {
  if (!before && !after) return null;
  const fields = changedFields(before, after);
  if (before && after && !fields.length) return null;
  const meta = ENTITY_META[entity];
  const ref = after || before;
  const uid = userId ?? ref?.user_id ?? DEFAULT_USER_ID;
  const action = actionOverride || (!before ? "생성" : !after ? "삭제" : "수정");
  const fieldText = fields.length
    ? " · " + fields.map((f) => HISTORY_FIELD_LABELS[f] || f).join(", ") + " 변경"
    : "";
  return historyInsertDesc({
    userId: uid,
    actor, entity,
    entityId: entity === "settings" ? ref.key : ref.id,
    menu: meta.menu(ref), title: meta.title(ref),
    action,
    summary: action.startsWith("배치")
      ? `카드 ${action}`
      : `${meta.title(ref) || entity} ${action}${fieldText}`,
    before, after, guardChanges, useLastInsertId,
  });
}

async function recordRowChange(db, actor, entity, before, after, actionOverride = null) {
  const desc = rowChangeDesc(actor, entity, before, after, actionOverride, false, false, uidOf(db));
  if (!desc) return;
  await ensureHistory(db);
  await db.prepare(desc.sql).bind(...desc.binds).run();
  await maybePruneHistory(db);
}

// 본문 쓰기와 history 기록을 한 batch(트랜잭션)로 묶는다.
// history 기록이 실패하면 본문 쓰기도 함께 롤백된다 (반쪽 커밋 방지).
// descs: 쓰기 문장 배열, historyDescs: rowChangeDesc 등 기록 문장 배열.
async function atomicWrite(db, descs, historyDescs = []) {
  await ensureHistory(db);
  const all = [...descs.filter(Boolean), ...historyDescs.filter(Boolean)];
  const results = await execBatch(db, all);
  await maybePruneHistory(db);
  return results;
}

// 생성 API 멱등 키: 같은 키 재전송은 새 행을 만들지 않고 기존 행 id를 돌려준다.
// 키는 본문 쓰기와 같은 batch에 기록돼 원자적으로 확정된다.
const IDEMPOTENCY_DDL = `CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
)`;
const idempotencyReadyByDb = new WeakSet();
function ensureIdempotency(db) {
  return ensureOnce(idempotencyReadyByDb, db, () => db.prepare(IDEMPOTENCY_DDL).run());
}
function idempotencyKeyOf(request, b) {
  const raw = request.headers.get("idempotency-key")
    || (b && typeof b.idempotency_key === "string" ? b.idempotency_key : "");
  const key = String(raw || "").trim();
  return key && key.length <= 128 ? key : null;
}
async function findIdempotent(db, key) {
  if (!key) return null;
  await ensureIdempotency(db);
  return db.prepare(
    "SELECT entity, entity_id FROM idempotency_keys WHERE user_id = ? AND key = ?"
  ).bind(uidOf(db), key).first();
}
function idempotencyDesc(key, entity, entityId, { fromHistoryLastId = false, userId = DEFAULT_USER_ID } = {}) {
  if (!key) return null;
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  if (fromHistoryLastId) {
    return {
      sql: `INSERT INTO idempotency_keys (user_id, key, entity, entity_id, created_at)
            VALUES (?, ?, ?, (SELECT entity_id FROM history WHERE id = last_insert_rowid()), ?)`,
      binds: [uid, key, entity, new Date().toISOString()],
    };
  }
  return {
    sql: `INSERT INTO idempotency_keys (user_id, key, entity, entity_id, created_at)
          VALUES (?, ?, ?, ?, ?)`,
    binds: [uid, key, entity, entityId == null ? null : String(entityId),
      new Date().toISOString()],
  };
}

async function fetchRowById(db, table, id) {
  return db.prepare(`SELECT * FROM ${table} WHERE user_id = ? AND id = ?`).bind(uidOf(db), id).first();
}

// 동시 수정 잠금(낙관적 잠금): 사용자 편집 대상 행은 version을 갖고,
// 클라이언트가 expected_version을 보내면 일치할 때만 수정된다 (불일치 409).
// expected_version을 보내지 않는 스킬·자동화 쓰기는 기존처럼 허용하되 version은 올린다.
const VERSIONED_TABLES = ["notes", "expenses", "events", "assets", "holdings"];
const versionReadyByDb = new WeakSet();
function ensureVersionColumns(db) {
  return ensureOnce(versionReadyByDb, db, async () => {
    const infos = await Promise.all(VERSIONED_TABLES.map((t) =>
      db.prepare(`PRAGMA table_info(${t})`).all().then((r) => [t, r.results])
    ));
    for (const [t, cols] of infos) {
      if (cols.length && !cols.some((c) => c.name === "version")) {
        try {
          await db.prepare(`ALTER TABLE ${t} ADD COLUMN version INTEGER NOT NULL DEFAULT 1`).run();
        } catch (e) { if (!isDuplicateColErr(e)) throw e; }
      }
    }
    await db.prepare("DROP INDEX IF EXISTS idx_holdings_user_qty").run().catch(() => {});
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_holdings_user_eval_pos ON holdings(user_id, eval_krw DESC) WHERE qty > 0").run().catch(() => {});
  });
}
// 노트 수동 고정: notes.pinned_at (NULL=고정 아님). 열을 새로 만들 때만
// 기존 자동 고정 문서(일일 업무 일지)를 고정 상태로 승계한다. 이후 해제는
// 수동 상태가 정본이라 다시 자동으로 고정하지 않는다.
const notePinReadyByDb = new WeakSet();
function ensureNotePins(db) {
  return ensureOnce(notePinReadyByDb, db, async () => {
    const cols = (await db.prepare("PRAGMA table_info(notes)").all()).results;
    if (!cols.length) return;
    if (!cols.some((c) => c.name === "pinned_at")) {
      let added = true;
      try {
        await db.prepare("ALTER TABLE notes ADD COLUMN pinned_at TEXT").run();
      } catch (e) {
        if (isDuplicateColErr(e)) added = false;
        else throw e;
      }
      if (added) {
        await db.prepare(
          `UPDATE notes SET pinned_at = datetime('now')
           WHERE user_id = ? AND kind = 'worklog'
             AND replace(title, ' ', '') = '일일업무일지'`
        ).bind(uidOf(db)).run();
      }
    }
    await db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_notes_user_kind_pinned ON notes(user_id, kind, pinned_at)"
    ).run();
  });
}
function versionConflict(before, b) {
  if (!before || b == null || !("expected_version" in b) || b.expected_version == null) return null;
  const expected = Number(b.expected_version);
  if (!Number.isInteger(expected) || expected < 1) return "expected_version 값이 올바르지 않습니다.";
  if (expected !== Number(before.version ?? 1)) {
    return "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.";
  }
  return null;
}
const versionGuardSql = (b) =>
  b != null && "expected_version" in b && b.expected_version != null
    ? " AND version = ?" : "";

// 복원 등 다중 문장을 원자적으로 실행. D1 batch(트랜잭션) 우선,
// batch 없는 환경(테스트 에뮬레이터)은 BEGIN/COMMIT으로 대체.
async function execBatch(db, descs) {
  if (!descs.length) return [];
  if (typeof db.batch === "function") {
    // D1 batch는 {sql, binds}를 prepared statement로 바꿔 넘긴다.
    // trackedDb 래퍼가 batch를 제공하면 그쪽이 변환한다.
    return db.batch(descs);
  }
  await db.prepare("BEGIN").run();
  const results = [];
  try {
    for (const d of descs) results.push(await db.prepare(d.sql).bind(...d.binds).run());
    await db.prepare("COMMIT").run();
  } catch (e) {
    try { await db.prepare("ROLLBACK").run(); } catch { /* 무시 */ }
    throw e;
  }
  return results;
}

const isUnrestorableSettingRow = (row) => {
  if (row?.entity !== "settings") return false;
  let before = null;
  if (row.before_json) { try { before = JSON.parse(row.before_json); } catch { return true; } }
  const key = before?.key ?? row.entity_id;
  if (!key || typeof key !== "string" || PROTECTED_SETTING_KEYS.has(key)) return true;
  return before != null && !("key" in before && "value" in before);
};

// history 행 1건의 역적용 문장 + 복원 기록 문장 생성
function inverseDescs(row, current, batchId, userId = DEFAULT_USER_ID) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  const before = row.before_json ? JSON.parse(row.before_json) : null;
  const descs = [];
  if (row.entity === "passkeys") {
    throw new HttpError(400, "패스키 등록 기록은 복원할 수 없습니다.");
  }
  if (row.entity === "files") {
    throw new HttpError(400, "삭제된 파일은 데이터가 보관되지 않아 복원할 수 없습니다.");
  }
  if (row.entity === "history") {
    throw new HttpError(400, "변경 기록 정리 기록은 복원할 수 없습니다.");
  }
  if (row.entity === "settings") {
    if (isUnrestorableSettingRow(row)) {
      throw new HttpError(400, "보안·전용 설정 기록은 복원할 수 없습니다.");
    }
    if (!before) {
      descs.push({ sql: "DELETE FROM settings WHERE user_id = ? AND key = ?", binds: [uid, row.entity_id] });
    } else {
      descs.push({
        sql: `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
              ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
        binds: [uid, before.key, before.value],
      });
    }
  } else if (ENTITY_COLUMNS[row.entity]) {
    if (!before) {
      descs.push({
        sql: `DELETE FROM ${row.entity} WHERE user_id = ? AND id = ?`,
        binds: [uid, Number(row.entity_id)],
      });
    } else {
      const cols = ENTITY_COLUMNS[row.entity].filter((c) => c in before);
      const vals = { ...before };
      // 출처 도입 전 스냅샷 복원 시 현재 행의 기록 출처를 유지한다
      if (row.entity === "expenses" && !("source" in before) && current?.source) {
        cols.push("source"); vals.source = current.source;
      }
      // 이름 잠금 도입 전 스냅샷 복원 시 현재 행의 잠금을 유지한다
      if (row.entity === "expenses" && !("name_locked" in before) && current?.name_locked) {
        cols.push("name_locked"); vals.name_locked = current.name_locked;
      }
      if (row.entity === "expenses" && !("name_aliases" in before) && current?.name_aliases) {
        cols.push("name_aliases"); vals.name_aliases = current.name_aliases;
      }
      if (row.entity === "expenses" && !("locked_fields" in before) && current?.locked_fields) {
        cols.push("locked_fields"); vals.locked_fields = current.locked_fields;
      }
      // 메모 도입 전 스냅샷 복원 시 현재 행의 메모를 유지한다
      if (row.entity === "expenses" && !("memo" in before) && current?.memo) {
        cols.push("memo"); vals.memo = current.memo;
      }
      // 고정 도입 전 스냅샷 복원 시 현재 행의 고정 상태를 유지한다
      if (row.entity === "notes" && !("pinned_at" in before) && current?.pinned_at) {
        cols.push("pinned_at"); vals.pinned_at = current.pinned_at;
      }
      descs.push({
        sql: `INSERT OR REPLACE INTO ${row.entity} (${cols.join(", ")})
              VALUES (${cols.map(() => "?").join(", ")})`,
        binds: cols.map((c) => vals[c] ?? null),
      });
    }
  } else {
    throw new HttpError(400, `복원할 수 없는 기록입니다: ${row.entity}`);
  }
  descs.push(historyInsertDesc({
    userId: uid,
    actor: "복원", entity: row.entity, entityId: row.entity_id,
    menu: row.menu, title: row.title, action: "복원",
    summary: `${row.title || row.entity} 복원 (기록 #${row.id} 되돌림)`,
    before: current, after: before, batchId, restoredFrom: row.id,
  }));
  if (row.entity === "notes" || row.entity === "reports") {
    descs.push(...fileRefSyncDescs(uid, row.entity, Number(row.entity_id), before?.body || ""));
  }
  return descs;
}

async function currentStateOf(db, row) {
  if (row.entity === "settings") {
    return db.prepare("SELECT key, value FROM settings WHERE user_id = ? AND key = ?")
      .bind(uidOf(db), row.entity_id).first();
  }
  if (ENTITY_COLUMNS[row.entity]) return fetchRowById(db, row.entity, Number(row.entity_id));
  return null;
}

const RESTORE_POINT_LIMIT = 1000;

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
      lastHistoryPruneByUser.set(uidOf(db), Date.now());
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

// 환전 평균 계산: 환전원화출금 중 취소 대응분 제외.
// 취소 행(환전원화출금취소)과 같은 날짜·금액의 출금 1건을 O(1) 버킷으로 대응 취소 처리.
function fxAverages(txRows, holdingUsdPrincipal) {
  const buys = [];
  const cancelBuckets = new Map();
  let buyCount = 0;
  let cancelCount = 0;

  for (const r of txRows) {
    if (r.type === "환전원화출금") {
      buyCount++;
      if (r.fx > 0) {
        const item = { date: r.date, fx: r.fx, amount_krw: r.amount_krw, usd: r.amount_krw / r.fx, used: false };
        buys.push(item);
        const key = `${r.date}|${r.amount_krw}`;
        let bucket = cancelBuckets.get(key);
        if (!bucket) { bucket = []; cancelBuckets.set(key, bucket); }
        bucket.push(item);
      }
    }
  }

  for (const r of txRows) {
    if (r.type !== "환전원화출금취소") continue;
    cancelCount++;
    const key = `${r.date}|${r.amount_krw}`;
    const bucket = cancelBuckets.get(key);
    const match = bucket?.find((b) => !b.used);
    if (match) {
      match.used = true;
    } else if (r.fx > 0) {
      // 대응 출금이 내역에 없는 취소(2023-09-08 등)는 차감 항목으로 넣는다.
      buys.push({
        date: r.date,
        fx: r.fx,
        amount_krw: -r.amount_krw,
        usd: -r.amount_krw / r.fx,
        used: false,
        cancelOnly: true,
      });
    }
  }

  const valid = buys.filter((b) => !b.used);
  let totalKrw = 0;
  let totalUsd = 0;
  for (const b of valid) {
    totalKrw += b.amount_krw;
    totalUsd += b.usd;
  }
  const overallAvg = totalUsd > 0 ? totalKrw / totalUsd : null;

  // 보유분 LIFO 역산: 최근 환전부터 보유 달러원금을 채운다.
  let need = holdingUsdPrincipal;
  let lifoKrw = 0;
  let lifoUsd = 0;
  valid.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const b of valid) {
    if (need <= 0) break;
    const take = Math.min(b.usd, need);
    lifoKrw += take * b.fx;
    lifoUsd += take;
    need -= take;
  }
  const lifoAvg = lifoUsd > 0 ? lifoKrw / lifoUsd : null;

  return {
    valid_count: buyCount - cancelCount,
    total_krw: Math.round(totalKrw),
    total_usd: Math.round(totalUsd * 100) / 100,
    overall_avg: overallAvg ? Math.round(overallAvg * 100) / 100 : null,
    lifo_avg: lifoAvg ? Math.round(lifoAvg * 100) / 100 : null,
    lifo_krw: Math.round(lifoKrw),
    lifo_usd: Math.round(lifoUsd * 100) / 100,
  };
}

async function getSummary(db) {
  const [holdingsRes, fxRes, latest] = await Promise.all([
    db.prepare("SELECT * FROM holdings WHERE user_id = ? AND qty > 0").bind(uidOf(db)).all(),
    db.prepare(
      "SELECT date, type, fx, amount_krw FROM transactions WHERE user_id = ? AND type IN ('환전원화출금','환전원화출금취소')"
    ).bind(uidOf(db)).all(),
    db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND kind = '총수익률' ORDER BY date DESC LIMIT 1"
    ).bind(uidOf(db)).first(),
  ]);

  const holdings = holdingsRes.results;
  let totalEval = 0;
  let usdPrincipal = 0;
  const byAccount = {};
  const byMarket = {};

  for (const h of holdings) {
    const ev = h.eval_krw || 0;
    totalEval += ev;
    const acc = h.account || "기타";
    const mkt = h.market || "기타";
    byAccount[acc] = (byAccount[acc] || 0) + ev;
    byMarket[mkt] = (byMarket[mkt] || 0) + ev;
    if (h.currency === "USD") usdPrincipal += h.qty * (h.avg_price || 0);
  }

  return {
    total_eval_krw: Math.round(totalEval),
    by_account: byAccount,
    by_market: byMarket,
    holdings_count: holdings.length,
    usd_principal: Math.round(usdPrincipal * 100) / 100,
    fx: fxAverages(fxRes.results, usdPrincipal),
    latest_report: latest || null,
  };
}

// ---- 현재 환율 (USD/KRW) ----
// Yahoo KRW=X 일봉(실시간가+최근 30거래일) → Frankfurter(ECB 일별) →
// 리포트 기록 fx_rate 순으로 폴백. 외부 호출은 isolate 메모리 캐시 10분으로 제한.

const FX_CACHE_TTL_MS = 10 * 60 * 1000;
let fxCache = { at: 0, data: null };

const fxRound2 = (v) => Math.round(v * 100) / 100;

function fxPayload(series, rate, asOf, source) {
  // 전일대비: 현재가 날짜보다 앞선 마지막 종가와 비교
  const rateDate = String(asOf).slice(0, 10);
  const prev = [...series].reverse().find((p) => p.date < rateDate) || series[series.length - 2] || null;
  const prevRate = prev ? prev.rate : null;
  return {
    rate: fxRound2(rate),
    prev_rate: prevRate ? fxRound2(prevRate) : null,
    change: prevRate ? fxRound2(rate - prevRate) : null,
    change_pct: prevRate ? Math.round((rate / prevRate - 1) * 10000) / 100 : null,
    series: series.slice(-30).map((p) => ({ date: p.date, rate: fxRound2(p.rate) })),
    source,
    as_of: asOf,
  };
}

async function fetchYahooChart(symbol) {
  const r = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`,
    { headers: { "user-agent": "Mozilla/5.0" } }
  );
  if (!r.ok) throw new Error(`yahoo ${r.status}`);
  const d = await r.json();
  const res = d?.chart?.result?.[0];
  const meta = res?.meta;
  const ts = res?.timestamp || [];
  const closes = res?.indicators?.quote?.[0]?.close || [];
  const series = [];
  for (let i = 0; i < ts.length; i++) {
    if (closes[i] == null || !Number.isFinite(closes[i])) continue;
    series.push({ date: new Date(ts[i] * 1000).toISOString().slice(0, 10), rate: closes[i] });
  }
  const rate = meta?.regularMarketPrice;
  if (!series.length || !Number.isFinite(rate)) throw new Error("yahoo empty");
  const asOf = meta.regularMarketTime
    ? new Date(meta.regularMarketTime * 1000).toISOString()
    : series[series.length - 1].date;
  // 당일 종가 포인트를 현재가로 갱신(없으면 추가)
  const today = asOf.slice(0, 10);
  if (series[series.length - 1].date === today) series[series.length - 1].rate = rate;
  else if (series[series.length - 1].date < today) series.push({ date: today, rate });
  return fxPayload(series, rate, asOf, "yahoo");
}

const fetchFxYahoo = () => fetchYahooChart("KRW=X");

// ---- 미국 지수 (나스닥 · S&P 500) ----
// 환율과 같은 Yahoo 차트 소스·같은 payload 형태(rate=지수값, series=최근 30거래일).
// 같은 호스트 병렬 요청은 차단될 수 있어 순차 조회한다.
const INDEX_SYMBOLS = [
  { id: "nasdaq", symbol: "^IXIC" },
  { id: "sp500", symbol: "^GSPC" },
];
let indicesCache = { at: 0, data: null };
let indicesLastError = "";
async function getIndices(db) {
  if (indicesCache.data && Date.now() - indicesCache.at < FX_CACHE_TTL_MS) return indicesCache.data;
  const data = {};
  const reasons = [];
  for (const { id, symbol } of INDEX_SYMBOLS) {
    try { data[id] = await fetchYahooChart(symbol); }
    catch (e) { reasons.push(`${id}: ${e?.message || e}`); }
  }
  indicesLastError = reasons.join("; ");
  if (!Object.keys(data).length) return null;
  if (reasons.length) {
    // 일부만 실패해도 원인을 남긴다 (전부 실패는 502 detail로 공통 기록)
    await recordApiErrorThrottled(db, {
      root: "indices", method: "GET", status: 502,
      message: `지수 일부 조회 실패 (${indicesLastError})`,
    });
  }
  indicesCache = { at: Date.now(), data };
  return data;
}

async function fetchFxFrankfurter() {
  const end = new Date();
  const start = new Date(end.getTime() - 45 * 86400000);
  const iso = (d) => d.toISOString().slice(0, 10);
  const r = await fetch(
    `https://api.frankfurter.dev/v1/${iso(start)}..${iso(end)}?base=USD&symbols=KRW`
  );
  if (!r.ok) throw new Error(`frankfurter ${r.status}`);
  const d = await r.json();
  const series = Object.entries(d?.rates || {})
    .filter(([, v]) => Number.isFinite(v?.KRW))
    .map(([date, v]) => ({ date, rate: v.KRW }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (series.length < 2) throw new Error("frankfurter empty");
  const last = series[series.length - 1];
  return fxPayload(series, last.rate, last.date, "frankfurter");
}

async function fxFromReports(db) {
  const rows = (await db.prepare(
    `SELECT date, fx_rate FROM reports
     WHERE user_id = ? AND kind = '총수익률' AND fx_rate IS NOT NULL
     ORDER BY date DESC LIMIT 60`
  ).bind(uidOf(db)).all()).results;
  const byDate = new Map();
  for (const r of rows) if (!byDate.has(r.date)) byDate.set(r.date, r.fx_rate);
  const series = [...byDate.entries()]
    .map(([date, rate]) => ({ date, rate }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!series.length) return null;
  const last = series[series.length - 1];
  return fxPayload(series, last.rate, last.date, "reports");
}

let fxLastError = "";
async function getFx(db) {
  if (fxCache.data && Date.now() - fxCache.at < FX_CACHE_TTL_MS) return fxCache.data;
  let data = null;
  const reasons = [];
  try { data = await fetchFxYahoo(); } catch (e) { reasons.push(`yahoo: ${e?.message || e}`); }
  if (!data) { try { data = await fetchFxFrankfurter(); } catch (e) { reasons.push(`frankfurter: ${e?.message || e}`); } }
  fxLastError = reasons.join("; ");
  if (!data) data = await fxFromReports(db);
  if (!data) return null;
  // 외부 소스 성공 시에만 10분 캐시, 리포트 폴백은 1분만(복구 시 빨리 전환)
  fxCache = { at: Date.now() - (data.source === "reports" ? FX_CACHE_TTL_MS - 60000 : 0), data };
  return data;
}

// ---- 날씨 ----
// 애플 날씨(WeatherKit REST, 아이폰 날씨 앱과 같은 Apple Weather 데이터)가 1순위,
// 실패/미설정 시 Open-Meteo → wttr.in 폴백 → 마지막 캐시(stale).
// 한국에서 애플 날씨는 기상청 데이터가 아니다(자체 Apple Weather, 기상청은 특보만).
// WeatherKit은 Apple Developer Program 멤버십 + 키 4종(env secret)이 있어야 동작한다:
// WEATHERKIT_TEAM_ID / WEATHERKIT_SERVICE_ID / WEATHERKIT_KEY_ID / WEATHERKIT_PRIVATE_KEY(.p8 PEM).
// 미설정이면 조용히 Open-Meteo로 넘어간다.
// 외부 호출은 isolate 메모리 캐시 15분으로 제한. 프론트는 워커 경유라 CSP connect-src 'self' 유지.

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
let weatherCache = { at: 0, data: null };
// 기본 장소는 서울. 실제 장소는 DB settings.weather_places
// ([{id,name,lat,lon,wttr}])에 저장해 코드에 개인 생활권을 남기지 않는다.
const WEATHER_PLACES = [
  { id: "seoul", name: "서울", lat: 37.5665, lon: 126.978, wttr: "Seoul" },
];
async function weatherPlaces(db) {
  try {
    const row = db && await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'weather_places'")
      .bind(uidOf(db)).first();
    const places = row ? JSON.parse(row.value) : null;
    if (Array.isArray(places) && places.length &&
        places.every((p) => p && p.id && p.name &&
          Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)))) {
      return places.map((p) => ({ id: String(p.id), name: String(p.name),
        lat: Number(p.lat), lon: Number(p.lon), wttr: String(p.wttr || p.name) }));
    }
  } catch { /* 설정 조회 실패 시 기본 장소 */ }
  return WEATHER_PLACES;
}

// WMO weather_code → 표시용 상태 키·한글 라벨
function wmoCondition(code) {
  if (code === 0) return ["clear", "맑음"];
  if (code === 1 || code === 2) return ["partly", "구름 조금"];
  if (code === 3) return ["cloudy", "흐림"];
  if (code === 45 || code === 48) return ["fog", "안개"];
  if ([51, 53, 55, 56, 57].includes(code)) return ["drizzle", "이슬비"];
  if ([61, 63, 65, 66, 67].includes(code)) return ["rain", "비"];
  if ([71, 73, 75, 77, 85, 86].includes(code)) return ["snow", "눈"];
  if ([80, 81, 82].includes(code)) return ["shower", "소나기"];
  if ([95, 96, 99].includes(code)) return ["thunder", "천둥번개"];
  return ["cloudy", "흐림"];
}

// wttr.in(WWO) weatherCode → 같은 상태 키·라벨
function wttrCondition(code) {
  const c = Number(code);
  if (c === 113) return ["clear", "맑음"];
  if (c === 116) return ["partly", "구름 조금"];
  if (c === 119 || c === 122) return ["cloudy", "흐림"];
  if ([143, 248, 260].includes(c)) return ["fog", "안개"];
  if ([176, 263, 266, 281, 284, 293, 296].includes(c)) return ["drizzle", "이슬비"];
  if ([299, 302, 305, 308, 311, 314, 317, 350, 356, 359].includes(c)) return ["rain", "비"];
  if ([179, 182, 185, 227, 230, 320, 323, 326, 329, 332, 335, 338, 368, 371, 374, 377].includes(c)) return ["snow", "눈"];
  if ([353].includes(c)) return ["shower", "소나기"];
  if ([200, 386, 389, 392, 395].includes(c)) return ["thunder", "천둥번개"];
  return ["cloudy", "흐림"];
}

const wRound1 = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : null);
// wttr astronomy "07:42 AM" → "07:42"
const wttrTime = (v) => {
  const m = String(v || "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (/pm/i.test(m[3])) h += 12;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
};

// WeatherKit conditionCode → 같은 상태 키·한글 라벨
function weatherKitCondition(code) {
  const map = {
    Clear: ["clear", "맑음"], MostlyClear: ["clear", "맑음"],
    PartlyCloudy: ["partly", "구름 조금"],
    MostlyCloudy: ["cloudy", "흐림"], Cloudy: ["cloudy", "흐림"],
    Foggy: ["fog", "안개"], Haze: ["fog", "연무"], Smoky: ["fog", "연기"],
    Breezy: ["partly", "바람"], Windy: ["partly", "바람"],
    Drizzle: ["drizzle", "이슬비"], FreezingDrizzle: ["drizzle", "이슬비"],
    Rain: ["rain", "비"], HeavyRain: ["rain", "비"], FreezingRain: ["rain", "비"],
    Showers: ["shower", "소나기"],
    ScatteredThunderstorms: ["thunder", "천둥번개"], Thunderstorms: ["thunder", "천둥번개"],
    StrongStorms: ["thunder", "천둥번개"], Hurricane: ["thunder", "태풍"],
    TropicalStorm: ["rain", "비"],
    Snow: ["snow", "눈"], HeavySnow: ["snow", "눈"], Flurries: ["snow", "눈"],
    BlowingSnow: ["snow", "눈"], Blizzard: ["snow", "눈"],
    Sleet: ["snow", "진눈깨비"], WintryMix: ["snow", "진눈깨비"], Hail: ["snow", "우박"],
    Frigid: ["clear", "맑음"], Hot: ["clear", "맑음"],
  };
  return map[code] || ["cloudy", "흐림"];
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (t) => b64url(new TextEncoder().encode(t).buffer);

// WeatherKit JWT(ES256) — 토큰은 isolate 메모리에 50분 캐시
let weatherKitToken = { at: 0, token: null };
async function weatherKitJwt(env) {
  if (weatherKitToken.token && Date.now() - weatherKitToken.at < 50 * 60 * 1000) {
    return weatherKitToken.token;
  }
  const pem = String(env.WEATHERKIT_PRIVATE_KEY || "")
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: env.WEATHERKIT_KEY_ID,
    id: `${env.WEATHERKIT_TEAM_ID}.${env.WEATHERKIT_SERVICE_ID}`, typ: "JWT" };
  const payload = { iss: env.WEATHERKIT_TEAM_ID, iat: now, exp: now + 3600,
    sub: env.WEATHERKIT_SERVICE_ID };
  const unsigned = `${b64urlText(JSON.stringify(header))}.${b64urlText(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  const token = `${unsigned}.${b64url(sig)}`;
  weatherKitToken = { at: Date.now(), token };
  return token;
}

const kstParts = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return {
    date: `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())}`,
    hm: `${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`,
  };
};

async function fetchWeatherKit(env, places) {
  const token = await weatherKitJwt(env);
  const locations = [];
  for (const p of places) {
    const url = `https://weatherkit.apple.com/api/v1/weather/ko/${p.lat}/${p.lon}` +
      "?dataSets=currentWeather,forecastDaily&timezone=Asia%2FSeoul";
    const r = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`weatherkit ${r.status}`);
    const d = await r.json();
    const cur = d?.currentWeather || {};
    const [icon, label] = weatherKitCondition(cur.conditionCode);
    locations.push({
      id: p.id, name: p.name,
      current: {
        temp: wRound1(cur.temperature),
        feels: wRound1(cur.temperatureApparent),
        humidity: cur.humidity == null ? null : wRound1(cur.humidity * 100),
        wind: wRound1(cur.windSpeed),
        code: cur.conditionCode ?? null, icon, label,
        is_day: cur.daylight == null ? null : !!cur.daylight,
        time: cur.asOf || null,
      },
      daily: (d?.forecastDaily?.days || []).slice(0, 7).map((day) => {
        const [dIcon, dLabel] = weatherKitCondition(day.conditionCode);
        return {
          date: kstParts(day.forecastStart)?.date || null,
          code: day.conditionCode ?? null, icon: dIcon, label: dLabel,
          min: wRound1(day.temperatureMin),
          max: wRound1(day.temperatureMax),
          pop: day.precipitationChance == null ? null
            : wRound1(day.precipitationChance * 100),
          sunrise: kstParts(day.sunrise)?.hm || null,
          sunset: kstParts(day.sunset)?.hm || null,
        };
      }),
    });
  }
  if (locations.some((l) => l.current.temp == null || !l.daily.length)) {
    throw new Error("weatherkit incomplete");
  }
  return { source: "apple-weather", as_of: new Date().toISOString(), locations };
}

function weatherKitConfigured(env) {
  return !!(env?.WEATHERKIT_TEAM_ID && env?.WEATHERKIT_SERVICE_ID &&
    env?.WEATHERKIT_KEY_ID && env?.WEATHERKIT_PRIVATE_KEY);
}

async function fetchWeatherOpenMeteo(places) {
  const lat = places.map((p) => p.lat).join(",");
  const lon = places.map((p) => p.lon).join(",");
  const url = "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${lat}&longitude=${lon}` +
    "&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset" +
    "&timezone=Asia%2FSeoul&forecast_days=7";
  const r = await fetch(url);
  if (!r.ok) throw new Error(`open-meteo ${r.status}`);
  const d = await r.json();
  const list = Array.isArray(d) ? d : [d];
  if (list.length < places.length) throw new Error("open-meteo empty");
  const locations = places.map((p, i) => {
    const cur = list[i]?.current || {};
    const daily = list[i]?.daily || {};
    const [icon, label] = wmoCondition(cur.weather_code);
    return {
      id: p.id, name: p.name,
      current: {
        temp: wRound1(cur.temperature_2m),
        feels: wRound1(cur.apparent_temperature),
        humidity: wRound1(cur.relative_humidity_2m),
        wind: wRound1(cur.wind_speed_10m),
        code: cur.weather_code ?? null, icon, label,
        is_day: cur.is_day == null ? null : !!cur.is_day,
        time: cur.time || null,
      },
      daily: (daily.time || []).map((date, j) => {
        const [dIcon, dLabel] = wmoCondition(daily.weather_code?.[j]);
        return {
          date, code: daily.weather_code?.[j] ?? null, icon: dIcon, label: dLabel,
          min: wRound1(daily.temperature_2m_min?.[j]),
          max: wRound1(daily.temperature_2m_max?.[j]),
          pop: wRound1(daily.precipitation_probability_max?.[j]),
          sunrise: daily.sunrise?.[j] || null,
          sunset: daily.sunset?.[j] || null,
        };
      }),
    };
  });
  if (locations.some((l) => l.current.temp == null || !l.daily.length)) {
    throw new Error("open-meteo incomplete");
  }
  return { source: "open-meteo", as_of: new Date().toISOString(), locations };
}

async function fetchWeatherWttr(places) {
  const locations = [];
  for (const p of places) {
    const r = await fetch(`https://wttr.in/${encodeURIComponent(p.wttr)}?format=j1`,
      { headers: { "user-agent": "curl/8" } });
    if (!r.ok) throw new Error(`wttr ${r.status}`);
    const d = await r.json();
    const cur = d?.current_condition?.[0] || {};
    const [icon, label] = wttrCondition(cur.weatherCode);
    const astro = d?.weather?.[0]?.astronomy?.[0] || {};
    const sunrise = wttrTime(astro.sunrise), sunset = wttrTime(astro.sunset);
    const nowHm = String(cur.localObsDateTime || "").match(/(\d{2}):(\d{2})/);
    const isDay = sunrise && sunset && nowHm
      ? (`${nowHm[1]}:${nowHm[2]}` >= sunrise && `${nowHm[1]}:${nowHm[2]}` < sunset)
      : null;
    locations.push({
      id: p.id, name: p.name,
      current: {
        temp: wRound1(cur.temp_C),
        feels: wRound1(cur.FeelsLikeC),
        humidity: wRound1(cur.humidity),
        wind: wRound1(cur.windspeedKmph),
        code: Number(cur.weatherCode) || null, icon, label,
        is_day: isDay,
        time: cur.localObsDateTime || null,
      },
      daily: (d?.weather || []).slice(0, 7).map((w) => {
        const mid = w.hourly?.[4] || w.hourly?.[0] || {};
        const [dIcon, dLabel] = wttrCondition(mid.weatherCode);
        const pop = Math.max(0, ...(w.hourly || []).map((h) => Number(h.chanceofrain) || 0));
        return {
          date: w.date, code: Number(mid.weatherCode) || null, icon: dIcon, label: dLabel,
          min: wRound1(w.mintempC), max: wRound1(w.maxtempC), pop,
          sunrise: wttrTime(w.astronomy?.[0]?.sunrise),
          sunset: wttrTime(w.astronomy?.[0]?.sunset),
        };
      }),
    });
  }
  if (locations.some((l) => l.current.temp == null || !l.daily.length)) {
    throw new Error("wttr incomplete");
  }
  return { source: "wttr.in", as_of: new Date().toISOString(), locations };
}

let weatherLastError = "";
async function getWeather(env, db) {
  const places = await weatherPlaces(db);
  const cacheKey = places.map((p) => `${p.id}:${p.lat},${p.lon}`).join("|");
  if (weatherCache.data && weatherCache.key === cacheKey &&
      Date.now() - weatherCache.at < WEATHER_CACHE_TTL_MS) {
    return weatherCache.data;
  }
  let data = null;
  const reasons = [];
  if (weatherKitConfigured(env)) {
    try { data = await fetchWeatherKit(env, places); }
    catch (e) { reasons.push(`weatherkit: ${e?.message || e}`); }
  }
  if (!data) {
    try { data = await fetchWeatherOpenMeteo(places); } catch (e) { reasons.push(`open-meteo: ${e?.message || e}`); }
  }
  if (!data) { try { data = await fetchWeatherWttr(places); } catch (e) { reasons.push(`wttr: ${e?.message || e}`); } }
  weatherLastError = reasons.join("; ");
  if (!data) {
    // 외부 소스 전부 실패: 마지막 캐시가 있으면 기준 시각과 함께 stale로 반환
    return weatherCache.data ? { ...weatherCache.data, stale: true } : null;
  }
  weatherCache = { at: Date.now(), data, key: cacheKey };
  return data;
}

// ---- 뉴스 (홈 카드: 내 종목 / 매크로 / 국내) ----
// 공개 RSS만 사용 (세이브티커는 공개 API·RSS 없음 + 403 차단이라 제외).
// 내 종목·매크로는 구글 뉴스 RSS 검색, 국내는 여러 언론사 RSS 혼합.
// 구글 뉴스 RSS는 쿼리당 100건·110KB를 주므로, 응답을 앞부분(기사 14건)까지만
// 읽고 끊어 워커 CPU 한도(무료 10ms)를 넘지 않게 한다. (내 종목 5쿼리 전부
// 파싱하던 이전 구조가 CPU 초과로 계속 실패했음)
// 캐시는 DB에 저장하지 않고 Cache API(전역) + isolate 메모리에만 둔다:
// 30분 신선, 이후 6시간까지 stale 즉시 반환 + 백그라운드 갱신(SWR).

const NEWS_FRESH_MS = 30 * 60 * 1000;
const NEWS_STALE_MS = 6 * 60 * 60 * 1000;
const newsCache = new Map(); // tab -> { at, data } (isolate 메모리)
const NEWS_LIMIT = 7;
const NEWS_ITEMS_PER_SOURCE = 12;

const googleNewsUrl = (q, lang = "ko") => lang === "en"
  ? `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`
  : `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ko&gl=KR&ceid=KR:ko`;
// 종목 뉴스는 Bing 뉴스 한국어판이 주 소스다. 구글 뉴스 RSS는 엣지 IP에서
// 503(Sorry...)으로 막혀 Yahoo 영문 폴백만 보이던 문제 (2026-12-20 실측).
// interval 7=최근 1주, 8=최근 1달 (기사량이 적은 종목은 1달로 넓힌다).
const bingNewsUrl = (q, interval = 7) =>
  `https://www.bing.com/news/search?q=${encodeURIComponent(q)}`
  + `&format=rss&setlang=ko-KR&cc=KR&sortbydate=1&qft=interval%3d%22${interval}%22`;

const NEWS_SOURCES = {
  macro: [
    { tag: null, url: googleNewsUrl("연준 OR 기준금리 OR 환율 OR 국제유가 OR CPI OR FOMC") },
    { tag: "한국경제", url: "https://www.hankyung.com/feed/economy", source: "한국경제" },
    { tag: "매일경제", url: "https://www.mk.co.kr/rss/50200011/", source: "매일경제" },
  ],
  // 국내: 성향이 한쪽으로 쏠리지 않게 여러 언론사 혼합 (전부 curl 실동작 확인).
  // 동아일보는 응답 8초라 제외, 중앙·KBS·YTN은 RSS가 깨져 있어 제외.
  domestic: [
    { tag: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml", source: "연합뉴스" },
    { tag: "한겨레", url: "https://www.hani.co.kr/rss/", source: "한겨레" },
    { tag: "경향신문", url: "https://www.khan.co.kr/rss/rssdata/total_news.xml", source: "경향신문" },
    { tag: "조선일보", url: "https://www.chosun.com/arc/outboundfeeds/rss/?outputType=xml", source: "조선일보" },
    { tag: "SBS", url: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01&plink=RSSREADER", source: "SBS" },
  ],
  // 인기: 구글 트렌드 한국 일간 인기 검색어 RSS (검색어 순위 + 관련 기사).
  // 네이버 많이 본 뉴스는 페이지가 716KB·EUC-KR이라 워커 CPU/인코딩에 부적합해 제외.
  popular: [
    { tag: null, url: "https://trends.google.com/trending/rss?geo=KR", kind: "trends" },
  ],
};
// 주 소스가 전부 실패했을 때만 쓰는 폴백
const yahooNewsUrl = (ticker) =>
  `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${ticker}&region=US&lang=en-US`;
// 폴백은 단계 배열: 앞 단계가 전부 비면 다음 단계로 넘어간다

// 종목 뉴스 대상은 개인 포지션이라 코드에 두지 않는다.
// DB settings.news_stocks ([{tag,query,interval?,must?,ticker?,google_query?}])가 정본,
// 없으면 일반 증시 뉴스 1건으로 폴백한다.
const safeHttpUrl = (raw) => {
  try {
    const u = new URL(String(raw || "").trim());
    return (u.protocol === "https:" || u.protocol === "http:") ? u.href : null;
  } catch { return null; }
};
function compileMustRegex(pattern) {
  const s = String(pattern || "");
  if (!s || s.length > 200) return null;
  try { return new RegExp(s, "i"); } catch { return null; }
}
async function newsStockSources(db) {
  let list = null;
  try {
    const row = db && await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'news_stocks'")
      .bind(uidOf(db)).first();
    list = row ? JSON.parse(row.value) : null;
  } catch { /* 설정 조회 실패 시 일반 폴백 */ }
  if (!Array.isArray(list) || !list.length) {
    return [{ tag: null, url: bingNewsUrl("증시") }];
  }
  return list.filter((x) => x && x.query).map((x) => {
    const must = x.must ? compileMustRegex(x.must) : null;
    return {
      tag: x.tag || null,
      url: bingNewsUrl(String(x.query), Number(x.interval) || 7),
      ...(must ? { must } : {}),
      _googleQuery: x.google_query || x.query,
      _ticker: x.ticker || null,
    };
  });
}

const NEWS_FALLBACK = {
  domestic: [[{ tag: "매일경제", url: "https://www.mk.co.kr/rss/50200011/", source: "매일경제" }]],
};

function decodeXmlEntities(s) {
  const safeCodePoint = (n) =>
    (Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
  return String(s ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

function rssField(item, name) {
  const m = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decodeXmlEntities(m[1]) : "";
}


// 소스마다 날짜 태그/형식이 달라(pubDate·dc:date·updated·published·date) 전부 시도한다.
function parseNewsDate(raw) {
  const fields = ["pubDate", "dc:date", "updated", "published", "date", "lastBuildDate"];
  for (const f of fields) {
    const v = rssField(raw, f);
    if (!v) continue;
    let t = Date.parse(v);
    if (Number.isFinite(t)) return t;
    // "2026-12-19 21:13:15" / "2026.12.19 21:13" (시간대 없음 → KST로 해석)
    const m = v.match(/(\d{4})[-.](\d{1,2})[-.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      t = Date.parse(`${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}T`
        + `${(m[4] || "0").padStart(2, "0")}:${m[5] || "00"}:${m[6] || "00"}+09:00`);
      if (Number.isFinite(t)) return t;
    }
    if (/^\d{10,13}$/.test(v)) return v.length === 10 ? Number(v) * 1000 : Number(v);
  }
  return NaN;
}

// RSS 2.0 item 파싱 → { title, link, source, published_at, tag }
// CPU 절약: 앞 NEWS_ITEMS_PER_SOURCE건까지만 파싱한다 (피드 전체 파싱 금지).
function parseRssItems(xml, { source = null, tag = null, must = null } = {}) {
  let text = String(xml);
  let cut = -1, pos = 0;
  for (let i = 0; i <= NEWS_ITEMS_PER_SOURCE; i++) {
    cut = text.indexOf("<item", pos);
    if (cut < 0) break;
    pos = cut + 5;
  }
  if (cut >= 0) text = text.slice(0, cut);
  const items = [];
  for (const m of text.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)) {
    const raw = m[1];
    let title = rssField(raw, "title");
    let link = safeHttpUrl(rssField(raw, "link"));
    if (!title || !link) continue;
    // Bing 뉴스 링크는 apiclick 리다이렉트라 실제 기사 URL을 꺼낸 뒤 스킴을 재검증한다
    const apiclick = link.match(/bing\.com\/news\/apiclick\.aspx\?(?:[^#]*&)?url=([^&]+)/);
    if (apiclick) {
      try {
        const decoded = safeHttpUrl(decodeURIComponent(apiclick[1]));
        if (!decoded) continue;
        link = decoded;
      } catch { continue; }
    }
    if (must && !must.test(title)) continue;
    // 연합뉴스 저작권 고지 같은 비기사 항목 제외
    if (/^\[알림\]/.test(title) || /저작권 고지/.test(title)) continue;
    let src = source || rssField(raw, "source") || rssField(raw, "News:Source")
      || rssField(raw, "dc:creator") || null;
    // Bing 출처의 "○○ on MSN" 접미사는 언론사명만 남긴다
    if (src) src = src.replace(/\s+on MSN$/i, "");
    // 구글 뉴스 제목 끝의 " - 출처" 중복 제거 (source 태그가 없으면 제목에서 출처 추출)
    if (src && title.endsWith(` - ${src}`)) title = title.slice(0, -(src.length + 3)).trim();
    else if (!src) {
      const m = title.match(/^(.*\S)\s+-\s+([^-]{2,30})$/);
      if (m && /news\.google\./.test(link)) { title = m[1].trim(); src = m[2].trim(); }
    }
    if (!src) src = tag || null;
    const pub = parseNewsDate(raw);
    items.push({
      title,
      link,
      source: src,
      tag,
      published_at: Number.isFinite(pub) ? new Date(pub).toISOString() : null,
    });
  }
  return items;
}

// 구글 트렌드 RSS 파싱 → 순위 순서 그대로 { title: 관련 기사 제목, link, source, tag: "N위 검색어" }
// 관련 기사가 없으면 검색어 자체를 제목으로, 링크는 트렌드 페이지로.
function parseTrendsItems(xml) {
  const items = [];
  for (const m of String(xml).matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)) {
    if (items.length >= NEWS_LIMIT) break;
    const raw = m[1];
    const keyword = rssField(raw, "title");
    if (!keyword) continue;
    const rank = items.length + 1;
    const news = raw.match(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/)?.[1] || "";
    const artTitle = news ? rssField(news, "ht:news_item_title") : "";
    const artUrl = news ? rssField(news, "ht:news_item_url") : "";
    const artSource = news ? rssField(news, "ht:news_item_source") : "";
    const pub = parseNewsDate(raw);
    const safeLink = safeHttpUrl(artUrl) || safeHttpUrl(rssField(raw, "link"))
      || "https://trends.google.com/trending?geo=KR";
    items.push({
      title: artTitle || keyword,
      link: safeLink,
      source: artSource || "구글 트렌드",
      tag: `${rank}위 ${keyword}`,
      published_at: Number.isFinite(pub) ? new Date(pub).toISOString() : null,
    });
  }
  return items;
}

// 응답 본문을 기사 14건 분량까지만 읽고 연결을 끊는다 (110KB 전체 수신·파싱 방지).
async function readRssHead(r) {
  if (!r.body?.getReader) return r.text();
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length < 262144) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if ((text.match(/<\/item>/g) || []).length >= NEWS_ITEMS_PER_SOURCE + 2) break;
    }
  } finally {
    try { await reader.cancel(); } catch { /* 이미 종료 */ }
  }
  return text;
}

async function fetchRssSource(src) {
  const r = await fetch(src.url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; KDJ-Lighthouse/1.0)" },
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(`rss ${r.status}`);
  const text = await readRssHead(r);
  return src.kind === "trends" ? parseTrendsItems(text) : parseRssItems(text, src);
}

const newsKey = (it) => it.title.toLowerCase().replace(/[\s\p{P}]/gu, "");

// 같은 사건을 여러 언론사가 보도한 경우 제목 유사도(문자 바이그램 Jaccard)로 중복 제거
function titleSimilar(a, b) {
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const grams = (t) => {
    const set = new Set();
    for (let i = 0; i + 1 < t.length; i++) set.add(t.slice(i, i + 2));
    return set;
  };
  const ga = grams(a), gb = grams(b);
  if (!ga.size || !gb.size) return false;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter) >= 0.55;
}

function mergeNews(lists, { perTagCap = Infinity, strictCap = false } = {}) {
  const keys = [];
  const all = [];
  for (const list of lists) {
    for (const it of list) {
      const k = newsKey(it);
      if (!k || keys.some((seen) => titleSimilar(seen, k))) continue;
      keys.push(k);
      all.push(it);
    }
  }
  all.sort((a, b) => String(b.published_at || "").localeCompare(String(a.published_at || "")));
  if (!Number.isFinite(perTagCap)) return all.slice(0, NEWS_LIMIT);
  // 한 종목(삼성전자 등)이 목록을 독점하지 않게 종목당 상한 후 부족분 backfill
  const picked = [];
  const counts = new Map();
  for (const it of all) {
    if (picked.length >= NEWS_LIMIT) break;
    const capKey = it.tag || it.source || "";
    const c = counts.get(capKey) || 0;
    if (c >= perTagCap) continue;
    counts.set(capKey, c + 1);
    picked.push(it);
  }
  if (!strictCap && picked.length < NEWS_LIMIT) {
    for (const it of all) {
      if (picked.length >= NEWS_LIMIT) break;
      if (!picked.includes(it)) picked.push(it);
    }
    picked.sort((a, b) => String(b.published_at || "").localeCompare(String(a.published_at || "")));
  }
  return picked;
}

// 탭별 출처당 상한: 내 종목은 종목당 2, 국내는 언론사당 2, 매크로는 출처당 3
const NEWS_PER_SOURCE_CAP = { stocks: 2, domestic: 2, macro: 3 };

// 같은 호스트 소스는 순차 조회, 다른 호스트끼리만 병렬.
// 구글 뉴스는 엣지에서 병렬 5건을 쏘면 503(Sorry...)/타임아웃으로 전부 막히고,
// 순차로 보내면 건당 0.3~0.8초에 정상 응답한다 (2026-12-20 프로브 실측).
async function fetchNewsSources(sources) {
  const settled = new Array(sources.length);
  const byHost = new Map();
  sources.forEach((src, i) => {
    let host = src.url;
    try { host = new URL(src.url).host; } catch { /* URL 파싱 실패 시 전체를 키로 */ }
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(i);
  });
  await Promise.all([...byHost.values()].map(async (idxs) => {
    for (const i of idxs) {
      try {
        settled[i] = { status: "fulfilled", value: await fetchRssSource(sources[i]) };
      } catch (reason) {
        settled[i] = { status: "rejected", reason };
      }
    }
  }));
  return settled;
}

async function fetchNewsTab(tab, db = null) {
  const stockSources = tab === "stocks" ? await newsStockSources(db) : null;
  const sources = stockSources || NEWS_SOURCES[tab];
  const settled = await fetchNewsSources(sources);
  // 종목 탭은 한국어 제목만: 영문 기사가 섞여 오면 버리고 다른 종목으로 채운다.
  // 마지막 폴백 단계(Yahoo)만 영문 허용 — 빈 화면보다는 낫다.
  const koreanOnly = (lists) => tab === "stocks"
    ? lists.map((l) => l.filter((it) => /[가-힣]/.test(it.title)))
    : lists;
  let lists = koreanOnly(
    settled.filter((s) => s.status === "fulfilled").map((s) => s.value));
  const tiers = tab === "stocks" ? [
    stockSources.map((x) => ({ tag: x.tag, url: googleNewsUrl(x._googleQuery) })),
    stockSources.filter((x) => x._ticker).map((x) => (
      { tag: x.tag, url: yahooNewsUrl(x._ticker), source: "Yahoo Finance" })),
  ].filter((t) => t.length) : (NEWS_FALLBACK[tab] || []);
  for (let i = 0; i < tiers.length && !lists.some((l) => l.length); i++) {
    const fb = await fetchNewsSources(tiers[i]);
    const fbLists = fb.filter((s) => s.status === "fulfilled").map((s) => s.value);
    lists = i === tiers.length - 1 ? fbLists : koreanOnly(fbLists);
  }
  if (!lists.some((l) => l.length)) {
    const reasons = settled
      .map((s, i) => s.status === "rejected"
        ? `${sources[i].tag || sources[i].source || i}: ${s.reason?.message || s.reason}` : null)
      .filter(Boolean).join("; ");
    throw new Error(`news ${tab} all sources failed (${reasons})`);
  }
  // 인기는 검색어 순위 순서가 곧 정렬이라 합병·시간순 정렬을 하지 않는다
  if (tab === "popular") {
    const items = lists.flat().slice(0, NEWS_LIMIT);
    return items.length ? { tab, as_of: new Date().toISOString(), items } : null;
  }
  // 국내·매크로는 출처 상한을 엄격히 지켜 한 곳이 독점하지 않게 한다
  const items = mergeNews(lists, {
    perTagCap: NEWS_PER_SOURCE_CAP[tab] ?? Infinity,
    strictCap: tab !== "stocks",
  });
  return items.length ? { tab, as_of: new Date().toISOString(), items } : null;
}

// Cache API(전역 캐시, DB 아님) — isolate가 바뀌어도 캐시가 살아남는다.
// stocks 탭은 사용자별 settings.news_stocks에 의존하므로 캐시 키를 사용자별로 분리한다.
const newsScopeKey = (tab, db) => (tab === "stocks" ? `u${uidOf(db)}:stocks` : tab);
const newsCacheKey = (origin, scopeKey) => new Request(`${origin}/__news_cache/v3/${scopeKey}`);

async function readNewsEdgeCache(origin, scopeKey) {
  try {
    if (typeof caches === "undefined" || !caches.default) return null;
    const hit = await caches.default.match(newsCacheKey(origin, scopeKey));
    if (!hit) return null;
    const entry = await hit.json();
    return entry?.data ? entry : null;
  } catch { return null; }
}

async function writeNewsEdgeCache(origin, scopeKey, entry) {
  try {
    if (typeof caches === "undefined" || !caches.default) return;
    await caches.default.put(newsCacheKey(origin, scopeKey), new Response(JSON.stringify(entry), {
      headers: {
        "content-type": "application/json",
        "cache-control": `public, max-age=${Math.floor(NEWS_STALE_MS / 1000)}`,
      },
    }));
  } catch { /* 캐시 실패는 응답을 막지 않음 */ }
}

async function refreshNews(tab, origin, db = null) {
  const scopeKey = newsScopeKey(tab, db);
  const data = await fetchNewsTab(tab, db);
  const entry = { at: Date.now(), data };
  newsCache.set(scopeKey, entry);
  await writeNewsEdgeCache(origin, scopeKey, entry);
  return entry;
}

// API 실패 원인 기록 (D1 api_errors, 30일 보관). Pages 로그를 API로 볼 수 없어
// 500뿐 아니라 뉴스처럼 내부에서 잡아 502로 반환하는 실패도 여기에 남긴다.
const apiErrorsReadyByDb = new WeakSet();
async function recordApiError(db, { root, method = "GET", actor = "사용자", status = null, message, stack = "" }) {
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
    await db.prepare(
      "DELETE FROM api_errors WHERE created_at < datetime('now', '-30 days')").run();
  } catch { /* 기록 실패가 응답을 막지 않음 */ }
}

// 같은 에러가 반복될 때 기록이 폭증하지 않게 isolate당 키별 10분에 1번만 남긴다.
// (건수 자체는 req_stats 상태코드 집계가 따로 세므로, 여기서는 원인 종류를 남기는 게 목적)
const apiErrorLoggedAt = new Map();
async function recordApiErrorThrottled(db, entry) {
  const key = `${entry.root}|${entry.status}|${String(entry.message).slice(0, 120)}`;
  const now = Date.now();
  if (now - (apiErrorLoggedAt.get(key) || 0) < 10 * 60 * 1000) return;
  apiErrorLoggedAt.set(key, now);
  await recordApiError(db, entry);
}

// 에러 메시지를 원인 종류로 해석한다 (관리 페이지 그룹핑용).
// 반환: { kind: 짧은 원인 이름, cause: 한 줄 해석 }
function classifyApiError(root, status, message) {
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
function summarizeApiErrors(rows) {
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

async function recordNewsError(db, tab, e) {
  console.error("[news]", e);
  await recordApiErrorThrottled(db, {
    root: "news", status: 502,
    message: `news ${tab}: ${e?.message || e}`,
    stack: e?.stack || "",
  });
}

// SWR: 신선(30분)하면 그대로, 만료돼도 6시간까지는 stale을 즉시 주고 뒤에서 갱신.
// 캐시가 아예 없을 때만 동기 조회하고, 그마저 실패하면 null(502).
// 크론 워커(kdj-news-cron)가 수집·정리한 뉴스를 D1에서 읽는다.
// 최근 수집이 26시간 이내고 3건 이상일 때만 DB를 쓰고, 아니면 기존 RSS 방식으로 폴백.
async function getNewsFromDb(tab, db) {
  if (!db) return null;
  const uid = uidOf(db);
  const queryByUser = async (targetUid) => (await db.prepare(tab === "popular"
    ? `SELECT title, source, tag, link, summary, published_at, collected_at, rank
         FROM news_items
        WHERE user_id = ? AND tab = ?
          AND batch = (SELECT MAX(batch) FROM news_items WHERE user_id = ? AND tab = 'popular')
          AND collected_at >= datetime('now', '-26 hours')
        ORDER BY rank ASC LIMIT ?`
    : `SELECT title, source, tag, link, summary, published_at, collected_at
         FROM news_items
        WHERE user_id = ? AND tab = ? AND collected_at >= datetime('now', '-26 hours')
        ORDER BY published_at DESC, collected_at DESC LIMIT ?`
  ).bind(...(tab === "popular" ? [targetUid, tab, targetUid, NEWS_LIMIT] : [targetUid, tab, NEWS_LIMIT])).all()).results;
  try {
    let rows;
    try {
      // 공용 탭(popular/macro/domestic)은 user_id=0, 종목(stocks)은 사용자별 user_id로 격리 조회
      rows = await queryByUser(tab === "stocks" ? uid : 0);
      // 이관 직전/공용 폴백(user_id=0) stocks 행이 남아있으면 기본 사용자에 한해 폴백 허용
      if (tab === "stocks" && (!rows || rows.length < 3) && uid === DEFAULT_USER_ID) {
        const shared = await queryByUser(0);
        if (shared && shared.length >= 3) rows = shared;
      }
    } catch (e) {
      // 크론 스키마 이관 전 구 테이블(user_id 열 없음) 무중단 폴백
      if (!/no such column:\s*user_id/i.test(String(e?.message || e))) throw e;
      if (tab === "stocks" && uid !== DEFAULT_USER_ID) return null;
      rows = (await db.prepare(tab === "popular"
        ? `SELECT title, source, tag, link, summary, published_at, collected_at, rank
             FROM news_items
            WHERE tab = ? AND collected_at >= datetime('now', '-26 hours')
              AND batch = (SELECT MAX(batch) FROM news_items WHERE tab = 'popular')
            ORDER BY rank ASC LIMIT ?`
        : `SELECT title, source, tag, link, summary, published_at, collected_at
             FROM news_items
            WHERE tab = ? AND collected_at >= datetime('now', '-26 hours')
            ORDER BY published_at DESC, collected_at DESC LIMIT ?`
      ).bind(tab, NEWS_LIMIT).all()).results;
    }
    if (!rows || rows.length < 3) return null;
    if (tab === "popular")
      rows.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    return {
      tab,
      as_of: new Date().toISOString(),
      items: rows.map((r) => ({
        title: r.title, source: r.source, tag: r.tag, link: r.link,
        summary: r.summary || null, published_at: r.published_at,
      })),
    };
  } catch { return null; /* 테이블 없음·rank 열 없음 등 → RSS 폴백 */ }
}

async function getNews(tab, { ctx = null, origin = "https://kdj-lighthouse.pages.dev", db = null } = {}) {
  const fromDb = await getNewsFromDb(tab, db);
  if (fromDb) return fromDb;
  const scopeKey = newsScopeKey(tab, db);
  let entry = newsCache.get(scopeKey) || await readNewsEdgeCache(origin, scopeKey);
  if (entry && !newsCache.has(scopeKey)) newsCache.set(scopeKey, entry);
  const age = entry ? Date.now() - entry.at : Infinity;
  if (entry && age < NEWS_FRESH_MS) return entry.data;
  if (entry && age < NEWS_STALE_MS) {
    const job = refreshNews(tab, origin, db).catch((e) => recordNewsError(db, tab, e));
    if (ctx?.waitUntil) ctx.waitUntil(job); else job.catch(() => {});
    return { ...entry.data, stale: true };
  }
  try {
    entry = await refreshNews(tab, origin, db);
    return entry.data;
  } catch (e) {
    await recordNewsError(db, tab, e);
    return entry ? { ...entry.data, stale: true } : null;
  }
}

// ---- Portfolio / Transactions / Reports ----

async function handleHoldings(request, env, db, segs, actor) {
  if (request.method !== "GET") await ensureVersionColumns(db);
  if (request.method === "GET" && segs.length === 1) {
    const rows = (await db.prepare(
      "SELECT * FROM holdings WHERE user_id = ? ORDER BY eval_krw DESC"
    ).bind(uidOf(db)).all()).results;
    return json({ holdings: rows });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (!b.name || !String(b.name).trim() || !b.account || !String(b.account).trim()) {
      return json({ error: "종목명(name)과 계좌(account)가 필요합니다." }, 400);
    }
    const numFields = ["qty", "avg_price", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate"];
    for (const f of numFields) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
    }
    for (const f of ["qty", "avg_price", "purchase_fx", "current_price", "eval_krw"]) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && Number(b[f]) < 0) {
        return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
      }
    }
    if (b.target_weight !== null && b.target_weight !== undefined && b.target_weight !== ""
        && (Number(b.target_weight) < 0 || Number(b.target_weight) > 1)) {
      return json({ error: "target_weight 값은 0~1 사이여야 합니다." }, 400);
    }
    const before = await db.prepare(
      "SELECT * FROM holdings WHERE user_id = ? AND account = ? AND name = ?")
      .bind(uidOf(db), String(b.account).trim(), String(b.name).trim()).first();
    const vals = {
      name: String(b.name).trim(),
      ticker: "ticker" in b ? (b.ticker || null) : (before?.ticker ?? null),
      market: "market" in b ? (b.market || null) : (before?.market ?? null),
      account: String(b.account).trim(),
      qty: "qty" in b ? (numOrNull(b.qty) ?? 0) : (before?.qty ?? 0),
      avg_price: "avg_price" in b ? numOrNull(b.avg_price) : (before?.avg_price ?? null),
      currency: "currency" in b ? (b.currency || "KRW") : (before?.currency || "KRW"),
      purchase_fx: "purchase_fx" in b ? numOrNull(b.purchase_fx) : (before?.purchase_fx ?? null),
      target_weight: "target_weight" in b ? numOrNull(b.target_weight) : (before?.target_weight ?? null),
      current_price: "current_price" in b ? numOrNull(b.current_price) : (before?.current_price ?? null),
      eval_krw: "eval_krw" in b ? numOrNull(b.eval_krw) : (before?.eval_krw ?? null),
      return_rate: "return_rate" in b ? numOrNull(b.return_rate) : (before?.return_rate ?? null),
    };
    const isNew = !before;
    const after = { ...before, id: before?.id ?? null, user_id: uidOf(db), ...vals,
      version: (before?.version ?? 0) + 1 };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO holdings (user_id, name, ticker, market, account, qty, avg_price,
         currency, purchase_fx, target_weight, current_price, eval_krw, return_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, account, name) DO UPDATE SET
         ticker=excluded.ticker, market=excluded.market, qty=excluded.qty,
         avg_price=excluded.avg_price, currency=excluded.currency,
         purchase_fx=excluded.purchase_fx, target_weight=excluded.target_weight,
         current_price=excluded.current_price, eval_krw=excluded.eval_krw,
         return_rate=excluded.return_rate,
         version=holdings.version + 1, updated_at=datetime('now')`,
      binds: [uidOf(db), vals.name, vals.ticker, vals.market, vals.account,
        vals.qty, vals.avg_price, vals.currency, vals.purchase_fx, vals.target_weight,
        vals.current_price, vals.eval_krw, vals.return_rate],
    }], [rowChangeDesc(actor, "holdings", before, after, null, false, isNew)]);
    let rowId = before?.id ?? (Number(results[0]?.meta?.last_row_id) || null);
    if (!rowId) {
      const saved = await db.prepare("SELECT id FROM holdings WHERE user_id = ? AND account = ? AND name = ?")
        .bind(uidOf(db), vals.account, vals.name).first();
      rowId = saved?.id ?? null;
    }
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null, id: rowId });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "holdings", id);
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM holdings WHERE user_id = ? AND id = ?",
      binds: [uidOf(db), id],
    }], [before ? rowChangeDesc(actor, "holdings", before, null, null, true) : null]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  if (request.method === "PUT" && segs.length === 2) {
    if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const b = await parseJsonBody(request);
    const fields = ["qty", "avg_price", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate"];
    const sets = [];
    const binds = [];
    const vals = {};
    for (const f of fields) {
      if (!(f in b)) continue;
      if (b[f] !== null && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
      if (f !== "return_rate" && b[f] !== null && b[f] !== "" && Number(b[f]) < 0) {
        return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
      }
      if (f === "target_weight" && b[f] !== null && b[f] !== "" && Number(b[f]) > 1) {
        return json({ error: "target_weight 값은 0~1 사이여야 합니다." }, 400);
      }
      sets.push(`${f} = ?`);
      binds.push(numOrNull(b[f]));
      vals[f] = numOrNull(b[f]);
    }
    if (!sets.length) return json({ error: "no fields" }, 400);
    const before = await fetchRowById(db, "holdings", id);
    if (!before) return json({ error: "not found" }, 404);
    const conflict = versionConflict(before, b);
    if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
    sets.push("version = version + 1", "updated_at = datetime('now')");
    binds.push(uidOf(db), id);
    if (versionGuardSql(b)) binds.push(Number(b.expected_version));
    const after = { ...before, ...vals, version: (before.version ?? 1) + 1 };
    const results = await atomicWrite(db, [{
      sql: `UPDATE holdings SET ${sets.join(", ")} WHERE user_id = ? AND id = ?${versionGuardSql(b)}`,
      binds,
    }], [rowChangeDesc(actor, "holdings", before, after, null, true)]);
    if (versionGuardSql(b) && !(results[0]?.meta?.changes > 0)) {
      return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
    }
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version });
  }
  return null;
}

const TX_NUM_FIELDS = ["fx", "qty", "amount_krw", "settle_krw", "price_krw", "fee_krw",
  "tax_krw", "amount_usd", "settle_usd", "price_usd", "fee_usd", "tax_usd",
  "balance_qty", "balance_krw", "balance_usd"];

async function handleTransactions(request, db, url, segs, actor) {
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (!isValidDateStr(b.date || "") || !b.section || !b.type || !b.row_hash) {
      return json({ error: "date, section, type, row_hash가 필요합니다." }, 400);
    }
    for (const f of TX_NUM_FIELDS) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
    }
    const before = await db.prepare(
      "SELECT * FROM transactions WHERE user_id = ? AND row_hash = ?")
      .bind(uidOf(db), String(b.row_hash)).first();
    const cols = ["date", "section", "type", "name", "code", ...TX_NUM_FIELDS, "row_hash"];
    const vals = {
      date: b.date, section: String(b.section), type: String(b.type),
      name: "name" in b ? (b.name || null) : (before?.name ?? null),
      code: "code" in b ? (b.code || null) : (before?.code ?? null),
      row_hash: String(b.row_hash),
    };
    for (const f of TX_NUM_FIELDS) vals[f] = f in b ? numOrNull(b[f]) : (before?.[f] ?? null);
    const isNew = !before;
    const after = { ...before, id: before?.id ?? null, user_id: uidOf(db), ...vals };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO transactions (user_id, ${cols.join(", ")})
       VALUES (?, ${cols.map(() => "?").join(", ")})
       ON CONFLICT(user_id, row_hash) DO UPDATE SET
         ${cols.filter((c) => c !== "row_hash").map((c) => `${c} = excluded.${c}`).join(", ")}`,
      binds: [uidOf(db), ...cols.map((c) => vals[c])],
    }], [rowChangeDesc(actor, "transactions", before, after, null, false, isNew)]);
    let rowId = before?.id ?? (Number(results[0]?.meta?.last_row_id) || null);
    if (!rowId) {
      const saved = await db.prepare("SELECT id FROM transactions WHERE user_id = ? AND row_hash = ?")
        .bind(uidOf(db), vals.row_hash).first();
      rowId = saved?.id ?? null;
    }
    return json({ ok: true, id: rowId });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "transactions", id);
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM transactions WHERE user_id = ? AND id = ?",
      binds: [uidOf(db), id],
    }], [before ? rowChangeDesc(actor, "transactions", before, null, null, true) : null]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  if (request.method !== "GET") return null;
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const type = url.searchParams.get("type");
  const tq = (url.searchParams.get("q") || "").trim();
  const pg = pageParams(url, 200, 1000);

  let where = "user_id = ?";
  const binds = [uidOf(db)];
  if (from) { where += " AND date >= ?"; binds.push(from); }
  if (to) { where += " AND date <= ?"; binds.push(to); }
  if (type) { where += " AND type = ?"; binds.push(type); }
  if (tq) {
    where += " AND (name LIKE ? ESCAPE '\\' OR type LIKE ? ESCAPE '\\')";
    binds.push(likePat(tq), likePat(tq));
  }

  const [rowsRes, countRes, typesRes, chartRes] = await Promise.all([
    db.prepare(`SELECT * FROM transactions WHERE ${where} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(...binds, pg.limit, pg.offset).all(),
    db.prepare(`SELECT COUNT(*) AS c FROM transactions WHERE ${where}`).bind(...binds).first(),
    db.prepare("SELECT DISTINCT type FROM transactions WHERE user_id = ? ORDER BY type").bind(uidOf(db)).all(),
    // 차트용 월×거래구분 집계 (필터 전체 적용, 표 limit과 무관).
    // 금액은 amount_krw 합계 — 달러 거래도 거래 시점 환율로 환산된 원화값이 들어 있음.
    db.prepare(`SELECT substr(date, 1, 7) AS ym, type, COUNT(*) AS c,
        SUM(ABS(COALESCE(amount_krw, 0))) AS amt
      FROM transactions WHERE ${where} GROUP BY ym, type ORDER BY ym`)
      .bind(...binds).all(),
  ]);
  return json({
    transactions: rowsRes.results,
    types: typesRes.results.map((r) => r.type),
    chart: chartRes.results,
    total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page,
  });
}

// 같은 날짜의 총수익률 행(수치)과 TradingSecretary 행(본문)을 한 행으로 합침
function mergeReportRows(rows) {
  const byDate = new Map();
  for (const r of rows) {
    let m = byDate.get(r.date);
    if (!m) {
      m = {
        id: r.id, date: r.date,
        total_eval_krw: null, principal_krw: null, return_rate: null,
        fx_rate: null, fx_pnl_krw: null,
        has_body: 0, body_len: 0, snippet: null,
      };
      byDate.set(r.date, m);
    }
    if (r.kind === "총수익률") m.id = r.id;
    for (const f of ["total_eval_krw", "principal_krw", "return_rate", "fx_rate", "fx_pnl_krw"])
      if (m[f] == null && r[f] != null) m[f] = r[f];
    const bl = r.body_len ?? (r.body ? r.body.length : 0);
    if (bl > 0) { m.has_body = 1; m.body_len += bl; }
    if (!m.snippet && r.snippet) m.snippet = r.snippet;
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

async function handleReports(request, env, db, url, segs, actor) {
  if (request.method === "GET" && segs.length === 1) {
    const pg = pageParams(url, 100, 500);
    const limit = pg.limit;
    const rq = (url.searchParams.get("q") || "").trim();
    const merged = url.searchParams.get("merged") === "1";
    let sql = `SELECT id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw,
               length(COALESCE(body, '')) AS body_len
               ${rq ? ", " + snippetSql("body") + " AS snippet" : ""}
               FROM reports WHERE user_id = ?`;
    const binds = rq ? [rq, rq, uidOf(db)] : [uidOf(db)];
    if (rq) {
      sql += " AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')";
      binds.push(likePat(rq), likePat(rq), likePat(rq));
    }
    // merged는 날짜 단위 페이징: 해당 페이지의 날짜들을 먼저 고르고 그 날짜 행만 조회
    let total;
    if (merged) {
      if (rq) {
        // 검색어가 있을 때 body LIKE 스캔을 3회(count·subquery·outer)→1회로 축소
        const pat = likePat(rq);
        const allDates = (await db.prepare(
          `SELECT DISTINCT date FROM reports
           WHERE user_id = ? AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')
           ORDER BY date DESC`
        ).bind(uidOf(db), pat, pat, pat).all()).results.map((r) => r.date);
        total = allDates.length;
        const pageDates = allDates.slice(pg.offset, pg.offset + limit);
        if (!pageDates.length) return json({ reports: [], total, page: pg.page, per_page: pg.per_page });
        const ph = pageDates.map(() => "?").join(", ");
        const rows = (await db.prepare(
          `SELECT id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw,
                  length(COALESCE(body, '')) AS body_len,
                  ${snippetSql("body")} AS snippet
           FROM reports WHERE user_id = ? AND date IN (${ph})
           ORDER BY date DESC, id DESC`
        ).bind(rq, rq, uidOf(db), ...pageDates).all()).results;
        return json({ reports: mergeReportRows(rows), total, page: pg.page, per_page: pg.per_page });
      }
      const [countRes, rows] = await Promise.all([
        db.prepare("SELECT COUNT(DISTINCT date) AS c FROM reports WHERE user_id = ?").bind(uidOf(db)).first(),
        db.prepare(
          `${sql} AND date IN (SELECT DISTINCT date FROM reports WHERE user_id = ? ORDER BY date DESC LIMIT ? OFFSET ?)
           ORDER BY date DESC, id DESC`
        ).bind(...binds, uidOf(db), limit, pg.offset).all().then((r) => r.results),
      ]);
      total = countRes?.c ?? 0;
      return json({ reports: mergeReportRows(rows), total, page: pg.page, per_page: pg.per_page });
    }
    sql += " ORDER BY date DESC LIMIT ? OFFSET ?";
    binds.push(limit, pg.offset);
    const countWhere = rq
      ? "user_id = ? AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')"
      : "user_id = ?";
    const countBinds = rq ? [uidOf(db), likePat(rq), likePat(rq), likePat(rq)] : [uidOf(db)];
    const [rows, countRes] = await Promise.all([
      db.prepare(sql).bind(...binds).all().then((r) => r.results),
      db.prepare(`SELECT COUNT(*) AS c FROM reports WHERE ${countWhere}`).bind(...countBinds).first(),
    ]);
    return json({ reports: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
  }
  if (request.method === "GET" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const row = await db.prepare("SELECT * FROM reports WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), id).first();
    if (!row) return json({ error: "not found" }, 404);
    // 같은 날짜의 다른 종류 행까지 합쳐서 상세로 내려줌
    const siblings = (await db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND date = ? ORDER BY id")
      .bind(uidOf(db), row.date).all()).results;
    const metric = siblings.find((r) => r.kind === "총수익률") || row;
    const summary = siblings.find((r) => r.kind === "총수익률")?.body || null;
    const reportBody = siblings
      .filter((r) => r.kind !== "총수익률" && r.body)
      .map((r) => r.body).join("\n\n") || null;
    return json({
      id: metric.id,
      date: row.date,
      kinds: siblings.map((r) => r.kind),
      total_eval_krw: metric.total_eval_krw,
      principal_krw: metric.principal_krw,
      return_rate: metric.return_rate,
      fx_rate: metric.fx_rate,
      fx_pnl_krw: metric.fx_pnl_krw,
      summary_body: summary,
      report_body: reportBody,
      body: reportBody || summary,
    });
  }
  if (request.method === "POST" && segs.length === 1) {
    if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
    const b = await parseJsonBody(request);
    if (!isValidDateStr(b.date || "") || !b.kind) return json({ error: "date, kind required" }, 400);
    for (const f of ["total_eval_krw", "principal_krw", "return_rate", "fx_rate", "fx_pnl_krw"]) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
    }
    for (const f of ["total_eval_krw", "principal_krw", "fx_rate"]) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && Number(b[f]) < 0) {
        return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
      }
    }
    const before = await db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND date = ? AND kind = ?")
      .bind(uidOf(db), b.date, b.kind).first();
    const vals = {
      date: b.date, kind: b.kind,
      total_eval_krw: "total_eval_krw" in b ? numOrNull(b.total_eval_krw) : (before?.total_eval_krw ?? null),
      principal_krw: "principal_krw" in b ? numOrNull(b.principal_krw) : (before?.principal_krw ?? null),
      return_rate: "return_rate" in b ? numOrNull(b.return_rate) : (before?.return_rate ?? null),
      fx_rate: "fx_rate" in b ? numOrNull(b.fx_rate) : (before?.fx_rate ?? null),
      fx_pnl_krw: "fx_pnl_krw" in b ? numOrNull(b.fx_pnl_krw) : (before?.fx_pnl_krw ?? null),
      body: "body" in b ? (b.body ?? null) : (before?.body ?? null),
    };
    const isNew = !before;
    const after = { ...before, id: before?.id ?? null, user_id: uidOf(db), ...vals };
    await ensureFileRefs(db);
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO reports (user_id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, date, kind) DO UPDATE SET
         total_eval_krw=excluded.total_eval_krw, principal_krw=excluded.principal_krw,
         return_rate=excluded.return_rate, fx_rate=excluded.fx_rate,
         fx_pnl_krw=excluded.fx_pnl_krw, body=excluded.body`,
      binds: [uidOf(db), vals.date, vals.kind, vals.total_eval_krw,
        vals.principal_krw, vals.return_rate, vals.fx_rate, vals.fx_pnl_krw, vals.body],
    }], [rowChangeDesc(actor, "reports", before, after, null, false, isNew)]);
    let rowId = before?.id ?? (Number(results[0]?.meta?.last_row_id) || null);
    if (!rowId) {
      const saved = await db.prepare("SELECT id FROM reports WHERE user_id = ? AND date = ? AND kind = ?")
        .bind(uidOf(db), vals.date, vals.kind).first();
      rowId = saved?.id ?? null;
    }
    if (rowId && (before?.body ?? null) !== (vals.body ?? null)) {
      await execBatch(db, fileRefSyncDescs(uidOf(db), "reports", rowId, vals.body));
    }
    return json({ ok: true, id: rowId });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "reports", id);
    await ensureFileRefs(db);
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM reports WHERE user_id = ? AND id = ?",
      binds: [uidOf(db), id],
    }], [
      before ? rowChangeDesc(actor, "reports", before, null, null, true) : null,
      { sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ? AND entity_id = ?", binds: [uidOf(db), "reports", id] },
    ]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  return null;
}

// ---- Events ----

async function handleEvents(request, db, url, segs, actor) {
  if (request.method !== "GET") await ensureVersionColumns(db);
  if (request.method === "GET" && segs.length === 1) {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const eq = (url.searchParams.get("q") || "").trim();
    const pg = pageParams(url, eq ? 100 : 1000, 2000);
    let sql = "SELECT id, title, date, end_date, category, priority, focus, done, notion_url, version FROM events WHERE user_id = ?";
    const binds = [uidOf(db)];
    if (to) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { sql += " AND date < ?"; binds.push(addDaysIsoStr(to, 1)); }
      else { sql += " AND date <= ?"; binds.push(to + "\uffff"); }
    }
    if (from) { sql += " AND ((end_date IS NULL AND date >= ?) OR end_date >= ?)"; binds.push(from, from); }
    if (eq) {
      sql += " AND (title LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')";
      binds.push(likePat(eq), likePat(eq));
    }
    const countSql = sql.replace(/^SELECT [\s\S]*? FROM events/, "SELECT COUNT(*) AS c FROM events");
    sql += eq ? " ORDER BY date DESC, id DESC LIMIT ? OFFSET ?" : " ORDER BY date, id LIMIT ? OFFSET ?";
    const [rows, countRes] = await Promise.all([
      db.prepare(sql).bind(...binds, pg.limit, pg.offset).all().then((r) => r.results),
      db.prepare(countSql).bind(...binds).first(),
    ]);
    return json({ events: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateEvent(b) || validatePriorityFocus(b);
    if (bad) return json({ error: bad }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) return json({ ok: true, id: Number(dup.entity_id), duplicate: true });
    const created = { id: null, user_id: uidOf(db), title: b.title.trim(), date: b.date,
      end_date: b.end_date || null, category: b.category || null,
      priority: b.priority || null, focus: b.focus || null, done: b.done ? 1 : 0,
      notion_url: b.notion_url || null, version: 1 };
    const results = await atomicWrite(db, [{
      sql: "INSERT INTO events (user_id, title, date, end_date, category, priority, focus, done, notion_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      binds: [uidOf(db), created.title, created.date, created.end_date,
        created.category, created.priority, created.focus, created.done, created.notion_url],
    }], [
      rowChangeDesc(actor, "events", null, created, null, false, true),
      idempotencyDesc(idemKey, "events", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id: rowId });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "events", id);
      const results = await atomicWrite(db, [{
        sql: "DELETE FROM events WHERE user_id = ? AND id = ?",
        binds: [uidOf(db), id],
      }], [before ? rowChangeDesc(actor, "events", before, null, null, true) : null]);
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      const b = await parseJsonBody(request);
      const bad = validatePriorityFocus(b);
      if (bad) return json({ error: bad }, 400);
      const sets = [];
      const binds = [];
      const vals = {};
      if ("done" in b) {
        if (typeof b.done !== "boolean") return json({ error: "완료(done) 값은 불리언이어야 합니다." }, 400);
        sets.push("done = ?");
        binds.push(b.done ? 1 : 0); vals.done = b.done ? 1 : 0;
      }
      if ("priority" in b) { sets.push("priority = ?"); binds.push(b.priority || null); vals.priority = b.priority || null; }
      if ("focus" in b) { sets.push("focus = ?"); binds.push(b.focus || null); vals.focus = b.focus || null; }
      if ("date" in b) {
        if (!isValidDateTimeStr(b.date || "")) return json({ error: "시작 날짜 형식이 올바르지 않습니다." }, 400);
        sets.push("date = ?");
        binds.push(b.date); vals.date = b.date;
      }
      if ("end_date" in b) {
        if (b.end_date && !isValidDateTimeStr(b.end_date)) {
          return json({ error: "종료 날짜 형식이 올바르지 않습니다." }, 400);
        }
        sets.push("end_date = ?");
        binds.push(b.end_date || null); vals.end_date = b.end_date || null;
      }
      if ("title" in b && b.title) {
        const trimmed = String(b.title).trim();
        if (!trimmed) return json({ error: "제목을 입력해주세요." }, 400);
        sets.push("title = ?");
        binds.push(trimmed); vals.title = trimmed;
      }
      if ("category" in b) { sets.push("category = ?"); binds.push(b.category || null); vals.category = b.category || null; }
      if ("notion_url" in b) { sets.push("notion_url = ?"); binds.push(b.notion_url || null); vals.notion_url = b.notion_url || null; }
      if (!sets.length) return json({ error: "수정할 항목이 없습니다." }, 400);
      // 부분 수정에서도 시작/종료 날짜 역전 방지
      if ("date" in b || "end_date" in b) {
        let startDate = "date" in b ? b.date : null;
        let endDate = "end_date" in b ? (b.end_date || null) : undefined;
        if (startDate === null || endDate === undefined) {
          const cur = await db.prepare("SELECT date, end_date FROM events WHERE user_id = ? AND id = ?")
            .bind(uidOf(db), id).first();
          if (cur) {
            if (startDate === null) startDate = cur.date;
            if (endDate === undefined) endDate = cur.end_date;
          }
        }
        if (startDate && endDate && endDate.slice(0, 10) < startDate.slice(0, 10)) {
          return json({ error: "종료일이 시작일보다 빠릅니다." }, 400);
        }
      }
      const before = await fetchRowById(db, "events", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, b);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      sets.push("version = version + 1");
      binds.push(uidOf(db), id);
      if (versionGuardSql(b)) binds.push(Number(b.expected_version));
      const after = { ...before, ...vals, version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE events SET ${sets.join(", ")} WHERE user_id = ? AND id = ?${versionGuardSql(b)}`,
        binds,
      }], [rowChangeDesc(actor, "events", before, after, null, true)]);
      if (versionGuardSql(b) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "events", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      // PUT이어도 생략한 필드는 기존 값을 유지한다 (명시적 null만 비운다)
      const b = {
        title: "title" in raw ? raw.title : before.title,
        date: "date" in raw ? raw.date : before.date,
        end_date: "end_date" in raw ? raw.end_date : before.end_date,
        category: "category" in raw ? raw.category : before.category,
        priority: "priority" in raw ? raw.priority : before.priority,
        focus: "focus" in raw ? raw.focus : before.focus,
        done: "done" in raw ? raw.done : !!before.done,
      };
      const bad = validateEvent(b) || validatePriorityFocus(b);
      if (bad) return json({ error: bad }, 400);
      const binds = [
        String(b.title).trim(), b.date, b.end_date || null, b.category || null,
        b.priority || null, b.focus || null, b.done ? 1 : 0, uidOf(db), id,
      ];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const after = { ...before, title: String(b.title).trim(), date: b.date,
        end_date: b.end_date || null, category: b.category || null,
        priority: b.priority || null, focus: b.focus || null, done: b.done ? 1 : 0,
        version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE events SET title = ?, date = ?, end_date = ?, category = ?, priority = ?, focus = ?, done = ?, version = version + 1 WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "events", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
  }
  return null;
}

// ---- Expenses ----


// ---- 아이폰 단축어 전용 지출 추가·혜택 반영 ----
// 폰 단축어가 승인 문자 원문/혜택 화면 OCR 텍스트를 직접 POST하면 서버가 파싱한다.
// 전용 토큰은 이 두 엔드포인트(POST /api/shortcut/expense·/benefit)만 열 수 있고,
// DB에는 SHA-256 해시만 저장한다 (원문은 발급 응답에서 한 번만 표시).
const SHORTCUT_TOKEN_DDL = `CREATE TABLE IF NOT EXISTS shortcut_tokens (
  user_id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
)`;

const shortcutTokenReadyByDb = new WeakSet();
function ensureShortcutTokens(db) {
  return ensureOnce(shortcutTokenReadyByDb, db, async () => {
    await db.prepare(SHORTCUT_TOKEN_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_shortcut_tokens_hash ON shortcut_tokens(token_hash)").run();
  });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 유형 분류 (el_auto_poll.py TYPE_RULES와 동일 순서)
const EXPENSE_TYPE_RULES = [
  [["주점", "호프", "술집", "바", "포차", "이자카야"], "주점"],
  [["스타벅스", "커피", "카페", "투썸", "이디야", "메가커피", "컴포즈"], "커피전문점"],
  [["빵", "베이커리", "파리바게뜨", "뚜레쥬르", "폼드팡", "핫브레드", "단팥"], "베이커리"],
  [["CU", "GS25", "세븐일레븐", "편의점", "이마트24"], "편의점"],
  [["hair", "헤어", "미용", "네일", "피부", "마사지", "스파"], "미용"],
  [["헬스장", "헬스", "피트니스", "필라테스", "요가", "스포츠센터", "레포츠", "수영장"], "스포츠센터"],
  [["약국", "약"], "약국"],
  [["버스", "지하철", "택시", "교통", "티머니", "카카오T"], "교통"],
  [["넷플릭스", "유튜브", "구독", "멜론", "스포티파이"], "구독"],
  [["선물", "기프트"], "선물"],
  [["호텔", "항공", "여행", "숙소", "에어비앤비"], "여행"],
  [["회비", "동호회"], "회비"],
  [["경조사", "축의", "부의"], "경조사"],
  [["넥슨", "스팀", "게임", "쇼핑", "쿠팡", "올리브영", "이랜드", "지모", "네이버페이"], "쇼핑"],
  [["식당", "국수", "치킨", "피자", "햄버거", "분식", "한식", "중식", "일식", "식비",
    "쉐프", "가이오", "우아한형제들", "배민", "요기요", "쿠팡이츠", "용산들"], "식비"],
];

function classifyExpense(name) {
  for (const [kws, type] of EXPENSE_TYPE_RULES) {
    if (kws.some((k) => name.includes(k))) return type;
  }
  return "기타";
}

// 승인 문자 파싱 (el_auto_poll.py parse_sms 이식).
// 반환: { item } | { skip: "가승인"|"취소" } | { fail: 사유 } — 사유에 원문은 넣지 않는다.
function parseExpenseSms(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return { fail: "빈 내용" };
  if (t.includes("가승인")) return { skip: "가승인" };
  if (t.includes("취소")) return { skip: "취소" };
  let m = t.match(/(\d{4})[./](\d{1,2})[./](\d{1,2})\s+(\d{1,2}):(\d{2})/);
  let y, mo, d, h, mi;
  if (m) {
    [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
  } else {
    m = t.match(/(?<!\d)(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
    if (!m) return { fail: "일시 없음" };
    y = kstNow().getUTCFullYear();
    [mo, d, h, mi] = m.slice(1, 5).map(Number);
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return { fail: "일시 형식 오류" };
  const amounts = [];
  for (const am of t.matchAll(/(\d[\d,]*)\s*원/g)) {
    const prev = t.slice(Math.max(0, am.index - 3), am.index);
    if (prev.includes("누적") || prev.includes("잔액")) continue;
    amounts.push(Number(am[1].replace(/,/g, "")));
  }
  if (!amounts.length) return { fail: "금액 없음" };
  const rest = t.slice(m.index + m[0].length);
  const name = rest.split(/누적|잔액/)[0].trim();
  if (!name) return { fail: "이름 없음" };
  let method = (t.includes("체크승인") || t.includes("체크카드")) ? "계좌이체" : "신용카드";
  if (name.includes("비바리퍼블리카")) method = "토스페이";
  const pad = (n) => String(n).padStart(2, "0");
  return {
    item: {
      name,
      amount: amounts[0],
      method,
      category: classifyExpense(name),
      paid_at: `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}`,
      taxi: /택시|카카오\s*T/i.test(name),
    },
  };
}


// 사진 OCR 지출 파싱: 토스 상세 내역 / 신한카드 카드이용내역 / KB 계좌 내역 /
// 토스 전체 내역 화면.
// 실제 iOS OCR은 줄 순서가 화면 레이아웃과 다르고 여러 항목이 한 줄로
// 합쳐져 오므로, 줄 단위가 아니라 일시/날짜 앵커 기준 토큰 스트림으로 나눈다.
// 반환: { format: "shinhan"|"kb"|"toss"|null, items: [...] }
function parsePhotoExpenseOcr(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  const pad = (n) => String(n).padStart(2, "0");
  const items = [];
  let skipped = 0; // 제외·불확실이라 기록하지 않은 후보 수 (응답 진단용)
  if (!flat) return { format: null, items, skipped };
  // 이름 검증: 글자 없는 잔재(상태바 시간·달력 숫자·기호), 너무 긴 덩어리
  // (여러 가맹점이 합쳐진 OCR), 합계/잔액/캐시백 같은 부가 줄은 기록하지 않는다.
  const validName = (name) => !!name && name.length <= 40 &&
    /[가-힣A-Za-z]/.test(name) &&
    !/^(캐시백|적립|적립금|포인트\s*적립|합계|총액|잔액|조회|내역)$/.test(name.trim());
  const validAmount = (a) => Number.isFinite(a) && a > 0 && a <= 50000000;
  const AMT = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)\\s*원|\\d{1,3}(?:,\\d{3})+";
  const amtVal = (s) => Number(s.replace(/[^\d]/g, ""));
  // 이름 정리: 상태바 잔재(시간·퍼센트·기호 나열)와 한자 단독 토큰이
  // 이름 앞에 붙어 읽히는 OCR 쓰레기를 걷어낸다. 정상 이름은 건드리지 않는다.
  const cleanOcrName = (name) => {
    let toks = String(name || "").split(/\s+/).filter(Boolean)
      .filter((t) => !/%/.test(t) && !/^[\u3400-\u9fff]$/.test(t) &&
        !/^[^\p{L}\p{N}]+$/u.test(t));
    while (toks.length > 1 && (/^\d{1,2}:\d{2}$/.test(toks[0]) ||
        /^\d+$/.test(toks[0]))) toks.shift();
    return toks.join(" ").replace(/^[^가-힣A-Za-z0-9(]+/, "").trim();
  };

  // --- 토스 송금 상세 내역 (개별 건) ---
  // 화면 순서대로 유형(송금)·상단 음수 금액·카테고리·이체일시만 본다.
  // 메모·입금처·출금처·최근 거래 합계 등 다른 항목은 읽지 않는다.
  // 송금이면 종류는 계좌이체다. 카테고리는 사이트 유형 목록에 있는
  // 값만 유형으로 쓰고, 없거나 못 읽으면 기타로 기록한다.
  const isTossTransfer = /상\s*세\s*내\s*역/.test(flat) &&
    /이\s*체\s*일\s*시/.test(flat) &&
    (/송\s*금/.test(flat) || /입\s*금\s*처/.test(flat) || /출\s*금\s*처/.test(flat));
  if (isTossTransfer) {
    const transferDiag = (neg = 0, pattern = "NLACD") => ({
      mode: "transfer", dates: 1, labels: 2,
      neg_amounts: neg, pos_amounts: 0, pattern,
    });
    const amountMatch = flat.match(/[-−–—]\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/);
    if (!amountMatch) {
      return { format: "toss-transfer", items, skipped: skipped + 1,
        diag: transferDiag(0, "miss:amount") };
    }
    const amount = amtVal(amountMatch[1]);
    // 제목이 송금이면 이름도 송금이다. 수신자 이름이 제목이면 그 이름을 쓴다.
    const titleSeg = flat.slice(0, amountMatch.index);
    let name = /송\s*금/.test(titleSeg) ? "송금"
      : cleanOcrName(titleSeg
          .replace(/상\s*세\s*내\s*역|숨\s*기\s*기/g, " ")
          .replace(/\bLTE\b|\b5G\b/gi, " "));
    {
      const toks = name.split(/\s+/).filter(Boolean);
      if (toks.length > 1 && /^[A-Za-z]$/.test(toks[0]) &&
          /[가-힣]/.test(toks.slice(1).join(" "))) {
        name = toks.slice(1).join(" ");
      }
    }
    const dtRe =
      /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dtNumRe =
      /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s+(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dt = flat.match(dtRe) || flat.match(dtNumRe);
    // 카테고리는 금액 뒤~이체일시 앞 구간에서 찾는다. 행 순서(라벨→값)든
    // 열 순서(라벨 전부→값 전부)든 카테고리 값이 이 구간에 들어간다.
    const catSeg = flat.slice(amountMatch.index + amountMatch[0].length,
      dt && dt.index > amountMatch.index ? dt.index : undefined);
    const KNOWN_CATEGORIES = ["커피전문점", "스포츠센터", "베이커리", "편의점",
      "주점", "쇼핑", "미용", "약국", "교통", "구독", "선물", "여행", "회비",
      "경조사", "식비", "통신", "기타"];
    const foundCategory = KNOWN_CATEGORIES
      .map((c) => ({ c, i: catSeg.indexOf(c) }))
      .filter((x) => x.i >= 0)
      .sort((a, b) => a.i - b.i || b.c.length - a.c.length)[0]?.c || null;
    if (!dt || !validName(name) || !validAmount(amount)) {
      const miss = [!validName(name) && "name", !validAmount(amount) && "amount",
        !dt && "date"].filter(Boolean).join(",");
      return { format: "toss-transfer", items, skipped: skipped + 1,
        diag: transferDiag(1, `miss:${miss}`) };
    }
    const [y, mo, d] = dt.slice(1, 4).map(Number);
    let h = Number(dt[5]);
    const mi = Number(dt[6]);
    if (dt[4] === "오후" && h < 12) h += 12;
    if (dt[4] === "오전" && h === 12) h = 0;
    const checkDate = new Date(Date.UTC(y, mo - 1, d, h, mi));
    if (checkDate.getUTCFullYear() !== y || checkDate.getUTCMonth() !== mo - 1 ||
        checkDate.getUTCDate() !== d || h > 23 || mi > 59) {
      return { format: "toss-transfer", items, skipped: skipped + 1,
        diag: transferDiag(1, "miss:date") };
    }
    items.push({
      name, amount, method: "계좌이체",
      category: foundCategory || classifyExpense(name),
      paid_at: `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}`,
      taxi: false, dateOnly: false,
      prime: 0, methodAuthoritative: true,
      categoryAuthoritative: !!foundCategory,
    });
    return { format: "toss-transfer", items, skipped,
      diag: transferDiag(1, foundCategory ? "NLACD" : "NLAD") };
  }

  // --- 토스 상세 내역 (개별 건) ---
  // 제목(사용처 이름)·상단 음수 금액·결제방법·결제일시·캐시백만 본다.
  // 카테고리·메모·결제수단·거래 후 잔액·사용처 등 다른 항목은 읽지 않는다.
  const isTossDetail = /상\s*세\s*내\s*역/.test(flat) &&
    /결\s*제\s*방\s*법/.test(flat) && /결\s*제\s*일\s*시/.test(flat);
  if (isTossDetail) {
    const detailDiag = (neg = 0, pos = 0, pattern = "NLAD") => ({
      mode: "detail", dates: 1, labels: 2,
      neg_amounts: neg, pos_amounts: pos, pattern,
    });
    const amountMatch = flat.match(/[-−–—]\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/);
    if (!amountMatch) {
      return { format: "toss-detail", items, skipped: skipped + 1,
        diag: detailDiag(0, 0, "NLD") };
    }
    const amount = amtVal(amountMatch[1]);
    // 제목은 상단 금액 바로 앞 텍스트다. 상태바·화면 제목·아이콘 글자만 걷어낸다.
    let name = cleanOcrName(flat.slice(0, amountMatch.index)
      .replace(/상\s*세\s*내\s*역|숨\s*기\s*기/g, " ")
      .replace(/\bLTE\b|\b5G\b/gi, " "));
    {
      const toks = name.split(/\s+/).filter(Boolean);
      if (toks.length > 1 && /^[A-Za-z]$/.test(toks[0]) &&
          /[가-힣]/.test(toks.slice(1).join(" "))) {
        name = toks.slice(1).join(" ");
      }
    }
    // 라벨 뒤 구간만 본다. 다음 라벨이 나오면 그 앞에서 끊어 다른 항목 값을
    // 끌어오지 않는다.
    const segmentAfter = (labelRe, stopRe) => {
      const lm = flat.match(labelRe);
      if (!lm) return "";
      const rest = flat.slice(lm.index + lm[0].length);
      const stop = rest.search(stopRe);
      return stop >= 0 ? rest.slice(0, stop) : rest;
    };
    // iOS OCR은 행 순서(라벨→값)가 아니라 열 순서(라벨 전부→값 전부,
    // 또는 값→라벨)로 읽을 수 있다. 라벨 뒤 구간이 비면 값들의 상대
    // 순서(결제방법→결제일시→잔액→캐시백)를 앵커로 찾는다. 다른 항목
    // 값(잔액 등)은 앵커로만 세고 기록에는 쓰지 않는다.
    const stopLabels =
      /거래\s*후\s*잔액|캐\s*시\s*백|사\s*용\s*처|더\s*치\s*페\s*이/;
    const dateSeg = segmentAfter(/결\s*제\s*일\s*시/, stopLabels);
    const dtRe =
      /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dtNumRe =
      /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s+(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dt = dateSeg.match(dtRe) || dateSeg.match(dtNumRe) ||
      flat.match(dtRe) || flat.match(dtNumRe);
    const methodOf = (seg) => /토스\s*카드/.test(seg) ? "토스카드"
      : /체크\s*카드/.test(seg) ? "계좌이체"
      : /토스\s*페이/.test(seg) ? "토스페이"
      : /카카오\s*페이/.test(seg) ? "카카오페이"
      : /페이스\s*페이/.test(seg) ? "페이스페이"
      : /페이코/.test(seg) ? "페이코"
      : /네이버\s*페이|계좌\s*결제/.test(seg) ? "계좌결제"
      : /계좌\s*이체/.test(seg) ? "계좌이체"
      : /현금/.test(seg) ? "현금"
      : /포인트/.test(seg) ? "포인트"
      : /신용\s*카드|카드/.test(seg) ? "신용카드"
      : null;
    const methodSeg = segmentAfter(/결\s*제\s*방\s*법/,
      new RegExp("결\\s*제\\s*일\\s*시|" + stopLabels.source));
    let method = methodOf(methodSeg);
    if (!method && dt) {
      // 결제방법 값은 값 순서상 결제일시 값 바로 앞이다. 일시 앞 구간에서
      // 가장 뒤에 나오는 방법 키워드가 결제수단이 아니라 결제방법 값이다.
      const before = flat.slice(Math.max(0, dt.index - 80), dt.index);
      const kw = [...before.matchAll(
        /토스\s*카드|체크\s*카드|토스\s*페이|카카오\s*페이|페이스\s*페이|페이코|네이버\s*페이|계좌\s*결제|계좌\s*이체|현금|포인트|신용\s*카드/g)];
      if (kw.length) method = methodOf(kw[kw.length - 1][0]);
    }
    // 결제방법이 체크카드여도 결제수단이 토스뱅크 체크카드면 토스카드다.
    if (method === "계좌이체" && /토스\s*뱅크\s*체크\s*카드/.test(flat)) {
      method = "토스카드";
    }
    const cashbackSeg = segmentAfter(/캐\s*시\s*백/,
      /사\s*용\s*처|더\s*치\s*페\s*이/);
    let cashbackMatch = cashbackSeg.match(
      /\+?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/);
    if (!cashbackMatch) {
      // 값→라벨 순서: 캐시백 라벨 바로 앞 금액이 캐시백 값이다.
      const lm = flat.match(/캐\s*시\s*백/);
      if (lm) {
        const before = flat.slice(Math.max(0, lm.index - 24), lm.index);
        const am = [...before.matchAll(
          /\+?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원\s*$/g)];
        if (am.length) cashbackMatch = am[am.length - 1];
      }
    }
    if (!cashbackMatch && dt && /캐\s*시\s*백/.test(flat)) {
      // 라벨 전부→값 전부 순서: 일시 뒤 양수 금액은 잔액, 그다음이 캐시백.
      // 하나뿐이면 잔액으로 보고 캐시백으로 쓰지 않는다 (안전 모드).
      const after = flat.slice(dt.index + dt[0].length);
      const positives = [...after.matchAll(
        /(?<![-−–—])\+?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/g)]
      if (positives.length >= 2) cashbackMatch = positives[1];
    }
    const cashback = cashbackMatch
      ? Math.min(amtVal(cashbackMatch[1]), amount) : 0;
    if (!dt || !method || !validName(name) || !validAmount(amount)) {
      const miss = [!validName(name) && "name", !validAmount(amount) && "amount",
        !dt && "date", !method && "method"].filter(Boolean).join(",");
      return { format: "toss-detail", items, skipped: skipped + 1,
        diag: detailDiag(1, cashback ? 1 : 0, `miss:${miss}`) };
    }
    const [y, mo, d] = dt.slice(1, 4).map(Number);
    let h = Number(dt[5]);
    const mi = Number(dt[6]);
    if (dt[4] === "오후" && h < 12) h += 12;
    if (dt[4] === "오전" && h === 12) h = 0;
    const checkDate = new Date(Date.UTC(y, mo - 1, d, h, mi));
    if (checkDate.getUTCFullYear() !== y || checkDate.getUTCMonth() !== mo - 1 ||
        checkDate.getUTCDate() !== d || h > 23 || mi > 59) {
      return { format: "toss-detail", items, skipped: skipped + 1,
        diag: detailDiag(1, cashback ? 1 : 0) };
    }
    items.push({
      name, amount, method, category: classifyExpense(name),
      paid_at: `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}`,
      taxi: /택시|카카오\s*T/i.test(name), dateOnly: false,
      prime: cashback, methodAuthoritative: true,
    });
    return { format: "toss-detail", items, skipped,
      diag: detailDiag(1, cashback ? 1 : 0, cashback ? "NLADC" : "NLAD") };
  }

  // --- 신한카드 카드이용내역 ---
  // 실제 OCR 순서: 가맹점 → 일시 → 본인/일시불/신용 라벨 → 금액 → 다음 가맹점 …
  // (금액이 일시 앞에 오는 순서도 지원). 일시를 앵커로 건별 분리한다.
  const dtRe = /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s+(\d{1,2}):(\d{2})/g;
  const dts = [...flat.matchAll(dtRe)];
  const isShinhan = flat.includes("카드이용내역") || flat.includes("매출전표") ||
    (dts.length >= 1 && /일시불|할부/.test(flat));
  const shinhanDiag = (mode) => {
    const toks = [];
    const re = /(\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}\s+\d{1,2}:\d{2})|(본인\s*\d+\*?|일시불|할부|신용|체크|자동납부)|((?:\d{1,3}(?:,\d{3})+|\d+)\s*원|\d{1,3}(?:,\d{3})+)|(\d+\s*%)|(?<!\d)(\d{1,2}:\d{2})(?!\d)|([\u3400-\u9fff])|(\S+)/g;
    for (const m of flat.matchAll(re)) {
      toks.push(m[1] ? "D" : m[2] ? "L" : m[3] ? "A" : m[4] ? "%" : m[5] ? "t" : m[6] ? "H" : "n");
    }
    return { mode, dates: dts.length,
      labels: (flat.match(/일시불|할부/g) || []).length,
      neg_amounts: 0, pos_amounts: toks.filter((x) => x === "A").length,
      pattern: toks.join("").slice(0, 400) };
  };
  if (isShinhan && !dts.length) return { format: "shinhan", items, skipped, diag: shinhanDiag("none") };
  if (isShinhan && dts.length) {
    const stripLabels = (s) => s
      .replace(/본인\s*\d+\*?/g, " ")
      .replace(/일시불|할부|신용|체크/g, " ")
      .replace(/총\s*\d+\s*건/g, " ")
      .replace(/자동납부|신한슈퍼\s*SOL|분할납부|즉시결제|일부결제금액|이월약정\s*\(?리볼빙\)?/g, " ")
      .replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, " ")
      .replace(/[·•|]/g, " ").replace(/\s+/g, " ").trim();
    const cleanHeader = (s) => stripLabels(s
      .replace(/카드이용내역\s*\(?매출전표\)?/g, " ")
      .replace(/\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}\s*[~\-]\s*\d{1,2}[.\-/]\d{1,2}/g, " ")
      .replace(/분할납부|즉시결제|일부결제금액|이월약정\s*\(?리볼빙\)?/g, " ")
      .replace(/총\s*\d+\s*건/g, " "));
    // 일시 사이 구간들. 구간 i = 일시_i 뒤 ~ 일시_{i+1} 앞 (마지막은 끝까지)
    const segs = dts.map((m, i) => flat.slice(
      m.index + m[0].length,
      i + 1 < dts.length ? dts[i + 1].index : flat.length));
    // 순서 판정: 첫 구간에서 금액 뒤에 가맹점 텍스트가 이어지면 실제 OCR 순서(A),
    // 금액이 구간 끝에 있으면 금액-선행 순서(B).
    let orderA = true;
    {
      const s0 = stripLabels(segs[0]);
      const am = s0.match(new RegExp(AMT));
      if (segs.length > 1) {
        if (am) orderA = s0.slice(am.index + am[0].length).trim().length > 0;
      } else {
        // 단일 건: 일시 뒤 구간에 금액이 있으면 A, 없으면 금액-선행(B)
        orderA = !!am;
      }
    }
    const pre = cleanHeader(flat.slice(0, dts[0].index));
    const parsed = dts.map((m, i) => ({
      y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5],
      check: /체크/.test(segs[i]), cancel: /취소/.test(segs[i]),
      name: "", amount: null,
    }));
    if (orderA) {
      // 첫 가맹점: 헤더/합계 금액을 걷어낸 나머지
      parsed[0].name = pre.replace(new RegExp(AMT, "g"), " ")
        .replace(/\s+/g, " ").trim();
      segs.forEach((seg, i) => {
        const s = stripLabels(seg);
        const am = s.match(new RegExp(AMT));
        if (!am) return;
        parsed[i].amount = amtVal(am[0]);
        if (i + 1 < parsed.length) {
          parsed[i + 1].name = s.slice(am.index + am[0].length)
            .replace(/\s+/g, " ").trim();
        }
      });
    } else {
      // 금액 선행: 헤더 구간 마지막 금액이 첫 건 금액, 그 앞 텍스트가 가맹점
      const preAmts = [...pre.matchAll(new RegExp(AMT, "g"))];
      if (preAmts.length) {
        const last = preAmts[preAmts.length - 1];
        // 금액이 하나뿐이고 그 뒤에 가맹점 텍스트가 이어지면 상단 합계로 보고
        // 첫 건 금액으로 쓰지 않는다 (없는 기록 방지).
        const afterAmt = pre.slice(last.index + last[0].length).trim();
        if (preAmts.length === 1 && afterAmt) { parsed[0].amount = null; }
        else parsed[0].amount = amtVal(last[0]);
        const before = preAmts.length > 1
          ? pre.slice(preAmts[0].index + preAmts[0][0].length, last.index)
          : pre.slice(0, last.index);
        parsed[0].name = before.replace(/\s+/g, " ").trim();
      }
      segs.forEach((seg, i) => {
        if (i + 1 >= parsed.length) return;
        const s = stripLabels(seg);
        const amts = [...s.matchAll(new RegExp(AMT, "g"))];
        if (!amts.length) return;
        const last = amts[amts.length - 1];
        parsed[i + 1].amount = amtVal(last[0]);
        parsed[i + 1].name = s.slice(0, last.index).replace(/\s+/g, " ").trim();
      });
    }
    for (const p of parsed) {
      const name = cleanOcrName((p.name || "").replace(/^[\s·•|]+|[\s·•|]+$/g, "").trim());
      if (!validName(name) || !validAmount(p.amount) || p.cancel) { skipped++; continue; }
      if (p.mo < 1 || p.mo > 12 || p.d < 1 || p.d > 31 || p.h > 23 || p.mi > 59) { skipped++; continue; }
      const method = p.check ? "계좌이체"
        : name.includes("비바리퍼블리카") ? "토스페이" : "신용카드";
      items.push({
        name, amount: p.amount, method, category: classifyExpense(name),
        paid_at: `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`,
        taxi: /택시|카카오\s*T/i.test(name), dateOnly: false,
      });
    }
    const diag = shinhanDiag(orderA ? "A" : "B");
    diag.segs = parsed.map((p) => (p.name || "").split(/\s+/).filter(Boolean).length).join(",");
    return { format: "shinhan", items, skipped, diag };
  }

  // --- KB 계좌 내역 ---
  // 행 구성: 날짜(MM.DD, 같은 날 후속 행은 생략) · 상대 이름 · 출금액(음수) ·
  // 시간(HH:MM) · 잔액(양수). 입금은 양수 금액 + 잔액 순서라 제외하고,
  // 잔액은 거래 금액으로 잡지 않는다. 토큰 스트림 상태 기계로 순서 변형을 흡수한다.
  const kbDateRe = /(?<!\d)(\d{1,2})\.(\d{1,2})(?!\d)/g;
  const kbDates = [...flat.matchAll(kbDateRe)];
  const negAmtReKb = /[-−–—]\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원/;
  const isKb = (/채우기/.test(flat) && /보내기/.test(flat)) ||
    (kbDates.length >= 2 && negAmtReKb.test(flat) && /(?<!\d)\d{1,2}:\d{2}(?!\d)/.test(flat));
  if (isKb) {
    const nowKb = kstNow();
    const yearFor = (mo) => nowKb.getUTCFullYear() +
      (mo === 12 && nowKb.getUTCMonth() === 0 ? -1
        : mo === 1 && nowKb.getUTCMonth() === 11 ? 1 : 0);
    // 제외: 카드 대금 출금(카드 지출과 이중), 자기 계좌 이동, 적금·청약·예금·증권 등 자산 이동
    const KB_EXCLUDE = [
      /신한카드|삼성카드|현대카드|롯데카드|우리카드|하나카드|국민카드|농협카드|BC카드|비씨카드|씨티카드|카드대금/,
      /토뱅|토스뱅크|내\s*계좌|내계좌/,
      /적금|청약|예금|ISA|증권|투자/,
    ];
    const kbMethod = (name) =>
      /토스페이/.test(name) ? "토스페이"
      : /카카오페이/.test(name) ? "카카오페이"
      : /페이스페이/.test(name) ? "페이스페이"
      : /페이코/.test(name) ? "페이코"
      : /네이버페이/.test(name) ? "계좌결제"
      : "계좌이체";
    const tokenRe = /(?<!\d)(\d{1,2})\.(\d{1,2})(?!\d)|(?<!\d)(\d{1,2}):(\d{2})(?!\d)|([-−–—])\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원|(\d{1,3}(?:,\d{3})+|\d+)\s*원/g;
    let curMo = null, curDay = null, pendingName = "", pendingTime = null;
    let lastItem = null, expectBalance = false, swallowTime = false;
    let prevEnd = 0;
    const cleanKbText = (s) => s
      .replace(/채우기|보내기/g, " ")
      .replace(/(?<![가-힣])전체(?![가-힣])/g, " ")
      .replace(/[·•|]/g, " ").replace(/\s+/g, " ").trim();
    for (const tk of flat.matchAll(tokenRe)) {
      const gap = cleanKbText(flat.slice(prevEnd, tk.index));
      prevEnd = tk.index + tk[0].length;
      if (gap) {
        // 새 상대 이름이 시작되면 직전 행의 시간/잔액 대기는 끝난다
        pendingName = pendingName ? `${pendingName} ${gap}` : gap;
        lastItem = null; expectBalance = false; swallowTime = false;
      }
      if (tk[1] !== undefined) { // 날짜 MM.DD: 새 행 시작, 앞 텍스트(계좌명 등)는 버린다
        const mo = Number(tk[1]), d = Number(tk[2]);
        if (mo < 1 || mo > 12 || d < 1 || d > 31) continue; // 날짜 아닌 숫자 조합은 무시
        curMo = mo; curDay = d;
        pendingName = ""; pendingTime = null; lastItem = null;
        expectBalance = false; swallowTime = false;
      } else if (tk[3] !== undefined) { // 시간 HH:MM
        const h = Number(tk[3]), mi = Number(tk[4]);
        if (h > 23 || mi > 59) continue;
        if (swallowTime) { swallowTime = false; continue; }
        if (lastItem && !lastItem.time) lastItem.time = [h, mi];
        else if (!pendingTime) pendingTime = [h, mi];
      } else if (tk[5] !== undefined) { // 음수 금액 = 출금
        const name = pendingName.trim();
        pendingName = "";
        expectBalance = true; swallowTime = false;
        lastItem = null;
        if (!validName(name) || !validAmount(amtVal(tk[6])) || curMo == null) {
          skipped++; pendingTime = null; swallowTime = true; continue;
        }
        if (KB_EXCLUDE.some((re) => re.test(name))) {
          skipped++; pendingTime = null; swallowTime = true; continue;
        }
        const item = {
          name, amount: amtVal(tk[6]), method: kbMethod(name),
          category: classifyExpense(name),
          mo: curMo, day: curDay, time: pendingTime, dateOnly: false,
        };
        pendingTime = null;
        items.push(item);
        lastItem = item;
      } else { // 양수 금액: 잔액이거나 입금
        if (expectBalance) { expectBalance = false; continue; }
        if (pendingName) { // 입금 행: 이름·시간·잔액까지 통째로 건너뛴다
          skipped++;
          pendingName = ""; pendingTime = null;
          expectBalance = true; swallowTime = true; lastItem = null;
        }
      }
    }
    const kbItems = items.splice(0).map((it) => {
      const [h, mi] = it.time || [0, 0];
      return {
        name: it.name, amount: it.amount, method: it.method, category: it.category,
        paid_at: `${yearFor(it.mo)}-${pad(it.mo)}-${pad(it.day)}T${pad(h)}:${pad(mi)}`,
        taxi: /택시|카카오\s*T/i.test(it.name), dateOnly: !it.time,
      };
    });
    return { format: "kb", items: kbItems, skipped };
  }

  // --- 토스 전체 내역 (단순 모델) ---
  // 규칙은 세 가지뿐이다.
  // 1) 결제수단 라벨이 항목 경계다. 라벨 앞 텍스트 구간이 그 항목 이름이고,
  //    구분자(|) 뒤 부가 문구는 버린다. 부가 문구 뒤에 다음 가맹점명이
  //    이어져 한 구간에 합쳐 읽히면 구간을 나눠 각각 항목으로 센다.
  // 2) 금액은 등장 순서대로 항목에 1:1 배정한다. 열 단위 OCR이면 금액 열이
  //    뒤에 몰려 있고, 교대 순서면 항목 바로 뒤에 온다. 어느 쪽이든 순서가
  //    같으므로 같은 규칙으로 맞는다. 라벨보다 먼저 나오는 금액(달력 합계)과
  //    항목 없이 끼어든 금액(캐시백 부가 줄)은 세지 않는다.
  // 3) 날짜 구분(N일 X요일)이 날짜 경계다. 첫 구분 앞 항목은 선택된 날짜
  //    (첫 구분일+1)로 본다.
  // 취소선 원금액은 양수라 지출로 세지 않는다. 최종금액 마이너스가 빠져
  // 양수 쌍(원금액 > 최종금액)으로 읽히면 작은 쪽을 지출로 본다.
  // 항목 수와 금액 수가 끝까지 안 맞으면 배정이 밀린 것으로 보고 전부
  // 기록하지 않는다 (잘못된 행보다 누락이 낫다).
  const dayRe = /(\d{1,2})\s*일\s*[월화수목금토일]요일/g;
  const days = [...flat.matchAll(dayRe)];
  const negAmtRe = /[-−–—]\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원/;
  const isToss = days.length > 0 ||
    (/전체/.test(flat) && /카드/.test(flat) && negAmtRe.test(flat));
  if (!isToss) return { format: null, items, skipped };
  const now = kstNow();
  let month = now.getUTCMonth() + 1, year = now.getUTCFullYear();
  const monthHeader = flat.slice(0, 200).match(/(\d{1,2})\s*월(?!\s*요일)/);
  if (monthHeader) {
    month = Number(monthHeader[1]);
    if (month === 12 && now.getUTCMonth() === 0) year -= 1;
    if (month === 1 && now.getUTCMonth() === 11) year += 1;
  }
  const labelSrc = String.raw`Toss\s*One|토스원|토스\s*카드|내\s*\S+\s*계좌|(?:토스뱅크\s*)?체크카드|\S+은행`;
  // 진단: 토큰 유형 순서 패턴만 기록한다 (원문·값·이름 없음).
  // D=날짜구분 L=결제수단라벨 a=음수금액 A=양수금액 t=시간 M=월헤더 n=기타텍스트
  const diagTokens = [];
  {
    const tokRe = new RegExp(
      String.raw`(\d{1,2}\s*일\s*[월화수목금토일]요일)|(${labelSrc})|([-−–—])\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원|(?:\d{1,3}(?:,\d{3})+|\d+)\s*원|(?<!\d)\d{1,2}:\d{2}(?!\d)|(\d{1,2}\s*월(?!\s*요일))|([가-힣A-Za-z][가-힣A-Za-z0-9()]*)`,
      "gi");
    for (const m of flat.matchAll(tokRe)) {
      diagTokens.push(m[1] ? "D" : m[2] ? "L" : m[3] ? "a"
        : /원/.test(m[0]) ? "A" : m[4] ? "M" : m[5] ? "n" : "t");
    }
  }
  const segDiag = [];
  const tossDiag = (uncertain = null) => ({
    mode: "simple", uncertain,
    segs: segDiag.length ? segDiag.join(",") : null,
    dates: diagTokens.filter((x) => x === "D").length,
    labels: diagTokens.filter((x) => x === "L").length,
    neg_amounts: diagTokens.filter((x) => x === "a").length,
    pos_amounts: diagTokens.filter((x) => x === "A").length,
    pattern: diagTokens.join("").slice(0, 400),
  });
  // 이름 구간에서 화면 장식(탭·달력 숫자·시간 등)을 지운다.
  const cleanName = (s) => s
    .replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, " ")
    .replace(/\d+\s*%/g, " ")
    .replace(/전체|입[·\s]?출금|투자|페이[·\s]?기타/g, " ")
    .replace(/(?<![가-힣])카드(?![가-힣])/g, " ")
    .replace(/\d{1,2}\s*월/g, " ")
    .replace(/(?<![가-힣])[일월화수목금토](?![가-힣])/g, " ")
    .replace(/(?<![\d,])\d{1,2}(?![\d,:])/g, " ")
    .replace(/[·•]/g, " ")
    .replace(/\s+/g, " ").trim();
  // 아이콘에 작게 써진 영문 글자를 OCR이 이름 앞에 붙여 읽는 경우 제거.
  // 보수적으로: (1) 영문 토큰들 뒤에 영문+한글 결합 토큰(실제 이름 본체)이
  // 오면 앞 영문은 아이콘 글자로 본다. (2) 소문자 영문 토큰 뒤에 한글
  // 이름이 이어지면 아이콘 작은 글자로 본다. 대문자 브랜드+한글, 영문만인
  // 이름은 건드리지 않는다.
  const stripIconText = (s) => {
    const toks = s.split(" ").filter(Boolean);
    if (toks.length < 2) return s;
    const idx = toks.findIndex((t, i) => i > 0 && /^[A-Za-z]+[가-힣]/.test(t));
    if (idx > 0 && toks.slice(0, idx).every((t) => /^[A-Za-z]+$/.test(t)))
      return toks.slice(idx).join(" ");
    let i = 0;
    while (i < toks.length - 1 && /^[a-z]+$/.test(toks[i]) &&
           /[가-힣]/.test(toks.slice(i + 1).join(" "))) i++;
    return i > 0 ? toks.slice(i).join(" ") : s;
  };
  const methodOfLabel = (label) => /토스\s*카드|토스\s*뱅크\s*체크\s*카드/.test(label) ? "토스카드"
    : /Toss\s*One|토스원/i.test(label) ? "신용카드"
    : /체크카드/.test(label) ? "계좌이체"
    : /내\s*\S*\s*계좌/.test(label) ? "계좌이체"
    : "계좌결제"; // 은행 라벨

  // 토큰 순회: 날짜 구분 / 라벨 / 금액만 경계로 본다.
  const entries = []; // {day, name, label, splitHead}
  const amounts = []; // {neg, value}
  let curDay = days.length ? Number(days[0][1]) + 1 : now.getUTCDate();
  let pending = "";
  let lastLabelEnd = -1, firstLabelStart = -1;
  for (const lm of flat.matchAll(new RegExp(labelSrc, "gi"))) {
    if (firstLabelStart < 0) firstLabelStart = lm.index;
    lastLabelEnd = Math.max(lastLabelEnd, lm.index + lm[0].length);
  }
  // 금액 열이 뒤에 몰린 열 단위 OCR인지: 라벨 사이에는 금액이 없고
  // 마지막 라벨 뒤에 금액이 몰려 있으면 열 단위다.
  const amtScanRe = /([-−–—])?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원/g;
  let amountsBetweenLabels = 0, amountsAfterLastLabel = 0;
  for (const am of flat.matchAll(amtScanRe)) {
    if (am.index >= lastLabelEnd) amountsAfterLastLabel++;
    else if (am.index > firstLabelStart) amountsBetweenLabels++;
  }
  const columnTail = amountsBetweenLabels === 0 && amountsAfterLastLabel >= 2;
  const tokenRe = new RegExp(
    String.raw`(\d{1,2})\s*일\s*[월화수목금토일]요일|(${labelSrc})|([-−–—])?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원`,
    "gi");
  let prevEnd = 0;
  for (const tk of flat.matchAll(tokenRe)) {
    pending += " " + flat.slice(prevEnd, tk.index);
    prevEnd = tk.index + tk[0].length;
    if (tk[1] !== undefined) { // 날짜 구분
      curDay = Number(tk[1]);
      pending = "";
    } else if (tk[2] !== undefined) { // 라벨: 항목 확정
      const nameText = pending;
      pending = "";
      const parts = nameText
        .split(/[|ㅣ｜│¦]|(?:내\s*)?포인트\s*사용\S*/)
        .map((p) => stripIconText(cleanName(p))).filter(Boolean);
      segDiag.push(
        `${(nameText.match(/[가-힣A-Za-z][가-힣A-Za-z0-9()]*/g) || []).length}` +
        `${/[|ㅣ｜│¦]/.test(nameText) ? "s" : ""}` +
        `${/포인트\s*사용/.test(nameText) ? "p" : ""}:${parts.length}`);
      if (!parts.length) {
        entries.push({ day: curDay, name: "", label: tk[2], splitHead: false });
      } else {
        parts.forEach((part, i) => entries.push({
          day: curDay, name: part, label: tk[2],
          splitHead: i < parts.length - 1,
        }));
      }
    } else { // 금액
      pending = "";
      // 항목이 아직 없거나(달력 합계) 항목 수만큼 이미 받았으면(캐시백 등
      // 부가 금액) 세지 않는다. 단, 마지막 라벨 뒤 금액 열은 전부 받는다.
      if (amounts.length < entries.length ||
          (columnTail && tk.index >= lastLabelEnd)) {
        amounts.push({ neg: !!tk[3], value: amtVal(tk[4]) });
      } else {
        skipped++;
      }
    }
  }

  // 금액 정리: 취소선 원금액(양수) 제거, 마이너스 빠진 최종금액 복원.
  const usable = []; // {expense: bool, value}
  for (let i = 0; i < amounts.length; i++) {
    const a = amounts[i];
    const next = amounts[i + 1];
    const prev = usable[usable.length - 1];
    if (!a.neg && next && !next.neg && a.value !== next.value) {
      // 취소선 원금액+최종금액 쌍. OCR 순서가 최종금액→원금액일 수도 있어
      // 순서와 무관하게 작은 쪽(최종금액)을 지출로 본다.
      usable.push({ expense: true, value: Math.min(a.value, next.value) });
      skipped++; i++;
    } else if (!a.neg && prev && prev.expense && a.value > prev.value) {
      skipped++; // 최종금액 뒤 취소선 원금액
    } else {
      usable.push({ expense: a.neg, value: a.value });
    }
  }
  // 개수 맞추기: 금액이 많으면 입금(양수)부터, 항목이 많으면 합쳐 읽힌
  // 구간의 앞부분(splitHead)부터 버린다. 그래도 안 맞으면 전부 제외.
  let kept = entries;
  if (usable.length > kept.length) {
    for (let i = 0; i < usable.length && usable.length > kept.length; i++) {
      if (!usable[i].expense) { usable.splice(i, 1); skipped++; i--; }
    }
  }
  if (kept.length > usable.length) {
    let excess = kept.length - usable.length;
    kept = kept.filter((e) => {
      if (e.splitHead && excess > 0) { excess--; skipped++; return false; }
      return true;
    });
  }
  if (kept.length !== usable.length) {
    skipped += kept.length;
    return { format: "toss", items, skipped,
      diag: tossDiag(`count_mismatch entries=${kept.length} amounts=${usable.length}`) };
  }
  kept.forEach((e, i) => {
    const a = usable[i];
    if (!a.expense) { skipped++; return; } // 입금
    if (e.day < 1 || e.day > 31 || !validName(e.name) || !validAmount(a.value)) {
      skipped++; return;
    }
    if (/내\s*계좌\s*이체/.test(e.name)) { skipped++; return; } // 자기 계좌 간 이체
    if (/^(캐시백|적립금|포인트\s*적립)$/.test(e.name)) { skipped++; return; }
    items.push({
      name: e.name, amount: a.value,
      method: e.name.includes("비바리퍼블리카") ? "토스페이" : methodOfLabel(e.label),
      category: classifyExpense(e.name),
      paid_at: `${year}-${pad(month)}-${pad(e.day)}T00:00`,
      taxi: /택시|카카오\s*T/i.test(e.name), dateOnly: true,
    });
  });
  return { format: "toss", items, skipped, diag: tossDiag() };
}

// 단축어 토큰 검증. token_hash로 역조회해 해당 토큰 소유자의 user_id를 반환한다.
async function verifyShortcutToken(request, db) {
  const retryAfter = await authRateRetryAfter(db, "shortcut", request);
  if (retryAfter) return { denied: tooManyAttempts(retryAfter), userId: null };
  await ensureShortcutTokens(db);
  const header = request.headers.get("authorization") || "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const hash = presented ? await sha256Hex(presented) : "";
  const row = hash
    ? await db.prepare("SELECT user_id, token_hash FROM shortcut_tokens WHERE token_hash = ?").bind(hash).first()
    : null;
  const ok = !!row && !!hash && timingSafeEq(hash, row.token_hash);
  if (!ok) {
    // 사유 코드만 남긴다 (토큰 값·헤더 원문은 기록 금지). detail은
    // api_errors 메시지에 붙어 관리 페이지에서 구분할 수 있다.
    const anyToken = (!header || !header.startsWith("Bearer ") || !presented || /\s/.test(presented))
      ? true
      : !!(await db.prepare("SELECT 1 AS ok FROM shortcut_tokens LIMIT 1").first());
    const reason = !header ? "no_header"
      : !header.startsWith("Bearer ") ? "bad_scheme"
      : !presented ? "empty_token"
      : /\s/.test(presented) ? "token_has_space"
      : !anyToken ? "no_token_issued"
      : "token_mismatch";
    await recordAuthFailure(db, "shortcut", request);
    return { denied: json({ error: "unauthorized", detail: `shortcut_auth:${reason}` }, 401), userId: null };
  }
  await clearAuthFailures(db, "shortcut", request);
  return { denied: null, userId: Number(row.user_id) || DEFAULT_USER_ID };
}

async function touchShortcutToken(db) {
  await db.prepare("UPDATE shortcut_tokens SET last_used_at = ? WHERE user_id = ?")
    .bind(new Date().toISOString(), uidOf(db)).run().catch(() => {});
}


// 지출 기록 출처: 자동입력(문자 전달)/수동입력/사진입력/이관입력.
// 사용자가 수정할 수 없고 표시만 한다 (PATCH/PUT 화이트리스트에 없음).
// 수동 수정 전 원래 이름(A)은 별칭으로 보관한다. 혜택 사진은 A 이름으로
// 오므로 혜택 매칭에서 현재 이름(B)과 별칭을 함께 본다.
const parseNameAliases = (row) => {
  try {
    const v = JSON.parse(row?.name_aliases || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()) : [];
  } catch { return []; }
};
const withNameAlias = (row, oldName, newName) => {
  const list = parseNameAliases(row);
  const old = String(oldName || "").trim();
  if (old && old !== String(newName || "").trim() && !list.includes(old)) list.push(old);
  return JSON.stringify(list.filter((x) => x !== String(newName || "").trim()));
};
// 승인 문자 이름은 최대 6글자까지만 온다. 사진 속 전체 이름과 비교할 때는
// 앞 6글자가 맞으면 같은 가맹점으로 본다. 공백은 세지 않으며(문자 절단
// 지점에 공백이 끼면 공백 뺀 글자가 5자만 남을 수 있어, 5자 이상인 쪽이
// 다른 쪽의 접두사여도 같은 것으로 본다). 구분자 뒤 부가 표기는 뺀다.
const expenseNameKey = (s) =>
  String(s || "").split(/[|ㅣ]/)[0].replace(/\s+/g, "").trim();
const expenseNamesMatch6 = (a, b) => {
  const na = expenseNameKey(a), nb = expenseNameKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const head = (s) => [...s].slice(0, 6).join("");
  if (head(na) === head(nb)) return true;
  const [short, long] = [...na].length < [...nb].length ? [na, nb] : [nb, na];
  return [...short].length >= 5 && long.startsWith(short);
};
// 현재 이름과 수동 수정 전 별칭 중 하나라도 사진 이름과 앞 6글자가 맞으면
// 같은 건이다 (별칭이 승인 문자 절단본이어도 사진 전체 이름과 맞는다).
const expenseRowNameMatches6 = (row, name) =>
  [row?.name, ...parseNameAliases(row)].some((nm) => expenseNamesMatch6(nm, name));
// 수동 수정 필드 잠금: 사용자가 직접 바꾼 필드는 사진/혜택 호출이
// 건드리지 않는다 (이름·결제일시·금액·실지출·할인·적립·유형·종류·지출수익·메모).
const EXPENSE_LOCKABLE_FIELDS = ["name", "paid_at", "amount", "actual",
  "card_discount", "prime", "category", "method", "io", "memo"];
const parseLockedFields = (row) => {
  try {
    const v = JSON.parse(row?.locked_fields || "[]");
    return Array.isArray(v) ? v.filter((x) => EXPENSE_LOCKABLE_FIELDS.includes(x)) : [];
  } catch { return []; }
};
const isFieldLocked = (row, field) =>
  parseLockedFields(row).includes(field) || (field === "name" && !!row?.name_locked);
const withLockedFields = (row, fields) => JSON.stringify(
  [...new Set([...parseLockedFields(row),
    ...(row?.name_locked ? ["name"] : []), ...fields])]
    .filter((x) => EXPENSE_LOCKABLE_FIELDS.includes(x)));
const expenseFieldEq = (field, a, b) => {
  const numeric = ["amount", "actual", "card_discount", "prime"].includes(field);
  const norm = (v) => (v === null || v === undefined || v === "")
    ? (numeric ? 0 : null)
    : numeric ? Number(v) : String(v).trim();
  return norm(a) === norm(b);
};
const expenseSourceReadyByDb = new WeakSet();
const EXPENSE_EXTRA_COLS = [
  ["source", "TEXT"],
  ["name_locked", "INTEGER NOT NULL DEFAULT 0"],
  ["name_aliases", "TEXT"],
  ["locked_fields", "TEXT"],
  ["memo", "TEXT"],
];
function ensureExpenseSource(db) {
  return ensureOnce(expenseSourceReadyByDb, db, async () => {
      const [infoRes, flagRes] = await Promise.all([
        db.prepare("PRAGMA table_info(expenses)").all(),
        db.prepare(
          `SELECT key FROM settings WHERE user_id = ?
             AND key IN ('name_lock_backfilled', 'name_alias_backfilled', 'field_locks_backfilled')`
        ).bind(uidOf(db)).all().catch(() => ({ results: [] })),
      ]);
      const colNames = new Set((infoRes.results || []).map((c) => c.name));
      for (const [col, def] of EXPENSE_EXTRA_COLS) {
        if (colNames.size && !colNames.has(col)) {
          try { await db.prepare(`ALTER TABLE expenses ADD COLUMN ${col} ${def}`).run(); }
          catch (e) { if (!isDuplicateColErr(e)) throw e; }
        }
      }
      const doneFlags = new Set((flagRes.results || []).map((r) => r.key));
      // 소급 잠금 (1회): 변경 기록에서 사용자가 이름을 바꾼 건 중
      // 현재 이름이 그 수정 결과와 같은 행만 잠근다. 이후 사진 입력으로
      // 이름이 이미 바뀐 행은 현재 이름이 사진 이름이라 잠그지 않는다.
      if (!doneFlags.has("name_lock_backfilled")) try {
        {
          await ensureHistory(db);
          await db.prepare(
            `UPDATE expenses SET name_locked = 1
              WHERE user_id = ? AND COALESCE(name_locked, 0) = 0 AND EXISTS (
                SELECT 1 FROM history h
                 WHERE h.user_id = expenses.user_id AND h.entity = 'expenses'
                   AND h.entity_id = CAST(expenses.id AS TEXT)
                   AND h.actor = '사용자' AND h.action = '수정'
                   AND json_extract(h.before_json, '$.name') IS NOT NULL
                   AND json_extract(h.before_json, '$.name') <> json_extract(h.after_json, '$.name')
                   AND json_extract(h.after_json, '$.name') = expenses.name
                   AND h.id = (SELECT MAX(h2.id) FROM history h2
                                WHERE h2.user_id = h.user_id AND h2.entity = 'expenses'
                                  AND h2.entity_id = h.entity_id AND h2.actor = '사용자'
                                  AND h2.action = '수정'
                                  AND json_extract(h2.before_json, '$.name') IS NOT NULL
                                  AND json_extract(h2.before_json, '$.name') <> json_extract(h2.after_json, '$.name'))
              )`
          ).bind(uidOf(db)).run();
          await db.prepare(
            "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'name_lock_backfilled', '1')"
          ).bind(uidOf(db)).run();
        }
      } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
      // 별칭 소급 (1회): 잠금 소급과 같은 기준으로, 현재 이름이 마지막
      // 수동 수정 결과와 같은 행에 수정 전 이름들을 별칭으로 채운다.
      if (!doneFlags.has("name_alias_backfilled")) try {
        {
          await ensureHistory(db);
          const hist = (await db.prepare(
            `SELECT entity_id, before_json, after_json FROM history
              WHERE user_id = ? AND entity = 'expenses' AND actor = '사용자'
                AND action = '수정' ORDER BY id`
          ).bind(uidOf(db)).all()).results;
          const byRow = new Map();
          for (const h of hist) {
            let before, after;
            try { before = JSON.parse(h.before_json || "null"); after = JSON.parse(h.after_json || "null"); }
            catch { continue; }
            if (!before?.name || !after?.name || before.name === after.name) continue;
            const id = Number(h.entity_id);
            if (!byRow.has(id)) byRow.set(id, { olds: [], latest: null });
            const rec = byRow.get(id);
            if (!rec.olds.includes(before.name)) rec.olds.push(before.name);
            rec.latest = after.name;
          }
          for (const [id, rec] of byRow) {
            const row = await fetchRowById(db, "expenses", id);
            if (!row || row.name !== rec.latest) continue;
            let aliases = row.name_aliases;
            for (const old of rec.olds) {
              aliases = withNameAlias({ name_aliases: aliases }, old, row.name);
            }
            if (aliases !== row.name_aliases) {
              await db.prepare(
                "UPDATE expenses SET name_aliases = ? WHERE user_id = ? AND id = ?"
              ).bind(aliases, uidOf(db), id).run();
            }
          }
          await db.prepare(
            "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'name_alias_backfilled', '1')"
          ).bind(uidOf(db)).run();
        }
      } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
      // 필드 잠금 소급 (1회): 변경 기록에서 사용자가 바꾼 필드 중 현재
      // 값이 마지막 수동 수정 결과와 같은 필드만 잠근다. 이후 사진/혜택
      // 호출로 값이 이미 바뀐 필드는 현재 값이 호출 결과라 잠그지 않는다.
      if (!doneFlags.has("field_locks_backfilled")) try {
        {
          await ensureHistory(db);
          const hist = (await db.prepare(
            `SELECT entity_id, before_json, after_json FROM history
              WHERE user_id = ? AND entity = 'expenses' AND actor = '사용자'
                AND action = '수정' ORDER BY id`
          ).bind(uidOf(db)).all()).results;
          const byRow = new Map(); // id -> field -> 마지막 수동 수정 결과값
          for (const h of hist) {
            let before, after;
            try { before = JSON.parse(h.before_json || "null"); after = JSON.parse(h.after_json || "null"); }
            catch { continue; }
            if (!before || !after) continue;
            const id = Number(h.entity_id);
            for (const f of EXPENSE_LOCKABLE_FIELDS) {
              if (!(f in before) || !(f in after)) continue;
              if (expenseFieldEq(f, before[f], after[f])) continue;
              if (!byRow.has(id)) byRow.set(id, {});
              byRow.get(id)[f] = after[f];
            }
          }
          const nameLockedRows = (await db.prepare(
            "SELECT id FROM expenses WHERE user_id = ? AND COALESCE(name_locked, 0) = 1"
          ).bind(uidOf(db)).all()).results;
          for (const r of nameLockedRows) {
            if (!byRow.has(r.id)) byRow.set(r.id, {});
          }
          for (const [id, latest] of byRow) {
            const row = await fetchRowById(db, "expenses", id);
            if (!row) continue;
            const fields = Object.keys(latest)
              .filter((f) => expenseFieldEq(f, row[f], latest[f]));
            if (row.name_locked) fields.push("name");
            if (!fields.length) continue;
            const locked = withLockedFields(row, fields);
            if (locked !== row.locked_fields) {
              await db.prepare(
                "UPDATE expenses SET locked_fields = ? WHERE user_id = ? AND id = ?"
              ).bind(locked, uidOf(db), id).run();
            }
          }
          await db.prepare(
            "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'field_locks_backfilled', '1')"
          ).bind(uidOf(db)).run();
        }
      } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
  });
}

// 진단 요약 문자열 (원문·값·이름 없음). 성공·실패 기록이 같은 형식을 쓴다.
const photoDiagSummary = (diag) => diag
  ? ` · 모드 ${diag.mode}${diag.uncertain ? ` · 불확실 ${diag.uncertain}` : ""}` +
    ` · 날짜 ${diag.dates} · 라벨 ${diag.labels} · 음수 ${diag.neg_amounts} · 양수 ${diag.pos_amounts}` +
    ` · 패턴 ${diag.pattern}` + (diag.segs ? ` · 구간 ${diag.segs}` : "")
  : "";
const tossPointZeroSummary = (tp) =>
  `혜택 반영 0건 · 제외 ${tp.skipped}건 ` +
  `(귀속불가 ${tp.skipped_reasons.unattributable} · 포인트결제 ${tp.skipped_reasons.point_payment} · ` +
  `금액없음 ${tp.skipped_reasons.no_amount} · 가맹점없음 ${tp.skipped_reasons.no_merchant} · 날짜없음 ${tp.skipped_reasons.no_date}) ` +
  `제목 ${tp.diag?.titles ?? "?"} · 금액토큰 ${tp.diag?.amounts ?? "?"} · 맨숫자 ${tp.diag?.bare_numbers ?? "?"} · 패턴 ${tp.diag?.pattern || ""}`;

// 사진 OCR 지출 일괄 기록. 중복 규칙 (사용자 지시 2026-12-21):
// 날짜/가격이 같으면 같은 건으로 친다 (이름은 비교하지 않음).
// - 일시까지 있는 건(신한·KB): 같은 분+금액 기존 행, 또는 시간 없이(00:00)
//   기록된 같은 날+금액 행(토스 사진분)과 매칭한다. 후자는 실제 시간으로 승격한다.
// - 날짜만 있는 건(토스): 같은 날+금액 기존 행과 매칭한다.
// - 같은 날짜·금액이 여러 건이면 이름이 맞는 기존 행을 먼저 매칭하고,
//   남은 사진 항목은 남은 기존 행과 등록순↔등장 순서로 1:1 매칭해
//   이름 교체하며, 그래도 남으면 새 행으로 기록한다. 이름이 맞는 행이
//   있는데 다른 항목이 먼저 차지해 신규 기록이 막히는 경우를 없앤다.
// - 이름 교체: 사진 속 이름으로 바꾸되, 페이 이름 같은 일반명으로 구체적인
//   가맹점명을 덮지 않는다 (KB 행의 상대 이름이 페이명인 경우 등).
// 이름·시간 교체 시 출처·혜택·유형 등 다른 필드는 유지하고 변경 기록에 남긴다.
// - 수동 수정으로 잠긴 이름(name_locked)은 사진 이름으로 교체하지 않는다.
// - 승인 문자 절단 이름(최대 6글자)은 사진 전체 이름과 앞 6글자가 맞으면
//   같은 건으로 본다. 수동 수정된 행은 수정 전 이름(별칭)의 앞 6글자와
//   사진 이름 앞 6글자가 맞을 때 같은 건으로 본다. 잠기지 않은 절단
//   이름은 사진 전체 이름으로 교체하고, 전체 이름이 절단 이름으로
//   되돌아가는 교체는 하지 않는다.
// 깨진 이름 판정: 퍼센트·@·한자·기호 덩어리가 섞인 OCR 이름은
// 기존의 멀쩡한 이름을 덮지 않는다.
const isBrokenExpenseName = (name) => {
  const n = String(name || "").trim();
  return !n || /%|@|[\u3400-\u9fff]/.test(n) ||
    /(?:^|\s)[^\p{L}\p{N}\s]{2,}(?:\s|$)/u.test(n) ||
    !/[가-힣A-Za-z]/.test(n);
};
const GENERIC_EXPENSE_NAMES = /^(송금|토스페이|카카오페이|네이버페이|페이코|페이스페이|비바리퍼블리카|신한카드|삼성카드|현대카드|롯데카드|우리카드|하나카드|국민카드|농협카드)$/;
async function handlePhotoExpenses(db, items, format, skipped = 0, diag = null) {
  await ensureVersionColumns(db);
  let created = 0, duplicate = 0, renamed = 0;
  // 매칭은 배치 전체를 보고 먼저 배정한다 (순차 처리하면 이름이 맞는
  // 기존 행을 앞 항목이 차지해 뒤 항목의 신규 기록이 막힐 수 있음).
  const coreName = (s) => String(s || "").split(/[|ㅣ]/)[0].trim();
  const timeOk = (item, r) => item.dateOnly
    || r.paid_at.slice(0, 16) === item.paid_at.slice(0, 16)
    || r.paid_at.slice(11, 16) === "00:00"
    || r.paid_at.slice(0, 10) !== item.paid_at.slice(0, 10)
    || Number(r.amount) !== Number(item.amount)
    || isFieldLocked(r, "paid_at");
  // 배치 전체 날짜 범위를 1회 쿼리로 선조회해 N+1 제거
  let minDay = null, maxDay = null;
  for (const item of items) {
    const d = item.paid_at.slice(0, 10);
    if (!minDay || d < minDay) minDay = d;
    if (!maxDay || d > maxDay) maxDay = d;
  }
  const windowRows = minDay ? (await db.prepare(
    `SELECT * FROM expenses WHERE user_id = ?
       AND paid_at >= ? AND paid_at < ? ORDER BY id`
  ).bind(uidOf(db), addDaysIsoStr(minDay, -7), addDaysIsoStr(maxDay, 8)).all()).results : [];
  const candidates = [];
  for (const item of items) {
    // 금액/결제일시를 수동 수정한 행은 날짜+금액이 어긋나도 이름이 맞으면
    // 같은 건으로 본다 (새 행 중복 생성 방지, 잠긴 필드는 아래서 안 건드림).
    const itemDay = item.paid_at.slice(0, 10);
    const winStart = addDaysIsoStr(itemDay, -7);
    const winEnd = addDaysIsoStr(itemDay, 8);
    candidates.push(windowRows.filter((r) => {
      const rp = r.paid_at || "";
      if (rp < winStart || rp >= winEnd) return false;
      const sameDate = rp.slice(0, 10) === itemDay;
      const sameAmount = Number(r.amount) === Number(item.amount);
      if (!sameDate && !sameAmount) return false;
      if (sameDate && sameAmount) return true;
      const nameOk = expenseRowNameMatches6(r, item.name);
      return nameOk && ((sameDate && isFieldLocked(r, "amount")) ||
        (sameAmount && isFieldLocked(r, "paid_at")) ||
        (isFieldLocked(r, "amount") && isFieldLocked(r, "paid_at")));
    }));
  }
  const consumed = new Set();
  const matches = new Array(items.length).fill(null);
  // 1차: 이름이 맞는 기존 행 먼저 (같은 분 > 00:00 행 > 그 외 순).
  // 이름 일치는 현재 이름·별칭의 앞 6글자까지 본다 (승인 문자 절단 이름).
  // 정확히 같은 이름이 있으면 그 행을 절단 이름 행보다 먼저 쓴다.
  items.forEach((item, i) => {
    const named = candidates[i].filter((r) => !consumed.has(r.id) && timeOk(item, r)
      && expenseRowNameMatches6(r, item.name));
    const exact = named.filter((r) => coreName(r.name) === coreName(item.name));
    const rows = exact.length ? exact : named;
    const match = rows.find((r) => !item.dateOnly
        && r.paid_at.slice(0, 16) === item.paid_at.slice(0, 16))
      || rows.find((r) => r.paid_at.slice(11, 16) === "00:00")
      || rows[0] || null;
    if (match) { matches[i] = match; consumed.add(match.id); }
  });
  // 2차: 남은 항목은 남은 기존 행과 순서대로 매칭 (이름 교체), 없으면 신규
  items.forEach((item, i) => {
    if (matches[i]) return;
    const rows = candidates[i].filter((r) => !consumed.has(r.id));
    let match = null;
    if (!item.dateOnly) {
      match = rows.find((r) => r.paid_at.slice(0, 16) === item.paid_at.slice(0, 16))
        || rows.find((r) => r.paid_at.slice(11, 16) === "00:00")
        || rows.find((r) => r.paid_at.slice(0, 10) !== item.paid_at.slice(0, 10)
            || Number(r.amount) !== Number(item.amount)
            || (isFieldLocked(r, "paid_at") && expenseRowNameMatches6(r, item.name)))
        || null;
    } else {
      match = rows[0] || null;
    }
    if (match) { matches[i] = match; consumed.add(match.id); }
  });
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const match = matches[idx];
    if (match) {
      consumed.add(match.id);
      duplicate++;
      const sets = [], binds = [], vals = {};
      const genericNew = GENERIC_EXPENSE_NAMES.test(item.name.trim());
      const genericOld = GENERIC_EXPENSE_NAMES.test((match.name || "").trim());
      const brokenNew = isBrokenExpenseName(item.name);
      const brokenOld = isBrokenExpenseName(match.name);
      // 앞 6글자가 같은데 사진 이름이 더 짧으면 절단 이름으로 되돌리지 않는다.
      const truncatedNew = expenseNamesMatch6(match.name, item.name) &&
        [...expenseNameKey(match.name)].length > [...expenseNameKey(item.name)].length;
      if (!isFieldLocked(match, "name") && match.name !== item.name && !(genericNew && !genericOld) &&
          !(brokenNew && !brokenOld) && !truncatedNew) {
        sets.push("name = ?"); binds.push(item.name); vals.name = item.name; renamed++;
      }
      if (!item.dateOnly && !isFieldLocked(match, "paid_at") &&
          match.paid_at.slice(11, 16) === "00:00") {
        sets.push("paid_at = ?"); binds.push(item.paid_at); vals.paid_at = item.paid_at;
      }
      // 토스 상세 내역의 결제방법·캐시백은 그 건의 확정값이다. 종류는
      // 잠기지 않았으면 맞추고, 캐시백은 적립 칸에 한 번만 반영한다
      // (재전송해도 더하지 않고, 기존 적립이 더 크면 내리지 않는다).
      if (item.methodAuthoritative && !isFieldLocked(match, "method") &&
          match.method !== item.method) {
        sets.push("method = ?"); binds.push(item.method); vals.method = item.method;
      }
      // 토스 송금 상세의 카테고리는 그 건의 확정 유형이다. 잠기지 않았으면 맞춘다.
      if (item.categoryAuthoritative && !isFieldLocked(match, "category") &&
          match.category !== item.category) {
        sets.push("category = ?"); binds.push(item.category); vals.category = item.category;
      }
      if (Number(item.prime) > 0 && !isFieldLocked(match, "prime") &&
          Number(item.prime) > Number(match.prime || 0)) {
        sets.push("prime = ?"); binds.push(Number(item.prime));
        vals.prime = Number(item.prime);
      }
      if (sets.length) {
        // 단축어 수정도 version을 올려 옛 화면 저장이 충돌로 걸리게 한다.
        sets.push("version = version + 1", "updated_at = datetime('now')");
        const after = { ...match, ...vals, version: (match.version ?? 1) + 1 };
        await atomicWrite(db, [{
          sql: `UPDATE expenses SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`,
          binds: [...binds, uidOf(db), match.id],
        }], [rowChangeDesc("단축어", "expenses", match, after, null, true)]);
      }
      continue;
    }
    const row = { id: null, user_id: uidOf(db), name: item.name, paid_at: item.paid_at,
      amount: item.amount, actual: item.taxi ? 0 : item.amount,
      card_discount: 0, prime: Number(item.prime) || 0,
      category: item.category, method: item.method,
      io: "지출", month: item.paid_at.slice(0, 7), notion_url: null,
      source: "사진입력", name_locked: 0, name_aliases: null, locked_fields: null,
      version: 1 };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
        category, method, io, month, notion_url, source)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, '지출', ?, NULL, '사진입력')`,
      binds: [uidOf(db), item.name, item.paid_at, item.amount,
        item.taxi ? 0 : item.amount, Number(item.prime) || 0,
        item.category, item.method, item.paid_at.slice(0, 7)],
    }], [rowChangeDesc("단축어", "expenses", null, row, null, false, true)]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    consumed.add(rowId); // 같은 배치의 다음 동일 건이 방금 만든 행과 매칭되지 않게
    created++;
  }
  await touchShortcutToken(db);
  await recordHistory(db, {
    actor: "단축어", entity: "shortcut-expense", entityId: null,
    menu: "지출", title: "단축어 사진 지출 기록", action: "생성",
    summary: `사진 지출 기록 ${created}건 · 중복 ${duplicate}건 (이름 교체 ${renamed}건 · 제외 ${skipped}건)` +
      photoDiagSummary(diag),
    before: null, after: null,
  }).catch(() => {});
  return json({ ok: true, format: format || null, parsed: items.length, created, duplicate, renamed, skipped, diag });
}

// 단축어 본문은 JSON { "text": "..." } 한 가지 형식만 받는다.
async function parseShortcutText(request) {
  const raw = await readTextLimited(request, 256 * 1024).catch((e) => {
    if (e instanceof HttpError) throw e;
    return "";
  });
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      typeof parsed.text !== "string") return null;
  return parsed.text;
}

async function handleShortcutExpense(request, env, db) {
  const auth = await verifyShortcutToken(request, db);
  if (auth.denied) return auth.denied;
  db = withUserDb(db, auth.userId);
  await ensureExpenseSource(db);

  const text = await parseShortcutText(request);
  if (text === null) {
    return json({ error: '본문은 JSON { "text": "..." } 형식이어야 합니다.' }, 422);
  }
  let item = null;
  // 토스 포인트 내역 폼이면 지출 기록이 아니라 프라임 적립 반영으로 보낸다.
  const tossPoint = parseTossPointOcr(text.slice(0, 20000));
  if (tossPoint.isForm) {
    await ensureBenefitLedger(db);
    if (!tossPoint.items.length) {
      await recordHistory(db, {
        actor: "단축어", entity: "shortcut-benefit", entityId: null,
        menu: "지출", title: "단축어 혜택 반영", action: "수정",
        summary: tossPointZeroSummary(tossPoint),
        before: null, after: null,
      }).catch(() => {});
    }
    await touchShortcutToken(db);
    const result = await applyBenefitItems(db, tossPoint.items);
    return json({ ok: true, format: "toss-point", parsed: tossPoint.items.length,
      ...result, skipped: result.skipped + tossPoint.skipped,
      skipped_reasons: tossPoint.skipped_reasons, diag: tossPoint.diag });
  }
  // 사진 OCR(카드이용내역/토스 내역 화면)이면 건별로 나눠 기록한다.
  const photo = parsePhotoExpenseOcr(text.slice(0, 20000));
  if (photo.items.length) {
    return handlePhotoExpenses(db, photo.items, photo.format, photo.skipped || 0, photo.diag || null);
  }
  if (photo.format) {
    // 사진 화면으로 인식됐지만 한 건도 못 나눈 경우: 문자 파서로 떨어져
    // 전체가 한 행으로 합쳐지는 사고를 막고 진단 정보를 돌려준다.
    // 안전 모드로 전부 제외된 경우도 토큰 패턴을 변경 기록에 남긴다.
    if (photo.diag) {
      await recordHistory(db, {
        actor: "단축어", entity: "shortcut-expense", entityId: null,
        menu: "지출", title: "단축어 사진 지출 기록", action: "생성",
        summary: `사진 지출 기록 0건 · 제외 ${photo.skipped || 0}건` +
          photoDiagSummary(photo.diag),
        before: null, after: null,
      }).catch(() => {});
    }
    return json({ ok: false, format: photo.format, parsed: 0, created: 0,
      duplicate: 0, renamed: 0, skipped: photo.skipped || 0, diag: photo.diag || null,
      error: "사진에서 지출 건을 나누지 못했습니다." }, 422);
  }
  const r = parseExpenseSms(text.slice(0, 2000));
  if (r.skip) return json({ ok: true, skipped: r.skip });
  if (r.fail) return json({ error: `문자 파싱 실패: ${r.fail}` }, 422);
  item = r.item;

  // 중복 방지: 같은 금액 + 분 단위 일시 + 이름 일치. 문자 이름은 최대
  // 6글자 절단본이라 기존 전체 이름·수동 수정 전 별칭과 앞 6글자가
  // 맞으면 같은 건으로 본다 (전방 일치도 그대로 인정).
  const paidMin = item.paid_at.slice(0, 16);
  const dupRows = (await db.prepare(
    "SELECT * FROM expenses WHERE user_id = ? AND paid_at >= ? AND paid_at < ?"
  ).bind(uidOf(db), paidMin, nextMinuteIso(paidMin)).all()).results;
  const isDup = dupRows.some((r) => {
    const rn = r.name || "";
    return (expenseRowNameMatches6(r, item.name) ||
      item.name.startsWith(rn) || rn.startsWith(item.name)) &&
      (Number(r.amount) === Number(item.amount) || isFieldLocked(r, "amount"));
  });
  if (isDup) return json({ ok: true, duplicate: true });

  await ensureVersionColumns(db);
  const created = { id: null, user_id: uidOf(db), name: item.name, paid_at: item.paid_at,
    amount: item.amount, actual: item.taxi ? 0 : item.amount,
    card_discount: 0, prime: 0, category: item.category, method: item.method,
    io: "지출", month: item.paid_at.slice(0, 7), notion_url: null,
    source: "자동입력", name_locked: 0, name_aliases: null, locked_fields: null,
    version: 1 };
  const results = await atomicWrite(db, [{
    sql: `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
      category, method, io, month, notion_url, source)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, '지출', ?, NULL, '자동입력')`,
    binds: [uidOf(db), item.name, item.paid_at, item.amount,
      item.taxi ? 0 : item.amount, item.category, item.method,
      item.paid_at.slice(0, 7)],
  }], [rowChangeDesc("단축어", "expenses", null, created, null, false, true)]);
  const rowId = Number(results[0]?.meta?.last_row_id);
  await touchShortcutToken(db);
  return json({
    ok: true, id: rowId,
    name: item.name, amount: item.amount, paid_at: item.paid_at,
  });
}

// ---- 혜택 화면 OCR 텍스트 반영 ----
// 단축어가 혜택 화면 스크린샷을 OCR 텍스트로 바꿔 POST하면 항목을 파싱해
// 기존 지출 행의 card_discount(할인)/prime(캐시백·적립)에 반영한다.
// 같은 라인 재전송은 원장(shortcut_benefit_lines)으로 멱등 처리하고,
// 필드 값은 원장 합계와 기존 값 중 큰 쪽으로만 움직인다 (작아지는 덮어쓰기 금지).
const BENEFIT_LEDGER_DDL = `CREATE TABLE IF NOT EXISTS shortcut_benefit_lines (
  user_id INTEGER NOT NULL,
  line_hash TEXT NOT NULL,
  expense_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  component TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, line_hash)
)`;
const benefitLedgerReadyByDb = new WeakSet();
function ensureBenefitLedger(db) {
  return ensureOnce(benefitLedgerReadyByDb, db, async () => {
    await db.prepare(BENEFIT_LEDGER_DDL).run();
    // 기존 운영 테이블에는 component 열이 없을 수 있다 (이미 있으면 무시).
    await db.prepare(
      "ALTER TABLE shortcut_benefit_lines ADD COLUMN component TEXT"
    ).run().catch(() => {});
    await db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_benefit_lines_user_exp_kind
       ON shortcut_benefit_lines(user_id, expense_id, kind, created_at, line_hash, amount, component)`
    ).run();
  });
}

// 가맹점 비교용 정규화: 공백·구두점·법인 표기 제거, 괄호 안 병기 제거,
// 한글 음차 ↔ 영문 브랜드 표기 통일 (지에스(GS)25 ↔ GS25 같은 변형 흡수)
const MERCHANT_ALIASES = [
  [/지에스/g, "gs"], [/씨유/g, "cu"], [/세븐일레븐/g, "7eleven"],
  [/이마트/g, "emart"], [/스타벅스/g, "starbucks"], [/맥도날드/g, "mcdonalds"],
  [/버거킹/g, "burgerking"], [/올리브영/g, "oliveyoung"], [/다이소/g, "daiso"],
];
function normalizeMerchant(s) {
  let t = String(s || "").toLowerCase()
    .replace(/\([^)]*\)/g, "")           // (GS) 같은 병기 괄호 제거
    .replace(/주식회사|㈜/g, "");
  for (const [re, rep] of MERCHANT_ALIASES) t = t.replace(re, rep);
  return t.replace(/[\s·•・.,()[\]{}'"“”‘’\-_/\\|&+*<>]/g, "");
}

// 토스 포인트 내역 폼: 날짜(M월 D일) 구분, 항목명(토스프라임 캐시백/
// 페이스페이 적립/결제/쓸 때마다 돌려받기), 아래 가맹점명, 금액.
// 가맹점 있는 캐시백/적립만 prime 구성요소로 반환하고, 결제(포인트 사용)와
// 쓸 때마다 돌려받기(가맹점 귀속 불가)는 skipped로 센다.
function parseTossPointOcr(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  const items = [];
  let skipped = 0;
  const skippedReasons = { unattributable: 0, point_payment: 0, no_amount: 0, no_merchant: 0, no_date: 0 };
  const skip = (reason) => { skipped++; skippedReasons[reason]++; };
  // 날짜가 "12월 / 항목 / 금액 / 19일 / 가맹점"처럼 끼어 읽히는 OCR 순서가
  // 있어 날짜 연속 표기를 요구하지 않는다. 제목 키워드 자체가 이 폼의 표식.
  const isForm = /토스프라임\s*캐시백|페이스페이\s*적립|쓸\s*때마다\s*돌려받기/.test(flat) &&
    !/\d{4}\s*[.\-/]\s*\d{1,2}\s*[.\-/]\s*\d{1,2}\s*거래/.test(flat);
  if (!isForm) return { isForm: false, items, skipped, skipped_reasons: skippedReasons };
  const now = kstNow();
  const pad = (n) => String(n).padStart(2, "0");
  const titleRe = /(토스프라임\s*캐시백|페이스페이\s*적립|카드\s*캐시백|쓸\s*때마다\s*돌려받기|캐시백|적립|결제)/g;
  const titles = [...flat.matchAll(titleRe)];
  // 날짜 마커: 결합(12월 19일)·월만·일만. 제목 앞 마커는 그 항목 날짜,
  // 구간 안 일 마커 뒤에 가맹점이 이어지면 끼어 읽힌 그 항목의 날짜다.
  const markerRe = /(\d{1,2})\s*월\s*(\d{1,2})\s*일|(\d{1,2})\s*월|(\d{1,2})\s*일/g;
  const markers = [...flat.matchAll(markerRe)].map((m) => ({
    index: m.index, end: m.index + m[0].length,
    mo: m[1] ? Number(m[1]) : m[3] ? Number(m[3]) : null,
    d: m[2] ? Number(m[2]) : m[4] ? Number(m[4]) : null,
  })).filter((m) => (m.mo == null || (m.mo >= 1 && m.mo <= 12)) &&
    (m.d == null || (m.d >= 1 && m.d <= 31)));
  const cleanMerchant = (seg) => seg
    .replace(/[-+−–—]?\s*\d[\d,]*\s*원/g, " ")
    .replace(/(?<![\d,:])\d{1,6}(?![\d,:])/g, " ")
    .replace(/\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}\s*월|\d{1,2}\s*일/g, " ")
    .replace(/\d{1,2}:\d{2}/g, " ")
    .replace(/포인트\s*잔액|잔액|포인트\s*내역|내역|전체/g, " ")
    .replace(/[·•|]/g, " ").replace(/\s+/g, " ").trim();
  const state = { mo: null, d: null };
  const consumed = new Set();
  const applyMarker = (m) => {
    if (m.mo != null && m.d != null) { state.mo = m.mo; state.d = m.d; }
    else if (m.mo != null) { state.mo = m.mo; state.d = null; } // 월만 다시 나오면 새 날짜 그룹
    else if (m.d != null) { state.d = m.d; }
  };
  // 1차: 제목별 구간·날짜·가맹점·구간 내 금액 수집.
  // 금액 열이 한꺼번에 뒤에 몰려 읽히는 OCR 순서에서는 구간 내 금액이
  // 비므로, 금액 배정은 2차에서 전역 순서로 보정한다.
  // 금액: 원 붙은 금액 + 원이 OCR에서 빠진 천단위 콤마 금액.
  // 숫자 사이 공백(1, 097원)도 흡수한다.
  const amountRe = /([-+−–—])?\s*(\d{1,3}(?:,\s?\d{3})+|\d[\d,]*)\s*원|([-+−–—])?\s*(\d{1,3}(?:,\s?\d{3})+)(?!\s*일)/g;
  const allAmounts = [...flat.matchAll(amountRe)].map((m) => ({
    index: m.index,
    end: m.index + m[0].length,
    negative: !!((m[1] || m[3])) && (m[1] || m[3]) !== "+",
    value: Number((m[2] || m[4]).replace(/[,\s]/g, "")),
  }));
  // 원 없이 숫자만 읽힌 금액 후보 (날짜·시간·금액 토큰과 겹치지 않는 것)
  const bareNumbers = [...flat.matchAll(/(?<![\d,:])(\d{1,6})(?![\d,:])/g)]
    .map((m) => ({ index: m.index, end: m.index + m[0].length, value: Number(m[1]) }))
    .filter((n) => n.value > 0 &&
      !allAmounts.some((a) => n.index >= a.index && n.index < a.end) &&
      !markers.some((mk) => n.index >= mk.index && n.index < mk.end));
  const entries = titles.map((tm, ti) => {
    const title = tm[1].replace(/\s+/g, " ");
    const segStart = tm.index + tm[0].length;
    const segEnd = ti + 1 < titles.length ? titles[ti + 1].index : flat.length;
    const seg = flat.slice(segStart, segEnd);
    // 제목 앞 날짜 마커 적용 (이전 구간 꼬리의 다음 날짜 마커 포함)
    for (const m of markers) {
      if (m.index < tm.index && !consumed.has(m)) { applyMarker(m); consumed.add(m); }
    }
    // 구간 안 마커: 뒤에 가맹점 텍스트가 이어지고 날짜가 미완성이면 이 항목 것,
    // 구간 꼬리에 있으면 다음 항목 날짜라 소비하지 않는다.
    for (const m of markers) {
      if (m.index < segStart || m.index >= segEnd || consumed.has(m)) continue;
      const after = cleanMerchant(flat.slice(m.end, segEnd));
      if (after && (state.d == null || state.mo == null)) {
        applyMarker(m); consumed.add(m);
      }
    }
    let merchant = cleanMerchant(seg);
    if (!merchant) {
      // 가맹점이 제목보다 먼저 읽힌 순서: 직전 제목 구간 꼬리의 마지막
      // 텍스트 조각을 가맹점 후보로 본다 (금액·날짜 제거 후).
      const prevEnd = ti > 0 ? titles[ti - 1].index + titles[ti - 1][0].length : 0;
      const before = cleanMerchant(flat.slice(prevEnd, tm.index));
      const parts = before.split(" ").filter(Boolean);
      merchant = parts.length ? parts[parts.length - 1] : "";
    }
    return {
      title, merchant, mo: state.mo, d: state.d, segStart, segEnd,
      segAmounts: allAmounts.filter((a) => a.index >= segStart && a.index < segEnd),
      amount: null,
    };
  });
  // 2차: 금액 배정. 제목 수와 금액 수가 같고 구간 배정이 어긋나 있으면
  // (금액 열 몰림) 등장 순서대로 1:1 배정하고, 아니면 구간 첫 금액을 쓴다.
  const segAssigned = entries.filter((e) => e.segAmounts.length === 1).length;
  if (allAmounts.length === entries.length && segAssigned < entries.length) {
    entries.forEach((e, i) => { e.amount = allAmounts[i]; });
  } else {
    const orphans = allAmounts.filter((a) =>
      !entries.some((e) => e.segAmounts[0] === a));
    for (const e of entries) {
      e.amount = e.segAmounts[0] || orphans.shift() || null;
      if (!e.amount) {
        // 구간 안에 원 없는 숫자만 있으면 그 숫자를 금액으로 본다
        // (상태바 시간·배터리 등 구간 밖 숫자는 쓰지 않는다).
        const segStart = e.segStart, segEnd = e.segEnd;
        const bare = bareNumbers.find((n) => n.index >= segStart && n.index < segEnd);
        if (bare) e.amount = { ...bare, negative: false };
      }
    }
  }
  for (const e of entries) {
    if (/쓸\s*때마다/.test(e.title)) { skip("unattributable"); continue; }
    if (e.title === "결제") { skip("point_payment"); continue; }
    if (!e.amount || e.amount.negative || e.amount.value <= 0) {
      skip("no_amount"); continue;
    }
    const merchant = e.merchant;
    if (!merchant || merchant.length > 40 || !/[가-힣A-Za-z]/.test(merchant)) {
      skip("no_merchant"); continue;
    }
    if (e.mo == null || e.d == null) { skip("no_date"); continue; }
    let y = now.getUTCFullYear();
    if (e.mo === 12 && now.getUTCMonth() === 0) y -= 1;
    if (e.mo === 1 && now.getUTCMonth() === 11) y += 1;
    const date = `${y}-${pad(e.mo)}-${pad(e.d)}`;
    items.push({ date, merchant, amount: e.amount.value, kind: "prime", component: e.title });
  }
  // 진단: 원문·값 없이 토큰 유형 순서만 남긴다.
  // P=프라임캐시백 F=페이스페이적립 U=쓸때마다 X=결제 C=캐시백 E=적립
  // M=월 D=일 A=금액+ a=금액- N=원없는숫자 t=텍스트
  const diagTokens = [];
  const scanRe = /(토스프라임\s*캐시백|페이스페이\s*적립|쓸\s*때마다\s*돌려받기|카드\s*캐시백|캐시백|적립|결제)|(\d{1,2})\s*월|(\d{1,2})\s*일|([-+−–—])?\s*(?:\d{1,3}(?:,\s?\d{3})+|\d[\d,]*)\s*원|([-+−–—])?\s*\d{1,3}(?:,\s?\d{3})+|(?<![\d,:])\d{1,6}(?![\d,:])|([가-힣A-Za-z][가-힣A-Za-z ]*)/g;
  for (const m of flat.matchAll(scanRe)) {
    if (m[1]) diagTokens.push(/토스프라임/.test(m[1]) ? "P" : /페이스페이/.test(m[1]) ? "F"
      : /쓸/.test(m[1]) ? "U" : m[1] === "결제" ? "X" : /캐시백/.test(m[1]) ? "C" : "E");
    else if (m[2]) diagTokens.push("M");
    else if (m[3]) diagTokens.push("D");
    else if (m[6]) diagTokens.push("t");
    else if (/원/.test(m[0]) || m[0].includes(",")) diagTokens.push((m[4] || m[5]) && (m[4] || m[5]) !== "+" ? "a" : "A");
    else diagTokens.push("N");
  }
  const diag = {
    titles: titles.length, amounts: allAmounts.length,
    bare_numbers: bareNumbers.length,
    pattern: diagTokens.join("").slice(0, 300),
  };
  return { isForm: true, items, skipped, skipped_reasons: skippedReasons, diag };
}

// OCR 텍스트 → [{ date, merchant, amount, kind: "discount"|"prime" }]
// 신한솔페이 '이번달 받은 혜택' 구조 기준, 토스 포인트 내역 같은
// (가맹점/날짜 → 금액+라벨) 순서도 받는다. 총합계 줄은 항목으로 세지 않는다.
function parseBenefitOcr(text) {
  // 혜택 종류는 세 가지다: 캐시백·적립 → prime(적립 란), 할인 →
  // card_discount(할인 란). 제목(혜택 설명)·금액·날짜+가맹점이 각각
  // 항목 순서대로 읽히므로, 세 흐름을 따로 모아 같은 순번끼리 짝짓는다.
  // 행 단위 OCR이든 열 단위(제목 몰림→금액 몰림→날짜 몰림)든,
  // 금액이 제목보다 먼저/나중에 읽히든 같은 규칙으로 맞는다.
  // OCR이 줄바꿈 없이 한 줄로 오면 날짜·합계 경계에서 줄을 나눠 준다.
  const normalized = String(text || "")
    .replace(/(\d{4}\s*[.\-/]\s*\d{1,2}\s*[.\-/]\s*\d{1,2}\s*거래)/g, "\n$1")
    .replace(/(총\s*받은\s*(?:할인|캐시백|적립|혜택))/g, "\n$1");
  const lines = normalized.split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const amounts = [];   // 항목 금액 (등장 순서)
  const kindWords = []; // 항목 제목의 종류 단어: 할인|캐시백|적립 (등장 순서)
  const dates = [];     // { date, merchant } (등장 순서)
  let lastTextLine = "";      // 가맹점 후보 (날짜 줄에 가맹점이 없을 때)
  let skipNextAmount = false; // '총 받은 …' 다음 금액은 합계
  // 한 줄에 종류 단어가 여럿이면 마지막 것이 실제 혜택 종류다.
  // (예: "할인 결제 시 캐시백"은 캐시백, "캐시백 결제 시 할인"은 할인)
  const kindWordOf = (l) => {
    const ms = [...l.matchAll(/할인|캐시백|적립/g)];
    return ms.length ? ms[ms.length - 1][0] : null;
  };
  const dateRe = /^(?:(\d{4})\s*[.\-/]\s*)?(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*(?:거래)?\s*(?:[·•・|\-]\s*)?(.*)$/;
  for (const line of lines) {
    const dm = line.match(dateRe);
    const isDateLine = dm && (line.includes("거래") || /[·•・|]/.test(line) ||
      /^\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}$/.test(line));
    if (isDateLine) {
      let [, y, mo, d, merchant] = dm;
      mo = Number(mo); d = Number(d);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      if (!y) {
        const now = kstNow();
        y = now.getUTCFullYear();
        // 연초에 작년 12월 화면을 보내면 작년으로 본다
        if (mo === 12 && now.getUTCMonth() === 0) y -= 1;
      }
      const pad = (n) => String(n).padStart(2, "0");
      const date = `${y}-${pad(mo)}-${pad(d)}`;
      merchant = (merchant || "").replace(/[>›»]+$/g, "").trim();
      // 날짜 줄 뒤가 혜택 라벨이면 앞 줄이 가맹점이다. 가맹점명에
      // 할인·적립 같은 단어가 들어간 경우까지 라벨로 보지 않는다.
      if (!merchant || /^(토스프라임|프라임|포인트|혜택|프로모션|캐시백|적립|할인)$/.test(merchant) ||
          /^(토스프라임|페이스페이).*(캐시백|적립|할인)$/.test(merchant)) {
        merchant = lastTextLine;
      }
      if (merchant) {
        dates.push({ date, merchant });
        lastTextLine = "";
      }
      continue;
    }
    const am = line.match(/([+\-−–—])?\s*(\d[\d,]*)\s*원/);
    const isNegAmount = Boolean(am && /[\-−–—]/.test(am[1] || ""));
    if (/총\s*받은|합계|총액/.test(line)) {
      // 합계 금액이 같은 줄에 있으면 그 금액만 버리고, 다음 줄에
      // 있으면 다음 금액 하나만 버린다 (첫 항목 금액을 버리지 않게).
      if (!am) skipNextAmount = true;
      continue;
    }
    // 탭 이름 줄(즉시 할인/결제일 할인/카드 캐시백/이벤트 캐시백)은
    // 항목 제목이 아니므로 종류로 세지 않는다.
    const isTabLine = !am && !line.includes("%") &&
      (/^(즉시|결제일)\s*할인$/.test(line) || /^(카드|이벤트)\s*캐시백$/.test(line) ||
       ((line.match(/할인/g) || []).length >= 2 && /즉시|결제일/.test(line)) ||
       ((line.match(/캐시백/g) || []).length >= 2 && /카드|이벤트/.test(line)));
    const kw = isTabLine ? null : kindWordOf(line);
    if (kw) kindWords.push(kw);
    if (am) {
      const amount = Number(am[2].replace(/,/g, ""));
      if (skipNextAmount) {
        skipNextAmount = false;
        const looksLikeItem = dates.length > 0 || /%|할인|적립|캐시백/.test(line);
        if (!looksLikeItem) continue;
      }
      if (!isNegAmount && amount > 0) amounts.push(amount);
      continue;
    }
    // 제목 첫 줄(종류 단어 없이 %·카드·페이 표기만 있는 줄)은 가맹점이
    // 아니므로 가맹점 후보로 쓰지 않는다.
    if (!kw && !/^\d{4}[.\-/]/.test(line) &&
        !/%|카드|페이스페이|토스페이|프로모션|혜택|이번달/.test(line)) {
      lastTextLine = line.replace(/[>›»]+$/g, "").trim();
    }
  }
  if (!amounts.length || !dates.length || !kindWords.length) return [];
  // 제목이 두 줄로 접혀 종류 단어가 두 번 읽히면 종류 수가 금액보다
  // 많아진다. 연속 중복부터 접고, 그래도 많으면 뒤쪽(제목 끝 단어)을 쓴다.
  let kinds = kindWords;
  while (kinds.length > amounts.length) {
    const dupAt = kinds.findIndex((k, i) => i > 0 && k === kinds[i - 1]);
    if (dupAt < 0) break;
    kinds = kinds.filter((_, i) => i !== dupAt);
  }
  if (kinds.length > amounts.length) kinds = kinds.slice(kinds.length - amounts.length);
  // 종류 줄이 OCR에서 빠진 항목은 마지막 종류로 본다 (탭 단위 화면은
  // 한 화면이 한 종류라 이 보정이 맞다).
  while (kinds.length < amounts.length) kinds.push(kinds[kinds.length - 1]);
  const items = [];
  const n = Math.min(amounts.length, dates.length);
  for (let i = 0; i < n; i++) {
    const word = kinds[i];
    items.push({
      ...dates[i], amount: amounts[i],
      kind: word === "할인" ? "discount" : "prime",
      component: word,
    });
  }
  return items;
}

async function handleShortcutBenefit(request, env, db) {
  const auth = await verifyShortcutToken(request, db);
  if (auth.denied) return auth.denied;
  db = withUserDb(db, auth.userId);
  await touchShortcutToken(db);
  await ensureExpenseSource(db); // 이름 별칭 컬럼·소급 보장 후 매칭
  await ensureBenefitLedger(db);
  const text = await parseShortcutText(request);
  if (text === null) {
    return json({ error: '본문은 JSON { "text": "..." } 형식이어야 합니다.' }, 422);
  }
  const tossPoint = parseTossPointOcr(text.slice(0, 20000));
  const items = tossPoint.isForm ? tossPoint.items : parseBenefitOcr(text.slice(0, 20000));
  if (tossPoint.isForm && !items.length) {
    // 반영 0건이어도 개수 진단을 기록해 다음 실패 지점을 구분할 수 있게 한다.
    await recordHistory(db, {
      actor: "단축어", entity: "shortcut-benefit", entityId: null,
      menu: "지출", title: "단축어 혜택 반영", action: "수정",
      summary: tossPointZeroSummary(tossPoint),
      before: null, after: null,
    }).catch(() => {});
    return json({ ok: true, format: "toss-point", parsed: 0, applied: 0,
      skipped: tossPoint.skipped, unmatched: 0,
      skipped_reasons: tossPoint.skipped_reasons, diag: tossPoint.diag });
  }
  if (!items.length) {
    // 값 없이 개수만 남겨 본문이 비었는지/형식이 다른지 구분한다.
    const diag = `len=${text.length} lines=${text.split(/\r?\n/).filter(Boolean).length}` +
      ` dates=${(text.match(/\d{4}\s*[.\-/]\s*\d{1,2}\s*[.\-/]\s*\d{1,2}/g) || []).length}` +
      ` amounts=${(text.match(/\d[\d,]*\s*원/g) || []).length}` +
      ` kinds=${(text.match(/할인|캐시백|적립/g) || []).length}`;
    return json({
      error: "혜택 항목을 찾지 못했습니다.",
      detail: `benefit_parse_empty ${diag}`,
    }, 422);
  }

  const result = await applyBenefitItems(db, items);
  if (tossPoint.isForm) {
    return json({ ok: true, format: "toss-point", parsed: items.length,
      ...result, skipped: result.skipped + tossPoint.skipped,
      skipped_reasons: tossPoint.skipped_reasons, diag: tossPoint.diag });
  }
  return json({ ok: true, ...result });
}

// 혜택 항목 적용 코어: 원장 멱등 + 구성요소 합산(필드는 원장 합계와 기존 값 중 큰 쪽)
async function applyBenefitItems(db, items) {
  await ensureVersionColumns(db);
  let applied = 0, skipped = 0, unmatched = 0, dateFallback = 0;
  const unmatchedReasons = { no_row_same_day: 0, merchant_mismatch: 0 };
  const seen = new Set();
  // 필드 재조정: 원장 합계와 기존 값 중 큰 쪽 (수동으로 올린 값은 내리지
  // 않고, 수동으로 0으로 되돌린 값은 원장 합계로 복원한다). 지출 금액 캡.
  // pendingDescs(원장 정리·추가)와 필드 재계산·history를 한 batch로 묶는다.
  // 정리만 되고 재계산이 실패해 부풀려진 값이 영구 고정되는 일을 막는다.
  // ledgerSum은 pendingDescs 적용 후의 원장 합계 (호출 쪽이 계산).
  const reconcile = async (row, kind, force = false, pendingDescs = [], ledgerSum = null) => {
    // 수동 수정으로 잠긴 혜택 필드는 재전송 복원·강제 재계산보다 잠금이 우선.
    if (isFieldLocked(row, kind === "discount" ? "card_discount" : "prime")) {
      if (pendingDescs.length) await atomicWrite(db, pendingDescs);
      return false;
    }
    let sum = ledgerSum;
    if (sum == null) {
      const sumRow = await db.prepare(
        "SELECT COALESCE(SUM(amount), 0) AS s FROM shortcut_benefit_lines WHERE user_id = ? AND expense_id = ? AND kind = ?"
      ).bind(uidOf(db), row.id, kind).first();
      sum = Number(sumRow?.s) || 0;
    }
    const field = kind === "discount" ? "card_discount" : "prime";
    const cap = Number(row.amount) > 0 ? Number(row.amount) : Infinity;
    // force: 이중 기록을 정리한 경우라 부풀려진 기존 값을 원장 합계로 되돌린다.
    const next = Math.min(cap, force
      ? sum
      : Math.max(Number(row[field]) || 0, sum));
    if (next === (Number(row[field]) || 0)) {
      if (pendingDescs.length) await atomicWrite(db, pendingDescs);
      return false;
    }
    // 혜택 반영도 version을 올려 옛 화면 저장이 충돌로 걸리게 한다.
    const after = { ...row, [field]: next, version: (row.version ?? 1) + 1 };
    await atomicWrite(db, [...pendingDescs, {
      sql: `UPDATE expenses SET ${field} = ?, version = version + 1,
              updated_at = datetime('now') WHERE user_id = ? AND id = ?`,
      binds: [next, uidOf(db), row.id],
    }], [rowChangeDesc("단축어", "expenses", row, after, null, true)]);
    return true;
  };
  // 구성요소 동등 판정: 같은 행·같은 종류·같은 금액에서 구성요소가 같거나
  // 한쪽이 미상(혜택 화면 폼·구 원장) 또는 일반명(캐시백/적립)이면 같은
  // 돈으로 본다. 해시만으로는 날짜 ±1일·가맹점 표기 차이·폼 차이로 같은
  // 구성요소가 다른 해시가 돼 이중 합산되므로, 행 기준 논리 중복을 막는다.
  const normComponent = (c) => String(c || "").replace(/\s+/g, "");
  const componentEquivalent = (a, b) => {
    const x = normComponent(a), y = normComponent(b);
    if (!x || !y || x === y) return true;
    // 일반명은 같은 계열(캐시백↔캐시백, 적립↔적립) 안에서만 동등으로 본다.
    if (x === "캐시백") return y.includes("캐시백");
    if (y === "캐시백") return x.includes("캐시백");
    if (x === "적립") return y.includes("적립");
    if (y === "적립") return x.includes("적립");
    return false;
  };
  // 같은 행·종류·금액 그룹의 이중 원장 기록 정리 (가장 먼저 기록된 것만 유지).
  // 정리 건수를 돌려주면 호출 쪽이 필드를 원장 합계로 강제 재계산한다.
  // 삭제 문장만 만들어 돌려준다. 실제 실행은 재계산과 같은 batch에서 한다.
  // 같은 행·종류의 원장 전체를 1회(커버링 인덱스)로 읽어 합계와 이중 기록 정리를 함께 계산한다.
  const inspectLedger = async (row, kind, amount) => {
    const allLines = (await db.prepare(
      `SELECT line_hash, amount, component FROM shortcut_benefit_lines
        WHERE user_id = ? AND expense_id = ? AND kind = ?
        ORDER BY created_at, line_hash`
    ).bind(uidOf(db), row.id, kind).all()).results;
    let totalSum = 0;
    const kept = [];
    const descs = [];
    for (const line of allLines) {
      totalSum += Number(line.amount) || 0;
      if (Number(line.amount) !== Number(amount)) continue;
      if (kept.some((k) => componentEquivalent(k.component, line.component))) {
        descs.push({
          sql: "DELETE FROM shortcut_benefit_lines WHERE user_id = ? AND line_hash = ?",
          binds: [uidOf(db), line.line_hash],
        });
      } else kept.push(line);
    }
    return { totalSum, removed: descs.length, kept, descs };
  };
  // 배치 전체의 해시·지출 후보(±1일)를 선조회해 항목별 N+1 왕복을 제거한다.
  const prepared = [];
  let minDate = null, maxDate = null;
  for (const item of items) {
    const hash = await sha256Hex(
      [item.date, normalizeMerchant(item.merchant), item.amount, item.kind,
       ...(item.component ? [item.component] : [])].join("|"));
    if (seen.has(hash)) { skipped++; continue; }
    seen.add(hash);
    prepared.push({ item, hash });
    if (!minDate || item.date < minDate) minDate = item.date;
    if (!maxDate || item.date > maxDate) maxDate = item.date;
  }
  const dupByHash = new Map();
  const expById = new Map();
  const expByDay = new Map();
  const dirtyExpIds = new Set();
  if (prepared.length) {
    const hashChunks = [];
    for (let i = 0; i < prepared.length; i += 80) {
      hashChunks.push(prepared.slice(i, i + 80).map((p) => p.hash));
    }
    const [hashResults, windowExpenses] = await Promise.all([
      Promise.all(hashChunks.map((chunk) => db.prepare(
        `SELECT line_hash, expense_id, kind FROM shortcut_benefit_lines
         WHERE user_id = ? AND line_hash IN (${chunk.map(() => "?").join(",")})`
      ).bind(uidOf(db), ...chunk).all().then((r) => r.results))),
      db.prepare(
        `SELECT * FROM expenses WHERE user_id = ?
           AND paid_at >= ? AND paid_at < ? ORDER BY id`
      ).bind(uidOf(db), addDaysIsoStr(minDate, -1), addDaysIsoStr(maxDate, 2)).all().then((r) => r.results),
    ]);
    for (const chunkRows of hashResults) {
      for (const r of chunkRows) dupByHash.set(r.line_hash, r);
    }
    for (const r of windowExpenses) {
      expById.set(r.id, r);
      const day = String(r.paid_at || "").slice(0, 10);
      if (!expByDay.has(day)) expByDay.set(day, []);
      expByDay.get(day).push(r);
    }
  }
  const coreOf = (s) => normalizeMerchant(String(s || "").split(/[|·•・]/)[0]);
  for (const { item, hash } of prepared) {
    const dup = dupByHash.get(hash) || null;
    // 해시가 같으면 그 원장 라인의 행을 그대로 쓴다. 행이 지워졌으면
    // 고아 원장 라인을 지우고 새로 매칭한다.
    let hashRow = null;
    if (dup) {
      hashRow = dirtyExpIds.has(dup.expense_id)
        ? await fetchRowById(db, "expenses", dup.expense_id)
        : (expById.get(dup.expense_id) ?? await fetchRowById(db, "expenses", dup.expense_id));
      if (!hashRow) {
        await db.prepare(
          "DELETE FROM shortcut_benefit_lines WHERE user_id = ? AND line_hash = ?"
        ).bind(uidOf(db), hash).run();
      } else {
        expById.set(hashRow.id, hashRow);
        dirtyExpIds.delete(hashRow.id);
      }
    }
    const target = normalizeMerchant(item.merchant);
    const targetCore = coreOf(item.merchant);
    const pickFrom = (rows, strict) => {
      const scored = rows.map((r) => {
        // 현재 이름 + 수동 수정 전 별칭(A)을 함께 본다
        let score = 0;
        for (const nm of [r.name, ...parseNameAliases(r)]) {
          const rn = normalizeMerchant(nm);
          const rc = coreOf(nm);
          if (rn && rn === target) score = Math.max(score, 3);
          else if (rc && targetCore && rc === targetCore) score = Math.max(score, 2);
          else if (!strict && rn && target && (rn.includes(target) || target.includes(rn))) {
            score = Math.max(score, 1);
          }
        }
        return { r, score };
      }).filter((x) => x.score > 0);
      if (!scored.length) return null;
      const best = Math.max(...scored.map((x) => x.score));
      const top = scored.filter((x) => x.score === best);
      if (strict && top.length !== 1) return null;
      return top[0].r;
    };
    const rows = expByDay.get(item.date) || [];
    let row = hashRow || pickFrom(rows, false);
    if (!row) {
      const near = [
        ...(expByDay.get(addDaysIsoStr(item.date, -1)) || []),
        ...rows,
        ...(expByDay.get(addDaysIsoStr(item.date, 1)) || []),
      ].sort((a, b) => a.id - b.id);
      row = pickFrom(near, true);
      if (row) dateFallback++;
    }
    if (!row) { unmatched++; unmatchedReasons[rows.length ? "merchant_mismatch" : "no_row_same_day"]++; continue; }
    // 같은 배치 앞 항목이 이미 갱신한 행이면 최신 스냅샷을 읽어 version·합계를 맞춘다
    if (dirtyExpIds.has(row.id)) {
      row = await fetchRowById(db, "expenses", row.id) || row;
      expById.set(row.id, row);
      dirtyExpIds.delete(row.id);
    }
    // 수동 수정으로 잠긴 혜택 필드는 원장 기록·정리·반영 모두 하지 않는다.
    if (isFieldLocked(row, item.kind === "discount" ? "card_discount" : "prime")) {
      skipped++; continue;
    }
    // 행 기준 논리 중복: 날짜·표기·폼이 달라 해시가 달라도 같은 행·같은
    // 종류·같은 금액·같은(또는 미상/일반명) 구성요소는 한 번만 합산한다.
    // 기존 이중 기록이 있으면 여기서 정리하고 필드를 강제 재계산한다.
    const { totalSum, removed, kept, descs: cleanupDescs } =
      await inspectLedger(row, item.kind, item.amount);
    // 정리(삭제) 적용 후 원장 합계
    const ledgerSum = totalSum - removed * item.amount;
    const existing = kept
      .find((l) => componentEquivalent(l.component, item.component));
    if (existing) {
      const pending = [...cleanupDescs];
      // 구성요소 미상이던 구 원장 라인은 이번 항목 구성요소로 채워 둔다.
      if (!normComponent(existing.component) && normComponent(item.component)) {
        pending.push({
          sql: "UPDATE shortcut_benefit_lines SET component = ? WHERE user_id = ? AND line_hash = ?",
          binds: [item.component, uidOf(db), existing.line_hash],
        });
      }
      // 중복이어도 재조정: 수동 0 복원, 이중 기록 정리 시 강제 재계산.
      const changed = await reconcile(row, item.kind, removed > 0, pending, ledgerSum);
      if (changed) { applied++; dirtyExpIds.add(row.id); }
      else skipped++;
      continue;
    }
    await reconcile(row, item.kind, removed > 0, [...cleanupDescs, {
      sql: `INSERT INTO shortcut_benefit_lines
         (user_id, line_hash, expense_id, kind, amount, component, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      binds: [uidOf(db), hash, row.id, item.kind, item.amount,
        item.component || null, new Date().toISOString()],
    }], ledgerSum + item.amount);
    dirtyExpIds.add(row.id);
    applied++;
  }
  // 요약 기록은 개수만 남긴다 (행 단위 기록은 위 recordRowChange)
  await recordHistory(db, {
    actor: "단축어", entity: "shortcut-benefit", entityId: null,
    menu: "지출", title: "단축어 혜택 반영", action: "수정",
    summary: `혜택 반영 ${applied}건 · 중복 스킵 ${skipped}건 · 미매칭 ${unmatched}건`,
    before: null, after: null,
  }).catch(() => {});
  return { applied, skipped, unmatched, unmatched_reasons: unmatchedReasons,
    date_fallback: dateFallback };
}

// 관리 페이지 토큰 발급/재발급/폐기 (로그인 세션 전용)
async function handleAdminShortcutToken(request, env, db) {
  if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
  await ensureShortcutTokens(db);
  if (request.method === "GET") {
    const row = await db.prepare(
      "SELECT created_at, last_used_at FROM shortcut_tokens WHERE user_id = ?")
      .bind(uidOf(db)).first();
    return json({
      exists: !!row,
      created_at: row?.created_at || null,
      last_used_at: row?.last_used_at || null,
    });
  }
  if (request.method === "POST") {
    const existed = await db.prepare(
      "SELECT user_id FROM shortcut_tokens WHERE user_id = ?").bind(uidOf(db)).first();
    const token = "kdj_sc_" + b64u(crypto.getRandomValues(new Uint8Array(32)));
    await db.prepare(
      `INSERT INTO shortcut_tokens (user_id, token_hash, created_at, last_used_at)
       VALUES (?, ?, ?, NULL)
       ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash,
         created_at = excluded.created_at, last_used_at = NULL`
    ).bind(uidOf(db), await sha256Hex(token), new Date().toISOString()).run();
    // 기록에는 토큰·해시를 남기지 않는다
    await recordHistory(db, {
      actor: "사용자", entity: "shortcut-token", entityId: null,
      menu: "관리", title: "단축어 토큰",
      action: existed ? "수정" : "생성",
      summary: existed ? "단축어 토큰 재발급 (이전 토큰 무효)" : "단축어 토큰 발급",
      before: null, after: null,
    });
    return json({ ok: true, token });
  }
  if (request.method === "DELETE") {
    const res = await db.prepare("DELETE FROM shortcut_tokens WHERE user_id = ?")
      .bind(uidOf(db)).run();
    if (res.meta?.changes) {
      await recordHistory(db, {
        actor: "사용자", entity: "shortcut-token", entityId: null,
        menu: "관리", title: "단축어 토큰", action: "삭제",
        summary: "단축어 토큰 폐기", before: null, after: null,
      });
    }
    return json({ ok: true, changes: res.meta?.changes ?? null });
  }
  return json({ error: "not found" }, 404);
}

async function handleExpenses(request, db, url, segs, actor) {
  if (request.method !== "GET") {
    await Promise.all([ensureVersionColumns(db), ensureExpenseSource(db)]);
  }
  if (request.method === "GET" && segs.length === 1) {
    // 단건 조회 (전역 검색에서 지출 행으로 이동할 때)
    const idParam = url.searchParams.get("id");
    if (idParam != null) {
      const id = parsePositiveInt(idParam);
      if (!id) return json({ error: "bad id" }, 400);
      const row = await db.prepare("SELECT * FROM expenses WHERE user_id = ? AND id = ?")
        .bind(uidOf(db), id).first();
      return json({ expenses: row ? [row] : [], total: row ? 1 : 0 });
    }
    // 월별 조회 (홈·지출 화면): 해당 월 행만 내려주고, include_summary면
    // 월별 순지출 요약(months)도 함께 준다. 요약 모드에서 빈 월을 요청하면
    // 최신 월로 폴백한다 (월 목록에 없는 달을 고른 경우 화면이 비지 않게).
    const monthParam = url.searchParams.get("month");
    if (monthParam != null) {
      if (!/^\d{4}-\d{2}$/.test(monthParam)) return json({ error: "bad month" }, 400);
      const includeSummary = url.searchParams.get("include_summary") === "1";
      let month = monthParam;
      let months = null;
      let rows;
      const fetchMonthRows = (m) => db.prepare(
        "SELECT * FROM expenses WHERE user_id = ? AND paid_at >= ? AND paid_at < ? ORDER BY paid_at, id"
      ).bind(uidOf(db), m, nextMonthIso(m)).all().then((r) => r.results);
      if (includeSummary) {
        // 월 요약과 요청 월 행을 병렬 조회하고, 요청 월에 데이터가 없을 때만 최신 월로 1회 폴백한다.
        [months, rows] = await Promise.all([
          db.prepare(
            `SELECT substr(paid_at, 1, 7) AS m,
                    SUM(COALESCE(actual, amount, 0) - COALESCE(card_discount, 0) - COALESCE(prime, 0)) AS net
             FROM expenses WHERE user_id = ? AND paid_at IS NOT NULL
             GROUP BY m ORDER BY m`).bind(uidOf(db)).all().then((r) => r.results),
          fetchMonthRows(month),
        ]);
        if (months.length && !months.some((x) => x.m === month)) {
          month = months[months.length - 1].m;
          rows = await fetchMonthRows(month);
        }
      } else {
        rows = await fetchMonthRows(month);
      }
      return json({ expenses: rows, month, ...(months ? { months } : {}) });
    }
    const pg = pageParams(url, 5000, 5000);
    const [rows, countRes] = await Promise.all([
      db.prepare("SELECT * FROM expenses WHERE user_id = ? ORDER BY paid_at, id LIMIT ? OFFSET ?")
        .bind(uidOf(db), pg.limit, pg.offset).all().then((r) => r.results),
      db.prepare("SELECT COUNT(*) AS c FROM expenses WHERE user_id = ?").bind(uidOf(db)).first(),
    ]);
    return json({ expenses: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateExpense(b);
    if (bad) return json({ error: bad }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) return json({ ok: true, id: Number(dup.entity_id), duplicate: true });
    const created = { id: null, user_id: uidOf(db), name: b.name.trim(),
      paid_at: b.paid_at || null, amount: numOrNull(b.amount), actual: numOrNull(b.actual),
      card_discount: numOrNull(b.card_discount), prime: numOrNull(b.prime),
      category: b.category || null, method: b.method || null, io: b.io || "지출",
      month: b.paid_at ? b.paid_at.slice(0, 7) : null, notion_url: null,
      source: "수동입력", name_locked: 0, name_aliases: null, locked_fields: null,
      memo: normalizeExpenseMemo(b.memo), version: 1 };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
        category, method, io, month, notion_url, source, memo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '수동입력', ?)`,
      binds: [uidOf(db), created.name, created.paid_at, created.amount,
        created.actual, created.card_discount, created.prime, created.category,
        created.method, created.io, created.month, created.memo],
    }], [
      rowChangeDesc(actor, "expenses", null, created, null, false, true),
      idempotencyDesc(idemKey, "expenses", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id: rowId });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "expenses", id);
      const results = await atomicWrite(db, [{
        sql: "DELETE FROM expenses WHERE user_id = ? AND id = ?",
        binds: [uidOf(db), id],
      }], [before ? rowChangeDesc(actor, "expenses", before, null, null, true) : null]);
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      const b = await parseJsonBody(request);
      const numFields = new Set(["amount", "actual", "card_discount", "prime"]);
      const fields = ["name", "paid_at", "amount", "actual", "card_discount", "prime", "category", "method", "io", "memo"];
      const sets = [];
      const binds = [];
      for (const f of fields) {
        if (!(f in b)) continue;
        if (f === "name") {
          const trimmed = String(b.name || "").trim();
          if (!trimmed) return json({ error: "이름을 입력해주세요." }, 400);
          sets.push("name = ?");
          binds.push(trimmed);
        } else if (f === "paid_at") {
          if (b.paid_at && !isValidDateTimeStr(String(b.paid_at).slice(0, 16))) {
            return json({ error: "결제일시 형식이 올바르지 않습니다." }, 400);
          }
          sets.push("paid_at = ?");
          binds.push(b.paid_at || null);
        } else if (numFields.has(f)) {
          if (b[f] !== null && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
            return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
          }
          if (b[f] !== null && b[f] !== "" && Number(b[f]) < 0) {
            return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
          }
          sets.push(`${f} = ?`);
          binds.push(numOrNull(b[f]));
        } else {
          sets.push(`${f} = ?`);
          binds.push(f === "memo" ? normalizeExpenseMemo(b[f]) : (b[f] || null));
        }
      }
      if ("paid_at" in b) {
        sets.push("month = ?");
        binds.push(b.paid_at ? String(b.paid_at).slice(0, 7) : null);
      }
      if (!sets.length) return json({ error: "수정할 항목이 없습니다." }, 400);
      const before = await fetchRowById(db, "expenses", id);
      const stored = (f) => f === "name" ? String(b.name || "").trim()
        : f === "paid_at" ? (b.paid_at || null)
        : f === "memo" ? normalizeExpenseMemo(b[f])
        : numFields.has(f) ? numOrNull(b[f]) : (b[f] || null);
      const vals = {};
      for (const f of fields) if (f in b) vals[f] = stored(f);
      if ("paid_at" in b) vals.month = b.paid_at ? String(b.paid_at).slice(0, 7) : null;
      // 부분 수정도 합쳐진 최종 행으로 산식·날짜를 검증한다
      if (before) {
        const mergedBad = validateExpense({ ...before, ...vals });
        if (mergedBad) return json({ error: mergedBad }, 400);
      }
      // 사용자가 직접 바꾼 필드는 전부 잠가서 사진/혜택 호출이 덮지 않게 한다
      if (actor === "사용자" && before) {
        const changed = fields.filter((f) => f in b &&
          !expenseFieldEq(f, before[f], stored(f)));
        if (changed.length) {
          sets.push("locked_fields = ?");
          vals.locked_fields = withLockedFields(before, changed);
          binds.push(vals.locked_fields);
        }
      }
      // 사용자가 이름을 직접 바꾸면 잠가서 사진 입력이 덮지 않게 한다
      if (actor === "사용자" && before && "name" in b &&
          String(b.name || "").trim() !== before.name) {
        sets.push("name_locked = 1");
        vals.name_locked = 1;
        sets.push("name_aliases = ?");
        vals.name_aliases = withNameAlias(before, before.name, String(b.name || "").trim());
        binds.push(vals.name_aliases);
      }
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, b);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      sets.push("version = version + 1", "updated_at = datetime('now')");
      binds.push(uidOf(db), id);
      if (versionGuardSql(b)) binds.push(Number(b.expected_version));
      const after = { ...before, ...vals, version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE expenses SET ${sets.join(", ")} WHERE user_id = ? AND id = ?${versionGuardSql(b)}`,
        binds,
      }], [rowChangeDesc(actor, "expenses", before, after, null, true)]);
      if (versionGuardSql(b) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "expenses", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      // 생략 필드는 유지, 명시적 null/빈 값만 비운다
      const b = {};
      for (const f of ["name", "paid_at", "amount", "actual", "card_discount", "prime", "category", "method", "io", "memo"]) {
        b[f] = f in raw ? raw[f] : before[f];
      }
      const bad = validateExpense(b);
      if (bad) return json({ error: bad }, 400);
      const lockName = actor === "사용자" && before && b.name.trim() !== before.name;
      // 사용자가 직접 바꾼 필드는 전부 잠근다 (PUT은 전체 필드를 보내므로
      // 실제로 값이 달라진 필드만 잠금 대상).
      const putVals = {
        name: b.name.trim(), paid_at: b.paid_at || null,
        amount: numOrNull(b.amount), actual: numOrNull(b.actual),
        card_discount: numOrNull(b.card_discount), prime: numOrNull(b.prime),
        category: b.category || null, method: b.method || null, io: b.io || "지출",
        memo: normalizeExpenseMemo(b.memo),
      };
      const changedFields = actor === "사용자" && before
        ? EXPENSE_LOCKABLE_FIELDS.filter((f) => !expenseFieldEq(f, before[f], putVals[f]))
        : [];
      const binds = [
        b.name.trim(), b.paid_at || null, numOrNull(b.amount), numOrNull(b.actual),
        numOrNull(b.card_discount), numOrNull(b.prime), b.category || null,
        b.method || null, b.io || "지출", b.paid_at ? String(b.paid_at).slice(0, 7) : null,
        putVals.memo,
        ...(lockName ? [withNameAlias(before, before.name, b.name.trim())] : []),
        ...(changedFields.length ? [withLockedFields(before, changedFields)] : []),
        uidOf(db), id,
        ...(versionGuardSql(raw) ? [Number(raw.expected_version)] : []),
      ];
      const after = { ...before, ...putVals,
        month: b.paid_at ? String(b.paid_at).slice(0, 7) : null,
        ...(lockName ? { name_locked: 1,
          name_aliases: withNameAlias(before, before.name, b.name.trim()) } : {}),
        ...(changedFields.length
          ? { locked_fields: withLockedFields(before, changedFields) } : {}),
        version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE expenses SET name = ?, paid_at = ?, amount = ?, actual = ?,
          card_discount = ?, prime = ?, category = ?, method = ?, io = ?, month = ?, memo = ?,
          ${lockName ? "name_locked = 1, name_aliases = ?," : ""}
          ${changedFields.length ? "locked_fields = ?," : ""}
          version = version + 1, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "expenses", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
  }
  return null;
}

// ---- Notes & Search ----

// ---- 노트 사용자 컬럼 ----
// 목록마다 컬럼을 추가할 수 있고, 추가 시점에 정렬(sort)/필터(filter) 중
// 하나를 정하면 이후에는 바꿀 수 없다. 정의는 settings.note_columns
// ({ kind: [{id,label,mode}] }), 값은 각 노트 meta.custom_columns[id]에 둔다.
// 관리 문서(admindoc)는 성능 개선치 시스템 컬럼을 항상 앞에 둔다.
const NOTE_COLUMN_MODES = new Set(["sort", "filter"]);
const NOTE_COLUMN_MAX = 8;
const ADMIN_DOC_PERF_COLUMNS = [
  { id: "perf_ttfb", label: "TTFB 개선", mode: "sort", system: true, metaPath: "perf_values.ttfb_ms", pctPath: "perf_improvement.ttfb_ms", unit: "ms", format: "pct" },
  { id: "perf_api", label: "API 개선", mode: "sort", system: true, metaPath: "perf_values.api_ms", pctPath: "perf_improvement.api_ms", unit: "ms", format: "pct" },
  { id: "perf_db", label: "DB 개선", mode: "sort", system: true, metaPath: "perf_values.db_ms", pctPath: "perf_improvement.db_ms", unit: "ms", format: "pct" },
  { id: "perf_stats", label: "통계 개선", mode: "sort", system: true, metaPath: "perf_values.stats_ms", pctPath: "perf_improvement.stats_ms", unit: "ms", format: "pct" },
  { id: "perf_font", label: "폰트 개선", mode: "sort", system: true, metaPath: "perf_values.font_bytes", pctPath: "perf_improvement.font_bytes", unit: "bytes", format: "pct" },
  { id: "condition", label: "컨디션", mode: "filter", system: true, metaPath: "condition" },
];
async function readNoteColumnsSetting(db) {
  try {
    const row = await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'note_columns'")
      .bind(uidOf(db)).first();
    const v = row?.value ? JSON.parse(row.value) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}
const sanitizeNoteColumns = (list) => (Array.isArray(list) ? list : [])
  .filter((c) => c && typeof c.id === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(c.id)
    && typeof c.label === "string" && c.label.trim() && NOTE_COLUMN_MODES.has(c.mode))
  .slice(0, NOTE_COLUMN_MAX)
  .map((c) => ({ id: c.id, label: c.label.trim().slice(0, 20), mode: c.mode }));
async function noteColumnsFor(db, kind) {
  const all = await readNoteColumnsSetting(db);
  const custom = sanitizeNoteColumns(all[kind]);
  return kind === "admindoc" ? [...ADMIN_DOC_PERF_COLUMNS, ...custom] : custom;
}
// 컬럼 값 SQL 식: 시스템 컬럼은 metaPath, 사용자 컬럼은 meta.custom_columns.<id>
function noteColumnExpr(col) {
  const path = col.system
    ? "$." + col.metaPath.split(".").map((x) => `"${x}"`).join(".")
    : `$.custom_columns."${col.id}"`;
  return `CASE WHEN json_valid(meta) THEN json_extract(meta, '${path}') END`;
}
// 필터 방식 사용자 컬럼은 다중 배지 배열(과거 단일 문자열·숫자 호환)로 다룬다
function noteFilterValuesSql(col) {
  const path = `$.custom_columns."${col.id}"`;
  return `CASE WHEN json_valid(meta) THEN
    CASE json_type(meta, '${path}')
      WHEN 'array' THEN json_extract(meta, '${path}')
      WHEN 'text' THEN CASE WHEN trim(json_extract(meta, '${path}')) <> ''
        THEN json_array(trim(json_extract(meta, '${path}'))) ELSE '[]' END
      WHEN 'integer' THEN json_array(CAST(json_extract(meta, '${path}') AS TEXT))
      WHEN 'real' THEN json_array(CAST(json_extract(meta, '${path}') AS TEXT))
      ELSE '[]' END
  ELSE '[]' END`;
}
const NOTE_FILTER_BADGE_MAX = 20;
const normalizeFilterBadges = (raw) => {
  const arr = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const t = String(item ?? "").trim().slice(0, 100);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= NOTE_FILTER_BADGE_MAX) break;
  }
  return out;
};
async function writeNoteColumnsSetting(db, actor, all) {
  const before = await db.prepare(
    "SELECT key, value FROM settings WHERE user_id = ? AND key = 'note_columns'")
    .bind(uidOf(db)).first();
  await atomicWrite(db, [{
    sql: `INSERT INTO settings (user_id, key, value) VALUES (?, 'note_columns', ?)
          ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
    binds: [uidOf(db), JSON.stringify(all)],
  }], [rowChangeDesc(actor, "settings", before,
    { key: "note_columns", value: JSON.stringify(all) }, null, true, false, uidOf(db))]);
}
const parseColumnValue = (v) => {
  if (v == null) return null;
  const t = String(v).trim().slice(0, 100);
  if (!t) return null;
  // 숫자 문자열은 숫자로 저장해 정렬이 숫자 기준으로 동작하게 한다
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
};


async function handleNotes(request, db, url, segs, actor) {
  if (request.method !== "GET") {
    await Promise.all([ensureVersionColumns(db), ensureNotePins(db)]);
  }
  // 사용자 컬럼 추가/삭제: POST /api/notes/columns, DELETE /api/notes/columns/:kind/:id
  if (segs[1] === "columns") {
    if (request.method === "POST" && segs.length === 2) {
      const b = await parseJsonBody(request);
      const kind = String(b?.kind || "");
      const label = String(b?.label || "").trim();
      const mode = String(b?.mode || "");
      if (!NOTE_KINDS.has(kind)) return json({ error: "문서 종류(kind)가 올바르지 않습니다." }, 400);
      if (kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      if (!label || [...label].length > 20) return json({ error: "컬럼명은 1~20자로 입력해 주세요." }, 400);
      if (!NOTE_COLUMN_MODES.has(mode)) return json({ error: "컬럼 방식은 정렬 또는 필터 중 하나여야 합니다." }, 400);
      const all = await readNoteColumnsSetting(db);
      const list = sanitizeNoteColumns(all[kind]);
      const systemLabels = kind === "admindoc" ? ADMIN_DOC_PERF_COLUMNS.map((c) => c.label) : [];
      if (list.some((c) => c.label === label) || systemLabels.includes(label))
        return json({ error: "같은 이름의 컬럼이 이미 있습니다." }, 400);
      if (list.length >= NOTE_COLUMN_MAX)
        return json({ error: `컬럼은 목록당 최대 ${NOTE_COLUMN_MAX}개까지 추가할 수 있습니다.` }, 400);
      const col = { id: "c_" + Math.random().toString(36).slice(2, 10), label, mode };
      all[kind] = [...list, col];
      await writeNoteColumnsSetting(db, actor, all);
      return json({ ok: true, column: col, columns: await noteColumnsFor(db, kind) });
    }
    if (request.method === "DELETE" && segs.length === 4) {
      const kind = segs[2], id = segs[3];
      if (!NOTE_KINDS.has(kind)) return json({ error: "문서 종류(kind)가 올바르지 않습니다." }, 400);
      if (kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      const all = await readNoteColumnsSetting(db);
      const list = sanitizeNoteColumns(all[kind]);
      if (!list.some((c) => c.id === id)) return json({ error: "컬럼을 찾을 수 없습니다." }, 404);
      all[kind] = list.filter((c) => c.id !== id);
      await writeNoteColumnsSetting(db, actor, all);
      return json({ ok: true, columns: await noteColumnsFor(db, kind) });
    }
    return json({ error: "not found" }, 404);
  }
  // 컬럼 값 인라인 수정: PATCH /api/notes/:id/column { column_id, value }
  if (request.method === "PATCH" && segs.length === 3 && segs[2] === "column") {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const b = await parseJsonBody(request);
    const before = await fetchRowById(db, "notes", id);
    if (!before) return json({ error: "not found" }, 404);
    if (before.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
    const cols = await noteColumnsFor(db, before.kind);
    const col = cols.find((c) => c.id === b?.column_id && !c.system);
    if (!col) return json({ error: "수정할 수 있는 컬럼이 아닙니다." }, 400);
    let meta = {};
    try { meta = before.meta ? JSON.parse(before.meta) : {}; } catch { meta = {}; }
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) meta = {};
    const custom = { ...(meta.custom_columns && typeof meta.custom_columns === "object"
      ? meta.custom_columns : {}) };
    let value;
    if (col.mode === "filter") {
      const current = normalizeFilterBadges(custom[col.id]);
      const action = b?.action;
      if (action === "add") {
        const badge = String(b?.value ?? "").trim().slice(0, 100);
        if (!badge) return json({ error: "추가할 배지 값을 입력해 주세요." }, 400);
        if (!current.includes(badge) && current.length >= NOTE_FILTER_BADGE_MAX)
          return json({ error: `배지는 최대 ${NOTE_FILTER_BADGE_MAX}개까지 추가할 수 있습니다.` }, 400);
        const next = current.includes(badge) ? current : [...current, badge];
        value = next.length ? next : null;
      } else if (action === "remove") {
        const badge = String(b?.value ?? "").trim().slice(0, 100);
        const next = current.filter((x) => x !== badge);
        value = next.length ? next : null;
      } else if (action !== undefined) {
        return json({ error: "필터 컬럼은 배지 추가 또는 삭제만 가능합니다." }, 400);
      } else {
        const next = normalizeFilterBadges(b?.values !== undefined ? b.values : b?.value);
        value = next.length ? next : null;
      }
    } else {
      if (b?.action !== undefined)
        return json({ error: "배지 추가·삭제는 필터 컬럼에서만 가능합니다." }, 400);
      value = parseColumnValue(b?.value);
    }
    if (value == null) delete custom[col.id]; else custom[col.id] = value;
    meta.custom_columns = custom;
    const after = { ...before, meta: JSON.stringify(meta), version: (before.version ?? 1) + 1 };
    await atomicWrite(db, [{
      sql: "UPDATE notes SET meta = ?, version = version + 1 WHERE user_id = ? AND id = ?",
      binds: [after.meta, uidOf(db), id],
    }], [rowChangeDesc(actor, "notes", before, after, null, true)]);
    return json({ ok: true, id, column_id: col.id, value, version: after.version });
  }
  if (request.method === "GET" && segs.length === 1) {
    const kind = url.searchParams.get("kind");
    if (!NOTE_KINDS.has(kind)) return json({ error: "문서 종류(kind)가 필요합니다." }, 400);
    const nq = (url.searchParams.get("q") || "").trim();
    let sql = `SELECT id, kind, title, date, meta, notion_url, pinned_at, created_at, updated_at, version,
                      length(COALESCE(body, '')) AS body_len
                      ${nq ? ", " + snippetSql("body") + " AS snippet" : ""}
               FROM notes WHERE user_id = ? AND kind = ?`;
    const binds = nq ? [nq, nq, uidOf(db), kind] : [uidOf(db), kind];
    if (nq) {
      sql += ` AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                    OR meta LIKE ? ESCAPE '\\' OR date LIKE ? ESCAPE '\\')`;
      binds.push(likePat(nq), likePat(nq), likePat(nq), likePat(nq));
    }
    const pg = pageParams(url, nq ? 200 : 1000, 1000);
    // 수동 고정 문서는 전 종류 공통으로 목록에서 빼고 pinned_notes로 따로 내려준다
    sql += " AND pinned_at IS NULL";
    const group = (url.searchParams.get("group") || "").trim();
    if (kind === "project" && group) {
      if (group === "기타") sql += " AND COALESCE(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.root') END, '기타') = '기타'";
      else { sql += " AND json_valid(meta) AND json_extract(meta, '$.root') = ?"; binds.push(group); }
    }
    // 설교노트 종류 필터: meta.category 단일 값
    const category = (url.searchParams.get("category") || "").trim();
    if (kind === "sermon" && category === "__none__") {
      sql += " AND (NOT json_valid(meta) OR json_extract(meta, '$.category') IS NULL)";
    } else if (kind === "sermon" && category) {
      sql += " AND json_valid(meta) AND json_extract(meta, '$.category') = ?";
      binds.push(category);
    }
    // 업무 일지 종류 필터: meta.종류는 JSON 배열 문자열('["업무","환경"]') 또는 배열.
    // tag 반복 파라미터·tags 쉼표 목록으로 다중선택(선택 중 하나라도 있으면 표시).
    const WORKLOG_TAGS_SQL = `CASE WHEN json_valid(meta) THEN
      CASE WHEN json_valid(json_extract(meta, '$.종류')) THEN
        CASE WHEN json_type(json_extract(meta, '$.종류')) = 'array'
             THEN json_extract(meta, '$.종류') ELSE '[]' END
      ELSE '[]' END
    ELSE '[]' END`;
    const selectedTags = [...new Set([
      ...url.searchParams.getAll("tag"),
      ...(url.searchParams.get("tags") || "").split(","),
    ].map((v) => v.trim()).filter(Boolean))];
    if (kind === "worklog" && selectedTags.length) {
      sql += ` AND json_valid(meta) AND EXISTS (
                 SELECT 1 FROM json_each(${WORKLOG_TAGS_SQL})
                 WHERE value IN (SELECT value FROM json_each(?)))`;
      binds.push(JSON.stringify(selectedTags));
    }
    // 공통 연월·날짜 유무 필터 (날짜형 노트가 쌓이는 전 종류)
    const month = (url.searchParams.get("month") || "").trim();
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      sql += " AND date >= ? AND date < ?";
      binds.push(month, nextMonthIso(month));
    }
    const dateState = (url.searchParams.get("date_state") || "").trim();
    if (dateState === "has") sql += " AND date IS NOT NULL AND date <> ''";
    else if (dateState === "none") sql += " AND (date IS NULL OR date = '')";
    // 설교자·본문 필터 (설교만, 본문은 배열. 묵상 본문 필터는 제거돼 옛 passage 파라미터를 무시한다)
    const preacher = (url.searchParams.get("preacher") || "").trim();
    if (kind === "sermon" && preacher === "__none__") {
      sql += " AND COALESCE(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.preacher') END, '') = ''";
    } else if (kind === "sermon" && preacher) {
      sql += " AND json_valid(meta) AND json_extract(meta, '$.preacher') = ?";
      binds.push(preacher);
    }
    const passage = (url.searchParams.get("passage") || "").trim();
    if (kind === "sermon" && passage) {
      sql += ` AND json_valid(meta) AND EXISTS (SELECT 1 FROM json_each(
                 CASE WHEN json_type(meta, '$.passage') = 'array'
                      THEN json_extract(meta, '$.passage') ELSE '[]' END)
                 WHERE value = ?)`;
      binds.push(passage);
    }
    // 메일 상태 필터: 건수가 0보다 큰 기록만
    const MAIL_STATE_KEYS = {
      review: "검토 필요", new: "신규", read: "읽음 처리", deleted: "삭제 처리",
    };
    const mailState = (url.searchParams.get("mail_state") || "").trim();
    if (kind === "mail" && Object.hasOwn(MAIL_STATE_KEYS, mailState)) {
      sql += ` AND json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."${MAIL_STATE_KEYS[mailState]}"'), 0) AS REAL) > 0`;
    }
    // 사용자/시스템 컬럼 필터: cf_<컬럼id>=값 (필터 방식 컬럼만)
    const noteColumns = await noteColumnsFor(db, kind);
    for (const col of noteColumns) {
      if (col.mode !== "filter") continue;
      const v = (url.searchParams.get("cf_" + col.id) || "").trim();
      if (!v) continue;
      if (col.system) {
        if (v === "__none__") {
          sql += ` AND COALESCE(CAST(${noteColumnExpr(col)} AS TEXT), '') = ''`;
        } else {
          sql += ` AND CAST(${noteColumnExpr(col)} AS TEXT) = ?`;
          binds.push(v);
        }
      } else {
        const arrSql = noteFilterValuesSql(col);
        if (v === "__none__") {
          sql += ` AND NOT EXISTS (SELECT 1 FROM json_each(${arrSql}) je WHERE trim(CAST(je.value AS TEXT)) <> '')`;
        } else {
          sql += ` AND EXISTS (SELECT 1 FROM json_each(${arrSql}) je WHERE trim(CAST(je.value AS TEXT)) = ?)`;
          binds.push(v);
        }
      }
    }
    const countSql = sql.replace(/^SELECT [\s\S]*? FROM notes/, "SELECT COUNT(*) AS c FROM notes");
    const countBinds = nq ? binds.slice(2) : [...binds]; // 스니펫 플레이스홀더 2개 제외
    // 목록 컬럼 정렬 (화이트리스트). 기본은 날짜 내림차순, 검색은 제목 일치 우선.
    const jv = (expr, fallback = "''") => `CASE WHEN json_valid(meta) THEN ${expr} ELSE ${fallback} END`;
    const SORT_EXPR = {
      title: "title", date: "date",
      // 등록날짜 표시는 meta 생성 일시 우선이라 정렬 기준도 표시값과 맞춘다
      created: `COALESCE(${jv('json_extract(meta, \'$.notion_created\')', 'NULL')}, ${jv('json_extract(meta, \'$."생성 일시"\')', 'NULL')}, created_at)`,
      updated: "updated_at",
      body_len: "length(COALESCE(body, ''))",
      tag: `COALESCE(json_extract(${WORKLOG_TAGS_SQL}, '$[0]'), '')`,
      preacher: `COALESCE(${jv("json_extract(meta, '$.preacher')", "NULL")}, '')`,
      category: `COALESCE(${jv("json_extract(meta, '$.category')", "NULL")}, '')`,
      passage: `COALESCE(${jv("json_extract(meta, '$.passage[0]')", "NULL")}, ${jv("json_extract(meta, '$.passage')", "NULL")}, '')`,
      mail_new: jv('CAST(COALESCE(json_extract(meta, \'$."신규"\'), 0) AS REAL)', "0"),
      mail_read: jv('CAST(COALESCE(json_extract(meta, \'$."읽음 처리"\'), 0) AS REAL)', "0"),
      mail_review: jv('CAST(COALESCE(json_extract(meta, \'$."검토 필요"\'), 0) AS REAL)', "0"),
      mail_deleted: jv('CAST(COALESCE(json_extract(meta, \'$."삭제 처리"\'), 0) AS REAL)', "0"),
    };
    const sortKey = url.searchParams.get("sort");
    const sortDir = url.searchParams.get("dir") === "asc" ? "ASC" : "DESC";
    const sortCol = typeof sortKey === "string" && sortKey.startsWith("col:")
      ? noteColumns.find((c) => c.id === sortKey.slice(4) && c.mode === "sort") : null;
    if (sortCol) {
      const expr = noteColumnExpr(sortCol);
      sql += ` ORDER BY (${expr} IS NULL OR ${expr} = ''), ${expr} ${sortDir}, id DESC LIMIT ? OFFSET ?`;
    } else if (Object.hasOwn(SORT_EXPR, sortKey)) {
      const expr = SORT_EXPR[sortKey];
      sql += ` ORDER BY (${expr} IS NULL OR ${expr} = ''), ${expr} ${sortDir}, id DESC LIMIT ? OFFSET ?`;
    } else if (nq) {
      sql += " ORDER BY (title LIKE ? ESCAPE '\\') DESC, date DESC, id DESC LIMIT ? OFFSET ?";
      binds.push(likePat(nq));
    } else {
      sql += " ORDER BY date DESC, id DESC LIMIT ? OFFSET ?";
    }
    binds.push(pg.limit, pg.offset);
    const facetExcl = " AND pinned_at IS NULL";
    const facetQueries = {
      date_summary: db.prepare(
        `SELECT CASE WHEN date IS NOT NULL AND date <> '' THEN substr(date, 1, 7) ELSE '' END AS month,
                COUNT(*) AS c
         FROM notes WHERE user_id = ? AND kind = ?${facetExcl}
         GROUP BY month ORDER BY month DESC`)
        .bind(uidOf(db), kind).all().then((r) => r.results),
    };
    facetQueries.pinned_notes = db.prepare(
      `SELECT id, kind, title, date, meta, notion_url, pinned_at, created_at, updated_at, version,
              length(COALESCE(body, '')) AS body_len
       FROM notes WHERE user_id = ? AND kind = ? AND pinned_at IS NOT NULL
       ORDER BY pinned_at DESC, id DESC`)
      .bind(uidOf(db), kind).all().then((r) => r.results);
    if (kind === "project")
      facetQueries.groups = db.prepare(
        `SELECT COALESCE(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.root') END, '기타') AS root, COUNT(*) AS c
         FROM notes WHERE user_id = ? AND kind = 'project'${facetExcl} GROUP BY root`)
        .bind(uidOf(db)).all().then((r) => r.results);
    if (kind === "sermon") {
      facetQueries.tags = db.prepare(
        `SELECT CASE WHEN json_valid(meta) THEN json_extract(meta, '$.category') END AS tag, COUNT(*) AS c
         FROM notes WHERE user_id = ? AND kind = 'sermon'${facetExcl}
         GROUP BY tag ORDER BY c DESC, tag`)
        .bind(uidOf(db)).all().then((r) => r.results);
      facetQueries.preachers = db.prepare(
        `SELECT COALESCE(NULLIF(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.preacher') END, ''), '__none__') AS preacher,
                COUNT(*) AS c FROM notes
         WHERE user_id = ? AND kind = 'sermon'${facetExcl}
         GROUP BY preacher ORDER BY c DESC, preacher`)
        .bind(uidOf(db)).all().then((r) => r.results);
      facetQueries.passages = db.prepare(
        `SELECT je.value AS passage, COUNT(*) AS c
         FROM notes, json_each(CASE WHEN json_valid(meta) AND json_type(meta, '$.passage') = 'array'
              THEN json_extract(meta, '$.passage') ELSE '[]' END) je
         WHERE user_id = ? AND kind = 'sermon'${facetExcl}
         GROUP BY je.value ORDER BY c DESC, passage`)
        .bind(uidOf(db)).all().then((r) => r.results);
    }
    if (kind === "mail")
      facetQueries.mail_states = db.prepare(
        `SELECT
           SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."검토 필요"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS review,
           SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."신규"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS new,
           SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."읽음 처리"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS read,
           SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."삭제 처리"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS deleted
         FROM notes WHERE user_id = ? AND kind = 'mail'${facetExcl}`)
        .bind(uidOf(db)).first();
    if (kind === "worklog")
      facetQueries.tags = db.prepare(
        `SELECT je.value AS tag, COUNT(*) AS c
         FROM notes, json_each(${WORKLOG_TAGS_SQL}) je
         WHERE notes.user_id = ? AND kind = 'worklog' AND notes.pinned_at IS NULL
         GROUP BY je.value ORDER BY c DESC, tag`)
        .bind(uidOf(db)).all().then((r) => r.results);
    // 필터 방식 컬럼의 값별 건수 (고정 문서 제외)
    const filterCols = noteColumns.filter((c) => c.mode === "filter");
    if (filterCols.length) {
      facetQueries.column_facets = Promise.all(filterCols.map(async (col) => {
        if (col.system) {
          const expr = noteColumnExpr(col);
          const rows = (await db.prepare(
            `SELECT COALESCE(NULLIF(CAST(${expr} AS TEXT), ''), '__none__') AS value, COUNT(*) AS c
             FROM notes WHERE user_id = ? AND kind = ?${facetExcl}
             GROUP BY value ORDER BY c DESC, value`).bind(uidOf(db), kind).all()).results;
          return [col.id, rows];
        }
        const arrSql = noteFilterValuesSql(col);
        const rows = (await db.prepare(
          `SELECT value, COUNT(*) AS c FROM (
             SELECT DISTINCT notes.id AS nid, trim(CAST(je.value AS TEXT)) AS value
               FROM notes, json_each(${arrSql}) je
              WHERE notes.user_id = ? AND notes.kind = ?${facetExcl}
                AND trim(CAST(je.value AS TEXT)) <> ''
             UNION ALL
             SELECT notes.id AS nid, '__none__' AS value
               FROM notes
              WHERE notes.user_id = ? AND notes.kind = ?${facetExcl}
                AND NOT EXISTS (
                  SELECT 1 FROM json_each(${arrSql}) je
                   WHERE trim(CAST(je.value AS TEXT)) <> ''
                )
           ) GROUP BY value ORDER BY c DESC, value`)
          .bind(uidOf(db), kind, uidOf(db), kind).all()).results;
        return [col.id, rows];
      })).then((entries) => Object.fromEntries(entries));
    }
    const facetKeys = Object.keys(facetQueries);
    const [rows, countRes, ...facetVals] = await Promise.all([
      db.prepare(sql).bind(...binds).all().then((r) => r.results),
      db.prepare(countSql).bind(...countBinds).first(),
      ...facetKeys.map((k) => facetQueries[k]),
    ]);
    const facets = Object.fromEntries(facetKeys.map((k, i) => [k, facetVals[i]]));
    const dateSummary = facets.date_summary || [];
    const facetMonths = dateSummary.filter((r) => r.month !== "");
    const noDateCount = dateSummary.find((r) => r.month === "")?.c ?? 0;
    const hasDateCount = facetMonths.reduce((sum, r) => sum + r.c, 0);
    const totalAllCount = hasDateCount + noDateCount;
    const dateStates = totalAllCount > 0
      ? { has_date: hasDateCount, no_date: noDateCount }
      : { has_date: null, no_date: null };
    return json({
      notes: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page,
      months: facetMonths, total_all: totalAllCount, date_states: dateStates,
      ...(facets.groups ? { groups: facets.groups } : {}),
      ...(facets.tags ? { tags: facets.tags } : {}),
      ...(facets.preachers ? { preachers: facets.preachers } : {}),
      ...(facets.passages ? { passages: facets.passages } : {}),
      ...(facets.mail_states ? { mail_states: facets.mail_states } : {}),
      columns: noteColumns,
      column_facets: facets.column_facets || {},
      pinned_notes: facets.pinned_notes || [],
      // 구 클라이언트 호환: 첫 고정 문서 하나
      pinned: facets.pinned_notes?.[0] ?? null,
    });
  }
  if (request.method === "GET" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const row = await db.prepare("SELECT * FROM notes WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), id).first();
    return row ? json(row) : json({ error: "not found" }, 404);
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (b?.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
    const bad = validateNote(b);
    if (bad) return json({ error: bad }, 400);
    if ("pinned" in b && typeof b.pinned !== "boolean")
      return json({ error: "고정 여부(pinned)는 true 또는 false여야 합니다." }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) return json({ ok: true, id: Number(dup.entity_id), version: 1, duplicate: true });
    const metaVal = b.meta == null ? null
      : typeof b.meta === "string" ? b.meta : JSON.stringify(b.meta);
    const created = { id: null, user_id: uidOf(db), kind: b.kind, title: b.title.trim(),
      date: b.date || null, meta: metaVal, body: b.body ?? "", notion_url: null,
      pinned_at: b.pinned ? new Date().toISOString() : null, version: 1 };
    await ensureFileRefs(db);
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO notes (user_id, kind, title, date, meta, body, notion_url, pinned_at)
            VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      binds: [uidOf(db), created.kind, created.title, created.date, metaVal, created.body,
        created.pinned_at],
    }, ...fileRefSyncDescs(uidOf(db), "notes", null, created.body, { useLastInsertId: true, deleteOld: false })], [
      rowChangeDesc(actor, "notes", null, created, null, false, true),
      idempotencyDesc(idemKey, "notes", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id: rowId, version: 1, pinned_at: created.pinned_at });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "notes", id);
      if (before?.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      await ensureFileRefs(db);
      const results = await atomicWrite(db, [{
        sql: "DELETE FROM notes WHERE user_id = ? AND id = ?",
        binds: [uidOf(db), id],
      }], [
        before ? rowChangeDesc(actor, "notes", before, null, null, true) : null,
        { sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ? AND entity_id = ?", binds: [uidOf(db), "notes", id] },
      ]);
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      // 수동 고정 토글 전용. 표시 메타데이터라 version·updated_at은 올리지 않는다
      // (편집 중 자동 저장 충돌·수정날짜 변경 방지). 변경 기록은 남긴다.
      const raw = await parseJsonBody(request);
      const extra = Object.keys(raw || {}).filter((k) => !["pinned", "expected_version"].includes(k));
      if (typeof raw?.pinned !== "boolean" || extra.length)
        return json({ error: "고정 여부(pinned)만 true 또는 false로 보내 주세요." }, 400);
      const before = await fetchRowById(db, "notes", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      const pinnedAt = raw.pinned ? (before.pinned_at || new Date().toISOString()) : null;
      if ((before.pinned_at || null) === pinnedAt)
        return json({ ok: true, pinned: !!pinnedAt, pinned_at: pinnedAt,
          version: before.version ?? 1, item: before });
      const after = { ...before, pinned_at: pinnedAt };
      const binds = [pinnedAt, uidOf(db), id];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const results = await atomicWrite(db, [{
        sql: `UPDATE notes SET pinned_at = ? WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "notes", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, pinned: !!pinnedAt, pinned_at: pinnedAt,
        version: before.version ?? 1, item: after });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "notes", id);
      if (!before) return json({ error: "not found" }, 404);
      if (before.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      // 생략 필드는 유지한다. meta는 객체면 교체, 문자열이면 그대로, 명시적 null이면 비운다.
      let beforeMeta = null;
      try { beforeMeta = before.meta ? JSON.parse(before.meta) : null; } catch { beforeMeta = before.meta; }
      const b = {
        title: "title" in raw ? raw.title : before.title,
        date: "date" in raw ? raw.date : before.date,
        meta: "meta" in raw ? raw.meta : beforeMeta,
        body: "body" in raw ? raw.body : before.body,
      };
      const bad = validateNote(b, true);
      if (bad) return json({ error: bad }, 400);
      const metaVal = b.meta == null ? null
        : typeof b.meta === "string" ? b.meta : JSON.stringify(b.meta);
      const binds = [String(b.title).trim(), b.date || null, metaVal, b.body ?? null, uidOf(db), id];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const after = { ...before, title: String(b.title).trim(), date: b.date || null,
        meta: metaVal, body: b.body ?? null, version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE notes SET title = ?, date = ?, meta = ?, body = ?,
          version = version + 1, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "notes", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      if ((before.body ?? null) !== (after.body ?? null)) {
        await ensureFileRefs(db);
        await execBatch(db, fileRefSyncDescs(uidOf(db), "notes", id, after.body));
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
  }
  return null;
}

async function handleGlobalSearch(request, db, url) {
  if (request.method !== "GET") return null;
  const sq = (url.searchParams.get("q") || "").trim();
  if (!sq) return json({ results: [], total: 0, page: 1, per_page: 30 });
  const pat = likePat(sq);
  const pg = pageParams(url, 30, 100);
  // 전역 검색 종류 필터: 노트 kind 또는 expense (그 외 값은 전체)
  const rawKind = (url.searchParams.get("kind") || "").trim();
  const searchKind = NOTE_KINDS.has(rawKind) || rawKind === "expense" ? rawKind : "";
  // name_aliases 컬럼이 이미 존재한다고 가정하고 바로 검색한다 (누락 시 아래 폴백).
  // countRes 별도 쿼리를 제거하고 kindCounts에서 total을 산출, searchKind 지정 시 불필요한 UNION 분기를 생략한다.
  const rowsStmt = searchKind === "expense"
    ? db.prepare(
        `SELECT id, 'expense' AS kind, name AS title,
                substr(paid_at, 1, 10) AS date, NULL AS meta,
                NULL AS snippet, 'expense' AS type, amount, paid_at,
                category, method, name_aliases,
                (name LIKE ? ESCAPE '\\') AS title_match
         FROM expenses WHERE user_id = ?
           AND (name LIKE ? ESCAPE '\\' OR name_aliases LIKE ? ESCAPE '\\')
         ORDER BY title_match DESC, date DESC, id DESC
         LIMIT ? OFFSET ?`
      ).bind(pat, uidOf(db), pat, pat, pg.limit, pg.offset)
    : searchKind
      ? db.prepare(
          `SELECT id, kind, title, date, meta,
                  ${snippetSql("body")} AS snippet,
                  'note' AS type, NULL AS amount, NULL AS paid_at,
                  NULL AS category, NULL AS method, NULL AS name_aliases,
                  (title LIKE ? ESCAPE '\\') AS title_match
           FROM notes WHERE user_id = ? AND kind = ?
             AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                  OR meta LIKE ? ESCAPE '\\')
           ORDER BY title_match DESC, date DESC, id DESC
           LIMIT ? OFFSET ?`
        ).bind(sq, sq, pat, uidOf(db), searchKind, pat, pat, pat, pg.limit, pg.offset)
      : db.prepare(
          `SELECT * FROM (
             SELECT id, kind, title, date, meta,
                    ${snippetSql("body")} AS snippet,
                    'note' AS type, NULL AS amount, NULL AS paid_at,
                    NULL AS category, NULL AS method, NULL AS name_aliases,
                    (title LIKE ? ESCAPE '\\') AS title_match
             FROM notes WHERE user_id = ?
               AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                    OR meta LIKE ? ESCAPE '\\')
             UNION ALL
             SELECT id, 'expense' AS kind, name AS title,
                    substr(paid_at, 1, 10) AS date, NULL AS meta,
                    NULL AS snippet, 'expense' AS type, amount, paid_at,
                    category, method, name_aliases,
                    (name LIKE ? ESCAPE '\\') AS title_match
             FROM expenses WHERE user_id = ?
               AND (name LIKE ? ESCAPE '\\' OR name_aliases LIKE ? ESCAPE '\\')
           )
           ORDER BY title_match DESC, date DESC, id DESC
           LIMIT ? OFFSET ?`
        ).bind(sq, sq, pat, uidOf(db), pat, pat, pat,
          pat, uidOf(db), pat, pat, pg.limit, pg.offset);
  const [rows, kindCounts] = await Promise.all([
    rowsStmt.all().then((r) => r.results),
    // 종류 칩 건수: 현재 종류 필터와 무관하게 검색어 전체 기준
    db.prepare(
      `SELECT kind, COUNT(*) AS c FROM (
         SELECT kind FROM notes WHERE user_id = ?
           AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                OR meta LIKE ? ESCAPE '\\')
         UNION ALL
         SELECT 'expense' AS kind FROM expenses WHERE user_id = ?
           AND (name LIKE ? ESCAPE '\\' OR name_aliases LIKE ? ESCAPE '\\')
       ) GROUP BY kind ORDER BY c DESC, kind`
    ).bind(uidOf(db), pat, pat, pat, uidOf(db), pat, pat).all().then((r) => r.results),
  ]);
  const total = searchKind
    ? (kindCounts.find((k) => k.kind === searchKind)?.c ?? 0)
    : kindCounts.reduce((sum, k) => sum + k.c, 0);
  const results = rows.map((r) => {
    const { name_aliases, title_match, ...rest } = r;
    if (r.type !== "expense") return rest;
    let aliases = [];
    try { aliases = JSON.parse(name_aliases || "[]"); } catch { /* 별칭 파싱 실패 무시 */ }
    const q = sq.toLowerCase();
    const aliasHit = !String(r.title || "").toLowerCase().includes(q)
      ? aliases.find((a) => String(a).toLowerCase().includes(q)) : null;
    const parts = [
      aliasHit ? `이전 이름: ${aliasHit}` : "",
      String(r.paid_at || "").slice(11, 16),
      r.category || "", r.method || "",
      r.amount != null ? `${Number(r.amount).toLocaleString("ko-KR")}원` : "",
    ].filter(Boolean);
    return { ...rest, snippet: parts.join(" · ") };
  });
  return json({ results, total, page: pg.page, per_page: pg.per_page,
    kind: searchKind, kind_counts: kindCounts });
}

// ---- 자산관리 (assets) ----
// 계좌 잔액(assets) + 주식(holdings 자동 연동) +
// 가정값·목표·체크리스트·처방 메모(settings). 하드코딩 숫자는 시드 기본값뿐이고
// 화면 수치는 전부 DB 값에서 계산한다.

const ASSETS_DDL = `CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '기타',
  balance REAL NOT NULL DEFAULT 0,
  monthly REAL NOT NULL DEFAULT 0,
  base_date TEXT,
  maturity TEXT,
  memo TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;
const ASSET_SNAPSHOTS_DDL = `CREATE TABLE IF NOT EXISTS asset_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  total_krw REAL NOT NULL,
  cash_krw REAL NOT NULL,
  stock_krw REAL NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, date)
)`;

const ASSET_KINDS = new Set(["적금", "청약", "예금", "현금", "기타"]);
const ASSET_CASH_KINDS = new Set(["적금", "청약", "예금", "현금"]);

// 계좌 시드: 개인 데이터 하드코딩 금지 — 빈 목록이 기본, 실제 계좌는 DB(assets)가 정본
const ASSET_SEEDS = [];

// 가정값 기본값 (settings에 저장되면 그 값이 정본, 화면에서 편집 가능)
const ASSET_SETTING_DEFAULTS = {
  asset_goal_name: "",
  asset_goal_amount: 0,
  asset_goal_date: "",
  asset_salary: 0,
  asset_fixed_cost: 0,
  asset_isa_sp500_monthly: 0,
  asset_isa_world_monthly: 0,
  asset_sim_months: 36,
  asset_sim_stock_return: 0.07,
  asset_future_maturity_amount: 0,
  asset_free_rate_after_tax: 0,
  asset_cheongyak_rate: 0,
};

const ASSET_PRESCRIPTION_DEFAULTS = {};

const ASSET_CHECKLIST_DEFAULTS = [];

const assetsReadyByDb = new WeakSet();
function ensureAssets(db) {
  return ensureOnce(assetsReadyByDb, db, async () => {
      await db.prepare(ASSETS_DDL).run();
      await db.prepare(ASSET_SNAPSHOTS_DDL).run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_assets_user_sort ON assets(user_id, sort, id)").run();
      const seeded = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'assets_seeded'")
        .bind(uidOf(db)).first();
      if (!seeded) {
        const today = kstToday();
        for (const a of ASSET_SEEDS) {
          await db.prepare(
            `INSERT INTO assets (user_id, name, kind, balance, monthly, base_date, maturity, memo, sort)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(uidOf(db), a.name, a.kind, a.balance, a.monthly, today, a.maturity, a.memo, a.sort).run();
        }
        await db.prepare(
          "INSERT OR IGNORE INTO settings (user_id, key, value) VALUES (?, 'assets_seeded', '1')")
          .bind(uidOf(db)).run();
      }
      // 레지스트리에 자산 항목 등록 (없을 때만, 옛 이름 자산관리도 승계)
      await ensureRegistry(db);
      const reg = await db.prepare(
        "SELECT id, name, menu FROM registry WHERE user_id = ? AND menu IN ('자산', '자산관리')").bind(uidOf(db)).first();
      if (reg && (reg.menu !== "자산" || /^자산관리/.test(String(reg.name || "")))) {
        await db.prepare("UPDATE registry SET menu = '자산', name = '자산' WHERE user_id = ? AND id = ?")
          .bind(uidOf(db), reg.id).run();
      }
      if (!reg) {
        const now = new Date().toISOString();
        await db.prepare(
          `INSERT INTO registry (user_id, menu, name, data_desc, add_method, skill, schedule, status, created_at, updated_at, applied_at)
           VALUES (?, '자산', '자산', 'assets·asset_snapshots + holdings 총평가 연동 + settings 가정값',
                   '수동 수정 + 주식 자동 연동', NULL, NULL, 'applied', ?, ?, ?)`
        ).bind(uidOf(db), now, now, now).run();
      }
  });
}

function kstToday() {
  return new Date(Date.now() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

// base_date → date 사이 만(滿) 개월 수 (음수면 음수)
function fullMonthsBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  return months;
}

// 예상 현재 잔액 = 기록 잔액 + 경과 개월 × 월납입 (만기 이후 가산 중단, 이자 제외)
function assetEstBalance(a, today) {
  const cap = a.maturity && a.maturity < today ? a.maturity : today;
  const months = Math.max(0, fullMonthsBetween(a.base_date, cap));
  return Math.round((a.balance || 0) + months * (a.monthly || 0));
}

// 부호 있는 만 개월 수 (to가 과거면 음수, 양방향 대칭)
function signedMonthsBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  return toIso >= fromIso
    ? fullMonthsBetween(fromIso, toIso)
    : -fullMonthsBetween(toIso, fromIso);
}

// 특정 날짜의 계좌 잔액 역산 = 기록 잔액 + (기준일→그날) 개월 × 월납입 (이자 제외, 0 하한)
function assetBalanceAt(a, date) {
  const months = signedMonthsBetween(a.base_date, date);
  return Math.max(0, Math.round((a.balance || 0) + months * (a.monthly || 0)));
}

// 만기 예상액 = 기록 잔액 + 만기까지 월납입 합계 (납입 원금 기준, 이자·기여금 제외)
function assetMaturityEst(a) {
  if (!a.maturity) return null;
  const months = Math.max(0, fullMonthsBetween(a.base_date, a.maturity));
  return Math.round((a.balance || 0) + months * (a.monthly || 0));
}

function validateAsset(b) {
  if (!b || !String(b.name || "").trim()) return "계좌명을 입력해주세요.";
  if (!ASSET_KINDS.has(b.kind)) return "종류가 올바르지 않습니다.";
  for (const f of ["balance", "monthly"]) {
    if (b[f] !== null && b[f] !== undefined && b[f] !== ""
        && (!Number.isFinite(Number(b[f])) || Number(b[f]) < 0)) {
      return `${f === "balance" ? "잔액" : "월 납입액"}은 0 이상의 숫자여야 합니다.`;
    }
  }
  for (const f of ["base_date", "maturity"]) {
    if (b[f] && !isValidDateStr(b[f])) return "날짜 형식이 올바르지 않습니다.";
  }
  return null;
}

async function assetSettings(db) {
  const rows = (await db.prepare(
    "SELECT key, value FROM settings WHERE user_id = ? AND key LIKE 'asset_%'")
    .bind(uidOf(db)).all()).results;
  const stored = {};
  for (const r of rows) {
    if (r.key.startsWith("asset_ref_")) continue; // 제거된 옛 키
    try { stored[r.key] = JSON.parse(r.value); } catch { stored[r.key] = r.value; }
  }
  return {
    ...ASSET_SETTING_DEFAULTS,
    ...stored,
    asset_prescriptions: stored.asset_prescriptions || ASSET_PRESCRIPTION_DEFAULTS,
    asset_checklist: Array.isArray(stored.asset_checklist)
      ? stored.asset_checklist : ASSET_CHECKLIST_DEFAULTS,
  };
}

async function assetPayload(db) {
  const today = kstToday();
  const [assetRows, holdingsRes, latest, snapshotsRes, reportRows, settings] = await Promise.all([
    db.prepare("SELECT * FROM assets WHERE user_id = ? ORDER BY sort, id").bind(uidOf(db)).all()
      .then((r) => r.results),
    db.prepare("SELECT * FROM holdings WHERE user_id = ? AND qty > 0 ORDER BY eval_krw DESC")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare(
      "SELECT date, total_eval_krw FROM reports WHERE user_id = ? AND kind = '총수익률' ORDER BY date DESC LIMIT 1")
      .bind(uidOf(db)).first(),
    db.prepare(
      "SELECT date, total_krw, cash_krw, stock_krw FROM asset_snapshots WHERE user_id = ? ORDER BY date")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare(
      `SELECT date, total_eval_krw FROM reports
       WHERE user_id = ? AND kind = '총수익률' AND total_eval_krw IS NOT NULL ORDER BY date`)
      .bind(uidOf(db)).all().then((r) => r.results),
    assetSettings(db),
  ]);

  const assets = assetRows.map((a) => ({
    ...a,
    est_balance: assetEstBalance(a, today),
    maturity_est: assetMaturityEst(a),
  }));
  const stockTotal = Math.round(holdingsRes.reduce((s, h) => s + (h.eval_krw || 0), 0));
  const sgov = holdingsRes.find((h) => h.ticker === "SGOV" || String(h.name).includes("SGOV"));
  const cashTotal = assets
    .filter((a) => ASSET_CASH_KINDS.has(a.kind))
    .reduce((s, a) => s + a.est_balance, 0);
  const otherTotal = assets
    .filter((a) => !ASSET_CASH_KINDS.has(a.kind))
    .reduce((s, a) => s + a.est_balance, 0);
  const byKind = { "주식": stockTotal };
  for (const a of assets) byKind[a.kind] = (byKind[a.kind] || 0) + a.est_balance;
  const netWorth = stockTotal + cashTotal + otherTotal;

  // 순자산 추이 재구성: 주식 리포트(총수익률) 날짜별 총평가
  // + 그날 기준 계좌 잔액 역산(월 납입 기준, 이자 제외).
  // 스냅샷 실측이 있는 날짜는 실측 우선, 마지막 점은 오늘 현재값.
  const historyByDate = new Map();
  for (const r of reportRows) {
    const stock = Math.round(r.total_eval_krw);
    const cash = assetRows.reduce((s, a) => s + assetBalanceAt(a, r.date), 0);
    historyByDate.set(r.date, {
      date: r.date, stock_krw: stock, cash_krw: cash, total_krw: stock + cash,
    });
  }
  for (const snap of snapshotsRes) {
    historyByDate.set(snap.date, {
      date: snap.date,
      stock_krw: Math.round(snap.stock_krw),
      cash_krw: Math.round(snap.total_krw - snap.stock_krw),
      total_krw: Math.round(snap.total_krw),
    });
  }
  historyByDate.set(today, {
    date: today, stock_krw: stockTotal,
    cash_krw: cashTotal + otherTotal, total_krw: netWorth,
  });
  const history = [...historyByDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  return {
    today,
    assets,
    holdings: holdingsRes,
    stock: {
      total_eval_krw: stockTotal,
      holdings_count: holdingsRes.length,
      sgov_eval_krw: sgov ? Math.round(sgov.eval_krw || 0) : 0,
      latest_report_date: latest?.date ?? null,
    },
    totals: {
      net_worth: netWorth,
      cash: cashTotal,
      other: otherTotal,
      monthly_total: assets.reduce((s, a) => s + (a.monthly || 0), 0),
      by_kind: byKind,
    },
    settings,
    snapshots: snapshotsRes,
    history,
  };
}

// 오늘 날짜 스냅샷 upsert (잔액 변경·수동 기록 시)
async function recordAssetSnapshot(db) {
  const p = await assetPayload(db);
  await db.prepare(
    `INSERT INTO asset_snapshots (user_id, date, total_krw, cash_krw, stock_krw, detail_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET
       total_krw = excluded.total_krw, cash_krw = excluded.cash_krw,
       stock_krw = excluded.stock_krw, detail_json = excluded.detail_json`
  ).bind(
    uidOf(db), p.today, p.totals.net_worth, p.totals.cash, p.stock.total_eval_krw,
    JSON.stringify({ by_kind: p.totals.by_kind })
  ).run();
  return p;
}

async function handleAssets(request, db, segs, actor) {
  // ensure(테이블 생성·레지스트리 등록) 실패가 조회까지 막지 않게 한다.
  // 운영 DB에는 테이블이 이미 있어 DDL 일시 오류 시에도 조회는 가능하다.
  if (request.method !== "GET") {
    await Promise.all([ensureVersionColumns(db), ensureAssets(db)]);
  } else {
    try { await ensureAssets(db); }
    catch (e) { console.error("[assets] ensure failed", e); }
  }

  if (request.method === "GET" && segs.length === 1) {
    try {
      return json(await assetPayload(db));
    } catch (e) {
      // D1 일시 오류 대비 1회 재시도
      console.error("[assets] payload failed, retrying", e);
      return json(await assetPayload(db));
    }
  }
  if (request.method === "POST" && segs.length === 2 && segs[1] === "snapshot") {
    const p = await recordAssetSnapshot(db);
    return json({ ok: true, date: p.today, total_krw: p.totals.net_worth });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateAsset(b);
    if (bad) return json({ error: bad }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) {
      const item = await fetchRowById(db, "assets", Number(dup.entity_id));
      return json({ ok: true, id: Number(dup.entity_id), item, duplicate: true });
    }
    const created = { id: null, user_id: uidOf(db), name: String(b.name).trim(), kind: b.kind,
      balance: numOrNull(b.balance) ?? 0, monthly: numOrNull(b.monthly) ?? 0,
      base_date: b.base_date || kstToday(), maturity: b.maturity || null,
      memo: b.memo || null, sort: numOrNull(b.sort) ?? 99, version: 1 };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO assets (user_id, name, kind, balance, monthly, base_date, maturity, memo, sort)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      binds: [uidOf(db), created.name, created.kind, created.balance,
        created.monthly, created.base_date, created.maturity, created.memo, created.sort],
    }], [
      rowChangeDesc(actor, "assets", null, created, null, false, true),
      idempotencyDesc(idemKey, "assets", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    created.id = rowId;
    await recordAssetSnapshot(db);
    return json({ ok: true, id: rowId, item: created });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "assets", id);
      if (!before) return json({ error: "not found" }, 404);
      await atomicWrite(db, [{
        sql: "DELETE FROM assets WHERE user_id = ? AND id = ?", binds: [uidOf(db), id],
      }], [rowChangeDesc(actor, "assets", before, null, null, true)]);
      await recordAssetSnapshot(db);
      return json({ ok: true });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "assets", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      const b = {};
      for (const f of ["name", "kind", "balance", "monthly", "base_date", "maturity", "memo", "sort"]) {
        b[f] = f in raw ? raw[f] : before[f];
      }
      const bad = validateAsset(b);
      if (bad) return json({ error: bad }, 400);
      const binds = [
        String(b.name).trim(), b.kind, numOrNull(b.balance) ?? 0, numOrNull(b.monthly) ?? 0,
        b.base_date || before.base_date || kstToday(), b.maturity || null,
        b.memo || null, numOrNull(b.sort) ?? before.sort ?? 99, uidOf(db), id,
      ];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const after = { ...before, name: String(b.name).trim(), kind: b.kind,
        balance: numOrNull(b.balance) ?? 0, monthly: numOrNull(b.monthly) ?? 0,
        base_date: b.base_date || before.base_date || kstToday(),
        maturity: b.maturity || null, memo: b.memo || null,
        sort: numOrNull(b.sort) ?? before.sort ?? 99,
        version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE assets SET name = ?, kind = ?, balance = ?, monthly = ?, base_date = ?,
           maturity = ?, memo = ?, sort = ?, version = version + 1, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "assets", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      await recordAssetSnapshot(db);
      return json({ ok: true, item: after, version: after.version });
    }
  }
  return null;
}

// ---- Settings ----

// 설정 키 정본 목록 (RULES.md). 범용 settings API는 아래 키만 쓴다.
// 전용 API·서버 내부 키는 범용 API로 조회·변경·삭제할 수 없다 (우회 차단).
const PROTECTED_SETTING_KEYS = new Set([
  "session_version", "assets_seeded", "workout_plan", "weather_places", "news_stocks", "file_refs_backfilled", "workout_logs_migrated",
  "name_lock_backfilled", "name_alias_backfilled", "field_locks_backfilled", "note_columns", "condition_reset_at",
]);
const isPlainObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const numIn = (v, lo, hi) => Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi;
const SETTING_VALIDATORS = {
  theme: (v) => ["system", "light", "dark"].includes(v) || "테마 값이 올바르지 않습니다.",
  layout: (v) => isPlainObj(v) || "카드 배치 값이 올바르지 않습니다.",
  fx_card_mode: (v) => ["current", "avg"].includes(v) || "환율 카드 표시 값이 올바르지 않습니다.",
  fx_callout: (v) => isPlainObj(v) || "환율 안내 값이 올바르지 않습니다.",
  cal_view: (v) => ["calendar", "kanban"].includes(v) || "일정 보기 값이 올바르지 않습니다.",
  month_budget: (v) => numIn(v, 0, 1e12) || "월 예산은 0 이상 숫자여야 합니다.",
  sync_blocks: (v) => isPlainObj(v) && Object.values(v).every((x) => typeof x === "string")
    || "동기화 블록 값이 올바르지 않습니다.",
  target_weights: (v) => isPlainObj(v) && Object.keys(v).length > 0
    && Object.values(v).every((x) => numIn(x, 0, 1))
    || "목표비중은 종목명→0~1 숫자 객체여야 합니다.",
  ts_notes: (v) => isPlainObj(v) && Object.values(v).every((x) => typeof x === "string")
    || "최근조언 값이 올바르지 않습니다.",
  pages_usage: (v) => isPlainObj(v) || "Pages 사용량 값이 올바르지 않습니다.",
  asset_goal_name: (v) => typeof v === "string" && v.length <= 100 || "자산 목표명이 올바르지 않습니다.",
  asset_goal_amount: (v) => numIn(v, 0, 1e14) || "자산 목표액이 올바르지 않습니다.",
  asset_goal_date: (v) => v === "" || isValidDateStr(v || "") || "자산 목표일 형식이 올바르지 않습니다.",
  asset_salary: (v) => numIn(v, 0, 1e12) || "월급 값이 올바르지 않습니다.",
  asset_fixed_cost: (v) => numIn(v, 0, 1e12) || "고정비 값이 올바르지 않습니다.",
  asset_isa_sp500_monthly: (v) => numIn(v, 0, 1e12) || "ISA 적립액이 올바르지 않습니다.",
  asset_isa_world_monthly: (v) => numIn(v, 0, 1e12) || "ISA 적립액이 올바르지 않습니다.",
  asset_sim_months: (v) => Number.isInteger(Number(v)) && numIn(v, 1, 600) || "시뮬레이션 개월이 올바르지 않습니다.",
  asset_sim_stock_return: (v) => numIn(v, -1, 2) || "주식 연수익률이 올바르지 않습니다.",
  asset_future_maturity_amount: (v) => numIn(v, 0, 1e14) || "만기 수령액이 올바르지 않습니다.",
  asset_free_rate_after_tax: (v) => numIn(v, -1, 2) || "금리 값이 올바르지 않습니다.",
  asset_cheongyak_rate: (v) => numIn(v, -1, 2) || "금리 값이 올바르지 않습니다.",
  asset_prescriptions: (v) => isPlainObj(v) || "처방 메모 값이 올바르지 않습니다.",
  asset_checklist: (v) => Array.isArray(v) && v.length <= 200 || "체크리스트 값이 올바르지 않습니다.",
};
function validateSetting(key, value) {
  if (PROTECTED_SETTING_KEYS.has(key)) return { status: 403, error: "전용 경로로만 변경할 수 있는 설정입니다." };
  const fn = SETTING_VALIDATORS[key];
  if (!fn) return { status: 400, error: `허용되지 않은 설정 키입니다: ${key}` };
  const r = fn(value);
  return r === true ? null : { status: 400, error: String(r) };
}

async function handleSettings(request, db, segs, actor) {
  if (segs[1] && PROTECTED_SETTING_KEYS.has(segs[1])) {
    return json({ error: "전용 경로로만 변경할 수 있는 설정입니다." }, 403);
  }
  if (request.method === "GET" && segs.length === 1) {
    const rows = (await db.prepare("SELECT key, value FROM settings WHERE user_id = ?")
      .bind(uidOf(db)).all()).results;
    const settings = {};
    for (const r of rows) {
      if (PROTECTED_SETTING_KEYS.has(r.key)) continue;
      try { settings[r.key] = JSON.parse(r.value); } catch { settings[r.key] = r.value; }
    }
    return json({ settings });
  }
  if (request.method === "PUT" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (!isPlainObj(b) || !Object.keys(b).length) {
      return json({ error: "설정 객체가 필요합니다." }, 400);
    }
    const entries = Object.entries(b);
    // 전부 검증한 뒤에만 쓴다 (일부만 반영되는 부분 실패 방지)
    for (const [k, v] of entries) {
      if (!SETTING_KEY_RE.test(k)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
      const bad = validateSetting(k, v);
      if (bad) return json({ error: bad.error }, bad.status);
    }
    const keys = entries.map(([k]) => k);
    const existingRows = (await db.prepare(
      `SELECT key, value FROM settings WHERE user_id = ? AND key IN (${keys.map(() => "?").join(",")})`
    ).bind(uidOf(db), ...keys).all()).results;
    const beforeByKey = new Map(existingRows.map((r) => [r.key, r]));
    const writeDescs = [];
    const historyDescs = [];
    for (const [k, v] of entries) {
      const before = beforeByKey.get(k) || null;
      writeDescs.push({
        sql: `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
         ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
        binds: [uidOf(db), k, JSON.stringify(v)],
      });
      historyDescs.push(rowChangeDesc(actor, "settings", before,
        { key: k, value: JSON.stringify(v) }, k === "layout" ? "배치" : null, false, false, uidOf(db)));
    }
    await atomicWrite(db, writeDescs, historyDescs);
    return json({ ok: true, keys: entries.map(([k]) => k) });
  }
  if (request.method === "PUT" && segs.length === 2) {
    const key = segs[1];
    if (!SETTING_KEY_RE.test(key)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
    const b = await parseJsonBody(request);
    if (b.value === undefined || b.value === null) return json({ error: "설정 값(value)이 필요합니다." }, 400);
    const bad = validateSetting(key, b.value);
    if (bad) return json({ error: bad.error }, bad.status);
    const before = await db.prepare(
      "SELECT key, value FROM settings WHERE user_id = ? AND key = ?").bind(uidOf(db), key).first();
    await atomicWrite(db, [{
      sql: `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
      binds: [uidOf(db), key, JSON.stringify(b.value)],
    }], [rowChangeDesc(actor, "settings", before,
      { key, value: JSON.stringify(b.value) }, key === "layout" ? "배치" : null, false, false, uidOf(db))]);
    return json({ ok: true });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const key = segs[1];
    if (!SETTING_KEY_RE.test(key)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
    if (!SETTING_VALIDATORS[key]) return json({ error: `허용되지 않은 설정 키입니다: ${key}` }, 400);
    const before = await db.prepare(
      "SELECT key, value FROM settings WHERE user_id = ? AND key = ?").bind(uidOf(db), key).first();
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM settings WHERE user_id = ? AND key = ?",
      binds: [uidOf(db), key],
    }], [before ? rowChangeDesc(actor, "settings", before, null,
        key === "layout" ? "배치 초기화" : null, true, false, uidOf(db)) : null]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  return null;
}

// ---- 운동 기록 (세트별 무게·횟수·실패지점·완료) ----
const WORKOUT_DDL = `CREATE TABLE IF NOT EXISTS workout_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  exercise TEXT NOT NULL,
  exercise_id TEXT,
  set_no INTEGER NOT NULL,
  weight REAL,
  reps INTEGER,
  to_failure INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, date, exercise, set_no)
)`;
// 종목별 근육 타깃 비율 정본 (scripts/seed_exercise_targets.py로 적재)
const EXERCISE_TARGETS_DDL = `CREATE TABLE IF NOT EXISTS exercise_muscle_targets (
  id INTEGER PRIMARY KEY,
  exercise TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  targets TEXT NOT NULL,
  source_version TEXT,
  updated_at TEXT NOT NULL
)`;
const EXERCISE_ALIASES_DDL = `CREATE TABLE IF NOT EXISTS exercise_target_aliases (
  alias TEXT PRIMARY KEY,
  exercise TEXT NOT NULL
)`;
const workoutReadyByDb = new WeakSet();
function ensureWorkouts(db) {
  return ensureOnce(workoutReadyByDb, db, async () => {
      const baseDdls = [
        { sql: WORKOUT_DDL, binds: [] },
        { sql: EXERCISE_TARGETS_DDL, binds: [] },
        { sql: EXERCISE_ALIASES_DDL, binds: [] },
        { sql: "CREATE INDEX IF NOT EXISTS idx_workout_logs_user_date ON workout_logs(user_id, date)", binds: [] },
      ];
      const exIdIdxSql = `CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_logs_user_date_exid_set
         ON workout_logs(user_id, date, exercise_id, set_no) WHERE exercise_id IS NOT NULL`;
      // 최신 DB는 DDL·인덱스 5개를 1회 batch 왕복으로 끝내고, exercise_id 열이 없는 구 DB만 ALTER 후 인덱스를 만든다.
      try {
        await execBatch(db, [...baseDdls, { sql: exIdIdxSql, binds: [] }]);
      } catch {
        await execBatch(db, baseDdls);
        try {
          await db.prepare("ALTER TABLE workout_logs ADD COLUMN exercise_id TEXT").run();
        } catch { /* 이미 있음 */ }
        await db.prepare(exIdIdxSql).run();
      }
      const uid = uidOf(db);
      const migrated = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'workout_logs_migrated'"
      ).bind(uid).first().catch(() => null);
      if (migrated?.value !== "1") {
        // 횟수가 0이거나 비어 있는 세트는 기록이 아니다 — 사용자별 1회 정리
        await db.prepare(
          "DELETE FROM workout_logs WHERE user_id = ? AND (reps IS NULL OR reps <= 0)"
        ).bind(uid).run();
        const targetCount = (await db.prepare(
          "SELECT COUNT(*) AS c FROM exercise_muscle_targets").first())?.c || 0;
        if (targetCount > 0) {
          await execBatch(db, [
            {
              sql: `UPDATE workout_logs SET exercise_id = 'db:' || (
                      SELECT id FROM exercise_muscle_targets
                      WHERE exercise = workout_logs.exercise)
                    WHERE user_id = ? AND exercise_id IS NULL AND EXISTS (
                      SELECT 1 FROM exercise_muscle_targets
                      WHERE exercise = workout_logs.exercise)`,
              binds: [uid],
            },
            {
              sql: `UPDATE workout_logs SET exercise_id = 'db:' || (
                      SELECT t.id FROM exercise_target_aliases a
                      JOIN exercise_muscle_targets t ON t.exercise = a.exercise
                      WHERE a.alias = workout_logs.exercise)
                    WHERE user_id = ? AND exercise_id IS NULL AND EXISTS (
                      SELECT 1 FROM exercise_target_aliases a
                      JOIN exercise_muscle_targets t ON t.exercise = a.exercise
                      WHERE a.alias = workout_logs.exercise)`,
              binds: [uid],
            },
            {
              sql: "UPDATE workout_logs SET exercise_id = 'custom:' || exercise WHERE user_id = ? AND exercise_id IS NULL",
              binds: [uid],
            },
          ]);
        }
        await db.prepare(
          `INSERT INTO settings (user_id, key, value) VALUES (?, 'workout_logs_migrated', '1')
           ON CONFLICT(user_id, key) DO UPDATE SET value = '1'`
        ).bind(uid).run().catch(() => {});
      }
  });
}

const WORKOUT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
async function handleWorkouts(request, env, db, url, segs, actor) {
  // 운동 기록은 로그인 세션 전용 (API 토큰 화이트리스트에도 없음)
  if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
  await ensureWorkouts(db);
  // 종목 타깃 비율: 종목명과 별칭(루틴 표기) 모두 같은 비율로 내려준다 (2개 SELECT 병렬 실행)
  if (segs.length === 2 && segs[1] === "targets" && request.method === "GET") {
    const [targetRes, aliasRes] = await Promise.all([
      db.prepare("SELECT id, exercise, status, targets FROM exercise_muscle_targets ORDER BY id").all(),
      db.prepare("SELECT alias, exercise FROM exercise_target_aliases").all(),
    ]);
    const rows = targetRes.results || [];
    const aliases = aliasRes.results || [];
    const targets = {};
    const status = {};
    const ids = {};
    let mapped = 0;
    for (const row of rows) {
      status[row.exercise] = row.status;
      ids[row.exercise] = row.id;
      if (row.status === "mapped") mapped += 1;
      try {
        targets[row.exercise] = JSON.parse(row.targets)
          .map((t) => [t.muscle, t.percentage]);
      } catch { targets[row.exercise] = []; }
    }
    const aliasMap = {};
    for (const a of aliases) {
      aliasMap[a.alias] = a.exercise;
      if (targets[a.exercise]) targets[a.alias] = targets[a.exercise];
      if (ids[a.exercise] != null) ids[a.alias] = ids[a.exercise];
    }
    return json({
      count: rows.length,
      mapped,
      excluded: rows.length - mapped,
      targets, aliases: aliasMap, status, ids,
    });
  }
  // 루틴 설정: 휴식 여부·순서 이동(offset)·DAY별 추가 종목. settings.workout_plan이 정본.
  if (segs.length === 2 && segs[1] === "plan") {
    if (request.method === "GET") {
      const row = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'workout_plan'"
      ).bind(uidOf(db)).first();
      let plan = { rest: true, restDow: 1, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {},
        cycleDays: 6, dayTitles: ["푸시", "풀", "하체", "푸시", "풀", "하체·복근"],
        name: "푸시풀하체", activeRoutineId: "routine-1",
        routines: [{ id: "routine-1", name: "푸시풀하체", rest: true, restDow: 1, restDows: [1],
          offset: 0, extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {}, cycleDays: 6,
          dayTitles: ["푸시", "풀", "하체", "푸시", "풀", "하체·복근"] }],
        bodyWeightKg: null, skeletalMuscleKg: null,
        bodyWeightHistory: [], skeletalMuscleHistory: [], dailyExtra: {} };
      if (row) { try { plan = { ...plan, ...JSON.parse(row.value) }; } catch { /* 기본값 유지 */ } }
      return json({ plan });
    }
    if (request.method === "PUT") {
      const b = await parseJsonBody(request);
      const parseExtraItem = (item, { defaultTarget = "10~12", allowInsertAt = false } = {}) => {
        const name = String(item?.name || "").trim();
        const sets = Number(item?.sets);
        const target = item?.target == null ? defaultTarget : String(item.target).trim();
        if (!name || name.length > 80) throw new HttpError(400, "운동 이름이 올바르지 않습니다.");
        if (!Number.isInteger(sets) || sets < 0 || sets > 10) {
          throw new HttpError(400, "세트 수가 올바르지 않습니다.");
        }
        if (target.length > 20) throw new HttpError(400, "목표 횟수가 올바르지 않습니다.");
        let muscles;
        if (item?.muscles != null) {
          if (!Array.isArray(item.muscles) || item.muscles.length > 12) {
            throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
          }
          muscles = item.muscles.map((m) => {
            const part = String(Array.isArray(m) ? m[0] : "").trim();
            const pct = Number(Array.isArray(m) ? m[1] : NaN);
            if (!part || part.length > 40 || !Number.isFinite(pct) || pct < 0 || pct > 100) {
              throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
            }
            return [part, pct];
          });
          // 빈 배열은 DB에 없는 종목(피로도 제외)을 뜻한다
          if (muscles.length && muscles.reduce((sum, [, pct]) => sum + pct, 0) !== 100) {
            throw new HttpError(400, "자극 비율 합계는 100%여야 합니다.");
          }
        }
        const exId = item?.id == null ? null : String(item.id).trim();
        if (exId != null && !/^(db:\d+|custom:[^\s]{1,80})$/.test(exId)) {
          throw new HttpError(400, "종목 ID 형식이 올바르지 않습니다.");
        }
        let insertAt;
        if (allowInsertAt && item?.insertAt != null) {
          const idx = Number(item.insertAt);
          if (!Number.isInteger(idx) || idx < 0 || idx > 40) {
            throw new HttpError(400, "오늘 추가 종목 위치가 올바르지 않습니다.");
          }
          insertAt = idx;
        }
        return { name, sets, target, ...(exId ? { id: exId } : {}),
          ...(muscles ? { muscles } : {}),
          ...(insertAt !== undefined ? { insertAt } : {}) };
      };
      // 루틴 하나 = 일주일 사이클(휴식일·할당·DAY별 패턴). routines 목록 전체를
      // 검증해 저장하고, 최상위 필드는 현재 루틴 복사본으로 유지한다.
      const parseRoutine = (src) => {
      // 휴식 요일은 최대 4개(restDows)가 정본이고 restDow는 첫 휴식 요일만
      // 담은 구버전 호환 필드다. offset은 운동 할당 회전만 뜻한다.
      // 구버전 클라이언트(restDows·restDow 없음)는 offset이 휴식일까지
      // 밀던 값이라 휴식 요일로 환산하고 offset은 0으로 정규화한다.
      let restDows = null;
      if (src?.restDows != null) {
        if (!Array.isArray(src.restDows) || src.restDows.length > 4) {
          throw new HttpError(400, "휴식일은 최대 4일까지 지정할 수 있습니다.");
        }
        restDows = src.restDows.map((d) => Number(d));
        if (restDows.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
          || new Set(restDows).size !== restDows.length) {
          throw new HttpError(400, "휴식 요일 값이 올바르지 않습니다.");
        }
        if (src?.rest === false && restDows.length) {
          throw new HttpError(400, "휴식 요일 값이 올바르지 않습니다.");
        }
        // 월~일 순서로 정렬해 저장한다
        restDows.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      } else if (src?.rest === false) {
        restDows = [];
      } else if (src?.restDow != null) {
        const restDow = Number(src.restDow);
        if (!Number.isInteger(restDow) || restDow < 0 || restDow > 6) {
          throw new HttpError(400, "휴식 요일 값이 올바르지 않습니다.");
        }
        restDows = [restDow];
      }
      const offset = Number(src?.offset);
      if (!Number.isInteger(offset) || offset < -366 || offset > 366) {
        throw new HttpError(400, "순서 이동 값이 올바르지 않습니다.");
      }
      // 루틴별 DAY 사이클 길이(2~7, 기존 6 유지·빈 루틴 기본 2)와 DAY 제목.
      const cycleDays = src?.cycleDays == null ? 6 : Number(src.cycleDays);
      if (!Number.isInteger(cycleDays) || cycleDays < 2 || cycleDays > 7) {
        throw new HttpError(400, "루틴 사이클 길이가 올바르지 않습니다.");
      }
      const DEFAULT_DAY_TITLES = ["푸시", "풀", "하체", "푸시", "풀", "하체·복근", "DAY 7"];
      if (src?.dayTitles != null && (!Array.isArray(src.dayTitles) || src.dayTitles.length > 7
        || src.dayTitles.some((t) => typeof t !== "string" || t.trim().length > 20))) {
        throw new HttpError(400, "DAY 제목 형식이 올바르지 않습니다.");
      }
      const dayTitles = Array.from({ length: cycleDays }, (_, i) =>
        String(src?.dayTitles?.[i] ?? "").trim() || DEFAULT_DAY_TITLES[i] || `DAY ${i + 1}`);
      // 순서 밀기·당기기 이력: [{ from: 'YYYY-MM-DD', delta: number }] (해당 날짜 이상에만 누적 적용)
      let shiftHistory = [];
      if (src?.shiftHistory != null) {
        if (!Array.isArray(src.shiftHistory) || src.shiftHistory.length > 200) {
          throw new HttpError(400, "순서 이동 이력 형식이 올바르지 않습니다.");
        }
        const byDate = new Map();
        for (const item of src.shiftHistory) {
          const from = String(item?.from || "").trim();
          const delta = Number(item?.delta);
          if (!isValidDateStr(from) || !Number.isInteger(delta) || delta < -366 || delta > 366) {
            throw new HttpError(400, "순서 이동 이력 값이 올바르지 않습니다.");
          }
          const sum = (byDate.get(from) || 0) + delta;
          if (sum < -366 || sum > 366) throw new HttpError(400, "순서 이동 이력 값이 올바르지 않습니다.");
          if (sum === 0) byDate.delete(from);
          else byDate.set(from, sum);
        }
        shiftHistory = [...byDate.entries()]
          .sort((a, c) => a[0].localeCompare(c[0]))
          .map(([from, delta]) => ({ from, delta }));
      }
      const extraIn = src?.extra && typeof src.extra === "object" && !Array.isArray(src.extra) ? src.extra : {};
      const extra = {};
      for (const [dayKey, list] of Object.entries(extraIn)) {
        if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !Array.isArray(list) || list.length > 20) {
          throw new HttpError(400, "추가 종목 형식이 올바르지 않습니다.");
        }
        extra[dayKey] = list.map((item) => parseExtraItem(item, { defaultTarget: "10~12" }));
      }
      // 기본 종목 세트 수 조정: sets[DAY][종목명] = 0~10 (0이면 종목 삭제)
      const setsIn = src?.sets && typeof src.sets === "object" && !Array.isArray(src.sets) ? src.sets : {};
      const sets = {};
      for (const [dayKey, map] of Object.entries(setsIn)) {
        if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
          || Object.keys(map).length > 30) {
          throw new HttpError(400, "세트 수 조정 형식이 올바르지 않습니다.");
        }
        sets[dayKey] = {};
        for (const [name, value] of Object.entries(map)) {
          const count = Number(value);
          if (!name.trim() || name.length > 80 || !Number.isInteger(count) || count < 0 || count > 10) {
            throw new HttpError(400, "세트 수 조정 값이 올바르지 않습니다.");
          }
          sets[dayKey][name] = count;
        }
      }
      // 종목 교체: replace[DAY][원래 종목명] = { name, target?, muscles? } (순서·세트 유지)
      const replaceIn = src?.replace && typeof src.replace === "object" && !Array.isArray(src.replace) ? src.replace : {};
      const replace = {};
      for (const [dayKey, map] of Object.entries(replaceIn)) {
        if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
          || Object.keys(map).length > 20) {
          throw new HttpError(400, "종목 교체 형식이 올바르지 않습니다.");
        }
        replace[dayKey] = {};
        for (const [origName, item] of Object.entries(map)) {
          const name = String(item?.name || "").trim();
          const target = item?.target == null ? "10~12" : String(item.target).trim();
          if (!origName.trim() || origName.length > 80 || !name || name.length > 80) {
            throw new HttpError(400, "운동 이름이 올바르지 않습니다.");
          }
          if (target.length > 20) throw new HttpError(400, "목표 횟수가 올바르지 않습니다.");
          let muscles;
          if (item?.muscles != null) {
            if (!Array.isArray(item.muscles) || item.muscles.length > 12) {
              throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
            }
            muscles = item.muscles.map((m) => {
              const part = String(Array.isArray(m) ? m[0] : "").trim();
              const pct = Number(Array.isArray(m) ? m[1] : NaN);
              if (!part || part.length > 40 || !Number.isFinite(pct) || pct < 0 || pct > 100) {
                throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
              }
              return [part, pct];
            });
            // 빈 배열은 DB에 없는 종목(피로도 제외)을 뜻한다
            if (muscles.length && muscles.reduce((sum, [, pct]) => sum + pct, 0) !== 100) {
              throw new HttpError(400, "자극 비율 합계는 100%여야 합니다.");
            }
          }
          const exId = item?.id == null ? null : String(item.id).trim();
          if (exId != null && !/^(db:\d+|custom:[^\s]{1,80})$/.test(exId)) {
            throw new HttpError(400, "종목 ID 형식이 올바르지 않습니다.");
          }
          replace[dayKey][origName] = { name, target, ...(exId ? { id: exId } : {}),
            ...(muscles ? { muscles } : {}) };
        }
      }
      // 목표 횟수 조정: targets[DAY][종목키] = 목표 횟수 (빈 문자열 = 목표 없음, 그대로 저장)
      const targetsIn = src?.targets && typeof src.targets === "object" && !Array.isArray(src.targets) ? src.targets : {};
      const targets = {};
      for (const [dayKey, map] of Object.entries(targetsIn)) {
        if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
          || Object.keys(map).length > 30) {
          throw new HttpError(400, "목표 횟수 형식이 올바르지 않습니다.");
        }
        targets[dayKey] = {};
        for (const [name, value] of Object.entries(map)) {
          const goal = value == null ? "" : String(value).trim();
          if (!name.trim() || name.length > 80 || goal.length > 20) {
            throw new HttpError(400, "목표 횟수 값이 올바르지 않습니다.");
          }
          targets[dayKey][name] = goal;
        }
      }
      // 목표 무게 조정: weights[DAY][종목키] = [number|null, ...] (세트별, 0~1000kg, 빈 배열/끝 null 정리)
      const weightsIn = src?.weights && typeof src.weights === "object" && !Array.isArray(src.weights) ? src.weights : {};
      const weights = {};
      for (const [dayKey, map] of Object.entries(weightsIn)) {
        if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
          || Object.keys(map).length > 30) {
          throw new HttpError(400, "무게 설정 형식이 올바르지 않습니다.");
        }
        const dayWeights = {};
        for (const [name, raw] of Object.entries(map)) {
          if (!name.trim() || name.length > 80) {
            throw new HttpError(400, "무게 설정 값이 올바르지 않습니다.");
          }
          const list = Array.isArray(raw) ? raw : (raw == null || raw === "" ? [] : [raw]);
          if (list.length > 10) {
            throw new HttpError(400, "무게 설정 값이 올바르지 않습니다.");
          }
          const arr = list.map((v) => {
            if (v == null || v === "") return null;
            const num = Number(v);
            if (!Number.isFinite(num) || num < 0 || num > 1000) {
              throw new HttpError(400, "무게 설정 값이 올바르지 않습니다.");
            }
            return Math.round(num * 100) / 100;
          });
          while (arr.length && arr[arr.length - 1] == null) arr.pop();
          if (arr.length) dayWeights[name] = arr;
        }
        if (Object.keys(dayWeights).length) weights[dayKey] = dayWeights;
      }
      // 종목 순서: order[DAY] = 종목 키 배열 (카드 사이 추가 위치)
      const orderIn = src?.order && typeof src.order === "object" && !Array.isArray(src.order) ? src.order : {};
      const order = {};
      for (const [dayKey, list] of Object.entries(orderIn)) {
        if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !Array.isArray(list) || list.length > 40) {
          throw new HttpError(400, "종목 순서 형식이 올바르지 않습니다.");
        }
        order[dayKey] = list.map((k) => String(k || "").trim());
        if (order[dayKey].some((k) => !k || k.length > 80)
          || new Set(order[dayKey]).size !== order[dayKey].length) {
          throw new HttpError(400, "종목 순서 값이 올바르지 않습니다.");
        }
      }
      const legacy = restDows == null;
      if (legacy) restDows = [((1 + offset) % 7 + 7) % 7];
      return { rest: restDows.length > 0, restDow: restDows[0] ?? null, restDows,
        offset: legacy ? 0 : offset, shiftHistory, extra, sets, replace, targets, weights, order,
        blank: !!src?.blank, cycleDays, dayTitles };
      };
      const routineName = (v) => {
        const name = String(v || "").trim();
        if (!name || name.length > 40) throw new HttpError(400, "루틴 이름이 올바르지 않습니다.");
        return name;
      };
      let routines; let activeRoutineId; let name; let fields;
      if (b.routines != null) {
        if (!Array.isArray(b.routines) || b.routines.length > 20) {
          throw new HttpError(400, "루틴 목록 형식이 올바르지 않습니다.");
        }
        if (b.routines.length === 0) {
          // 마지막 루틴까지 삭제한 상태. 종목·횟수가 없어도 그대로 저장한다.
          if (b.activeRoutineId != null && b.activeRoutineId !== "") {
            throw new HttpError(400, "현재 루틴을 찾을 수 없습니다.");
          }
          routines = []; activeRoutineId = null; name = "";
          fields = parseRoutine({ rest: true, restDows: [1], offset: 0 });
        } else {
        routines = b.routines.map((r) => {
          const id = String(r?.id || "").trim();
          if (!/^[A-Za-z0-9-]{1,80}$/.test(id)) {
            throw new HttpError(400, "루틴 ID 형식이 올바르지 않습니다.");
          }
          return { id, name: routineName(r?.name), ...parseRoutine(r) };
        });
        if (new Set(routines.map((r) => r.id)).size !== routines.length) {
          throw new HttpError(400, "루틴 ID가 중복됩니다.");
        }
        const active = routines.find((r) => r.id === b.activeRoutineId);
        if (!active) throw new HttpError(400, "현재 루틴을 찾을 수 없습니다.");
        activeRoutineId = active.id; name = active.name;
        const { id: _id, name: _name, ...restFields } = active;
        fields = restFields;
        }
      } else {
        fields = parseRoutine(b);
        name = b.name == null ? "푸시풀하체" : routineName(b.name);
        activeRoutineId = "routine-1";
        routines = [{ id: activeRoutineId, name, ...fields }];
      }
      const before = await db.prepare(
        "SELECT key, value FROM settings WHERE user_id = ? AND key = 'workout_plan'"
      ).bind(uidOf(db)).first();
      let prevPlan = {};
      if (before?.value) {
        try { prevPlan = JSON.parse(before.value) || {}; } catch { prevPlan = {}; }
      }
      const sanitizeMetricHistory = (arr, min, max) => {
        if (!Array.isArray(arr)) return [];
        const byDate = new Map();
        for (const item of arr) {
          const date = String(item?.date || "").trim();
          const val = Number(item?.value);
          if (!isValidDateStr(date) || !Number.isFinite(val) || val < min || val > max) continue;
          byDate.set(date, Math.round(val * 10) / 10);
        }
        return [...byDate.entries()]
          .sort((a, c) => a[0].localeCompare(c[0]))
          .slice(-365)
          .map(([date, value]) => ({ date, value }));
      };
      const upsertMetricHistory = (hist, date, value) => {
        const byDate = new Map(hist.map((p) => [p.date, p.value]));
        byDate.set(date, Math.round(value * 10) / 10);
        return [...byDate.entries()]
          .sort((a, c) => a[0].localeCompare(c[0]))
          .slice(-365)
          .map(([d, v]) => ({ date: d, value: v }));
      };
      // 체중(kg)·골격근량(kg)은 루틴이 아니라 사용자 값이라 최상위에 둔다.
      // PUT이어도 필드를 생략하면 기존 값과 추이 기록을 유지한다 (명시적 null/""만 현재값 삭제).
      const resolveBodyMetric = (key, histKey, min, max, errMsg) => {
        const rawPrev = Number(prevPlan?.[key]);
        const prevVal = Number.isFinite(rawPrev) && rawPrev >= min && rawPrev <= max ? rawPrev : null;
        let val = prevVal;
        const provided = Object.prototype.hasOwnProperty.call(b, key) && b[key] !== undefined;
        if (provided) {
          if (b[key] === null || b[key] === "") {
            val = null;
          } else {
            val = Number(b[key]);
            if (!Number.isFinite(val) || val < min || val > max) throw new HttpError(400, errMsg);
            val = Math.round(val * 10) / 10;
          }
        }
        let hist = Array.isArray(b[histKey])
          ? sanitizeMetricHistory(b[histKey], min, max)
          : sanitizeMetricHistory(prevPlan?.[histKey], min, max);
        if (provided && val != null && (val !== prevVal || hist.length === 0)) {
          hist = upsertMetricHistory(hist, kstToday(), val);
        }
        return { val, hist };
      };
      const bw = resolveBodyMetric("bodyWeightKg", "bodyWeightHistory", 20, 300,
        "체중은 20~300kg 사이여야 합니다.");
      const sm = resolveBodyMetric("skeletalMuscleKg", "skeletalMuscleHistory", 5, 150,
        "골격근량은 5~150kg 사이여야 합니다.");
      // 운동 탭에서 오늘만 추가한 종목(날짜별): 루틴 자체(routines[])는 수정하지 않는다.
      // PUT이어도 필드를 생략하면 기존 값을 유지한다 (명시적 null은 전체 비우기).
      const sanitizeDailyExtra = (raw, { strict = true } = {}) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          if (strict) throw new HttpError(400, "오늘 추가 종목 형식이 올바르지 않습니다.");
          return {};
        }
        const entries = [];
        for (const [dateKey, list] of Object.entries(raw)) {
          if (!isValidDateStr(dateKey)) {
            if (strict) throw new HttpError(400, "오늘 추가 종목 날짜가 올바르지 않습니다.");
            continue;
          }
          if (!Array.isArray(list) || list.length > 20) {
            if (strict) throw new HttpError(400, "오늘 추가 종목 형식이 올바르지 않습니다.");
            continue;
          }
          const items = [];
          for (const item of list) {
            try {
              items.push(parseExtraItem(item, { defaultTarget: "", allowInsertAt: true }));
            } catch (e) {
              if (strict) throw e;
            }
          }
          if (new Set(items.map((x) => x.name)).size !== items.length) {
            if (strict) throw new HttpError(400, "오늘 추가 종목 이름이 중복됩니다.");
            continue;
          }
          if (items.length) entries.push([dateKey, items]);
        }
        entries.sort((a, c) => a[0].localeCompare(c[0]));
        const out = {};
        for (const [dateKey, items] of entries.slice(-60)) out[dateKey] = items;
        return out;
      };
      const hasDailyExtra = Object.prototype.hasOwnProperty.call(b, "dailyExtra") && b.dailyExtra !== undefined;
      const dailyExtra = hasDailyExtra
        ? (b.dailyExtra === null ? {} : sanitizeDailyExtra(b.dailyExtra, { strict: true }))
        : sanitizeDailyExtra(prevPlan?.dailyExtra, { strict: false });
      const plan = {
        ...fields, name, activeRoutineId, routines,
        bodyWeightKg: bw.val, skeletalMuscleKg: sm.val,
        bodyWeightHistory: bw.hist, skeletalMuscleHistory: sm.hist,
        dailyExtra,
      };
      // 종목 교체처럼 사용자가 화면에서 한 가벼운 변경은 변경 기록을 남기지 않는다.
      // 기록 생략은 세션 사용자 요청에서만 허용한다 (API 토큰·스킬은 항상 기록).
      const skipHistory = actor === "사용자" && b.skip_history === true;
      const nextValue = JSON.stringify(plan);
      const writeDesc = before
        ? {
            sql: "UPDATE settings SET value = ? WHERE user_id = ? AND key = 'workout_plan' AND value IS ?",
            binds: [nextValue, uidOf(db), before.value],
          }
        : {
            sql: `INSERT INTO settings (user_id, key, value) VALUES (?, 'workout_plan', ?)
                  ON CONFLICT(user_id, key) DO NOTHING`,
            binds: [uidOf(db), nextValue],
          };
      const results = await atomicWrite(db, [writeDesc],
        skipHistory ? [] : [rowChangeDesc(actor, "settings", before,
          { key: "workout_plan", value: nextValue }, null, true, false, uidOf(db))]);
      if (!(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, plan });
    }
    return json({ error: "not found" }, 404);
  }
  if (request.method === "GET" && segs.length === 1) {
    const from = url.searchParams.get("from") || "";
    const to = url.searchParams.get("to") || "";
    if (!isValidDateStr(from) || !isValidDateStr(to) || from > to) {
      throw new HttpError(400, "조회 기간이 올바르지 않습니다.");
    }
    const rows = (await db.prepare(
      `SELECT id, date, exercise, exercise_id, set_no, weight, reps, to_failure, done, updated_at
       FROM workout_logs WHERE user_id = ? AND date BETWEEN ? AND ? AND reps > 0
       ORDER BY date, exercise, set_no`
    ).bind(uidOf(db), from, to).all()).results;
    return json({ workouts: rows });
  }
  if (request.method === "PUT" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const date = String(b.date || "");
    const exercise = String(b.exercise || "").trim();
    const exerciseId = b.exercise_id == null ? null : String(b.exercise_id).trim();
    const setNo = Number(b.set_no);
    const weight = b.weight == null || b.weight === "" ? null : Number(b.weight);
    const reps = b.reps == null || b.reps === "" ? null : Number(b.reps);
    if (!isValidDateStr(date)) throw new HttpError(400, "날짜가 올바르지 않습니다.");
    if (date !== kstToday()) {
      throw new HttpError(400, "운동 기록은 오늘만 저장할 수 있습니다.");
    }
    if (!exercise || exercise.length > 80) throw new HttpError(400, "운동 이름이 올바르지 않습니다.");
    if (exerciseId != null && !/^(db:\d+|custom:[^\s]{1,80}|routine:[^\s]{1,80})$/.test(exerciseId)) {
      throw new HttpError(400, "종목 ID 형식이 올바르지 않습니다.");
    }
    if (!Number.isInteger(setNo) || setNo < 1 || setNo > 10) {
      throw new HttpError(400, "세트 번호가 올바르지 않습니다.");
    }
    if (weight != null && (!Number.isFinite(weight) || weight < 0 || weight > 1000)) {
      throw new HttpError(400, "무게가 올바르지 않습니다.");
    }
    if (reps != null && (!Number.isInteger(reps) || reps < 0 || reps > 200)) {
      throw new HttpError(400, "횟수가 올바르지 않습니다.");
    }
    const toFailure = b.to_failure ? 1 : 0;
    const done = b.done ? 1 : 0;
    const uid = uidOf(db);
    const findWorkoutBefore = () => exerciseId
      ? db.prepare(
        "SELECT * FROM workout_logs WHERE user_id = ? AND date = ? AND exercise_id = ? AND set_no = ?"
      ).bind(uid, date, exerciseId, setNo).first()
      : db.prepare(
        "SELECT * FROM workout_logs WHERE user_id = ? AND date = ? AND exercise = ? AND set_no = ?"
      ).bind(uid, date, exercise, setNo).first();
    // 기록 연결은 종목 고정 ID 기준 (구버전 클라이언트는 종목명 폴백)
    let before = await findWorkoutBefore();
    // 횟수가 0이거나 비어 있으면 기록하지 않는다. 기존 기록이 있으면 지운다.
    if (reps == null || reps === 0) {
      if (before) {
        await atomicWrite(db, [{
          sql: "DELETE FROM workout_logs WHERE id = ? AND user_id = ?",
          binds: [before.id, uid],
        }], [rowChangeDesc(actor, "workout_logs", before, null)]);
      }
      return json({ ok: true, deleted: !!before, item: null });
    }
    const now = new Date().toISOString();
    const updateExistingWorkout = async (existing) => {
      const nextExId = exerciseId ?? existing.exercise_id ?? null;
      // 동일 값 재전송은 불필요한 D1 쓰기와 변경 기록 중복을 건너뛴다.
      if (existing.exercise === exercise
        && (existing.exercise_id ?? null) === nextExId
        && (existing.weight ?? null) === weight
        && (existing.reps ?? null) === reps
        && Number(existing.to_failure || 0) === toFailure
        && Number(existing.done || 0) === done) {
        return json({ ok: true, item: existing, unchanged: true });
      }
      const after = {
        ...existing, user_id: uid, date, exercise, exercise_id: nextExId,
        set_no: setNo, weight, reps, to_failure: toFailure, done,
        created_at: existing.created_at || now, updated_at: now,
      };
      await atomicWrite(db, [{
        sql: `UPDATE workout_logs
              SET exercise = ?, exercise_id = ?, weight = ?, reps = ?,
                  to_failure = ?, done = ?, updated_at = ?
              WHERE id = ? AND user_id = ?`,
        binds: [exercise, after.exercise_id, weight, reps, toFailure, done, now, existing.id, uid],
      }], [rowChangeDesc(actor, "workout_logs", existing, after)]);
      return json({ ok: true, item: after });
    };
    if (before) return updateExistingWorkout(before);
    for (let attempt = 0; attempt < 2; attempt++) {
      const after = {
        id: null, user_id: uid, date, exercise, exercise_id: exerciseId ?? null,
        set_no: setNo, weight, reps, to_failure: toFailure, done,
        created_at: now, updated_at: now,
      };
      try {
        const results = await atomicWrite(db, [{
          sql: `INSERT INTO workout_logs
             (user_id, date, exercise, exercise_id, set_no, weight, reps, to_failure, done, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          binds: [uid, date, exercise, after.exercise_id, setNo, weight, reps,
            toFailure, done, now, now],
        }], [rowChangeDesc(actor, "workout_logs", null, after, null, false, true)]);
        after.id = Number(results[0]?.meta?.last_row_id);
        return json({ ok: true, item: after });
      } catch (e) {
        const msg = String(e?.message || e);
        if (!/UNIQUE constraint failed/i.test(msg)) throw e;
        before = await findWorkoutBefore();
        if (before) return updateExistingWorkout(before);
        if (attempt === 1) throw e;
      }
    }
  }
  return json({ error: "not found" }, 404);
}

// ---- 메뉴·스킬 레지스트리 ----
// 사이트 DB가 설정 정본. 사이트에서 수정하면 status=pending(반영 대기)이 되고,
// 동기화 에이전트(scripts/sync_registry.py + 크론 변경)가 실제 스킬 파일·크론에
// 반영한 뒤 applied로 표시한다.

const REGISTRY_DDL = `CREATE TABLE IF NOT EXISTS registry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  menu TEXT NOT NULL,
  name TEXT NOT NULL,
  data_desc TEXT,
  add_method TEXT,
  skill TEXT,
  skill_path TEXT,
  schedule TEXT,
  cron_id TEXT,
  content TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  applied_at TEXT
)`;

const registryReadyByDb = new WeakSet();
function ensureRegistry(db) {
  return ensureOnce(registryReadyByDb, db, async () => {
    await db.prepare(REGISTRY_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_registry_user_menu ON registry(user_id, menu, id)").run();
    // md 스킬 등록 행 시드 (없을 때만; 삭제해도 다음 콜드 스타트에 복원됨)
    await db.prepare(
      `INSERT INTO registry (user_id, menu, name, data_desc, add_method, skill, skill_path, schedule, cron_id, status, created_at, updated_at, applied_at)
       SELECT ?, '관리', '문서 md (주간 점검)', '전체 컨디션·인프라 구성도 상태·성능 실측 개선치를 주간 점검 문서로 쌓음',
              '스킬 자동', 'md', '~/workspace/custom-skills/local-admin-doc-md/SKILL.md', '월 08:24', 'skill-md',
              'applied', datetime('now'), datetime('now'), datetime('now')
       WHERE NOT EXISTS (SELECT 1 FROM registry WHERE user_id = ? AND skill = 'md')`
    ).bind(uidOf(db), uidOf(db)).run();
  });
}

const REGISTRY_FIELDS = ["menu", "name", "data_desc", "add_method", "skill",
  "skill_path", "schedule", "cron_id", "content"];
const REGISTRY_LIMITS = { menu: 60, name: 120, data_desc: 2000, add_method: 200,
  skill: 120, skill_path: 300, schedule: 200, cron_id: 120, content: 200000 };

function registryBody(b, { partial = false } = {}) {
  const out = {};
  for (const f of REGISTRY_FIELDS) {
    if (b[f] === undefined) {
      if (!partial && (f === "menu" || f === "name")) {
        throw new HttpError(400, `${f} 값이 필요합니다.`);
      }
      continue;
    }
    const v = b[f] == null ? null : String(b[f]);
    if ((f === "menu" || f === "name") && !v?.trim()) {
      throw new HttpError(400, `${f} 값이 필요합니다.`);
    }
    if (v && v.length > REGISTRY_LIMITS[f]) {
      throw new HttpError(400, `${f} 값이 너무 깁니다.`);
    }
    out[f] = v;
  }
  return out;
}

async function handleRegistry(request, env, db, segs, actor) {
  await ensureRegistry(db);
  const session = await sessionValid(request, env);
  const now = new Date().toISOString();

  if (request.method === "GET" && segs.length === 1) {
    const rows = (await db.prepare(
      "SELECT * FROM registry WHERE user_id = ? ORDER BY menu, id").bind(uidOf(db)).all()).results;
    return json({ registry: rows });
  }
  // 적용 완료 표시는 동기화 에이전트(API 토큰)도 가능
  if (request.method === "POST" && segs.length === 3 && segs[2] === "applied") {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    const after = { ...before, status: "applied", applied_at: now, updated_at: now };
    await atomicWrite(db, [{
      sql: "UPDATE registry SET status = 'applied', applied_at = ?, updated_at = ? WHERE user_id = ? AND id = ?",
      binds: [now, now, uidOf(db), id],
    }], [rowChangeDesc(actor, "registry", before, after, "적용 완료", true)]);
    return json({ ok: true, item: after });
  }
  // 나머지 쓰기는 로그인 세션 전용
  if (!session) return json({ error: "unauthorized" }, 401);

  if (request.method === "POST" && segs.length === 1) {
    const body = await parseJsonBody(request);
    const fields = registryBody(body);
    const idemKey = idempotencyKeyOf(request, body);
    const dup = await findIdempotent(db, idemKey);
    if (dup) {
      const item = await fetchRowById(db, "registry", Number(dup.entity_id));
      return json({ ok: true, item, duplicate: true });
    }
    const cols = REGISTRY_FIELDS.filter((f) => f in fields);
    const after = { id: null, user_id: uidOf(db), ...Object.fromEntries(
      REGISTRY_FIELDS.map((f) => [f, fields[f] ?? null])),
      status: "pending", created_at: now, updated_at: now, applied_at: null };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO registry (user_id, ${cols.join(", ")}, status, created_at, updated_at)
       VALUES (?, ${cols.map(() => "?").join(", ")}, 'pending', ?, ?)`,
      binds: [uidOf(db), ...cols.map((c) => fields[c]), now, now],
    }], [
      rowChangeDesc(actor, "registry", null, after, null, false, true),
      idempotencyDesc(idemKey, "registry", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    after.id = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, item: after });
  }
  if (request.method === "PUT" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    const fields = registryBody(await parseJsonBody(request), { partial: true });
    const cols = REGISTRY_FIELDS.filter((f) => f in fields);
    if (!cols.length) return json({ error: "수정할 값이 없습니다." }, 400);
    // 수정하면 반영 대기로 전환 (동기화 후 applied)
    const after = { ...before, ...fields, status: "pending", applied_at: null, updated_at: now };
    await atomicWrite(db, [{
      sql: `UPDATE registry SET ${cols.map((c) => c + " = ?").join(", ")},
         status = 'pending', applied_at = NULL, updated_at = ?
       WHERE user_id = ? AND id = ?`,
      binds: [...cols.map((c) => fields[c]), now, uidOf(db), id],
    }], [rowChangeDesc(actor, "registry", before, after, null, true)]);
    return json({ ok: true, item: after });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    await atomicWrite(db, [{
      sql: "DELETE FROM registry WHERE user_id = ? AND id = ?", binds: [uidOf(db), id],
    }], [rowChangeDesc(actor, "registry", before, null, null, true)]);
    return json({ ok: true });
  }
  return null;
}

// ---- Files & file_refs (R2 듀얼 모드 + 참조 테이블) ----
const FILE_REFS_DDL = `CREATE TABLE IF NOT EXISTS file_refs (
  user_id INTEGER NOT NULL,
  file_id INTEGER NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, file_id, entity, entity_id)
) WITHOUT ROWID`;
const fileRefsReadyByDb = new WeakSet();
function ensureFileRefs(db) {
  return ensureOnce(fileRefsReadyByDb, db, async () => {
    await db.prepare(FILE_REFS_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_file_refs_entity ON file_refs(user_id, entity, entity_id)").run();
  });
}

const filesSchemaReadyByDb = new WeakSet();
function ensureFilesSchema(db) {
  return ensureOnce(filesSchemaReadyByDb, db, async () => {
    const cols = new Set((await db.prepare("PRAGMA table_info(files)").all()).results.map((c) => c.name));
    if (!cols.has("r2_key")) {
      try { await db.prepare("ALTER TABLE files ADD COLUMN r2_key TEXT").run(); }
      catch { /* 이미 있음 */ }
    }
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_files_user_created ON files(user_id, created_at DESC)").run();
  });
}

function extractFileIds(body) {
  if (!body) return [];
  const seen = new Set();
  for (const m of String(body).matchAll(/\/api\/files\/(\d+)/g)) {
    const fid = Number(m[1]);
    if (Number.isSafeInteger(fid) && fid > 0) seen.add(fid);
  }
  return [...seen];
}

function fileRefSyncDescs(userId, entity, entityId, body, { useLastInsertId = false, deleteOld = true } = {}) {
  const fids = extractFileIds(body);
  const descs = [];
  if (deleteOld && !useLastInsertId && entityId != null) {
    descs.push({
      sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ? AND entity_id = ?",
      binds: [userId, entity, Number(entityId)],
    });
  }
  for (const fid of fids) {
    if (useLastInsertId) {
      descs.push({
        sql: "INSERT OR IGNORE INTO file_refs (user_id, file_id, entity, entity_id) VALUES (?, ?, ?, last_insert_rowid())",
        binds: [userId, fid, entity],
      });
    } else if (entityId != null) {
      descs.push({
        sql: "INSERT OR IGNORE INTO file_refs (user_id, file_id, entity, entity_id) VALUES (?, ?, ?, ?)",
        binds: [userId, fid, entity, Number(entityId)],
      });
    }
  }
  return descs;
}

// ---- Files (노션 이관 파일 서빙 · 편집기 미디어 업로드) ----
// 업로드는 세션 전용 (files는 토큰 허용 목록에 없음). 원본 그대로 저장하되
// HEIC/TIFF는 클라이언트가 변환한 WebP 표시본만 받는다 (원본 미보관).
async function handleFileUpload(request, db, actor, env) {
  await ensureFilesSchema(db);
  const body = await parseJsonBody(request, 30 * 1024 * 1024);
  const check = (f) => {
    if (!f || typeof f !== "object") throw new HttpError(400, "파일 정보가 필요합니다.");
    const name = String(f.name || "파일").slice(0, 200);
    const mime = String(f.mime || "").split(";")[0].trim().toLowerCase();
    const data = String(f.data || "");
    if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
      throw new HttpError(400, "파일 데이터가 올바르지 않습니다.");
    }
    const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
    const size = Math.floor((data.length * 3) / 4) - pad;
    const isVideo = UPLOAD_VIDEO_MIMES.has(mime);
    const isImage = UPLOAD_IMAGE_MIMES.has(mime);
    const isFile = UPLOAD_FILE_MIMES.has(mime);
    if (!(isImage || isVideo || isFile)) {
      throw new HttpError(400, `지원하지 않는 형식입니다: ${mime || "알 수 없음"}`);
    }
    const cap = isVideo ? UPLOAD_VIDEO_MAX : isFile ? UPLOAD_FILE_MAX : UPLOAD_IMAGE_MAX;
    if (size > cap) {
      throw new HttpError(413,
        `${name}: ${(size / 1048576).toFixed(1)}MB라 상한 ${(cap / 1048576).toFixed(0)}MB를 넘습니다.`);
    }
    return { name, mime, data, size };
  };
  const main = check(body);
  const idemKey = idempotencyKeyOf(request, body);
  const dup = await findIdempotent(db, idemKey);
  if (dup) return json({ ok: true, id: Number(dup.entity_id), duplicate: true });
  // R2 바인딩(FILES_BUCKET)이 있으면 오브젝트를 R2에 저장하고 D1에는 메타+r2_key만 기록한다.
  // 미바인딩 시 기존 D1 base64(data) 저장으로 자동 폴백한다.
  const bucket = env?.FILES_BUCKET || null;
  let r2Key = null;
  if (bucket) {
    r2Key = `u${uidOf(db)}/${Date.now()}-${crypto.randomUUID()}`;
    await bucket.put(r2Key, b64ToBytes(main.data), {
      httpMetadata: { contentType: main.mime },
    });
  }
  try {
    // 변경 기록에는 데이터(base64)를 남기지 않고 메타만 기록
    const results = await atomicWrite(db, [{
      sql: "INSERT INTO files (user_id, name, mime, size, data, r2_key) VALUES (?, ?, ?, ?, ?, ?)",
      binds: [uidOf(db), main.name, main.mime, main.size, r2Key ? null : main.data, r2Key],
    }], [
      rowChangeDesc(actor, "files", null,
        { id: null, user_id: uidOf(db), name: main.name, mime: main.mime, size: main.size }, null, false, true),
      idempotencyDesc(idemKey, "files", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const id = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id, ...(r2Key ? { storage: "r2" } : {}) });
  } catch (e) {
    if (bucket && r2Key) {
      try { await bucket.delete(r2Key); } catch { /* 보상 삭제 실패 무시 */ }
    }
    throw e;
  }
}

async function handleFiles(request, db, segs, actor, env) {
  if (request.method === "POST" && segs.length === 1) {
    return handleFileUpload(request, db, actor, env);
  }
  if (request.method !== "GET" || segs.length !== 2) return null;
  const id = parsePositiveInt(segs[1]);
  if (!id) return json({ error: "bad id" }, 400);
  const row = await readWithSchemaFallback(
    () => db.prepare("SELECT name, mime, size, data, r2_key FROM files WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), id).first(),
    () => ensureFilesSchema(db)
  );
  if (!row) return json({ error: "not found" }, 404);
  const mime = (row.mime || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const safeInline = SAFE_INLINE_MIMES.has(mime);
  const filename = encodeURIComponent(row.name || "file");
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": safeInline ? mime : "application/octet-stream",
    "content-disposition": `${safeInline ? "inline" : "attachment"}; filename*=UTF-8''${filename}`,
    "cache-control": "private, max-age=86400",
    "accept-ranges": "bytes",
  };
  // SVG는 img 표시만 허용하고 직접 열어도 스크립트가 못 돌게 샌드박스
  if (!safeInline || mime === "image/svg+xml") {
    headers["content-security-policy"] = "sandbox";
  }
  const range = request.headers.get("range") || "";
  const m = range.match(/^bytes=(\d*)-(\d*)$/);
  // R2 저장본 우선 서빙 (Range 포함)
  if (row.r2_key && env?.FILES_BUCKET) {
    const bucket = env.FILES_BUCKET;
    if (m && (m[1] || m[2])) {
      let totalSize = Number(row.size);
      if (!Number.isFinite(totalSize) || totalSize <= 0) {
        const head = typeof bucket.head === "function" ? await bucket.head(row.r2_key) : null;
        totalSize = Number(head?.size || 0);
      }
      let start = m[1] ? Number(m[1]) : Math.max(totalSize - Number(m[2]), 0);
      let end = m[1] && m[2] ? Math.min(Number(m[2]), totalSize - 1) : totalSize - 1;
      if (!totalSize || start > end || start >= totalSize) {
        return new Response(null, {
          status: 416,
          headers: { ...headers, "content-range": `bytes */${totalSize}` },
        });
      }
      const len = end - start + 1;
      const obj = await bucket.get(row.r2_key, { range: { offset: start, length: len } });
      if (!obj) return json({ error: "not found" }, 404);
      return new Response(obj.body, {
        status: 206,
        headers: {
          ...headers,
          "content-range": `bytes ${start}-${end}/${totalSize}`,
          "content-length": String(len),
        },
      });
    }
    const obj = await bucket.get(row.r2_key);
    if (obj) {
      const sz = obj.size ?? row.size;
      if (Number.isFinite(Number(sz))) headers["content-length"] = String(sz);
      return new Response(obj.body, { headers });
    }
    if (!row.data) return json({ error: "not found" }, 404);
  }
  const bytes = b64ToBytes(row.data || "");
  // 동영상 탐색(seek)용 Range 응답
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(bytes.length - Number(m[2]), 0);
    let end = m[1] && m[2] ? Math.min(Number(m[2]), bytes.length - 1) : bytes.length - 1;
    if (start > end || start >= bytes.length) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, "content-range": `bytes */${bytes.length}` },
      });
    }
    const slice = bytes.subarray(start, end + 1);
    return new Response(slice, {
      status: 206,
      headers: {
        ...headers,
        "content-range": `bytes ${start}-${end}/${bytes.length}`,
        "content-length": String(slice.length),
      },
    });
  }
  headers["content-length"] = String(bytes.length);
  return new Response(bytes, { headers });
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
  sessionVerCache.set(uid, { ver: next, at: Date.now() });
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

// ---- DB 용량 관리 (세션 전용) ----
// 실측: D1 쿼리 결과 meta.size_after (DB 전체 크기). 없으면 테이블별 바이트 합산 추정.
// 데이터 자동 삭제는 하지 않는다. history 90일 보관 정리와 파일 개별 삭제만 제공.

const D1_STORAGE_LIMIT_BYTES = 500 * 1024 ** 2; // 무료 플랜 DB당 한도
const STORAGE_WARN_PCT = 50;

// 큰 텍스트 컬럼 기준 테이블별 추정 바이트 식 (dbstat 불가 시 폴백)
const TABLE_BYTES_EXPRS = {
  notes: "SUM(length(CAST(COALESCE(body, '') AS BLOB)) + length(CAST(COALESCE(title, '') AS BLOB)) + length(CAST(COALESCE(meta, '') AS BLOB)))",
  files: "SUM(length(COALESCE(data, '')))",
  history: `SUM(${HISTORY_BYTES_EXPR})`,
  reports: "SUM(length(CAST(COALESCE(body, '') AS BLOB)))",
  registry: "SUM(length(CAST(COALESCE(content, '') AS BLOB)) + length(CAST(COALESCE(data_desc, '') AS BLOB)))",
  settings: "SUM(length(CAST(COALESCE(value, '') AS BLOB)) + length(CAST(COALESCE(key, '') AS BLOB)))",
};

async function dbSizeAfter(db) {
  try {
    const r = await db.prepare("SELECT 1 AS ok").all();
    const n = r?.meta?.size_after;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch { return null; }
}

async function backfillFileRefsIfNeeded(db) {
  const flag = await db.prepare(
    "SELECT value FROM settings WHERE user_id = ? AND key = 'file_refs_backfilled'"
  ).bind(uidOf(db)).first();
  if (flag?.value === "1") return;
  const [noteBodies, reportBodies] = await Promise.all([
    db.prepare("SELECT id, body FROM notes WHERE user_id = ? AND body LIKE '%/api/files/%'")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare("SELECT id, body FROM reports WHERE user_id = ? AND body LIKE '%/api/files/%'")
      .bind(uidOf(db)).all().then((r) => r.results),
  ]);
  const descs = [];
  for (const n of noteBodies || []) {
    descs.push(...fileRefSyncDescs(uidOf(db), "notes", n.id, n.body, { deleteOld: false }));
  }
  for (const r of reportBodies || []) {
    descs.push(...fileRefSyncDescs(uidOf(db), "reports", r.id, r.body, { deleteOld: false }));
  }
  descs.push({
    sql: `INSERT INTO settings (user_id, key, value) VALUES (?, 'file_refs_backfilled', '1')
          ON CONFLICT(user_id, key) DO UPDATE SET value = '1'`,
    binds: [uidOf(db)],
  });
  await execBatch(db, descs);
}

async function handleAdminStorage(db, env) {
  await Promise.all([ensureHistory(db), ensureRegistry(db), ensureAssets(db), ensureWorkouts(db),
    ensureShortcutTokens(db), ensureBenefitLedger(db), ensureIdempotency(db), ensureAuthAttempts(db),
    ensureFilesSchema(db), ensureFileRefs(db)]);
  await backfillFileRefsIfNeeded(db);
  const cutoff = historyCutoffIso();
  const one = async (sql, ...binds) => {
    try { return await db.prepare(sql).bind(...binds).first(); }
    catch { return null; }
  };
  const all = async (sql, ...binds) => {
    try { return (await db.prepare(sql).bind(...binds).all()).results; }
    catch { return null; }
  };

  const [dbSize, tableCountsRow, histStat, fileRows, refRows] =
    await Promise.all([
      dbSizeAfter(db),
      fetchTableCounts(db),
      one(`SELECT COUNT(*) AS total, MIN(created_at) AS oldest,
                  COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) AS total_bytes,
                  COALESCE(SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END), 0) AS prunable,
                  COALESCE(SUM(CASE WHEN created_at < ? THEN ${HISTORY_BYTES_EXPR} ELSE 0 END), 0) AS prunable_bytes,
                  MIN(CASE WHEN created_at < ? THEN created_at END) AS prunable_oldest,
                  MAX(CASE WHEN created_at < ? THEN created_at END) AS prunable_newest
           FROM history WHERE user_id = ?`, cutoff, cutoff, cutoff, cutoff, uidOf(db)),
      // files 테이블을 1회만 스캔해 전체 집계와 상위 30개 목록을 함께 산출한다
      all(`SELECT id, name, mime, size, r2_key, created_at,
                  length(COALESCE(data, '')) AS stored_bytes
           FROM files WHERE user_id = ?`, uidOf(db)),
      all(`SELECT fr.file_id, 'note' AS type, n.id, n.kind, n.title
           FROM file_refs fr
           JOIN notes n ON n.user_id = fr.user_id AND n.id = fr.entity_id
           WHERE fr.user_id = ? AND fr.entity = 'notes'
           UNION ALL
           SELECT fr.file_id, 'report' AS type, r.id, r.kind, (r.date || ' ' || r.kind) AS title
           FROM file_refs fr
           JOIN reports r ON r.user_id = fr.user_id AND r.id = fr.entity_id
           WHERE fr.user_id = ? AND fr.entity = 'reports'`, uidOf(db), uidOf(db)),
    ]);

  // 테이블별 용량: dbstat(페이지 실측) 우선, 불가하면 텍스트 바이트 합산 추정
  let tables = null;
  let tablesSource = "estimate";
  const dbstat = await all(
    `SELECT name, SUM(pgsize) AS bytes FROM dbstat
     WHERE name NOT LIKE 'sqlite_%' GROUP BY name ORDER BY bytes DESC`);
  if (dbstat?.length) {
    tablesSource = "dbstat";
    tables = dbstat.map((t) => ({
      name: t.name, bytes: t.bytes ?? 0,
      rows: tableCountsRow?.[t.name] ?? null,
    }));
  } else {
    const estRows = await Promise.all(Object.entries(TABLE_BYTES_EXPRS).map(
      async ([name, expr]) => {
        const r = await one(`SELECT COALESCE(${expr}, 0) AS bytes FROM ${name}`);
        return { name, bytes: r?.bytes ?? 0, rows: tableCountsRow?.[name] ?? null };
      }));
    const covered = new Set(Object.keys(TABLE_BYTES_EXPRS));
    for (const name of ADMIN_TABLES) {
      if (covered.has(name)) continue;
      const rows = tableCountsRow?.[name] ?? 0;
      estRows.push({ name, bytes: rows * 160, rows }); // 소형 테이블 행당 근사
    }
    tables = estRows.sort((a, b) => b.bytes - a.bytes);
  }
  const estBytes = tables.reduce((s, t) => s + (t.bytes || 0), 0);
  const usedBytes = dbSize ?? estBytes;
  const usedPct = (usedBytes / D1_STORAGE_LIMIT_BYTES) * 100;

  // 파일 참조: file_refs 참조 테이블 조인 결과 사용 (본문 스캔 제거)
  const refsByFile = new Map();
  for (const row of refRows || []) {
    if (!refsByFile.has(row.file_id)) refsByFile.set(row.file_id, []);
    refsByFile.get(row.file_id).push({
      type: row.type, id: row.id, kind: row.kind, title: row.title,
    });
  }
  const allFiles = fileRows || [];
  const orphanFiles = allFiles.filter((f) => !refsByFile.has(f.id));
  const r2Count = allFiles.filter((f) => !!f.r2_key).length;
  const largest = [...allFiles].sort((a, b) => {
    const sa = (a.stored_bytes || 0) || (a.size || 0);
    const sb = (b.stored_bytes || 0) || (b.size || 0);
    return sb - sa || b.id - a.id;
  }).slice(0, 30);

  return {
    limit_bytes: D1_STORAGE_LIMIT_BYTES,
    warn_pct: STORAGE_WARN_PCT,
    db_size_bytes: dbSize, // 실측 (null이면 추정 사용)
    est_bytes: estBytes,
    used_bytes: usedBytes,
    used_pct: Math.round(usedPct * 100) / 100,
    warn: usedPct >= STORAGE_WARN_PCT,
    tables_source: tablesSource,
    tables,
    history: {
      total: histStat?.total ?? 0,
      total_bytes: histStat?.total_bytes ?? 0,
      oldest: histStat?.oldest ?? null,
      retention_days: HISTORY_RETENTION_DAYS,
      cutoff,
      prunable: histStat?.prunable ?? 0,
      prunable_bytes: histStat?.prunable_bytes ?? 0,
      prunable_oldest: histStat?.prunable_oldest ?? null,
      prunable_newest: histStat?.prunable_newest ?? null,
    },
    files: {
      storage_backend: env?.FILES_BUCKET ? "r2" : "d1",
      r2_bound: !!env?.FILES_BUCKET,
      r2_count: r2Count,
      d1_count: allFiles.length - r2Count,
      total: allFiles.length,
      total_stored_bytes: allFiles.reduce((s, f) => s + (f.stored_bytes || 0), 0),
      orphan_count: orphanFiles.length,
      orphan_stored_bytes: orphanFiles.reduce((s, f) => s + (f.stored_bytes || 0), 0),
      largest: (largest || []).map((f) => ({
        id: f.id, name: f.name, mime: f.mime, size: f.size,
        stored_bytes: f.stored_bytes, storage: f.r2_key ? "r2" : "d1",
        created_at: f.created_at,
        refs: refsByFile.get(f.id) || [],
        orphan: !refsByFile.has(f.id),
      })),
    },
  };
}

async function handleAdminFileDelete(db, id, env) {
  await Promise.all([ensureFilesSchema(db), ensureFileRefs(db)]);
  const before = await db.prepare(
    `SELECT id, name, mime, size, r2_key, source_ref, created_at,
            length(COALESCE(data, '')) AS stored_bytes
     FROM files WHERE user_id = ? AND id = ?`
  ).bind(uidOf(db), id).first();
  if (!before) return json({ error: "not found" }, 404);
  // 삭제 기록에는 메타데이터만 남긴다 (데이터 보관 시 용량이 줄지 않음, 복원 불가)
  await atomicWrite(db, [{
    sql: "DELETE FROM files WHERE user_id = ? AND id = ?", binds: [uidOf(db), id],
  }], [
    historyInsertDesc({
      userId: uidOf(db),
      actor: "사용자", entity: "files", entityId: id,
      menu: "관리", title: before.name, action: "삭제",
      summary: `파일 삭제: ${before.name} (DB 점유 ${before.stored_bytes}바이트, 복원 불가)`,
      before, after: null, guardChanges: true,
    }),
    { sql: "DELETE FROM file_refs WHERE user_id = ? AND file_id = ?", binds: [uidOf(db), id] },
  ]);
  if (before.r2_key && env?.FILES_BUCKET) {
    try { await env.FILES_BUCKET.delete(before.r2_key); } catch { /* R2 삭제 실패 무시 */ }
  }
  return json({ ok: true, deleted: before });
}

async function handleAdminMigrateR2(request, db, env) {
  if (!env?.FILES_BUCKET) {
    return json({ error: "R2 버킷(FILES_BUCKET)이 바인딩되지 않았습니다." }, 400);
  }
  await ensureFilesSchema(db);
  const body = await parseJsonBody(request).catch(() => ({}));
  const limit = Math.min(Math.max(parsePositiveInt(body?.limit) || 20, 1), 50);
  const rows = (await db.prepare(
    `SELECT id, mime, data FROM files
     WHERE user_id = ? AND data IS NOT NULL AND data <> '' AND r2_key IS NULL
     LIMIT ?`
  ).bind(uidOf(db), limit).all()).results || [];
  let migrated = 0;
  for (const r of rows) {
    const r2Key = `u${uidOf(db)}/f${r.id}-${crypto.randomUUID()}`;
    await env.FILES_BUCKET.put(r2Key, b64ToBytes(r.data), {
      httpMetadata: { contentType: (r.mime || "application/octet-stream").split(";")[0].trim() },
    });
    await db.prepare(
      "UPDATE files SET r2_key = ?, data = NULL WHERE user_id = ? AND id = ?"
    ).bind(r2Key, uidOf(db), r.id).run();
    migrated++;
  }
  const rem = await db.prepare(
    "SELECT COUNT(*) AS c FROM files WHERE user_id = ? AND data IS NOT NULL AND data <> '' AND r2_key IS NULL"
  ).bind(uidOf(db)).first();
  return json({ ok: true, migrated, remaining: rem?.c ?? 0 });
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
      res = fx ? json(fx) : json({ error: "환율 데이터를 가져오지 못했습니다.", detail: fxLastError }, 502);
    } else if (root === "indices" && request.method === "GET" && segs.length === 1) {
      const indices = await getIndices(db);
      res = indices ? json(indices) : json({ error: "지수 데이터를 가져오지 못했습니다.", detail: indicesLastError }, 502);
    } else if (root === "weather" && request.method === "GET" && segs.length === 1) {
      const weather = await getWeather(env, db);
      res = weather ? json(weather) : json({ error: "날씨 데이터를 가져오지 못했습니다.", detail: weatherLastError }, 502);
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
// Layer 5: Request Telemetry & Admin Observability
// ============================================================================

const REQ_STATS_DDL = `CREATE TABLE IF NOT EXISTS req_stats (
  day TEXT NOT NULL, hour INTEGER NOT NULL, path_group TEXT NOT NULL,
  method TEXT NOT NULL, status_class TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hour, path_group, method, status_class))`;

let reqStatsReady = false;
async function ensureReqStats(env) {
  if (reqStatsReady) return;
  try {
    await env.DB.prepare(REQ_STATS_DDL).run();
    reqStatsReady = true;
  } catch { /* 다음 요청에서 재시도 */ }
}

const D1_USAGE_DDL = `CREATE TABLE IF NOT EXISTS d1_usage (
  day TEXT PRIMARY KEY,
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  queries INTEGER NOT NULL DEFAULT 0)`;

let d1UsageReady = false;
async function ensureD1Usage(env) {
  if (d1UsageReady) return;
  try {
    await env.DB.prepare(D1_USAGE_DDL).run();
    d1UsageReady = true;
  } catch { /* 다음 요청에서 재시도 */ }
}

// 모든 쿼리의 meta.rows_read/rows_written을 요청 단위로 집계한다.
// first()는 meta가 없어 all()로 실행해 meta를 확보한다.
function trackedDb(db, usage) {
  const note = (meta, fallbackRead = 0, fallbackWritten = 0) => {
    usage.queries++;
    usage.rows_read += meta?.rows_read ?? fallbackRead;
    usage.rows_written += meta?.rows_written ?? fallbackWritten;
    if (meta?.size_after) usage.db_size = meta.size_after;
  };
  const wrapStmt = (stmt) => ({
    bind: (...a) => wrapStmt(stmt.bind(...a)),
    async all() {
      const r = await stmt.all();
      note(r.meta, r.results?.length ?? 0);
      return r;
    },
    async first() {
      const r = await stmt.all();
      note(r.meta, r.results?.length ?? 0);
      return r.results?.[0] ?? null;
    },
    async run() {
      const r = await stmt.run();
      note(r.meta, 0, r.meta?.changes ?? 0);
      return r;
    },
  });
  return {
    __historyKey: db,
    prepare: (sql) => wrapStmt(db.prepare(sql)),
    // 복원 원자 적용: {sql, binds} 목록을 D1 batch(트랜잭션)로 실행
    async batch(descs) {
      if (typeof db.batch !== "function") {
        // batch 없는 환경(테스트 에뮬레이터)은 BEGIN/COMMIT으로 원자성을 맞춘다.
        await db.prepare("BEGIN").run();
        const out = [];
        try {
          for (const d of descs) out.push(await wrapStmt(db.prepare(d.sql)).bind(...d.binds).run());
          await db.prepare("COMMIT").run();
        } catch (e) {
          try { await db.prepare("ROLLBACK").run(); } catch { /* 무시 */ }
          throw e;
        }
        return out;
      }
      const stmts = descs.map((d) => db.prepare(d.sql).bind(...d.binds));
      const results = await db.batch(stmts);
      for (const r of results) note(r.meta, 0, r.meta?.changes ?? 0);
      return results;
    },
  };
}


// Cloudflare Workers Free 플랜 한도 (공식 문서 기준, 2026-12 확인)
const CF_LIMITS = {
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

// 최적화 실측 기준선 (2026-12-21 최적화 전 비인증 실측, OPTIMIZATION_AUDIT.md)
const PERF_BASELINE = {
  measured_at: "2026-12-21",
  home_api_count: 7,          // 홈 초기 API, 병렬 호출 (직렬 워터폴 없음)
  root_ttfb_ms: 280,          // / 302 응답
  login_ttfb_ms: 420,         // /login
  font_ms: 500,               // 자체 서빙 폰트
  font_bytes: 517 * 1024,
  worker_bytes_before: 1062177,
  worker_bytes_after: 278293, // 폰트 CDN 전환 후
};

const kstNow = () => new Date(Date.now() + KST_OFFSET_MS);

// 성능 실측 적재: 관리 화면을 열 때마다 1건, KST 하루 최대 20건, 365일 보관.
// 실시간 계측만으로는 개선 추이를 볼 수 없어 DB에 쌓는다 (RULES.md).
const PERF_DAILY_LIMIT = 20;
const PERF_RETENTION_DAYS = 365;
const PERF_SAMPLES_DDL = `CREATE TABLE IF NOT EXISTS perf_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ttfb_ms INTEGER,
  api_ms INTEGER,
  db_ms INTEGER,
  stats_ms INTEGER,
  font_bytes INTEGER,
  viewport_w INTEGER
)`;
const PERF_SAMPLES_IDX_DDL =
  "CREATE INDEX IF NOT EXISTS idx_perf_samples_user_day ON perf_samples(user_id, day, id)";
const perfSamplesReadyByDb = new WeakSet();
function ensurePerfSamples(db) {
  return ensureOnce(perfSamplesReadyByDb, db, async () => {
    await db.prepare(PERF_SAMPLES_DDL).run();
    await db.prepare(PERF_SAMPLES_IDX_DDL).run();
  });
}
const perfInt = (v, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : null;
};
const perfMedian = (vals) => {
  const a = vals.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : Math.round((a[mid - 1] + a[mid]) / 2);
};
// 최근 30일 일별 중앙값 + 오늘 적재 건수 (개선 추이 표시용)
async function perfHistory(db) {
  const today = kstToday();
  const since = new Date(kstNow().getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const [rows, totalRow] = await Promise.all([
    db.prepare(
      `SELECT day, ttfb_ms, api_ms, db_ms, stats_ms, font_bytes FROM perf_samples
       WHERE user_id = ? AND day >= ? ORDER BY day, id`
    ).bind(uidOf(db), since).all().then((r) => r.results),
    db.prepare(
      "SELECT COUNT(*) AS c, MIN(day) AS since FROM perf_samples WHERE user_id = ?"
    ).bind(uidOf(db)).first(),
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
    api_ms: perfMedian(rs.map((r) => r.api_ms)),
    db_ms: perfMedian(rs.map((r) => r.db_ms)),
    stats_ms: perfMedian(rs.map((r) => r.stats_ms)),
    font_bytes: perfMedian(rs.map((r) => r.font_bytes)),
  }));
  const windowMedian = (fromAgo, toAgo, key) => {
    const vals = rows.filter((r) => {
      const ago = Math.round((Date.parse(today) - Date.parse(r.day)) / 86400000);
      return ago >= fromAgo && ago <= toAgo;
    }).map((r) => r[key]);
    return { median: perfMedian(vals), count: vals.filter((v) => Number.isFinite(v)).length };
  };
  return {
    daily_limit: PERF_DAILY_LIMIT,
    retention_days: PERF_RETENTION_DAYS,
    today,
    today_count: byDay.get(today)?.length ?? 0,
    total: totalRow?.c ?? 0,
    since: totalRow?.since ?? null,
    daily,
    recent7_api: windowMedian(0, 6, "api_ms"),
    prev7_api: windowMedian(7, 13, "api_ms"),
  };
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

// 알려진 경로만 그룹으로 남기고 나머지는 other로 묶는다 (가짜 경로로 행 부풀리기 방지)
const KNOWN_API_ROOTS = new Set([
  "summary", "fx", "indices", "weather", "news", "holdings", "transactions", "reports", "events", "expenses",
  "notes", "search", "assets", "workouts", "registry", "settings", "files", "ping", "admin", "client-error", "shortcut",
]);
const KNOWN_PAGES = new Set([
  "stocks", "assets", "schedule", "expenses", "transactions", "reports",
  "qt", "sermon", "resume", "worklog", "projects", "briefing", "mail", "workout", "admin",
]);
const KNOWN_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

function pathGroup(pathname) {
  const seg = pathname.split("/").filter(Boolean);
  if (!seg.length) return "/";
  if (seg[0] === "api") return KNOWN_API_ROOTS.has(seg[1]) ? "/api/" + seg[1] : "/api/other";
  if (seg[0] === "auth") return "/auth";
  if (seg[0] === "login") return "/login";
  if (KNOWN_PAGES.has(seg[0])) return "/" + seg[0];
  return "other";
}

// 정적 자산·파비콘은 통계 대상에서 제외한다 (요청당 D1 쓰기 절감).
// 봇성 404(알 수 없는 경로)도 제외하되, 알려진 경로의 404는 남긴다.
const STATIC_ASSET_RE = /\.(?:js|css|png|ico|svg|jpe?g|webp|gif|woff2?|webmanifest|map)$/i;
const TELEMETRY_NOISE_PATHS = new Set(["/api/ping", "/api/client-error", "/api/admin/perf-samples"]);
function skipTelemetry(pathname, status) {
  if (STATIC_ASSET_RE.test(pathname)) return true;
  if (pathname.startsWith("/fonts/") || pathname.startsWith("/vendor/") ||
      pathname.startsWith("/js/")) return true;
  // 정상 응답(2xx/3xx)의 핑·클라이언트 오류 수집·성능 샘플 적재는 D1 쓰기 절감을 위해 제외
  if (status < 400 && TELEMETRY_NOISE_PATHS.has(pathname)) return true;
  if (status === 404) {
    const g = pathGroup(pathname);
    if (g === "other" || g === "/api/other") return true;
  }
  return false;
}

// 요청 통계 + D1 사용량을 batch 한 번으로 기록한다.
// 호출자는 ctx.waitUntil로 응답 경로에서 분리하고, 실패는 여기서 격리한다.
// env.ANALYTICS(Workers Analytics Engine)가 바인딩되면 D1 쓰기 없이 엣지로 전송한다.
const REQ_STATS_RETENTION_DAYS = 365;
let lastReqStatsPruneAt = 0;
async function recordTelemetry(env, request, status, usage) {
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
    const writeBatch = async () => {
      const stmts = [
        env.DB.prepare(
          `INSERT INTO req_stats (day, hour, path_group, method, status_class, count)
           VALUES (?, ?, ?, ?, ?, 1)
           ON CONFLICT(day, hour, path_group, method, status_class)
           DO UPDATE SET count = count + 1`
        ).bind(day, hour, group, method, statusClass),
      ];
      if (usage?.queries) {
        // 이 batch 자체의 쓰기 2건(req_stats·d1_usage)을 사용량에 포함
        stmts.push(env.DB.prepare(
          `INSERT INTO d1_usage (day, rows_read, rows_written, queries)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(day) DO UPDATE SET
             rows_read = rows_read + excluded.rows_read,
             rows_written = rows_written + excluded.rows_written,
             queries = queries + excluded.queries`
        ).bind(new Date().toISOString().slice(0, 10),
          usage.rows_read + 2, usage.rows_written + 2, usage.queries + 2));
      }
      const nowMs = Date.now();
      if (nowMs - lastReqStatsPruneAt >= 6 * 3600000) {
        lastReqStatsPruneAt = nowMs;
        const cutoffDay = new Date(k.getTime() - REQ_STATS_RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
        stmts.push(env.DB.prepare("DELETE FROM req_stats WHERE day < ?").bind(cutoffDay));
      }
      if (typeof env.DB.batch === "function") await env.DB.batch(stmts);
      else for (const st of stmts) await st.run();
    };
    try {
      await writeBatch();
    } catch (e) {
      if (!/no such table/i.test(String(e?.message || e))) throw e;
      await Promise.all([ensureReqStats(env), ensureD1Usage(env)]);
      await writeBatch();
    }
  } catch { /* 카운팅 실패는 응답에 영향 주지 않음 */ }
}

const ADMIN_TABLES = [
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

async function fetchTableCounts(db) {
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
// 근거가 없는 조회 전용 스킬(wb)은 확인 불가로 표시한다 (지어내지 않음).
const SKILL_SCHEDULES = [
  { id: "dq", name: "dq 매일묵상", label: "매일 05:00", days: [0,1,2,3,4,5,6], hour: 5, min: 0, evidence: "qt_date", tier: "core", graceMin: 120 },
  { id: "gm", name: "gm 아침브리핑", label: "매일 08:30", days: [0,1,2,3,4,5,6], hour: 8, min: 30, evidence: "briefing_date", tier: "core", graceMin: 120 },
  { id: "ts", name: "ts 주식리포트", label: "평일 16:00", days: [1,2,3,4,5], hour: 16, min: 0, evidence: "report_date", tier: "core", graceMin: 120 },
  { id: "mo", name: "mo 메일정리", label: "화·목·토·일 19:00", days: [0,2,4,6], hour: 19, min: 0, evidence: "mail_date", tier: "aux", graceMin: 240 },
  { id: "wb", name: "wb 주간예산", label: "월 08:16", days: [1], hour: 8, min: 16, evidence: null, tier: "aux", graceMin: 240 },
  { id: "cs", name: "cs 일정동기화", label: "즉시 훅 (변경 시 실행)", days: null, hour: null, min: null, evidence: "cs_date", tier: "aux", eventDriven: true },
  { id: "md", name: "md 관리문서", label: "월 08:24", days: [1], hour: 8, min: 24, evidence: "admindoc_date", tier: "aux", graceMin: 240 },
];
function lastExpectedRun(skill, k) {
  if (!Array.isArray(skill.days) || !skill.days.length) return null;
  for (let back = 0; back < 14; back++) {
    const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - back, skill.hour, skill.min));
    if (!skill.days.includes(d.getUTCDay())) continue;
    if (d.getTime() <= k.getTime()) return d;
  }
  return null;
}
function nextExpectedRun(skill, k) {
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
function skillStatuses(evidence, k) {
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
    if (skill.evidence) {
      if (evDate && lastExpectedDate && evDate >= lastExpectedDate) status = "ok";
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

// 4단계(정상·관찰·주의·이상) 현업 SRE 5영역 컨디션 판정.
// 오류율은 최근 1시간 회복 창(또는 기준 시각 초기화 이후)만 현재 등급에 반영하고,
// 24시간 누적은 이력 참고로만 표시한다. 스킬 지연은 최대 '관찰'까지만 올린다.
const CONDITION_LEVELS = ["정상", "관찰", "주의", "이상"];
function evaluateAdminCondition(stats, { dbMedian7d = null, statsMedian7d = null, apiMedian7d = null } = {}) {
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

async function adminStats(env, request, userDb = null) {
  const db = userDb || env.DB;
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

  // 모든 독립 집계 쿼리를 병렬 실행 (D1 size_after가 있으면 전체 본문 길이 스캔 생략)
  const tStats = Date.now();
  const [
    reqRows30d,
    byGroup,
    errDetail,
    apiErrorRows,
    reqMeta,
    noteKinds,
    misc,
    tableCountsRow,
    d1Today,
    d1Since,
    storage,
    sess,
    newsHealth,
    shortcutHealth,
    skillExtra,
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
    all(`SELECT root, method, status, message, created_at FROM api_errors
         WHERE created_at >= datetime('now', '-30 days')
         ORDER BY created_at DESC LIMIT 1000`),
    one("SELECT MIN(day) AS since, COALESCE(SUM(count), 0) AS total FROM req_stats"),
    all(`SELECT kind, COUNT(*) AS c, MAX(updated_at) AS fresh, MAX(date) AS max_date,
                COALESCE(SUM(length(COALESCE(body, ''))), 0) AS chars
         FROM notes WHERE user_id = ? GROUP BY kind`, uidOf(db)),
    one(`SELECT (SELECT COUNT(*) FROM users) AS users,
                (SELECT COUNT(*) FROM passkeys WHERE user_id = ?) AS passkeys,
                (SELECT MAX(created_at) FROM passkeys WHERE user_id = ?) AS passkey_fresh`,
        uidOf(db), uidOf(db)),
    fetchTableCounts(db),
    one("SELECT rows_read, rows_written, queries FROM d1_usage WHERE day = ?", utcToday),
    one("SELECT MIN(day) AS since FROM d1_usage"),
    dbSizeBytes != null ? Promise.resolve(null) : one(`SELECT
           (SELECT COALESCE(SUM(length(CAST(COALESCE(body, '') AS BLOB))
                              + length(CAST(COALESCE(title, '') AS BLOB))
                              + length(CAST(COALESCE(meta, '') AS BLOB))), 0) FROM notes)
         + (SELECT COALESCE(SUM(length(COALESCE(data, ''))), 0) FROM files)
         + (SELECT COALESCE(SUM(length(CAST(COALESCE(body, '') AS BLOB))), 0) FROM reports)
         + (SELECT COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) FROM history)
           AS bytes`),
    sessionPayload(request, env),
    one(`SELECT COUNT(*) AS c, MAX(collected_at) AS fresh,
           COALESCE(SUM(CASE WHEN collected_at >= datetime('now', '-26 hours') THEN 1 ELSE 0 END), 0) AS recent
         FROM news_items`),
    one(`SELECT (SELECT COUNT(*) FROM shortcut_tokens WHERE user_id = ?) AS tokens,
           (SELECT MAX(last_used_at) FROM shortcut_tokens WHERE user_id = ?) AS token_fresh,
           (SELECT MAX(created_at) FROM history WHERE user_id = ? AND actor = '단축어') AS history_fresh`,
        uidOf(db), uidOf(db), uidOf(db)),
    one(`SELECT
           (SELECT MAX(date) FROM reports WHERE user_id = ?) AS report_date,
           (SELECT MAX(created_at) FROM history WHERE user_id = ? AND actor = '스킬' AND entity = 'events') AS cs_date`,
        uidOf(db), uidOf(db)),
    all("SELECT key, value FROM settings WHERE user_id = ? AND key IN ('pages_usage', 'condition_reset_at')", uidOf(db)),
    perfHistory(db).catch(() => null),
    ...ADMIN_MENU_DEFS.map(([, sql]) => one(sql, uidOf(db))),
  ]);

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
  const noteDateByKind = new Map(noteKinds.map((n) => [n.kind, n.max_date || null]));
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
    // 성능 실측: 기준선(최적화 전)과 이번 요청의 서버 실측값
    perf: {
      baseline: PERF_BASELINE,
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
    error_summary: {
      total_30d: apiErrorRows.length,
      total_7d: apiErrorRows.filter((x) =>
        x.created_at >= new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 19).replace("T", " ")).length,
      groups: summarizeApiErrors(apiErrorRows).slice(0, 20),
    },
    quota,
    menus,
    note_kinds: noteKinds,
    users: misc?.users ?? null,
    passkeys: misc?.passkeys ?? null,
    passkey_fresh: misc?.passkey_fresh ?? null,
    tables,
  };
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

