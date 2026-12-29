// 노트 수동 고정: 전 종류 고정/해제, 목록 분리, 마이그레이션 승계
// 실행: node tests/notes_pin.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
function caller(env) {
  return async (method, path, body) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: { "content-type": "application/json", cookie: SESSION_COOKIE },
      body: body ? JSON.stringify(body) : undefined,
    }), env, {});
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
const sqlite = createTestDb();
const call = caller(createEnv(sqlite));
const add = (kind, title, date = "2026-12-01", meta = {}, body = "본문") =>
  call("POST", "/api/notes", { kind, title, meta: { ...meta, notion_created: date }, body });
const titles = (r) => r.data.notes.map((n) => n.title);
const pinnedTitles = (r) => (r.data.pinned_notes || []).map((n) => n.title);

// 새 스키마에서는 제목만으로 자동 고정되지 않는다 (수동이 정본)
const daily = await add("worklog", "일일 업무 일지", "2026-12-04",
  { "종류": JSON.stringify(["업무"]) });
await add("worklog", "일반 업무", "2026-12-03", { "종류": JSON.stringify(["회의"]) });
let r = await call("GET", "/api/notes?kind=worklog");
check("신규 스키마 자동 고정 없음", pinnedTitles(r).length === 0
  && titles(r).includes("일일 업무 일지"), JSON.stringify({ p: pinnedTitles(r), t: titles(r) }));

// 묵상 고정: 목록·건수·연월 facet에서 빠지고 pinned_notes로 분리
const qt1 = await add("qt", "묵상고정1", "2026-12-01", { passage: "욥 1장" });
const qt2 = await add("qt", "묵상고정2", "2026-12-02", { passage: "욥 2장" });
await add("qt", "묵상일반", "2026-11-01", { passage: "욥 3장" });
const before = await call("GET", `/api/notes/${qt1.data.id}`);
r = await call("PATCH", `/api/notes/${qt1.data.id}`, { pinned: true });
check("고정 PATCH", r.status === 200 && r.data.pinned === true && !!r.data.pinned_at,
  JSON.stringify(r.data));
const after = await call("GET", `/api/notes/${qt1.data.id}`);
check("고정 토글 version·수정일시 불변",
  after.data.version === before.data.version
  && after.data.updated_at === before.data.updated_at
  && after.data.pinned_at === r.data.pinned_at,
  JSON.stringify({ b: before.data.version, a: after.data.version }));
r = await call("GET", "/api/notes?kind=qt");
check("고정 문서 목록·건수·facet 제외",
  pinnedTitles(r).join() === "묵상고정1"
  && !titles(r).includes("묵상고정1")
  && r.data.total === 2 && r.data.total_all === 2
  && r.data.months.find((m) => m.month === "2026-12")?.c === 1
  && !("passages" in r.data), // 묵상 본문 필터 제거로 facet 자체가 없다
  JSON.stringify({ p: pinnedTitles(r), t: titles(r), total: r.data.total, months: r.data.months }));
r = await call("GET", "/api/notes?kind=qt&q=" + encodeURIComponent("묵상고정1"));
check("종류 내 검색에서도 고정 분리", titles(r).length === 0
  && pinnedTitles(r).join() === "묵상고정1", JSON.stringify(titles(r)));
r = await call("GET", "/api/search?q=" + encodeURIComponent("묵상고정1"));
check("전역 검색은 고정 문서도 찾음",
  r.data.results.some((x) => x.id === qt1.data.id), JSON.stringify(r.data.results?.map((x) => x.title)));

// 최근 고정한 문서가 먼저, PUT 수정은 고정 유지
await call("PATCH", `/api/notes/${qt2.data.id}`, { pinned: true });
r = await call("GET", "/api/notes?kind=qt");
check("고정 순서 최근순", pinnedTitles(r).join() === "묵상고정2,묵상고정1",
  JSON.stringify(pinnedTitles(r)));
await call("PUT", `/api/notes/${qt1.data.id}`,
  { title: "묵상고정1 수정", date: "2026-12-01", meta: { passage: "욥 1장" }, body: "새 본문" });
r = await call("GET", `/api/notes/${qt1.data.id}`);
check("PUT 수정 후 고정 유지", !!r.data.pinned_at && r.data.title === "묵상고정1 수정");

// 해제하면 목록으로 복귀
r = await call("PATCH", `/api/notes/${qt1.data.id}`, { pinned: false });
check("고정 해제 PATCH", r.status === 200 && r.data.pinned === false && r.data.pinned_at === null);
r = await call("GET", "/api/notes?kind=qt");
check("해제 후 목록 복귀", titles(r).includes("묵상고정1 수정")
  && pinnedTitles(r).join() === "묵상고정2" && r.data.total === 2,
  JSON.stringify({ p: pinnedTitles(r), t: titles(r) }));

// 검증: boolean 아님·다른 필드·없는 문서
r = await call("PATCH", `/api/notes/${qt2.data.id}`, { pinned: "yes" });
check("고정 값 검증", r.status === 400, String(r.status));
r = await call("PATCH", `/api/notes/${qt2.data.id}`, { pinned: false, title: "몰래수정" });
check("PATCH 다른 필드 거부", r.status === 400, String(r.status));
r = await call("PATCH", "/api/notes/999999", { pinned: true });
check("없는 문서 고정 404", r.status === 404, String(r.status));

