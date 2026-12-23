// 보유 종목·포트폴리오 처방전 필터·정렬: 계좌·시장 선택 필터(AND),
// 수량·평가금·비중·목표·수익률 정렬 순환(기본 평가금순→오름→내림→해제), 모바일 컨트롤
// 실행: node tests/holding_filter_sort.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";
import {
  nextColumnSort, columnFilterOptionsHtml, columnSortHeadHtml, listControlsHtml,
} from "../public/js/components.js";
import {
  HOLDING_FILTER_COLUMNS, HOLDING_SORT_COLUMNS, filterSortHoldings,
} from "../public/js/views/stocks.js";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const stocks = read("public/js/views/stocks.js");
const assets = read("public/js/views/assets.js");
const css = read("public/style.css");
const ui = read("public/js/ui.js");
const rules = read("UI_RULES.md");

// 합성 보유 종목 (실데이터 아님): 계좌 2종·시장 2종·목표/수익률 없음 포함
const held = [
  { name: "가상A", account: "ISA", market: "국내", qty: 100, eval_krw: 3000000, target_weight: 0.7, return_rate: 0.12 },
  { name: "가상B", account: "토스증권", market: "미국", qty: 10, eval_krw: 5000000, target_weight: null, return_rate: -0.05 },
  { name: "가상C", account: "ISA", market: "미국", qty: 50, eval_krw: 1000000, target_weight: 0.3, return_rate: null },
  { name: "가상D", account: "토스증권", market: "국내", qty: 5, eval_krw: 2000000, target_weight: 0.1, return_rate: 0.3 },
  { name: "가상E", account: "", market: "국내", qty: 1, eval_krw: 500000, target_weight: 0.05, return_rate: 0 },
];
const total = held.reduce((s, h) => s + h.eval_krw, 0);
const names = (list) => list.map((h) => h.name).join(",");
const run = (filters, sort) => names(filterSortHoldings(held, total, filters, sort));
const noFilter = { account: "", market: "" };
const noSort = { key: null, dir: "asc" };

check("필터 컬럼은 계좌·시장",
  HOLDING_FILTER_COLUMNS.map((c) => c.key).join(",") === "account,market");
check("정렬 컬럼은 수량·평가금·비중·목표·수익률",
  HOLDING_SORT_COLUMNS.map((c) => c.key).join(",")
    === "qty,eval_krw,weight,target_weight,return_rate");
check("기본 순서는 평가금 내림차순 (입력 순서 유지)",
  run(noFilter, noSort) === "가상A,가상B,가상C,가상D,가상E"
  && names(filterSortHoldings(
    held.slice().sort((a, b) => b.eval_krw - a.eval_krw), total, noFilter, noSort))
    === "가상B,가상A,가상D,가상C,가상E");
check("계좌 필터", run({ account: "ISA", market: "" }, noSort) === "가상A,가상C");
check("시장 필터", run({ account: "", market: "국내" }, noSort) === "가상A,가상D,가상E");
check("계좌+시장 AND", run({ account: "ISA", market: "국내" }, noSort) === "가상A");
check("빈 계좌는 (없음) 값으로 필터", run({ account: "__none__", market: "" }, noSort) === "가상E");
check("평가금 오름차순", run(noFilter, { key: "eval_krw", dir: "asc" })
  === "가상E,가상C,가상D,가상A,가상B");
check("비중 내림차순은 평가금순과 같음", run(noFilter, { key: "weight", dir: "desc" })
  === "가상B,가상A,가상D,가상C,가상E");
check("수량 오름차순", run(noFilter, { key: "qty", dir: "asc" })
  === "가상E,가상D,가상B,가상C,가상A");
check("목표 오름차순·없음은 뒤", run(noFilter, { key: "target_weight", dir: "asc" })
  === "가상E,가상D,가상C,가상A,가상B");
