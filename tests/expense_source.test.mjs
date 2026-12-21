// 지출 기록 출처: 경로별 부여·수정 불가 (기존 행 백필은 2026-12-21 완료 후 제거)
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

// ---- 이름 잠금 소급: 과거 수동 수정 건 (현재 이름이 수정 결과와 같을 때만) ----
const insExp = sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, ?, '2026-12-20T12:00', 1000, 1000, '기타', '신용카드', '지출', '2026-12', '사진입력')`);
const retroId = Number(insExp.run("수동으로바꾼이름").lastInsertRowid);
const overwrittenId = Number(insExp.run("사진이름으로덮인행").lastInsertRowid);
const insHist = sqlite.prepare(`INSERT INTO history (user_id, created_at, actor, entity, entity_id, menu, action, before_json, after_json)
  VALUES (1, '2026-12-20T00:00:00Z', '사용자', 'expenses', ?, '지출', '수정', ?, ?)`);
insHist.run(String(retroId), JSON.stringify({ name: "옛이름" }), JSON.stringify({ name: "수동으로바꾼이름" }));
insHist.run(String(overwrittenId), JSON.stringify({ name: "옛이름" }), JSON.stringify({ name: "수동으로바꾼이름" }));

// 필드 잠금 소급: 금액·유형 수동 수정 유지 행만 잠금, 덮인 필드는 제외
const retroFieldId = Number(sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '필드소급행', '2026-12-20T12:00', 2000, 2000, '식비', '신용카드', '지출', '2026-12', '사진입력')`).run().lastInsertRowid);
insHist.run(String(retroFieldId),
  JSON.stringify({ amount: 1000, category: "기타", method: "현금" }),
  JSON.stringify({ amount: 2000, category: "식비", method: "신용카드" }));
const overwrittenFieldId = Number(sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '필드덮인행', '2026-12-20T12:00', 3000, 3000, '기타', '신용카드', '지출', '2026-12', '사진입력')`).run().lastInsertRowid);
insHist.run(String(overwrittenFieldId),
  JSON.stringify({ amount: 1000 }), JSON.stringify({ amount: 2000 }));

let r = await call("GET", "/api/expenses");
check("목록 조회 200", r.status === 200);
const srcOf = (id) => sqlite.prepare("SELECT source FROM expenses WHERE id = ?").get(id)?.source;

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
const lockOf = (id) => sqlite.prepare("SELECT name_locked FROM expenses WHERE id = ?").get(id)?.name_locked;
check("PUT 이름 수정 시 이름 잠금", lockOf(newId) === 1, String(lockOf(newId)));
check("소급 잠금: 수동 수정 이름 유지 행", lockOf(retroId) === 1, String(lockOf(retroId)));
check("소급 제외: 사진 이름으로 이미 덮인 행", lockOf(overwrittenId) === 0, String(lockOf(overwrittenId)));
const aliasOf = (id) => sqlite.prepare("SELECT name_aliases FROM expenses WHERE id = ?").get(id)?.name_aliases;
check("별칭 소급: 수정 전 이름 보관", JSON.parse(aliasOf(retroId) || "[]").includes("옛이름"), aliasOf(retroId));
check("PUT 수정 전 이름 별칭 보관", JSON.parse(aliasOf(newId) || "[]").includes("신규수동"), aliasOf(newId));

const lockedOf = (id) => JSON.parse(sqlite.prepare(
  "SELECT locked_fields FROM expenses WHERE id = ?").get(id)?.locked_fields || "[]");
check("필드 잠금 소급: 금액·유형·종류", ["amount", "category", "method"]
  .every((f) => lockedOf(retroFieldId).includes(f)), JSON.stringify(lockedOf(retroFieldId)));
check("필드 잠금 소급 제외: 덮인 금액", !lockedOf(overwrittenFieldId).includes("amount"),
  JSON.stringify(lockedOf(overwrittenFieldId)));
check("PATCH/PUT 바꾼 필드만 잠금", ["name", "paid_at", "amount", "actual"]
  .every((f) => lockedOf(newId).includes(f)) &&
  !["category", "method", "io", "card_discount", "prime"]
    .some((f) => lockedOf(newId).includes(f)), JSON.stringify(lockedOf(newId)));

finish();
