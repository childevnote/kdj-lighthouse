// 모바일 편집기 스크롤 선택 차단 + 관리 문서(admindoc) 보기 전용
// 실행: node tests/mobile_editor_admindoc_readonly.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const sqlite = createTestDb();
const env = createEnv(sqlite);
const call = async (method, path, body) => {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", cookie: SESSION_COOKIE },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const editor = read("../public/js/editor.js");
const notesJs = read("../public/js/views/notes.js");
const css = read("../public/style.css");

// ---- 모바일 스크롤 선택 차단 ----
check("모바일 판정은 blk-touch 클래스로 CSS에 전달",
  editor.includes('container.classList.toggle("blk-touch", coarsePointer())'));
check("MQ4 중첩 not 미디어쿼리 없음(iOS 무효 방지)",
  !css.includes("(not (pointer: fine))") && css.includes(".block-editor.blk-touch"));
check("블록 드래그 선택 사각형은 마우스 전용",
  editor.includes('if (readOnly || e.pointerType !== "mouse" || e.button !== 0 || coarsePointer()) return;'));
check("편집 중 블록만 user-select text, 나머지는 none",
  css.includes(".block-editor.blk-touch .blk-editing")
  && css.includes("-webkit-user-select: none !important;"));
check("선택 하이라이트 끔", css.includes(".block-editor.blk-touch ::selection"));
check("스크롤 이동 12px에서 편집 닫기",
  editor.includes("Math.hypot(e.clientX - g.x, e.clientY - g.y) > 12"));

// ---- 편집기 보기 전용 모드 ----
check("readOnly 옵션·클래스",
  editor.includes("readOnly = false") && editor.includes('container.classList.toggle("blk-readonly", readOnly)'));
check("보기 전용은 전부 contenteditable=false",
  editor.includes('const editableAttr = () => (readOnly || coarsePointer() ? "false" : "true");'));
check("보기 전용 활성화·삽입·알림 차단",
  editor.includes("if (!ed || readOnly) return null;")
  && editor.includes("if (readOnly) return; // 보기 전용: 탭으로 블록 삽입·편집 열기 없음")
  && editor.includes("const notify = () => { if (readOnly) return;"));
check("보기 전용 편집 어포던스 숨김 CSS",
  css.includes(".block-editor.blk-readonly .blk-table-tools")
  && css.includes(".block-editor.blk-readonly .blk-handle"));

// ---- 관리 문서 프런트 보기 전용 ----
check("상세 보기 전용(원문·삭제·제목 없음, 날짜 텍스트)",
  notesJs.includes('const readOnly = kind === "admindoc";')
  && !notesJs.includes("note-title-readonly")
  && notesJs.includes("note-date-readonly")
  && notesJs.includes("보기 전용")
  && notesJs.includes("note-item--admindoc")
  && notesJs.includes("note-list-head--admindoc")
  && notesJs.includes('kind === "admindoc" ? "" : `<span>${sortHeadHtml(st, NOTE_COLUMNS[0])}</span>`')
  && notesJs.includes('const label = kind === "admindoc" ? (p.date || "—") : p.title;')
  && notesJs.includes('placeholder="${kind === "admindoc" ? "본문 검색" : "제목·본문 검색"}"'));
check("목록 문서 추가·컬럼 추가 버튼 없음",
  notesJs.includes('kind === "admindoc" ? "" : \'<button class="btn note-col-add-btn"')
  && notesJs.includes('kind === "admindoc" ? "" : `<button class="btn btn-primary note-add-btn"'));
check("목록 선택삭제 없음(순번만)",
  notesJs.includes("note-check--readonly")
  && notesJs.includes('if (kind === "admindoc") { st.selected.clear();'));
check("편집기에 readOnly 전달", notesJs.includes("onChange: scheduleSave, readOnly,"));
check("다중 선택 해제 후에도 보기 전용 contenteditable 복원 안 함",
  editor.includes('if (!readOnly && !coarsePointer())')
  && editor.includes('ed.contentEditable = "true"'));
check("보기 전용 편집 어포던스 DOM 자체 없음(추가·핸들·표/이미지 도구·원문 편집)",
  editor.includes('el.innerHTML = `${readOnly ? "" : `')
  && editor.includes('const tableEl = blockShell(b, `${readOnly ? "" : `<div class="blk-table-tools">')
  && editor.includes('${readOnly ? "" : `\n      <div class="blk-raw-bar">')
  && editor.includes('aria-readonly", "true"'));
check("보기 전용 체크박스·코드 언어·원문 textarea 비활성",
  editor.includes('${readOnly ? "disabled" : ""} aria-label="완료"')
  && editor.includes('<select class="blk-code-langsel" aria-label="코드 언어" ${readOnly ? "disabled" : ""}>')
  && notesJs.includes('${readOnly ? "readonly disabled" : ""}'));
check("보기 전용 템플릿·동기화·실행취소 저장 경로 차단",
  editor.includes('if (readOnly || !saveSyncBlock')
  && editor.includes('function insertTemplateContent(content, label) {\n    if (readOnly) return;')
  && editor.includes('function undoRedo(delta) {\n    if (readOnly) return;'));
check("관리 탭 이름 성능(내부 id·경로 유지)",
  read("../public/js/views/admin.js").includes('{ id: "docs", label: "성능" }')
  && read("../public/js/ui.js").includes('{ id: "docs", label: "성능" }')
  && read("../public/js/core.js").includes('admindoc: "성능"')
  && read("../public/js/core.js").includes('admindoc: "/admin?tab=docs"'));

// ---- 서버 보기 전용 ----
let r = await call("POST", "/api/admin/weekly-doc", {});
check("weekly-doc 생성 경로 제거(404)", r.status === 404, JSON.stringify(r.data));
// 기존 admindoc은 보기 전용 가드 유지 (문서는 직접 시드)
sqlite.prepare(
  `INSERT INTO notes (user_id, kind, title, date, meta, body)
   VALUES (1, 'admindoc', '기존 점검', '2026-12-21', '{}', '전체 컨디션: 관찰')`).run();
const docId = sqlite.prepare(
  "SELECT id FROM notes WHERE user_id = 1 AND kind = 'admindoc' ORDER BY id DESC LIMIT 1").get().id;
r = await call("POST", "/api/notes", { kind: "admindoc", title: "수동", body: "x" });
check("관리 문서 수동 생성 403", r.status === 403, String(r.status));
r = await call("PUT", `/api/notes/${docId}`, { title: "바꿈", body: "x" });
check("관리 문서 수정 403", r.status === 403, String(r.status));
r = await call("DELETE", `/api/notes/${docId}`);
check("관리 문서 삭제 403", r.status === 403, String(r.status));
r = await call("POST", "/api/notes/columns", { kind: "admindoc", label: "메모", mode: "sort" });
check("관리 문서 컬럼 추가 403", r.status === 403, String(r.status));
r = await call("DELETE", "/api/notes/columns/admindoc/c_x");
check("관리 문서 컬럼 삭제 403", r.status === 403, String(r.status));
r = await call("PATCH", `/api/notes/${docId}/column`, { column_id: "perf_api", value: "1" });
check("관리 문서 컬럼 값 수정 403", r.status === 403, String(r.status));
r = await call("PATCH", `/api/notes/${docId}`, { pinned: true });
check("고정 토글은 허용", r.status === 200 && r.data.pinned === true, JSON.stringify(r.data));
r = await call("PATCH", `/api/notes/${docId}`, { pinned: false });
check("고정 해제도 허용", r.status === 200 && r.data.pinned === false);
r = await call("GET", `/api/notes/${docId}`);
check("문서 본문 그대로", r.status === 200 && r.data.body.includes("전체 컨디션"));
// 다른 종류는 기존대로 수정 가능
r = await call("POST", "/api/notes", { kind: "briefing", title: "보고", body: "본문" });
const bid = r.data.id;
r = await call("PUT", `/api/notes/${bid}`, { title: "보고2", body: "본문2" });
check("일반 노트 수정 유지", r.status === 200, String(r.status));

finish();
