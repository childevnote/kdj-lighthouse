// 모바일 카드형 표(.resp-table) 검증: 가로 스크롤 없이 라벨+값으로 표시 (UI_RULES)
// 실행: node tests/resp_table.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const css = read("public/style.css");

check("CSS: 모바일에서 resp-table 가로 스크롤 해제+행 카드화",
  css.includes(".resp-table { overflow-x: visible;") &&
  css.includes(".resp-table thead { display: none; }") &&
  css.includes("content: attr(data-label)"));
check("CSS: 첫 셀 제목은 라벨 없이, 빈 행·› 셀 처리",
  css.includes("td:first-child:not([data-label])") &&
  css.includes(".resp-table td.report-open { display: none; }"));

const views = {
  "public/js/views/assets.js": ["예상 현재 잔액", "월 납입", "만기", "평가금", "처방"],
  "public/js/views/stocks.js": ["수량", "평균매수가", "현재가", "평가금", "수익률"],
  "public/js/views/expenses.js": ["결제일시", "이름", "금액", "실지출"],
  "public/js/views/records.js": ["거래구분", "거래대금", "총평가금", "환차손익"],
  "public/js/views/admin.js": ["시각", "경로", "상태", "건수"],
};
for (const [file, labels] of Object.entries(views)) {
  const src = read(file);
  check(`${file}: resp-table 적용+data-label`,
    src.includes("resp-table") &&
    labels.every((l) => src.includes(`data-label="${l}"`)));
}

const expSrc = read("public/js/views/expenses.js");
check("모바일 지출: 할인·적립·누적은 펼칠 때만+날짜 제외 2열+알약 너비 맞춤",
  expSrc.includes("expandedExpenseIds") &&
  expSrc.includes("data-expense-expand") &&
  expSrc.includes("exp-detail") &&
  css.includes(".expense-table tbody tr:not(:has(> td.empty))") &&
  css.includes("grid-template-columns: repeat(2, minmax(0, 1fr))") &&
  css.includes(".expense-table tbody td.exp-detail { display: none; }") &&
  css.includes(".expense-table tbody tr.exp-expanded td.exp-detail { display: flex; }") &&
  css.includes("width: fit-content") &&
  read("UI_RULES.md").includes("할인·적립·누적은 행별 펼치기"));

check("CSS: 표 행 호버는 마우스 기기 전용+클릭 행 탭 하이라이트 끔 (터치 눌어붙음 방지)",
  css.includes("@media (hover: hover) and (pointer: fine) {\n  tbody tr:hover { background: var(--accent); }") &&
  !css.includes("\ntbody tr:hover") &&
  css.includes("tr.clickable {\n  -webkit-tap-highlight-color: transparent;") &&
  read("UI_RULES.md").includes("터치 기기에서는 탭·스크롤 뒤"));

check("UI_RULES에 카드형 표 규칙 명시",
  read("UI_RULES.md").includes(".resp-table"));

finish();
