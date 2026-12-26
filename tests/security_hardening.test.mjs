// 보안 강화 검증: 보안 헤더·CSP 해시·쿠키 속성·인증 시도 횟수 제한(429)·오류 정보 비노출
import { readFileSync } from "node:fs";
import { createHash, createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { renderMarkdown } from "../public/js/markdown.js";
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

// =========================================================================
// 병합: security_followup (토큰 화이트리스트·백업·폰트 CDN CSP·카운팅 DoS) — logout-all은 맨 끝에서 실행
// =========================================================================
{
  const sDb = createTestDb();
  const sEnv = createEnv(sDb);
  const TOKEN = { authorization: "Bearer test-token" };
  const sCall = async (method, path, body, headers = {}) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    }), sEnv, {});
    return {
      status: res.status,
      headers: res.headers,
      data: await res.clone().json().catch(() => null),
      text: await res.text(),
    };
  };
  const mkCookie = (ver) => {
    const payload = ver === undefined ? `v1.${Date.now() + 86400000}` : `v1.${Date.now() + 86400000}.${ver}`;
    const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
    return { cookie: `kdj_session=${payload}.${sig}` };
  };

  check("토큰 PUT settings 허용", (await sCall("PUT", "/api/settings", { theme: "dark" }, TOKEN)).status === 200);
  check("토큰 session_version 변경 차단 403", (await sCall("PUT", "/api/settings", { session_version: 99 }, TOKEN)).status === 403);
  check("토큰 registry applied 허용 경로 (없는 id 404)", (await sCall("POST", "/api/registry/9999/applied", {}, TOKEN)).status === 404);
  check("토큰 POST events 허용 (공휴일 등 일정 등록)", (await sCall("POST", "/api/events", { title: "한글날", date: "2027-10-09", category: "공휴일", priority: "중요도1" }, TOKEN)).status === 200);
  check("토큰 DELETE events 차단 403", (await sCall("DELETE", "/api/events/1", undefined, TOKEN)).status === 403);

  const bk = await sCall("GET", "/api/admin/backup", undefined, mkCookie());
  check("백업 다운로드 200 + attachment", bk.status === 200 && (bk.headers.get("content-disposition") || "").includes("kdj-backup-"));
  check("백업에 데이터 테이블 포함, passkeys 제외",
    !!bk.data?.tables?.notes && !!bk.data?.tables?.expenses
    && !("passkeys" in (bk.data?.tables || {})) && !("auth_attempts" in (bk.data?.tables || {})));

  check("구 형식 세션(v1.exp) 호환", (await sCall("GET", "/api/ping", undefined, mkCookie())).status === 200);
  check("CSRF Sec-Fetch-Site cross-site 403", (await sCall("POST", "/api/notes", { kind: "qt", title: "csrf" }, { ...mkCookie(), "sec-fetch-site": "cross-site" })).status === 403);
  check("CSRF 교차 Origin 403", (await sCall("POST", "/api/notes", { kind: "qt", title: "csrf" }, { ...mkCookie(), origin: "https://evil.example" })).status === 403);
  check("CSRF Bearer 토큰 예외 허용", (await sCall("PUT", "/api/settings", { theme: "light" }, { ...TOKEN, origin: "https://evil.example" })).status === 200);
  check("client-error 16KB 초과 413", (await sCall("POST", "/api/client-error", JSON.stringify({ message: "x".repeat(20 * 1024) }), mkCookie())).status === 413);
  const tok = await sCall("POST", "/api/admin/shortcut-token", {}, mkCookie());
  check("단축어 본문 256KB 초과 413",
    (await sCall("POST", "/api/shortcut/expense", JSON.stringify({ text: "a".repeat(300 * 1024) }), { authorization: `Bearer ${tok.data.token}` })).status === 413);

  // 카운팅 DoS: 401 미기록, 가짜 경로 other 정규화, 정적 자산·봇성 404 통계 제외
  const before401 = sDb.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c;
  for (let i = 0; i < 5; i++) await sCall("GET", "/api/holdings");
  check("401 요청은 req_stats 기록 없음", sDb.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c === before401);
  await sCall("GET", "/aaaa1", undefined, mkCookie());
  await sCall("GET", "/bbbb2", undefined, mkCookie());
  check("가짜 경로 행 부풀리기 없음 (other 정규화)",
    sDb.prepare("SELECT path_group FROM req_stats WHERE path_group LIKE '%aaaa%' OR path_group LIKE '%bbbb%'").all().length === 0);
  check("other 그룹으로 합산",
    sDb.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats WHERE path_group = 'other'").get().c >= 2);
  await new Promise((r) => setTimeout(r, 50));
  const beforeSkip = sDb.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c;
  await sCall("GET", "/app.js", undefined, mkCookie());
  await sCall("GET", "/style.css", undefined, mkCookie());
  await sCall("GET", "/favicon.ico", undefined, mkCookie());
  await sCall("GET", "/api/unknown-thing", undefined, mkCookie());
  await new Promise((r) => setTimeout(r, 50));
  check("정적 자산·봇성 404 통계 제외",
    sDb.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c === beforeSkip);

  // 폰트 CDN + 소스맵 없음 + connect-src 'self' + next 백슬래시 차단
  const login = await sCall("GET", "/login");
  const csp = login.headers.get("content-security-policy") || "";
  const indexHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const styleCss = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  check("CSP style-src/font-src에 jsDelivr 허용",
    csp.includes("style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net")
    && csp.includes("font-src 'self' data: https://cdn.jsdelivr.net"), csp);
  check("로그인 페이지 폰트 CDN + 시스템 폰트 폴백 + next 백슬래시 차단",
    login.text.includes("pretendardvariable-dynamic-subset.css")
    && !login.text.includes("/fonts/pretendard-variable.woff2")
    && login.text.includes('font-family:"Pretendard Variable",Pretendard,-apple-system')
    && login.text.includes(String.raw`includes('\\')`));
  check("폰트 CSS 소스맵 없음 + connect-src는 'self'만",
    !login.text.includes("pretendardvariable-dynamic-subset.min.css")
    && !indexHtml.includes("pretendardvariable-dynamic-subset.min.css")
    && csp.includes("connect-src 'self';")
    && !csp.includes("connect-src 'self' https://cdn.jsdelivr.net"), csp);
  check("index 폰트 CDN, style 자체 @font-face 없음 + 시스템 폰트 폴백 유지",
    indexHtml.includes("pretendardvariable-dynamic-subset.css")
    && !styleCss.includes("/fonts/pretendard-variable.woff2")
    && styleCss.includes('font-family: "Pretendard Variable", Pretendard, -apple-system'));
}

