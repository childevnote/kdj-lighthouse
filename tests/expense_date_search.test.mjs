// 지출 날짜 검색·일별 막대 클릭 연동
// 실행: node tests/expense_date_search.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const expenses = read("public/js/views/expenses.js");
const ui = read("public/js/ui.js");
const css = read("public/style.css");
const rules = read("UI_RULES.md");

check("검색 조건에 결제일 날짜 선택·해제 버튼",
  expenses.includes('id="exp-date"') && expenses.includes('type="date"')
  && expenses.includes('id="exp-date-clear"') && expenses.includes("날짜 해제"));
check("날짜 선택 시 그 날짜 결제건만 표시",
  expenses.includes('String(e.paid_at || "").slice(0, 10) === date')
  && expenses.includes("`${date} 내역`"));
check("검색어와 날짜는 AND 결합",
  expenses.includes("(!date || String(e.paid_at || \"\").slice(0, 10) === date)"));
check("다른 달 날짜 선택 시 월도 함께 이동",
  expenses.includes("date.slice(0, 7) !== expenseMonth")
  && expenses.includes("expenseMonth = date.slice(0, 7)"));
check("월 직접 변경 시 날짜 조건 해제",
  expenses.includes('expenseMonth = e.target.value; expenseDate = "";'));
check("일별 막대 클릭이 날짜 검색을 자동 설정하고 목록으로 이동",
  expenses.includes('clickKey: "date"')
  && expenses.includes("onBarClick: (d) => applyExpenseDate(d.date, { scroll: true })")
  && expenses.includes("selectedValue: () => expenseDate")
  && expenses.includes('node.dataset.barHit === expenseDate'));
check("값 0인 날짜 열도 클릭 가능한 히트 영역",
  ui.includes("data-bar-hit") && ui.includes('class="bar-hit')
  && ui.includes('height="${h - mb}"'));
check("막대 키보드 선택·선택 표시",
  ui.includes('e.key !== "Enter"') && ui.includes("aria-pressed")
  && css.includes(".bar-hit.selected") && css.includes(".bar-rect.selected"));
check("스켈레톤 검색·날짜·해제 자리",
  ui.includes("exp-search-skel") && css.includes(".exp-search-skel"));
check("UI_RULES에 날짜 검색·막대 연동 규칙",
  rules.includes("결제일 날짜 선택과 날짜 해제 버튼")
  && rules.includes("날짜 검색 조건이 그 날짜로 자동 설정"));

finish();
