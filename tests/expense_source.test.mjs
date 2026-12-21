// 지출 기록 출처: 경로별 부여·수정 불가·기존 행 백필
// 실행: node tests/expense_source.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;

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

// ---- 기존 행 백필 (출처 도입 전 행 시뮬레이션) ----
const insExp = sqlite.prepare(
  `INSERT INTO expenses (user_id, name, paid_at, amount, actual, notion_url, source, created_at)
   VALUES (1, ?, '2026-12-01T10:00', 1000, 1000, ?, NULL, ?)`);
const insHist = sqlite.prepare(
  `INSERT INTO history (user_id, created_at, actor, entity, entity_id, menu, title, action)
   VALUES (1, ?, ?, ?, ?, '지출', '테스트', '생성')`);

const legacy = {};
legacy.migrated = insExp.run("이관건", "https://example.invalid/x", "2026-12-18 00:00:00").lastInsertRowid;
legacy.sms = insExp.run("문자건", null, "2026-12-20 00:00:00").lastInsertRowid;
insHist.run("2026-12-20T01:00:00.000Z", "단축어", "expenses", String(legacy.sms));
legacy.photo = insExp.run("사진건", null, "2026-12-21 00:00:00").lastInsertRowid;
insHist.run("2026-12-21T01:00:00.000Z", "단축어", "expenses", String(legacy.photo));
insHist.run("2026-12-21T01:00:30.000Z", "단축어", "shortcut-expense", null);
legacy.manual = insExp.run("수동건", null, "2026-12-20 00:00:00").lastInsertRowid;
insHist.run("2026-12-20T02:00:00.000Z", "사용자", "expenses", String(legacy.manual));
legacy.skill = insExp.run("스킬건", null, "2026-12-20 00:00:00").lastInsertRowid;
insHist.run("2026-12-20T03:00:00.000Z", "스킬", "expenses", String(legacy.skill));
legacy.oldNoHist = insExp.run("옛적재건", null, "2026-12-18 00:00:00").lastInsertRowid;
legacy.newNoHist = insExp.run("새무기록건", null, "2026-12-21 00:00:00").lastInsertRowid;

let r = await call("GET", "/api/expenses");
check("목록 조회 200", r.status === 200);
const srcOf = (id) => sqlite.prepare("SELECT source FROM expenses WHERE id = ?").get(id)?.source;
check("백필 이관입력 (노션 링크)", srcOf(legacy.migrated) === "이관입력", srcOf(legacy.migrated));
check("백필 자동입력 (단축어 문자)", srcOf(legacy.sms) === "자동입력", srcOf(legacy.sms));
check("백필 사진입력 (사진 배치 근접)", srcOf(legacy.photo) === "사진입력", srcOf(legacy.photo));
check("백필 수동입력 (사용자)", srcOf(legacy.manual) === "수동입력", srcOf(legacy.manual));
check("백필 수동입력 (스킬)", srcOf(legacy.skill) === "수동입력", srcOf(legacy.skill));
check("백필 이관입력 (기록 없는 옛 행)", srcOf(legacy.oldNoHist) === "이관입력", srcOf(legacy.oldNoHist));
check("백필 수동입력 (기록 없는 새 행)", srcOf(legacy.newNoHist) === "수동입력", srcOf(legacy.newNoHist));
check("목록 응답에 출처 포함",
  r.data.expenses.every((e) => ["자동입력", "수동입력", "사진입력", "이관입력"].includes(e.source)));

// ---- 신규 수동 등록 + 출처 수정 불가 ----
r = await call("POST", "/api/expenses", {
  name: "신규수동", paid_at: "2026-12-21T09:00", amount: 3000, actual: 3000,
  category: "식비", method: "현금", io: "지출", source: "자동입력",
});
check("수동 등록", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const newId = r.data.id;
check("클라이언트 source 무시하고 수동입력", srcOf(newId) === "수동입력", srcOf(newId));

r = await call("PATCH", `/api/expenses/${newId}`, { source: "사진입력", amount: 3500 });
check("PATCH 금액 수정", r.status === 200);
check("PATCH로 출처 변경 불가", srcOf(newId) === "수동입력", srcOf(newId));

r = await call("PUT", `/api/expenses/${newId}`, {
  name: "신규수동2", paid_at: "2026-12-21T10:00", amount: 4000, actual: 4000,
  card_discount: 0, prime: 0, category: "식비", method: "현금", io: "지출",
  source: "이관입력",
});
check("PUT 수정", r.status === 200);
check("PUT으로 출처 변경 불가", srcOf(newId) === "수동입력", srcOf(newId));

finish();
