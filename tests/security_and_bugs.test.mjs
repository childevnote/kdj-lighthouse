// 보안 강화 및 회귀 버그 검증 (WebAuthn 카운터·챌린지 만료, 파일 XSS 차단, PATCH 날짜 역전,
// 잘못된 JSON/ID 처리, settings API, 툴팁 XSS-안전 직렬화, 노트 뷰 스코핑)
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;

import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();
const authH = { cookie: SESSION_COOKIE, "content-type": "application/json" };

async function call(method, path, body, headers = authH) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers,
    body: typeof body === "string" ? body : body ? JSON.stringify(body) : undefined,
  }), env, {});
  return {
    status: res.status,
    headers: res.headers,
    data: await res.clone().json().catch(() => null),
    text: await res.text(),
  };
}

// 1. 보안 헤더 확인
{
  const r = await call("GET", "/api/ping");
  check("API 보안 헤더 nosniff + no-store",
    r.headers.get("x-content-type-options") === "nosniff"
    && r.headers.get("cache-control") === "no-store"
    && r.headers.get("x-frame-options") === "DENY");
  const login = await call("GET", "/login", null, {});
  check("로그인 페이지 보안 헤더 + password 마스킹",
    login.status === 200
    && login.headers.get("x-content-type-options") === "nosniff"
    && login.text.includes('type="password"'));
}

// 2. 잘못된 JSON / ID → 400 (500 아님)
{
  const badJson = await call("POST", "/api/events", "{broken json");
  check("깨진 JSON 요청 → 400", badJson.status === 400);
  const badId = await call("GET", "/api/notes/12abc");
  check("문자 섞인 ID → 400", badId.status === 400);
  const zeroId = await call("DELETE", "/api/events/0");
  check("0 ID → 400", zeroId.status === 400);
}

// 3. PATCH /api/events/:id 날짜 역전 방지
{
  const created = await call("POST", "/api/events", {
    title: "기간 테스트", date: "2026-12-20", end_date: "2026-12-22",
  });
  const id = created.data.id;
  const inv1 = await call("PATCH", `/api/events/${id}`, { end_date: "2026-12-19" });
  check("PATCH 종료일 < 기존 시작일 → 400", inv1.status === 400);
  const inv2 = await call("PATCH", `/api/events/${id}`, { date: "2026-12-25" });
  check("PATCH 시작일 > 기존 종료일 → 400", inv2.status === 400);
  const ok = await call("PATCH", `/api/events/${id}`, { date: "2026-12-25", end_date: "2026-12-27" });
  check("PATCH 정상 동시 이동 → 200", ok.status === 200);
}

// 4. 파일 서빙 XSS 차단 (HTML/SVG → attachment + sandbox + application/octet-stream)
{
  sqlite.prepare("INSERT INTO files (user_id, name, mime, size, data, source_ref) VALUES (1, ?, ?, ?, ?, ?)")
    .run("evil.svg", "image/svg+xml", 12, Buffer.from("<svg onload=1>").toString("base64"), "ref-svg");
  const svgId = sqlite.prepare("SELECT id FROM files WHERE source_ref = 'ref-svg'").get().id;
  const r = await call("GET", `/api/files/${svgId}`, null, { cookie: SESSION_COOKIE });
  check("SVG 파일 attachment 강제 + sandbox CSP",
    r.status === 200
    && r.headers.get("content-type") === "application/octet-stream"
    && r.headers.get("content-disposition")?.startsWith("attachment;")
    && r.headers.get("content-security-policy") === "sandbox"
    && r.headers.get("x-content-type-options") === "nosniff");
}

// 5. settings API CRUD (단건 + 일괄 + JSON 직렬화)
{
  const put = await call("PUT", "/api/settings/month_budget", { value: 800000 });
  check("settings PUT 단건 200", put.status === 200 && put.data.ok === true);
  const bulk = await call("PUT", "/api/settings", { fx_callout: { avg: 1350 }, theme: "dark" });
  check("settings PUT 일괄 200", bulk.status === 200 && bulk.data.keys?.length === 2);
  const get = await call("GET", "/api/settings");
  check("settings GET 반영 확인",
    get.status === 200
    && Number(get.data.settings.month_budget) === 800000
    && get.data.settings.fx_callout?.avg === 1350
    && get.data.settings.theme === "dark");
  const badKey = await call("PUT", "/api/settings/bad$key", { value: 1 });
  check("settings 잘못된 키 400", badKey.status === 400);
  const badBulk = await call("PUT", "/api/settings", { "bad$key": 1 });
  check("settings 일괄 잘못된 키 400", badBulk.status === 400);
}

