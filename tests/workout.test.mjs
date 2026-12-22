// 운동 루틴 할당 · 세트 기록 API · 메뉴/스켈레톤 검증
// 실행: node tests/workout.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import { WORKOUT_ROUTINE } from "../public/js/views/workout.js";
import { skeletonHtml } from "../public/js/ui.js";

const { check, finish } = createChecker();

// 요일 할당: 월(1) 휴식, 화(2)=DAY1 … 일(0)=DAY6
check("월요일 휴식", WORKOUT_ROUTINE[1] === undefined);
check("화~일 DAY 1~6 할당",
  [2, 3, 4, 5, 6, 0].every((dow, i) => WORKOUT_ROUTINE[dow]?.day === i + 1));
check("루틴마다 운동 7종",
  Object.values(WORKOUT_ROUTINE).every((r) => r.exercises.length === 7));
check("DAY1 첫 운동 바벨 벤치프레스 4세트",
  WORKOUT_ROUTINE[2].exercises[0][0] === "바벨 벤치프레스" && WORKOUT_ROUTINE[2].exercises[0][1] === 4);
check("DAY6 마지막 케이블 크런치",
  WORKOUT_ROUTINE[0].exercises.at(-1)[0] === "케이블 크런치");

const index = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
check("사이드바 운동 메뉴+화면 섹션",
  index.includes('data-view="workout"') && index.includes('id="view-workout"'));
check("모바일 일정 그룹 하위 운동", app.includes('"calendar", "workout", "worklog"'));
check("운동 스켈레톤 배치", skeletonHtml("workout").includes("workout-week")
  && skeletonHtml("workout").includes("grid-3"));

const sqlite = createTestDb();
const env = createEnv(sqlite);
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;
async function call(method, path, body, { session = true } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", ...(session ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

let r = await call("GET", "/api/workouts?from=2026-12-21&to=2026-12-27", null, { session: false });
check("비로그인 운동 조회 차단", r.status === 401 || r.status === 403);

r = await call("PUT", "/api/workouts", {
  date: "2026-12-22", exercise: "바벨 벤치프레스", set_no: 1,
  weight: 60, reps: 8, to_failure: 0, done: 1,
});
check("세트 기록 생성", r.status === 200 && r.data.item?.weight === 60 && r.data.item?.done === 1);

r = await call("PUT", "/api/workouts", {
  date: "2026-12-22", exercise: "바벨 벤치프레스", set_no: 1,
  weight: 62.5, reps: 6, to_failure: 1, done: 1,
});
check("같은 세트 upsert(실패지점 포함)",
  r.status === 200 && r.data.item?.weight === 62.5 && r.data.item?.to_failure === 1);
const count = sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs").get().c;
check("upsert 후 행 1개", count === 1);

r = await call("GET", "/api/workouts?from=2026-12-21&to=2026-12-27");
check("기간 조회", r.status === 200 && r.data.workouts.length === 1
  && r.data.workouts[0].exercise === "바벨 벤치프레스");

r = await call("PUT", "/api/workouts", {
  date: "2026-12-22", exercise: "풀업", set_no: 1, weight: null, reps: 10, done: 1,
});
check("맨몸 운동 무게 비움 허용", r.status === 200 && r.data.item?.weight === null);

r = await call("PUT", "/api/workouts", {
  date: "22-12-2026", exercise: "풀업", set_no: 1, reps: 10,
});
check("잘못된 날짜 400", r.status === 400);
r = await call("PUT", "/api/workouts", {
  date: "2026-12-22", exercise: "풀업", set_no: 99, reps: 10,
});
check("잘못된 세트 번호 400", r.status === 400);

const hist = sqlite.prepare(
  "SELECT menu FROM history WHERE entity = 'workout_logs'").all();
check("운동 변경 기록 연동", hist.length >= 2 && hist.every((h) => h.menu === "운동"));

finish();
