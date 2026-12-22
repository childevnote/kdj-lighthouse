// 보안 강화 검증: 보안 헤더·CSP 해시·쿠키 속성·인증 시도 횟수 제한(429)·오류 정보 비노출
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();

async function call(method, path, body, headers = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return {
    status: res.status,
    headers: res.headers,
    data: await res.clone().json().catch(() => null),
    text: await res.text(),
  };
}
const ip = (addr) => ({ "cf-connecting-ip": addr });

// 1. 보안 헤더 (로그인 페이지·API·리다이렉트·아이콘)
{
  const login = await call("GET", "/login");
  const csp = login.headers.get("content-security-policy") || "";
  check("CSP 존재 + frame-ancestors/object-src 차단",
    csp.includes("default-src 'self'")
    && csp.includes("frame-ancestors 'none'")
    && csp.includes("object-src 'none'")
    && csp.includes("connect-src 'self'"));
  check("Permissions-Policy + HSTS + COOP/CORP",
    (login.headers.get("permissions-policy") || "").includes("camera=()")
    && (login.headers.get("permissions-policy") || "").includes("publickey-credentials-get=(self)")
    && (login.headers.get("strict-transport-security") || "").includes("max-age=31536000")
    && login.headers.get("cross-origin-opener-policy") === "same-origin"
    && login.headers.get("cross-origin-resource-policy") === "same-origin"
    && login.headers.get("referrer-policy") === "same-origin"
    && login.headers.get("x-frame-options") === "DENY");

  // CSP 해시가 실제 인라인 스크립트(index 테마 초기화 + 로그인)와 일치해야 함
  const hashOf = (s) => "sha256-" + createHash("sha256").update(s).digest("base64");
  const indexHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const indexInline = indexHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
  const loginInline = login.text.match(/<script>([\s\S]*?)<\/script>/)[1];
  check("CSP 스크립트 해시 = 인라인 스크립트 해시 (unsafe-inline 없음)",
    csp.includes(`'${hashOf(indexInline)}'`)
    && csp.includes(`'${hashOf(loginInline)}'`)
    && !/script-src[^;]*unsafe-inline/.test(csp));

  const api = await call("GET", "/api/ping", null, { authorization: "Bearer test-token" });
  check("API 응답에도 보안 헤더", api.status === 200
    && (api.headers.get("content-security-policy") || "").includes("default-src 'self'"));
  const redir = await call("GET", "/");
  check("비로그인 리다이렉트에도 보안 헤더", redir.status === 302
    && redir.headers.get("x-content-type-options") === "nosniff"
    && !!redir.headers.get("content-security-policy"));
  const icon = await call("GET", "/favicon.ico");
  check("아이콘 응답에도 보안 헤더", icon.status === 200
    && icon.headers.get("x-content-type-options") === "nosniff"
    && !!icon.headers.get("content-security-policy"));
}

// 2. 쿠키 속성 (챌린지·로그아웃)
{
  sqlite.prepare("INSERT INTO passkeys (user_id, credential_id, public_key) VALUES (1, 'dummy-cred', '{}')").run();
  const opt = await call("POST", "/auth/login/options", {}, ip("203.0.113.10"));
  const chal = opt.headers.get("set-cookie") || "";
  check("챌린지 쿠키 HttpOnly·Secure·SameSite=Lax",
    opt.status === 200 && chal.includes("HttpOnly") && chal.includes("Secure")
    && chal.includes("SameSite=Lax") && chal.includes("Path=/"));
  const getOut = await call("GET", "/auth/logout");
  check("GET 로그아웃 405 (CSRF 차단)", getOut.status === 405
    && !(getOut.headers.get("set-cookie") || "").includes("kdj_session=;"));
  const out = await call("POST", "/auth/logout");
  const cleared = out.headers.get("set-cookie") || "";
  check("로그아웃 세션 쿠키 삭제 + 속성 유지",
    cleared.includes("kdj_session=;") && cleared.includes("HttpOnly")
    && cleared.includes("Secure") && cleared.includes("SameSite=Lax"));
}

