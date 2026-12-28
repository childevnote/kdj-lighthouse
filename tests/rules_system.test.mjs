// 규칙 체계화 검증: settings 허용 목록·전용 키 차단, 동시 수정 잠금,
// 부분 수정 생략 필드 유지, 백업 범위, 관리 명칭, 탭·모드별 스켈레톤
import worker from "../public/_worker.js";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import { skeletonHtml } from "../public/js/ui.js";

const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const COOKIE = `kdj_session=${_payload}.${_sig}`;
const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

async function call(method, path, body) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", cookie: COOKIE, authorization: "Bearer test-token" },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// --- settings 허용 목록·전용 키 차단 ---
let r = await call("PUT", "/api/settings/workout_plan", { value: { rest: false } });
check("전용 키 workout_plan 범용 PUT 403", r.status === 403);
r = await call("PUT", "/api/settings", { weather_places: [] });
check("전용 키 weather_places 일괄 PUT 403", r.status === 403);
r = await call("PUT", "/api/settings/unknown_key", { value: 1 });
check("허용 목록 밖 키 400", r.status === 400);
r = await call("PUT", "/api/settings", { month_budget: 700000, unknown_key: 1 });
check("일괄 PUT 하나라도 틀리면 전체 거부", r.status === 400);
r = await call("GET", "/api/settings");
check("거부된 일괄 PUT 부분 반영 없음", r.data.settings.month_budget === undefined);
r = await call("PUT", "/api/settings", { month_budget: 700000, theme: "dark" });
check("허용 키 일괄 PUT 200", r.status === 200);
r = await call("PUT", "/api/settings/theme", { value: "blue" });
check("테마 열거형 검증 400", r.status === 400);
r = await call("PUT", "/api/settings/target_weights", { value: { SGOV: 40 } });
check("목표비중 범위 검증 400", r.status === 400);
r = await call("DELETE", "/api/settings/workout_plan");
check("전용 키 DELETE 403", r.status === 403);

// --- 동시 수정 잠금 + 부분 수정 유지 (노트) ---
r = await call("POST", "/api/notes", {
  kind: "qt", title: "제목", date: "2026-12-22", meta: { passage: "눅 1장" }, body: "본문",
});
const noteId = r.data.id;
check("노트 생성 version 1", r.data.version === 1);
r = await call("PUT", `/api/notes/${noteId}`, { title: "제목2", expected_version: 1 });
check("version 일치 수정 200·version 증가", r.status === 200 && r.data.version === 2);
r = await call("GET", `/api/notes/${noteId}`);
check("생략 필드 유지 (본문·메타, qt 날짜는 저장 안 함)",
  r.data.body === "본문" && r.data.date === null
  && JSON.parse(r.data.meta).passage === "눅 1장" && r.data.title === "제목2");
r = await call("PUT", `/api/notes/${noteId}`, { title: "덮어쓰기", expected_version: 1 });
check("낡은 version 409 충돌", r.status === 409 && r.data.code === "version_conflict");
r = await call("GET", `/api/notes/${noteId}`);
check("충돌 시 기존 값 유지", r.data.title === "제목2");
r = await call("PUT", `/api/notes/${noteId}`, { body: null, expected_version: 2 });
check("명시적 null은 비움", r.status === 200);
r = await call("GET", `/api/notes/${noteId}`);
check("명시적 null 반영·제목 유지", r.data.body === null && r.data.title === "제목2");

// --- 지출·일정·자산 부분 수정 유지 ---
r = await call("POST", "/api/expenses", {
  name: "커피", paid_at: "2026-12-22T09:00", amount: 5000, actual: 5000,
  card_discount: 850, prime: 200, category: "커피전문점", method: "페이스페이", io: "지출",
});
const expId = r.data.id;
r = await call("PUT", `/api/expenses/${expId}`, { amount: 6000 });
check("지출 부분 PUT 200", r.status === 200 && r.data.version === 2);
r = await call("GET", "/api/expenses");
const exp = r.data.expenses.find((x) => x.id === expId);
check("지출 생략 필드 유지", exp.name === "커피" && exp.card_discount === 850 && exp.amount === 6000);
r = await call("PATCH", `/api/expenses/${expId}`, { amount: 7000, expected_version: 1 });
check("지출 낡은 version PATCH 409", r.status === 409);

r = await call("POST", "/api/events", {
  title: "약속", date: "2026-12-25", category: "약속", priority: "중요도1", focus: "집중",
});
const evId = r.data.id;
r = await call("PUT", `/api/events/${evId}`, { title: "약속2" });
check("일정 부분 PUT 200", r.status === 200 && r.data.version === 2);
r = await call("GET", "/api/events");
const ev = r.data.events.find((x) => x.id === evId);
check("일정 생략 필드 유지", ev.date === "2026-12-25" && ev.priority === "중요도1" && ev.title === "약속2");
r = await call("PATCH", `/api/events/${evId}`, { done: true, expected_version: 1 });
check("일정 낡은 version PATCH 409", r.status === 409);

