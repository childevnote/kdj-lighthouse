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
sqlite.exec(`CREATE TABLE IF NOT EXISTS perf_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, day TEXT NOT NULL,
  created_at TEXT NOT NULL, ttfb_ms INTEGER, api_ms INTEGER,
  api_def INTEGER NOT NULL DEFAULT 1, db_ms INTEGER,
  stats_ms INTEGER, font_bytes INTEGER, viewport_w INTEGER
)`);
const ins = sqlite.prepare(
  `INSERT INTO perf_samples (user_id, day, created_at, ttfb_ms, api_ms, api_def, db_ms, stats_ms, font_bytes)
   VALUES (1, ?, datetime('now'), ?, ?, 2, ?, ?, ?)`);
ins.run(dayIso(1), 100, 100, 50, 80, 10240);
ins.run(dayIso(8), 200, 200, 25, 80, 20480);
r = await call("POST", "/api/admin/weekly-doc", {});
check("주간 문서 생성", r.status === 200 && !!r.data.id, JSON.stringify(r.data));
const docId = r.data.id;
r = await call("POST", "/api/admin/weekly-doc", {});
check("주간 문서 멱등(같은 주 중복 생성 없음)",
  r.data.created === false && r.data.id === docId, JSON.stringify(r.data));
r = await call("POST", "/api/admin/weekly-doc", { force: true });
check("이번 주 문서 강제 갱신 제거(force 무시·멱등)",
  r.data.created === false && r.data.id === docId, JSON.stringify(r.data));

// ---- 수동 성능실측 스냅샷 생성 (전 버전 대비 개선치) ----
const m1 = await call("POST", "/api/admin/weekly-doc", {
  manual: true,
  perf: { ttfb_ms: 200, api_ms: 150, api_def: 2, font_bytes: 20480 },
});
check("수동 생성 1차(새 문서 생성·기존 주간 문서 미덮어쓰기)",
  m1.status === 200 && m1.data.created === true && m1.data.manual === true
  && m1.data.id !== docId && m1.data.title.includes("성능실측"),
  JSON.stringify(m1.data));
const m2 = await call("POST", "/api/admin/weekly-doc", {
  manual: true,
  perf: { ttfb_ms: 100, api_ms: 180, api_def: 2, font_bytes: 10240 },
});
check("수동 생성 2차(직전 수동 문서 대비 개선치: TTFB +50%, API -20%, 폰트 +50%)",
  m2.status === 200 && m2.data.created === true && m2.data.id !== m1.data.id
  && m2.data.prev_doc_id === m1.data.id
  && m2.data.perf_improvement.ttfb_ms === 50
  && m2.data.perf_improvement.api_ms === -20
  && m2.data.perf_improvement.font_bytes === 50,
  JSON.stringify(m2.data));
const m2Full = await call("GET", `/api/notes/${m2.data.id}`);
check("수동 생성 본문에 기록 시각·비교 기준·개선치 표",
  m2Full.data.body.includes("수동 기록 · 직전 버전 대비")
  && m2Full.data.body.includes(m1.data.title)
  && m2Full.data.body.includes("+50.0%")
  && m2Full.data.body.includes("-20.0%"),
  m2Full.data.body.slice(0, 400));

// 정의가 다른 이전 문서와는 API 개선치를 표시하지 않는다
sqlite.prepare(
  `INSERT INTO notes (user_id, kind, title, date, meta, body)
   VALUES (1, 'admindoc', '구 정의 문서', ?, ?, '본문')`)
  .run(dayIso(0), JSON.stringify({
    perf_values: { ttfb_ms: 100, api_ms: 752, db_ms: 10, stats_ms: 10, font_bytes: 10240 },
  }));
const mDef = await call("POST", "/api/admin/weekly-doc", {
  manual: true,
  perf: { ttfb_ms: 100, api_ms: 20, api_def: 2, font_bytes: 10240 },
});
check("이전 문서 API 정의 다르면 개선치 미표시·버전 기록",
  mDef.status === 200 && mDef.data.perf_api_def === 2
  && mDef.data.perf_values.api_ms === 20
  && mDef.data.perf_prev_values.api_ms === null
  && mDef.data.perf_improvement.api_ms === null,
  JSON.stringify(mDef.data));
sqlite.prepare("DELETE FROM notes WHERE id = ?").run(mDef.data.id);
sqlite.prepare("DELETE FROM notes WHERE title = '구 정의 문서'").run();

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

