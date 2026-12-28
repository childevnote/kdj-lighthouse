// 노트 전반 필터·정렬 (연월/날짜유무/설교자/본문/메일상태/업무 다중종류/메타 정렬/전역검색 종류)
// 실행: node tests/notes_filter_sort.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite, { API_TOKEN: "tok" });
const { check, finish } = createChecker();
async function call(method, path, body) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", cookie: SESSION_COOKIE },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
// 날짜 없는 종류는 date를 등록날짜(meta.notion_created)로 시드한다 (연월·기본 정렬 기준)
const add = (kind, title, date, meta, body = "본문") =>
  call("POST", "/api/notes", ["mail", "memo"].includes(kind)
    ? { kind, title, date, meta, body }
    : { kind, title, meta: { ...meta, ...(date ? { notion_created: date } : {}) }, body });
const titles = (r) => r.data.notes.map((n) => n.title);

// 설교: 설교자·본문·종류·연월
await add("sermon", "설교A", "2026-11-02", { preacher: "김목사", category: "주일설교", passage: ["요한복음 1장"] });
await add("sermon", "설교B", "2026-12-06", { preacher: "이목사", category: "주일설교", passage: ["로마서 8장", "요한복음 1장"] });
await add("sermon", "설교C", null, { category: "새벽기도회", passage: [] });
let r = await call("GET", "/api/notes?kind=sermon&preacher=" + encodeURIComponent("김목사"));
check("설교자 필터", titles(r).join() === "설교A", JSON.stringify(titles(r)));
r = await call("GET", "/api/notes?kind=sermon&preacher=__none__");
check("설교자 없음 필터", titles(r).join() === "설교C", JSON.stringify(titles(r)));
r = await call("GET", "/api/notes?kind=sermon&passage=" + encodeURIComponent("요한복음 1장"));
check("설교 본문 필터(배열)", titles(r).sort().join() === "설교A,설교B", JSON.stringify(titles(r)));
r = await call("GET", "/api/notes?kind=sermon&month=2026-11");
check("연월 필터(등록날짜 기준)", titles(r).join() === "설교A", JSON.stringify(titles(r)));
r = await call("GET", "/api/notes?kind=sermon&date_state=none");
check("날짜 유무 필터 무시(날짜 없는 종류)", titles(r).length === 3, JSON.stringify(titles(r)));
r = await call("GET", "/api/notes?kind=sermon");
check("설교 facet(연월·설교자·본문·전체)",
  r.data.total_all === 3 && r.data.months.length === 2
  && r.data.preachers.some((x) => x.preacher === "김목사" && x.c === 1)
  && r.data.passages.some((x) => x.passage === "요한복음 1장" && x.c === 2),
  JSON.stringify({ m: r.data.months, p: r.data.preachers, pa: r.data.passages }));
r = await call("GET", "/api/notes?kind=sermon&sort=preacher&dir=asc");
check("설교자 정렬(빈 값 뒤)", titles(r).join() === "설교B,설교A,설교C" || titles(r).at(-1) === "설교C",
  JSON.stringify(titles(r)));

// 묵상 본문 필터 제거: 옛 passage 파라미터를 보내도 무시하고 facet도 내려주지 않는다
await add("qt", "묵상1", "2026-12-01", { passage: "살전 4장" });
await add("qt", "묵상2", "2026-12-02", { passage: "살전 5장" });
r = await call("GET", "/api/notes?kind=qt&passage=" + encodeURIComponent("살전 4장"));
check("묵상 본문 필터 없음(옛 파라미터 무시·facet 없음)",
  titles(r).sort().join() === "묵상1,묵상2" && !("passages" in r.data),
  JSON.stringify({ t: titles(r), passages: r.data.passages }));

// 메일 상태 필터·건수 정렬
await add("mail", "메일1", "2026-12-01", { "신규": 5, "읽음 처리": 2, "검토 필요": 0, "삭제 처리": 1 });
await add("mail", "메일2", "2026-12-02", { "신규": 1, "읽음 처리": 0, "검토 필요": 3, "삭제 처리": 0 });
r = await call("GET", "/api/notes?kind=mail&mail_state=review");
check("메일 검토 필요 필터", titles(r).join() === "메일2", JSON.stringify(titles(r)));
r = await call("GET", "/api/notes?kind=mail&sort=mail_new&dir=desc");
check("메일 신규 건수 정렬", titles(r).join() === "메일1,메일2", JSON.stringify(titles(r)));
check("메일 상태 facet", r.data.mail_states.review === 1 && r.data.mail_states.new === 2,
  JSON.stringify(r.data.mail_states));

