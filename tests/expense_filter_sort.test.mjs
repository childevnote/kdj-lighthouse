// 지출 목록 컬럼 필터·정렬: 유형·종류·기록 출처 선택 필터,
// 결제일시·금액·할인·적립·실지출 정렬 순환(기본→오름→내림→해제)
// 실행: node tests/expense_filter_sort.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const expenses = read("public/js/views/expenses.js");
const css = read("public/style.css");
const ui = read("public/js/ui.js");
const rules = read("UI_RULES.md");

check("필터 컬럼은 유형·종류·기록 출처",
  expenses.includes('{ key: "category", label: "유형"')
  && expenses.includes('{ key: "method", label: "종류"')
  && expenses.includes('{ key: "source", label: "기록 출처"'));
check("정렬 컬럼은 결제일시·금액·할인·적립·실지출",
  ["paid_at", "amount", "card_discount", "prime", "net"]
    .every((k) => expenses.includes(`{ key: "${k}"`)));
check("실지출 정렬값은 expenseNet 계산값",
  expenses.includes('key === "net" ? expenseNet(e)'));
check("필터는 세 조건 AND + 값별 건수 옵션",
  expenses.includes("EXPENSE_FILTER_COLUMNS.every")
  && expenses.includes("`${label} 전체`")
  && expenses.includes("(${counts.get(v)})"));
check("정렬 순환 기본→오름→내림→해제",
  expenses.includes('expenseSort = { key, dir: "asc" }')
  && expenses.includes('expenseSort = { key, dir: "desc" }')
  && expenses.includes('expenseSort = { key: null, dir: "asc" }')
  && expenses.includes('" ↑"') && expenses.includes('" ↓"'));
check("필터·정렬 변경 시 첫 페이지",
  (expenses.match(/expensePage = 1; setPageUrl\(1\); paintExpTable\(\);/g) || []).length >= 3);
check("모바일 선택 컨트롤(필터 3 + 정렬 1)",
  expenses.includes("exp-list-controls")
  && expenses.includes("data-exp-sort-select")
  && expenses.includes("정렬·기본 결제일시순"));
check("활성 필터·정렬 표시 CSS",
  css.includes("select.active") && css.includes(".exp-sort-btn.active")
  && css.includes(".exp-list-controls, .exp-list-controls-skel"));
check("스켈레톤 모바일 컨트롤 자리", ui.includes("exp-list-controls-skel"));
check("UI_RULES에 필터·정렬 규칙", rules.includes("지출 내역 목록 컬럼 필터·정렬"));

finish();