// =========================================================================
// 병합: security_14 (임베드 위조·음수 검증·토큰 429·패스키 보호·proto 정렬·.gitignore)
// =========================================================================
{
  check("위조 임베드 자리표시 차단", !renderMarkdown("@@EMBED:https%3A%2F%2Fevil.example%2F@@").includes("<iframe"));
  check("javascript: 임베드 차단", !renderMarkdown("@@EMBED:javascript%3Aalert(1)@@").includes("<iframe"));
  const okEmb = renderMarkdown('<embed url="https://www.youtube.com/watch?v=dQw4w9WgXcQ" />');
  check("허용 목록 임베드는 정상", okEmb.includes("<iframe") && okEmb.includes("youtube"));
  check("http PDF 임베드 차단", !renderMarkdown('<pdf src="http://evil.example/x.pdf" />').includes("<iframe"));

  const s14Db = createTestDb();
  const s14Env = createEnv(s14Db);
  const TOKEN = { authorization: "Bearer test-token" };
  const s14Cookie = () => {
    const p = `v1.${Date.now() + 86400000}`;
    const s = createHmac("sha256", "test-secret").update(p).digest("base64url");
    return { cookie: `kdj_session=${p}.${s}` };
  };
  const s14Call = async (method, path, body, headers = {}) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), s14Env, {});
    return { status: res.status, data: await res.clone().json().catch(() => null) };
  };

  check("음수 지출 차단", (await s14Call("POST", "/api/expenses", { name: "x", amount: -1000, actual: -1000 }, TOKEN)).status === 400);
  const expOk = await s14Call("POST", "/api/expenses", { name: "정상", amount: 10000, actual: 10000 }, TOKEN);
  check("정상 지출 허용", expOk.status === 200);
  check("음수 지출 PATCH 차단", (await s14Call("PATCH", `/api/expenses/${expOk.data.id}`, { card_discount: -5 }, TOKEN)).status === 400);
  check("음수 보유 수량 차단", (await s14Call("POST", "/api/holdings", { name: "종목", account: "계좌", qty: -5 }, TOKEN)).status === 400);
  check("목표비중 1 초과 차단", (await s14Call("POST", "/api/holdings", { name: "종목", account: "계좌", qty: 1, target_weight: 1.5 }, TOKEN)).status === 400);
  check("음수 리포트 총평가 차단", (await s14Call("POST", "/api/reports", { date: "2026-12-20", kind: "daily", total_eval_krw: -1 }, TOKEN)).status === 400);
  check("음수 수익률 리포트 허용", (await s14Call("POST", "/api/reports", { date: "2026-12-20", kind: "daily", total_eval_krw: 100, return_rate: -0.1 }, TOKEN)).status === 200);
  check("음수 월 예산 차단", (await s14Call("PUT", "/api/settings", { month_budget: -100 }, TOKEN)).status === 400);

  let lastTok;
  for (let i = 0; i < 12; i++) {
    lastTok = await s14Call("GET", "/api/ping", undefined, { authorization: "Bearer wrong-" + i, "cf-connecting-ip": "203.0.113.99" });
  }
  check("틀린 API 토큰 반복 시 429", lastTok.status === 429);
  check("올바른 토큰은 다른 IP에서 정상", (await s14Call("GET", "/api/ping", undefined, { ...TOKEN, "cf-connecting-ip": "198.51.100.7" })).status === 200);

  s14Db.prepare("INSERT INTO passkeys (user_id, credential_id, public_key) VALUES (1, 'cred-aaaaaa', '{}')").run();
  s14Db.prepare("INSERT INTO passkeys (user_id, credential_id, public_key) VALUES (1, 'cred-bbbbbb', '{}')").run();
  const list = await s14Call("GET", "/api/admin/passkeys", undefined, s14Cookie());
  check("세션 패스키 목록 (public_key 비노출)", list.status === 200 && list.data.passkeys.length === 2 && !JSON.stringify(list.data).includes("public_key"));
  check("패스키 삭제", (await s14Call("DELETE", `/api/admin/passkeys/${list.data.passkeys[0].id}`, undefined, s14Cookie())).status === 200);
  const rest = await s14Call("GET", "/api/admin/passkeys", undefined, s14Cookie());
  check("마지막 패스키 삭제 차단", (await s14Call("DELETE", `/api/admin/passkeys/${rest.data.passkeys[0].id}`, undefined, s14Cookie())).status === 400);
  check("sort=__proto__ 500 아님", (await s14Call("GET", "/api/notes?kind=qt&sort=__proto__", undefined, TOKEN)).status === 200);
  const gi = readFileSync(new URL("../.gitignore", import.meta.url), "utf8");
  check(".gitignore .env 포함", /^\.env$/m.test(gi) && gi.includes("seed_*.sql"));
}

