// 노트 사용자 컬럼(추가 시 정렬/필터 결정) + 관리 주간 문서
// 실행: node tests/note_columns_weekly_doc.test.mjs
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
const add = (kind, title, date = "2026-12-01", meta = {}) =>
  call("POST", "/api/notes", { kind, title, date, meta, body: "본문" });

// 컬럼 추가: 정렬/필터 방식은 추가 시점에만 결정
let r = await call("POST", "/api/notes/columns", { kind: "qt", label: "점수", mode: "sort" });
check("정렬 컬럼 추가", r.status === 200 && r.data.column.mode === "sort", JSON.stringify(r.data));
const scoreId = r.data.column.id;
r = await call("POST", "/api/notes/columns", { kind: "qt", label: "상태", mode: "filter" });
check("필터 컬럼 추가", r.status === 200 && r.data.column.mode === "filter");
const stateId = r.data.column.id;
r = await call("POST", "/api/notes/columns", { kind: "qt", label: "점수", mode: "filter" });
check("같은 이름 중복 거부", r.status === 400, String(r.status));
r = await call("POST", "/api/notes/columns", { kind: "qt", label: "x", mode: "both" });
check("방식 검증", r.status === 400, String(r.status));
// 방식 변경 API는 없다 (추가 시점에만 결정)
r = await call("PUT", "/api/notes/columns", { kind: "qt", id: scoreId, mode: "filter" });
check("방식 변경 불가", r.status === 404, String(r.status));

const a = await add("qt", "문서A", "2026-12-03");
const b = await add("qt", "문서B", "2026-12-02");
const c = await add("qt", "문서C", "2026-12-01");
await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: scoreId, value: "30" });
await call("PATCH", `/api/notes/${b.data.id}/column`, { column_id: scoreId, value: "100" });
await call("PATCH", `/api/notes/${c.data.id}/column`, { column_id: scoreId, value: "9" });
await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: stateId, value: "완료" });
await call("PATCH", `/api/notes/${b.data.id}/column`, { column_id: stateId, value: "진행" });
await call("PATCH", `/api/notes/${c.data.id}/column`, { column_id: stateId, value: "완료" });

r = await call("GET", "/api/notes?kind=qt");
check("목록에 컬럼 정의·facet 포함",
  r.data.columns?.length === 2
  && r.data.column_facets?.[stateId]?.find((f) => f.value === "완료")?.c === 2,
  JSON.stringify({ cols: r.data.columns, facets: r.data.column_facets }));

// 숫자 정렬 (9 < 30 < 100, 문자열 정렬이면 100이 먼저)
r = await call("GET", `/api/notes?kind=qt&sort=col:${scoreId}&dir=asc`);
check("정렬 컬럼 오름차순 숫자 기준",
  r.data.notes.map((n) => n.title).join() === "문서C,문서A,문서B",
  r.data.notes.map((n) => n.title).join());
r = await call("GET", `/api/notes?kind=qt&sort=col:${scoreId}&dir=desc`);
check("정렬 컬럼 내림차순",
  r.data.notes.map((n) => n.title).join() === "문서B,문서A,문서C",
  r.data.notes.map((n) => n.title).join());
// 필터 컬럼은 정렬로 쓸 수 없고, 정렬 컬럼은 필터로 쓸 수 없다
r = await call("GET", `/api/notes?kind=qt&sort=col:${stateId}&dir=asc`);
check("필터 컬럼 정렬 무시(기본 날짜순)",
  r.data.notes.map((n) => n.title).join() === "문서A,문서B,문서C",
  r.data.notes.map((n) => n.title).join());
r = await call("GET", `/api/notes?kind=qt&cf_${stateId}=${encodeURIComponent("완료")}`);
check("필터 컬럼 값 선택",
  r.data.total === 2 && r.data.notes.every((n) => n.title !== "문서B"),
  JSON.stringify(r.data.notes.map((n) => n.title)));
r = await call("GET", `/api/notes?kind=qt&cf_${scoreId}=30`);
check("정렬 컬럼 필터 무시", r.data.total === 3, String(r.data.total));

// 필터 컬럼 다중 배지: 추가·중복 방지·삭제·잘못된 수정 액션 차단
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: stateId, action: "add", value: "긴급" });
check("필터 다중 배지 추가", r.status === 200 && JSON.stringify(r.data.value) === JSON.stringify(["완료", "긴급"]), JSON.stringify(r.data));
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: stateId, action: "add", value: "긴급" });
check("필터 동일 배지 중복 방지", r.status === 200 && r.data.value.length === 2, JSON.stringify(r.data));
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: stateId, action: "add", value: "   " });
check("필터 빈 배지 추가 거부 400", r.status === 400, String(r.status));
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: stateId, action: "edit", value: "수정불가" });
check("필터 배지 수정 액션 거부 400", r.status === 400, String(r.status));
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: scoreId, action: "add", value: "x" });
check("정렬 컬럼 배지 액션 거부 400", r.status === 400, String(r.status));

