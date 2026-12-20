// 패스키 인증 로컬 검증: 가상 인증기로 등록→로그인→게이트 확인
// 실행: node tests/auth.test.mjs
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const b64uDec = (s) => new Uint8Array(Buffer.from(s, "base64url"));

// 최소 CBOR 인코더 (테스트용)
function cbor(v) {
  if (typeof v === "number") {
    if (v >= 0) return v < 24 ? Buffer.from([v]) : Buffer.from([0x18, v]);
    const n = -1 - v;
    return n < 24 ? Buffer.from([0x20 | n]) : Buffer.from([0x38, n]);
  }
  if (v instanceof Uint8Array) {
    const head = v.length < 24 ? Buffer.from([0x40 | v.length])
      : v.length < 256 ? Buffer.from([0x58, v.length])
      : Buffer.from([0x59, v.length >> 8, v.length & 0xff]);
    return Buffer.concat([head, Buffer.from(v)]);
  }
  if (typeof v === "string") {
    const b = Buffer.from(v);
    return Buffer.concat([Buffer.from([0x60 | b.length]), b]);
  }
  if (v instanceof Map) {
    const parts = [Buffer.from([0xa0 | v.size])];
    for (const [k, val] of v) parts.push(cbor(k), cbor(val));
    return Buffer.concat(parts);
  }
  throw new Error("cbor enc " + typeof v);
}

async function call(method, path, body, cookie) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  const setCookie = res.headers.get("set-cookie");
  let data = null;
  try { data = await res.clone().json(); } catch {}
  return { status: res.status, data, setCookie, text: await res.text() };
}
const cookieOf = (sc) => sc.split(";")[0];

// 게이트: 비로그인
let r = await call("GET", "/");
check("비로그인 / → /login 리다이렉트", r.status === 302);
r = await call("GET", "/api/summary");
check("비로그인 /api → 401", r.status === 401);
r = await call("GET", "/login");
check("로그인 페이지 200", r.status === 200 && r.text.includes("패스키로 로그인"));

// 등록: 틀린 코드
r = await call("POST", "/auth/register/options", { setup_code: "wrong" });
check("틀린 설정 코드 → 403", r.status === 403);

// 가상 인증기 키 생성
const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
const credId = crypto.getRandomValues(new Uint8Array(32));

// 등록 옵션
r = await call("POST", "/auth/register/options", { setup_code: "setup1234" });
check("등록 옵션 200", r.status === 200 && !!r.data.challenge);
const regChallenge = r.data.challenge;
const regCookie = cookieOf(r.setCookie);

// attestationObject 구성
const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("kdj-lighthouse.pages.dev")));
const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, b64uDec(jwk.x)], [-3, b64uDec(jwk.y)]]);
const authDataReg = Buffer.concat([
  Buffer.from(rpHash), Buffer.from([0x45]), Buffer.from([0, 0, 0, 0]),
  Buffer.alloc(16), Buffer.from([credId.length >> 8, credId.length & 0xff]),
  Buffer.from(credId), cbor(cose),
]);
const attObj = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(authDataReg)]]));
const clientDataReg = JSON.stringify({ type: "webauthn.create", challenge: regChallenge, origin: HOST });

r = await call("POST", "/auth/register/verify", {
  setup_code: "setup1234",
  response: { clientDataJSON: b64u(Buffer.from(clientDataReg)), attestationObject: b64u(attObj), transports: ["internal"] },
}, regCookie);
check("등록 완료 + 세션 쿠키", r.status === 200 && r.setCookie?.includes("kdj_session="), JSON.stringify(r.data));
const session = cookieOf(r.setCookie);

r = await call("GET", "/", null, session);
check("세션으로 / 접근", r.status === 200 && r.text === "APP");

// 로그인
r = await call("POST", "/auth/login/options", {});
check("로그인 옵션에 등록 크리덴셜 포함", r.status === 200 && r.data.allowCredentials[0].id === b64u(credId));
const loginChallenge = r.data.challenge;
const loginCookie = cookieOf(r.setCookie);
const authData = Buffer.concat([Buffer.from(rpHash), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: loginChallenge, origin: HOST }));
const clientHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientData));
const rawSig = new Uint8Array(await crypto.subtle.sign(
  { name: "ECDSA", hash: "SHA-256" }, keyPair.privateKey,
  Buffer.concat([authData, Buffer.from(clientHash)])));
// raw -> DER
const derInt = (b) => { let v = Buffer.from(b); while (v.length > 1 && v[0] === 0 && !(v[1] & 0x80)) v = v.slice(1); if (v[0] & 0x80) v = Buffer.concat([Buffer.from([0]), v]); return Buffer.concat([Buffer.from([2, v.length]), v]); };
const derBody = Buffer.concat([derInt(rawSig.slice(0, 32)), derInt(rawSig.slice(32))]);
const derSig = Buffer.concat([Buffer.from([0x30, derBody.length]), derBody]);

r = await call("POST", "/auth/login/verify", {
  id: b64u(credId),
  response: { clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(derSig) },
}, loginCookie);
check("로그인 성공 + 세션", r.status === 200 && r.setCookie?.includes("kdj_session="), JSON.stringify(r.data));

// 위조 서명 거부
r = await call("POST", "/auth/login/options", {});
const badCookie = cookieOf(r.setCookie);
const badClient = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: r.data.challenge, origin: HOST }));
r = await call("POST", "/auth/login/verify", {
  id: b64u(credId),
  response: { clientDataJSON: b64u(badClient), authenticatorData: b64u(authData), signature: b64u(derSig) },
}, badCookie);
check("다른 challenge 서명 거부", r.status === 400);

finish();