// 6. WebAuthn 카운터 역행/재사용 차단 + 챌린지 쿠키 삭제 확인
{
  const b64u = (buf) => Buffer.from(buf).toString("base64url");
  const b64uDec = (s) => new Uint8Array(Buffer.from(s, "base64url"));
  function cbor(v) {
    if (typeof v === "number") {
      if (v >= 0) return v < 24 ? Buffer.from([v]) : Buffer.from([0x18, v]);
      const n = -1 - v;
      return n < 24 ? Buffer.from([0x20 | n]) : Buffer.from([0x38, n]);
    }
    if (v instanceof Uint8Array) {
      const head = v.length < 24 ? Buffer.from([0x40 | v.length]) : Buffer.from([0x58, v.length]);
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
    throw new Error("cbor");
  }
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const credId = crypto.getRandomValues(new Uint8Array(32));
  const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("kdj-lighthouse.pages.dev")));
  const regOpt = await call("POST", "/auth/register/options", { setup_code: "setup1234" }, { "content-type": "application/json" });
  const regCookie = regOpt.headers.get("set-cookie").split(";")[0];
  const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, b64uDec(jwk.x)], [-3, b64uDec(jwk.y)]]);
  const authDataReg = Buffer.concat([
    Buffer.from(rpHash), Buffer.from([0x45]), Buffer.from([0, 0, 0, 0]),
    Buffer.alloc(16), Buffer.from([0, credId.length]), Buffer.from(credId), cbor(cose),
  ]);
  const attObj = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(authDataReg)]]));
  const regVer = await call("POST", "/auth/register/verify", {
    setup_code: "setup1234",
    response: {
      clientDataJSON: b64u(Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: regOpt.data.challenge, origin: HOST }))),
      attestationObject: b64u(attObj),
    },
  }, { "content-type": "application/json", cookie: regCookie });
  check("등록 시 kdj_chal 만료 헤더 포함",
    regVer.status === 200 && regVer.headers.get("set-cookie")?.includes("kdj_chal=;"));

  async function doLogin(counterNum) {
    const lo = await call("POST", "/auth/login/options", {}, { "content-type": "application/json" });
    const lCookie = lo.headers.get("set-cookie").split(";")[0];
    const ctr = Buffer.alloc(4);
    ctr.writeUInt32BE(counterNum, 0);
    const ad = Buffer.concat([Buffer.from(rpHash), Buffer.from([0x05]), ctr]);
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: lo.data.challenge, origin: HOST }));
    const ch = new Uint8Array(await crypto.subtle.digest("SHA-256", cd));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, Buffer.concat([ad, Buffer.from(ch)])));
    const derInt = (b) => { let v = Buffer.from(b); while (v.length > 1 && v[0] === 0 && !(v[1] & 0x80)) v = v.slice(1); if (v[0] & 0x80) v = Buffer.concat([Buffer.from([0]), v]); return Buffer.concat([Buffer.from([2, v.length]), v]); };
    const body = Buffer.concat([derInt(raw.slice(0, 32)), derInt(raw.slice(32))]);
    const der = Buffer.concat([Buffer.from([0x30, body.length]), body]);
    return call("POST", "/auth/login/verify", {
      id: b64u(credId),
      response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(der) },
    }, { "content-type": "application/json", cookie: lCookie });
  }
  const ok1 = await doLogin(5);
  check("signCount=5 정상 로그인 + 챌린지 만료",
    ok1.status === 200 && ok1.headers.get("set-cookie")?.includes("kdj_chal=;"));
  const replay = await doLogin(5);
  check("signCount=5 재사용(복제기) 차단 → 400", replay.status === 400);
  const rollback = await doLogin(3);
  check("signCount=3 역행 차단 → 400", rollback.status === 400);
  const ok2 = await doLogin(6);
  check("signCount=6 증가 정상 로그인 → 200", ok2.status === 200);
}

// 7. 프론트엔드 보안/구조 정적 회귀 검증 (툴팁 innerHTML 금지 + 노트 뷰 스코핑 확인)
{
  const uiSrc = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
  const showTipFn = uiSrc.slice(uiSrc.indexOf("export function showTip"), uiSrc.indexOf("export function hideTip"));
  check("showTip innerHTML 미사용 (DOM XSS 차단)", !showTipFn.includes("innerHTML"));

  const notesSrc = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
  check("notes 뷰 전역 #note-back/#nt-save 미사용 (스코핑 준수)",
    !notesSrc.includes('$("#note-') && !notesSrc.includes('$("#nt-'));

  const cssSrc = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  check("카드 배치 이동/크기 조절 UI 제거됨",
    !cssSrc.includes(".resize-grip") && !cssSrc.includes(".drag-handle")
    && !uiSrc.includes("enhanceLayout") && !uiSrc.includes("resetLayout"));

  const adminSrc = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
  check("관리 테이블명 미정의 --font-mono 폴백(자간 벌어짐) 미사용",
    !adminSrc.includes("--font-mono") && adminSrc.includes('class="name mono"'));
}