// 성능 컬럼: 기록값 앞 표시 + 퍼센트 괄호 + 기록값 기준 정렬(0 우선·null 맨 뒤)
{
  const listRes = await call("GET", "/api/notes?kind=admindoc");
  const ttfbCol = listRes.data.columns?.find((x) => x.id === "perf_ttfb");
  const fontCol = listRes.data.columns?.find((x) => x.id === "perf_font");
  check("성능 컬럼 메타(perf_values·pctPath·unit)",
    ttfbCol?.metaPath === "perf_values.ttfb_ms"
    && ttfbCol?.pctPath === "perf_improvement.ttfb_ms"
    && ttfbCol?.unit === "ms"
    && fontCol?.metaPath === "perf_values.font_bytes"
    && fontCol?.pctPath === "perf_improvement.font_bytes"
    && fontCol?.unit === "bytes",
    JSON.stringify({ ttfbCol, fontCol }));

  // 별도 정렬 검증용 행 3건 (m1=200ms/null, m2=100ms/+50%, m3=150ms/-50% → 개선치순과 기록값순이 다름)
  const m3 = await call("POST", "/api/admin/weekly-doc", {
    manual: true,
    perf: { ttfb_ms: 150, api_ms: 120, api_def: 2, font_bytes: 0 },
  });
  const m4 = await call("POST", "/api/admin/weekly-doc", {
    manual: true,
    perf: { ttfb_ms: 50, api_ms: 250, api_def: 2 },
  });
  const ascRes = await call("GET", "/api/notes?kind=admindoc&sort=col:perf_ttfb&dir=asc");
  const ttfbAscVals = ascRes.data.notes.map((n) => JSON.parse(n.meta).perf_values?.ttfb_ms ?? null);
  const descRes = await call("GET", "/api/notes?kind=admindoc&sort=col:perf_ttfb&dir=desc");
  const ttfbDescVals = descRes.data.notes.map((n) => JSON.parse(n.meta).perf_values?.ttfb_ms ?? null);
  const isSortedAsc = ttfbAscVals.every((v, i, arr) => i === 0 || (arr[i - 1] != null && (v == null || arr[i - 1] <= v)));
  const isSortedDesc = ttfbDescVals.every((v, i, arr) => i === 0 || (arr[i - 1] != null && (v == null || arr[i - 1] >= v)));
  check("TTFB 컬럼 기록값 기준 오름/내림차순 정렬(개선치 순 아님)",
    m3.status === 200 && m4.status === 200
    && ttfbAscVals[0] === 50 && isSortedAsc
    && ttfbDescVals[0] === 200 && isSortedDesc,
    JSON.stringify({ ttfbAscVals, ttfbDescVals }));

  const fontAsc = await call("GET", "/api/notes?kind=admindoc&sort=col:perf_font&dir=asc");
  const fontAscVals = fontAsc.data.notes.map((n) => JSON.parse(n.meta).perf_values?.font_bytes ?? null);
  const fontNullTail = fontAscVals.slice(fontAscVals.indexOf(null));
  check("폰트 컬럼 기록값 오름차순 정렬(0 우선·null 맨 뒤)",
    fontAscVals[0] === 0
    && (fontAscVals.indexOf(null) === -1 || fontNullTail.every((v) => v === null)),
    JSON.stringify(fontAscVals));
  // 뒤이어 진행되는 컨디션 테스트를 위해 임시 수동 문서 정리
  sqlite.prepare("DELETE FROM notes WHERE id IN (?, ?)").run(m3.data.id, m4.data.id);
}

// 프런트 정적 확인: 문서 탭·컬럼 추가 UI·방식 선택
const notesJs = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
const adminJs = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8")
  + "\n" + readFileSync(new URL("../public/js/admin/infra.js", import.meta.url), "utf8");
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
check("관리 문서 탭 + 수동 생성 버튼 교체(이번 주 문서 갱신 제거)",
  adminJs.includes('{ id: "docs", label: "문서" }')
  && adminJs.includes("/api/admin/weekly-doc")
  && adminJs.includes('data-role="admin-doc-create">수동 생성</button>')
  && !adminJs.includes("weekly-doc-refresh")
  && !adminJs.includes("이번 주 문서 갱신")
  && adminJs.includes("manual: true")
  && adminJs.includes('id="view-admindoc"')
  && uiJs.includes('{ id: "docs", label: "문서" }'));
check("컨디션 4단계 배지 색상(관찰=tag-blue) + 기준 시각 초기화 버튼",
  notesJs.includes('v === "관찰" ? "tag-blue"')
  && adminJs.includes('data-role="condition-reset">기준 시각 초기화</button>')
  && adminJs.includes("/api/admin/condition-reset"));
