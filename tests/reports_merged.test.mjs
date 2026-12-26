// 리포트 날짜별 합치기(merged) + 상세 합본 + 딥링크 next 검증
// 실행: node tests/reports_merged.test.mjs
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
sqlite.exec(`INSERT INTO reports (id, user_id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw, body) VALUES
  (10, 1, '2026-12-18', '총수익률', 12345678, 15000000, -0.177, 1300.5, -100000, '총평가 요약 본문'),
  (11, 1, '2026-12-18', 'TradingSecretary', NULL, NULL, NULL, NULL, NULL, '# 일일 포트폴리오\n\n| 계좌 | 이름 |\n|---|---|\n| 계좌B | 지수ETF |'),
  (12, 1, '2026-12-17', '총수익률', 12000000, 15000000, -0.2, 1310.2, -90000, '전일 요약'),
  (13, 1, '2026-12-17', 'TradingSecretary', NULL, NULL, NULL, NULL, NULL, ''),
  (14, 1, '2026-12-16', 'TradingSecretary', NULL, NULL, NULL, NULL, NULL, '본문만 있는 날');`);
const env = createEnv(sqlite);
const { check, finish } = createChecker();

const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
async function call(method, path, { auth = false } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method, headers: auth ? { cookie } : {},
  }), env, ctx);
  await Promise.all(pending.splice(0));
  return res;
}

// 비로그인 딥링크 → /login?next=/reports/10
let r = await call("GET", "/reports/10");
check("비로그인 /reports/10 → next 리다이렉트",
  r.status === 302 && decodeURIComponent(r.headers.get("location")) === "/login?next=/reports/10",
  r.headers.get("location"));

// merged 목록: 날짜별 1행, 수치는 총수익률 행, id는 총수익률 행
r = await call("GET", "/api/reports?limit=500&merged=1", { auth: true });
const merged = (await r.json()).reports;
check("merged 날짜별 3행", merged.length === 3, JSON.stringify(merged.map((x) => x.date)));
const d18 = merged.find((x) => x.date === "2026-12-18");
check("merged 12-18 id=총수익률 행", d18.id === 10);
check("merged 12-18 수치", d18.total_eval_krw === 12345678 && d18.return_rate === -0.177);
check("merged 12-18 has_body", d18.has_body === 1 && d18.body_len > 0);
const d17 = merged.find((x) => x.date === "2026-12-17");
check("merged 12-17 요약 본문으로 has_body", d17.has_body === 1);
const d16 = merged.find((x) => x.date === "2026-12-16");
check("merged 본문만 있는 날 id=TS 행", d16.id === 14 && d16.total_eval_krw == null);

// merged 검색: 본문 키워드로 날짜 행 1건
r = await call("GET", "/api/reports?merged=1&q=" + encodeURIComponent("포트폴리오"), { auth: true });
const hits = (await r.json()).reports;
check("merged 검색 1행 + 스니펫", hits.length === 1 && hits[0].date === "2026-12-18" && !!hits[0].snippet);

// 상세: TS id로 들어가도 합본 반환
r = await call("GET", "/api/reports/11", { auth: true });
const detail = await r.json();
check("상세 canonical id", detail.id === 10);
check("상세 수치 합본", detail.total_eval_krw === 12345678 && detail.fx_rate === 1300.5);
check("상세 summary_body", detail.summary_body === "총평가 요약 본문");
check("상세 report_body 표 포함", detail.report_body.includes("| 계좌 | 이름 |"));

// 상세: 총수익률 id
r = await call("GET", "/api/reports/12", { auth: true });
const d2 = await r.json();
check("상세 본문 없는 TS는 summary만", d2.summary_body === "전일 요약" && d2.report_body === null);

// 없는 id 404
r = await call("GET", "/api/reports/999", { auth: true });
check("없는 리포트 404", r.status === 404);

// 기존 raw 목록 유지 (차트용 kind 행)
r = await call("GET", "/api/reports?limit=500", { auth: true });
const raw = (await r.json()).reports;
check("raw 목록 kind 행 유지", raw.length === 5 && raw.some((x) => x.kind === "TradingSecretary"));

// 100개 초과 날짜에서도 D1 바인드 한도 오류 없음 (audit_fixes 병합)
{
  const bigDb = createTestDb();
  const bigEnv = createEnv(bigDb);
  const ins = bigDb.prepare(
    "INSERT INTO reports (user_id, date, kind, body, created_at) VALUES (1, ?, '총수익률', ?, ?)"
  );
  for (let i = 0; i < 120; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    ins.run(d, `본문 내용 ${i}`, "2026-01-01T00:00:00Z");
  }
  const res = await worker.fetch(new Request(HOST + "/api/reports?merged=1&per_page=110", {
    headers: { cookie },
  }), bigEnv, {});
  const data = await res.json().catch(() => null);
  check("reports merged=1 110개 날짜 조회 200", res.status === 200 && data?.reports?.length === 110);
}

finish();