// =========================================================================
// 병합: security_and_bugs (보안헤더·깨진 JSON/ID·날짜역전·settings·WebAuthn signCount·304·AUTH_SECRET·upsert)
// =========================================================================
{
  const bDb = createTestDb();
  const bEnv = createEnv(bDb);
  const _p = `v1.${Date.now() + 86400000}`;
  const _s = createHmac("sha256", "test-secret").update(_p).digest("base64url");
  const authH = { cookie: `kdj_session=${_p}.${_s}`, "content-type": "application/json" };
  const bCall = async (method, path, body, headers = authH) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method, headers,
      body: typeof body === "string" ? body : body ? JSON.stringify(body) : undefined,
    }), bEnv, {});
    return { status: res.status, headers: res.headers, data: await res.clone().json().catch(() => null), text: await res.text() };
  };

  const ping = await bCall("GET", "/api/ping");
  check("API 보안 헤더 nosniff + no-store",
    ping.headers.get("x-content-type-options") === "nosniff"
    && ping.headers.get("cache-control") === "no-store"
    && ping.headers.get("x-frame-options") === "DENY");
  const login = await bCall("GET", "/login", null, {});
  check("로그인 페이지 보안 헤더 + password 마스킹",
    login.status === 200 && login.headers.get("x-content-type-options") === "nosniff" && login.text.includes('type="password"'));
  check("깨진 JSON 요청 → 400", (await bCall("POST", "/api/events", "{broken json")).status === 400);
  check("문자 섞인 ID → 400", (await bCall("GET", "/api/notes/12abc")).status === 400);
  check("0 ID → 400", (await bCall("DELETE", "/api/events/0")).status === 400);

  const ev = await bCall("POST", "/api/events", { title: "기간 테스트", date: "2026-12-20", end_date: "2026-12-22" });
  check("PATCH 종료일 < 기존 시작일 → 400", (await bCall("PATCH", `/api/events/${ev.data.id}`, { end_date: "2026-12-19" })).status === 400);
  check("PATCH 시작일 > 기존 종료일 → 400", (await bCall("PATCH", `/api/events/${ev.data.id}`, { date: "2026-12-25" })).status === 400);
  check("PATCH 정상 동시 이동 → 200", (await bCall("PATCH", `/api/events/${ev.data.id}`, { date: "2026-12-25", end_date: "2026-12-27" })).status === 200);

  check("settings PUT 단건 200", (await bCall("PUT", "/api/settings/month_budget", { value: 800000 })).status === 200);
  check("settings PUT 일괄 200", (await bCall("PUT", "/api/settings", { fx_callout: { avg: 1350 }, theme: "dark" })).status === 200);
  const sg = await bCall("GET", "/api/settings");
  check("settings GET 반영 확인",
    sg.status === 200 && Number(sg.data.settings.month_budget) === 800000
    && sg.data.settings.fx_callout?.avg === 1350 && sg.data.settings.theme === "dark");
  check("settings 잘못된 키 400", (await bCall("PUT", "/api/settings/bad$key", { value: 1 })).status === 400);
  check("settings 일괄 잘못된 키 400", (await bCall("PUT", "/api/settings", { "bad$key": 1 })).status === 400);

  // WebAuthn signCount 재사용·역행 차단 + kdj_chal 만료
  const b64u = (buf) => Buffer.from(buf).toString("base64url");
  const b64uDec = (s) => new Uint8Array(Buffer.from(s, "base64url"));
  const cbor = (v) => {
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
  };
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const credId = crypto.getRandomValues(new Uint8Array(32));
  const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("kdj-lighthouse.pages.dev")));
  const regOpt = await bCall("POST", "/auth/register/options", { setup_code: "setup1234" }, { "content-type": "application/json" });
  const regCookie = regOpt.headers.get("set-cookie").split(";")[0];
  const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, b64uDec(jwk.x)], [-3, b64uDec(jwk.y)]]);
  const authDataReg = Buffer.concat([Buffer.from(rpHash), Buffer.from([0x45]), Buffer.from([0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, credId.length]), Buffer.from(credId), cbor(cose)]);
  const attObj = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(authDataReg)]]));
  const regVer = await bCall("POST", "/auth/register/verify", {
    setup_code: "setup1234",
    response: { clientDataJSON: b64u(Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: regOpt.data.challenge, origin: HOST }))), attestationObject: b64u(attObj) },
  }, { "content-type": "application/json", cookie: regCookie });
  check("등록 시 kdj_chal 만료 헤더 포함", regVer.status === 200 && regVer.headers.get("set-cookie")?.includes("kdj_chal=;"));
  const doLogin = async (counterNum) => {
    const lo = await bCall("POST", "/auth/login/options", {}, { "content-type": "application/json" });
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
    return bCall("POST", "/auth/login/verify", { id: b64u(credId), response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(der) } }, { "content-type": "application/json", cookie: lCookie });
  };
  const ok1 = await doLogin(5);
  check("signCount=5 정상 로그인 + 챌린지 만료", ok1.status === 200 && ok1.headers.get("set-cookie")?.includes("kdj_chal=;"));
  check("signCount=5 재사용(복제기) 차단 → 400", (await doLogin(5)).status === 400);
  check("signCount=3 역행 차단 → 400", (await doLogin(3)).status === 400);
  check("signCount=6 증가 정상 로그인 → 200", (await doLogin(6)).status === 200);

  // 정적 보안/구조 가드 + 304 + AUTH_SECRET 누락 + 비열거 프로토타입 시크릿
  const uiSrc = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
  const showTipFn = uiSrc.slice(uiSrc.indexOf("export function showTip"), uiSrc.indexOf("export function hideTip"));
  check("showTip innerHTML 미사용 (DOM XSS 차단)", !showTipFn.includes("innerHTML"));
  const notesSrc = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
  check("notes 뷰 전역 #note-back/#nt-save 미사용 (스코핑 준수)", !notesSrc.includes('$("#note-') && !notesSrc.includes('$("#nt-'));
  const cssSrc = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  check("카드 배치 이동/크기 조절 UI 제거됨",
    !cssSrc.includes(".resize-grip") && !cssSrc.includes(".drag-handle")
    && !uiSrc.includes("enhanceLayout") && !uiSrc.includes("resetLayout"));
  const adminSrc = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
  check("관리 테이블명 미정의 --font-mono 폴백(자간 벌어짐) 미사용",
    !adminSrc.includes("--font-mono") && adminSrc.includes('class="name mono"'));

  const env304 = createEnv(bDb, { ASSETS: { fetch: async () => new Response(null, { status: 304, headers: { etag: '"v1"' } }) } });
  const res304 = await worker.fetch(new Request(HOST + "/manifest.webmanifest"), env304, {});
  check("304 자산 응답 보안 헤더 정상 처리", res304.status === 304 && res304.headers.get("x-content-type-options") === "nosniff");

  const envNoSecret = createEnv(bDb, { AUTH_SECRET: "" });
  const noSecRes = await worker.fetch(new Request(HOST + "/auth/login/options", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), envNoSecret, {});
  const noSecBody = await noSecRes.json();
  check("AUTH_SECRET 누락 시 500 + 내부 키/HMAC 문구 비노출",
    noSecRes.status === 500 && !noSecBody.error.includes("AUTH_SECRET") && !noSecBody.error.includes("HMAC") && noSecBody.error.includes("인증 설정"));

  const exC = await bCall("POST", "/api/expenses", { name: "점심", paid_at: "2026-11-10T12:00", amount: 12000, actual: 12000, category: "식비" });
  const exP = await bCall("PATCH", `/api/expenses/${exC.data.id}`, { paid_at: "2026-12-05T13:00", amount: 15000, method: "신용카드" });
  const exRow = bDb.prepare("SELECT paid_at, amount, method, month FROM expenses WHERE id = ?").get(exC.data.id);
  check("PATCH expenses 반영 + month 자동 갱신",
    exP.status === 200 && exRow.paid_at === "2026-12-05T13:00" && exRow.amount === 15000 && exRow.method === "신용카드" && exRow.month === "2026-12");
  check("PATCH expenses 숫자 오류 → 400", (await bCall("PATCH", `/api/expenses/${exC.data.id}`, { amount: "not-a-num" })).status === 400);

  check("POST holdings 생성 200", (await bCall("POST", "/api/holdings", { name: "국내지수ETF", account: "계좌B", ticker: "000000", market: "국내", qty: 10, avg_price: 20000 })).status === 200);
  check("POST holdings 업서트 200", (await bCall("POST", "/api/holdings", { name: "국내지수ETF", account: "계좌B", ticker: "000000", market: "국내", qty: 15, avg_price: 21000 })).status === 200);
  const hRow = bDb.prepare("SELECT qty, avg_price FROM holdings WHERE account = '계좌B' AND name = '국내지수ETF'").get();
  check("POST holdings 업서트 값 반영", hRow?.qty === 15 && hRow?.avg_price === 21000);
  check("POST holdings 필수값 누락 → 400", (await bCall("POST", "/api/holdings", { name: "누락" })).status === 400);

  const proto = {};
  Object.defineProperty(proto, "AUTH_SECRET", { get() { return "proto-secret-value"; }, enumerable: false });
  const protoEnv = Object.create(proto);
  protoEnv.DB = bEnv.DB;
  const protoRes = await worker.fetch(new Request(HOST + "/auth/login/options", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), protoEnv, {});
  check("비열거/프로토타입 AUTH_SECRET 정상 서명 → 200",
    protoRes.status === 200 && protoRes.headers.get("set-cookie")?.includes("kdj_chal="));
}