r = await call("POST", "/api/assets", {
  name: "적금", kind: "적금", balance: 1000000, monthly: 500000, memo: "메모",
});
const assetId = r.data.id;
r = await call("PUT", `/api/assets/${assetId}`, { balance: 1500000 });
check("자산 부분 PUT 200", r.status === 200 && r.data.version === 2);
check("자산 생략 필드 유지", r.data.item.monthly === 500000 && r.data.item.memo === "메모");

// --- upsert 생략 필드 유지 (리포트) ---
r = await call("POST", "/api/reports", {
  date: "2026-12-22", kind: "총수익률", total_eval_krw: 100, body: "요약",
});
const repId = r.data.id;
r = await call("POST", "/api/reports", { date: "2026-12-22", kind: "총수익률", fx_rate: 1400 });
check("리포트 upsert 200", r.status === 200);
r = await call("GET", `/api/reports/${repId}`);
check("리포트 생략 필드 유지", r.data.total_eval_krw === 100 && r.data.fx_rate === 1400
  && r.data.summary_body === "요약");

// --- 백업 범위 ---
sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (1, 'session_version', '3')").run();
const backupRes = await worker.fetch(new Request(HOST + "/api/admin/backup", {
  headers: { cookie: COOKIE },
}), env, {});
const backup = await backupRes.json();
check("백업 complete·schema_version", backup.complete === true && backup.schema_version === 2);
check("백업 혜택 원장 포함", backup.included_tables.includes("shortcut_benefit_lines")
  && Array.isArray(backup.tables.shortcut_benefit_lines));
check("백업 제외 테이블 사유 명시", !!backup.excluded_tables.passkeys
  && !!backup.excluded_tables.shortcut_tokens && !!backup.excluded_tables.news_items);
check("백업 session_version 제외",
  !backup.tables.settings.some((x) => x.key === "session_version"));
check("백업 counts 명시", backup.counts.notes >= 1);

// --- 명칭·스켈레톤 ---
check("관리 명칭 통일", read("public/app.js").includes('label: "관리"')
  && read("public/js/views/admin.js").includes('pageHead("관리"'));
check("관리 탭별 스켈레톤", skeletonHtml("admin", { adminTab: "data" }) !== skeletonHtml("admin")
  && skeletonHtml("admin", { adminTab: "security" }).includes("grid-2")
  && skeletonHtml("admin", { adminTab: "history" }).includes("skel-note-row")
  && skeletonHtml("admin", { adminTab: "skill" }) !== skeletonHtml("admin"));
check("칸반 스켈레톤", skeletonHtml("calendar", { calMode: "kanban" }).includes("kb-board")
  && !skeletonHtml("calendar").includes("kb-board"));
check("운동 피로도 스켈레톤", skeletonHtml("workout").includes("workout-body-grid"));
check("RULES.md 존재 및 WORKOUT_RULES.md 연결",
  read("RULES.md").includes("동시 수정 잠금") && read("RULES.md").includes("WORKOUT_RULES.md"));

// --- 운동 공식·규칙 정본 체계 (WORKOUT_RULES.md + public/js/workout-rules.js) ---
const { WORKOUT_RULES, BODY_SHAPE_GROUPS } = await import("../public/js/workout-rules.js");
const workoutRulesDoc = read("WORKOUT_RULES.md");
const workoutViewSrc = read("public/js/views/workout.js");
const workoutShareModSrc = read("public/js/workout-share.js");
check("WORKOUT_RULES.md 정본 문서 및 핵심 공식 기재",
  workoutRulesDoc.includes("public/js/workout-rules.js")
  && workoutRulesDoc.includes("Brzycki")
  && workoutRulesDoc.includes("Epley")
  && workoutRulesDoc.includes("O'Conner")
  && workoutRulesDoc.includes("workoutSetStimulus"));
check("WORKOUT_RULES 정본 객체 동결·구간별 1RM·자극 총량·피로도 구성",
  Object.isFrozen(WORKOUT_RULES)
  && Object.isFrozen(WORKOUT_RULES.oneRm.tiers)
  && Object.isFrozen(BODY_SHAPE_GROUPS)
  && WORKOUT_RULES.oneRm.tiers.map((t) => t.id).join("/") === "brzycki/epley/oconner"
  && WORKOUT_RULES.stimulus.loadRefKg > 0
  && WORKOUT_RULES.routine.minCycleDays === 2
  && WORKOUT_RULES.routine.maxCycleDays === 7);
check("workout.js는 workout-rules.js·workout-share.js 정본을 참조하고 공식을 중복 하드코딩하지 않음",
  workoutViewSrc.includes('from "../workout-rules.js"')
  && workoutViewSrc.includes('from "../workout-share.js"')
  && workoutShareModSrc.includes("BODY_SHAPE_GROUPS")
  && !workoutViewSrc.includes("const SHAPE_GROUPS =")
  && workoutViewSrc.includes("workoutCalcSummaryRows()")
  && !workoutViewSrc.includes("export function estimateSet1RM(")
  && !workoutViewSrc.includes("export function workoutSetStimulus(")
  && !workoutViewSrc.includes("export const FATIGUE_TYPE_I ="));

finish();
