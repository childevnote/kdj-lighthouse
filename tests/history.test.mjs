// 변경 기록 + 시점 복원 로컬 검증 (node:sqlite로 D1 흉내)
// 실행: node tests/history.test.mjs
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();

const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;

async function call(method, path, body, { session = true, token = false } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(session ? { cookie } : {}),
      ...(token ? { authorization: "Bearer test-token" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const histRows = () =>
  sqlite.prepare("SELECT * FROM history ORDER BY id").all();

// 잠금: 비로그인 + API 토큰 단독 모두 차단
let r = await call("GET", "/api/admin/history", null, { session: false });
check("비로그인 기록 조회 401", r.status === 401);
r = await call("GET", "/api/admin/history", null, { session: false, token: true });
check("토큰 단독 기록 조회 403", r.status === 403);

// 노트 생성(사용자) → 수정 → 삭제 기록
r = await call("POST", "/api/notes", {
  kind: "worklog", title: "테스트 일지", date: "2026-12-18", body: "원본",
});
check("노트 생성", r.status === 200 && r.data.id > 0);
const noteId = r.data.id;
r = await call("PUT", `/api/notes/${noteId}`, {
  title: "테스트 일지", date: "2026-12-18", body: "수정본",
});
check("노트 수정", r.status === 200);
let rows = histRows();
check("생성+수정 기록 2건", rows.length === 2, `rows=${rows.length}`);
check("주체=사용자, 메뉴=업무",
  rows[0].actor === "사용자" && rows[0].menu === "업무" && rows[0].action === "생성");
check("수정 전/후 스냅샷",
  JSON.parse(rows[1].before_json).body === "원본" &&
  JSON.parse(rows[1].after_json).body === "수정본");

// 같은 내용 재저장은 기록하지 않음
await call("PUT", `/api/notes/${noteId}`, {
  title: "테스트 일지", date: "2026-12-18", body: "수정본",
});
check("무변경 저장은 미기록", histRows().length === 2);

// 단건 되돌리기 (수정 취소)
const editHistId = rows[1].id;
r = await call("GET", `/api/admin/history/${editHistId}/preview?mode=single`);
check("단건 미리보기", r.status === 200 && r.data.count === 1);
r = await call("POST", `/api/admin/history/${editHistId}/restore`, { mode: "single" });
check("단건 복원 실행", r.status === 200 && r.data.restored === 1, JSON.stringify(r.data));
r = await call("GET", `/api/notes/${noteId}`);
check("본문이 원본으로 복원", r.data.body === "원본");
rows = histRows();
check("복원 자체도 기록", rows.length === 3 && rows[2].actor === "복원" &&
  rows[2].restored_from === editHistId);

// 복원의 복원 (되돌린 것을 다시 되돌리기)
r = await call("POST", `/api/admin/history/${rows[2].id}/restore`, { mode: "single" });
check("복원의 복원 실행", r.status === 200);
r = await call("GET", `/api/notes/${noteId}`);
check("본문이 수정본으로 재복원", r.data.body === "수정본");

// 삭제 기록 + 삭제 복원
r = await call("DELETE", `/api/notes/${noteId}`);
check("노트 삭제", r.status === 200);
rows = histRows();
const delRow = rows[rows.length - 1];
check("삭제 기록에 전 상태 보관",
  delRow.action === "삭제" && JSON.parse(delRow.before_json).body === "수정본" &&
  delRow.after_json === null);
r = await call("POST", `/api/admin/history/${delRow.id}/restore`, { mode: "single" });
check("삭제 복원 실행", r.status === 200);
r = await call("GET", `/api/notes/${noteId}`);
check("삭제된 노트 부활 (같은 id)", r.status === 200 && r.data.body === "수정본");

// 스킬 주체: API 토큰으로 리포트/보유/거래내역 기록
r = await call("POST", "/api/reports", {
  date: "2026-12-18", kind: "총수익률", total_eval_krw: 100, body: "요약",
}, { session: false, token: true });
check("리포트 저장(스킬)", r.status === 200);
r = await call("POST", "/api/holdings", {
  name: "테스트종목", account: "계좌A", qty: 10, avg_price: 50, currency: "USD",
}, { session: false, token: true });
check("보유 등록(스킬)", r.status === 200 && r.data.id > 0);
r = await call("POST", "/api/transactions", {
  date: "2026-12-18", section: "달러", type: "구매", name: "테스트종목",
  qty: 1, amount_usd: 49.5, row_hash: "tx-test-1",
}, { session: false, token: true });
check("거래내역 등록(스킬)", r.status === 200 && r.data.id > 0);
rows = histRows();
const skillRows = rows.filter((h) => h.actor === "스킬");
check("스킬 주체 기록 3건 (리포트/주식/거래내역)",
  skillRows.length === 3 &&
  skillRows.map((h) => h.menu).join(",") === "리포트,주식,거래내역",
  skillRows.map((h) => h.menu).join(","));

// 지출/일정/배치 기록
r = await call("POST", "/api/expenses", {
  name: "커피", paid_at: "2026-12-18T09:00", amount: 5000, actual: 5000, io: "지출",
});
const expId = r.data.id;
r = await call("PATCH", `/api/expenses/${expId}`, { amount: 6000 });
check("지출 수정", r.status === 200);
r = await call("POST", "/api/events", { title: "회의", date: "2026-12-19" });
const evId = r.data.id;
r = await call("PATCH", `/api/events/${evId}`, { done: true, priority: "중요도1" });
check("일정 완료/칸반 변경", r.status === 200);
r = await call("PUT", "/api/settings/layout", { value: { "home:0": { order: ["a", "b"], spans: { a: 2 } } } });
check("배치 저장", r.status === 200);
rows = histRows();
check("지출/일정/배치 기록 존재",
  rows.some((h) => h.menu === "지출" && h.action === "수정") &&
  rows.some((h) => h.menu === "일정" && h.summary.includes("완료")) &&
  rows.some((h) => h.menu === "카드 배치" && h.action === "배치"));

// 목록 API 필터
r = await call("GET", "/api/admin/history?menu=" + encodeURIComponent("지출"));
check("메뉴 필터", r.status === 200 && r.data.history.every((h) => h.menu === "지출") &&
  r.data.total >= 2 && r.data.menus.includes("카드 배치"));
r = await call("GET", "/api/admin/history?actor=" + encodeURIComponent("스킬"));
check("주체 필터", r.data.history.every((h) => h.actor === "스킬") && r.data.total === 3);

// 시점 복원: 지출 생성 시점 전으로 → 이후 변경 전부 역적용
rows = histRows();
const expCreate = rows.find((h) => h.menu === "지출" && h.action === "생성");
r = await call("GET", `/api/admin/history/${expCreate.id}/preview?mode=point`);
check("시점 미리보기 건수", r.status === 200 && r.data.count >= 5, `count=${r.data.count}`);
r = await call("POST", `/api/admin/history/${expCreate.id}/restore`, { mode: "point" });
check("시점 복원 실행", r.status === 200 && r.data.restored >= 5, JSON.stringify(r.data));
r = await call("GET", "/api/expenses");
check("시점 복원 후 지출 없음", r.data.expenses.length === 0);
r = await call("GET", "/api/settings");
check("시점 복원 후 배치 설정 제거", !("layout" in (r.data.settings || {})));
r = await call("GET", "/api/events");
check("시점 복원 후 일정 없음", r.data.events.length === 0);
// 시점 이전 데이터(노트/리포트/보유/거래)는 유지
r = await call("GET", `/api/notes/${noteId}`);
check("시점 이전 노트 유지", r.status === 200 && r.data.body === "수정본");
rows = histRows();
check("시점 복원 기록 batch 묶음",
  rows.filter((h) => h.batch_id && h.actor === "복원").length >= 5);

finish();