// 업무 종류 다중선택 (OR)
await add("worklog", "업무1", "2026-12-01", { "종류": JSON.stringify(["회의"]) });
await add("worklog", "업무2", "2026-12-02", { "종류": JSON.stringify(["개발로그", "공부"]) });
await add("worklog", "업무3", "2026-12-03", { "종류": JSON.stringify(["환경"]) });
r = await call("GET", "/api/notes?kind=worklog&tag=" + encodeURIComponent("회의")
  + "&tag=" + encodeURIComponent("공부"));
check("업무 종류 다중선택 OR", titles(r).sort().join() === "업무1,업무2", JSON.stringify(titles(r)));
r = await call("GET", "/api/notes?kind=worklog&sort=tag&dir=asc");
check("업무 종류 정렬(첫 종류 기준)", titles(r).length === 3, JSON.stringify(titles(r)));

// 업무 수동 고정 문서: 목록에서 빠지고 pinned_notes로 따로 내려온다
const dailyNote = await add("worklog", "일일 업무 일지", "2026-12-04", { "종류": JSON.stringify(["업무"]) });
await call("PATCH", `/api/notes/${dailyNote.data.id}`, { pinned: true });
r = await call("GET", "/api/notes?kind=worklog");
check("일일 업무 일지 수동 고정 분리", r.data.pinned_notes?.[0]?.title === "일일 업무 일지"
  && r.data.pinned?.title === "일일 업무 일지"
  && !titles(r).includes("일일 업무 일지") && r.data.total === 3 && r.data.total_all === 3,
  JSON.stringify({ pinned: r.data.pinned_notes?.map((n) => n.title), titles: titles(r), total: r.data.total }));
r = await call("GET", "/api/notes?kind=worklog&q=" + encodeURIComponent("일일"));
check("검색해도 고정 문서 목록 제외", !titles(r).includes("일일 업무 일지")
  && r.data.pinned_notes?.[0]?.title === "일일 업무 일지", JSON.stringify(titles(r)));

// 등록날짜 정렬 = 표시값(meta 생성 일시) 기준
await add("briefing", "보고옛날", null, { "생성 일시": "2024-01-01T00:00:00Z" });
await add("briefing", "보고최근", null, { "생성 일시": "2026-01-01T00:00:00Z" });
r = await call("GET", "/api/notes?kind=briefing&sort=created&dir=asc");
check("등록날짜 정렬 meta 기준", titles(r).join() === "보고옛날,보고최근", JSON.stringify(titles(r)));

// 전역 검색 종류 필터 + 종류별 건수
await call("POST", "/api/expenses", {
  name: "공통검색상점", paid_at: "2026-12-20T12:30", amount: 1000, actual: 1000,
  category: "식비", method: "신용카드", io: "지출",
});
await add("qt", "공통검색 묵상", "2026-12-03", { passage: "살전 1장" }, "공통검색 본문");
r = await call("GET", "/api/search?q=" + encodeURIComponent("공통검색"));
check("전역검색 종류 건수", r.data.kind_counts.some((x) => x.kind === "expense" && x.c === 1)
  && r.data.kind_counts.some((x) => x.kind === "qt" && x.c >= 1),
  JSON.stringify(r.data.kind_counts));
r = await call("GET", "/api/search?q=" + encodeURIComponent("공통검색") + "&kind=expense");
check("전역검색 지출만", r.data.total === 1 && r.data.results[0].type === "expense",
  JSON.stringify(r.data.results?.map((x) => x.kind)));
r = await call("GET", "/api/search?q=" + encodeURIComponent("공통검색") + "&kind=qt");
check("전역검색 묵상만", r.data.results.every((x) => x.kind === "qt") && r.data.total >= 1,
  JSON.stringify(r.data.results?.map((x) => x.kind)));

// 프론트 회귀: 날짜 열·툴바·URL 동기화·다중칩·검색 칩·스켈레톤 자리
const notesJs = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
const uiJs = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
check("노트 날짜 열", notesJs.includes('key: "date", label: "날짜"') && notesJs.includes("col-note-date"));
check("노트 필터 툴바(날짜·정렬 폼 없음)", notesJs.includes("note-filter-toolbar")
  && notesJs.includes("data-note-filter")
  && !notesJs.includes("data-note-sort-select")
  && !notesJs.includes("note-date-select") && !notesJs.includes("note-sort-select")
  && !uiJs.includes("note-date-select") && !uiJs.includes("note-sort-select"));
