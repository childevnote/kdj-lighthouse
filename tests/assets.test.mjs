// 자산관리: 시드 · CRUD · 합계 · 스냅샷 · 변경 기록 · 시뮬레이션 계산
// 실행: node tests/assets.test.mjs
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import { simulateAssets, fullMonthsBetween, filterTrend, trendChange }
  from "../public/js/views/assets.js";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();

const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;

async function call(method, path, body, { session = true } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(session ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// 비로그인 차단
let r = await call("GET", "/api/assets", null, { session: false });
check("비로그인 자산 조회 401", r.status === 401);

// 주식 보유 시드 (SGOV 포함)
sqlite.prepare(
  `INSERT INTO holdings (user_id, name, ticker, qty, eval_krw, return_rate)
   VALUES (1, 'SGOV', 'SGOV', 10, 1400000, 0.01),
          (1, 'TIGER 미국S&P500', 'SP500', 100, 2600000, 0.05)`
).run();

// 최초 조회 → 개인 데이터 시드 없음 (빈 기본값), 계좌는 DB가 정본
r = await call("GET", "/api/assets");
check("자산 조회 200", r.status === 200);
check("개인 시드 없음", r.data.assets.length === 0);
check("가정값 기본값 비어 있음", r.data.settings.asset_goal_amount === 0
  && r.data.settings.asset_salary === 0
  && r.data.settings.asset_checklist.length === 0
  && Object.keys(r.data.settings.asset_prescriptions).length === 0);
// 테스트 계좌 3건 직접 적재 (운영 DB 값 역할)
const insAsset = sqlite.prepare(
  `INSERT INTO assets (user_id, name, kind, balance, monthly, base_date, maturity, sort)
   VALUES (1, ?, ?, ?, ?, date('now', '+9 hours'), ?, ?)`);
insAsset.run("적금 A", "적금", 3000000, 500000, "2029-07-27", 1);
insAsset.run("청약 B", "청약", 6560000, 250000, null, 2);
insAsset.run("자유적금 C", "적금", 0, 150000, null, 3);
r = await call("GET", "/api/assets");
check("계좌 3건", r.data.assets.length === 3);
const free = r.data.assets.find((a) => a.name.includes("자유적금"));
check("주식 총평가 연동", r.data.stock.total_eval_krw === 4000000
  && r.data.stock.sgov_eval_krw === 1400000);
check("순자산 = 주식 + 현금성",
  r.data.totals.net_worth === 4000000 + 3000000 + 6560000 + 0,
  String(r.data.totals.net_worth));
check("월납입 합계", r.data.totals.monthly_total === 900000);

// 레지스트리 자산관리 항목
const reg = sqlite.prepare(
  "SELECT menu, status FROM registry WHERE menu = '자산'").get();
check("레지스트리 자산 등록", reg?.status === "applied", JSON.stringify(reg));

// 재조회해도 시드 중복 없음
r = await call("GET", "/api/assets");
check("재조회 계좌 유지", r.data.assets.length === 3);

// 생성 + 검증
r = await call("POST", "/api/assets", { name: "", kind: "적금" });
check("이름 누락 400", r.status === 400);
r = await call("POST", "/api/assets", { name: "테스트", kind: "없는종류" });
check("종류 오류 400", r.status === 400);
r = await call("POST", "/api/assets", {
  name: "비상금 통장", kind: "현금", balance: 1000000, monthly: 0,
});
check("계좌 생성", r.status === 200 && r.data.id > 0);
const newId = r.data.id;

// 수정 → 합계 반영 + 스냅샷 자동 기록
r = await call("PUT", `/api/assets/${newId}`, {
  name: "비상금 통장", kind: "현금", balance: 1500000, monthly: 100000,
});
check("계좌 수정", r.status === 200);
r = await call("GET", "/api/assets");
check("수정 후 순자산 반영",
  r.data.totals.net_worth === 4000000 + 3000000 + 6560000 + 1500000,
  String(r.data.totals.net_worth));
check("잔액 변경 시 스냅샷 자동 기록", r.data.snapshots.length === 1
  && r.data.snapshots[0].total_krw === r.data.totals.net_worth);

// 수동 스냅샷 (같은 날 upsert)
r = await call("POST", "/api/assets/snapshot", {});
check("수동 스냅샷 기록", r.status === 200 && r.data.total_krw > 0);
r = await call("GET", "/api/assets");
check("같은 날 스냅샷 1건 유지", r.data.snapshots.length === 1);

// 순자산 추이 재구성: 2개월 전 주식 리포트 + 계좌 잔액 역산
sqlite.prepare(
  `INSERT INTO reports (user_id, date, kind, total_eval_krw)
   VALUES (1, date('now', '+9 hours', '-2 months'), '총수익률', 3500000)`
).run();
r = await call("GET", "/api/assets");
const histPast = r.data.history[0];
check("추이 과거 점 = 리포트 총평가 + 역산 현금성",
  histPast.stock_krw === 3500000
  && histPast.cash_krw === 2000000 + 6060000 + 0 + 1300000
  && histPast.total_krw === 3500000 + 9360000,
  JSON.stringify(histPast));
check("추이 마지막 점 = 오늘 현재 순자산",
  r.data.history[r.data.history.length - 1].total_krw === r.data.totals.net_worth
  && r.data.history[r.data.history.length - 1].date === r.data.today,
  JSON.stringify(r.data.history[r.data.history.length - 1]));

// 삭제 + 없는 항목 404
r = await call("DELETE", `/api/assets/${newId}`);
check("계좌 삭제", r.status === 200);
r = await call("DELETE", `/api/assets/${newId}`);
check("없는 계좌 삭제 404", r.status === 404);

// 변경 기록 (생성/수정/삭제)
const hist = sqlite.prepare(
  "SELECT action, menu FROM history WHERE entity = 'assets' ORDER BY id").all();
check("자산 변경 기록 3건",
  hist.length === 3 && hist[0].action === "생성" && hist[1].action === "수정"
  && hist[2].action === "삭제" && hist.every((h) => h.menu === "자산"),
  JSON.stringify(hist));

// 예상 잔액: 기준일 2개월 전 → 월납입 2회 가산
sqlite.prepare(
  "UPDATE assets SET base_date = date('now', '+9 hours', '-2 months') WHERE id = ?"
).run(free.id);
r = await call("GET", "/api/assets");
const free2 = r.data.assets.find((a) => a.id === free.id);
check("예상 잔액 자동 가산", free2.est_balance === 300000, String(free2.est_balance));

// ---- 시뮬레이션 순수 함수 ----
check("fullMonthsBetween", fullMonthsBetween("2026-12-18", "2029-07-27") === 31
  && fullMonthsBetween("2026-12-18", "2027-01-17") === 0);
const sim = simulateAssets({
  today: "2026-12-18", months: 36, stockReturn: 0.07,
  future: { est_balance: 3000000, monthly: 500000, maturity: "2029-07-27" },
  free: { est_balance: 0, monthly: 200000 },
  cheongyak: { est_balance: 6560000, monthly: 250000 },
  other: { est_balance: 0, monthly: 0 },
  sgov: 7010000, stockExSgov: 21000000, isaMonthly: 800000,
  futureMaturityAmount: 22270000, freeRate: 0.0317, cheongyakRate: 0.035,
});
check("시뮬레이션 37행", sim.rows.length === 37 && sim.maturityMonth === 31);
check("만기월 미래적금 = 만기 수령액", sim.rows[31].future === 22270000);
check("현금 풀 = 미래 + SGOV + 자유",
  sim.rows[31].cashPool === sim.rows[31].future + sim.rows[31].sgov + sim.rows[31].free);
check("총자산 단조 증가", sim.rows.every((row, i) =>
  i === 0 || row.total > sim.rows[i - 1].total));
check("36개월 총자산 1억 돌파", sim.rows[36].total > 100000000, String(sim.rows[36].total));
const sim0 = simulateAssets({
  today: "2026-12-18", months: 36, stockReturn: 0,
  future: { est_balance: 3000000, monthly: 500000, maturity: "2029-07-27" },
  free: { est_balance: 0, monthly: 200000 },
  cheongyak: { est_balance: 6560000, monthly: 250000 },
  other: { est_balance: 0, monthly: 0 },
  sgov: 7010000, stockExSgov: 21000000, isaMonthly: 800000,
  futureMaturityAmount: 22270000, freeRate: 0.0317, cheongyakRate: 0.035,
});
check("수익률 0% < 7%", sim0.rows[36].total < sim.rows[36].total
  && sim0.rows[36].stock === 21000000 + 36 * 800000 + 7010000);

// ---- 순자산 추이 범위·변동 (순수 함수) ----
const trendHist = [
  { date: "2026-09-04", total_krw: 36000000 },
  { date: "2026-11-19", total_krw: 37000000 },
  { date: "2026-12-18", total_krw: 38863349 },
  { date: "2026-12-19", total_krw: 38863349 },
];
check("추이 1달 필터", filterTrend(trendHist, "2026-12-19", 1).length === 3);
check("추이 6개월 필터 (기록 시작부터)", filterTrend(trendHist, "2026-12-19", 6).length === 4);
check("추이 1년 필터", filterTrend(trendHist, "2026-12-19", 12).length === 4);
const ch = trendChange(filterTrend(trendHist, "2026-12-19", 6));
check("추이 변동액·변동률", ch.amount === 2863349 && ch.from === "2026-09-04"
  && Math.abs(ch.rate - 2863349 / 36000000) < 1e-9, JSON.stringify(ch));
check("추이 점 부족 시 null", trendChange([trendHist[0]]) === null);
check("추이 1일(어제 대비) 최근 2개", filterTrend(trendHist, "2026-12-19", 0).length === 2
  && filterTrend(trendHist, "2026-12-19", 0)[0].date === "2026-12-18");
check("추이 1일 기록 1개면 변동 null", trendChange(filterTrend([trendHist[0]], "2026-12-19", 0)) === null);

finish();
