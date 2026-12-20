// 표 좌상단 총 개수 + 페이저 중앙 정렬
// 실행: node tests/list_count.test.mjs
import { readFileSync } from "node:fs";
import { listCountHtml, pagerHtml } from "../public/js/core.js";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();

// 총 개수 형식
check("기본 총 개수", listCountHtml(628) === '<div class="list-count">총 <b>628</b>건</div>', listCountHtml(628));
check("천 단위 구분", listCountHtml(12345).includes("<b>12,345</b>"));
check("필터 기준 표시", listCountHtml(12, { label: "필터 결과" }).includes("필터 결과 총 <b>12</b>건"));
check("검색 기준 표시", listCountHtml(3, { label: "검색 결과" }).includes("검색 결과 총 <b>3</b>건"));
check("단위 교체(종목)", listCountHtml(10, { unit: "종목" }).includes("총 <b>10</b>종목"));
check("0건 표시", listCountHtml(0).includes("총 <b>0</b>건"));
check("라벨 이스케이프", !listCountHtml(1, { label: "<x>" }).includes("<x>"));

// 페이저: "N/M페이지" 글자 없이 버튼만 중앙 정렬
const pager = pagerHtml(2, 628);
check("페이저 페이지 글자 없음", !pager.includes("페이지</span>") && !pager.includes("2/21"), pager);
check("페이저 총 건수 중복 없음", !pager.includes("총 628건"));
check("페이저 이전/다음", pager.includes("이전") && pager.includes("다음"));

// 페이저 중앙 정렬 CSS
const core = readFileSync(new URL("../public/js/core.js", import.meta.url), "utf8");
check("페이저 중앙 정렬", /\.pager\{[^}]*justify-content:center/.test(core));

// 각 화면 표 좌상단 개수 적용
for (const [file, min] of [
  ["records.js", 2], ["expenses.js", 1], ["notes.js", 1],
  ["calendar.js", 1], ["admin.js", 1], ["stocks.js", 1],
]) {
  const src = readFileSync(new URL(`../public/js/views/${file}`, import.meta.url), "utf8");
  const uses = (src.match(/listCountHtml\(/g) || []).length;
  check(`${file} 총 개수 ${min}곳 이상`, uses >= min, `${uses}곳`);
}
const notes = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
check("전역 검색 총 개수", notes.includes("검색 결과 총"));

finish();