check("노트 URL 상태 동기화", notesJs.includes("hydrateNoteUrl") && notesJs.includes("syncNoteUrl"));
check("업무·프로젝트 종류 컬럼 선택 필터(라디오 칩 없음)",
  notesJs.includes("data-note-tag-filter") && notesJs.includes("data-note-group-filter")
  && notesJs.includes("note-col-kind") && notesJs.includes("kindFilterHeadHtml")
  && !notesJs.includes("data-worklog-tag") && !notesJs.includes('name: "project-group"')
  && !notesJs.includes('name: "mail-state"'));
const routeStateJs = readFileSync(new URL("../public/js/route-state.js", import.meta.url), "utf8");
check("전역검색 종류 칩", routeStateJs.includes("data-gs-kind") && routeStateJs.includes("kind_counts"));
check("스켈레톤 툴바 자리(설교만 칩·고정 카드)", uiJs.includes('view === "sermon"')
  && uiJs.includes('noteToolbarSkel') && uiJs.includes('note-filter-skel')
  && uiJs.includes('note-pinned-skel'));
check("모바일 상단 폼 연월·목록추가·추가 1:1:1·날짜 열 유지", css.includes(".note-list-controls {\n    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));")
  && css.includes(".note-filter-toolbar { display: contents; }")
  && css.includes(".col-created { display: none; }"));
check("PC 상단 폼 한 줄·추가 버튼 우측 끝",
  notesJs.indexOf('data-role="note-q"')
    < notesJs.indexOf('data-role="note-toolbar"', notesJs.indexOf('data-role="note-q"'))
  && notesJs.indexOf('data-role="note-toolbar"', notesJs.indexOf('data-role="note-q"'))
    < notesJs.indexOf('data-role="note-add"', notesJs.indexOf('data-role="note-q"'))
  && notesJs.includes('let toolbar = selectHtml("month", "연월", monthOpts, st.month, "note-month-select")')
  && !notesJs.includes('selectHtml("dateState"')
  && !notesJs.includes('data-role="note-month-slot"')
  && !notesJs.includes('chipsBox.innerHTML = tabs\n    + `<div class="note-filter-toolbar"')
  && css.includes(".note-list-controls {\n  flex-wrap: nowrap; min-width: 0; gap: var(--sp-3);")
  && css.includes(".note-filter-toolbar {\n  display: flex; gap: var(--sp-3); flex-wrap: nowrap;")
  && css.includes(".note-add-btn, .note-add-skel {\n  margin-left: auto; flex: 0 0 auto; height: 48px;")
  && uiJs.includes('note-add-skel'));

check("노트류 스크린샷 스타일 통일 (툴바 카드·라벨 내장 박스·값 라벨 중복 없음)",
  css.includes("border-radius: 16px;\n  padding: var(--sp-4); margin-bottom: var(--sp-4);")
  && css.includes(".note-filter-select {\n  display: inline-flex; align-items: center; gap: 8px; min-width: 0;\n  height: 48px;")
  && css.includes(".note-item .event-title { font-size: 15px;")
  && css.includes(".note-item { padding: 10px 4px;")
  && css.includes("white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }")
  && css.includes(".note-list-head--nodate, .note-item--nodate { grid-template-columns: 52px minmax(0, 1fr); }")
  && css.includes(".skel-note-row { height: 54px;")
  && notesJs.includes('`전체${st.totalAll != null ? ` (${num(st.totalAll, 0)}건)` : ""}`')
  && !notesJs.includes('"날짜 전체"') && !notesJs.includes('"설교자 전체"'));
check("묵상 본문 필터 폼 없음(설교만 본문 필터)",
  notesJs.includes('if (kind === "sermon" && (st.passages?.length || st.passage))')
  && notesJs.includes('kind === "sermon" ? toolbarSkel("본문", "note-passage-select")')
  && uiJs.includes('view === "sermon" ? noteSkelSelect("본문", "note-passage-select")')
  && !notesJs.includes('["sermon", "qt"].includes(kind) && st.passage')
  && !notesJs.includes('["sermon", "qt"].includes(kind) && (st.passages')
  && !uiJs.includes('["sermon", "qt"].includes(view) ? noteSkelSelect("본문"'));
check("고정 카드 순서(고정 > 검색조건 > 목록)",
  notesJs.indexOf('data-role="note-pinned"') < notesJs.indexOf('data-role="note-q"')
  && notesJs.indexOf('data-role="note-q"')
    < notesJs.indexOf('data-role="note-list"', notesJs.indexOf('data-role="note-q"'))
  && notesJs.includes("data-pinned-note") && css.includes(".note-pinned-card"));

finish();
