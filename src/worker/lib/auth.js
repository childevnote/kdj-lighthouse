import {
  DEFAULT_USER_ID,
  SESSION_TTL_SEC,
  CHALLENGE_TTL_SEC,
  SECURITY_HEADERS,
  enc,
  dec,
} from "../config.js";
import {
  HttpError,
  json,
  parseJsonBody,
  b64u,
  b64uDecode,
  timingSafeEq,
} from "./http.js";
import { ensureOnce } from "./db.js";
import { recordHistory } from "./history.js";

// ============================================================================
// Layer 2: Authentication · Session · WebAuthn (Passkey)
// ============================================================================

const hmacKeyCache = new Map();

export async function getHmacKey(secret) {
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

export async function hmac(secret, msg) {
  const key = await getHmacKey(secret);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}

export async function signedToken(env, payload) {
  if (!env.AUTH_SECRET) {
    console.error("[auth] AUTH_SECRET environment variable is not configured");
    throw new HttpError(500, "서버 인증 설정이 완료되지 않았습니다. 관리자에게 문의해주세요.");
  }
  return payload + "." + (await hmac(env.AUTH_SECRET, payload));
}

export async function verifyToken(env, token) {
  if (!token || !env.AUTH_SECRET) return null;
  const i = token.lastIndexOf(".");
  if (i < 0) return null;
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  return timingSafeEq(sig, await hmac(env.AUTH_SECRET, payload)) ? payload : null;
}

export function authorized(request, env) {
  const token = env.API_TOKEN;
  if (!token) return false;
  const header = request.headers.get("authorization") || "";
  return timingSafeEq(header, `Bearer ${token}`);
}

// API 토큰(스킬 자동화) 허용 범위: 스킬이 실제 쓰는 엔드포인트·메서드만.
// DELETE·admin·files·search·assets 쓰기 등은 로그인 세션 전용.
export const TOKEN_GET_ROOTS = new Set([
  "summary", "fx", "indices", "weather", "holdings", "transactions", "reports", "events",
  "expenses", "notes", "settings", "registry", "assets", "ping",
]);
export function tokenAllowed(method, segs) {
  const root = segs[0] || "";
  if (method === "GET") return TOKEN_GET_ROOTS.has(root) && segs.length <= 2;
  if (method === "POST" && root === "holdings" && segs.length === 1) return true;
  if (method === "PUT" && root === "holdings" && segs.length === 2) return true;
  if (method === "POST" && root === "reports" && segs.length === 1) return true;
  if (method === "POST" && root === "transactions" && segs.length === 1) return true;
  if (method === "POST" && root === "notes" && segs.length === 1) return true;
  if (method === "PUT" && root === "notes" && segs.length === 2) return true;
  if (method === "PATCH" && root === "notes" && segs.length === 2) return true; // 고정·제목만
  if (method === "POST" && root === "expenses" && segs.length === 1) return true;
  if (method === "PATCH" && root === "expenses" && segs.length === 2) return true;
  if (method === "POST" && root === "events" && segs.length === 1) return true;
  if (method === "PATCH" && root === "events" && segs.length === 2) return true;
  if (method === "PUT" && root === "settings" && segs.length <= 2) return true;
  if (method === "POST" && root === "registry" && segs.length === 3 && segs[2] === "applied") return true;
  // 스킬 레지스트리 현행화(주기 표기·삭제된 스킬 행 정리)는 자동화 토큰으로 허용
  if (method === "PUT" && root === "registry" && segs.length === 2) return true;
  if (method === "DELETE" && root === "registry" && segs.length === 2) return true;
  return false;
}

export function cookieVal(request, name) {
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
const SESSION_VER_CACHE_MAX = 256;
const sessionVerCache = new Map(); // userId -> { ver, at }
export function setSessionVersionCache(uid, ver, at = Date.now()) {
  if (sessionVerCache.size >= SESSION_VER_CACHE_MAX && !sessionVerCache.has(uid)) {
    sessionVerCache.delete(sessionVerCache.keys().next().value);
  }
  sessionVerCache.set(uid, { ver, at });
}
export async function currentSessionVersion(env, userId = DEFAULT_USER_ID) {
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
  setSessionVersionCache(uid, ver, Date.now());
  return ver;
}

export async function sessionPayload(request, env) {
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

export async function sessionValid(request, env) {
  return (await sessionPayload(request, env)) !== null;
}

export async function sessionCookie(env, userId = DEFAULT_USER_ID) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  const exp = Date.now() + SESSION_TTL_SEC * 1000;
  const ver = await currentSessionVersion(env, uid);
  const raw = uid === DEFAULT_USER_ID ? `v1.${exp}.${ver}` : `v1.${exp}.${ver}.${uid}`;
  const token = await signedToken(env, raw);
  return `kdj_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SEC}`;
}

export async function challengeCookie(env, purpose, challenge) {
  const token = await signedToken(env, `${purpose}.${challenge}.${Date.now() + CHALLENGE_TTL_SEC * 1000}`);
  return `kdj_chal=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${CHALLENGE_TTL_SEC}`;
}

export function clearChallengeCookie() {
  return "kdj_chal=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
}

export async function readChallenge(request, env, purpose) {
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
export const AUTH_RATE_WINDOW_MS = 10 * 60 * 1000;
export const AUTH_RATE_MAX_FAILS = 10;
export const AUTH_RATE_BLOCK_MS = 15 * 60 * 1000;
export const AUTH_OPTIONS_MAX = 30; // 로그인 옵션 발급 자체의 남용 방지 (10분당)

export const AUTH_ATTEMPTS_DDL = `CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
)`;

const authAttemptsReadyByDb = new WeakSet();
export function ensureAuthAttempts(db) {
  return ensureOnce(authAttemptsReadyByDb, db, async () => {
    await db.prepare(AUTH_ATTEMPTS_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_auth_attempts_updated ON auth_attempts(updated_at)").run();
  });
}

export function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "unknown";
}

// 제한 단위: 설정 코드(register)는 단일 사용자 사이트 특성상 전역 카운터로
// IP 회전 우회를 막고, 로그인 계열은 서브넷(IPv4 /24 · IPv6 /64) 단위로 묶는다.
export function authRateIdentity(scope, request) {
  if (scope === "register") return "global";
  const ip = clientIp(request);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.split(".").slice(0, 3).join(".") + ".0/24";
  if (ip.includes(":")) return ip.split(":").slice(0, 4).join(":") + "::/64";
  return ip;
}

export async function authRateKey(scope, request) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(`${scope}:${authRateIdentity(scope, request)}`));
  return `${scope}:${b64u(digest)}`;
}

// 차단 중이면 남은 초, 아니면 0
export async function authRateRetryAfter(db, scope, request) {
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

export async function recordAuthFailure(db, scope, request, maxFails = AUTH_RATE_MAX_FAILS) {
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

export async function clearAuthFailures(db, scope, request) {
  try {
    await ensureAuthAttempts(db);
    const key = await authRateKey(scope, request);
    await db.prepare("DELETE FROM auth_attempts WHERE key = ?").bind(key).run();
  } catch (e) {
    console.error("[auth-rate] clear failed", e);
  }
}

export function tooManyAttempts(retryAfterSec) {
  return json(
    { error: "시도가 너무 많습니다. 잠시 후 다시 시도해주세요." },
    429,
    [["retry-after", String(retryAfterSec)]]
  );
}

// 최소 CBOR 디코더 (attestationObject / COSE 키용)
export function cborDecode(buf, offset = 0) {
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

export function coseToJwk(cose) {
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

export function derToRaw(der) {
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

export async function verifyAssertion(stored, authData, clientDataJSON, signature) {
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

export function checkClientData(clientDataJSON, expectedType, expectedChallenge, origin) {
  const cd = JSON.parse(dec.decode(clientDataJSON));
  return cd.type === expectedType && cd.challenge === expectedChallenge && cd.origin === origin;
}

export async function verifyRpHash(authData, rpId) {
  if (authData.length < 37) return false;
  const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(rpId)));
  return timingSafeEq(b64u(authData.slice(0, 32)), b64u(rpHash));
}

export function csrfDenied(request, origin) {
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

export async function authRoute(request, env, url) {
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