// 구 단일 문자열 값 호환 (직접 SQL로 스칼라 문자열 삽입)
const d = await add("qt", "문서D", "2026-12-04", { custom_columns: { [stateId]: "보류" } });
r = await call("GET", `/api/notes?kind=qt&cf_${stateId}=${encodeURIComponent("긴급")}`);
check("다중 배지 필터링(긴급)", r.data.total === 1 && r.data.notes[0].title === "문서A", JSON.stringify(r.data.notes.map((n) => n.title)));
r = await call("GET", `/api/notes?kind=qt&cf_${stateId}=${encodeURIComponent("보류")}`);
check("구 단일 문자열 필터 호환", r.data.total === 1 && r.data.notes[0].title === "문서D", JSON.stringify(r.data.notes.map((n) => n.title)));
r = await call("GET", "/api/notes?kind=qt");
check("다중 배지 facet 건수",
  r.data.column_facets?.[stateId]?.find((f) => f.value === "완료")?.c === 2
  && r.data.column_facets?.[stateId]?.find((f) => f.value === "긴급")?.c === 1
  && r.data.column_facets?.[stateId]?.find((f) => f.value === "보류")?.c === 1,
  JSON.stringify(r.data.column_facets?.[stateId]));

// 배지 삭제 → 마지막 배지 삭제 시 __none__ 집계
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: stateId, action: "remove", value: "긴급" });
check("필터 배지 개별 삭제", r.status === 200 && JSON.stringify(r.data.value) === JSON.stringify(["완료"]), JSON.stringify(r.data));
r = await call("PATCH", `/api/notes/${d.data.id}/column`, { column_id: stateId, action: "remove", value: "보류" });
check("필터 마지막 배지 삭제 시 null", r.status === 200 && r.data.value === null, JSON.stringify(r.data));
r = await call("GET", `/api/notes?kind=qt&cf_${stateId}=__none__`);
check("배지 모두 삭제된 문서 __none__ 필터", r.data.total === 1 && r.data.notes[0].title === "문서D");

// 정렬 컬럼 값 입력 후 빈 값 저장(PATCH + PUT)
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: scoreId, value: "" });
check("정렬 컬럼 빈 값 PATCH 저장", r.status === 200 && r.data.value === null, JSON.stringify(r.data));
let aFull = await call("GET", `/api/notes/${a.data.id}`);
check("정렬 컬럼 빈 값 DB 반영", JSON.parse(aFull.data.meta).custom_columns?.[scoreId] === undefined, aFull.data.meta);
r = await call("PATCH", `/api/notes/${a.data.id}/column`, { column_id: scoreId, value: "77" });
check("정렬 컬럼 재입력 저장", r.status === 200 && r.data.value === 77);
r = await call("PUT", `/api/notes/${a.data.id}`, { meta: { custom_columns: { [stateId]: ["완료"] } } });
aFull = await call("GET", `/api/notes/${a.data.id}`);
check("정렬 컬럼 빈 값 PUT 저장(필터 배지 유지)",
  r.status === 200
  && JSON.parse(aFull.data.meta).custom_columns?.[scoreId] === undefined
  && JSON.stringify(JSON.parse(aFull.data.meta).custom_columns?.[stateId]) === JSON.stringify(["완료"]),
  aFull.data.meta);

// 다른 목록에는 컬럼이 섞이지 않는다
r = await call("GET", "/api/notes?kind=briefing");
check("목록별 컬럼 분리", (r.data.columns || []).length === 0);

// 컬럼 삭제
r = await call("DELETE", `/api/notes/columns/qt/${stateId}`);
check("컬럼 삭제", r.status === 200 && r.data.columns.length === 1);
r = await call("DELETE", `/api/notes/columns/qt/${stateId}`);
check("없는 컬럼 삭제 404", r.status === 404, String(r.status));

// ---- 주간 관리 문서 ----
// 성능 표본: 지난 7일 200ms → 최근 7일 100ms (API +50% 개선), DB는 악화
const dayIso = (ago) => new Date(Date.now() + 9 * 3600000 - ago * 86400000)
  .toISOString().slice(0, 10);
const ins = sqlite.prepare(
  `INSERT INTO perf_samples (user_id, day, created_at, ttfb_ms, api_ms, db_ms, stats_ms, font_bytes)
   VALUES (1, ?, datetime('now'), ?, ?, ?, ?, ?)`);
try {
  ins.run(dayIso(1), 100, 100, 50, 80, 10240);
  ins.run(dayIso(8), 200, 200, 25, 80, 20480);
} catch { /* perf_samples는 첫 호출 때 생성 — 아래 생성 후 재시도 */ }
r = await call("POST", "/api/admin/weekly-doc", {});
if (r.data.created) {
  // 표본이 없던 첫 문서면 표본 넣고 강제 갱신으로 개선치를 만든다
  try {
    ins.run(dayIso(1), 100, 100, 50, 80, 10240);
    ins.run(dayIso(8), 200, 200, 25, 80, 20480);
  } catch {}
  r = await call("POST", "/api/admin/weekly-doc", { force: true });
}
check("주간 문서 생성", r.status === 200 && !!r.data.id, JSON.stringify(r.data));
const docId = r.data.id;
r = await call("POST", "/api/admin/weekly-doc", {});
check("주간 문서 멱등(같은 주 중복 생성 없음)",
  r.data.created === false && r.data.id === docId, JSON.stringify(r.data));