check("목표 내림차순·없음은 뒤", run(noFilter, { key: "target_weight", dir: "desc" })
  === "가상A,가상C,가상D,가상E,가상B");
check("수익률 오름차순·없음은 뒤", run(noFilter, { key: "return_rate", dir: "asc" })
  === "가상B,가상E,가상A,가상D,가상C");
check("필터+정렬 결합", run({ account: "토스증권", market: "" }, { key: "return_rate", dir: "desc" })
  === "가상D,가상B");
check("정렬 순환 기본→오름→내림→해제",
  JSON.stringify(nextColumnSort(noSort, "qty")) === '{"key":"qty","dir":"asc"}'
  && JSON.stringify(nextColumnSort({ key: "qty", dir: "asc" }, "qty")) === '{"key":"qty","dir":"desc"}'
  && JSON.stringify(nextColumnSort({ key: "qty", dir: "desc" }, "qty")) === '{"key":null,"dir":"asc"}'
  && JSON.stringify(nextColumnSort({ key: "qty", dir: "desc" }, "eval_krw")) === '{"key":"eval_krw","dir":"asc"}');
check("필터 옵션은 전체+값별 건수+(없음)",
  (() => {
    const html = columnFilterOptionsHtml(HOLDING_FILTER_COLUMNS[0], held, "ISA");
    return html.includes("계좌 전체") && html.includes("계좌·ISA (2)")
      && html.includes("계좌·토스증권 (2)") && html.includes("계좌·(없음) (1)")
      && html.includes('value="ISA" selected');
  })());
check("정렬 머리 화살표·aria-sort",
  columnSortHeadHtml(HOLDING_SORT_COLUMNS[1], { key: "eval_krw", dir: "asc" }, "data-x")
    .includes("평가금 ↑")
  && columnSortHeadHtml(HOLDING_SORT_COLUMNS[1], { key: "eval_krw", dir: "desc" }, "data-x")
    .includes('aria-sort="descending"')
  && !columnSortHeadHtml(HOLDING_SORT_COLUMNS[1], noSort, "data-x").includes("↑"));
check("모바일 컨트롤(필터 2 + 정렬 선택)",
  (() => {
    const html = listControlsHtml({
      filterColumns: HOLDING_FILTER_COLUMNS, sortColumns: HOLDING_SORT_COLUMNS,
      filters: { account: "ISA", market: "" }, sort: { key: "qty", dir: "desc" },
      rows: held, filterAttr: "data-holding-filter",
      sortSelectAttr: "data-holding-sort-select",
      defaultSortLabel: "기본 평가금순", ariaLabel: "보유 종목 필터와 정렬",
    });
    return html.includes("list-controls") && html.includes("list-sort-select")
      && html.includes("정렬·기본 평가금순") && html.includes('value="qty:desc" selected')
      && html.includes('class="active"');
  })());
check("주식 화면 연결(컨트롤·머리·빈 상태·스켈레톤)",
  stocks.includes("data-holding-filter") && stocks.includes("data-holding-sort-select")
  && stocks.includes("조건에 맞는 종목이 없습니다")
  && stocks.includes("listControlsSkeletonHtml()"));
check("처방전 같은 데이터·규칙 재사용",
  assets.includes("filterSortHoldings(") && assets.includes("data-rx-filter")
  && assets.includes("data-rx-sort-select")
  && assets.includes('["eval_krw", "weight", "return_rate"]'));
check("컨트롤 CSS(모바일 2열+정렬 한 줄·활성 표시)",
  css.includes(".list-controls {") && css.includes(".list-controls .list-sort-select")
  && css.includes("select.active") && css.includes(".list-controls-skel"));
check("스켈레톤 컨트롤 자리(주식·자산 셸)", (ui.match(/skelListControls\(\)/g) || []).length >= 2);
check("UI_RULES에 보유 종목·처방전 규칙",
  rules.includes("보유 종목·포트폴리오 처방전 필터·정렬"));

finish();
