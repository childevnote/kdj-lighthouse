// 목록 컬럼 헤더·정렬, 체크박스 호버, 공통 다이얼로그, 페이지 제목
// 실행: node tests/list_header_dialog.test.mjs
import { readFileSync, readdirSync } from "node:fs";
import { pageHead } from "../public/js/components.js";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const notes = read("../public/js/views/notes.js");
const css = read("../public/style.css");
const worker = read("../public/_worker.js");
const ui = read("../public/js/ui.js");

// 컬럼 헤더 + 정렬
check("목록 컬럼 헤더", notes.includes("noteListHeadHtml") && notes.includes("NOTE_COLUMNS"));
check("업무 표 정렬 헤더", notes.includes("WORKLOG_COLUMNS") && notes.includes("data-sort"));
check("정렬 순환 기본→오름→내림→기본", notes.includes('st.sort = key; st.sortDir = "asc"') && notes.includes('st.sortDir === "asc") st.sortDir = "desc"') && notes.includes("st.sort = null"));
check("서버 정렬 화이트리스트", worker.includes("SORT_EXPR") && worker.includes('url.searchParams.get("sort")'));
check("모바일 업무 등록/수정 열 숨김", css.includes(".note-table .col-date-meta { display: none; }"));

// 체크박스 순서·호버·순번 가운데
const checkHtml = notes.slice(notes.indexOf("noteCheckHtml"), notes.indexOf("noteCheckHtml") + 400);
check("체크박스→순번 순서", checkHtml.indexOf('type="checkbox"') < checkHtml.indexOf("note-seq"));
check("순번 가운데 정렬", /\.note-seq \{[^}]*text-align: center/.test(css));
check("체크박스 호버 표시", css.includes(".note-item:hover .note-check input")
  && css.includes(".has-selection .note-check input"));
check("터치 기기 체크박스 상시", css.includes("@media (hover: none) { .note-check input { opacity: 1; } }"));

// 브라우저 기본 팝업 없음
const jsFiles = ["../public/app.js", "../public/js/ui.js", "../public/js/editor.js",
  ...readdirSync(new URL("../public/js/views/", import.meta.url)).map((f) => "../public/js/views/" + f)];
const nativePopups = jsFiles.filter((f) => /\b(alert|confirm|prompt)\(/.test(read(f)));
check("alert/confirm/prompt 잔재 없음", nativePopups.length === 0);
check("공통 다이얼로그", ui.includes("showAlert") && ui.includes("showConfirm") && ui.includes("showPrompt")
  && ui.includes('id="dlg-x"'));

// 페이지 제목+설명
const head = pageHead("업무", "업무 기록과 일일 업무일지", "<div>탭</div>");
check("pageHead 제목+설명+우측 슬롯", head.includes("page-heading") && head.includes(">업무<")
  && head.includes("업무 기록과 일일 업무일지") && head.includes("page-head-right"));
for (const [file, title] of [
  ["home.js", "홈"], ["calendar.js", "일정"], ["stocks.js", "주식"],
  ["assets.js", "자산"], ["expenses.js", "지출"], ["admin.js", "관리"],
]) {
  check(`페이지 제목 ${title}`, read("../public/js/views/" + file).includes(`pageHead("${title}"`));
}
check("노트 페이지 제목", notes.includes('worklog: ["업무", "업무 기록과 일일 업무일지"]'));

finish();
