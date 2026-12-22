// KDJ Lighthouse API (Cloudflare Pages _worker.js, advanced mode)
// 개인 단계: user_id=1 고정. 인증은 패스키(WebAuthn), 등록은 SETUP_CODE 필요.
// 자동화 쓰기 API(POST /reports, PUT /holdings/:id)는 Authorization: Bearer <API_TOKEN> 필요.

const USER_ID = 1;
const SESSION_TTL_SEC = 30 * 24 * 3600;
const CHALLENGE_TTL_SEC = 5 * 60;
const KST_OFFSET_MS = 9 * 3600 * 1000;

// CSP: 스크립트는 자기 출처 + 인라인 스크립트 2개(테마 초기화·로그인)의 해시만 허용.
// 인라인 스크립트를 수정하면 해시도 다시 계산해야 한다 (tests/security_hardening.test.mjs가 검증).
// 스타일은 인라인 style 속성이 많아 'unsafe-inline' 유지. 폰트는 Pretendard 공식 CDN(jsDelivr) 동적 서브셋.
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
const EVENT_PRIORITIES = new Set(["중요도1", "중요도2", "기록"]);
const EVENT_FOCUSES = new Set(["집중", "여유"]);
const NOTE_KINDS = new Set(["qt", "sermon", "resume", "project", "worklog", "briefing", "mail"]);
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