check("관리 문서 성능 컬럼 기록값 먼저 + 괄호 퍼센트 + 기록값 정렬 안내",
  notesJs.includes('metaValueByPath(n, col.pctPath)')
  && notesJs.includes('class="note-perf-val"')
  && notesJs.includes('(${pctNum > 0 ? "+" : ""}${pctNum.toFixed(1)}%)')
  && notesJs.includes("기록값 기준 정렬")
  && adminJs.includes("기록값 기준으로 정렬합니다")
  && styleCss.includes(".note-perf-cell")
  && styleCss.includes(".note-perf-val"));

// ---- 4단계 컨디션 세부 판정 + 1시간 회복 창 + 기준 시각 초기화 검증 ----
// 1) 스킬 지연만 있을 때는 주의가 아니라 '관찰' 상한
check("스킬 지연만 있으면 컨디션 '관찰'(주의 아님) + 5영역 표",
  m2.data.condition === "관찰"
  && Array.isArray(m2.data.condition_areas) && m2.data.condition_areas.length === 5
  && m2.data.condition_areas.some((a) => a.name === "배치 신선도" && a.status === "관찰")
  && m2Full.data.body.includes("| 영역 | 상태 | 요약 |")
  && m2Full.data.body.includes("판정 근거:"),
  JSON.stringify({ cond: m2.data.condition, areas: m2.data.condition_areas }));

// 2) 2시간 전 내부 5xx 15건은 1시간 회복 창 밖이라 등급 미반영(24h 이력으로만 표시)
const insErrAt = sqlite.prepare(
  `INSERT INTO api_errors (root, method, status, message, created_at) VALUES (?, ?, ?, ?, datetime('now', ?))`);
for (let i = 0; i < 15; i++) insErrAt.run("events", "GET", 500, "old err " + i, "-2 hours");
const mOld = await call("POST", "/api/admin/weekly-doc", { manual: true });
check("1시간 초과 과거 5xx 15건은 등급 미반영(24h 이력 참고만)",
  mOld.status === 200 && mOld.data.condition === "관찰"
  && mOld.data.condition_areas.find((a) => a.name === "오류율")?.status === "정상"
  && mOld.data.condition_areas.find((a) => a.name === "오류율")?.detail.includes("24h 5xx 이력 15건"),
  JSON.stringify({ cond: mOld.data.condition, areas: mOld.data.condition_areas }));

// 3) 최근 1시간 내 client-error + 4xx + 외부 news 502 → '관찰' 유지
insErrAt.run("client-error", "POST", null, "ResizeObserver test", "0 seconds");
insErrAt.run("shortcut", "POST", 422, "문자 파싱 실패", "0 seconds");
insErrAt.run("news", "GET", 502, "rss 429", "0 seconds");
const mObs = await call("POST", "/api/admin/weekly-doc", { manual: true });
check("클라/4xx 제외 + 외부 news 502는 '관찰' 유지",
  mObs.status === 200 && mObs.data.condition === "관찰"
  && mObs.data.condition_areas.find((a) => a.name === "오류율")?.status === "관찰"
  && mObs.data.condition_areas.find((a) => a.name === "오류율")?.detail.includes("최근 1h 내부 5xx 0건")
  && mObs.data.condition_areas.find((a) => a.name === "오류율")?.detail.includes("외부 1건")
  && /클라\/4xx \d+건\(제외\)/.test(mObs.data.condition_areas.find((a) => a.name === "오류율")?.detail || ""),
  JSON.stringify({ cond: mObs.data.condition, areas: mObs.data.condition_areas }));

// 4) 최근 1시간 내부 5xx 3건 → '주의' (외부 RSS 관찰 항목은 주의 근거에서 제외)
for (let i = 0; i < 3; i++) insErrAt.run("events", "GET", 500, "internal err " + i, "0 seconds");
const mWarn = await call("POST", "/api/admin/weekly-doc", { manual: true });
check("최근 1h 내부 5xx 3건 → '주의' 상승(근거 정밀 분리)",
  mWarn.status === 200 && mWarn.data.condition === "주의"
  && mWarn.data.condition_reasons.some((x) => x.includes("내부 5xx 3건"))
  && !mWarn.data.condition_reasons.some((x) => x.includes("외부")),
  JSON.stringify({ cond: mWarn.data.condition, reasons: mWarn.data.condition_reasons }));

