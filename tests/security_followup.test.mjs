// 보안 후속 수정 검증: 토큰 화이트리스트·세션 무효화·백업·카운팅 DoS·폰트 자체 호스팅·next 차단
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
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
  return {
    status: res.status,
    headers: res.headers,
    data: await res.clone().json().catch(() => null),
    text: await res.text(),
  };
}
const sessionCookie = (ver) => {
  const payload = ver === undefined
    ? `v1.${Date.now() + 86400000}`
    : `v1.${Date.now() + 86400000}.${ver}`;
  const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
  return { cookie: `kdj_session=${payload}.${sig}` };
};

// 1. 토큰 화이트리스트
{
  check("토큰 GET holdings 허용", (await call("GET", "/api/holdings", null, TOKEN)).status === 200);
  check("토큰 GET notes 허용", (await call("GET", "/api/notes?kind=qt", null, TOKEN)).status === 200);
  check("토큰 PUT settings 허용",
    (await call("PUT", "/api/settings", { theme: "dark" }, TOKEN)).status === 200);
  check("토큰 DELETE 차단 403",
    (await call("DELETE", "/api/notes/1", null, TOKEN)).status === 403);
  check("토큰 admin stats 차단 403",
    (await call("GET", "/api/admin/stats", null, TOKEN)).status === 403);
  check("토큰 backup 차단 403",
    (await call("GET", "/api/admin/backup", null, TOKEN)).status === 403);
  check("토큰 files 차단 403",
    (await call("GET", "/api/files/1", null, TOKEN)).status === 403);
  check("토큰 search 차단 403",
    (await call("GET", "/api/search?q=x", null, TOKEN)).status === 403);
  check("토큰 assets 쓰기 차단 403",
    (await call("POST", "/api/assets", { name: "x" }, TOKEN)).status === 403);
  check("토큰 session_version 변경 차단 403",
    (await call("PUT", "/api/settings", { session_version: 99 }, TOKEN)).status === 403);
  check("토큰 registry applied 허용 경로 (없는 id 404)",
    (await call("POST", "/api/registry/9999/applied", {}, TOKEN)).status === 404);
  check("비인증 401 유지", (await call("GET", "/api/holdings")).status === 401);
}

// 2. 백업 (세션 전용, 패스키 제외)
{
  const noAuth = await call("GET", "/api/admin/backup");
  check("백업 비인증 401", noAuth.status === 401);
  const r = await call("GET", "/api/admin/backup", null, sessionCookie());
  check("백업 다운로드 200 + attachment", r.status === 200
    && (r.headers.get("content-disposition") || "").includes("kdj-backup-"));
  check("백업에 데이터 테이블 포함, passkeys 제외",
    !!r.data?.tables?.notes && !!r.data?.tables?.expenses
    && !("passkeys" in (r.data?.tables || {}))
    && !("auth_attempts" in (r.data?.tables || {})));
}

// 3. 세션 무효화 (구 토큰 호환 → 전 기기 로그아웃 → 구 세션 거부)
{
  check("구 형식 세션(v1.exp) 호환",
    (await call("GET", "/api/ping", null, sessionCookie())).status === 200);
  const out = await call("POST", "/api/admin/logout-all", {}, sessionCookie());
  check("전 기기 로그아웃 실행", out.status === 200 && out.data.session_version === 2);
  check("무효화 후 구 세션 거부 (리다이렉트/401)",
    (await call("GET", "/api/ping", null, sessionCookie())).status === 401);
  check("새 버전 세션 허용",
    (await call("GET", "/api/ping", null, sessionCookie(2))).status === 200);
  check("토큰으로는 logout-all 불가 403",
    (await call("POST", "/api/admin/logout-all", {}, TOKEN)).status === 403);
}

// 4. 카운팅 DoS: 401은 기록 없음, 가짜 경로는 other로 정규화
{
  const before = sqlite.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c;
  for (let i = 0; i < 5; i++) await call("GET", "/api/holdings");
  const after401 = sqlite.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c;
  check("401 요청은 req_stats 기록 없음", after401 === before, `${before} -> ${after401}`);

  await call("GET", "/aaaa1", null, sessionCookie(2));
  await call("GET", "/bbbb2", null, sessionCookie(2));
  const groups = sqlite.prepare(
    "SELECT path_group FROM req_stats WHERE path_group LIKE '%aaaa%' OR path_group LIKE '%bbbb%'").all();
  check("가짜 경로 행 부풀리기 없음 (other 정규화)", groups.length === 0);
  const other = sqlite.prepare(
    "SELECT COALESCE(SUM(count),0) AS c FROM req_stats WHERE path_group = 'other'").get().c;
  check("other 그룹으로 합산", other >= 2, String(other));
}

// 4b. 통계 제외: 정적 자산·봇성 404는 req_stats 기록 없음
{
  await new Promise((r) => setTimeout(r, 50)); // 이전 waitUntil 카운팅 정착
  const before = sqlite.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c;
  await call("GET", "/app.js", null, sessionCookie(2));
  await call("GET", "/style.css", null, sessionCookie(2));
  await call("GET", "/favicon.ico", null, sessionCookie(2));
  await call("GET", "/api/unknown-thing", null, sessionCookie(2));
  await new Promise((r) => setTimeout(r, 50));
  const after = sqlite.prepare("SELECT COALESCE(SUM(count),0) AS c FROM req_stats").get().c;
  check("정적 자산·봇성 404 통계 제외", after === before, `${before} -> ${after}`);
}

// 5. 폰트 CDN(jsDelivr 공식 동적 서브셋) + CSP 허용 + next 백슬래시 차단
{
  const login = await call("GET", "/login");
  const csp = login.headers.get("content-security-policy") || "";
  check("CSP style-src/font-src에 jsDelivr 허용",
    csp.includes("style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net")
    && csp.includes("font-src 'self' data: https://cdn.jsdelivr.net"), csp);
  check("로그인 페이지 폰트 CDN + 시스템 폰트 폴백 + next 백슬래시 차단",
    login.text.includes("https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css")
    && !login.text.includes("/fonts/pretendard-variable.woff2")
    && login.text.includes('font-family:"Pretendard Variable",Pretendard,-apple-system')
    && login.text.includes(String.raw`includes('\\')`));
  const indexHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const styleCss = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  // jsDelivr 자동 압축본(.min.css)은 sourceMappingURL=/sm/*.map을 붙여
  // 개발자도구 소스맵 요청이 connect-src 'self'에 막힌다. 원본 .css만 쓰고
  // connect-src를 jsDelivr로 넓히지 않는다 (2026-12-23 CSP 오류 회귀 방지).
  check("폰트 CSS 소스맵 없음 + connect-src는 'self'만",
    !login.text.includes("pretendardvariable-dynamic-subset.min.css")
    && !indexHtml.includes("pretendardvariable-dynamic-subset.min.css")
    && csp.includes("connect-src 'self';")
    && !csp.includes("connect-src 'self' https://cdn.jsdelivr.net"), csp);
  check("index 폰트 CDN, style 자체 @font-face 없음 + 시스템 폰트 폴백 유지",
    indexHtml.includes("https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css")
    && !styleCss.includes("/fonts/pretendard-variable.woff2")
    && styleCss.includes('font-family: "Pretendard Variable", Pretendard, -apple-system'));
}

finish();