async function parseJsonBody(request) {
  try {
    const data = await request.json();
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

// 세션 버전: settings.session_version과 대조해 전 기기 로그아웃(무효화) 지원.
// 구 토큰(v1.<exp>)은 버전 1로 취급 — 배포 시 기존 세션 유지, 버전 증가 시 함께 무효화.
let sessionVerCache = { ver: 1, at: 0 };
async function currentSessionVersion(env) {
  if (Date.now() - sessionVerCache.at < 10000) return sessionVerCache.ver;
  let ver = 1;
  try {
    const row = await env.DB.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'session_version'"
    ).bind(USER_ID).first();
    const n = row ? Number(JSON.parse(row.value)) : 1;
    if (Number.isSafeInteger(n) && n >= 1) ver = n;
  } catch { /* 조회 실패 시 캐시값 유지 */ return sessionVerCache.ver; }
  sessionVerCache = { ver, at: Date.now() };
  return ver;
}

async function sessionPayload(request, env) {
  const payload = await verifyToken(env, cookieVal(request, "kdj_session"));
  if (!payload) return null;
  const [v, expStr, verStr] = payload.split(".");
  const exp = Number(expStr);
  if (v !== "v1" || !Number.isFinite(exp) || exp <= Date.now()) return null;
  const ver = verStr === undefined ? 1 : Number(verStr);
  if (!Number.isSafeInteger(ver) || ver !== (await currentSessionVersion(env))) return null;
  return { exp };
}

async function sessionValid(request, env) {
  return (await sessionPayload(request, env)) !== null;
}

async function sessionCookie(env) {
  const exp = Date.now() + SESSION_TTL_SEC * 1000;
  const token = await signedToken(env, `v1.${exp}.${await currentSessionVersion(env)}`);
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

const authAttemptsReadyByDb = new WeakMap();
function ensureAuthAttempts(db) {
  const cacheKey = db.__historyKey || db;
  let ready = authAttemptsReadyByDb.get(cacheKey);
  if (!ready) {
    ready = db.prepare(AUTH_ATTEMPTS_DDL).run()
      .catch((e) => { authAttemptsReadyByDb.delete(cacheKey); throw e; });
    authAttemptsReadyByDb.set(cacheKey, ready);
  }
  return ready;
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
      const reqOrigin = request.headers.get("origin");
      if (reqOrigin && reqOrigin !== origin) {
        return json({ error: "교차 출처 로그아웃 요청은 거부됩니다." }, 403);
      }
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
    if (request.method === "POST" && path === "/auth/login/options") {
      const retry = await authRateRetryAfter(db, "login", request)
        || await authRateRetryAfter(db, "login-options", request);
      if (retry) return tooManyAttempts(retry);
      await recordAuthFailure(db, "login-options", request, AUTH_OPTIONS_MAX);
      const rows = (await db.prepare("SELECT credential_id, transports FROM passkeys WHERE user_id = ?")
        .bind(USER_ID).all()).results;
      if (!rows.length) return json({ error: "등록된 패스키가 없습니다. 먼저 패스키를 등록해주세요." }, 400);
      const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
      return json({
        challenge,
        rpId,
        timeout: 60000,
        userVerification: "preferred",
        allowCredentials: rows.map((r) => ({
          type: "public-key",
          id: r.credential_id,
          transports: r.transports ? JSON.parse(r.transports) : undefined,
        })),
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
        ["set-cookie", await sessionCookie(env)],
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
      const rows = (await db.prepare("SELECT credential_id FROM passkeys WHERE user_id = ?")
        .bind(USER_ID).all()).results;
      const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
      return json({
        challenge,
        rp: { id: rpId, name: "KDJ Lighthouse" },
        user: { id: b64u(enc.encode("user-" + USER_ID)), name: "kim", displayName: "kim" },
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
      await db.prepare(
        `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(credential_id) DO UPDATE SET public_key = excluded.public_key`
      ).bind(
        USER_ID,
        b64u(credId),
        stored,
        initialCounter,
        body.response.transports ? JSON.stringify(body.response.transports) : null
      ).run();
      // 패스키 등록도 변경 기록에 남긴다 (자격증명 자체는 저장하지 않음, 복원 불가)
      await recordHistory(db, {
        actor: "사용자", entity: "passkeys", entityId: null,
        menu: "인증", title: "패스키", action: "생성",
        summary: "패스키 등록", before: null, after: { registered: true },
      }).catch(() => { /* 기록 실패가 등록을 막지 않음 */ });
      await clearAuthFailures(db, "register", request);
      return json({ ok: true }, 200, [
        ["set-cookie", await sessionCookie(env)],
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
  if (!EVENT_DATE_RE.test(b.date || "")) return "시작 날짜 형식이 올바르지 않습니다.";
  if (b.end_date && !EVENT_DATE_RE.test(b.end_date)) return "종료 날짜 형식이 올바르지 않습니다.";
  if (b.end_date && b.end_date.slice(0, 10) < b.date.slice(0, 10)) return "종료일이 시작일보다 빠릅니다.";
  return null;
}

function validateExpense(b) {
  if (!b || !b.name || !String(b.name).trim()) return "이름을 입력해주세요.";
  if (b.paid_at && !EVENT_DATE_RE.test(String(b.paid_at).slice(0, 16))) {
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
  return null;
}

function validateNote(b, isUpdate = false) {
  if (!b || !b.title || !String(b.title).trim()) return "제목을 입력해주세요.";
  if (!isUpdate && !NOTE_KINDS.has(b.kind)) return "문서 종류(kind)가 올바르지 않습니다.";
  if (b.date && !ISO_DATE_RE.test(b.date)) return "날짜 형식이 올바르지 않습니다.";
  if (b.body !== undefined && b.body !== null && typeof b.body !== "string") {
    return "본문은 문자열이어야 합니다.";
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

const historyReadyByDb = new WeakMap();
function ensureHistory(db) {
  const cacheKey = db.__historyKey || db;
  let ready = historyReadyByDb.get(cacheKey);
  if (!ready) {
    ready = (async () => {
      await db.prepare(HISTORY_DDL).run();
      await db.prepare(HISTORY_IDX_DDL).run();
    })().catch((e) => { historyReadyByDb.delete(cacheKey); throw e; });
    historyReadyByDb.set(cacheKey, ready);
  }
  return ready;
}

const NOTE_KIND_LABELS = {
  qt: "매일묵상", sermon: "설교노트", resume: "이력서", project: "프로젝트",
  worklog: "업무", briefing: "보고", mail: "메일",
};

// 복원 시 INSERT OR REPLACE에 쓸 컬럼 화이트리스트 (스냅샷 키 주입 방지)
const ENTITY_COLUMNS = {
  notes: ["id", "user_id", "kind", "title", "date", "meta", "body", "notion_url", "created_at", "updated_at"],
  expenses: ["id", "user_id", "name", "paid_at", "amount", "actual", "card_discount", "prime",
    "total_spend_cum", "total_actual_cum", "month_perf_cum", "month_benefit_cum",
    "category", "method", "io", "month", "notion_url", "source", "name_locked", "name_aliases", "locked_fields", "created_at", "updated_at"],
  events: ["id", "user_id", "title", "date", "end_date", "category", "priority", "focus", "done", "notion_url"],
  holdings: ["id", "user_id", "name", "ticker", "market", "account", "qty", "avg_price",
    "currency", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate", "updated_at"],
  reports: ["id", "user_id", "date", "kind", "total_eval_krw", "principal_krw", "return_rate",
    "fx_rate", "fx_pnl_krw", "body", "created_at"],
  transactions: ["id", "user_id", "date", "section", "type", "name", "code", "fx", "qty",
    "amount_krw", "settle_krw", "price_krw", "fee_krw", "tax_krw",
    "amount_usd", "settle_usd", "price_usd", "fee_usd", "tax_usd",
    "balance_qty", "balance_krw", "balance_usd", "row_hash"],
  assets: ["id", "user_id", "name", "kind", "balance", "monthly", "base_date",
    "maturity", "memo", "sort", "created_at", "updated_at"],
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
    menu: (r) => (r?.key === "layout" ? "카드 배치" : "설정"),
    title: (r) => ({
      layout: "카드 배치", theme: "테마", fx_card_mode: "환율 카드 표시", month_budget: "월 예산",
      asset_goal_amount: "자산 목표액", asset_goal_date: "자산 목표일",
      asset_checklist: "자산 체크리스트", asset_prescriptions: "포트폴리오 처방 메모",
    }[r?.key] || r?.key),
  },
  passkeys: { menu: () => "인증", title: () => "패스키" },
  registry: { menu: () => "관리", title: (r) => (r ? `레지스트리 ${r.menu} · ${r.name}` : null) },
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
  maturity: "만기일", memo: "메모",
};

function changedFields(before, after) {
  if (!before || !after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete("updated_at");
  return [...keys].filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
}

function historyInsertDesc({ actor, entity, entityId, menu, title, action, summary, before, after, batchId, restoredFrom }) {
  return {
    sql: `INSERT INTO history (user_id, created_at, actor, entity, entity_id, menu, title,
            action, summary, before_json, after_json, batch_id, restored_from)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    binds: [
      USER_ID, new Date().toISOString(), actor, entity,
      entityId == null ? null : String(entityId), menu, title || null, action, summary || null,
      before == null ? null : JSON.stringify(before),
      after == null ? null : JSON.stringify(after),
      batchId || null, restoredFrom ?? null,
    ],
  };
}

async function recordHistory(db, entry) {
  await ensureHistory(db);
  const d = historyInsertDesc(entry);
  await db.prepare(d.sql).bind(...d.binds).run();
  await maybePruneHistory(db);
}

// 변경 기록 보관 정책: 최근 1년만 유지 (복원은 최근 1년 기록만 가능).
// 쓰기 시점에 기회적으로 소량 정리한다 (isolate당 6시간에 1회, 1회 최대 500건).
// 수동 전체 정리는 관리 페이지 버튼(POST /api/admin/history/prune).
const HISTORY_RETENTION_DAYS = 365;
const historyCutoffIso = () =>
  new Date(Date.now() - HISTORY_RETENTION_DAYS * 86400000).toISOString();
let lastHistoryPruneAt = 0;
async function maybePruneHistory(db) {
  const now = Date.now();
  if (now - lastHistoryPruneAt < 6 * 3600000) return;
  lastHistoryPruneAt = now;
  try {
    const cutoff = historyCutoffIso();
    await db.prepare(
      `DELETE FROM history WHERE user_id = ? AND created_at < ?
         AND id IN (SELECT id FROM history
                    WHERE user_id = ? AND created_at < ? ORDER BY id LIMIT 500)`
    ).bind(USER_ID, cutoff, USER_ID, cutoff).run();
  } catch { /* 정리 실패는 본 쓰기에 영향 주지 않음 */ }
}

// 행 단위 변경 기록. 실질 변경이 없으면( updated_at만) 기록하지 않는다.
async function recordRowChange(db, actor, entity, before, after, actionOverride = null) {
  if (!before && !after) return;
  const fields = changedFields(before, after);
  if (before && after && !fields.length) return;
  const meta = ENTITY_META[entity];
  const ref = after || before;
  const action = actionOverride || (!before ? "생성" : !after ? "삭제" : "수정");
  const fieldText = fields.length
    ? " · " + fields.map((f) => HISTORY_FIELD_LABELS[f] || f).join(", ") + " 변경"
    : "";
  await recordHistory(db, {
    actor, entity,
    entityId: entity === "settings" ? ref.key : ref.id,
    menu: meta.menu(ref), title: meta.title(ref),
    action,
    summary: action.startsWith("배치")
      ? `카드 ${action}`
      : `${meta.title(ref) || entity} ${action}${fieldText}`,
    before, after,
  });
}

async function fetchRowById(db, table, id) {
  return db.prepare(`SELECT * FROM ${table} WHERE user_id = ? AND id = ?`).bind(USER_ID, id).first();
}

// 복원 등 다중 문장을 원자적으로 실행. D1 batch(트랜잭션) 우선,
// batch 없는 환경(테스트 에뮬레이터)은 BEGIN/COMMIT으로 대체.
async function execBatch(db, descs) {
  if (!descs.length) return;
  if (typeof db.batch === "function") {
    await db.batch(descs);
    return;
  }
  await db.prepare("BEGIN").run();
  try {
    for (const d of descs) await db.prepare(d.sql).bind(...d.binds).run();
    await db.prepare("COMMIT").run();
  } catch (e) {
    try { await db.prepare("ROLLBACK").run(); } catch { /* 무시 */ }
    throw e;
  }
}

// history 행 1건의 역적용 문장 + 복원 기록 문장 생성
function inverseDescs(row, current, batchId) {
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
    if (!before) {
      descs.push({ sql: "DELETE FROM settings WHERE user_id = ? AND key = ?", binds: [USER_ID, row.entity_id] });
    } else {
      descs.push({
        sql: `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
              ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
        binds: [USER_ID, before.key, before.value],
      });
    }
  } else if (ENTITY_COLUMNS[row.entity]) {
    if (!before) {
      descs.push({
        sql: `DELETE FROM ${row.entity} WHERE user_id = ? AND id = ?`,
        binds: [USER_ID, Number(row.entity_id)],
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
    actor: "복원", entity: row.entity, entityId: row.entity_id,
    menu: row.menu, title: row.title, action: "복원",
    summary: `${row.title || row.entity} 복원 (기록 #${row.id} 되돌림)`,
    before: current, after: before, batchId, restoredFrom: row.id,
  }));
  return descs;
}

async function currentStateOf(db, row) {
  if (row.entity === "settings") {
    return db.prepare("SELECT key, value FROM settings WHERE user_id = ? AND key = ?")
      .bind(USER_ID, row.entity_id).first();
  }
  if (ENTITY_COLUMNS[row.entity]) return fetchRowById(db, row.entity, Number(row.entity_id));
  return null;
}

const RESTORE_POINT_LIMIT = 1000;

async function handleAdminHistory(request, env, db, url, segs) {
  // 관리 기록/복원은 로그인 세션 전용 (API 토큰 단독 접근 차단)
  if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
  await ensureHistory(db);

  if (request.method === "GET" && segs.length === 2) {
    const limit = clampInt(url.searchParams.get("limit"), 50, 1, 200);
    const offset = clampInt(url.searchParams.get("offset"), 0, 0, 100000);
    const menu = (url.searchParams.get("menu") || "").trim();
    const actor = (url.searchParams.get("actor") || "").trim();
    const q = (url.searchParams.get("q") || "").trim();
    const from = (url.searchParams.get("from") || "").trim();
    const to = (url.searchParams.get("to") || "").trim();
    let where = "user_id = ?";
    const binds = [USER_ID];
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
        .bind(USER_ID).all(),
    ]);
    return json({
      history: rowsRes.results,
      total: countRes?.c ?? 0,
      menus: menusRes.results.map((r) => r.menu),
    });
  }

  // 오래된 변경 기록 수동 정리 (1년 지난 기록 전체 삭제, 세션 전용은 위에서 검사)
  if (segs.length === 3 && segs[2] === "prune" && request.method === "POST") {
    const cutoff = historyCutoffIso();
    const stat = await db.prepare(
      `SELECT COUNT(*) AS c, MIN(created_at) AS oldest, MAX(created_at) AS newest,
              COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) AS bytes
       FROM history WHERE user_id = ? AND created_at < ?`
    ).bind(USER_ID, cutoff).first();
    const count = stat?.c ?? 0;
    if (count > 0) {
      await db.prepare("DELETE FROM history WHERE user_id = ? AND created_at < ?")
        .bind(USER_ID, cutoff).run();
      lastHistoryPruneAt = Date.now();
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
      .bind(USER_ID, id).first();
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
    const rows = mode === "point"
      ? (await db.prepare(
          "SELECT id, created_at, actor, menu, title, action, summary FROM history WHERE user_id = ? AND id >= ? ORDER BY id DESC LIMIT ?")
          .bind(USER_ID, id, RESTORE_POINT_LIMIT + 1).all()).results
      : [target];
    const laterSame = mode === "single"
      ? (await db.prepare(
          "SELECT COUNT(*) AS c FROM history WHERE user_id = ? AND entity = ? AND entity_id IS ? AND id > ?")
          .bind(USER_ID, target.entity, target.entity_id, id).first())?.c ?? 0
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
          .bind(USER_ID, id, RESTORE_POINT_LIMIT + 1).all()).results
      : (await db.prepare("SELECT * FROM history WHERE user_id = ? AND id = ?")
          .bind(USER_ID, id).all()).results;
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
    const batchId = "restore-" + Date.now().toString(36) + "-" +
      Math.random().toString(36).slice(2, 8);
    // 현재 상태는 역적용 전에 전부 읽어 복원 기록의 before로 남긴다.
    // 같은 대상이 여러 번 바뀌었으면 역순 적용이므로 첫(최신) 현재 상태만 정확하면 된다.
    const descs = [];
    for (const row of rows) {
      const current = await currentStateOf(db, row);
      descs.push(...inverseDescs(row, current, batchId));
    }
    await execBatch(db, descs);
    return json({ ok: true, restored: rows.length, batch_id: batchId });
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
    db.prepare("SELECT * FROM holdings WHERE user_id = ? AND qty > 0").bind(USER_ID).all(),
    db.prepare(
      "SELECT date, type, fx, amount_krw FROM transactions WHERE user_id = ? AND type IN ('환전원화출금','환전원화출금취소')"
    ).bind(USER_ID).all(),
    db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND kind = '총수익률' ORDER BY date DESC LIMIT 1"
    ).bind(USER_ID).first(),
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
  ).bind(USER_ID).all()).results;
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
      .bind(USER_ID).first();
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
const newsInflight = new Map(); // tab -> Promise (중복 갱신 방지)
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
async function newsStockSources(db) {
  let list = null;
  try {
    const row = db && await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'news_stocks'")
      .bind(USER_ID).first();
    list = row ? JSON.parse(row.value) : null;
  } catch { /* 설정 조회 실패 시 일반 폴백 */ }
  if (!Array.isArray(list) || !list.length) {
    return [{ tag: null, url: bingNewsUrl("증시") }];
  }
  return list.filter((x) => x && x.query).map((x) => ({
    tag: x.tag || null,
    url: bingNewsUrl(String(x.query), Number(x.interval) || 7),
    ...(x.must ? { must: new RegExp(String(x.must), "i") } : {}),
    _googleQuery: x.google_query || x.query,
    _ticker: x.ticker || null,
  }));
}

const NEWS_FALLBACK = {
  domestic: [[{ tag: "매일경제", url: "https://www.mk.co.kr/rss/50200011/", source: "매일경제" }]],
};

function decodeXmlEntities(s) {
  return String(s ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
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
    let link = rssField(raw, "link");
    if (!title || !/^https?:\/\//i.test(link)) continue;
    // Bing 뉴스 링크는 apiclick 리다이렉트라 실제 기사 URL을 꺼낸다
    const apiclick = link.match(/bing\.com\/news\/apiclick\.aspx\?[^#]*[?&]url=([^&]+)/);
    if (apiclick) {
      try { link = decodeURIComponent(apiclick[1]); } catch { /* 원본 링크 유지 */ }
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
    items.push({
      title: artTitle || keyword,
      link: /^https?:\/\//i.test(artUrl) ? artUrl : (rssField(raw, "link") || "https://trends.google.com/trending?geo=KR"),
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
const newsCacheKey = (origin, tab) => new Request(`${origin}/__news_cache/v3/${tab}`);

async function readNewsEdgeCache(origin, tab) {
  try {
    if (typeof caches === "undefined" || !caches.default) return null;
    const hit = await caches.default.match(newsCacheKey(origin, tab));
    if (!hit) return null;
    const entry = await hit.json();
    return entry?.data ? entry : null;
  } catch { return null; }
}

async function writeNewsEdgeCache(origin, tab, entry) {
  try {
    if (typeof caches === "undefined" || !caches.default) return;
    await caches.default.put(newsCacheKey(origin, tab), new Response(JSON.stringify(entry), {
      headers: {
        "content-type": "application/json",
        "cache-control": `public, max-age=${Math.floor(NEWS_STALE_MS / 1000)}`,
      },
    }));
  } catch { /* 캐시 실패는 응답을 막지 않음 */ }
}

function refreshNews(tab, origin, db = null) {
  if (!newsInflight.has(tab)) {
    const job = (async () => {
      const data = await fetchNewsTab(tab, db);
      const entry = { at: Date.now(), data };
      newsCache.set(tab, entry);
      await writeNewsEdgeCache(origin, tab, entry);
      return entry;
    })().finally(() => newsInflight.delete(tab));
    newsInflight.set(tab, job);
  }
  return newsInflight.get(tab);
}

// API 실패 원인 기록 (D1 api_errors, 30일 보관). Pages 로그를 API로 볼 수 없어
// 500뿐 아니라 뉴스처럼 내부에서 잡아 502로 반환하는 실패도 여기에 남긴다.
async function recordApiError(db, { root, method = "GET", actor = "사용자", status = null, message, stack = "" }) {
  if (!db) return;
  try {
    await db.prepare(`CREATE TABLE IF NOT EXISTS api_errors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      root TEXT, method TEXT, actor TEXT, message TEXT, stack TEXT)`).run();
    try { await db.prepare("ALTER TABLE api_errors ADD COLUMN status INTEGER").run(); }
    catch { /* 이미 있음 */ }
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
  if (!db || tab === "popular") return null;
  try {
    const rows = (await db.prepare(
      `SELECT title, source, tag, link, summary, published_at, collected_at
         FROM news_items
        WHERE tab = ? AND collected_at >= datetime('now', '-26 hours')
        ORDER BY published_at DESC, collected_at DESC LIMIT ?`
    ).bind(tab, NEWS_LIMIT).all()).results;
    if (!rows || rows.length < 3) return null;
    return {
      tab,
      as_of: new Date().toISOString(),
      items: rows.map((r) => ({
        title: r.title, source: r.source, tag: r.tag, link: r.link,
        summary: r.summary || null, published_at: r.published_at,
      })),
    };
  } catch { return null; /* 테이블 없음 등 → RSS 폴백 */ }
}

async function getNews(tab, { ctx = null, origin = "https://kdj-lighthouse.pages.dev", db = null } = {}) {
  const fromDb = await getNewsFromDb(tab, db);
  if (fromDb) return fromDb;
  let entry = newsCache.get(tab) || await readNewsEdgeCache(origin, tab);
  if (entry && !newsCache.has(tab)) newsCache.set(tab, entry);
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
  if (request.method === "GET" && segs.length === 1) {
    const rows = (await db.prepare(
      "SELECT * FROM holdings WHERE user_id = ? ORDER BY eval_krw DESC"
    ).bind(USER_ID).all()).results;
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
      .bind(USER_ID, String(b.account).trim(), String(b.name).trim()).first();
    const res = await db.prepare(
      `INSERT INTO holdings (user_id, name, ticker, market, account, qty, avg_price,
         currency, purchase_fx, target_weight, current_price, eval_krw, return_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, account, name) DO UPDATE SET
         ticker=excluded.ticker, market=excluded.market, qty=excluded.qty,
         avg_price=excluded.avg_price, currency=excluded.currency,
         purchase_fx=excluded.purchase_fx, target_weight=excluded.target_weight,
         updated_at=datetime('now')`
    ).bind(
      USER_ID, String(b.name).trim(), b.ticker || null, b.market || null, String(b.account).trim(),
      numOrNull(b.qty) ?? 0, numOrNull(b.avg_price), b.currency || "KRW",
      numOrNull(b.purchase_fx), numOrNull(b.target_weight),
      numOrNull(b.current_price), numOrNull(b.eval_krw), numOrNull(b.return_rate)
    ).run();
    const after = await db.prepare(
      "SELECT * FROM holdings WHERE user_id = ? AND account = ? AND name = ?")
      .bind(USER_ID, String(b.account).trim(), String(b.name).trim()).first();
    await recordRowChange(db, actor, "holdings", before, after);
    return json({ ok: true, changes: res.meta?.changes ?? null, id: after?.id ?? null });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "holdings", id);
    const res = await db.prepare("DELETE FROM holdings WHERE user_id = ? AND id = ?")
      .bind(USER_ID, id).run();
    if (before) await recordRowChange(db, actor, "holdings", before, null);
    return json({ ok: true, changes: res.meta?.changes ?? null });
  }
  if (request.method === "PUT" && segs.length === 2) {
    if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const b = await parseJsonBody(request);
    const fields = ["qty", "avg_price", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate"];
    const sets = [];
    const binds = [];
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
    }
    if (!sets.length) return json({ error: "no fields" }, 400);
    sets.push("updated_at = datetime('now')");
    binds.push(USER_ID, id);
    const before = await fetchRowById(db, "holdings", id);
    const res = await db.prepare(`UPDATE holdings SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`)
      .bind(...binds).run();
    if (before) await recordRowChange(db, actor, "holdings", before, await fetchRowById(db, "holdings", id));
    return json({ ok: true, changes: res.meta?.changes ?? null });
  }
  return null;
}

const TX_NUM_FIELDS = ["fx", "qty", "amount_krw", "settle_krw", "price_krw", "fee_krw",
  "tax_krw", "amount_usd", "settle_usd", "price_usd", "fee_usd", "tax_usd",
  "balance_qty", "balance_krw", "balance_usd"];

async function handleTransactions(request, db, url, segs, actor) {
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (!ISO_DATE_RE.test(b.date || "") || !b.section || !b.type || !b.row_hash) {
      return json({ error: "date, section, type, row_hash가 필요합니다." }, 400);
    }
    for (const f of TX_NUM_FIELDS) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
    }
    const before = await db.prepare(
      "SELECT * FROM transactions WHERE user_id = ? AND row_hash = ?")
      .bind(USER_ID, String(b.row_hash)).first();
    const cols = ["date", "section", "type", "name", "code", ...TX_NUM_FIELDS, "row_hash"];
    const vals = {
      date: b.date, section: String(b.section), type: String(b.type),
      name: b.name || null, code: b.code || null, row_hash: String(b.row_hash),
    };
    for (const f of TX_NUM_FIELDS) vals[f] = numOrNull(b[f]);
    await db.prepare(
      `INSERT INTO transactions (user_id, ${cols.join(", ")})
       VALUES (?, ${cols.map(() => "?").join(", ")})
       ON CONFLICT(user_id, row_hash) DO UPDATE SET
         ${cols.filter((c) => c !== "row_hash").map((c) => `${c} = excluded.${c}`).join(", ")}`
    ).bind(USER_ID, ...cols.map((c) => vals[c])).run();
    const after = await db.prepare(
      "SELECT * FROM transactions WHERE user_id = ? AND row_hash = ?")
      .bind(USER_ID, String(b.row_hash)).first();
    await recordRowChange(db, actor, "transactions", before, after);
    return json({ ok: true, id: after?.id ?? null });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "transactions", id);
    const res = await db.prepare("DELETE FROM transactions WHERE user_id = ? AND id = ?")
      .bind(USER_ID, id).run();
    if (before) await recordRowChange(db, actor, "transactions", before, null);
    return json({ ok: true, changes: res.meta?.changes ?? null });
  }
  if (request.method !== "GET") return null;
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const type = url.searchParams.get("type");
  const tq = (url.searchParams.get("q") || "").trim();
  const pg = pageParams(url, 200, 1000);

  let where = "user_id = ?";
  const binds = [USER_ID];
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
    db.prepare("SELECT DISTINCT type FROM transactions WHERE user_id = ? ORDER BY type").bind(USER_ID).all(),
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
    const binds = rq ? [rq, rq, USER_ID] : [USER_ID];
    if (rq) {
      sql += " AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')";
      binds.push(likePat(rq), likePat(rq), likePat(rq));
    }
    // merged는 날짜 단위 페이징: 해당 페이지의 날짜들을 먼저 고르고 그 날짜 행만 조회
    let total;
    if (merged) {
      const dateWhere = rq
        ? "user_id = ? AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')"
        : "user_id = ?";
      const dateBinds = rq ? [USER_ID, likePat(rq), likePat(rq), likePat(rq)] : [USER_ID];
      const [datesRes, countRes] = await Promise.all([
        db.prepare(`SELECT DISTINCT date FROM reports WHERE ${dateWhere} ORDER BY date DESC LIMIT ? OFFSET ?`)
          .bind(...dateBinds, limit, pg.offset).all(),
        db.prepare(`SELECT COUNT(DISTINCT date) AS c FROM reports WHERE ${dateWhere}`)
          .bind(...dateBinds).first(),
      ]);
      total = countRes?.c ?? 0;
      const dates = datesRes.results.map((r) => r.date);
      if (!dates.length) return json({ reports: [], total, page: pg.page, per_page: pg.per_page });
      sql += ` AND date IN (${dates.map(() => "?").join(",")}) ORDER BY date DESC`;
      binds.push(...dates);
      const rows = (await db.prepare(sql).bind(...binds).all()).results;
      return json({ reports: mergeReportRows(rows), total, page: pg.page, per_page: pg.per_page });
    }
    sql += " ORDER BY date DESC LIMIT ? OFFSET ?";
    binds.push(limit, pg.offset);
    const countWhere = rq
      ? "user_id = ? AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')"
      : "user_id = ?";
    const countBinds = rq ? [USER_ID, likePat(rq), likePat(rq), likePat(rq)] : [USER_ID];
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
      .bind(USER_ID, id).first();
    if (!row) return json({ error: "not found" }, 404);
    // 같은 날짜의 다른 종류 행까지 합쳐서 상세로 내려줌
    const siblings = (await db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND date = ? ORDER BY id")
      .bind(USER_ID, row.date).all()).results;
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
    if (!b.date || !b.kind) return json({ error: "date, kind required" }, 400);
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
      .bind(USER_ID, b.date, b.kind).first();
    await db.prepare(
      `INSERT INTO reports (user_id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, date, kind) DO UPDATE SET
         total_eval_krw=excluded.total_eval_krw, principal_krw=excluded.principal_krw,
         return_rate=excluded.return_rate, fx_rate=excluded.fx_rate,
         fx_pnl_krw=excluded.fx_pnl_krw, body=excluded.body`
    ).bind(
      USER_ID, b.date, b.kind,
      numOrNull(b.total_eval_krw), numOrNull(b.principal_krw), numOrNull(b.return_rate),
      numOrNull(b.fx_rate), numOrNull(b.fx_pnl_krw), b.body ?? null
    ).run();
    const after = await db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND date = ? AND kind = ?")
      .bind(USER_ID, b.date, b.kind).first();
    await recordRowChange(db, actor, "reports", before, after);
    return json({ ok: true, id: after?.id ?? null });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "reports", id);
    const res = await db.prepare("DELETE FROM reports WHERE user_id = ? AND id = ?")
      .bind(USER_ID, id).run();
    if (before) await recordRowChange(db, actor, "reports", before, null);
    return json({ ok: true, changes: res.meta?.changes ?? null });
  }
  return null;
}

// ---- Events ----

async function handleEvents(request, db, url, segs, actor) {
  if (request.method === "GET" && segs.length === 1) {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const eq = (url.searchParams.get("q") || "").trim();
    const pg = pageParams(url, eq ? 100 : 1000, 2000);
    let sql = "SELECT id, title, date, end_date, category, priority, focus, done, notion_url FROM events WHERE user_id = ?";
    const binds = [USER_ID];
    if (to) { sql += " AND substr(date, 1, 10) <= ?"; binds.push(to); }
    if (from) { sql += " AND substr(COALESCE(end_date, date), 1, 10) >= ?"; binds.push(from); }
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
    const res = await db.prepare(
      "INSERT INTO events (user_id, title, date, end_date, category, priority, focus, done, notion_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      USER_ID, b.title.trim(), b.date, b.end_date || null, b.category || null,
      b.priority || null, b.focus || null, b.done ? 1 : 0, b.notion_url || null
    ).run();
    const created = res.meta?.last_row_id
      ? await fetchRowById(db, "events", res.meta.last_row_id) : null;
    if (created) await recordRowChange(db, actor, "events", null, created);
    return json({ ok: true, id: res.meta?.last_row_id ?? null });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "events", id);
      const res = await db.prepare("DELETE FROM events WHERE user_id = ? AND id = ?")
        .bind(USER_ID, id).run();
      if (before) await recordRowChange(db, actor, "events", before, null);
      return json({ ok: true, changes: res.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      const b = await parseJsonBody(request);
      const bad = validatePriorityFocus(b);
      if (bad) return json({ error: bad }, 400);
      const sets = [];
      const binds = [];
      if ("done" in b) {
        if (typeof b.done !== "boolean") return json({ error: "완료(done) 값은 불리언이어야 합니다." }, 400);
        sets.push("done = ?");
        binds.push(b.done ? 1 : 0);
      }
      if ("priority" in b) { sets.push("priority = ?"); binds.push(b.priority || null); }
      if ("focus" in b) { sets.push("focus = ?"); binds.push(b.focus || null); }
      if ("date" in b) {
        if (!EVENT_DATE_RE.test(b.date || "")) return json({ error: "시작 날짜 형식이 올바르지 않습니다." }, 400);
        sets.push("date = ?");
        binds.push(b.date);
      }
      if ("end_date" in b) {
        if (b.end_date && !EVENT_DATE_RE.test(b.end_date)) {
          return json({ error: "종료 날짜 형식이 올바르지 않습니다." }, 400);
        }
        sets.push("end_date = ?");
        binds.push(b.end_date || null);
      }
      if ("title" in b && b.title) {
        const trimmed = String(b.title).trim();
        if (!trimmed) return json({ error: "제목을 입력해주세요." }, 400);
        sets.push("title = ?");
        binds.push(trimmed);
      }
      if ("category" in b) { sets.push("category = ?"); binds.push(b.category || null); }
      if ("notion_url" in b) { sets.push("notion_url = ?"); binds.push(b.notion_url || null); }
      if (!sets.length) return json({ error: "수정할 항목이 없습니다." }, 400);
      // 부분 수정에서도 시작/종료 날짜 역전 방지
      if ("date" in b || "end_date" in b) {
        let startDate = "date" in b ? b.date : null;
        let endDate = "end_date" in b ? (b.end_date || null) : undefined;
        if (startDate === null || endDate === undefined) {
          const cur = await db.prepare("SELECT date, end_date FROM events WHERE user_id = ? AND id = ?")
            .bind(USER_ID, id).first();
          if (cur) {
            if (startDate === null) startDate = cur.date;
            if (endDate === undefined) endDate = cur.end_date;
          }
        }
        if (startDate && endDate && endDate.slice(0, 10) < startDate.slice(0, 10)) {
          return json({ error: "종료일이 시작일보다 빠릅니다." }, 400);
        }
      }
      binds.push(USER_ID, id);
      const before = await fetchRowById(db, "events", id);
      const res = await db.prepare(`UPDATE events SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`)
        .bind(...binds).run();
      if (before) await recordRowChange(db, actor, "events", before, await fetchRowById(db, "events", id));
      return json({ ok: true, changes: res.meta?.changes ?? null });
    }
    if (request.method === "PUT") {
      const b = await parseJsonBody(request);
      const bad = validateEvent(b) || validatePriorityFocus(b);
      if (bad) return json({ error: bad }, 400);
      const before = await fetchRowById(db, "events", id);
      const res = await db.prepare(
        "UPDATE events SET title = ?, date = ?, end_date = ?, category = ?, priority = ?, focus = ?, done = ? WHERE user_id = ? AND id = ?"
      ).bind(
        b.title.trim(), b.date, b.end_date || null, b.category || null,
        b.priority || null, b.focus || null, b.done ? 1 : 0, USER_ID, id
      ).run();
      if (before) await recordRowChange(db, actor, "events", before, await fetchRowById(db, "events", id));
      return json({ ok: true, changes: res.meta?.changes ?? null });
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

const shortcutTokenReadyByDb = new WeakMap();
function ensureShortcutTokens(db) {
  const cacheKey = db.__historyKey || db;
  let ready = shortcutTokenReadyByDb.get(cacheKey);
  if (!ready) {
    ready = db.prepare(SHORTCUT_TOKEN_DDL).run()
      .catch((e) => { shortcutTokenReadyByDb.delete(cacheKey); throw e; });
    shortcutTokenReadyByDb.set(cacheKey, ready);
  }
  return ready;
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


// 사진 OCR 지출 파싱: 신한카드 카드이용내역 / KB 계좌 내역 / 토스 전체 내역 화면.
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
  const labelSrc = String.raw`Toss\s*One|토스원|내\s*\S+\s*계좌|(?:토스뱅크\s*)?체크카드|\S+은행`;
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
  const methodOfLabel = (label) => /Toss\s*One|토스원/i.test(label) ? "신용카드"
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

// 단축어 토큰 검증. 실패하면 응답 객체, 성공하면 null.
async function verifyShortcutToken(request, db) {
  const retryAfter = await authRateRetryAfter(db, "shortcut", request);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await ensureShortcutTokens(db);
  const header = request.headers.get("authorization") || "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const row = await db.prepare(
    "SELECT token_hash FROM shortcut_tokens WHERE user_id = ?").bind(USER_ID).first();
  const ok = !!row && !!presented &&
    timingSafeEq(await sha256Hex(presented), row.token_hash);
  if (!ok) {
    // 사유 코드만 남긴다 (토큰 값·헤더 원문은 기록 금지). detail은
    // api_errors 메시지에 붙어 관리 페이지에서 구분할 수 있다.
    const reason = !header ? "no_header"
      : !header.startsWith("Bearer ") ? "bad_scheme"
      : !presented ? "empty_token"
      : /\s/.test(presented) ? "token_has_space"
      : !row ? "no_token_issued"
      : "token_mismatch";
    await recordAuthFailure(db, "shortcut", request);
    return json({ error: "unauthorized", detail: `shortcut_auth:${reason}` }, 401);
  }
  await clearAuthFailures(db, "shortcut", request);
  return null;
}

async function touchShortcutToken(db) {
  await db.prepare("UPDATE shortcut_tokens SET last_used_at = ? WHERE user_id = ?")
    .bind(new Date().toISOString(), USER_ID).run().catch(() => {});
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
// 건드리지 않는다 (이름·결제일시·금액·실지출·할인·적립·유형·종류·지출수익).
const EXPENSE_LOCKABLE_FIELDS = ["name", "paid_at", "amount", "actual",
  "card_discount", "prime", "category", "method", "io"];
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
const expenseSourceReadyByDb = new WeakMap();
function ensureExpenseSource(db) {
  const cacheKey = db.__historyKey || db;
  let ready = expenseSourceReadyByDb.get(cacheKey);
  if (!ready) {
    ready = (async () => {
      try { await db.prepare("ALTER TABLE expenses ADD COLUMN source TEXT").run(); }
      catch { /* 이미 있음 */ }
      try { await db.prepare("ALTER TABLE expenses ADD COLUMN name_locked INTEGER NOT NULL DEFAULT 0").run(); }
      catch { /* 이미 있음 */ }
      try { await db.prepare("ALTER TABLE expenses ADD COLUMN name_aliases TEXT").run(); }
      catch { /* 이미 있음 */ }
      try { await db.prepare("ALTER TABLE expenses ADD COLUMN locked_fields TEXT").run(); }
      catch { /* 이미 있음 */ }
      // 소급 잠금 (1회): 변경 기록에서 사용자가 이름을 바꾼 건 중
      // 현재 이름이 그 수정 결과와 같은 행만 잠근다. 이후 사진 입력으로
      // 이름이 이미 바뀐 행은 현재 이름이 사진 이름이라 잠그지 않는다.
      try {
        const flag = await db.prepare(
          "SELECT value FROM settings WHERE user_id = ? AND key = 'name_lock_backfilled'"
        ).bind(USER_ID).first();
        if (!flag) {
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
          ).bind(USER_ID).run();
          await db.prepare(
            "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'name_lock_backfilled', '1')"
          ).bind(USER_ID).run();
        }
      } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
      // 별칭 소급 (1회): 잠금 소급과 같은 기준으로, 현재 이름이 마지막
      // 수동 수정 결과와 같은 행에 수정 전 이름들을 별칭으로 채운다.
      try {
        const flag = await db.prepare(
          "SELECT value FROM settings WHERE user_id = ? AND key = 'name_alias_backfilled'"
        ).bind(USER_ID).first();
        if (!flag) {
          await ensureHistory(db);
          const hist = (await db.prepare(
            `SELECT entity_id, before_json, after_json FROM history
              WHERE user_id = ? AND entity = 'expenses' AND actor = '사용자'
                AND action = '수정' ORDER BY id`
          ).bind(USER_ID).all()).results;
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
              ).bind(aliases, USER_ID, id).run();
            }
          }
          await db.prepare(
            "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'name_alias_backfilled', '1')"
          ).bind(USER_ID).run();
        }
      } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
      // 필드 잠금 소급 (1회): 변경 기록에서 사용자가 바꾼 필드 중 현재
      // 값이 마지막 수동 수정 결과와 같은 필드만 잠근다. 이후 사진/혜택
      // 호출로 값이 이미 바뀐 필드는 현재 값이 호출 결과라 잠그지 않는다.
      try {
        const flag = await db.prepare(
          "SELECT value FROM settings WHERE user_id = ? AND key = 'field_locks_backfilled'"
        ).bind(USER_ID).first();
        if (!flag) {
          await ensureHistory(db);
          const hist = (await db.prepare(
            `SELECT entity_id, before_json, after_json FROM history
              WHERE user_id = ? AND entity = 'expenses' AND actor = '사용자'
                AND action = '수정' ORDER BY id`
          ).bind(USER_ID).all()).results;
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
          ).bind(USER_ID).all()).results;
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
              ).bind(locked, USER_ID, id).run();
            }
          }
          await db.prepare(
            "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'field_locks_backfilled', '1')"
          ).bind(USER_ID).run();
        }
      } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
    })().catch((e) => { expenseSourceReadyByDb.delete(cacheKey); throw e; });
    expenseSourceReadyByDb.set(cacheKey, ready);
  }
  return ready;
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
const GENERIC_EXPENSE_NAMES = /^(토스페이|카카오페이|네이버페이|페이코|페이스페이|비바리퍼블리카|신한카드|삼성카드|현대카드|롯데카드|우리카드|하나카드|국민카드|농협카드)$/;
async function handlePhotoExpenses(db, items, format, skipped = 0, diag = null) {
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
  const candidates = [];
  for (const item of items) {
    // 금액/결제일시를 수동 수정한 행은 날짜+금액이 어긋나도 이름이 맞으면
    // 같은 건으로 본다 (새 행 중복 생성 방지, 잠긴 필드는 아래서 안 건드림).
    const rows = (await db.prepare(
      `SELECT * FROM expenses WHERE user_id = ?
         AND substr(paid_at, 1, 10) BETWEEN date(?, '-7 day') AND date(?, '+7 day')
         AND (amount = ? OR substr(paid_at, 1, 10) = ?) ORDER BY id`
    ).bind(USER_ID, item.paid_at.slice(0, 10), item.paid_at.slice(0, 10),
      item.amount, item.paid_at.slice(0, 10)).all()).results;
    candidates.push(rows.filter((r) => {
      const sameDate = r.paid_at.slice(0, 10) === item.paid_at.slice(0, 10);
      const sameAmount = Number(r.amount) === Number(item.amount);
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
      const sets = [], binds = [];
      const genericNew = GENERIC_EXPENSE_NAMES.test(item.name.trim());
      const genericOld = GENERIC_EXPENSE_NAMES.test((match.name || "").trim());
      const brokenNew = isBrokenExpenseName(item.name);
      const brokenOld = isBrokenExpenseName(match.name);
      // 앞 6글자가 같은데 사진 이름이 더 짧으면 절단 이름으로 되돌리지 않는다.
      const truncatedNew = expenseNamesMatch6(match.name, item.name) &&
        [...expenseNameKey(match.name)].length > [...expenseNameKey(item.name)].length;
      if (!isFieldLocked(match, "name") && match.name !== item.name && !(genericNew && !genericOld) &&
          !(brokenNew && !brokenOld) && !truncatedNew) {
        sets.push("name = ?"); binds.push(item.name); renamed++;
      }
      if (!item.dateOnly && !isFieldLocked(match, "paid_at") &&
          match.paid_at.slice(11, 16) === "00:00") {
        sets.push("paid_at = ?"); binds.push(item.paid_at);
      }
      if (sets.length) {
        await db.prepare(`UPDATE expenses SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`)
          .bind(...binds, USER_ID, match.id).run();
        const after = await fetchRowById(db, "expenses", match.id);
        if (after) await recordRowChange(db, "단축어", "expenses", match, after).catch(() => {});
      }
      continue;
    }
    const res = await db.prepare(
      `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
        category, method, io, month, notion_url, source)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, '지출', ?, NULL, '사진입력')`
    ).bind(
      USER_ID, item.name, item.paid_at, item.amount,
      item.taxi ? 0 : item.amount, item.category, item.method,
      item.paid_at.slice(0, 7)
    ).run();
    const row = res.meta?.last_row_id
      ? await fetchRowById(db, "expenses", res.meta.last_row_id) : null;
    if (row) {
      consumed.add(row.id); // 같은 배치의 다음 동일 건이 방금 만든 행과 매칭되지 않게
      await recordRowChange(db, "단축어", "expenses", null, row).catch(() => {});
    }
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
  const raw = await request.text().catch(() => "");
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      typeof parsed.text !== "string") return null;
  return parsed.text;
}

async function handleShortcutExpense(request, env, db) {
  const denied = await verifyShortcutToken(request, db);
  if (denied) return denied;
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
  const dupRows = (await db.prepare(
    "SELECT * FROM expenses WHERE user_id = ? AND substr(paid_at, 1, 16) = ?"
  ).bind(USER_ID, item.paid_at.slice(0, 16)).all()).results;
  const isDup = dupRows.some((r) => {
    const rn = r.name || "";
    return (expenseRowNameMatches6(r, item.name) ||
      item.name.startsWith(rn) || rn.startsWith(item.name)) &&
      (Number(r.amount) === Number(item.amount) || isFieldLocked(r, "amount"));
  });
  if (isDup) return json({ ok: true, duplicate: true });

  const res = await db.prepare(
    `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
      category, method, io, month, notion_url, source)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, '지출', ?, NULL, '자동입력')`
  ).bind(
    USER_ID, item.name, item.paid_at, item.amount,
    item.taxi ? 0 : item.amount, item.category, item.method,
    item.paid_at.slice(0, 7)
  ).run();
  const created = res.meta?.last_row_id
    ? await fetchRowById(db, "expenses", res.meta.last_row_id) : null;
  if (created) await recordRowChange(db, "단축어", "expenses", null, created);
  await touchShortcutToken(db);
  return json({
    ok: true, id: res.meta?.last_row_id ?? null,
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
const benefitLedgerReadyByDb = new WeakMap();
function ensureBenefitLedger(db) {
  const cacheKey = db.__historyKey || db;
  let ready = benefitLedgerReadyByDb.get(cacheKey);
  if (!ready) {
    ready = (async () => {
      await db.prepare(BENEFIT_LEDGER_DDL).run();
      // 기존 운영 테이블에는 component 열이 없을 수 있다 (이미 있으면 무시).
      await db.prepare(
        "ALTER TABLE shortcut_benefit_lines ADD COLUMN component TEXT"
      ).run().catch(() => {});
    })().catch((e) => { benefitLedgerReadyByDb.delete(cacheKey); throw e; });
    benefitLedgerReadyByDb.set(cacheKey, ready);
  }
  return ready;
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
      if (merchant) dates.push({ date, merchant });
      continue;
    }
    const am = line.match(/\+?\s*(\d[\d,]*)\s*원/);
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
      const amount = Number(am[1].replace(/,/g, ""));
      if (skipNextAmount) { skipNextAmount = false; continue; }
      if (amount > 0) amounts.push(amount);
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
  const denied = await verifyShortcutToken(request, db);
  if (denied) return denied;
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
  let applied = 0, skipped = 0, unmatched = 0, dateFallback = 0;
  const unmatchedReasons = { no_row_same_day: 0, merchant_mismatch: 0 };
  const seen = new Set();
  // 필드 재조정: 원장 합계와 기존 값 중 큰 쪽 (수동으로 올린 값은 내리지
  // 않고, 수동으로 0으로 되돌린 값은 원장 합계로 복원한다). 지출 금액 캡.
  const reconcile = async (row, kind, force = false) => {
    // 수동 수정으로 잠긴 혜택 필드는 재전송 복원·강제 재계산보다 잠금이 우선.
    if (isFieldLocked(row, kind === "discount" ? "card_discount" : "prime")) return false;
    const sumRow = await db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS s FROM shortcut_benefit_lines WHERE user_id = ? AND expense_id = ? AND kind = ?"
    ).bind(USER_ID, row.id, kind).first();
    const field = kind === "discount" ? "card_discount" : "prime";
    const cap = Number(row.amount) > 0 ? Number(row.amount) : Infinity;
    // force: 이중 기록을 정리한 경우라 부풀려진 기존 값을 원장 합계로 되돌린다.
    const next = Math.min(cap, force
      ? (Number(sumRow?.s) || 0)
      : Math.max(Number(row[field]) || 0, Number(sumRow?.s) || 0));
    if (next === (Number(row[field]) || 0)) return false;
    await db.prepare(
      `UPDATE expenses SET ${field} = ? WHERE user_id = ? AND id = ?`
    ).bind(next, USER_ID, row.id).run();
    // 행 단위 변경 기록: 다른 지출 수정과 같은 스냅샷 정책으로 남겨
    // 어떤 행이 바뀌었는지 확인·되돌리기가 되게 한다 (주체=단축어).
    const after = await fetchRowById(db, "expenses", row.id);
    if (after) await recordRowChange(db, "단축어", "expenses", row, after).catch(() => {});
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
  const cleanupDuplicates = async (row, kind, amount) => {
    const lines = (await db.prepare(
      `SELECT line_hash, component FROM shortcut_benefit_lines
        WHERE user_id = ? AND expense_id = ? AND kind = ? AND amount = ?
        ORDER BY created_at, line_hash`
    ).bind(USER_ID, row.id, kind, amount).all()).results;
    const kept = [];
    let removed = 0;
    for (const line of lines) {
      if (kept.some((k) => componentEquivalent(k.component, line.component))) {
        await db.prepare(
          "DELETE FROM shortcut_benefit_lines WHERE user_id = ? AND line_hash = ?"
        ).bind(USER_ID, line.line_hash).run();
        removed++;
      } else kept.push(line);
    }
    return removed;
  };
  for (const item of items) {
    const hash = await sha256Hex(
      [item.date, normalizeMerchant(item.merchant), item.amount, item.kind,
       ...(item.component ? [item.component] : [])].join("|"));
    if (seen.has(hash)) { skipped++; continue; }
    seen.add(hash);
    const dup = await db.prepare(
      "SELECT expense_id, kind FROM shortcut_benefit_lines WHERE user_id = ? AND line_hash = ?"
    ).bind(USER_ID, hash).first();
    // 해시가 같으면 그 원장 라인의 행을 그대로 쓴다. 행이 지워졌으면
    // 고아 원장 라인을 지우고 새로 매칭한다.
    let hashRow = null;
    if (dup) {
      hashRow = await fetchRowById(db, "expenses", dup.expense_id);
      if (!hashRow) {
        await db.prepare(
          "DELETE FROM shortcut_benefit_lines WHERE user_id = ? AND line_hash = ?"
        ).bind(USER_ID, hash).run();
      }
    }
    // 매칭: 날짜(일) + 가맹점 일치 (현재 이름·수동 수정 전 별칭 모두). 정확 일치 > 핵심 이름 일치
    // (구분자 뒤 부가 표기 제거) > 부분 일치 순으로 우선하고,
    // 같은 가맹점·같은 날 행이 여럿이면 가장 먼저 기록된 행에 합산한다.
    // 같은 날 매칭이 없으면 ±1일에서 핵심 이름이 정확히 맞는 행이
    // 하나뿐일 때만 그 행으로 본다 (혜택 날짜와 결제 날짜 어긋남 흡수).
    const coreOf = (s) => normalizeMerchant(
      String(s || "").split(/[|·•・]/)[0]);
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
    const rows = (await db.prepare(
      "SELECT * FROM expenses WHERE user_id = ? AND substr(paid_at, 1, 10) = ? ORDER BY id"
    ).bind(USER_ID, item.date).all()).results;
    let row = hashRow || pickFrom(rows, false);
    if (!row) {
      const near = (await db.prepare(
        `SELECT * FROM expenses WHERE user_id = ?
          AND substr(paid_at, 1, 10) BETWEEN date(?, '-1 day') AND date(?, '+1 day')
          ORDER BY id`
      ).bind(USER_ID, item.date, item.date).all()).results;
      row = pickFrom(near, true);
      if (row) dateFallback++;
    }
    if (!row) { unmatched++; unmatchedReasons[rows.length ? "merchant_mismatch" : "no_row_same_day"]++; continue; }
    // 수동 수정으로 잠긴 혜택 필드는 원장 기록·정리·반영 모두 하지 않는다.
    if (isFieldLocked(row, item.kind === "discount" ? "card_discount" : "prime")) {
      skipped++; continue;
    }
    // 행 기준 논리 중복: 날짜·표기·폼이 달라 해시가 달라도 같은 행·같은
    // 종류·같은 금액·같은(또는 미상/일반명) 구성요소는 한 번만 합산한다.
    // 기존 이중 기록이 있으면 여기서 정리하고 필드를 강제 재계산한다.
    const removed = await cleanupDuplicates(row, item.kind, item.amount);
    const existing = (await db.prepare(
      `SELECT line_hash, component FROM shortcut_benefit_lines
        WHERE user_id = ? AND expense_id = ? AND kind = ? AND amount = ?
        ORDER BY created_at, line_hash`
    ).bind(USER_ID, row.id, item.kind, item.amount).all()).results
      .find((l) => componentEquivalent(l.component, item.component));
    if (existing) {
      // 구성요소 미상이던 구 원장 라인은 이번 항목 구성요소로 채워 둔다.
      if (!normComponent(existing.component) && normComponent(item.component)) {
        await db.prepare(
          "UPDATE shortcut_benefit_lines SET component = ? WHERE user_id = ? AND line_hash = ?"
        ).bind(item.component, USER_ID, existing.line_hash).run().catch(() => {});
      }
      // 중복이어도 재조정: 수동 0 복원, 이중 기록 정리 시 강제 재계산.
      const fresh = await fetchRowById(db, "expenses", row.id) || row;
      if (await reconcile(fresh, item.kind, removed > 0)) applied++;
      else skipped++;
      continue;
    }
    await db.prepare(
      `INSERT INTO shortcut_benefit_lines
         (user_id, line_hash, expense_id, kind, amount, component, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(USER_ID, hash, row.id, item.kind, item.amount,
      item.component || null, new Date().toISOString()).run();
    await reconcile(row, item.kind, removed > 0);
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
      .bind(USER_ID).first();
    return json({
      exists: !!row,
      created_at: row?.created_at || null,
      last_used_at: row?.last_used_at || null,
    });
  }
  if (request.method === "POST") {
    const existed = await db.prepare(
      "SELECT user_id FROM shortcut_tokens WHERE user_id = ?").bind(USER_ID).first();
    const token = "kdj_sc_" + b64u(crypto.getRandomValues(new Uint8Array(32)));
    await db.prepare(
      `INSERT INTO shortcut_tokens (user_id, token_hash, created_at, last_used_at)
       VALUES (?, ?, ?, NULL)
       ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash,
         created_at = excluded.created_at, last_used_at = NULL`
    ).bind(USER_ID, await sha256Hex(token), new Date().toISOString()).run();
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
      .bind(USER_ID).run();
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
  await ensureExpenseSource(db);
  if (request.method === "GET" && segs.length === 1) {
    const pg = pageParams(url, 5000, 5000);
    const [rows, countRes] = await Promise.all([
      db.prepare("SELECT * FROM expenses WHERE user_id = ? ORDER BY paid_at, id LIMIT ? OFFSET ?")
        .bind(USER_ID, pg.limit, pg.offset).all().then((r) => r.results),
      db.prepare("SELECT COUNT(*) AS c FROM expenses WHERE user_id = ?").bind(USER_ID).first(),
    ]);
    return json({ expenses: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateExpense(b);
    if (bad) return json({ error: bad }, 400);
    const res = await db.prepare(
      `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
        category, method, io, month, notion_url, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '수동입력')`
    ).bind(
      USER_ID, b.name.trim(), b.paid_at || null, numOrNull(b.amount), numOrNull(b.actual),
      numOrNull(b.card_discount), numOrNull(b.prime), b.category || null,
      b.method || null, b.io || "지출", b.paid_at ? b.paid_at.slice(0, 7) : null
    ).run();
    const created = res.meta?.last_row_id
      ? await fetchRowById(db, "expenses", res.meta.last_row_id) : null;
    if (created) await recordRowChange(db, actor, "expenses", null, created);
    return json({ ok: true, id: res.meta?.last_row_id ?? null });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "expenses", id);
      const res = await db.prepare("DELETE FROM expenses WHERE user_id = ? AND id = ?")
        .bind(USER_ID, id).run();
      if (before) await recordRowChange(db, actor, "expenses", before, null);
      return json({ ok: true, changes: res.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      const b = await parseJsonBody(request);
      const numFields = new Set(["amount", "actual", "card_discount", "prime"]);
      const fields = ["name", "paid_at", "amount", "actual", "card_discount", "prime", "category", "method", "io"];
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
          if (b.paid_at && !EVENT_DATE_RE.test(String(b.paid_at).slice(0, 16))) {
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
          binds.push(b[f] || null);
        }
      }
      if ("paid_at" in b) {
        sets.push("month = ?");
        binds.push(b.paid_at ? String(b.paid_at).slice(0, 7) : null);
      }
      if (!sets.length) return json({ error: "수정할 항목이 없습니다." }, 400);
      const before = await fetchRowById(db, "expenses", id);
      // 사용자가 직접 바꾼 필드는 전부 잠가서 사진/혜택 호출이 덮지 않게 한다
      if (actor === "사용자" && before) {
        const stored = (f) => f === "name" ? String(b.name || "").trim()
          : f === "paid_at" ? (b.paid_at || null)
          : numFields.has(f) ? numOrNull(b[f]) : (b[f] || null);
        const changed = fields.filter((f) => f in b &&
          !expenseFieldEq(f, before[f], stored(f)));
        if (changed.length) {
          sets.push("locked_fields = ?");
          binds.push(withLockedFields(before, changed));
        }
      }
      // 사용자가 이름을 직접 바꾸면 잠가서 사진 입력이 덮지 않게 한다
      if (actor === "사용자" && before && "name" in b &&
          String(b.name || "").trim() !== before.name) {
        sets.push("name_locked = 1");
        sets.push("name_aliases = ?");
        binds.push(withNameAlias(before, before.name, String(b.name || "").trim()));
      }
      sets.push("updated_at = datetime('now')");
      binds.push(USER_ID, id);
      const res = await db.prepare(`UPDATE expenses SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`)
        .bind(...binds).run();
      if (before) await recordRowChange(db, actor, "expenses", before, await fetchRowById(db, "expenses", id));
      return json({ ok: true, changes: res.meta?.changes ?? null });
    }
    if (request.method === "PUT") {
      const b = await parseJsonBody(request);
      const bad = validateExpense(b);
      if (bad) return json({ error: bad }, 400);
      const before = await fetchRowById(db, "expenses", id);
      const lockName = actor === "사용자" && before && b.name.trim() !== before.name;
      // 사용자가 직접 바꾼 필드는 전부 잠근다 (PUT은 전체 필드를 보내므로
      // 실제로 값이 달라진 필드만 잠금 대상).
      const putVals = {
        name: b.name.trim(), paid_at: b.paid_at || null,
        amount: numOrNull(b.amount), actual: numOrNull(b.actual),
        card_discount: numOrNull(b.card_discount), prime: numOrNull(b.prime),
        category: b.category || null, method: b.method || null, io: b.io || "지출",
      };
      const changedFields = actor === "사용자" && before
        ? EXPENSE_LOCKABLE_FIELDS.filter((f) => !expenseFieldEq(f, before[f], putVals[f]))
        : [];
      const res = await db.prepare(
        `UPDATE expenses SET name = ?, paid_at = ?, amount = ?, actual = ?,
          card_discount = ?, prime = ?, category = ?, method = ?, io = ?, month = ?,
          ${lockName ? "name_locked = 1, name_aliases = ?," : ""}
          ${changedFields.length ? "locked_fields = ?," : ""}
          updated_at = datetime('now')
         WHERE user_id = ? AND id = ?`
      ).bind(
        b.name.trim(), b.paid_at || null, numOrNull(b.amount), numOrNull(b.actual),
        numOrNull(b.card_discount), numOrNull(b.prime), b.category || null,
        b.method || null, b.io || "지출", b.paid_at ? b.paid_at.slice(0, 7) : null,
        ...(lockName ? [withNameAlias(before, before.name, b.name.trim())] : []),
        ...(changedFields.length ? [withLockedFields(before, changedFields)] : []),
        USER_ID, id
      ).run();
      if (before) await recordRowChange(db, actor, "expenses", before, await fetchRowById(db, "expenses", id));
      return json({ ok: true, changes: res.meta?.changes ?? null });
    }
  }
  return null;
}

// ---- Notes & Search ----

async function handleNotes(request, db, url, segs, actor) {
  if (request.method === "GET" && segs.length === 1) {
    const kind = url.searchParams.get("kind");
    if (!NOTE_KINDS.has(kind)) return json({ error: "문서 종류(kind)가 필요합니다." }, 400);
    const nq = (url.searchParams.get("q") || "").trim();
    let sql = `SELECT id, kind, title, date, meta, notion_url, created_at, updated_at,
                      length(COALESCE(body, '')) AS body_len
                      ${nq ? ", " + snippetSql("body") + " AS snippet" : ""}
               FROM notes WHERE user_id = ? AND kind = ?`;
    const binds = nq ? [nq, nq, USER_ID, kind] : [USER_ID, kind];
    if (nq) {
      sql += ` AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                    OR meta LIKE ? ESCAPE '\\' OR date LIKE ? ESCAPE '\\')`;
      binds.push(likePat(nq), likePat(nq), likePat(nq), likePat(nq));
    }
    const pg = pageParams(url, nq ? 200 : 1000, 1000);
    const group = (url.searchParams.get("group") || "").trim();
    if (kind === "project" && group) {
      if (group === "기타") sql += " AND COALESCE(json_extract(meta, '$.root'), '기타') = '기타'";
      else { sql += " AND json_extract(meta, '$.root') = ?"; binds.push(group); }
    }
    // 설교노트 종류 필터: meta.category 단일 값
    const category = (url.searchParams.get("category") || "").trim();
    if (kind === "sermon" && category === "__none__") {
      sql += " AND json_extract(meta, '$.category') IS NULL";
    } else if (kind === "sermon" && category) {
      sql += " AND json_extract(meta, '$.category') = ?";
      binds.push(category);
    }
    // 업무 일지 종류 필터: meta.종류는 JSON 배열 문자열('["업무","환경"]')
    const tag = (url.searchParams.get("tag") || "").trim();
    if (kind === "worklog" && tag) {
      sql += ` AND EXISTS (SELECT 1 FROM json_each(json_extract(meta, '$.종류')) WHERE value = ?)`;
      binds.push(tag);
    }
    const countSql = sql.replace(/^SELECT [\s\S]*? FROM notes/, "SELECT COUNT(*) AS c FROM notes");
    const countBinds = nq ? binds.slice(2) : [...binds]; // 스니펫 플레이스홀더 2개 제외
    // 목록 컬럼 정렬 (화이트리스트). 기본은 날짜 내림차순, 검색은 제목 일치 우선.
    const SORT_EXPR = {
      title: "title", date: "date", created: "created_at", updated: "updated_at",
      body_len: "length(COALESCE(body, ''))",
      tag: "COALESCE(json_extract(meta, '$.종류'), '')",
    };
    const sortKey = url.searchParams.get("sort");
    const sortDir = url.searchParams.get("dir") === "asc" ? "ASC" : "DESC";
    if (Object.hasOwn(SORT_EXPR, sortKey)) {
      const expr = SORT_EXPR[sortKey];
      sql += ` ORDER BY (${expr} IS NULL OR ${expr} = ''), ${expr} ${sortDir}, id DESC LIMIT ? OFFSET ?`;
    } else if (nq) {
      sql += " ORDER BY (title LIKE ? ESCAPE '\\') DESC, date DESC, id DESC LIMIT ? OFFSET ?";
      binds.push(likePat(nq));
    } else {
      sql += " ORDER BY date DESC, id DESC LIMIT ? OFFSET ?";
    }
    binds.push(pg.limit, pg.offset);
    const queries = [
      db.prepare(sql).bind(...binds).all().then((r) => r.results),
      db.prepare(countSql).bind(...countBinds).first(),
    ];
    if (kind === "project")
      queries.push(db.prepare(
        `SELECT COALESCE(json_extract(meta, '$.root'), '기타') AS root, COUNT(*) AS c
         FROM notes WHERE user_id = ? AND kind = 'project' GROUP BY root`)
        .bind(USER_ID).all().then((r) => r.results));
    if (kind === "sermon") {
      queries.push(db.prepare(
        `SELECT json_extract(meta, '$.category') AS tag, COUNT(*) AS c
         FROM notes WHERE user_id = ? AND kind = 'sermon'
         GROUP BY tag ORDER BY c DESC, tag`)
        .bind(USER_ID).all().then((r) => r.results));
      queries.push(db.prepare(
        "SELECT COUNT(*) AS c FROM notes WHERE user_id = ? AND kind = 'sermon'")
        .bind(USER_ID).first());
    }
    if (kind === "worklog") {
      queries.push(db.prepare(
        `SELECT je.value AS tag, COUNT(*) AS c
         FROM notes, json_each(json_extract(meta, '$.종류')) je
         WHERE user_id = ? AND kind = 'worklog' GROUP BY je.value ORDER BY c DESC, tag`)
        .bind(USER_ID).all().then((r) => r.results));
      // 종류 칩 "전체" 숫자: 필터·검색과 무관한 업무 일지 전체 건수
      queries.push(db.prepare(
        "SELECT COUNT(*) AS c FROM notes WHERE user_id = ? AND kind = 'worklog'")
        .bind(USER_ID).first());
    }
    const [rows, countRes, groups, tagTotal] = await Promise.all(queries);
    return json({
      notes: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page,
      ...(kind === "project" && groups ? { groups } : {}),
      ...((kind === "worklog" || kind === "sermon") && groups
        ? { tags: groups, total_all: tagTotal?.c ?? 0 } : {}),
    });
  }
  if (request.method === "GET" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const row = await db.prepare("SELECT * FROM notes WHERE user_id = ? AND id = ?")
      .bind(USER_ID, id).first();
    return row ? json(row) : json({ error: "not found" }, 404);
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateNote(b);
    if (bad) return json({ error: bad }, 400);
    const res = await db.prepare(
      "INSERT INTO notes (user_id, kind, title, date, meta, body, notion_url) VALUES (?, ?, ?, ?, ?, ?, NULL)"
    ).bind(
      USER_ID, b.kind, b.title.trim(), b.date || null,
      b.meta ? JSON.stringify(b.meta) : null, b.body ?? ""
    ).run();
    const created = res.meta?.last_row_id
      ? await fetchRowById(db, "notes", res.meta.last_row_id) : null;
    if (created) await recordRowChange(db, actor, "notes", null, created);
    return json({ ok: true, id: res.meta?.last_row_id ?? null });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "notes", id);
      const res = await db.prepare("DELETE FROM notes WHERE user_id = ? AND id = ?")
        .bind(USER_ID, id).run();
      if (before) await recordRowChange(db, actor, "notes", before, null);
      return json({ ok: true, changes: res.meta?.changes ?? null });
    }
    if (request.method === "PUT") {
      const b = await parseJsonBody(request);
      const bad = validateNote(b, true);
      if (bad) return json({ error: bad }, 400);
      const before = await fetchRowById(db, "notes", id);
      const res = await db.prepare(
        `UPDATE notes SET title = ?, date = ?, meta = ?, body = ?,
          updated_at = datetime('now')
         WHERE user_id = ? AND id = ?`
      ).bind(
        b.title.trim(), b.date || null, b.meta ? JSON.stringify(b.meta) : null,
        b.body ?? "", USER_ID, id
      ).run();
      if (before) await recordRowChange(db, actor, "notes", before, await fetchRowById(db, "notes", id));
      return json({ ok: true, changes: res.meta?.changes ?? null });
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
  await ensureExpenseSource(db); // name_aliases 컬럼 보장 후 별칭 검색
  const [rows, countRes] = await Promise.all([
    db.prepare(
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
    ).bind(sq, sq, pat, USER_ID, pat, pat, pat,
      pat, USER_ID, pat, pat, pg.limit, pg.offset).all().then((r) => r.results),
    db.prepare(
      `SELECT
         (SELECT COUNT(*) FROM notes WHERE user_id = ?
            AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                 OR meta LIKE ? ESCAPE '\\'))
         + (SELECT COUNT(*) FROM expenses WHERE user_id = ?
              AND (name LIKE ? ESCAPE '\\' OR name_aliases LIKE ? ESCAPE '\\')) AS c`
    ).bind(USER_ID, pat, pat, pat, USER_ID, pat, pat).first(),
  ]);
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
  return json({ results, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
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

const assetsReadyByDb = new WeakMap();
function ensureAssets(db) {
  const cacheKey = db.__historyKey || db;
  let ready = assetsReadyByDb.get(cacheKey);
  if (!ready) {
    ready = (async () => {
      await db.prepare(ASSETS_DDL).run();
      await db.prepare(ASSET_SNAPSHOTS_DDL).run();
      const seeded = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'assets_seeded'")
        .bind(USER_ID).first();
      if (!seeded) {
        const today = kstToday();
        for (const a of ASSET_SEEDS) {
          await db.prepare(
            `INSERT INTO assets (user_id, name, kind, balance, monthly, base_date, maturity, memo, sort)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(USER_ID, a.name, a.kind, a.balance, a.monthly, today, a.maturity, a.memo, a.sort).run();
        }
        await db.prepare(
          "INSERT OR IGNORE INTO settings (user_id, key, value) VALUES (?, 'assets_seeded', '1')")
          .bind(USER_ID).run();
      }
      // 레지스트리에 자산 항목 등록 (없을 때만, 옛 이름 자산관리도 승계)
      await ensureRegistry(db);
      const reg = await db.prepare(
        "SELECT id, name, menu FROM registry WHERE user_id = ? AND menu IN ('자산', '자산관리')").bind(USER_ID).first();
      if (reg && (reg.menu !== "자산" || /^자산관리/.test(String(reg.name || "")))) {
        await db.prepare("UPDATE registry SET menu = '자산', name = '자산' WHERE id = ?")
          .bind(reg.id).run();
      }
      if (!reg) {
        const now = new Date().toISOString();
        await db.prepare(
          `INSERT INTO registry (user_id, menu, name, data_desc, add_method, skill, schedule, status, created_at, updated_at, applied_at)
           VALUES (?, '자산', '자산', 'assets·asset_snapshots + holdings 총평가 연동 + settings 가정값',
                   '수동 수정 + 주식 자동 연동', NULL, NULL, 'applied', ?, ?, ?)`
        ).bind(USER_ID, now, now, now).run();
      }
    })().catch((e) => { assetsReadyByDb.delete(cacheKey); throw e; });
    assetsReadyByDb.set(cacheKey, ready);
  }
  return ready;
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
    if (b[f] && !ISO_DATE_RE.test(b[f])) return "날짜 형식이 올바르지 않습니다.";
  }
  return null;
}

async function assetSettings(db) {
  const rows = (await db.prepare(
    "SELECT key, value FROM settings WHERE user_id = ? AND key LIKE 'asset_%'")
    .bind(USER_ID).all()).results;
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
    db.prepare("SELECT * FROM assets WHERE user_id = ? ORDER BY sort, id").bind(USER_ID).all()
      .then((r) => r.results),
    db.prepare("SELECT * FROM holdings WHERE user_id = ? AND qty > 0 ORDER BY eval_krw DESC")
      .bind(USER_ID).all().then((r) => r.results),
    db.prepare(
      "SELECT date, total_eval_krw FROM reports WHERE user_id = ? AND kind = '총수익률' ORDER BY date DESC LIMIT 1")
      .bind(USER_ID).first(),
    db.prepare(
      "SELECT date, total_krw, cash_krw, stock_krw FROM asset_snapshots WHERE user_id = ? ORDER BY date")
      .bind(USER_ID).all().then((r) => r.results),
    db.prepare(
      `SELECT date, total_eval_krw FROM reports
       WHERE user_id = ? AND kind = '총수익률' AND total_eval_krw IS NOT NULL ORDER BY date`)
      .bind(USER_ID).all().then((r) => r.results),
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
    USER_ID, p.today, p.totals.net_worth, p.totals.cash, p.stock.total_eval_krw,
    JSON.stringify({ by_kind: p.totals.by_kind })
  ).run();
  return p;
}

async function handleAssets(request, db, segs, actor) {
  // ensure(테이블 생성·레지스트리 등록) 실패가 조회까지 막지 않게 한다.
  // 운영 DB에는 테이블이 이미 있어 DDL 일시 오류 시에도 조회는 가능하다.
  try {
    await ensureAssets(db);
  } catch (e) {
    console.error("[assets] ensure failed", e);
    if (request.method !== "GET") throw e;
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
    const res = await db.prepare(
      `INSERT INTO assets (user_id, name, kind, balance, monthly, base_date, maturity, memo, sort)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      USER_ID, String(b.name).trim(), b.kind, numOrNull(b.balance) ?? 0,
      numOrNull(b.monthly) ?? 0, b.base_date || kstToday(), b.maturity || null,
      b.memo || null, numOrNull(b.sort) ?? 99
    ).run();
    const created = res.meta?.last_row_id
      ? await fetchRowById(db, "assets", res.meta.last_row_id) : null;
    if (created) await recordRowChange(db, actor, "assets", null, created);
    await recordAssetSnapshot(db);
    return json({ ok: true, id: res.meta?.last_row_id ?? null, item: created });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "assets", id);
      if (!before) return json({ error: "not found" }, 404);
      await db.prepare("DELETE FROM assets WHERE user_id = ? AND id = ?").bind(USER_ID, id).run();
      await recordRowChange(db, actor, "assets", before, null);
      await recordAssetSnapshot(db);
      return json({ ok: true });
    }
    if (request.method === "PUT") {
      const b = await parseJsonBody(request);
      const bad = validateAsset(b);
      if (bad) return json({ error: bad }, 400);
      const before = await fetchRowById(db, "assets", id);
      if (!before) return json({ error: "not found" }, 404);
      await db.prepare(
        `UPDATE assets SET name = ?, kind = ?, balance = ?, monthly = ?, base_date = ?,
           maturity = ?, memo = ?, sort = ?, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?`
      ).bind(
        String(b.name).trim(), b.kind, numOrNull(b.balance) ?? 0, numOrNull(b.monthly) ?? 0,
        b.base_date || before.base_date || kstToday(), b.maturity || null,
        b.memo || null, numOrNull(b.sort) ?? before.sort ?? 99, USER_ID, id
      ).run();
      const after = await fetchRowById(db, "assets", id);
      await recordRowChange(db, actor, "assets", before, after);
      await recordAssetSnapshot(db);
      return json({ ok: true, item: after });
    }
  }
  return null;
}

// ---- Settings ----

async function handleSettings(request, db, segs, actor) {
  // 내부 전용 키는 범용 settings API로 조회·변경·삭제 불가
  // (session_version 삭제 시 옛 세션 부활, assets_seeded 삭제 시 시드 중복)
  const INTERNAL_SETTING_KEYS = new Set(["session_version", "assets_seeded"]);
  if (segs[1] && INTERNAL_SETTING_KEYS.has(segs[1])) return json({ error: "forbidden" }, 403);
  if (request.method === "PUT" && segs.length === 1) {
    const peek = await request.clone().json().catch(() => null);
    if (peek && Object.keys(peek).some((k) => INTERNAL_SETTING_KEYS.has(k))) {
      return json({ error: "forbidden" }, 403);
    }
  }
  if (request.method === "GET" && segs.length === 1) {
    const rows = (await db.prepare("SELECT key, value FROM settings WHERE user_id = ?")
      .bind(USER_ID).all()).results;
    const settings = {};
    for (const r of rows) {
      if (INTERNAL_SETTING_KEYS.has(r.key)) continue;
      try { settings[r.key] = JSON.parse(r.value); } catch { settings[r.key] = r.value; }
    }
    return json({ settings });
  }
  if (request.method === "PUT" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const entries = Object.entries(b);
    for (const [k, v] of entries) {
      if (!SETTING_KEY_RE.test(k)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
      if (k === "month_budget" && (!Number.isFinite(Number(v)) || Number(v) < 0)) {
        return json({ error: "month_budget 값은 0 이상 숫자여야 합니다." }, 400);
      }
    }
    for (const [k, v] of entries) {
      const before = await db.prepare(
        "SELECT key, value FROM settings WHERE user_id = ? AND key = ?").bind(USER_ID, k).first();
      await db.prepare(
        `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
         ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`
      ).bind(USER_ID, k, JSON.stringify(v)).run();
      await recordRowChange(db, actor, "settings", before,
        { key: k, value: JSON.stringify(v) }, k === "layout" ? "배치" : null);
    }
    return json({ ok: true, keys: entries.map(([k]) => k) });
  }
  if (request.method === "PUT" && segs.length === 2) {
    const key = segs[1];
    if (!SETTING_KEY_RE.test(key)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
    const b = await parseJsonBody(request);
    if (b.value === undefined || b.value === null) return json({ error: "설정 값(value)이 필요합니다." }, 400);
    if (key === "month_budget" && (!Number.isFinite(Number(b.value)) || Number(b.value) < 0)) {
      return json({ error: "month_budget 값은 0 이상 숫자여야 합니다." }, 400);
    }
    const before = await db.prepare(
      "SELECT key, value FROM settings WHERE user_id = ? AND key = ?").bind(USER_ID, key).first();
    await db.prepare(
      `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`
    ).bind(USER_ID, key, JSON.stringify(b.value)).run();
    await recordRowChange(db, actor, "settings", before,
      { key, value: JSON.stringify(b.value) }, key === "layout" ? "배치" : null);
    return json({ ok: true });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const key = segs[1];
    if (!SETTING_KEY_RE.test(key)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
    const before = await db.prepare(
      "SELECT key, value FROM settings WHERE user_id = ? AND key = ?").bind(USER_ID, key).first();
    const res = await db.prepare("DELETE FROM settings WHERE user_id = ? AND key = ?")
      .bind(USER_ID, key).run();
    if (before) {
      await recordRowChange(db, actor, "settings", before, null,
        key === "layout" ? "배치 초기화" : null);
    }
    return json({ ok: true, changes: res.meta?.changes ?? null });
  }
  return null;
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

const registryReadyByDb = new WeakMap();
function ensureRegistry(db) {
  const cacheKey = db.__historyKey || db;
  let ready = registryReadyByDb.get(cacheKey);
  if (!ready) {
    ready = db.prepare(REGISTRY_DDL).run()
      .catch((e) => { registryReadyByDb.delete(cacheKey); throw e; });
    registryReadyByDb.set(cacheKey, ready);
  }
  return ready;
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
      "SELECT * FROM registry WHERE user_id = ? ORDER BY menu, id").bind(USER_ID).all()).results;
    return json({ registry: rows });
  }
  // 적용 완료 표시는 동기화 에이전트(API 토큰)도 가능
  if (request.method === "POST" && segs.length === 3 && segs[2] === "applied") {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    await db.prepare(
      "UPDATE registry SET status = 'applied', applied_at = ?, updated_at = ? WHERE user_id = ? AND id = ?"
    ).bind(now, now, USER_ID, id).run();
    const after = await fetchRowById(db, "registry", id);
    await recordRowChange(db, actor, "registry", before, after, "적용 완료");
    return json({ ok: true, item: after });
  }
  // 나머지 쓰기는 로그인 세션 전용
  if (!session) return json({ error: "unauthorized" }, 401);

  if (request.method === "POST" && segs.length === 1) {
    const fields = registryBody(await parseJsonBody(request));
    const cols = REGISTRY_FIELDS.filter((f) => f in fields);
    const res = await db.prepare(
      `INSERT INTO registry (user_id, ${cols.join(", ")}, status, created_at, updated_at)
       VALUES (?, ${cols.map(() => "?").join(", ")}, 'pending', ?, ?)`
    ).bind(USER_ID, ...cols.map((c) => fields[c]), now, now).run();
    const after = await fetchRowById(db, "registry", res.meta.last_row_id);
    await recordRowChange(db, actor, "registry", null, after);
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
    await db.prepare(
      `UPDATE registry SET ${cols.map((c) => c + " = ?").join(", ")},
         status = 'pending', applied_at = NULL, updated_at = ?
       WHERE user_id = ? AND id = ?`
    ).bind(...cols.map((c) => fields[c]), now, USER_ID, id).run();
    const after = await fetchRowById(db, "registry", id);
    await recordRowChange(db, actor, "registry", before, after);
    return json({ ok: true, item: after });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    await db.prepare("DELETE FROM registry WHERE user_id = ? AND id = ?").bind(USER_ID, id).run();
    await recordRowChange(db, actor, "registry", before, null);
    return json({ ok: true });
  }
  return null;
}

// ---- Files (노션 이관 파일 서빙 · 편집기 미디어 업로드) ----
// 업로드는 세션 전용 (files는 토큰 허용 목록에 없음). 원본 그대로 저장하되
// HEIC/TIFF는 클라이언트가 변환한 WebP 표시본만 받는다 (원본 미보관).
async function handleFileUpload(request, db, actor) {
  const body = await parseJsonBody(request);
  const check = (f) => {
    if (!f || typeof f !== "object") throw new HttpError(400, "파일 정보가 필요합니다.");
    const name = String(f.name || "파일").slice(0, 200);
    const mime = String(f.mime || "").split(";")[0].trim().toLowerCase();
    const data = String(f.data || "");
    if (!/^[A-Za-z0-9+/=]+$/.test(data) || !data) {
      throw new HttpError(400, "파일 데이터가 올바르지 않습니다.");
    }
    const size = Math.floor((data.length * 3) / 4);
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
  // 구 클라이언트가 보내는 original(HEIC 원본)은 저장하지 않고 버린다
  const insert = async (f) => {
    const r = await db.prepare(
      "INSERT INTO files (user_id, name, mime, size, data) VALUES (?, ?, ?, ?, ?)"
    ).bind(USER_ID, f.name, f.mime, f.size, f.data).run();
    return r.meta.last_row_id;
  };
  const id = await insert(main);
  // 변경 기록에는 데이터(base64)를 남기지 않고 메타만 기록
  await recordRowChange(db, actor, "files", null,
    { id, name: main.name, mime: main.mime, size: main.size });
  return json({ ok: true, id });
}

async function handleFiles(request, db, segs, actor) {
  if (request.method === "POST" && segs.length === 1) {
    return handleFileUpload(request, db, actor);
  }
  if (request.method !== "GET" || segs.length !== 2) return null;
  const id = parsePositiveInt(segs[1]);
  if (!id) return json({ error: "bad id" }, 400);
  const row = await db.prepare("SELECT name, mime, data FROM files WHERE user_id = ? AND id = ?")
    .bind(USER_ID, id).first();
  if (!row) return json({ error: "not found" }, 404);
  const mime = (row.mime || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const safeInline = SAFE_INLINE_MIMES.has(mime);
  const filename = encodeURIComponent(row.name || "file");
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": safeInline ? mime : "application/octet-stream",
    "content-disposition": `${safeInline ? "inline" : "attachment"}; filename*=UTF-8''${filename}`,
    "cache-control": "private, max-age=86400",
  };
  // SVG는 img 표시만 허용하고 직접 열어도 스크립트가 못 돌게 샌드박스
  if (!safeInline || mime === "image/svg+xml") {
    headers["content-security-policy"] = "sandbox";
  }
  const bytes = b64ToBytes(row.data || "");
  headers["accept-ranges"] = "bytes";
  // 동영상 탐색(seek)용 Range 응답
  const range = request.headers.get("range") || "";
  const m = range.match(/^bytes=(\d*)-(\d*)$/);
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

// passkeys(공개키)·auth_attempts·req_stats·d1_usage는 제외
const BACKUP_TABLES = [
  "users", "settings", "holdings", "transactions", "reports", "events",
  "expenses", "notes", "files", "registry", "assets", "asset_snapshots", "history",
];

async function handleBackup(db) {
  await Promise.all([ensureHistory(db), ensureRegistry(db), ensureAssets(db)]);
  const tables = {};
  const failedTables = [];
  for (const t of BACKUP_TABLES) {
    try {
      tables[t] = (await db.prepare(`SELECT * FROM ${t}`).all()).results;
    } catch { tables[t] = []; failedTables.push(t); }
  }
  // 불완전 백업이 성공으로 보이면 안 된다 — 실패 테이블을 본문에 명시
  const body = JSON.stringify({
    exported_at: new Date().toISOString(),
    app: "kdj-lighthouse",
    complete: failedTables.length === 0,
    ...(failedTables.length ? { failed_tables: failedTables } : {}),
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

async function handleLogoutAll(env, db) {
  const cur = await currentSessionVersion(env);
  const next = cur + 1;
  await db.prepare(
    `INSERT INTO settings (user_id, key, value) VALUES (?, 'session_version', ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`
  ).bind(USER_ID, JSON.stringify(next)).run();
  sessionVerCache = { ver: next, at: Date.now() };
  await recordHistory(db, {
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
// 데이터 자동 삭제는 하지 않는다. history 1년 보관 정리와 파일 개별 삭제만 제공.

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

async function handleAdminStorage(db) {
  await Promise.all([ensureHistory(db), ensureRegistry(db), ensureAssets(db)]);
  const cutoff = historyCutoffIso();
  const one = async (sql, ...binds) => {
    try { return await db.prepare(sql).bind(...binds).first(); }
    catch { return null; }
  };
  const all = async (sql, ...binds) => {
    try { return (await db.prepare(sql).bind(...binds).all()).results; }
    catch { return null; }
  };

  const [dbSize, tableCountsRow, histStat, fileRows, largest, noteBodies, reportBodies] =
    await Promise.all([
      dbSizeAfter(db),
      one(TABLE_COUNTS_SQL),
      one(`SELECT COUNT(*) AS total, MIN(created_at) AS oldest,
                  COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) AS total_bytes,
                  COALESCE(SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END), 0) AS prunable,
                  COALESCE(SUM(CASE WHEN created_at < ? THEN ${HISTORY_BYTES_EXPR} ELSE 0 END), 0) AS prunable_bytes,
                  MIN(CASE WHEN created_at < ? THEN created_at END) AS prunable_oldest,
                  MAX(CASE WHEN created_at < ? THEN created_at END) AS prunable_newest
           FROM history WHERE user_id = ?`, cutoff, cutoff, cutoff, cutoff, USER_ID),
      all("SELECT id, length(COALESCE(data, '')) AS stored_bytes FROM files WHERE user_id = ?",
        USER_ID),
      all(`SELECT id, name, mime, size, created_at,
                  length(COALESCE(data, '')) AS stored_bytes
           FROM files WHERE user_id = ?
           ORDER BY length(COALESCE(data, '')) DESC, id DESC LIMIT 30`, USER_ID),
      all("SELECT id, kind, title, body FROM notes WHERE user_id = ?", USER_ID),
      all("SELECT id, date, kind, body FROM reports WHERE user_id = ?", USER_ID),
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

  // 파일 참조: 노트·리포트 본문의 /api/files/<id> 링크 수집 (고아 판정)
  const refsByFile = new Map();
  const collectRefs = (body, ref) => {
    if (!body) return;
    const seen = new Set();
    for (const m of String(body).matchAll(/\/api\/files\/(\d+)/g)) {
      const fid = Number(m[1]);
      if (seen.has(fid)) continue;
      seen.add(fid);
      if (!refsByFile.has(fid)) refsByFile.set(fid, []);
      refsByFile.get(fid).push(ref);
    }
  };
  for (const n of noteBodies || []) {
    collectRefs(n.body, { type: "note", id: n.id, kind: n.kind, title: n.title });
  }
  for (const r of reportBodies || []) {
    collectRefs(r.body, { type: "report", id: r.id, kind: r.kind, title: `${r.date} ${r.kind}` });
  }
  const allFiles = fileRows || [];
  const orphanFiles = allFiles.filter((f) => !refsByFile.has(f.id));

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
      total: allFiles.length,
      total_stored_bytes: allFiles.reduce((s, f) => s + (f.stored_bytes || 0), 0),
      orphan_count: orphanFiles.length,
      orphan_stored_bytes: orphanFiles.reduce((s, f) => s + (f.stored_bytes || 0), 0),
      largest: (largest || []).map((f) => ({
        id: f.id, name: f.name, mime: f.mime, size: f.size,
        stored_bytes: f.stored_bytes, created_at: f.created_at,
        refs: refsByFile.get(f.id) || [],
        orphan: !refsByFile.has(f.id),
      })),
    },
  };
}

async function handleAdminFileDelete(db, id) {
  const before = await db.prepare(
    `SELECT id, name, mime, size, source_ref, created_at,
            length(COALESCE(data, '')) AS stored_bytes
     FROM files WHERE user_id = ? AND id = ?`
  ).bind(USER_ID, id).first();
  if (!before) return json({ error: "not found" }, 404);
  await db.prepare("DELETE FROM files WHERE user_id = ? AND id = ?")
    .bind(USER_ID, id).run();
  // 삭제 기록에는 메타데이터만 남긴다 (데이터 보관 시 용량이 줄지 않음, 복원 불가)
  await recordHistory(db, {
    actor: "사용자", entity: "files", entityId: id,
    menu: "관리", title: before.name, action: "삭제",
    summary: `파일 삭제: ${before.name} (DB 점유 ${before.stored_bytes}바이트, 복원 불가)`,
    before, after: null,
  });
  return json({ ok: true, deleted: before });
}

// ---- API Dispatcher ----

async function onRequest(context) {
  const { request, env, params, ctx } = context;
  const segs = (params.path || []).filter(Boolean);
  const root = segs[0] || "";
  const url = new URL(request.url);
  const db = env.DB;
  let actor = "사용자";

  try {
    // 주체 구분: API 토큰 단독(스킬) vs 로그인 세션(사용자)
    actor = authorized(request, env) && !(await sessionValid(request, env))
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
      res = await handleHoldings(request, env, db, segs, actor);
    } else if (root === "transactions") {
      res = await handleTransactions(request, db, url, segs, actor);
    } else if (root === "reports") {
      res = await handleReports(request, env, db, url, segs, actor);
    } else if (root === "events") {
      res = await handleEvents(request, db, url, segs, actor);
    } else if (root === "shortcut" && segs[1] === "expense" &&
        request.method === "POST" && segs.length === 2) {
      actor = "단축어";
      res = await handleShortcutExpense(request, env, db);
    } else if (root === "shortcut" && segs[1] === "benefit" &&
        request.method === "POST" && segs.length === 2) {
      actor = "단축어";
      res = await handleShortcutBenefit(request, env, db);
    } else if (root === "expenses") {
      res = await handleExpenses(request, db, url, segs, actor);
    } else if (root === "notes") {
      res = await handleNotes(request, db, url, segs, actor);
    } else if (root === "search" && segs.length === 1) {
      res = await handleGlobalSearch(request, db, url);
    } else if (root === "assets") {
      res = await handleAssets(request, db, segs, actor);
    } else if (root === "registry") {
      res = await handleRegistry(request, env, db, segs, actor);
    } else if (root === "settings") {
      res = await handleSettings(request, db, segs, actor);
    } else if (root === "files") {
      res = await handleFiles(request, db, segs, actor);
    } else if (root === "client-error" && request.method === "POST" && segs.length === 1) {
      // 화면 JS 오류 원문 기록 (세션 전용 — API 토큰 화이트리스트에도 없음).
      // 화면에는 공통 안내만 보이고, 원문은 여기서 api_errors로 남긴다.
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      const body = await request.json().catch(() => ({}));
      const message = String(body?.message || "").slice(0, 1000);
      if (message) {
        const ctxLabel = [body?.context, body?.path].filter(Boolean).join(" ").slice(0, 160);
        await recordApiErrorThrottled(db, {
          root: "client-error", method: "POST", actor, status: null,
          message: ctxLabel ? `[${ctxLabel}] ${message}` : message,
          stack: String(body?.stack || "").slice(0, 4000),
        });
      }
      res = json({ ok: true });
    } else if (root === "ping" && request.method === "GET" && segs.length === 1) {
      res = json({ ok: true, server_time: new Date().toISOString() });
    } else if (root === "admin" && segs[1] === "history") {
      res = await handleAdminHistory(request, env, db, url, segs);
    } else if (root === "admin" && segs[1] === "backup" && request.method === "GET" && segs.length === 2) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handleBackup(db);
    } else if (root === "admin" && segs[1] === "logout-all" && request.method === "POST" && segs.length === 2) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = await handleLogoutAll(env, db);
    } else if (root === "admin" && segs[1] === "stats" && request.method === "GET" && segs.length === 2) {
      // 관리 통계는 로그인 세션 전용 (API 토큰 단독 접근 차단)
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = json(await adminStats(env, request));
    } else if (root === "admin" && segs[1] === "storage" && request.method === "GET" && segs.length === 2) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      res = json(await handleAdminStorage(db));
    } else if (root === "admin" && segs[1] === "passkeys" && segs.length === 2 && request.method === "GET") {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      const rows = (await db.prepare(
        "SELECT id, credential_id, transports, counter, created_at FROM passkeys WHERE user_id = ? ORDER BY id"
      ).bind(USER_ID).all()).results;
      res = json({ passkeys: rows.map((r) => ({
        id: r.id, tail: String(r.credential_id || "").slice(-6),
        transports: r.transports, counter: r.counter, created_at: r.created_at,
      })) });
    } else if (root === "admin" && segs[1] === "passkeys" && segs.length === 3 && request.method === "DELETE") {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      const pkId = parsePositiveInt(segs[2]);
      if (!pkId) return json({ error: "bad id" }, 400);
      const cnt = await db.prepare("SELECT COUNT(*) AS c FROM passkeys WHERE user_id = ?")
        .bind(USER_ID).first();
      if ((cnt?.c || 0) <= 1) return json({ error: "마지막 패스키는 삭제할 수 없습니다." }, 400);
      const del = await db.prepare("DELETE FROM passkeys WHERE user_id = ? AND id = ?")
        .bind(USER_ID, pkId).run();
      if (!del.meta?.changes) return json({ error: "not found" }, 404);
      await recordHistory(db, {
        actor: "사용자", entity: "passkeys", entityId: pkId,
        menu: "인증", title: "패스키 삭제", action: "삭제",
      }).catch(() => {});
      res = json({ ok: true });
    } else if (root === "admin" && segs[1] === "shortcut-token" && segs.length === 2) {
      res = await handleAdminShortcutToken(request, env, db);
    } else if (root === "admin" && segs[1] === "files" && request.method === "DELETE" && segs.length === 3) {
      if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
      const fileId = parsePositiveInt(segs[2]);
      if (!fileId) return json({ error: "bad id" }, 400);
      res = await handleAdminFileDelete(db, fileId);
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

let reqStatsReady = null;
function ensureReqStats(env) {
  reqStatsReady ??= env.DB.prepare(REQ_STATS_DDL).run().catch(() => { reqStatsReady = null; });
  return reqStatsReady;
}

const D1_USAGE_DDL = `CREATE TABLE IF NOT EXISTS d1_usage (
  day TEXT PRIMARY KEY,
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  queries INTEGER NOT NULL DEFAULT 0)`;

let d1UsageReady = null;
function ensureD1Usage(env) {
  d1UsageReady ??= env.DB.prepare(D1_USAGE_DDL).run().catch(() => { d1UsageReady = null; });
  return d1UsageReady;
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
        const out = [];
        for (const d of descs) out.push(await wrapStmt(db.prepare(d.sql)).bind(...d.binds).run());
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

// 알려진 경로만 그룹으로 남기고 나머지는 other로 묶는다 (가짜 경로로 행 부풀리기 방지)
const KNOWN_API_ROOTS = new Set([
  "summary", "fx", "indices", "weather", "news", "holdings", "transactions", "reports", "events", "expenses",
  "notes", "search", "assets", "registry", "settings", "files", "ping", "admin", "client-error", "shortcut",
]);
const KNOWN_PAGES = new Set([
  "stocks", "assets", "schedule", "expenses", "transactions", "reports",
  "qt", "sermon", "resume", "worklog", "projects", "briefing", "mail", "admin",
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
function skipTelemetry(pathname, status) {
  if (STATIC_ASSET_RE.test(pathname)) return true;
  if (pathname.startsWith("/fonts/") || pathname.startsWith("/vendor/") ||
      pathname.startsWith("/js/")) return true;
  if (status === 404) {
    const g = pathGroup(pathname);
    if (g === "other" || g === "/api/other") return true;
  }
  return false;
}

// 요청 통계 + D1 사용량을 batch 한 번으로 기록한다.
// 호출자는 ctx.waitUntil로 응답 경로에서 분리하고, 실패는 여기서 격리한다.
async function recordTelemetry(env, request, status, usage) {
  try {
    const pathname = new URL(request.url).pathname;
    if (skipTelemetry(pathname, status)) return;
    await Promise.all([ensureReqStats(env), ensureD1Usage(env)]);
    const k = kstNow();
    const stmts = [
      env.DB.prepare(
        `INSERT INTO req_stats (day, hour, path_group, method, status_class, count)
         VALUES (?, ?, ?, ?, ?, 1)
         ON CONFLICT(day, hour, path_group, method, status_class)
         DO UPDATE SET count = count + 1`
      ).bind(k.toISOString().slice(0, 10), k.getUTCHours(), pathGroup(pathname),
        KNOWN_METHODS.has(request.method) ? request.method : "OTHER",
        Math.floor(status / 100) + "xx"),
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
    if (typeof env.DB.batch === "function") await env.DB.batch(stmts);
    else for (const st of stmts) await st.run();
  } catch { /* 카운팅 실패는 응답에 영향 주지 않음 */ }
}

const ADMIN_TABLES = [
  "users", "settings", "holdings", "transactions", "reports",
  "events", "expenses", "notes", "files", "passkeys", "auth_attempts", "req_stats", "d1_usage", "history", "registry",
  "assets", "asset_snapshots",
];

const ADMIN_MENU_DEFS = [
  ["주식 보유", "SELECT COUNT(*) AS c, MAX(updated_at) AS fresh FROM holdings WHERE user_id = ? AND qty > 0"],
  ["거래내역", "SELECT COUNT(*) AS c, MAX(date) AS fresh FROM transactions WHERE user_id = ?"],
  ["리포트", "SELECT COUNT(*) AS c, MAX(date) AS fresh FROM reports WHERE user_id = ?"],
  ["일정", "SELECT COUNT(*) AS c, MAX(date) AS fresh FROM events WHERE user_id = ?"],
  ["지출", "SELECT COUNT(*) AS c, MAX(paid_at) AS fresh, MAX(updated_at) AS updated FROM expenses WHERE user_id = ?"],
  ["파일", "SELECT COUNT(*) AS c, MAX(created_at) AS fresh, COALESCE(SUM(COALESCE(size, length(data) * 3 / 4)), 0) AS bytes FROM files WHERE user_id = ?"],
  ["자산", "SELECT COUNT(*) AS c, MAX(updated_at) AS fresh FROM assets WHERE user_id = ?"],
];

const TABLE_COUNTS_SQL = "SELECT " + ADMIN_TABLES.map((t) => `(SELECT COUNT(*) FROM ${t}) AS "${t}"`).join(", ");


// 자동 스킬 크론 일정 (KST)과 사이트에 남는 실행 근거.
// 근거가 없는 조회 전용 스킬(wb)은 확인 불가로 표시한다 (지어내지 않음).
const SKILL_SCHEDULES = [
  { id: "dq", name: "dq 매일묵상", label: "매일 05:00", days: [0,1,2,3,4,5,6], hour: 5, min: 0, evidence: "qt_date" },
  { id: "gm", name: "gm 아침브리핑", label: "매일 08:30", days: [0,1,2,3,4,5,6], hour: 8, min: 30, evidence: "briefing_date" },
  { id: "ts", name: "ts 주식리포트", label: "평일 16:00", days: [1,2,3,4,5], hour: 16, min: 0, evidence: "report_date" },
  { id: "mo", name: "mo 메일정리", label: "화·목·토·일 19:00", days: [0,2,4,6], hour: 19, min: 0, evidence: "mail_date" },
  { id: "wb", name: "wb 주간예산", label: "월 08:16", days: [1], hour: 8, min: 16, evidence: null },
  { id: "cs", name: "cs 일정동기화", label: "월·목 14:00 + 즉시 훅", days: [1,4], hour: 14, min: 0, evidence: "cs_date" },
];
function lastExpectedRun(skill, k) {
  for (let back = 0; back < 14; back++) {
    const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - back, skill.hour, skill.min));
    if (!skill.days.includes(d.getUTCDay())) continue;
    if (d.getTime() <= k.getTime()) return d;
  }
  return null;
}
function skillStatuses(evidence, k) {
  return SKILL_SCHEDULES.map((skill) => {
    const expected = lastExpectedRun(skill, k);
    const expectedDate = expected ? expected.toISOString().slice(0, 10) : null;
    const ev = skill.evidence ? (evidence?.[skill.evidence] || null) : null;
    const evDate = ev ? String(ev).slice(0, 10) : null;
    let status = "unknown";
    if (skill.evidence) {
      if (evDate && expectedDate && evDate >= expectedDate) status = "ok";
      else if (expected && k.getTime() - expected.getTime() < 90 * 60000) status = "due";
      else status = "late";
    }
    return { id: skill.id, name: skill.name, schedule: skill.label,
      expected_at: expectedDate ? `${expectedDate} ${String(skill.hour).padStart(2,"0")}:${String(skill.min).padStart(2,"0")}` : null,
      evidence_at: evDate, status };
  });
}

async function adminStats(env, request) {
  const db = env.DB;
  await Promise.all([ensureReqStats(env), ensureD1Usage(env), ensureHistory(db), ensureRegistry(db), ensureAssets(db)]);
  // api_errors status 컬럼 마이그레이션 (없으면 그룹 조회가 통째로 비므로 먼저 보장)
  try {
    await db.prepare(`CREATE TABLE IF NOT EXISTS api_errors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      root TEXT, method TEXT, actor TEXT, message TEXT, stack TEXT)`).run();
    await db.prepare("ALTER TABLE api_errors ADD COLUMN status INTEGER").run();
  } catch { /* 이미 있음 */ }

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
  const kstHour = k.getUTCHours();
  const utcWindowStartDay = kstHour >= 9 ? today : dayAgo(1);
  const utcToday = new Date().toISOString().slice(0, 10);

  // 모든 독립 집계 쿼리를 병렬 실행 + 12개 테이블 행수는 단일 스칼라 서브쿼리로 통합
  const tStats = Date.now();
  const [
    totals,
    byGroup,
    byStatus,
    hourly,
    daily,
    errDaily,
    daily30,
    errDetail,
    apiErrorRows,
    counting,
    noteKinds,
    misc,
    tableCountsRow,
    workersToday,
    d1Today,
    d1Since,
    storage,
    sess,
    newsHealth,
    shortcutHealth,
    skillEvidence,
    ...menuRows
  ] = await Promise.all([
    one(`SELECT
      COALESCE(SUM(CASE WHEN day = ? THEN count END), 0) AS today,
      COALESCE(SUM(CASE WHEN day >= ? THEN count END), 0) AS d7,
      COALESCE(SUM(CASE WHEN day >= ? THEN count END), 0) AS d30,
      COALESCE(SUM(count), 0) AS total FROM req_stats`, today, dayAgo(6), dayAgo(29)),
    all(`SELECT path_group, SUM(count) AS c FROM req_stats WHERE day >= ?
         GROUP BY path_group ORDER BY c DESC LIMIT 15`, dayAgo(6)),
    all(`SELECT status_class, SUM(count) AS c FROM req_stats WHERE day >= ?
         GROUP BY status_class ORDER BY status_class`, dayAgo(6)),
    all(`SELECT hour, SUM(count) AS c FROM req_stats WHERE day = ?
         GROUP BY hour ORDER BY hour`, today),
    all(`SELECT day, SUM(count) AS c FROM req_stats WHERE day >= ?
         GROUP BY day ORDER BY day`, dayAgo(13)),
    all(`SELECT day, SUM(count) AS c FROM req_stats
         WHERE day >= ? AND status_class IN ('4xx', '5xx')
         GROUP BY day ORDER BY day`, dayAgo(13)),
    all(`SELECT day, SUM(count) AS c FROM req_stats WHERE day >= ?
         GROUP BY day ORDER BY day`, dayAgo(29)),
    all(`SELECT day, hour, path_group, method, status_class, SUM(count) AS c
         FROM req_stats
         WHERE day >= ? AND status_class IN ('4xx', '5xx')
         GROUP BY day, hour, path_group, method, status_class
         ORDER BY day DESC, hour DESC, c DESC LIMIT 50`, dayAgo(13)),
    all(`SELECT root, method, status, message, created_at FROM api_errors
         WHERE created_at >= datetime('now', '-30 days')
         ORDER BY created_at DESC LIMIT 1000`),
    one("SELECT MIN(day) AS since FROM req_stats"),
    all(`SELECT kind, COUNT(*) AS c, MAX(updated_at) AS fresh,
                COALESCE(SUM(length(COALESCE(body, ''))), 0) AS chars
         FROM notes WHERE user_id = ? GROUP BY kind`, USER_ID),
    one(`SELECT (SELECT COUNT(*) FROM users) AS users,
                (SELECT COUNT(*) FROM passkeys WHERE user_id = ?) AS passkeys,
                (SELECT MAX(created_at) FROM passkeys WHERE user_id = ?) AS passkey_fresh`,
        USER_ID, USER_ID),
    one(TABLE_COUNTS_SQL),
    one(`SELECT COALESCE(SUM(count), 0) AS c FROM req_stats
         WHERE (day = ? AND hour >= 9) OR day > ?`, utcWindowStartDay, utcWindowStartDay),
    one("SELECT rows_read, rows_written, queries FROM d1_usage WHERE day = ?", utcToday),
    one("SELECT MIN(day) AS since FROM d1_usage"),
    one(`SELECT
           (SELECT COALESCE(SUM(length(CAST(COALESCE(body, '') AS BLOB))
                              + length(CAST(COALESCE(title, '') AS BLOB))
                              + length(CAST(COALESCE(meta, '') AS BLOB))), 0) FROM notes)
         + (SELECT COALESCE(SUM(length(COALESCE(data, ''))), 0) FROM files)
         + (SELECT COALESCE(SUM(length(CAST(COALESCE(body, '') AS BLOB))), 0) FROM reports)
         + (SELECT COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) FROM history)
           AS bytes`),
    sessionPayload(request, env),
    one(`SELECT COUNT(*) AS c, MAX(created_at) AS fresh,
           COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-26 hours') THEN 1 ELSE 0 END), 0) AS recent
         FROM news_items`),
    one(`SELECT (SELECT COUNT(*) FROM shortcut_tokens) AS tokens,
           (SELECT MAX(last_used_at) FROM shortcut_tokens) AS token_fresh,
           (SELECT MAX(created_at) FROM history WHERE actor = '단축어') AS history_fresh`),
    one(`SELECT
           (SELECT MAX(date) FROM notes WHERE user_id = ? AND kind = 'qt') AS qt_date,
           (SELECT MAX(date) FROM notes WHERE user_id = ? AND kind = 'briefing') AS briefing_date,
           (SELECT MAX(date) FROM notes WHERE user_id = ? AND kind = 'mail') AS mail_date,
           (SELECT MAX(date) FROM reports WHERE user_id = ?) AS report_date,
           (SELECT MAX(created_at) FROM history WHERE actor = '스킬' AND entity = 'events') AS cs_date`,
        USER_ID, USER_ID, USER_ID, USER_ID),
    ...ADMIN_MENU_DEFS.map(([, sql]) => one(sql, USER_ID)),
  ]);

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
  const quota = {
    limits: CF_LIMITS,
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

  return {
    server_time: new Date().toISOString(),
    health: { db_ok: dbOk, db_ms: dbMs, session_exp: sess?.exp ?? null },
    health_extra: {
      news: { count: newsHealth?.c ?? null, recent_26h: newsHealth?.recent ?? null, fresh: newsHealth?.fresh ?? null },
      shortcut: { tokens: shortcutHealth?.tokens ?? null,
        fresh: shortcutHealth?.token_fresh || shortcutHealth?.history_fresh || null },
      errors_24h: apiErrorRows.filter((x) =>
        x.created_at >= new Date(Date.now() - 86400000).toISOString().slice(0, 19).replace("T", " ")).length,
    },
    skills: skillStatuses(skillEvidence, k),
    // 성능 실측: 기준선(최적화 전)과 이번 요청의 서버 실측값
    perf: {
      baseline: PERF_BASELINE,
      current: { db_ms: dbMs, stats_ms: Date.now() - tStats },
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

// 인프라 구성도 그림: 바이너리라 GitHub 텍스트 푸시로 repo에 못 올라가므로
// 아이콘과 같은 방식으로 워커에 내장한다 (원본 PNG의 무손실 WebP, 픽셀 동일).
const INFRA_DIAGRAM_B64 = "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";
function infraDiagramResponse() {
  const bin = atob(INFRA_DIAGRAM_B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: {
      "content-type": "image/webp",
      "cache-control": "private, max-age=86400",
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
<link rel="stylesheet" as="style" crossorigin href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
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
  const authed = await sessionValid(request, env);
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
    return onRequest({ request, env, ctx, params: { path } });
  }
  if (!authed) {
    const next = url.pathname + url.search;
    const loc = next === "/" ? "/login" : "/login?next=" + encodeURIComponent(next);
    return new Response(null, {
      status: 302,
      headers: { ...SECURITY_HEADERS, "cache-control": "no-store", location: loc },
    });
  }
  // 인프라 구성도 그림은 로그인 세션에서만 서빙한다 (위 !authed 차단 뒤)
  if (isRead && url.pathname === "/infra-diagram.webp") return infraDiagramResponse();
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

