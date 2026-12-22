// 행 실지출(혜택 차감 후) 산식과 화면 연결 검증
// 실행: node tests/expense_net.test.mjs
import { readFileSync } from "node:fs";
import { expenseNet } from "../public/js/core.js";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const exp = readFileSync(new URL("../public/js/views/expenses.js", import.meta.url), "utf8");
const home = readFileSync(new URL("../public/js/views/home.js", import.meta.url), "utf8");

check("실지출 = 기준액 - 카드 할인 - 프라임 적립",
  expenseNet({ amount: 10000, actual: 10000, card_discount: 700, prime: 300 }) === 9000);
check("택시 기준액 0이어도 혜택만큼 차감",
  expenseNet({ amount: 10000, actual: 0, card_discount: 700, prime: 300 }) === -1000);
check("기준액이 비면 금액을 기준액으로 사용",
  expenseNet({ amount: 10000, actual: null, card_discount: 700, prime: 300 }) === 9000);
check("혜택이 없으면 기준액 그대로",
  expenseNet({ amount: 10000, actual: 8000 }) === 8000);

check("목록 행 실지출은 혜택 차감 후 값 표시",
  exp.includes('<td class="exp-field" data-label="실지출"><b>${won(expenseNet(e))}</b></td>'));
check("누적도 같은 expenseNet 사용", exp.includes("cumNet += expenseNet(e)"));
check("유형별·일별 집계도 같은 expenseNet 사용",
  exp.includes("+ net;") && exp.includes("daily[d - 1].value += net;"));
check("유형별 도넛 중심값은 양수 조각 합계와 일치",
  exp.includes('centerValue: wonShort(catDonutTotal) + "원"'));
check("도넛 상세 유형 기준도 expenseNet",
  exp.includes("const basis = (e) => (isCat ? expenseNet(e)"));
check("수정 모달 기준액 라벨 구분", exp.includes("혜택 차감 전 실지출 (원)"));
check("홈 총실지출도 같은 expenseNet 사용", home.includes("totalNet += expenseNet(e)"));

finish();
