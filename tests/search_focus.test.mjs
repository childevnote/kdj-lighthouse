// 검색 중 포커스·커서 유지: 결과 갱신이 검색 입력칸을 교체하면 안 된다.
// 입력칸이 교체되면 포커스가 풀려 백스페이스가 페이지 뒤로가기로 먹힌다.
// 실행: node tests/search_focus.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const notes = read("public/js/views/notes.js");
const records = read("public/js/views/records.js");
const expenses = read("public/js/views/expenses.js");
const calendar = read("public/js/views/calendar.js");
const admin = read("public/js/views/admin.js");
const workout = read("public/js/views/workout.js");

// 노트 검색: 전체 재렌더(renderNotes) 대신 목록 영역만 교체
const noteSearch = notes.slice(notes.indexOf("const runNoteSearch"),
  notes.indexOf("if (st.listFresh"));
check("노트 검색 부분 갱신 (목록 영역만 스켈레톤→결과)",
  noteSearch.includes('box.innerHTML = noteListSkeleton')
  && noteSearch.includes("paintNoteList(kind, el, st)")
  && !noteSearch.includes("renderNotes(kind)"));
check("노트 검색 stale 응답 가드",
  notes.includes("fetchNotePage(kind, st, isCurrent)")
  && notes.includes("if (isCurrent && !isCurrent()) return d;"));

// 리포트 검색: 전체 재렌더(renderReports) 대신 표 영역만 교체
const reportSearch = records.slice(records.indexOf("const runReportSearch"),
  records.indexOf("const chartsDone"));
check("리포트 검색 부분 갱신 (표 영역만 스켈레톤→결과)",
  reportSearch.includes("reportTableSkeleton()")
  && reportSearch.includes("paintReports(mergedRows, mergedTotal)")
  && !reportSearch.includes("renderReports()"));
check("리포트 검색 stale 응답 가드",
  reportSearch.includes("seq !== reportSearchSeq"));

// 나머지 검색창은 원래 부분 갱신이라 입력칸이 살아 있다 (회귀 방지 확인)
check("지출 검색은 표만 다시 그림",
  expenses.includes('bindSearchInput($("#exp-q", el)')
  && expenses.includes("paintExpTable();\n  });"));
check("일정 검색은 결과 상자만 다시 그림",
  calendar.includes('bindSearchInput($("#cal-q", el), (q) => runCalSearch(q, 1))'));
check("거래내역 검색은 표만 다시 그림",
  records.includes('bindSearchInput($("#tx-q", el), resetPageLoad)'));
check("관리 변경기록 검색은 목록만 다시 그림",
  admin.includes("bindSearchInput(q, (v) => { histState.q = v; loadHistory(); })"));
const routeState = read("public/js/route-state.js");
check("전역 검색은 결과 상자만 다시 그림",
  routeState.includes("bindSearchInput(gsInput, async (q) => {")
  && routeState.includes("gsResults.innerHTML"));
const workoutSearch = workout.slice(workout.indexOf('[data-workout-catalog-search]') - 10,
  workout.indexOf('// 루틴: 추가·전환·삭제는 즉시 반영'));
check("운동 종목 검색은 목록·건수만 부분 갱신 (입력칸 유지)",
  workoutSearch.includes(".workout-db-count")
  && workoutSearch.includes(".workout-db-list")
  && !workoutSearch.includes("draw(el, monday)"));

finish("search focus");
