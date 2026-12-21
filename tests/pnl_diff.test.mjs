// 전일대비 총수익금 증감(pnlDiffByDate) 검증
// 실행: node tests/pnl_diff.test.mjs
import { pnlDiffByDate, signedWon } from "../public/js/core.js";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const reports = [
  { date: "2026-12-18", kind: "총수익률", total_eval_krw: 10500000, principal_krw: 11000000 },
  { date: "2026-12-16", kind: "총수익률", total_eval_krw: 9800000, principal_krw: 10000000 },
  { date: "2026-12-17", kind: "총수익률", total_eval_krw: 10200000, principal_krw: 10000000 },
  { date: "2026-12-17", kind: "TradingSecretary", total_eval_krw: null, principal_krw: null },
];
const map = pnlDiffByDate(reports);
check("첫 리포트는 전일대비 없음", !map.has("2026-12-16"));
check("전일대비 = 손익 차이", map.get("2026-12-17") === 400000, String(map.get("2026-12-17")));
check("원금 증가분은 증감에서 제외", map.get("2026-12-18") === -700000, String(map.get("2026-12-18")));
check("signedWon 양수 부호", signedWon(1234) === "+1,234원");
check("signedWon 음수", signedWon(-1234) === "-1,234원");
finish();
