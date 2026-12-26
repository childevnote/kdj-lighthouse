// 카드 실적 MD 내보내기: 합계 산식과 같은 행만, 홈·지출 카드 우상단 버튼
// 실행: node tests/card_perf_export.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";
import { cardPerfRows, cardPerfTotal, cardPerfMarkdown } from "../public/js/core.js";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

const rows = [
  { id: 3, paid_at: "2026-12-03T09:00", name: "가상카페|본점", method: "페이스페이", category: "커피전문점", amount: 5000, actual: 5000, card_discount: 850, prime: 200, source: "사진입력" },
  { id: 1, paid_at: "2026-12-01T12:00", name: "가상분식", method: "신용카드", category: "식비", amount: 10000, actual: 10000, card_discount: 0, prime: 0, source: "수동입력" },
  { id: 2, paid_at: "2026-12-02T12:00", name: "가상편의점", method: "토스페이", category: "편의점", amount: 3000, actual: 3000, source: "자동입력" },
  { id: 4, paid_at: "2026-12-04T12:00", name: "현금건", method: "현금", category: "식비", amount: 99999, actual: 99999 },
  { id: 5, paid_at: "2026-12-05T12:00", name: "토스카드건", method: "토스카드", category: "식비", amount: 88888, actual: 88888 },
  { id: 6, paid_at: "2026-11-30T12:00", name: "지난달건", method: "신용카드", category: "식비", amount: 77777, actual: 77777 },
];

const perfRows = cardPerfRows(rows, "2026-12");
check("포함 종류·해당 월만 선별", perfRows.length === 3);
check("결제일시 오름차순", perfRows.map((e) => e.id).join(",") === "1,2,3");
check("합계는 할인·적립 차감 없는 결제 금액 합", cardPerfTotal(perfRows) === 18000);

const md = cardPerfMarkdown(rows, "2026-12");
check("MD 제목·합계·건수", md.includes("# 2026년 12월 카드 실적 내역")
  && md.includes("- 합계: 18,000원 (3건)"));
check("MD 표에 포함 행만", md.includes("가상분식") && md.includes("가상편의점")
  && !md.includes("현금건") && !md.includes("토스카드건") && !md.includes("지난달건"));
check("이름의 파이프 이스케이프", md.includes("가상카페\\|본점"));
check("할인·적립·실지출 열", md.includes("| 5,000원 | 850원 | 200원 | 3,950원 |"));
check("빈 달도 표·합계 0", cardPerfMarkdown(rows, "2026-10").includes("- 합계: 0원 (0건)"));

const home = read("public/js/views/home.js");
const expenses = read("public/js/views/expenses.js");
const components = read("public/js/components.js");
const ui = read("public/js/ui.js");
const css = read("public/style.css");
check("공용 버튼 컴포넌트", components.includes("cardPerfExportButton")
  && components.includes("data-card-perf-export") && components.includes("MD 내보내기"));
check("홈 카드 실적 우상단 버튼+다운로드", home.includes("actionHtml: cardPerfExportButton()")
  && home.includes("downloadCardPerfMarkdown(all, curMonth)"));
check("홈 버튼 클릭이 카드 이동으로 전파되지 않음",
  home.includes('e.target.closest?.("[data-card-perf-export]")'));
check("지출 카드 실적 우상단 버튼+선택 월 다운로드",
  expenses.includes('statCard("카드 실적"') && expenses.includes("cardPerfExportButton()")
  && expenses.includes("downloadCardPerfMarkdown(rows, expenseMonth)"));
const financeMath = read("public/js/domain/finance-math.js");
check("합계와 내보내기가 같은 행 선별 사용",
  financeMath.includes("cardPerfTotal(cardPerfRows(")
  && home.includes("computeMonthBudgetStats(")
  && expenses.includes("computeMonthBudgetStats("));
check("스켈레톤 버튼 자리 (홈·지출)", ui.includes("skel-export-btn")
  && ui.includes('skeletonStats(4, "grid-4", { actionIndex: 3 })'));
check("버튼 모바일 터치 높이", css.includes(".card-perf-export-btn { height: 40px; min-height: 40px; }"));

finish();