r = await call("GET", "/api/notes?kind=admindoc");
check("문서 목록 시스템 컬럼(성능 개선치·컨디션)",
  r.data.columns?.some((x) => x.id === "perf_api" && x.mode === "sort")
  && r.data.columns?.some((x) => x.id === "condition" && x.mode === "filter"),
  JSON.stringify(r.data.columns?.map((x) => x.id)));
const doc = r.data.notes.find((n) => n.id === docId);
const meta = JSON.parse(doc.meta);
check("개선치 양수=개선·음수=악화",
  meta.perf_improvement.api_ms === 50 && meta.perf_improvement.db_ms === -100,
  JSON.stringify(meta.perf_improvement));
const full = await call("GET", `/api/notes/${docId}`);
check("문서 본문에 컨디션·인프라·성능 표",
  full.data.body.includes("전체 컨디션") && full.data.body.includes("인프라 구성도 상태")
  && full.data.body.includes("성능 실측") && full.data.body.includes("+50.0%")
  && full.data.body.includes("-100.0%"),
  full.data.body.slice(0, 200));
// 시스템 컬럼 값은 인라인 수정 불가
r = await call("PATCH", `/api/notes/${docId}/column`, { column_id: "perf_api", value: "1" });
check("시스템 컬럼 수정 거부(관리 문서 보기 전용 403)", r.status === 403, String(r.status));

// 프런트 정적 확인: 문서 탭·컬럼 추가 UI·방식 선택
const notesJs = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
const adminJs = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
const uiJs = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
check("컬럼 추가 UI(방식 선택·추가 시점 고정 안내)",
  notesJs.includes("openAddColumnDialog") && notesJs.includes("추가할 때만 정할 수 있습니다")
  && notesJs.includes('value="sort"') && notesJs.includes('value="filter"'));
check("컬럼 헤더 삭제 버튼·필터 다중 배지 UI·confirm z-index",
  notesJs.includes("data-header-delete-col")
  && notesJs.includes("note-col-badge")
  && notesJs.includes("data-badge-add")
  && notesJs.includes("data-badge-remove")
  && notesJs.includes("data-detail-badge-add")
  && notesJs.includes("openAddBadgeDialog")
  && notesJs.includes('if (e.key === "Enter")')
  && readFileSync(new URL("../public/style.css", import.meta.url), "utf8").includes("#app-dialog { z-index: 70; }"));
const styleCss = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const uiRules = readFileSync(new URL("../UI_RULES.md", import.meta.url), "utf8");
check("목록추가 버튼 이름(옛 + 컬럼 아님)",
  notesJs.includes('data-role="note-col-add">+ 목록추가</button>')
  && !notesJs.includes('data-role="note-col-add">+ 컬럼</button>'));
check("모바일 연월·목록추가·추가 1:1:1 같은 행",
  styleCss.includes("grid-template-columns: repeat(3, minmax(0, 1fr))")
  && styleCss.includes(".note-month-select { grid-column: 1; grid-row: 2; }")
  && styleCss.includes(".note-col-add-btn { grid-column: 2; grid-row: 2;")
  && styleCss.includes(".note-list-controls .note-add-btn { grid-column: 3; grid-row: 2;")
  && uiJs.includes("note-col-add-skel")
  && notesJs.includes("compactMonth")
  && uiRules.includes("연월·목록추가·문서 추가 버튼을 1:1:1 같은 행"));
check("관리 문서 탭 + 주간 자동 생성 연결",
  adminJs.includes('{ id: "docs", label: "문서" }')
  && adminJs.includes("/api/admin/weekly-doc")
  && adminJs.includes('id="view-admindoc"')
  && uiJs.includes('{ id: "docs", label: "문서" }'));

// md 스킬: API 토큰으로 주간 문서 생성 가능, 다른 admin은 여전히 차단
const tokenCall = async (method, path, body) => {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", authorization: "Bearer test-token" },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
r = await tokenCall("POST", "/api/admin/weekly-doc", {});
check("md 스킬 토큰으로 주간 문서 접근(멱등)", r.status === 200 && r.data.ok === true,
  JSON.stringify(r.data));
r = await tokenCall("GET", "/api/admin/stats");
check("다른 admin 엔드포인트는 토큰 차단 유지", r.status === 403, String(r.status));
r = await tokenCall("GET", "/api/registry");
check("md 스킬 레지스트리 등록 행 시드",
  r.data.registry?.some((x) => x.skill === "md" && x.cron_id === "skill-md" && x.status === "applied"),
  JSON.stringify(r.data.registry?.map((x) => x.skill)));
check("인프라 구성도 스킬 노드에 md 포함", adminJs.includes("gm·ts·dq·mo·wb·cs·md"));

finish();