// 전 종류 수동 고정 가능
for (const kind of ["sermon", "resume", "project", "briefing", "mail", "worklog"]) {
  const made = kind === "worklog"
    ? { data: { id: daily.data.id } }
    : await add(kind, `고정대상-${kind}`, "2026-12-05",
        kind === "project" ? { root: "NAELM" } : {});
  await call("PATCH", `/api/notes/${made.data.id}`, { pinned: true });
  const list = await call("GET", `/api/notes?kind=${kind}`);
  check(`${kind} 수동 고정 분리`,
    pinnedTitles(list).some((t) => t.includes(kind === "worklog" ? "일일 업무 일지" : kind))
    && !titles(list).some((t) => t.includes(kind === "worklog" ? "일일 업무 일지" : kind)),
    JSON.stringify({ p: pinnedTitles(list), t: titles(list) }));
  await call("PATCH", `/api/notes/${made.data.id}`, { pinned: false });
  const back = await call("GET", `/api/notes?kind=${kind}`);
  check(`${kind} 수동 해제 복귀`, pinnedTitles(back).length === 0
    && titles(back).some((t) => t.includes(kind === "worklog" ? "일일 업무 일지" : kind)),
    JSON.stringify({ p: pinnedTitles(back), t: titles(back) }));
}

// 마이그레이션: pinned_at 열이 없던 운영 DB는 일일 업무 일지를 승계하고,
// 수동 해제 뒤에는 다시 자동 고정하지 않는다
const sqlite2 = createTestDb();
sqlite2.exec(`
  DROP INDEX idx_notes_user_kind_pinned;
  DROP INDEX IF EXISTS idx_notes_user_kind_unpinned_date;
  ALTER TABLE notes DROP COLUMN pinned_at;
  INSERT INTO notes (user_id, kind, title, date, meta, body)
    VALUES (1, 'worklog', '일일 업무 일지', '2026-12-04', '{"종류":"[\\"업무\\"]"}', '일지');
  INSERT INTO notes (user_id, kind, title, date, meta, body)
    VALUES (1, 'worklog', '일반 업무', '2026-12-03', '{"종류":"[\\"회의\\"]"}', '업무');
`);
const call2 = caller(createEnv(sqlite2));
r = await call2("GET", "/api/notes?kind=worklog");
check("마이그레이션 일일 업무 일지 승계", pinnedTitles(r).join() === "일일 업무 일지"
  && titles(r).join() === "일반 업무" && r.data.total_all === 1,
  JSON.stringify({ p: pinnedTitles(r), t: titles(r) }));
const migratedId = r.data.pinned_notes[0].id;
await call2("PATCH", `/api/notes/${migratedId}`, { pinned: false });
r = await call2("GET", "/api/notes?kind=worklog");
check("승계분 수동 해제 유지", pinnedTitles(r).length === 0
  && titles(r).includes("일일 업무 일지"), JSON.stringify({ p: pinnedTitles(r), t: titles(r) }));
r = await call2("GET", "/api/notes?kind=worklog");
check("해제 후 재자동고정 없음", pinnedTitles(r).length === 0
  && titles(r).includes("일일 업무 일지"));

// 프론트 회귀: 행 고정 버튼·카드 해제·상세 토글·스켈레톤 개수 캐시
const notesJs = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
const uiJs = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
check("목록 행·카드·상세 고정 UI",
  notesJs.includes("data-pin-note") && notesJs.includes("data-unpin-note")
  && notesJs.includes('data-role="nt-pin"') && notesJs.includes("pinned_notes")
  && notesJs.includes("toggleNotePin") && css.includes(".note-pin-btn")
  && css.includes(".note-pinned-list"));
check("고정 카드 순서(고정 > 검색조건 > 목록)",
  notesJs.indexOf('data-role="note-pinned"') < notesJs.indexOf('data-role="note-q"')
  && notesJs.indexOf('data-role="note-q"')
    < notesJs.indexOf('data-role="note-list"', notesJs.indexOf('data-role="note-q"')));
check("스켈레톤 고정 개수 캐시",
  uiJs.includes("kdj-note-pinned-count:") && uiJs.includes("note-pinned-skel")
  && notesJs.includes("cachedPinnedCount"));


// 제목만 PATCH: version·updated_at을 올리지 않는다 (날짜 제목 정규화용)
r = await call("POST", "/api/notes", { kind: "briefing", title: "2026-12-29-DailyBriefing", body: "본문" });
const titleId = r.data.id;
const beforeTitle = (await call("GET", `/api/notes/${titleId}`)).data;
r = await call("PATCH", `/api/notes/${titleId}`, { title: "2026-12-29" });
check("제목 PATCH", r.status === 200 && r.data.title === "2026-12-29", JSON.stringify(r.data));
const afterTitle = (await call("GET", `/api/notes/${titleId}`)).data;
check("제목 PATCH는 version·수정날짜 유지",
  afterTitle.title === "2026-12-29" && afterTitle.version === beforeTitle.version
  && afterTitle.updated_at === beforeTitle.updated_at,
  JSON.stringify({ b: beforeTitle, a: afterTitle }));
r = await call("PATCH", `/api/notes/${titleId}`, { title: "x", body: "y" });
check("제목 PATCH 외 필드 거부", r.status === 400, JSON.stringify(r.data));

finish();
