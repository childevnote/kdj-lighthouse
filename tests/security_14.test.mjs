// '바이브코딩 앱 해커 14가지' 대조 후속 수정 검증:
// 임베드 자리표시 위조 차단 · 음수 금액/수량 차단 · 혜택 상한 ·
// API 토큰 무차별 대입 제한 · 패스키 목록/삭제(마지막 1개 보호) · 정렬 프로토타입 가드
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { renderMarkdown } from "../public/js/markdown.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();
const TOKEN = { authorization: "Bearer test-token" };

async function call(method, path, body, headers = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, headers: res.headers,
    data: await res.clone().json().catch(() => null) };
}
const sessionCookie = () => {
  const payload = `v1.${Date.now() + 86400000}`;
  const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
  return { cookie: `kdj_session=${payload}.${sig}` };
};

// ⑪ 임베드 자리표시 위조: 본문에 직접 쓴 @@EMBED@@는 iframe이 되지 않는다
{
  const forged = renderMarkdown("@@EMBED:https%3A%2F%2Fevil.example%2F@@");
  check("위조 임베드 자리표시 차단", !forged.includes("<iframe"));
  const js = renderMarkdown("@@EMBED:javascript%3Aalert(1)@@");
  check("javascript: 임베드 차단", !js.includes("<iframe"));
  const ok = renderMarkdown('<embed url="https://www.youtube.com/watch?v=dQw4w9WgXcQ" />');
  check("허용 목록 임베드는 정상", ok.includes("<iframe") && ok.includes("youtube"));
  const pdfHttp = renderMarkdown('<pdf src="http://evil.example/x.pdf" />');
  check("http PDF 임베드 차단", !pdfHttp.includes("<iframe"));
}

// ⑤ 음수 금액·수량 차단 (지출/보유/리포트/예산)
{
  check("음수 지출 차단", (await call("POST", "/api/expenses",
    { name: "x", amount: -1000, actual: -1000 }, TOKEN)).status === 400);
  const created = await call("POST", "/api/expenses",
    { name: "정상", amount: 10000, actual: 10000 }, TOKEN);
  check("정상 지출 허용", created.status === 200);
  check("음수 지출 PATCH 차단", (await call("PATCH", `/api/expenses/${created.data.id}`,
    { card_discount: -5 }, TOKEN)).status === 400);
  check("음수 보유 수량 차단", (await call("POST", "/api/holdings",
    { name: "종목", account: "계좌", qty: -5 }, TOKEN)).status === 400);
  check("목표비중 1 초과 차단", (await call("POST", "/api/holdings",
    { name: "종목", account: "계좌", qty: 1, target_weight: 1.5 }, TOKEN)).status === 400);
  check("음수 리포트 총평가 차단", (await call("POST", "/api/reports",
    { date: "2026-12-20", kind: "daily", total_eval_krw: -1 }, TOKEN)).status === 400);
  check("음수 수익률 리포트 허용", (await call("POST", "/api/reports",
    { date: "2026-12-20", kind: "daily", total_eval_krw: 100, return_rate: -0.1 }, TOKEN)).status === 200);
  check("음수 월 예산 차단", (await call("PUT", "/api/settings",
    { month_budget: -100 }, TOKEN)).status === 400);
}

// ⑨ API 토큰 무차별 대입: 틀린 토큰 반복 시 429
{
  let last;
  for (let i = 0; i < 12; i++) {
    last = await call("GET", "/api/ping", null,
      { authorization: "Bearer wrong-" + i, "cf-connecting-ip": "203.0.113.99" });
  }
  check("틀린 API 토큰 반복 시 429", last.status === 429);
  check("올바른 토큰은 다른 IP에서 정상",
    (await call("GET", "/api/ping", null,
      { ...TOKEN, "cf-connecting-ip": "198.51.100.7" })).status === 200);
}

// ⑧ 패스키 목록/삭제: 세션 전용, 마지막 1개 보호
{
  sqlite.prepare("INSERT INTO passkeys (user_id, credential_id, public_key) VALUES (1, 'cred-aaaaaa', '{}')").run();
  sqlite.prepare("INSERT INTO passkeys (user_id, credential_id, public_key) VALUES (1, 'cred-bbbbbb', '{}')").run();
  check("토큰으로 패스키 목록 차단",
    (await call("GET", "/api/admin/passkeys", null, TOKEN)).status === 403);
  const list = await call("GET", "/api/admin/passkeys", null, sessionCookie());
  check("세션 패스키 목록", list.status === 200 && list.data.passkeys.length === 2
    && !JSON.stringify(list.data).includes("public_key"));
  const id = list.data.passkeys[0].id;
  check("패스키 삭제", (await call("DELETE", `/api/admin/passkeys/${id}`, null, sessionCookie())).status === 200);
  const rest = await call("GET", "/api/admin/passkeys", null, sessionCookie());
  const lastId = rest.data.passkeys[0].id;
  check("마지막 패스키 삭제 차단",
    (await call("DELETE", `/api/admin/passkeys/${lastId}`, null, sessionCookie())).status === 400);
}

// ⑭ 정렬 키 프로토타입 가드
{
  const r = await call("GET", "/api/notes?kind=qt&sort=__proto__", null, TOKEN);
  check("sort=__proto__ 500 아님", r.status === 200);
}

// ⑬ .gitignore에 .env 포함
{
  const gi = readFileSync(new URL("../.gitignore", import.meta.url), "utf8");
  check(".gitignore .env 포함", /^\.env$/m.test(gi) && gi.includes("seed_*.sql"));
}

finish();