// 3. 설정 코드 무차별 대입 차단: 실패 10회 → 이후 429 (맞는 코드·다른 IP도 차단, 전역 카운터)
{
  const attacker = ip("203.0.113.1");
  let last;
  for (let i = 0; i < 10; i++) {
    last = await call("POST", "/auth/register/options", { setup_code: "wrong-" + i }, attacker);
  }
  check("틀린 설정 코드 10회까지 403", last.status === 403);
  const blocked = await call("POST", "/auth/register/options", { setup_code: "setup1234" }, attacker);
  check("11번째 시도 429 + Retry-After",
    blocked.status === 429 && Number(blocked.headers.get("retry-after")) > 0);
  const other = await call("POST", "/auth/register/options", { setup_code: "setup1234" }, ip("198.51.100.2"));
  check("다른 IP도 차단 (IP 회전 우회 방지)", other.status === 429);

  // 차단 만료 후에는 다시 가능하고 성공 시 카운터 초기화
  sqlite.prepare("UPDATE auth_attempts SET blocked_until = 0, window_start = 0 WHERE key LIKE 'register:%'").run();
  const after = await call("POST", "/auth/register/options", { setup_code: "setup1234" }, attacker);
  check("차단 만료 후 정상 등록 옵션", after.status === 200);
  const left = sqlite.prepare("SELECT COUNT(*) AS c FROM auth_attempts WHERE key LIKE 'register:%'").get().c;
  check("성공 시 실패 카운터 초기화", left === 0);
}

// 4. 로그인 검증 실패 차단 + 오류 사유 비노출
{
  const attacker = ip("203.0.113.3");
  const opt = await call("POST", "/auth/login/options", {}, attacker);
  const cookie = (opt.headers.get("set-cookie") || "").split(";")[0];
  let last;
  for (let i = 0; i < 10; i++) {
    last = await call("POST", "/auth/login/verify",
      { id: "no-such-cred", response: {} }, { ...attacker, cookie });
  }
  check("로그인 검증 실패 10회까지 400 + 사유 비노출",
    last.status === 400 && !last.data.error.includes("unknown")
    && !last.data.error.includes("credential"));
  const blocked = await call("POST", "/auth/login/verify",
    { id: "no-such-cred", response: {} }, { ...attacker, cookie });
  check("로그인 검증 11번째 429", blocked.status === 429);
  const blockedOpt = await call("POST", "/auth/login/options", {}, attacker);
  check("차단 중 로그인 옵션도 429", blockedOpt.status === 429);
  const sameSubnet = await call("POST", "/auth/login/options", {}, ip("203.0.113.99"));
  check("같은 서브넷(/24) 로그인 옵션도 차단", sameSubnet.status === 429);
  const other = await call("POST", "/auth/login/options", {}, ip("198.51.100.4"));
  check("다른 서브넷 로그인 옵션 정상", other.status === 200);
}

// 5. IP 원본 미저장 (해시 키만)
{
  const rows = sqlite.prepare("SELECT key FROM auth_attempts").all();
  check("auth_attempts에 IP 원본 없음",
    rows.length > 0 && rows.every((r) => !r.key.includes("203.0.113")));
}

// 6. API 토큰 비교 (틀린 토큰·길이 다른 토큰 거부)
{
  const bad1 = await call("GET", "/api/ping", null, { authorization: "Bearer test-tokeX" });
  const bad2 = await call("GET", "/api/ping", null, { authorization: "Bearer x" });
  const bad3 = await call("GET", "/api/ping", null, { authorization: "test-token" });
  check("틀린 API 토큰 전부 401", bad1.status === 401 && bad2.status === 401 && bad3.status === 401);
}

// 7. 주식 하위 탭 구조 (사이드바에서 거래내역·리포트 제거, 세 화면 공통 탭)
{
  const indexHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  check("사이드바에 거래내역·리포트 메뉴 없음",
    !indexHtml.includes('data-view="tx"') && !indexHtml.includes('data-view="reports"'));
  const nums = [...indexHtml.matchAll(/nav-num">(\d+)</g)].map((m) => m[1]);
  check("메뉴 번호 01~12 재정렬",
    nums.join(",") === Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).join(","));
  const uiSrc = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
  check("주식 탭 홈/리포트/거래내역 순서",
    uiSrc.includes('[["stocks", "홈"], ["reports", "리포트"], ["tx", "거래내역"]]'));
  const stocksSrc = readFileSync(new URL("../public/js/views/stocks.js", import.meta.url), "utf8");
  const recordsSrc = readFileSync(new URL("../public/js/views/records.js", import.meta.url), "utf8");
  check("세 화면 모두 주식 탭 렌더링",
    stocksSrc.includes('stockTabsHtml("stocks")')
    && recordsSrc.includes('stockTabsHtml("tx")')
    && recordsSrc.includes('stockTabsHtml("reports")'));
  const appSrc = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  check("하위 화면에서 주식 메뉴 활성 + 브레드크럼 주식 단계",
    appSrc.includes('STOCK_GROUP.has(view) ? "stocks"')
    && indexHtml.includes('id="crumb-mid"'));
  const coreSrc = readFileSync(new URL("../public/js/core.js", import.meta.url), "utf8");
  check("경로 유지 (/reports · /transactions)",
    coreSrc.includes('tx: "/transactions"') && coreSrc.includes('reports: "/reports"'));
}

finish();
