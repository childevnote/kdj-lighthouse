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
const mountJs = read("../public/js/editor-bn/mount.jsx");
const notesJs = read("../public/js/views/notes.js");
const css = read("../public/style.css");

// ---- 모바일 기본 보기 모드 + 편집/완료 토글 (스크롤 선택 원천 차단) ----
check("모바일 터치 판정은 마우스(pointer: fine) 부재 시만",
  notesJs.includes('window.matchMedia?.("(pointer: coarse)").matches')
  && notesJs.includes('!window.matchMedia?.("(pointer: fine)").matches'));
check("모바일 기존 노트는 보기 모드로 시작 (편집기 미마운트)",
  notesJs.includes("let mobileEditing = !readOnly && (!touchDevice || !n);")
  && notesJs.includes("if (readOnly || (touchDevice && !mobileEditing)) {\n    renderReadOnlyBody();"));
check("모바일 편집/완료 토글 버튼 제공",
  notesJs.includes('data-role="nt-edit-toggle"')
  && notesJs.includes('editToggleBtn.textContent = "편집"')
  && notesJs.includes('editToggleBtn.textContent = "완료"'));
check("원문 토글 버튼 및 숨김 textarea 제거",
  !notesJs.includes("nt-raw-toggle") && !notesJs.includes('data-role="nt-body"'));
check("모바일 보기 모드에서 메타 입력칸 잠금",
  notesJs.includes("const lock = readOnly || (touchDevice && !mobileEditing);")
  && notesJs.includes('if ("disabled" in input) input.disabled = lock;'));
check("BlockNote 보기 전용 옵션·클래스",
  mountJs.includes("readOnly = false")
  && mountJs.includes("editable={!readOnly}")
  && mountJs.includes('container.classList.toggle("kdj-bn-readonly", !!readOnly)')
  && mountJs.includes('setAttribute("aria-readonly", "true")'));
check("보기 전용에서 슬래시·멘션 메뉴와 업로드·저장 콜백 차단",
  mountJs.includes("readOnly ? undefined : createMediaUploader(callbacks)")
  && mountJs.includes("callbacks.saveSyncBlock = readOnly ? null : saveSyncBlock")
  && mountJs.includes("{!readOnly && ("));
check("MQ4 중첩 not 미디어쿼리 없음(iOS 무효 방지)",
  !css.includes("(not (pointer: fine))") && css.includes(".kdj-bn-root"));

// ---- 관리 문서 프런트 보기 전용 ----
check("상세 보기 전용(원문·삭제·제목·편집 버튼 없음, 날짜 텍스트)",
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
check("보기 전용에서 BlockNote 마운트 건너뜀 (순수 HTML 렌더)",
  notesJs.includes("renderReadOnlyBody();")
  && notesJs.includes("renderMarkdown(bodySnapshot)"));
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