// 5) 최근 1시간 내부 5xx 5건 이상 → '이상'
for (let i = 0; i < 2; i++) insErrAt.run("expenses", "GET", 500, "internal err burst " + i, "0 seconds");
const mCrit = await call("POST", "/api/admin/weekly-doc", { manual: true });
check("최근 1h 내부 5xx 5건 → '이상' 상승(근거 정밀 분리)",
  mCrit.status === 200 && mCrit.data.condition === "이상"
  && mCrit.data.condition_reasons.some((x) => x.includes("내부 5xx 5건"))
  && !mCrit.data.condition_reasons.some((x) => x.includes("외부")),
  JSON.stringify({ cond: mCrit.data.condition, reasons: mCrit.data.condition_reasons }));

// 6) 기준 시각 초기화(Acknowledge): 과거 에러 로그는 보존하면서 즉시 오류율 정상 회복
const beforeErrCount = sqlite.prepare("SELECT COUNT(*) AS c FROM api_errors").get().c;
const rst = await call("POST", "/api/admin/condition-reset", {});
const afterErrCount = sqlite.prepare("SELECT COUNT(*) AS c FROM api_errors").get().c;
check("기준 시각 초기화 200 + 과거 api_errors 무삭제 보존",
  rst.status === 200 && !!rst.data.condition_reset_at && beforeErrCount === afterErrCount,
  JSON.stringify({ rst: rst.data, beforeErrCount, afterErrCount }));
const mAfterReset = await call("POST", "/api/admin/weekly-doc", { manual: true });
check("기준 시각 초기화 직후 오류율 정상 회복 + 24h 이력 표시",
  mAfterReset.status === 200 && mAfterReset.data.condition === "관찰"
  && mAfterReset.data.condition_areas.find((a) => a.name === "오류율")?.status === "정상"
  && mAfterReset.data.condition_areas.find((a) => a.name === "오류율")?.detail.includes("초기화 이후 내부 5xx 0건")
  && mAfterReset.data.condition_areas.find((a) => a.name === "오류율")?.detail.includes("24h 5xx 이력 20건"),
  JSON.stringify({ cond: mAfterReset.data.condition, areas: mAfterReset.data.condition_areas }));

// 7) 초기화 이후 새로 발생한 5xx는 즉시 재반영
for (let i = 0; i < 3; i++) insErrAt.run("notes", "GET", 500, "post-reset err " + i, "+2 seconds");
const mPostReset = await call("POST", "/api/admin/weekly-doc", { manual: true });
check("기준 시각 초기화 이후 신규 5xx 3건 → 다시 '주의' 반영",
  mPostReset.status === 200 && mPostReset.data.condition === "주의"
  && mPostReset.data.condition_reasons.some((x) => x.includes("초기화 이후 내부 5xx 3건")),
  JSON.stringify({ cond: mPostReset.data.condition, reasons: mPostReset.data.condition_reasons }));

// 8) condition_reset_at 범용 settings 수정 차단
const protRes = await call("PUT", "/api/settings/condition_reset_at", { value: "2099-01-01 00:00:00" });
check("condition_reset_at 범용 settings PUT 403 차단", protRes.status === 403, String(protRes.status));

// 9) 외부 프록시 502(news/weather/fx/indices)는 req_stats 5xx에 집계돼도 내부 오류율·주의에서 제외
sqlite.prepare("UPDATE api_errors SET created_at = datetime('now', '-5 seconds') WHERE message LIKE 'post-reset err %'").run();
const rst2 = await call("POST", "/api/admin/condition-reset", {});
check("외부 프록시 테스트 전 초기화 200", rst2.status === 200);
const kNow = new Date(Date.now() + 9 * 3600000);
const kDay = kNow.toISOString().slice(0, 10);
const kHour = kNow.getUTCHours();
const insReq = sqlite.prepare(
  `INSERT INTO req_stats (day, hour, path_group, method, status_class, count)
   VALUES (?, ?, ?, 'GET', ?, ?)
   ON CONFLICT(day, hour, path_group, method, status_class) DO UPDATE SET count = count + excluded.count`);