// =========================================================================
// 병합: 전 기기 로그아웃(session_version=2) — 모듈 캐시 오염 방지를 위해 맨 끝에서 실행
// =========================================================================
{
  const lDb = createTestDb();
  const lEnv = createEnv(lDb);
  const TOKEN = { authorization: "Bearer test-token" };
  const lCall = async (method, path, body, headers = {}) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), lEnv, {});
    return { status: res.status, data: await res.clone().json().catch(() => null) };
  };
  const mkCookie = (ver) => {
    const payload = ver === undefined ? `v1.${Date.now() + 86400000}` : `v1.${Date.now() + 86400000}.${ver}`;
    const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
    return { cookie: `kdj_session=${payload}.${sig}` };
  };
  const out = await lCall("POST", "/api/admin/logout-all", {}, mkCookie());
  check("전 기기 로그아웃 실행", out.status === 200 && out.data.session_version === 2);
  check("무효화 후 구 세션 거부 401", (await lCall("GET", "/api/ping", undefined, mkCookie())).status === 401);
  check("새 버전 세션 허용", (await lCall("GET", "/api/ping", undefined, mkCookie(2))).status === 200);
  check("토큰으로는 logout-all 불가 403", (await lCall("POST", "/api/admin/logout-all", {}, TOKEN)).status === 403);
  const hist = await lCall("GET", "/api/admin/history", undefined, mkCookie(2));
  const logoutRow = (hist.data?.history || []).find((x) => x.entity === "settings" && String(x.summary || "").includes("전 기기 로그아웃"));
  check("logout-all 이력 존재", Boolean(logoutRow?.id));
  check("logout-all 이력 preview 차단(400)", (await lCall("GET", `/api/admin/history/${logoutRow.id}/preview`, undefined, mkCookie(2))).status === 400);
  check("logout-all 이력 restore 차단(400)", (await lCall("POST", `/api/admin/history/${logoutRow.id}/restore`, {}, mkCookie(2))).status === 400);
}

finish();
