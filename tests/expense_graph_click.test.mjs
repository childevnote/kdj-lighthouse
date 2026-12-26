// 지출 그래프 클릭·날짜피커·안내 문구
// 실행: node tests/expense_graph_click.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const expenses = read("public/js/views/expenses.js");
const ui = read("public/js/ui.js");
const css = read("public/style.css");
const rules = read("UI_RULES.md");

check("일별 막대 중앙 클릭이 히트 영역으로 통과",
  css.includes(".bar-rect[data-bar-value] { pointer-events: none; }")
  && ui.includes("data-bar-hit"));
check("라인 차트 클릭 지점은 호버 지점과 같은 계산",
  ui.includes("onPointClick") && ui.includes("const indexAt")
  && ui.includes("onPointClick(pts[i], i)"));
check("월별 추이 클릭 시 최상단 월이 그 월로 이동",
  expenses.includes("onPointClick: async (p)")
  && expenses.includes("expenseMonth = p.x; expenseDate = \"\";")
  && expenses.includes("월을 누르면 그 월로 이동"));
check("날짜 선택 폼 클릭 시 데이트피커가 열림 (label 활성화 차단)",
  (ui.match(/e\.preventDefault\(\); open\(\);/g) || []).length >= 2
  && expenses.includes('id="exp-date"')
  && expenses.includes('$(".exp-date-filter .csel-btn", el)?.click()'));
check("스크롤이 겹쳐도 패널이 즉시 닫히지 않음",
  /cselOpen\??\.place\?\.\(\)/.test(ui)
  && !/addEventListener\("scroll"[\s\S]{0,200}closeCsel/.test(ui));
check("행 클릭해서 수정 문구 없음",
  !expenses.includes("행 클릭해서 수정") && !expenses.includes("exp-count"));
check("UI_RULES에 그래프 클릭·데이트피커 규칙",
  rules.includes("막대 중앙을 포함해")
  && rules.includes("호버된 월 지점을 클릭하면")
  && rules.includes("데이트피커가 바로 열려"));

finish();
