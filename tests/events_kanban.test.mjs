// 일정 중요도/집중 + 부분 수정(PATCH) 로컬 검증
// 실행: node tests/events_kanban.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;

import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();
async function call(method, path, body) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", cookie: SESSION_COOKIE },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

let r = await call("POST", "/api/events", {
  title: "중요한 일정", date: "2026-12-20T10:00", end_date: "2026-12-22T10:00",
  category: "회사", priority: "중요도1", focus: "집중",
});
check("중요도/집중 포함 등록", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const id = r.data.id;

r = await call("POST", "/api/events", { title: "x", date: "2026-12-20", priority: "긴급" });
check("잘못된 priority 400", r.status === 400);
r = await call("POST", "/api/events", { title: "x", date: "2026-12-20", focus: "몰입" });
check("잘못된 focus 400", r.status === 400);

r = await call("GET", "/api/events");
const ev = r.data.events.find((e) => e.id === id);
check("목록에 priority/focus 포함", ev?.priority === "중요도1" && ev?.focus === "집중");

// 칸반 드래그: 중요도2/여유로
r = await call("PATCH", `/api/events/${id}`, { priority: "중요도2", focus: "여유" });
check("PATCH 중요도/집중", r.status === 200 && r.data.changes === 1);
// 없음 열로
r = await call("PATCH", `/api/events/${id}`, { priority: null });
check("PATCH priority null", r.status === 200);
// 달력 드래그: 날짜 이동 (기간 유지)
r = await call("PATCH", `/api/events/${id}`, { date: "2026-12-25T10:00", end_date: "2026-12-27T10:00" });
check("PATCH 날짜 이동", r.status === 200);
// 기간 조정: 종료만
r = await call("PATCH", `/api/events/${id}`, { end_date: "2026-12-26T10:00" });
check("PATCH 종료일 조정", r.status === 200);
// 완료 토글 기존 동작
r = await call("PATCH", `/api/events/${id}`, { done: true });
check("PATCH done 유지", r.status === 200);
r = await call("PATCH", `/api/events/${id}`, { done: "yes" });
check("PATCH done 타입 검사", r.status === 400);
r = await call("PATCH", `/api/events/${id}`, {});
check("PATCH 빈 수정 400", r.status === 400);
r = await call("PATCH", `/api/events/${id}`, { date: "25일" });
check("PATCH 날짜 형식 검사", r.status === 400);

// PUT 전체 수정에도 반영
r = await call("PUT", `/api/events/${id}`, {
  title: "중요한 일정", date: "2026-12-25T10:00", end_date: "2026-12-26T10:00",
  category: "회사", priority: "기록", focus: "집중", done: false,
});
check("PUT 중요도/집중", r.status === 200);
r = await call("GET", "/api/events");
const ev2 = r.data.events.find((e) => e.id === id);
check("최종 상태 확인", ev2?.priority === "기록" && ev2?.focus === "집중"
  && ev2?.date === "2026-12-25T10:00" && ev2?.done === 0, JSON.stringify(ev2));

// 캘린더 틀은 기존 디자인, 날짜 칸 안 일정 줄만 애플 캘린더 칩 (정적 검증)
{
  const { readFileSync } = await import("node:fs");
  const cal = readFileSync(new URL("../public/js/views/calendar.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  check("달력 틀 기존 디자인 (제목·오늘·그리드)",
    cal.includes('<div class="cal-title">${state.year}년 ${state.month + 1}월</div>') &&
    !cal.includes('class="cal-year"') && !css.includes("#ff3b30") &&
    css.includes(".cal-cell.today .cal-day { background: var(--primary);") &&
    css.includes(".cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 1px;"));
  check("칩 점 + 말줄임 제목",
    cal.includes('class="chip-dot"') && cal.includes('class="chip-title"') &&
    css.includes(".cal-chip .chip-title { overflow: hidden; text-overflow: ellipsis;"));
  check("애플 팔레트 파스텔 칩 (라이트/다크)",
    css.includes(".cal-chip.tag-blue   { background: #ddeeff; color: #003fa3; }") &&
    css.includes("html.dark .cal-chip.tag-blue   { background: #12294a; color: #409cff; }") &&
    css.includes(".cal-chip.tag-pink   { background: #ffe0e8; color: #a80a36; }"));
  check("칸당 3줄 + +N개 유지",
    cal.includes("shown < 3") && cal.includes("cal-more"));
  check("스팬 없는 칸은 칩 맨 위부터 (빈 레인 자리 없음)",
    cal.includes("lastSegLane") && cal.includes("li <= lastSegLane"));
  check("여러 날 일정 스팬 막대",
    cal.includes("weekLanes") && cal.includes("span-cont-l") && css.includes(".cal-chip.span-cont-r"));
  check("드래그·기간 조정·클릭 수정 유지",
    cal.includes("startPointerDrag") && cal.includes("chip-resize") &&
    cal.includes("openEventEditor(ev)"));
  // 다가오는+미완료 필터는 완료 건을 날짜와 무관하게 제외한다 (미래·오늘 완료 건이 새면 안 됨)
  check("칸반 다가오는+미완료는 완료 건 제외",
    cal.includes('kbRange === "all" || !e.done') &&
    !cal.includes("evEnd(e) >= today || !e.done"));
  // 달력↔칸반 전환 점프 방지: 칸반 필터 seg는 제목 줄이 아니라 높이 고정된 검색 행 안에
  check("칸반 필터 seg는 검색 행 안 (헤더 높이 불변)",
    cal.indexOf('id="kb-range-seg"') > cal.indexOf('class="filters cal-filters"') &&
    cal.indexOf('id="cal-view-seg"') < cal.indexOf('class="filters cal-filters"') &&
    css.includes(".cal-filters { flex-wrap: nowrap; min-height: 42px; }") &&
    css.includes(".cal-filters { min-height: 44px; }") &&
    css.includes(".cal-filters .search-input { min-width: 0; }"));
}

finish();