insReq.run(kDay, kHour, "/api/events", "2xx", 100);
insReq.run(kDay, kHour, "/api/news", "5xx", 10);
insReq.run(kDay, kHour, "/api/weather", "5xx", 5);
insReq.run(kDay, kHour, "/api/fx", "5xx", 3);
insReq.run(kDay, kHour, "/api/indices", "5xx", 2);
insErrAt.run("weather", "GET", 502, "upstream 503", "+2 seconds");
insErrAt.run("fx", "GET", 502, "fetch failed", "+2 seconds");
insErrAt.run("indices", "GET", 502, "timeout", "+2 seconds");
const mExtOnly = await call("POST", "/api/admin/weekly-doc", { manual: true });
const extErrArea = mExtOnly.data.condition_areas?.find((a) => a.name === "오류율");
check("외부 프록시(news/weather/fx/indices) 502 다수여도 내부 5xx 0건·관찰 유지",
  mExtOnly.status === 200
  && mExtOnly.data.condition === "관찰"
  && extErrArea?.status === "관찰"
  && extErrArea?.detail.includes("내부 5xx 0건")
  && extErrArea?.detail.includes("외부 3건")
  && !extErrArea?.detail.includes("5xx율"),
  JSON.stringify({ cond: mExtOnly.data.condition, extErrArea }));
// req_1h_internal_5xx가 외부 프록시 502를 뺀 값인지 확인 + 초기화 비활성(1h 창) 상태에서도 외부 502는 5xx율 미산출
sqlite.prepare("DELETE FROM settings WHERE user_id = 1 AND key = 'condition_reset_at'").run();
sqlite.prepare("UPDATE api_errors SET created_at = datetime('now', '-2 hours') WHERE root IN ('events', 'expenses', 'notes')").run();
const mExtNoReset = await call("POST", "/api/admin/weekly-doc", { manual: true });
const extNoResetArea = mExtNoReset.data.condition_areas?.find((a) => a.name === "오류율");
check("초기화 비활성(1h 창)에서도 외부 502 다수는 관찰 유지·5xx율 미산출",
  mExtNoReset.status === 200
  && mExtNoReset.data.condition === "관찰"
  && extNoResetArea?.status === "관찰"
  && extNoResetArea?.detail.includes("내부 5xx 0건")
  && !extNoResetArea?.detail.includes("5xx율"),
  JSON.stringify({ cond: mExtNoReset.data.condition, extNoResetArea }));
const statsExt = await call("GET", "/api/admin/stats");
check("adminStats req_1h_internal_5xx 외부 502 제외",
  statsExt.data.health_extra?.errors_live_breakdown?.req_1h_5xx >= 20
  && statsExt.data.health_extra?.errors_live_breakdown?.req_1h_internal_5xx === 0,
  JSON.stringify(statsExt.data.health_extra?.errors_live_breakdown));

// 10) 지연시간은 단일 실측이 아니라 7일 중앙값 기준 판정 + 관리 문서 목록/상세 제목 숨김
const latArea = mExtOnly.data.condition_areas?.find((a) => a.name === "지연시간");
check("지연시간 7일 중앙값 기준 정상 판정 및 요약 표기",
  latArea?.status === "정상"
  && latArea?.detail.includes("7d중앙")
  && latArea?.detail.includes("API 7일 중앙 100ms"),
  JSON.stringify(latArea));
check("관리 문서 목록/헤더/고정카드/상세 제목 제거 및 순번 옆 고정 버튼",
  !notesJs.includes("note-title-readonly")
  && notesJs.includes('kind === "admindoc" ? "" : `<span>${sortHeadHtml(st, NOTE_COLUMNS[0])}</span>`')
  && notesJs.includes('? `<span class="note-check note-check--readonly"><span class="note-seq">${seq}</span>${notePinButtonHtml(n, kind)}</span>`')
  && notesJs.includes('const label = kind === "admindoc" ? (p.date || "—") : p.title;')
  && notesJs.includes('document.title = (readOnly ? (n?.date || cfg.label) : (n?.title || defaultTitle || cfg.label)) + " · KDJ Lighthouse";')
  && notesJs.includes('placeholder="${kind === "admindoc" ? "본문 검색" : "제목·본문 검색"}"'));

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
r = await tokenCall("POST", "/api/admin/condition-reset", {});
check("기준 시각 초기화는 API 토큰 차단(403)", r.status === 403, String(r.status));
r = await tokenCall("GET", "/api/admin/stats");
check("다른 admin 엔드포인트는 토큰 차단 유지", r.status === 403, String(r.status));
r = await tokenCall("GET", "/api/registry");
check("md 스킬 레지스트리 등록 행 시드",
  r.data.registry?.some((x) => x.skill === "md" && x.cron_id === "skill-md" && x.status === "applied"),
  JSON.stringify(r.data.registry?.map((x) => x.skill)));
check("인프라 구성도 스킬 노드에 md 포함(cs 정기 제거)", adminJs.includes("gm·ts·dq·mo·wb·md"));

finish();