// 8. 304 Not Modified 정적 자산 응답 처리 (workerd null-body 호환)
{
  const env304 = createEnv(sqlite, {
    ASSETS: { fetch: async () => new Response(null, { status: 304, headers: { etag: '"v1"' } }) },
  });
  const res304 = await worker.fetch(new Request(HOST + "/manifest.webmanifest"), env304, {});
  check("304 자산 응답 보안 헤더 정상 처리",
    res304.status === 304 && res304.headers.get("x-content-type-options") === "nosniff");
}

// 9. AUTH_SECRET 미설정 시 내부 정보 미노출 + 정중한 오류 응답
{
  const envNoSecret = createEnv(sqlite, { AUTH_SECRET: "" });
  const res = await worker.fetch(new Request(HOST + "/auth/login/options", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }), envNoSecret, {});
  const body = await res.json();
  check("AUTH_SECRET 누락 시 500 + 내부 키/HMAC 문구 비노출",
    res.status === 500
    && !body.error.includes("AUTH_SECRET")
    && !body.error.includes("HMAC")
    && body.error.includes("인증 설정"));
}

// 10. PATCH /api/expenses/:id 부분 수정 + month 자동 갱신 + 검증
{
  const created = await call("POST", "/api/expenses", {
    name: "점심", paid_at: "2026-11-10T12:00", amount: 12000, actual: 12000, category: "식비",
  });
  const id = created.data.id;
  const p = await call("PATCH", `/api/expenses/${id}`, {
    paid_at: "2026-12-05T13:00", amount: 15000, method: "신용카드",
  });
  check("PATCH expenses 200", p.status === 200 && p.data.ok === true);
  const row = sqlite.prepare("SELECT paid_at, amount, method, month FROM expenses WHERE id = ?").get(id);
  check("PATCH expenses 반영 + month 자동 갱신",
    row.paid_at === "2026-12-05T13:00" && row.amount === 15000 && row.method === "신용카드" && row.month === "2026-12");
  const badNum = await call("PATCH", `/api/expenses/${id}`, { amount: "not-a-num" });
  check("PATCH expenses 숫자 오류 → 400", badNum.status === 400);
}

// 11. POST /api/holdings 업서트 + 검증
{
  const h1 = await call("POST", "/api/holdings", {
    name: "국내지수ETF", account: "계좌B", ticker: "000000", market: "국내", qty: 10, avg_price: 20000,
  });
  check("POST holdings 생성 200", h1.status === 200 && h1.data.ok === true);
  const h2 = await call("POST", "/api/holdings", {
    name: "국내지수ETF", account: "계좌B", ticker: "000000", market: "국내", qty: 15, avg_price: 21000,
  });
  check("POST holdings 업서트 200", h2.status === 200 && h2.data.ok === true);
  const row = sqlite.prepare("SELECT qty, avg_price FROM holdings WHERE account = '계좌B' AND name = '국내지수ETF'").get();
  check("POST holdings 업서트 값 반영", row?.qty === 15 && row?.avg_price === 21000);
  const bad = await call("POST", "/api/holdings", { name: "누락" });
  check("POST holdings 필수값 누락 → 400", bad.status === 400);
}

// 12. GET /api/admin/stats는 세션 쿠키 전용 (API_TOKEN 단독 거부)
{
  const r = await call("GET", "/api/admin/stats", null, { authorization: "Bearer test-token" });
  check("admin/stats API_TOKEN 단독 접근 → 403", r.status === 403);
}

// 13. env의 비열거/프로토타입 시크릿이 trackedEnv 래핑 후에도 유실되지 않음
{
  const proto = {};
  Object.defineProperty(proto, "AUTH_SECRET", {
    get() { return "proto-secret-value"; },
    enumerable: false,
  });
  const protoEnv = Object.create(proto);
  protoEnv.DB = env.DB;
  const res = await worker.fetch(new Request(HOST + "/auth/login/options", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }), protoEnv, {});
  check("비열거/프로토타입 AUTH_SECRET 정상 서명 → 200",
    res.status === 200 && res.headers.get("set-cookie")?.includes("kdj_chal="));
}

finish();
