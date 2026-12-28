// 지출/노트 API 로컬 검증 (node:sqlite로 D1 흉내)
// 실행: node tests/expenses_notes.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;

import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite, { API_TOKEN: "tok" });
const { check, finish } = createChecker();

async function call(method, path, body, auth = true) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(auth ? { cookie: SESSION_COOKIE } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// 게이트
let r = await call("GET", "/api/expenses", null, false);
check("비로그인 지출 401", r.status === 401);
r = await call("GET", "/api/notes?kind=qt", null, false);
check("비로그인 노트 401", r.status === 401);

// 지출 CRUD
r = await call("POST", "/api/expenses", {
  name: "테스트커피", paid_at: "2026-12-18T09:00", amount: 5000, actual: 5000,
  card_discount: 850, prime: 200, category: "커피전문점", method: "페이스페이", io: "지출",
});
check("지출 등록", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const expId = r.data.id;
r = await call("GET", "/api/expenses");
check("지출 목록", r.data.expenses.length === 1 && r.data.expenses[0].month === "2026-12");
r = await call("PUT", `/api/expenses/${expId}`, {
  name: "테스트커피2", paid_at: "2026-12-18T10:00", amount: 6000, actual: 6000,
  card_discount: 0, prime: 0, category: "식비", method: "신용카드", io: "지출",
});
check("지출 수정", r.status === 200 && r.data.changes === 1);
check("메모 없는 기존 행은 빈 값", r.data.item.memo === null, JSON.stringify(r.data.item));
r = await call("PATCH", `/api/expenses/${expId}`, { memo: "  점심 메모  " });
check("메모 PATCH 저장(공백 정리)", r.status === 200 && r.data.item.memo === "점심 메모",
  JSON.stringify(r.data));
r = await call("GET", "/api/expenses");
check("메모 목록 조회", r.data.expenses[0].memo === "점심 메모");
r = await call("PUT", `/api/expenses/${expId}`, {
  name: "테스트커피2", paid_at: "2026-12-18T10:00", amount: 6000, actual: 6000,
  card_discount: 0, prime: 0, category: "식비", method: "신용카드", io: "지출",
  memo: "가".repeat(100),
});
check("메모 100자 PUT 허용", r.status === 200 && [...r.data.item.memo].length === 100);
r = await call("PATCH", `/api/expenses/${expId}`, { memo: "가".repeat(101) });
check("메모 101자 거부", r.status === 400, JSON.stringify(r.data));
r = await call("POST", "/api/expenses", {
  name: "메모초과", paid_at: "2026-12-18T11:00", amount: 1000, memo: "나".repeat(101),
});
check("메모 101자 등록 거부", r.status === 400, JSON.stringify(r.data));
r = await call("POST", "/api/expenses", { name: "", amount: "abc" });
check("지출 검증 실패 400", r.status === 400);
r = await call("DELETE", `/api/expenses/${expId}`);
check("지출 삭제", r.status === 200 && r.data.changes === 1);

// 노트 CRUD
r = await call("POST", "/api/notes", {
  kind: "qt", title: "2026-12-18-DailyQT", date: "2026-12-18",
  meta: { passage: "살전 4–5장" }, body: "## 본문\n내용",
});
check("묵상 등록", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const noteId = r.data.id;
r = await call("GET", "/api/notes?kind=qt");
check("묵상 목록 (body 제외)", r.data.notes.length === 1 && r.data.notes[0].body === undefined
  && r.data.notes[0].body_len > 0);
r = await call("GET", `/api/notes/${noteId}`);
check("묵상 상세", r.data.body.includes("본문") && JSON.parse(r.data.meta).passage === "살전 4–5장");
r = await call("PUT", `/api/notes/${noteId}`, {
  title: "2026-12-18-DailyQT", date: "2026-12-18",
  meta: { passage: "살전 4–5장" }, body: "수정된 본문",
});
check("묵상 수정", r.status === 200 && r.data.changes === 1);
r = await call("GET", "/api/notes?kind=bad");
check("잘못된 kind 400", r.status === 400);
r = await call("DELETE", `/api/notes/${noteId}`);
check("묵상 삭제", r.status === 200 && r.data.changes === 1);

// 브리핑/메일 정리 kind
r = await call("POST", "/api/notes", {
  kind: "briefing", title: "2026-12-18-DailyBriefing", date: "2026-12-18",
  meta: { source: "notion" }, body: "## Weather\n맑음 모닝코멘트",
});
check("브리핑 등록", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const briefingId = r.data.id;
r = await call("POST", "/api/notes", {
  kind: "mail", title: "2026-12-18-MailOptimizing", date: "2026-12-18",
  meta: { "신규": 3, "읽음 처리": 2, "검토 필요": 1, "삭제 처리": 1 },
  body: "메일 분류 결과 모닝코멘트 아님",
});
check("메일 정리 등록", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const mailId = r.data.id;
r = await call("GET", "/api/notes?kind=briefing");
check("브리핑 목록", r.data.notes.length === 1 && r.data.notes[0].kind === "briefing");
r = await call("GET", "/api/notes?kind=mail&q=" + encodeURIComponent("분류"));
check("메일 본문 검색", r.data.notes.length === 1
  && JSON.parse(r.data.notes[0].meta)["검토 필요"] === 1);
r = await call("GET", "/api/search?q=" + encodeURIComponent("모닝코멘트"));
check("전역 검색 브리핑+메일 횡단", r.data.results.length === 2
  && new Set(r.data.results.map((n) => n.kind)).size === 2,
  JSON.stringify(r.data.results?.map((n) => n.kind)));
r = await call("PUT", `/api/notes/${briefingId}`, {
  title: "2026-12-18-DailyBriefing", date: "2026-12-18",
  meta: { source: "notion" }, body: "수정된 브리핑",
});
check("브리핑 수정", r.status === 200 && r.data.changes === 1);
r = await call("DELETE", `/api/notes/${mailId}`);
check("메일 정리 삭제", r.status === 200 && r.data.changes === 1);
r = await call("DELETE", `/api/notes/${briefingId}`);
check("브리핑 삭제", r.status === 200 && r.data.changes === 1);

// 메모 kind (기타 메뉴 메모 탭)
r = await call("POST", "/api/notes", {
  kind: "memo", title: "Marvel 시청 순서", date: "2026-12-28",
  meta: {}, body: "- [x] 캡틴 마블 (1995)\n- [ ] 아이언맨 (2010)",
});
check("메모 등록", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const memoId = r.data.id;
r = await call("GET", "/api/notes?kind=memo");
check("메모 목록", r.data.notes.length === 1 && r.data.notes[0].kind === "memo"
  && r.data.notes[0].title === "Marvel 시청 순서");
r = await call("GET", `/api/notes/${memoId}`);
check("메모 상세 체크박스 본문 유지", r.data.body.includes("- [x] 캡틴 마블"));
r = await call("PUT", `/api/notes/${memoId}`, {
  title: "Marvel 시청 순서", date: "2026-12-28", meta: {},
  body: "- [x] 캡틴 마블 (1995)\n- [x] 아이언맨 (2010)",
});
check("메모 수정", r.status === 200 && r.data.changes === 1);
r = await call("DELETE", `/api/notes/${memoId}`);
check("메모 삭제", r.status === 200 && r.data.changes === 1);

// 파일 API (노션 이관 이미지/pdf)
sqlite.prepare("INSERT INTO files (user_id, name, mime, size, data, source_ref) VALUES (1, ?, ?, ?, ?, ?)")
  .run("테스트.png", "image/png", 4, Buffer.from([137, 80, 78, 71]).toString("base64"), "uuid-1");
const fileId = sqlite.prepare("SELECT id FROM files").get().id;
{
  const res = await worker.fetch(new Request(`${HOST}/api/files/${fileId}`, {
    headers: { cookie: SESSION_COOKIE },
  }), env, {});
  const buf = new Uint8Array(await res.arrayBuffer());
  check("파일 다운로드", res.status === 200 && buf.length === 4 && buf[0] === 137
    && res.headers.get("content-type") === "image/png");
  const anon = await worker.fetch(new Request(`${HOST}/api/files/${fileId}`), env, {});
  check("비로그인 파일 401", anon.status === 401);
  const missing = await call("GET", "/api/files/99999");
  check("없는 파일 404", missing.status === 404);
}

// 검색 API (제목/본문, 대소문자 무시, 와일드카드 이스케이프)
await call("POST", "/api/notes", {
  kind: "project", title: "mate", meta: { root: "mate" }, body: "메인 문서",
});
await call("POST", "/api/notes", {
  kind: "project", title: "개발일지 1", meta: { root: "mate", parent: "개발일지" },
  body: "오늘은 WebAuthn 패스키를 붙였다. 달성률 100%_완료",
});
await call("POST", "/api/notes", {
  kind: "worklog", title: "업무", body: "패스키 관련 회의",
});
r = await call("GET", "/api/notes?kind=project&q=" + encodeURIComponent("webauthn"));
check("노트 본문 검색 대소문자 무시", r.data.notes.length === 1
  && r.data.notes[0].title === "개발일지 1" && r.data.notes[0].snippet.includes("WebAuthn"),
  JSON.stringify(r.data.notes?.map((n) => n.title)));
r = await call("GET", "/api/search?q=" + encodeURIComponent("패스키"));
check("전역 검색 kind 횡단", r.data.results.length === 2
  && new Set(r.data.results.map((n) => n.kind)).size === 2);
r = await call("GET", "/api/search?q=" + encodeURIComponent("100%_"));
check("LIKE 와일드카드 이스케이프", r.data.results.length === 1);
// 전역 검색 지출 건 (이름 + 수정 전 별칭)
r = await call("POST", "/api/expenses", {
  name: "새이름상점", paid_at: "2026-12-20T12:30", amount: 12000, actual: 12000,
  category: "식비", method: "신용카드", io: "지출",
});
const searchExpId = r.data.id;
r = await call("GET", "/api/search?q=" + encodeURIComponent("새이름상점"));
check("전역 검색 지출 이름", r.data.results.length === 1
  && r.data.results[0].type === "expense" && r.data.results[0].id === searchExpId
  && r.data.results[0].date === "2026-12-20"
  && r.data.results[0].snippet.includes("12,000원"),
  JSON.stringify(r.data.results));
sqlite.prepare("UPDATE expenses SET name_aliases = ? WHERE id = ?")
  .run(JSON.stringify(["옛이름상점"]), searchExpId);
r = await call("GET", "/api/search?q=" + encodeURIComponent("옛이름상점"));
check("전역 검색 지출 별칭", r.data.results.length === 1
  && r.data.results[0].type === "expense" && r.data.results[0].title === "새이름상점"
  && r.data.results[0].snippet.includes("이전 이름: 옛이름상점"),
  JSON.stringify(r.data.results));
r = await call("DELETE", `/api/expenses/${searchExpId}`);
r = await call("GET", "/api/search?q=");
check("빈 검색어 빈 결과", r.data.results.length === 0);
r = await call("GET", "/api/search?q=x", null, false);
check("비로그인 전역 검색 401", r.status === 401);
sqlite.prepare("INSERT INTO events (user_id, title, date, category) VALUES (1, '친구 약속', '2026-12-20', '약속')").run();
r = await call("GET", "/api/events?q=" + encodeURIComponent("약속"));
check("일정 검색", r.data.events.length === 1);
sqlite.prepare(`INSERT INTO transactions (user_id, date, section, type, name, row_hash)
  VALUES (1, '2026-12-18', '달러', '구매', '테스트종목', 'h1')`).run();
r = await call("GET", "/api/transactions?q=테스트종목");
check("거래내역 검색 대소문자 무시", r.data.transactions.length === 1);
sqlite.prepare(`INSERT INTO reports (user_id, date, kind, body)
  VALUES (1, '2026-12-18', 'TradingSecretary', '채권ETF 비중 유지 권고')`).run();
r = await call("GET", "/api/reports?q=채권ETF");
check("리포트 본문 검색", r.data.reports.length === 1 && r.data.reports[0].snippet.includes("채권ETF"));

// worklog 110+ 태그·손상 meta 방어 + notes meta JSON 검증 + 월별 지출 조회/폴백/단건 (audit_fixes 병합)
{
  const aDb = createTestDb();
  const aEnv = createEnv(aDb);
  const aCall = async (method, path, body) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: { "content-type": "application/json", cookie: SESSION_COOKIE },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), aEnv, {});
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  aDb.prepare(
    `INSERT INTO notes (user_id, kind, title, date, body, meta, created_at, updated_at)
     VALUES (1, 'worklog', '손상메타', '2026-12-01', '본문', '{bad-json', '2026-12-01', '2026-12-01')`
  ).run();
  aDb.prepare(
    `INSERT INTO notes (user_id, kind, title, date, body, meta, created_at, updated_at)
     VALUES (1, 'worklog', '정상메타', '2026-12-02', '본문', '{"종류":"[\\"업무\\",\\"환경\\"]"}', '2026-12-02', '2026-12-02')`
  ).run();
  const manyTags = Array.from({ length: 110 }, (_, i) => `태그${i}`).concat("업무").join(",");
  const rTag = await aCall("GET", `/api/notes?kind=worklog&tags=${encodeURIComponent(manyTags)}`);
  check("worklog 110개 이상 태그 필터·손상 meta 방어",
    rTag.status === 200 && rTag.data?.notes?.some((n) => n.title === "정상메타"));
  check("worklog 손상 meta 정렬 200", (await aCall("GET", "/api/notes?kind=worklog&sort=tag&dir=asc")).status === 200);
  check("POST /api/notes 손상 meta 400", (await aCall("POST", "/api/notes", { kind: "qt", title: "잘못된메타", meta: "{broken" })).status === 400);
  const okNote = await aCall("POST", "/api/notes", { kind: "qt", title: "정상노트", meta: JSON.stringify({ passage: "창1:1" }) });
  check("POST /api/notes 정상 meta 200", okNote.status === 200 && okNote.data?.id > 0);
  check("PUT /api/notes 손상 meta 400", (await aCall("PUT", `/api/notes/${okNote.data.id}`, { title: "수정", meta: "{broken" })).status === 400);

  aDb.prepare(
    `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime, category, method, io, month)
     VALUES (1, '전월', '2026-11-10T10:00', 10000, 10000, 500, 200, '식비', '신용카드', '지출', '2026-11')`
  ).run();
  const idCur = Number(aDb.prepare(
    `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime, category, method, io, month)
     VALUES (1, '당월', '2026-12-15T12:00', 8000, 8000, 300, 100, '카페', '토스페이', '지출', '2026-12')`
  ).run().lastInsertRowid);
  const rMonth = await aCall("GET", "/api/expenses?month=2026-12&include_summary=1");
  check("expenses 월별 조회·요약 합계 일치",
    rMonth.status === 200 && rMonth.data?.expenses?.length === 1 && rMonth.data.expenses[0].name === "당월"
    && rMonth.data?.months?.find((x) => x.m === "2026-11")?.net === 9300
    && rMonth.data?.months?.find((x) => x.m === "2026-12")?.net === 7600,
    JSON.stringify(rMonth.data));
  const rFallback = await aCall("GET", "/api/expenses?month=2027-01&include_summary=1");
  check("expenses 빈 월 요청 시 최신 월 폴백",
    rFallback.status === 200 && rFallback.data?.month === "2026-12" && rFallback.data?.expenses?.length === 1);
  const rId = await aCall("GET", `/api/expenses?id=${idCur}`);
  check("expenses id 단건 조회", rId.status === 200 && rId.data?.expenses?.[0]?.id === idCur);
}

finish();
