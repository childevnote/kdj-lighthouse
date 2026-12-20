// 포트폴리오·거래내역·환전 평균(LIFO/전체)·리포트 API 로컬 검증
// 실행: node tests/api.test.mjs
import worker, { onRequest, fxAverages } from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();

// 자체 완결 픽스처 (보유 종목 + 환전/취소 포함 거래내역 + 리포트)
sqlite.exec(`
  INSERT INTO holdings (user_id,name,market,account,qty,avg_price,currency,purchase_fx,target_weight,eval_krw,return_rate)
  VALUES (1,'해외채권ETF','미국','계좌A',50,100,'USD',1300,0.4,7000000,0.01),
         (1,'국내지수ETF','국내','계좌B',200,25000,'KRW',NULL,0.7,6000000,-0.1),
         (1,'배당ETF','미국','계좌A',30,40,'USD',1320,0.1,1500000,-0.03),
         (1,'반도체주','미국','계좌A',10,150,'USD',1280,NULL,3000000,-0.2),
         (1,'지주주','미국','계좌A',5,500,'USD',1290,NULL,2000000,-0.03),
         (1,'광통신주','미국','계좌A',4,300,'USD',1350,NULL,1000000,-0.25);

  INSERT INTO transactions (user_id,date,section,type,name,fx,amount_krw,row_hash)
  VALUES (1,'2026-01-10','원화','환전원화출금',NULL,1300,6500000,'tx1'),
         (1,'2026-02-15','원화','환전원화출금',NULL,1350,6750000,'tx2'),
         (1,'2026-02-15','원화','환전원화출금취소',NULL,1350,6750000,'tx3'),
         (1,'2026-03-20','원화','환전원화출금',NULL,1400,14000000,'tx4'),
         (1,'2026-03-25','달러','구매','해외채권ETF',1400,7000000,'tx5');

  INSERT INTO reports (user_id,date,kind,total_eval_krw,principal_krw,return_rate,fx_rate,body)
  VALUES (1,'2026-12-17','총수익률',20500000,25000000,-0.18,1345,NULL),
         (1,'2026-12-17','TradingSecretary',NULL,NULL,NULL,NULL,'테스트 본문');
`);

async function call(method, path, body, headers = {}) {
  const req = new Request(`${HOST}/api/${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const authH = { authorization: "Bearer test-token" };

// fxAverages 단위 검증 (대응 취소 상쇄 + 대응 없는 취소 차감 + LIFO 역산)
const fxUnit = fxAverages([
  { date: "2026-01-01", type: "환전원화출금", fx: 1300, amount_krw: 1300000 }, // $1000 @ 1300
  { date: "2026-02-01", type: "환전원화출금", fx: 1350, amount_krw: 1350000 }, // 취소 대응
  { date: "2026-02-01", type: "환전원화출금취소", fx: 1350, amount_krw: 1350000 },
  { date: "2026-03-01", type: "환전원화출금", fx: 1400, amount_krw: 1400000 }, // $1000 @ 1400
], 1500);
check("fxAverages 유효 건수", fxUnit.valid_count === 2);
check("fxAverages 전체 평균", fxUnit.overall_avg === 1350, JSON.stringify(fxUnit));
check("fxAverages LIFO 역산 ($1000@1400 + $500@1300)", fxUnit.lifo_avg === 1366.67, JSON.stringify(fxUnit));

const s = await call("GET", "summary", null, authH);
check("summary 200", s.status === 200);
check("유효 환전 2건 (취소 상쇄)", s.data.fx.valid_count === 2, JSON.stringify(s.data.fx));
check("총평가금 합산", s.data.total_eval_krw === 7000000 + 6000000 + 1500000 + 3000000 + 2000000 + 1000000);
check("보유 종목 수 6", s.data.holdings_count === 6);

const h = await call("GET", "holdings", null, authH);
check("holdings 6행", h.status === 200 && h.data.holdings.length === 6);

const tx = await call("GET", "transactions?type=" + encodeURIComponent("환전원화출금") + "&limit=2", null, authH);
check("transactions 필터", tx.status === 200 && tx.data.transactions.length === 2 && tx.data.types.length === 3);
// 차트 집계: 표 limit과 무관하게 필터 전체를 월×구분으로 집계
check("transactions 차트 집계 행수", tx.data.chart.length === 3, JSON.stringify(tx.data.chart));
check("transactions 차트 집계 건수 합", tx.data.chart.reduce((s, r) => s + r.c, 0) === 3);
check("transactions 차트 집계 금액 합",
  tx.data.chart.reduce((s, r) => s + r.amt, 0) === 6500000 + 6750000 + 14000000);
const txAll = await call("GET", "transactions", null, authH);
check("transactions 차트 전체 건수", txAll.data.chart.reduce((s, r) => s + r.c, 0) === 5);

const rp = await call("GET", "reports", null, authH);
check("reports 2행", rp.status === 200 && rp.data.reports.length === 2);

const noAuth = await call("POST", "reports", { date: "2026-12-18", kind: "총수익률" });
check("쓰기 무인증 401", noAuth.status === 401);
const auth = await call("POST", "reports", { date: "2026-12-18", kind: "총수익률", return_rate: -0.1 }, authH);
check("쓰기 인증 성공", auth.status === 200 && auth.data.ok === true);
const put = await call("PUT", "holdings/1", { eval_krw: 7100000 }, authH);
check("holdings 수정", put.status === 200 && put.data.changes === 1);
const badPut = await call("PUT", "holdings/1", { eval_krw: "not-a-number" }, authH);
check("holdings 잘못된 숫자 400", badPut.status === 400);

// onRequest 직접 호출 호환성도 확인
const direct = await onRequest({
  request: new Request(`${HOST}/api/ping`),
  env,
  params: { path: ["ping"] },
});
check("onRequest 직접 호출 ping", direct.status === 200);

finish();
