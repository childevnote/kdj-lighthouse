// 메뉴·스킬 레지스트리 CRUD · 상태 전이 · 권한 검증
// 실행: node tests/registry.test.mjs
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

// 잠금: 비로그인 조회 차단, 토큰 단독 쓰기 차단 (읽기·적용 완료는 허용)
let r = await call("GET", "/api/registry", null, { session: false });
check("비로그인 레지스트리 조회 401", r.status === 401);
r = await call("POST", "/api/registry", { menu: "주식", name: "x" }, { session: false, token: true });
check("토큰 단독 생성 403", r.status === 403);

// 생성 → 반영 대기
r = await call("POST", "/api/registry", {
  menu: "주식", name: "ts (테스트)", data_desc: "holdings",
  add_method: "스킬 자동", skill: "ts", schedule: "평일 16:00",
  cron_id: "skill-ts", content: "# 스킬 본문",
});
check("레지스트리 생성", r.status === 200 && r.data.item?.id > 0);
check("생성 상태=반영 대기", r.data.item.status === "pending");
const id = r.data.item.id;

// 필수값 검증
r = await call("POST", "/api/registry", { menu: "주식" });
check("이름 누락 400", r.status === 400);

// 토큰 읽기 허용 (동기화 에이전트)
r = await call("GET", "/api/registry", null, { session: false, token: true });
check("토큰 읽기 허용", r.status === 200 && r.data.registry.length === 1);

// 적용 완료 (토큰) → applied
r = await call("POST", `/api/registry/${id}/applied`, {}, { session: false, token: true });
check("토큰 적용 완료 표시", r.status === 200 && r.data.item.status === "applied" && !!r.data.item.applied_at);

// 수정 → 다시 반영 대기
r = await call("PUT", `/api/registry/${id}`, { schedule: "평일 15:30", content: "# 수정 본문" });
check("수정 후 반영 대기 전환",
  r.status === 200 && r.data.item.status === "pending" && r.data.item.applied_at === null
  && r.data.item.schedule === "평일 15:30");

// 토큰 수정 허용 (주기 표기 현행화 등 스킬 레지스트리 정리, 2026-12-29)
r = await call("PUT", `/api/registry/${id}`, { schedule: "평일 11:00" }, { session: false, token: true });
check("토큰 수정 허용", r.status === 200 && r.data.item?.schedule === "평일 11:00", JSON.stringify(r));

// 변경 기록 연동 (생성/적용 완료/수정/토큰 수정)
const hist = sqlite.prepare(
  "SELECT action, actor, menu FROM history WHERE entity = 'registry' ORDER BY id").all();
check("레지스트리 변경 기록 4건",
  hist.length === 4 && hist[0].action === "생성" && hist[1].action === "적용 완료"
  && hist[1].actor === "스킬" && hist[2].action === "수정" && hist[3].actor === "스킬",
  JSON.stringify(hist));

// 삭제 + 기록
r = await call("DELETE", `/api/registry/${id}`);
check("레지스트리 삭제", r.status === 200);
r = await call("GET", "/api/registry");
check("삭제 후 빈 목록", r.data.registry.length === 0);
r = await call("POST", `/api/registry/${id}/applied`, {}, { session: false, token: true });
check("없는 항목 적용 완료 404", r.status === 404);

finish();
