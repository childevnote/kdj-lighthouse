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

finish();
