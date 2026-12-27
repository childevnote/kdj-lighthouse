// 운동 루틴 할당 · 세트 기록 API · 메뉴/스켈레톤 검증
// 실행: node tests/workout.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import { WORKOUT_RULES, WORKOUT_DAYS, workoutRoutineForDate, workoutRestDow, workoutRestDows, workoutPlanWithRestDows, MAX_WORKOUT_REST_DAYS, MIN_WORKOUT_CYCLE_DAYS, MAX_WORKOUT_CYCLE_DAYS, normalizeShiftHistory, effectiveOffsetAt, workoutPlanWithShiftFrom, routineDraftWithAddedDay, routineDraftWithDeletedDay, muscleFatigue, muscleText, exercisesOfPlan, exercisesOfPlanForDate, withDailyExtra, removeDailyExtraItem, normalizeDailyExtra, FATIGUE_FRONT_GROUPS, FATIGUE_BACK_GROUPS, expandMuscleParts, MUSCLE_UNMAPPED, exerciseMuscles, routineTargetParts, normalizeWorkoutPlan, workoutPlanPayload, WORKOUT_TABS, workoutVolumeSeries, workoutStreakWeeks, WORKOUT_VOLUME_MODES, bodyweightLoadFactor, workoutSetLoad, workoutSetVolume, workoutSetStimulus, isAssistedExercise, isBodyweightExercise, isDumbbellExercise, isSingleDumbbellExercise, isDualDumbbellExercise, dumbbellMultiplier, estimateSet1RM, isMeaningful1RMExercise, estimateExerciseE1RM, estimateBig3, big3MuscleSimilarity, routineWeeklyStats, parseRoutineTargetReps, WORKOUT_ROUTINE_STAT_MODES, normalizeWeightsMap, workoutSetLoadLabel, isWorkoutSetRecorded, emptyWorkoutRoutineFields, workoutPlanWithRoutine, isRoutineDraftDirty, normalizeRoutineDraft, WORKOUT_MUSCLE_GROUPS, WORKOUT_GROUP_MIN_SHARE, exerciseGroupShare, muscleGroupOfPart, workoutHistoryTopParts, workoutHistoryPartSummary, workoutDayStimulatedParts, buildWorkoutShareExercises, buildWorkoutShareSvg, fatigueRecoveryOf, FATIGUE_TYPE_I, createLatestWinsQueue, workoutDaysOf, workoutCalcSummaryRows } from "../public/js/views/workout.js";
import { skeletonHtml, viewShellHtml } from "../public/js/ui.js";

const { check, finish } = createChecker();

// 기본 할당: 2026-12-21(월) 휴식, 화 DAY1 … 일 DAY6, 다음 월 휴식
check("월요일 휴식", workoutRoutineForDate("2026-12-21") === null);
check("화~일 DAY 1~6 할당",
  ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]
    .every((d, i) => workoutRoutineForDate(d)?.day === i + 1));
check("다음 월요일도 휴식", workoutRoutineForDate("2026-12-28") === null);
check("루틴마다 운동 7종", WORKOUT_DAYS.every((r) => r.exercises.length === 7));
check("요일 스트립 대분류 부위", WORKOUT_DAYS.map((r) => r.title).join("/") === "푸시/풀/하체/푸시/풀/하체·복근"
  && readFileSync(new URL("../public/js/views/workout.js", import.meta.url), "utf8").includes("workout-day-part"));
check("DAY1 첫 운동 바벨 벤치프레스 4세트",
  WORKOUT_DAYS[0].exercises[0].name === "바벨 벤치프레스" && WORKOUT_DAYS[0].exercises[0].sets === 4);
check("DAY6 마지막 케이블 크런치", WORKOUT_DAYS[5].exercises.at(-1).name === "케이블 크런치");
// 부위 자극 비율: 기존 종목 전부 합계 100%
check("기존 종목 부위 비율 합계 100%",
  WORKOUT_DAYS.every((r) => r.exercises.every((e) =>
    e.muscles?.length && e.muscles.reduce((sum, [, pct]) => sum + pct, 0) === 100)));
// 순서 밀기(+1): 휴식일(월)은 고정, 운동만 하루 뒤로 — 화 DAY6, 수 DAY1 … 일 DAY5
const pushed = { rest: true, restDow: 1, offset: 1, extra: {} };
check("하루 밀기(휴식 고정)", workoutRoutineForDate("2026-12-21", pushed) === null
  && workoutRoutineForDate("2026-12-22", pushed)?.day === 6
  && workoutRoutineForDate("2026-12-23", pushed)?.day === 1
  && workoutRoutineForDate("2026-12-27", pushed)?.day === 5
  && workoutRoutineForDate("2026-12-28", pushed) === null
  && workoutRestDow(pushed) === 1);
// 순서 당기기(-1): 월 휴식 고정, 화 DAY2(풀) … 일 DAY1, 다음 월 휴식·화 DAY2
const pulled = { rest: true, restDow: 1, offset: -1, extra: {} };
check("하루 당기기(월 휴식·화 풀)", workoutRoutineForDate("2026-12-21", pulled) === null
  && workoutRoutineForDate("2026-12-22", pulled)?.day === 2
  && workoutRoutineForDate("2026-12-26", pulled)?.day === 6
  && workoutRoutineForDate("2026-12-27", pulled)?.day === 1
  && workoutRoutineForDate("2026-12-28", pulled) === null
  && workoutRoutineForDate("2026-12-29", pulled)?.day === 2
  && workoutRestDow(pulled) === 1);
// 구버전 plan(restDow 없음): offset이 휴식일까지 밀던 표시 그대로 환산
check("구버전 offset 환산", workoutRoutineForDate("2026-12-21", { rest: true, offset: 1 })?.day === 6
  && workoutRoutineForDate("2026-12-22", { rest: true, offset: 1 }) === null
  && workoutRestDow({ rest: true, offset: -1 }) === 0);
// 휴식 삭제: 6일 주기, 순서 유지 (일 DAY6 → 월 DAY1)
const noRest = { rest: false, offset: 0, extra: {} };
check("휴식 삭제 시 6일 주기", workoutRoutineForDate("2026-12-22", noRest)?.day === 1
  && workoutRoutineForDate("2026-12-27", noRest)?.day === 6
  && workoutRoutineForDate("2026-12-28", noRest)?.day === 1
  && workoutRestDow(noRest) === null);

// 휴식일 최대 4일: 운동하는 날만 세어 DAY 순서가 주를 넘어 이어진다
const twoRest = { restDows: [1, 4], offset: 0, extra: {} };
check("휴식 2일 순서 유지·반복",
  ["2026-12-22", "2026-12-23", "2026-12-25", "2026-12-26", "2026-12-27",
   "2026-12-29", "2026-12-30", "2027-01-01"].every((d, i) =>
    workoutRoutineForDate(d, twoRest)?.day === [1, 2, 3, 4, 5, 6, 1, 2][i])
  && workoutRoutineForDate("2026-12-24", twoRest) === null
  && workoutRoutineForDate("2026-12-28", twoRest) === null
  && workoutRestDows(twoRest).join(",") === "1,4");
const fourRest = { restDows: [0, 1, 3, 5], offset: 0, extra: {} };
check("휴식 4일 순서 유지·반복",
  MAX_WORKOUT_REST_DAYS === 4
  && ["2026-12-22", "2026-12-24", "2026-12-26", "2026-12-29", "2026-12-31", "2027-01-02"]
    .every((d, i) => workoutRoutineForDate(d, fourRest)?.day === i + 1)
  && workoutRestDows(fourRest).join(",") === "1,3,5,0");
check("휴식 5일 입력은 4일로 제한",
  workoutRestDows({ restDows: [1, 2, 3, 4, 5] }).length === 4);
// 휴식 추가: 그날 DAY를 다음 운동일이 이어받아 건너뛰지 않는다
const addedRest = workoutPlanWithRestDows(pulled, [1, 2], "2026-12-22");
check("휴식 추가 시 순서 이어받기", addedRest.restDows.join(",") === "1,2"
  && workoutRoutineForDate("2026-12-22", addedRest) === null
  && workoutRoutineForDate("2026-12-23", addedRest)?.day === 2
  && workoutRoutineForDate("2026-12-24", addedRest)?.day === 3);
// 휴식 해제: 앞당겨진 운동일이 다음 DAY를 먼저 받는다
const removedRest = workoutPlanWithRestDows(twoRest, [1], "2026-12-24");
check("휴식 해제 시 순서 이어받기", removedRest.restDows.join(",") === "1"
  && workoutRoutineForDate("2026-12-24", removedRest)?.day === 3
  && workoutRoutineForDate("2026-12-25", removedRest)?.day === 4);

// 피로도: 오늘 벤치 4세트(실패 1) → 가슴 피로도 > 삼두, 3일 뒤 감소
const fatigueLogs = [1,2,3,4].map((set_no)=>({date:"2026-12-22",exercise:"바벨 벤치프레스",set_no,reps:8,done:1,to_failure:set_no===4?1:0}));
const f0 = muscleFatigue(fatigueLogs, {rest:true,offset:0,extra:{}}, "2026-12-22");
const f3 = muscleFatigue(fatigueLogs, {rest:true,offset:0,extra:{}}, "2026-12-25");
check("피로도 대흉근 중부>삼두근 장두·경과일",
  f0.find(r=>r.part==="대흉근 중부").fatigue > f0.find(r=>r.part==="삼두근 장두").fatigue
  && f0.find(r=>r.part==="대흉근 중부").daysAgo === 0);
// 부위별 회복 속도: 지근 비율·손상 민감도로 반감기가 부위마다 다르다
check("부위별 회복 반감기 차등", Object.keys(FATIGUE_TYPE_I).length === 44
  && fatigueRecoveryOf("가자미근").halfLifeDays < fatigueRecoveryOf("전경골근").halfLifeDays
  && fatigueRecoveryOf("전경골근").halfLifeDays < fatigueRecoveryOf("대흉근 중부").halfLifeDays
  && fatigueRecoveryOf("대흉근 중부").halfLifeDays < fatigueRecoveryOf("삼두근 외측두").halfLifeDays
  && f0.every((r) => r.typeI > 0 && r.halfLifeDays > 0.7 && r.halfLifeDays < 1.9)
  && new Set(f0.map((r) => r.halfLifeDays.toFixed(3))).size >= 20);
check("같은 자극이면 지근 많은 부위가 빨리 회복", (() => {
  const logs = [{ date: "2026-12-20", exercise: "테스트", set_no: 1, reps: 10, done: 1, exercise_id: "db:1" }];
  const tg = { "테스트": [["가자미근", 50], ["삼두근 외측두", 50]] };
  const rows = muscleFatigue(logs, { extra: {} }, "2026-12-22", tg);
  return rows.find((r) => r.part === "가자미근").residual
    < rows.find((r) => r.part === "삼두근 외측두").residual;
})());
check("피로도 회복 감소", f3.find(r=>r.part==="대흉근 중부").fatigue < f0.find(r=>r.part==="대흉근 중부").fatigue
  && f3.find(r=>r.part==="대흉근 중부").daysAgo === 3);
check("자극 비율 숫자 표기", muscleText([["대흉근 중부",45],["삼두근 장두",8]]) === "대흉근 중부 45% · 삼두근 장두 8%");
// 세부 부위: 앞면 23종·뒷면 22종(전완 신전근 중복 제외 총 44종)
check("세부 부위 목록", FATIGUE_FRONT_GROUPS.flatMap(([,x])=>x).length === 23
  && FATIGUE_BACK_GROUPS.flatMap(([,x])=>x).length === 22
  && f0.length === 44
  && ["전면 삼각근","대흉근 하부","내복사근","장내전근","장지신근","능형근","소원근",
      "삼두근 내측두","척추기립근","중둔근","반막양근","가자미근"].every((x)=>f0.some((r)=>r.part===x)));
check("기존 종목 자극이 전부 세부 부위", WORKOUT_DAYS.every((r)=>r.exercises.every((e)=>
  e.muscles.every(([part])=>f0.some((x)=>x.part===part)))));
check("구 대분류 자극 세부 매핑", (() => {
  const parts = expandMuscleParts([["가슴",100],["햄스트링",100]]);
  return parts.reduce((sum,[,pct])=>sum+pct,0) === 200
    && parts.some(([part,pct])=>part==="대흉근 중부" && pct===50)
    && parts.some(([part,pct])=>part==="반막양근" && pct===25);
})());
// 종목 타깃 비율 DB 표기 매핑: JSON 근육 표기 75종 전부 세부 부위 또는 매핑 불가 목록
check("DB 근육 표기 매핑·매핑 불가 목록", (() => {
  const parts = new Set(f0.map((r) => r.part));
  const sample = ["가슴 중부(대흉근)", "광배근", "대퇴사두근(대퇴직근·외측광근·내측광근)",
    "햄스트링(대퇴이두근·반건양근·반막양근)", "상부 승모근", "복직근 하부", "전완근(그립)"];
  return sample.every((m) => expandMuscleParts([[m, 100]])
      .every(([part]) => parts.has(part)))
    && expandMuscleParts([["광배근", 100]]).reduce((sum, [, pct]) => sum + pct, 0) === 100
    && expandMuscleParts([["극상근(회전근개)", 5]]).length === 0
    && MUSCLE_UNMAPPED.has("견갑거근") && MUSCLE_UNMAPPED.has("소둔근");
})());
check("자극 비율 DB 우선·폴백", (() => {
  const targets = { "바벨 벤치프레스": [["대흉근 중부", 55], ["삼두근", 25], ["전면 삼각근", 20]] };
  const fromDb = exerciseMuscles("바벨 벤치프레스", { extra: {} }, targets);
  const fallback = exerciseMuscles("풀업", { extra: {} }, targets);
  const logsDb = [1,2,3,4].map((set_no)=>({date:"2026-12-22",exercise:"바벨 벤치프레스",set_no,reps:8,done:1,to_failure:0}));
  const fDb = muscleFatigue(logsDb, { extra: {} }, "2026-12-22", targets);
  return fromDb[0][1] === 55 && fallback.length > 0
    && fDb.find((r) => r.part === "대흉근 중부").fatigue > 0
    && fDb.find((r) => r.part === "삼두근 장두").fatigue > 0;
})());
const rawCatalogText = readFileSync(new URL("../public/data/default_exercises.json", import.meta.url), "utf8");
const catalog = JSON.parse(rawCatalogText);
check("기본 운동 DB 파일 (통합·경량화)",
  !rawCatalogText.startsWith("\uFEFF") && catalog.length === 657 && catalog[0].names.ko
  && Buffer.byteLength(rawCatalogText) < 80 * 1024);
const workoutSrc = readFileSync(new URL("../public/js/views/workout.js", import.meta.url), "utf8");
check("자극 비율 막대·피로도 근거 명시", workoutSrc.includes("workout-muscle-bar")
  && workoutSrc.includes("IUSCA") && workoutSrc.includes("default_exercises.json"));
check("피로도 전신 앞면·뒷면 표시", workoutSrc.includes('panel("앞면"')
  && workoutSrc.includes('panel("뒷면"') && workoutSrc.includes("workout-body-svg"));
const bodyMap = await import("../public/js/body-map.js");
check("신체 구획 벡터(앞51·뒤33·세분화)", bodyMap.BODY_FRONT.length === 51
  && bodyMap.BODY_BACK.length === 33
  && bodyMap.BODY_FRONT.every((x) => x.d.startsWith("M") && x.d.endsWith("Z"))
  && ["대흉근 상부", "대흉근 중부", "대흉근 하부", "전면 삼각근", "측면 삼각근", "이두근", "상완근"]
    .every((part) => bodyMap.BODY_FRONT.some((x) => x.part === part))
  && ["후면 삼각근", "측면 삼각근", "비복근 내측두", "비복근 외측두", "가자미근"]
    .every((part) => bodyMap.BODY_BACK.some((x) => x.part === part))
  && ![...bodyMap.BODY_FRONT, ...bodyMap.BODY_BACK]
    .some((x) => ["어깨", "가슴", "이두", "종아리"].includes(x.part)));
check("부위 목록 접힘 기본·펼치기 토글", workoutSrc.includes("data-workout-fatigue-toggle")
  && workoutSrc.includes("부위 목록 펼치기") && workoutSrc.includes("let fatigueListOpen = false"));
check("신체도 호버 강조+마우스 옆 카드", workoutSrc.includes("data-body-part")
  && workoutSrc.includes("data-workout-body-tooltip") && workoutSrc.includes("pointermove")
  && workoutSrc.includes("is-hovered") && workoutSrc.includes("workout-body-tip-name")
  && !workoutSrc.includes("data-body-label"));
const styleCss = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
check("신체도 피로도 진홍 단일색·피로도 우선(회복 중 오늘 부위 연두 제거)·앞뒷면 글자 제거",
  routineTargetParts(WORKOUT_DAYS[0], null, null).has("대흉근 중부")
  && !routineTargetParts(WORKOUT_DAYS[0], null, null).has("광배근 상부")
  && routineTargetParts(null, null, null).size === 0
  && workoutSrc.includes('data-body-today="1"')
  && !workoutSrc.includes("workout-today-legend")
  && !workoutSrc.includes("완료한 세트의 세부 부위 자극 비율·실패지점 여부·횟수를 유효세트로 환산")
  && !styleCss.includes(".workout-today-swatch")
  && workoutSrc.includes('fill="#991b1b" fill-opacity="${opacityOf(row.fatigue)}"${done}')
  && workoutSrc.includes("row.daysAgo != null && row.fatigue > 0")
  && workoutSrc.indexOf("row.fatigue > 0") < workoutSrc.indexOf('fill="#a3e635"')
  && !workoutSrc.includes("#166534") && !workoutSrc.includes("#9a3412")
  && workoutSrc.includes("0.25 + 0.75 * Math.min(100, Math.max(0, fatigue || 0)) / 100")
  && !workoutSrc.includes('fill="#991b1b" fill-opacity="1"')
  && workoutSrc.includes('fill="#a3e635" fill-opacity=".9"')
  && styleCss.includes(".workout-body-dot.low, .workout-body-dot.mid, .workout-body-dot.high { background: var(--up); }")
  && styleCss.includes(".workout-fatigue-pct.low, .workout-fatigue-pct.mid, .workout-fatigue-pct.high { color: var(--up); }")
  && !workoutSrc.includes("workout-body-title")
  && !styleCss.includes('path[data-body-today="1"]'));
check("호버 근육 다른 색·카드 스타일", styleCss.includes("path[data-body-part].is-hovered")
  && styleCss.includes("fill: var(--down)")
  && styleCss.includes(".workout-body-tip-name"));
check("다크모드 신체도 피로도 불투명 혼합(고피로일수록 진하고 어둡게)",
  workoutSrc.includes('data-body-fatigued="1"')
  && workoutSrc.includes('--fatigue-mix:${mixPct}%')
  && styleCss.includes('html.dark .workout-body-svg path[data-body-part]:not([data-body-fatigued="1"]):not([data-body-today="1"]):not(.is-hovered)')
  && styleCss.includes('html.dark .workout-body-svg path[data-body-part][data-body-fatigued="1"]:not(.is-hovered)')
  && styleCss.includes('color-mix(in srgb, #991b1b var(--fatigue-mix, 50%), #c8c4c0)'));
check("종목 교체 순서·세트 유지",
  (() => { const list = exercisesOfPlan(WORKOUT_DAYS[0],
      { sets: { 1: { "바벨 벤치프레스": 5 } },
        replace: { 1: { "바벨 벤치프레스": { name: "덤벨 벤치프레스", target: "8~10" } } } });
    return list[0].name === "덤벨 벤치프레스" && list[0].sets === 5
      && list[0].replacedFrom === "바벨 벤치프레스" && list[1].name === "인클라인 덤벨 프레스"
      && workoutSrc.includes("data-workout-replace-exercise"); })());
check("DB 없는 종목 자극 비움·피로도 제외", (() => {
  const planArg = { replace: { "1": { "바벨 벤치프레스":
    { name: "없는종목", target: "10", id: "custom:abc-123", muscles: [] } } },
    extra: { "1": [{ name: "없는추가", sets: 3, target: "10", id: "custom:def-456", muscles: [] }] } };
  const list = exercisesOfPlan(WORKOUT_DAYS[0], planArg);
  const logsCustom = [1,2,3].map((set_no)=>({date:"2026-12-22",exercise:"없는종목",
    exercise_id:"custom:abc-123",set_no,reps:10,done:1,to_failure:1}));
  const f = muscleFatigue(logsCustom, planArg, "2026-12-22", {});
  return list[0].id === "custom:abc-123" && list[0].muscles.length === 0
    && exerciseMuscles("없는종목", planArg, {}, "custom:abc-123").length === 0
    && f.every((r) => r.fatigue === 0 && r.daysAgo === null);
})());
check("종목 카드 2열/4열 보기·자극 막대·아이콘 토글",
  workoutSrc.includes("오늘의 루틴") && workoutSrc.includes('label: "4열 보기"')
  && workoutSrc.includes('label: "2열 보기"') && workoutSrc.includes("workout-muscle-more")
  && !workoutSrc.includes("자극 상세 ${")
  && workoutSrc.includes("workout-muscle-bar") && workoutSrc.includes("workout-failure-check")
  && workoutSrc.includes("− 세트 삭제") && workoutSrc.includes("+ 세트 추가")
  && styleCss.includes(".workout-exercises.cols-4")
  && workoutSrc.includes("workout-cols-toggle")
  && /@media \(max-width: 768px\) \{[^}]*\.workout-cols-toggle \{ display: none; \}/.test(styleCss)
  && styleCss.includes("grid-template-columns: repeat(2, minmax(0, 1fr))"));
check("교체 원래 종목 배지 표시 없음", !workoutSrc.includes("교체 · 원래"));
check("순서 이동 라벨·상태 문구 제거", !workoutSrc.includes("순서 이동")
  && !workoutSrc.includes("기본 순서입니다"));
check("종목 세트 수 조정·0이면 삭제", (() => {
  const planArg = { rest: true, offset: 0, extra: {}, sets: { "1": { "바벨 벤치프레스": 2, "덤벨 레터럴 레이즈": 0 } } };
  const list = exercisesOfPlan(WORKOUT_DAYS[0], planArg);
  return list.find((e) => e.name === "바벨 벤치프레스").sets === 2
    && !list.some((e) => e.name === "덤벨 레터럴 레이즈") && list.length === 6;
})());

const index = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
check("사이드바 운동 메뉴+화면 섹션",
  index.includes('data-view="workout"') && index.includes('id="view-workout"'));
check("모바일 일정 그룹 하위 운동", app.includes('"calendar", "workout", "worklog"'));
check("운동 스켈레톤 배치", skeletonHtml("workout").includes("workout-week")
  && skeletonHtml("workout").includes("grid-4"));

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

const todayKst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const shiftDay = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let r = await call("GET", "/api/workouts?from=2000-01-01&to=2999-12-31", null, { session: false });
check("비로그인 운동 조회 차단", r.status === 401 || r.status === 403);

r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "바벨 벤치프레스", set_no: 1,
  weight: 60, reps: 8, to_failure: 0, done: 1,
});
check("세트 기록 생성", r.status === 200 && r.data.item?.weight === 60 && r.data.item?.done === 1);

r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "바벨 벤치프레스", set_no: 1,
  weight: 62.5, reps: 6, to_failure: 1, done: 1,
});
check("같은 세트 upsert(실패지점 포함)",
  r.status === 200 && r.data.item?.weight === 62.5 && r.data.item?.to_failure === 1);
const count = sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs").get().c;
check("upsert 후 행 1개", count === 1);

r = await call("GET", "/api/workouts?from=2000-01-01&to=2999-12-31");
check("기간 조회", r.status === 200 && r.data.workouts.length === 1
  && r.data.workouts[0].exercise === "바벨 벤치프레스");

r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "풀업", set_no: 1, weight: null, reps: 10, done: 1,
});
check("맨몸 운동 무게 비움 허용", r.status === 200 && r.data.item?.weight === null);

// 기록은 오늘만: 과거·미래 날짜 저장은 서버가 거부한다
r = await call("PUT", "/api/workouts", {
  date: shiftDay(todayKst, -1), exercise: "풀업", set_no: 2, reps: 10, done: 1,
});
check("과거 날짜 기록 거부", r.status === 400);
r = await call("PUT", "/api/workouts", {
  date: shiftDay(todayKst, 1), exercise: "풀업", set_no: 2, reps: 10, done: 1,
});
check("미래 날짜 기록 거부", r.status === 400);
// 횟수 0·빈 횟수는 기록하지 않고, 기존 기록은 지운다
r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "풀업", set_no: 2, weight: 5, reps: 0, done: 1,
});
check("0회 세트 미기록", r.status === 200 && r.data.deleted === false
  && sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs WHERE exercise = '풀업' AND set_no = 2").get().c === 0);
r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "풀업", set_no: 2, weight: 5, reps: null, done: 1,
});
check("빈 횟수 세트 미기록", r.status === 200
  && sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs WHERE exercise = '풀업' AND set_no = 2").get().c === 0);
r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "풀업", set_no: 2, weight: 5, reps: 7, done: 1,
});
check("횟수 있는 세트 기록", r.status === 200
  && sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs WHERE exercise = '풀업' AND set_no = 2").get().c === 1);
r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "풀업", set_no: 2, weight: 5, reps: null, done: 0,
});
check("횟수 비우면 기존 기록 삭제", r.status === 200 && r.data.deleted === true
  && sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs WHERE exercise = '풀업' AND set_no = 2").get().c === 0);
check("0회·빈 횟수 계산 제외", !isWorkoutSetRecorded({ reps: 0 })
  && !isWorkoutSetRecorded({ reps: null }) && isWorkoutSetRecorded({ reps: 1 })
  && muscleFatigue([{ date: "2026-12-22", exercise: "바벨 벤치프레스", set_no: 1, reps: 0, done: 1 }],
      { extra: {} }, "2026-12-22").every((row) => row.fatigue === 0)
  && workoutVolumeSeries([{ date: "2026-12-22", exercise: "x", set_no: 1, weight: 100, reps: null, done: 1 }],
      "day", "2026-12-22")[0].sets === 0);
check("날짜 변경 버튼 제거·다른 요일 보기만", !workoutSrc.includes("data-workout-week")
  && !workoutSrc.includes("data-workout-today")
  && workoutSrc.includes("다른 요일은 보기만 할 수 있습니다")
  && workoutSrc.includes('readOnly ? "disabled"')
  && workoutSrc.includes("횟수를 입력해야 기록됩니다"));

r = await call("PUT", "/api/workouts", {
  date: "22-12-2026", exercise: "풀업", set_no: 1, reps: 10,
});
check("잘못된 날짜 400", r.status === 400);
r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "풀업", set_no: 99, reps: 10,
});
check("잘못된 세트 번호 400", r.status === 400);

r = await call("GET", "/api/workouts/plan", null, { session: false });
check("비로그인 루틴 설정 차단", r.status === 401 || r.status === 403);
r = await call("GET", "/api/workouts/plan");
check("루틴 설정 기본값", r.status === 200 && r.data.plan.rest === true && r.data.plan.restDow === 1 && r.data.plan.offset === 0);
r = await call("PUT", "/api/workouts/plan", { rest: true, restDow: 1, offset: -1, extra: {}, sets: {} });
check("월 휴식 고정·당기기 저장", r.status === 200 && r.data.plan.restDow === 1 && r.data.plan.offset === -1);
r = await call("PUT", "/api/workouts/plan", { rest: true, restDow: 7, offset: 0, extra: {}, sets: {} });
check("잘못된 휴식 요일 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", { rest: true, restDows: [4, 1, 0, 3], offset: 0, extra: {}, sets: {} });
check("휴식 4일 저장·월~일 정렬", r.status === 200
  && r.data.plan.restDows.join(",") === "1,3,4,0" && r.data.plan.restDow === 1);
r = await call("PUT", "/api/workouts/plan", { rest: true, restDows: [1, 2, 3, 4, 5], offset: 0, extra: {}, sets: {} });
check("휴식 5일이면 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", { rest: true, restDows: [1, 1], offset: 0, extra: {}, sets: {} });
check("휴식 요일 중복이면 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", {
  rest: false, offset: 2,
  extra: { "1": [{ name: "인클라인 덤벨 플라이", sets: 3, target: "10~12", muscles: [["대흉근 중부", 100]] }] },
});
check("휴식 삭제·순서 이동·종목 추가 저장", r.status === 200
  && r.data.plan.rest === false && r.data.plan.offset === 2
  && r.data.plan.extra["1"][0].name === "인클라인 덤벨 플라이");
r = await call("GET", "/api/workouts/plan");
check("루틴 설정 조회 반영", r.data.plan.rest === false && r.data.plan.extra["1"].length === 1);
r = await call("PUT", "/api/workouts/plan", {
  rest: true, offset: 0, extra: {}, sets: { "1": { "바벨 벤치프레스": 2, "덤벨 레터럴 레이즈": 0 } },
});
check("세트 수 조정 저장", r.status === 200 && r.data.plan.sets["1"]["바벨 벤치프레스"] === 2
  && r.data.plan.sets["1"]["덤벨 레터럴 레이즈"] === 0);
r = await call("PUT", "/api/workouts/plan", { rest: true, offset: 0, extra: {}, sets: { "1": { "x": 11 } } });
check("세트 수 11이면 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", { rest: true, offset: 0, extra: { "9": [] } });
check("잘못된 DAY 추가 종목 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", {
  rest: true, offset: 0, extra: { "1": [{ name: "", sets: 3, target: "10" }] },
});
check("빈 종목 이름 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", {
  rest: true, offset: 0, extra: { "1": [{ name: "x", sets: 3, target: "10", muscles: [["대흉근 중부", 50]] }] },
});
check("자극 비율 합계 100 아니면 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", {
  rest: true, restDow: 1, offset: 0, extra: {}, sets: {},
  replace: { "1": { "바벨 벤치프레스": { name: "덤벨 벤치프레스", target: "8~10" } } },
});
check("종목 교체 저장", r.status === 200
  && r.data.plan.replace["1"]["바벨 벤치프레스"].name === "덤벨 벤치프레스");
r = await call("PUT", "/api/workouts/plan", {
  rest: true, offset: 0, extra: {}, replace: { "9": { "x": { name: "y" } } },
});
check("잘못된 DAY 교체 400", r.status === 400);

// 종목 타깃 비율 DB 조회 (별칭 포함)
sqlite.exec(`CREATE TABLE IF NOT EXISTS exercise_muscle_targets (
  id INTEGER PRIMARY KEY, exercise TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
  targets TEXT NOT NULL, source_version TEXT, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS exercise_target_aliases (
  alias TEXT PRIMARY KEY, exercise TEXT NOT NULL);
INSERT INTO exercise_muscle_targets VALUES
  (4, '벤치 프레스', 'mapped', '[{"muscle":"가슴 중부(대흉근)","percentage":55},{"muscle":"삼두근","percentage":25},{"muscle":"전면 삼각근","percentage":20}]', '1.0', '2026-12-22'),
  (99, '스트레칭', 'excluded', '[]', '1.0', '2026-12-22');
INSERT INTO exercise_target_aliases VALUES ('바벨 벤치프레스', '벤치 프레스');`);
r = await call("GET", "/api/workouts/targets", null, { session: false });
check("비로그인 타깃 비율 차단", r.status === 401 || r.status === 403);
r = await call("GET", "/api/workouts/targets");
check("타깃 비율 고정 ID·별칭 연결", r.data.ids?.["벤치 프레스"] === 4
  && r.data.ids?.["바벨 벤치프레스"] === 4);
check("타깃 비율 DB 조회·별칭 연결", r.status === 200 && r.data.count === 2
  && r.data.mapped === 1 && r.data.excluded === 1
  && r.data.targets["벤치 프레스"][0][0] === "가슴 중부(대흉근)"
  && r.data.targets["바벨 벤치프레스"][0][1] === 55
  && r.data.aliases["바벨 벤치프레스"] === "벤치 프레스");

r = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "벤치 프레스", exercise_id: "db:4", set_no: 3,
  weight: 70, reps: 5, done: 1,
});
const r2 = await call("PUT", "/api/workouts", {
  date: todayKst, exercise: "바벨 벤치프레스", exercise_id: "db:4", set_no: 3,
  weight: 72.5, reps: 5, done: 1,
});
check("고정 ID 기록 연결(이름 달라도 같은 행)", r.status === 200 && r2.status === 200
  && sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs WHERE exercise_id = 'db:4'").get().c === 1
  && sqlite.prepare("SELECT weight FROM workout_logs WHERE exercise_id = 'db:4'").get().weight === 72.5);
r = await call("PUT", "/api/workouts/plan", {
  rest: true, restDow: 1, offset: 0, sets: {},
  extra: { "1": [{ name: "없는추가", sets: 3, target: "10", id: "custom:def-456", muscles: [] }] },
  replace: { "1": { "바벨 벤치프레스": { name: "없는종목", target: "10", id: "custom:abc-123", muscles: [] } } },
});
check("DB 없는 종목 ID·빈 자극 비율 저장", r.status === 200
  && r.data.plan.extra["1"][0].id === "custom:def-456"
  && r.data.plan.extra["1"][0].muscles.length === 0
  && r.data.plan.replace["1"]["바벨 벤치프레스"].id === "custom:abc-123"
  && r.data.plan.replace["1"]["바벨 벤치프레스"].muscles.length === 0);

const hist = sqlite.prepare(
  "SELECT menu FROM history WHERE entity = 'workout_logs'").all();
check("운동 변경 기록 연동", hist.length >= 2 && hist.every((h) => h.menu === "운동"));

// 탭 개편·루틴 목록: 레거시 plan은 푸시풀하체 루틴 하나로 정규화
const legacy = normalizeWorkoutPlan({ rest: true, restDow: 1, offset: -1, extra: {} });
check("레거시 루틴 정규화", legacy.name === "푸시풀하체" && legacy.routines.length === 1
  && legacy.activeRoutineId === "routine-1" && legacy.offset === -1);
check("운동 탭 구성", WORKOUT_TABS.map((t) => t.label).join("/") === "홈/운동/종목/기록/설정"
  && viewShellHtml("workout").includes(">설정</button>"));
check("카드 사이 종목 추가 순서(order)", (() => {
  const planArg = { extra: { "2": [{ name: "인서트종목", sets: 3, target: "10", id: "custom:x-1", muscles: [] }] },
    order: { "2": ["풀업", "인서트종목", "바벨 로우"] } };
  const names = exercisesOfPlan(WORKOUT_DAYS[1], planArg).map((e) => e.name);
  return names[0] === "풀업" && names[1] === "인서트종목" && names[2] === "바벨 로우"
    && workoutSrc.includes("data-insert-index") && workoutSrc.includes("workout-insert-exercise");
})());
check("홈 루틴 설정 제거·오늘 루틴 운동 탭 분리",
  !workoutSrc.includes("${settingsHtml()}${weekStrip}")
  && workoutSrc.includes('tab === "today"')
  && workoutSrc.includes("오늘 운동만 기록합니다."));
const routinePayload = workoutPlanPayload({ ...legacy, offset: 0 });
check("루틴 자동 저장 페이로드 동기화", routinePayload.routines[0].offset === 0
  && routinePayload.name === "푸시풀하체");
r = await call("PUT", "/api/workouts/plan", {
  activeRoutineId: "routine-2",
  routines: [
    { id: "routine-1", name: "푸시풀하체", rest: true, restDow: 1, offset: -1, extra: {}, sets: {}, replace: {} },
    { id: "routine-2", name: "상하체", rest: true, restDow: 0, offset: 0, extra: {}, sets: {}, replace: {} },
  ],
});
check("루틴 추가·전환 저장", r.status === 200 && r.data.plan.name === "상하체"
  && r.data.plan.restDow === 0 && r.data.plan.routines.length === 2);
r = await call("PUT", "/api/workouts/plan", {
  activeRoutineId: "없는루틴",
  routines: [{ id: "routine-1", name: "푸시풀하체", rest: true, restDow: 1, offset: 0 }],
});
check("없는 현재 루틴 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", {
  activeRoutineId: "routine-1",
  routines: [{ id: "routine-1", name: "", rest: true, restDow: 1, offset: 0 }],
});
check("빈 루틴 이름 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", {
  activeRoutineId: "routine-9",
  routines: [{ id: "routine-9", name: "빈루틴", rest: true, restDows: [1], offset: 0,
    blank: true, extra: { "1": [{ name: "새종목", sets: 0, target: "", id: "custom:x", muscles: [] }] },
    sets: {}, replace: {}, targets: { "1": { "새종목": "" } } }],
});
check("서버 빈 루틴·세트0·목표 비우기 저장", r.status === 200
  && r.data.plan.routines[0].blank === true
  && r.data.plan.routines[0].extra["1"][0].sets === 0
  && r.data.plan.routines[0].extra["1"][0].target === ""
  && r.data.plan.routines[0].targets["1"]["새종목"] === "");
r = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "" });
check("서버 마지막 루틴 삭제 저장", r.status === 200 && r.data.plan.routines.length === 0
  && r.data.plan.activeRoutineId === null);
r = await call("GET", "/api/workouts/plan");
check("서버 루틴 없음 조회 유지", r.status === 200 && r.data.plan.routines.length === 0);
r = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", bodyWeightKg: 72.5 });
check("서버 체중 저장", r.status === 200 && r.data.plan.bodyWeightKg === 72.5);
r = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", bodyWeightKg: 74.2 });
check("서버 체중 수정", r.status === 200 && r.data.plan.bodyWeightKg === 74.2);
r = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "" });
check("서버 체중 생략 시 기존 값 유지", r.status === 200 && r.data.plan.bodyWeightKg === 74.2);
r = await call("GET", "/api/workouts/plan");
check("서버 체중 조회 유지", r.status === 200 && r.data.plan.bodyWeightKg === 74.2);
r = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", bodyWeightKg: 10 });
check("서버 체중 범위 검증 400", r.status === 400);
r = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", bodyWeightKg: null });
check("서버 체중 명시적 null 삭제", r.status === 200 && r.data.plan.bodyWeightKg === null);
{
  const histCount = () => sqlite.prepare(
    "SELECT COUNT(*) AS c FROM history WHERE entity = 'settings'").get().c;
  const beforeHist = histCount();
  r = await call("PUT", "/api/workouts/plan",
    { routines: [], activeRoutineId: null, name: "", bodyWeightKg: 71, skip_history: true });
  check("종목 교체 저장(skip_history)은 변경 기록 없음",
    r.status === 200 && histCount() === beforeHist);
  r = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", bodyWeightKg: 70 });
  check("일반 루틴 저장은 변경 기록 남김", r.status === 200 && histCount() === beforeHist + 1);
}
const workoutTabSrc = readFileSync(new URL("../public/js/views/workout.js", import.meta.url), "utf8");
const workoutShareSrc = readFileSync(new URL("../public/js/workout-share.js", import.meta.url), "utf8");
check("기록 탭 읽기 전용", workoutTabSrc.includes("이전 기록은 읽기 전용입니다")
  && !workoutTabSrc.includes("data-workout-history-delete"));
check("기록 탭 날짜별 부위 설명(자극 총량 기준)·기본 접힘·전체 펼치기/접기", (() => {
  // 무게 반영: 벤치 80kg×8(×1.414) + 80kg×7(×1.414) vs 사레레 한쪽 10kg(양손 20kg, ×0.707)×12
  const weightedPush = [
    { exercise: "바벨 벤치프레스", exercise_id: "routine:바벨 벤치프레스", weight: 80, reps: 8, done: 1 },
    { exercise: "바벨 벤치프레스", exercise_id: "routine:바벨 벤치프레스", weight: 80, reps: 7, done: 1 },
    { exercise: "덤벨 레터럴 레이즈", exercise_id: "routine:덤벨 레터럴 레이즈", weight: 10, reps: 12, done: 1 },
    { exercise: "바벨 스쿼트", exercise_id: "routine:바벨 스쿼트", weight: 120, reps: 10, done: 0 }, // 미완료 제외
    { exercise: "횟수 없는 세트", exercise_id: "custom:x", reps: 0, done: 1 },
  ];
  // 무중량 폴백(loadFactor=1.0): 횟수계수(0.8+0.7=1.5 vs 1.2) 반영
  const unweightedPush = [
    { exercise: "바벨 벤치프레스", exercise_id: "routine:바벨 벤치프레스", reps: 8, done: 1 },
    { exercise: "바벨 벤치프레스", exercise_id: "routine:바벨 벤치프레스", reps: 7, done: 1 },
    { exercise: "덤벨 레터럴 레이즈", exercise_id: "routine:덤벨 레터럴 레이즈", reps: 12, done: 1 },
  ];
  const sBase = workoutSetStimulus({ exercise: "바벨 벤치프레스", weight: 40, reps: 10, to_failure: 0 }, 75);
  const sHeavy = workoutSetStimulus({ exercise: "바벨 벤치프레스", weight: 80, reps: 10, to_failure: 0 }, 75);
  const sFail = workoutSetStimulus({ exercise: "바벨 벤치프레스", weight: 80, reps: 10, to_failure: 1 }, 75);
  const sDb = workoutSetStimulus({ exercise: "덤벨 벤치프레스", weight: 40, reps: 10, to_failure: 0 }, 75); // 양손 80kg
  return Math.abs(sBase - 1.0) < 0.001
    && sHeavy > sBase
    && Math.abs(sFail - sHeavy * 1.25) < 0.001
    && Math.abs(sDb - sHeavy) < 0.001
    && workoutSetLoad({ exercise: "덤벨 벤치프레스", weight: 20 }, 75) === 40
    && workoutHistoryPartSummary(weightedPush, { bodyWeightKg: 75 }, {}) === "가슴 50% · 어깨 31% · 팔 14%"
    && workoutHistoryPartSummary(unweightedPush, null, {}) === "어깨 43% · 가슴 39% · 팔 11%"
    && workoutHistoryPartSummary([{ exercise: "모르는 종목", exercise_id: "custom:y", reps: 10 }], null, {})
      === "부위 정보 없음"
    && workoutTabSrc.includes("주요 부위 ${esc(formatHistoryTopParts(topPartsByDate.get(date)))}")
    && workoutTabSrc.includes("let historyOpenDates = new Set()")
    && workoutTabSrc.includes('if (id === "history") historyOpenDates = new Set()')
    && workoutTabSrc.includes("data-workout-history-toggle")
    && workoutTabSrc.includes("aria-expanded=\"${open}\"")
    && workoutTabSrc.includes('${open ? \'data-rendered="1"\' : "hidden"}')
    && workoutTabSrc.includes("historyDayBodyHtml")
    && workoutTabSrc.includes("data-workout-history-expand-all")
    && workoutTabSrc.includes("data-workout-history-collapse-all")
    && workoutTabSrc.includes(">전체 펼치기</button>")
    && workoutTabSrc.includes(">전체 접기</button>")
    && styleCss.includes(".workout-history-body[hidden] { display: none; }")
    && skeletonHtml("workout", { workoutTab: "history" }).includes("skel-card");
})());
const calcSummaryRowsText = workoutCalcSummaryRows().map(([k, v]) => `${k} ${v}`).join("\n");
check("기록 탭 최하단 계산 방법 총정리 카드", workoutSrc.includes("계산 방법 총정리")
  && workoutSrc.includes("workout-calc-summary")
  && workoutSrc.includes("workoutCalcSummaryRows()")
  && calcSummaryRowsText.includes("부위별 회복 속도")
  && calcSummaryRowsText.includes("연속 운동주")
  && calcSummaryRowsText.includes("참고 문서") && calcSummaryRowsText.includes("10.1016/0022-510X(73)90023-3")
  && workoutSrc.lastIndexOf("workoutCalcSummaryHtml()") > workoutSrc.indexOf("data-workout-history-day"));
check("종목 탭 DB 목록", workoutTabSrc.includes("종목 DB") && workoutTabSrc.includes("data-workout-catalog-search"));
check("종목 탭 신체도 동일 기능 + 큰 부위 라디오 선택",
  workoutTabSrc.includes("return `${fatigueHtml()}<div class=\"card stack workout-catalog-card\">")
  && workoutTabSrc.includes('name: "workout-catalog-group", label: "큰 부위 선택"')
  && workoutTabSrc.includes("filterChips(")
  && workoutTabSrc.includes('data-body-group=')
  && workoutTabSrc.includes('input[name="workout-catalog-group"]')
  && skeletonHtml("workout", { workoutTab: "exercises" }).includes("workout-body-grid"));
check("큰 부위 비중 합산·15% 기준", (() => {
  const bench = [["대흉근 중부", 45], ["대흉근 상부", 15], ["대흉근 하부", 10],
    ["삼두근 장두", 8], ["삼두근 외측두", 7], ["삼두근 내측두", 5], ["전면 삼각근", 10]];
  return WORKOUT_MUSCLE_GROUPS.map((g) => g.label).join(",")
      === "전체,가슴,등,어깨,팔,하체,복근,전완,종아리"
    && WORKOUT_GROUP_MIN_SHARE === 15
    && exerciseGroupShare(bench, "chest") === 70
    && exerciseGroupShare(bench, "arms") === 20
    && exerciseGroupShare(bench, "shoulders") === 10
    && exerciseGroupShare([["가슴", 80], ["삼두", 20]], "chest") === 80
    && muscleGroupOfPart("광배근 상부") === "back"
    && muscleGroupOfPart("대둔근") === "legs";
})());
check("루틴 탭 2열(1:3)·수정/수정완료·임시 편집 안내", !workoutTabSrc.includes("data-workout-routine-add-copy")
  && !workoutTabSrc.includes("data-workout-routine-rename")
  && workoutTabSrc.includes(">복제</button>")
  && workoutTabSrc.includes("data-workout-routine-add-empty")
  && workoutTabSrc.includes("data-workout-routine-edit")
  && workoutTabSrc.includes("workout-routine-actions-main")
  && workoutTabSrc.includes("workout-routine-actions-sub")
  && workoutTabSrc.includes("exerciseCardsHtml")
  && workoutTabSrc.includes("workout-routine-layout")
  && workoutTabSrc.includes("수정할 루틴을 선택해 주세요.")
  && workoutTabSrc.includes('"수정완료"')
  && workoutTabSrc.includes("수정완료 버튼을 눌러야 저장되며")
  && workoutTabSrc.includes("수정사항을 저장할까요?")
  && workoutTabSrc.includes('okLabel: "저장"')
  && workoutTabSrc.includes("clearRoutineEdit();")
  && workoutTabSrc.includes('mode === "routine" ? "" : `<span class="workout-cols-toggle">')
  && !workoutTabSrc.includes("고치는 대로 즉시 자동 저장됩니다")
  && styleCss.includes(".workout-routine-layout { grid-template-columns: minmax(250px, 1fr) minmax(0, 3fr); align-items: start; }")
  && styleCss.includes(".workout-routine-actions-main, .workout-routine-actions-sub { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }")
  && styleCss.includes(".workout-routine-edit { container-type: inline-size; }")
  && styleCss.includes("@container (max-width: 620px)")
  && skeletonHtml("workout", { workoutTab: "routine" }).includes("workout-routine-layout"));
check("루틴 수정 임시 상태 변경 감지", (() => {
  const base = normalizeWorkoutPlan({ activeRoutineId: "r1", routines: [
    { id: "r1", name: "푸시풀하체", rest: true, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {}, targets: {} },
  ] }).routines[0];
  const same = JSON.parse(JSON.stringify(base));
  const padded = { ...same, name: " 푸시풀하체 ", targets: { "1": { "바벨 벤치프레스": " 6~8 " } } };
  const renamed = { ...same, name: "상하체" };
  const reordered = { ...same, restDows: [1, 4], rest: true };
  return !isRoutineDraftDirty(base, same)
    && isRoutineDraftDirty(base, renamed)
    && isRoutineDraftDirty(base, reordered)
    && normalizeRoutineDraft(padded).name === "푸시풀하체"
    && normalizeRoutineDraft(padded).targets["1"]["바벨 벤치프레스"] === "6~8";
})());
// DAY 이름: 수정 화면 제목 옆 입력칸으로 고치고 DAY 라벨은 유지한다
check("DAY 이름 입력칸·변경 감지·기본 이름 복원", (() => {
  const base = normalizeWorkoutPlan({ activeRoutineId: "r1", routines: [
    { id: "r1", name: "주5일", rest: true, restDows: [3, 0], offset: -1,
      extra: {}, sets: {}, replace: {}, targets: {}, blank: true,
      cycleDays: 5, dayTitles: ["상체", "하체", "밀기", "당기기", "하체"] },
  ] }).routines[0];
  const renamedDay = { ...base, dayTitles: ["상체", "하체", "밀기", "당기기", "하체·복근"] };
  const clearedDay = { ...base, dayTitles: ["상체", "하체", "밀기", "당기기", ""] };
  return workoutTabSrc.includes("data-routine-day-title")
    && workoutTabSrc.includes('maxlength="20"')
    && workoutTabSrc.includes("DAY ${day.day} 루틴 수정")
    && workoutTabSrc.includes('label: `DAY ${d.day}`')
    && isRoutineDraftDirty(base, renamedDay)
    && normalizeRoutineDraft(renamedDay).dayTitles[4] === "하체·복근"
    && workoutDaysOf(renamedDay)[4].day === 5
    && workoutDaysOf(renamedDay)[4].title === "하체·복근"
    && normalizeRoutineDraft(clearedDay).dayTitles[4] === "풀"
    && styleCss.includes(".workout-day-title-field input");
})());
check("루틴 수정 폼 일주일 요일 스트립 제거", !workoutTabSrc.includes("routineWeekHtml")
  && !workoutTabSrc.includes("workout-day-static")
  && !styleCss.includes(".workout-day-static")
  && !styleCss.includes(".workout-routine-edit .workout-week"));
// 빈 루틴: 기본 종목 없이 저장되고, 목표 횟수 비우기·세트 0도 유지된다
const blankFields = emptyWorkoutRoutineFields();
check("빈 루틴 종목 없음", blankFields.blank === true
  && WORKOUT_DAYS.every((d) => exercisesOfPlan(d, blankFields).length === 0));
const blankWithEx = { ...blankFields,
  extra: { "1": [{ name: "새종목", sets: 0, target: "", id: "custom:x", muscles: [] }] },
  targets: { "1": { "새종목": "" } } };
check("빈 루틴 세트0·목표 없음 유지", exercisesOfPlan(WORKOUT_DAYS[0], blankWithEx).length === 1
  && exercisesOfPlan(WORKOUT_DAYS[0], blankWithEx)[0].sets === 0
  && exercisesOfPlan(WORKOUT_DAYS[0], blankWithEx)[0].target === "");
check("목표 횟수 비우기 오버라이드", exercisesOfPlan(WORKOUT_DAYS[0],
  { extra: {}, sets: {}, replace: {}, targets: { "1": { "바벨 벤치프레스": "" } } })[0].target === "");
// 현재 루틴이 아닌 루틴 수정도 그 루틴에만 자동 저장된다
const twoRoutines = normalizeWorkoutPlan({ activeRoutineId: "routine-1", routines: [
  { id: "routine-1", name: "푸시풀하체", rest: true, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {} },
  { id: "routine-2", name: "빈루틴", ...blankFields },
] });
const editedSecond = workoutPlanWithRoutine(twoRoutines, "routine-2",
  { extra: { "2": [{ name: "풀업", sets: 3, target: "", id: "db:1", muscles: [] }] } });
check("비현재 루틴 수정 자동 저장 분리", editedSecond.activeRoutineId === "routine-1"
  && editedSecond.routines[1].extra["2"][0].name === "풀업"
  && exercisesOfPlan(WORKOUT_DAYS[1], editedSecond.routines[1]).length === 1
  && workoutPlanPayload(editedSecond).routines[1].extra["2"][0].target === "");
// 마지막 루틴 삭제: routines 빈 배열을 기본 루틴으로 되살리지 않는다
const noRoutine = normalizeWorkoutPlan({ routines: [], activeRoutineId: null, name: "" });
check("마지막 루틴 삭제 상태 유지", noRoutine.routines.length === 0
  && noRoutine.activeRoutineId === null
  && workoutRoutineForDate("2026-12-22", noRoutine) === null
  && workoutPlanPayload(noRoutine).routines.length === 0
  && workoutTabSrc.includes("마지막 루틴입니다"));
// 볼륨 그래프: 하루 오늘 종목별·한달 30일 일별·6개월/1년 월별, 완료 세트 무게×횟수만 합산
const volumeLogs = [
  { date: "2026-12-22", exercise: "바벨 벤치프레스", set_no: 1, weight: 60, reps: 8, done: 1 },
  { date: "2026-12-22", exercise: "풀업", set_no: 1, weight: null, reps: 10, done: 1 },
  { date: "2026-12-21", exercise: "바벨 스쿼트", set_no: 1, weight: 80, reps: 5, done: 1 },
  { date: "2026-11-30", exercise: "데드리프트", set_no: 1, weight: 100, reps: 5, done: 1 },
  { date: "2026-12-22", exercise: "미완료", set_no: 1, weight: 999, reps: 99, done: 0 },
];
const volDay = workoutVolumeSeries(volumeLogs, "day", "2026-12-22");
const volMonth = workoutVolumeSeries(volumeLogs, "month", "2026-12-22");
const volHalf = workoutVolumeSeries(volumeLogs, "half", "2026-12-22");
const volYear = workoutVolumeSeries(volumeLogs, "year", "2026-12-22");
check("볼륨 하루 오늘 종목별·맨몸 0·미완료 제외", volDay.length === 2
  && volDay[0].value === 480 && volDay[0].sets === 1 && volDay[1].value === 0
  && workoutVolumeSeries([], "day", "2026-12-22").length === 1);
check("볼륨 한달 30일·6개월·1년 월별", volMonth.length === 30 && volHalf.length === 6
  && volYear.length === 12
  && volMonth.at(-1).value === 480 && volMonth.at(-2).value === 400
  && volMonth.find((d) => d.key === "2026-11-30").value === 500
  && volHalf.at(-1).value === 880 && volHalf.at(-2).value === 500
  && volYear.at(-1).value === 880
  && WORKOUT_VOLUME_MODES.map((m) => m.label).join("/") === "하루/한달/6개월/1년");
// 연속 운동주: 월~일 기준, 이번 주 미기록이면 지난주까지 유지
const streakLogs = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-15"]
  .map((date) => ({ date, exercise: "x", set_no: 1, weight: 10, reps: 10, done: 1 }));
const streakNow = workoutStreakWeeks(
  [...streakLogs, { date: "2026-12-22", exercise: "x", set_no: 1, weight: 10, reps: 10, done: 1 }],
  "2026-12-22");
const streakPending = workoutStreakWeeks(streakLogs, "2026-12-22");
const streakBroken = workoutStreakWeeks(streakLogs, "2027-01-05");
check("연속 운동주 현재·최장·이번 주 요일", streakNow.current === 4 && streakNow.longest === 4
  && streakNow.thisWeekDone && streakNow.weekDayDone[1] === true && streakNow.weekDayDone[0] === false);
check("연속 운동주 이번 주 미기록 유지·끊김", streakPending.current === 3
  && !streakPending.thisWeekDone && streakPending.nextWeekStreak === 4
  && streakBroken.current === 0 && streakBroken.longest === 3
  && workoutStreakWeeks([], "2026-12-22").current === 0);
// 맨몸 볼륨: 체중×체중 비율(Ebben 2011·de Leva 1996), 체중 없으면 제외
check("맨몸 체중 비율", bodyweightLoadFactor("풀업") === 0.95
  && bodyweightLoadFactor("푸시업") === 0.64
  && bodyweightLoadFactor("행잉 레그 레이즈") === 0.32
  && bodyweightLoadFactor("바벨 벤치프레스") === null);
check("맨몸 볼륨 체중 있을 때만 포함·무게 무시, 어시스트는 보조만큼 차감",
  workoutSetVolume({ exercise: "풀업", weight: null, reps: 10 }, 70) === 665
  && workoutSetVolume({ exercise: "풀업", weight: null, reps: 10 }, null) === 0
  && workoutSetVolume({ exercise: "풀업", weight: 10, reps: 10 }, 70) === 665
  && isBodyweightExercise("풀업") && !isBodyweightExercise("바벨 로우")
  && isAssistedExercise("어시스트 풀업 머신") && isAssistedExercise("어시스트 딥스")
  && workoutSetVolume({ exercise: "어시스트 풀업 머신", weight: 20, reps: 10 }, 70) === 465
  && workoutSetVolume({ exercise: "어시스트 풀업 머신", weight: 20, reps: 10 }, null) === 0
  && workoutSetVolume({ exercise: "어시스트 딥스", weight: 999, reps: 10 }, 70) === 0
  && workoutSetLoadLabel({ exercise: "풀업", weight: 10 }) === "맨몸"
  && workoutSetLoadLabel({ exercise: "어시스트 풀업 머신", weight: 20 }) === "보조 -20kg"
  && workoutTabSrc.includes("workout-set-bodyweight")
  && workoutTabSrc.includes("보조 무게(kg)")
  && workoutVolumeSeries(volumeLogs, "day", "2026-12-22", 70)[1].value === 665
  && normalizeWorkoutPlan({ bodyWeightKg: 70 }).bodyWeightKg === 70
  && normalizeWorkoutPlan({ bodyWeightKg: 999 }).bodyWeightKg === null
  && workoutPlanPayload({ bodyWeightKg: 70 }).bodyWeightKg === 70
  && workoutTabSrc.includes("data-workout-body-weight"));
{
  const tabLoadFn = workoutTabSrc.slice(
    workoutTabSrc.indexOf("function beginWorkoutTabLoading"),
    workoutTabSrc.indexOf("function endWorkoutTabLoading"),
  );
  const bindFn = workoutTabSrc.slice(
    workoutTabSrc.indexOf("function bind("),
    workoutTabSrc.indexOf("function bind(") + 4500,
  );
  check("체중·골격근량 입력 이벤트가 bind()에 연결되고 탭 전환 함수에 없음",
    !tabLoadFn.includes("data-workout-body-weight")
    && !tabLoadFn.includes("data-workout-skeletal-muscle")
    && bindFn.includes('el.querySelector("[data-workout-body-weight]")')
    && bindFn.includes('el.querySelector("[data-workout-skeletal-muscle]")')
    && bindFn.includes("commitBodyWeight")
    && bindFn.includes("commitSkeletalMuscle")
    && bindFn.includes('addEventListener("input"')
    && bindFn.includes('addEventListener("change"')
    && bindFn.includes('addEventListener("keydown"')
    && workoutTabSrc.includes("data-workout-bw-status"));
}
check("홈 최상단 3열(볼륨·3대 예측·연속주+루틴 순서)·요일 도트 제거", workoutTabSrc.includes("workout-overview")
  && workoutTabSrc.includes('class="grid workout-overview"')
  && workoutTabSrc.includes("workout-big3-card")
  && workoutTabSrc.includes("workout-overview-side")
  && workoutTabSrc.includes("workout-shift-card")
  && !workoutTabSrc.includes("workout-streak-week")
  && workoutTabSrc.includes("workout-volume-mode")
  && skeletonHtml("workout", { workoutTab: "home" }).includes("workout-overview")
  && skeletonHtml("workout", { workoutTab: "home" }).includes("workout-big3-card")
  && skeletonHtml("workout", { workoutTab: "home" }).includes("workout-shift-card"));
check("운동 스켈레톤 탭별", skeletonHtml("workout", { workoutTab: "routine" }) !== skeletonHtml("workout", { workoutTab: "home" }));
// 탭 전환은 스피너 없이 클릭 즉시 대상 탭 스켈레톤으로 교체한다
check("운동 탭 전환 즉시 스켈레톤",
  workoutTabSrc.includes("workout-tab-skeleton")
  && workoutTabSrc.includes('skeletonHtml("workout"')
  && !workoutTabSrc.includes("workout-spinner")
  && !workoutTabSrc.includes("WORKOUT_TAB_LOADING_DELAY")
  && skeletonHtml("workout", { workoutTab: "exercises", head: false }).includes("skel-card")
  && !skeletonHtml("workout", { workoutTab: "exercises", head: false }).includes("page-head"));
{
  const pickerSlice = workoutTabSrc.slice(workoutTabSrc.indexOf("const openExercisePicker"));
  check("종목 검색 전체 노출·3개 높이 내부 스크롤",
    !pickerSlice.includes(".slice(0, 8)")
    && !pickerSlice.includes(".slice(0, 4)")
    && !pickerSlice.includes(".slice(0, 2)")
    && pickerSlice.includes("fitThreeResults")
    && pickerSlice.includes("resetResultBox")
    && pickerSlice.includes("if (items.length <= 3) return;")
    && pickerSlice.includes("items[2].offsetTop + items[2].offsetHeight - items[0].offsetTop")
    && styleCss.includes(".workout-catalog-results { position: relative; display: flex; flex-direction: column; gap: var(--sp-2); margin-bottom: var(--sp-3); overflow-y: auto; overscroll-behavior: contain; padding-right: 2px; min-width: 0; }")
    && styleCss.includes(".workout-catalog-results:empty { margin-bottom: 0; }")
    && styleCss.includes(".workout-catalog-item { display: flex; flex: none;")
    && pickerSlice.includes("window.innerHeight * 0.32")
    && styleCss.includes(".workout-catalog-item > span { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }")
    && styleCss.includes(".modal-actions { position: sticky; bottom: 0; z-index: 6;")
    && styleCss.includes("#gm-body { overflow-y: auto; min-height: 0;"));
}


// 세트 저장 경합: 같은 세트 저장은 순차 전송하고 대기 중 옛 값은 최신값으로 교체된다
{
  const sent = [];
  const queue = createLatestWinsQueue(async (item) => {
    sent.push(item.payload.weight);
    await new Promise((r) => setTimeout(r, item.delay));
    if (item.fail) throw new Error("boom");
  });
  const done = [];
  queue.enqueue("k", { payload: { weight: 60 }, delay: 30,
    onDone: (e, info) => done.push(["a", !!e, info.hasNewer]) });
  queue.enqueue("k", { payload: { weight: 65 }, delay: 0,
    onDone: (e, info) => done.push(["b", !!e, info.hasNewer]) });
  queue.enqueue("k", { payload: { weight: 70 }, delay: 0,
    onDone: (e, info) => done.push(["c", !!e, info.hasNewer]) });
  check("저장 중 최신값만 대기", queue.hasPending("k") && queue.hasPending());
  await new Promise((r) => setTimeout(r, 80));
  check("옛 저장값이 최신값을 덮지 않음",
    JSON.stringify(sent) === "[60,70]" && !queue.hasPending()
    && JSON.stringify(done) === '[["a",false,true],["c",false,false]]');
  // 실패해도 다음 저장이 이어진다
  queue.enqueue("k", { payload: { weight: 75 }, delay: 0, fail: true,
    onDone: (e, info) => done.push(["d", !!e, info.hasNewer]) });
  queue.enqueue("k", { payload: { weight: 80 }, delay: 0,
    onDone: (e, info) => done.push(["e", !!e, info.hasNewer]) });
  await new Promise((r) => setTimeout(r, 30));
  check("저장 실패 후에도 큐 계속", JSON.stringify(sent) === "[60,70,75,80]"
    && JSON.stringify(done.slice(-2)) === '[["d",true,true],["e",false,false]]');
  check("입력 스냅샷·재진입 최신값 유지·입력 중 재렌더 금지",
    workoutTabSrc.includes("pendingSetPayloads.values()")
    && workoutTabSrc.includes("draftSetPayloads.values()")
    && workoutTabSrc.includes("commit(payload)")
    && !workoutTabSrc.includes("setTimeout(save, 700)")
    && workoutTabSrc.includes("saveTimers.size || setSaveQueue.hasPending() || isTextControl")
    && workoutTabSrc.includes("횟수를 입력해야 기록됩니다."));
}

// 요약 카드: 설명 줄 수가 달라도 같은 행 카드의 글자·진행 바 위치가 맞는다
check("요약 카드 글자·바 배치 통일",
  workoutTabSrc.includes('class="grid grid-4 stack workout-summary"')
  && styleCss.includes(".workout-summary .stat-sub { line-height: 1.45; min-height: 2.9em;")
  && styleCss.includes(".workout-summary .budget-track { margin-top: auto; }")
  && skeletonHtml("workout", { workoutTab: "home", head: false }).includes("grid-4 workout-summary"));

// 주 5일 루틴: cycleDays 5 + 휴식 수·일이면 매주 같은 요일에 같은 DAY가 온다
{
  const five = { name: "주5일 상체·하체", activeRoutineId: "routine-five",
    routines: [{ id: "routine-five", name: "주5일 상체·하체", rest: true,
      restDows: [3, 0], offset: -1, extra: {}, sets: {}, replace: {}, blank: true,
      cycleDays: 5, dayTitles: ["상체", "하체", "밀기", "당기기", "하체"] }] };
  const week = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24",
    "2026-12-25", "2026-12-26", "2026-12-27"];
  check("주5일 요일 할당(월 상체~토 하체, 수·일 휴식)",
    JSON.stringify(week.map((d) => workoutRoutineForDate(d, five)?.title || null))
      === JSON.stringify(["상체", "하체", null, "밀기", "당기기", "하체", null])
    && JSON.stringify(week.map((d) => workoutRoutineForDate(d, five)?.day || null))
      === JSON.stringify([1, 2, null, 3, 4, 5, null]));
  check("주5일 다음 주도 같은 요일 같은 DAY",
    week.every((d) => {
      const next = new Date(Date.parse(d + "T00:00:00Z") + 7 * 86400000)
        .toISOString().slice(0, 10);
      return workoutRoutineForDate(next, five)?.day
        === workoutRoutineForDate(d, five)?.day;
    }));
  check("주5일 DAY 목록 길이·제목",
    workoutDaysOf(five.routines[0]).length === 5
    && workoutDaysOf(five.routines[0]).map((d) => d.title).join("/")
      === "상체/하체/밀기/당기기/하체"
    && workoutDaysOf({}).length === 6);
  // 서버 저장·조회 왕복: cycleDays·dayTitles 보존, 범위 밖 거부
  let r5 = await call("PUT", "/api/workouts/plan", five);
  check("주5일 루틴 저장", r5.status === 200
    && r5.data.plan.routines[0].cycleDays === 5
    && r5.data.plan.routines[0].dayTitles.join("/") === "상체/하체/밀기/당기기/하체"
    && r5.data.plan.cycleDays === 5);
  r5 = await call("GET", "/api/workouts/plan");
  check("주5일 루틴 조회 보존", r5.data.plan.routines[0].cycleDays === 5);
  r5 = await call("PUT", "/api/workouts/plan", { ...five,
    routines: [{ ...five.routines[0], cycleDays: 7, dayTitles: ["상체", "하체", "밀기", "당기기", "하체", "코어", "유산소"],
      extra: { "7": [{ name: "플랭크", sets: 3 }] } }] });
  check("사이클 길이 7 및 DAY 7 저장 허용", r5.status === 200
    && r5.data.plan.routines[0].cycleDays === 7
    && r5.data.plan.routines[0].dayTitles[6] === "유산소"
    && r5.data.plan.routines[0].extra["7"][0].name === "플랭크");
  r5 = await call("PUT", "/api/workouts/plan", { ...five,
    routines: [{ ...five.routines[0], cycleDays: 1 }] });
  check("사이클 길이 1 거부(최소 2)", r5.status === 400);
  r5 = await call("PUT", "/api/workouts/plan", { ...five,
    routines: [{ ...five.routines[0], cycleDays: 8 }] });
  check("사이클 길이 8 거부(최대 7)", r5.status === 400);
  r5 = await call("PUT", "/api/workouts/plan", { ...five,
    routines: [{ ...five.routines[0],
      extra: { "6": [{ name: "랫 풀다운", sets: 3 }] } }] });
  check("사이클 밖 DAY 종목 거부", r5.status === 400);
}

// 골격근량·신체 지표 이력 API 저장·부분수정·범위 검증·이력 자동 기록
{
  let rm = await call("PUT", "/api/workouts/plan", {
    routines: [], activeRoutineId: null, name: "",
    bodyWeightKg: 72.4, skeletalMuscleKg: 34.8,
    bodyWeightHistory: [{ date: "2026-12-01", value: 71.0 }],
    skeletalMuscleHistory: [{ date: "2026-12-01", value: 34.2 }],
  });
  check("골격근량·체중 저장 및 KST 오늘 이력 자동 기록", rm.status === 200
    && rm.data.plan.bodyWeightKg === 72.4
    && rm.data.plan.skeletalMuscleKg === 34.8
    && rm.data.plan.bodyWeightHistory.length === 2
    && rm.data.plan.bodyWeightHistory.at(-1).date === todayKst
    && rm.data.plan.bodyWeightHistory.at(-1).value === 72.4
    && rm.data.plan.skeletalMuscleHistory.length === 2
    && rm.data.plan.skeletalMuscleHistory.at(-1).value === 34.8);
  rm = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "" });
  check("체중·골격근량 생략 시 기존 값·이력 유지", rm.status === 200
    && rm.data.plan.bodyWeightKg === 72.4
    && rm.data.plan.skeletalMuscleKg === 34.8
    && rm.data.plan.bodyWeightHistory.length === 2
    && rm.data.plan.skeletalMuscleHistory.length === 2);
  rm = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", skeletalMuscleKg: 2 });
  check("골격근량 범위 검증 400(하한)", rm.status === 400);
  rm = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", skeletalMuscleKg: 200 });
  check("골격근량 범위 검증 400(상한)", rm.status === 400);
  rm = await call("PUT", "/api/workouts/plan", { routines: [], activeRoutineId: null, name: "", skeletalMuscleKg: null });
  check("골격근량 명시적 null 삭제(이력 보존)", rm.status === 200
    && rm.data.plan.skeletalMuscleKg === null
    && rm.data.plan.skeletalMuscleHistory.length === 2);
  const normM = normalizeWorkoutPlan({
    bodyWeightKg: 73.2, skeletalMuscleKg: 35.1,
    bodyWeightHistory: [{ date: "2026-12-01", value: 72 }, { date: "bad", value: 70 }],
    skeletalMuscleHistory: [{ date: "2026-12-01", value: 34.5 }],
  });
  check("신체 지표 정규화·페이로드 이력 제외", normM.skeletalMuscleKg === 35.1
    && normM.bodyWeightHistory.length === 1
    && normM.skeletalMuscleHistory.length === 1
    && workoutPlanPayload(normM).skeletalMuscleKg === 35.1
    && !("bodyWeightHistory" in workoutPlanPayload(normM))
    && !("skeletalMuscleHistory" in workoutPlanPayload(normM)));
}

// 덤벨 한쪽 입력·양손 합계(×2) 계산 체계 및 3대 운동 1RM 예측(학계 문헌 기반)
{
  check("덤벨 종목 판별 및 한쪽 입력·양손 합계(×2) 라벨·볼륨",
    isDumbbellExercise("덤벨 벤치프레스")
    && isDumbbellExercise("인클라인 덤벨 프레스")
    && isDumbbellExercise("해머 컬")
    && isDumbbellExercise("아놀드 프레스")
    && isDumbbellExercise("Dumbbell Squat")
    && !isDumbbellExercise("바벨 벤치프레스")
    && !isDumbbellExercise("케이블 해머 컬")
    && dumbbellMultiplier("덤벨 벤치프레스") === 2
    && dumbbellMultiplier("바벨 벤치프레스") === 1
    && dumbbellMultiplier("케이블 해머 컬") === 1
    && dumbbellMultiplier("덤벨 런지") === 1
    && workoutSetVolume({ exercise: "덤벨 벤치프레스", weight: 30, reps: 10 }, 70) === 600
    && workoutSetVolume({ exercise: "바벨 벤치프레스", weight: 60, reps: 10 }, 70) === 600
    && workoutSetLoadLabel({ exercise: "덤벨 벤치프레스", weight: 30 }) === "한쪽 30kg"
    && workoutSetLoadLabel({ exercise: "바벨 벤치프레스", weight: 60 }) === "60kg"
    && workoutTabSrc.includes("한쪽 무게(kg)")
    && workoutTabSrc.includes('dumbbell ? "한쪽 무게" : "kg"')
    && workoutTabSrc.includes("formatRoutineWeightSummary(ex.weights, assisted, dumbbell)"));

  check("원암·단일 덤벨 종목은 ×2 제외·일반 kg 라벨·1RM 단일 무게 계산",
    [
      "원 암 덤벨 로우", "원암 덤벨 로우", "원 암 덤벨 컬", "원 암 덤벨 숄더 프레스",
      "원 암 덤벨 사이드 레터럴 레이즈", "원 암 덤벨 킥백", "원 암 덤벨 슈러그",
      "싱글 암 덤벨 로우", "한팔 덤벨 로우", "One-Arm Dumbbell Row",
      "덤벨 컨센트레이션 컬", "덤벨 리버스 컨센트레이션 컬", "리닝 덤벨 레터럴 레이즈",
      "덤벨 풀오버", "덤벨 스벤드 프레스", "덤벨 웨이터 컬",
      "덤벨 오버헤드 트라이셉스 익스텐션", "디클라인 덤벨 트위스트",
    ].every((n) => isSingleDumbbellExercise(n) && !isDualDumbbellExercise(n) && dumbbellMultiplier(n) === 1)
    && isDualDumbbellExercise("덤벨 벤치프레스")
    && isDualDumbbellExercise("덤벨 컬")
    && isDualDumbbellExercise("해머 컬")
    && isDualDumbbellExercise("아놀드 프레스")
    && workoutSetLoad({ exercise: "원 암 덤벨 로우", weight: 30 }, 75) === 30
    && workoutSetVolume({ exercise: "원 암 덤벨 로우", weight: 30, reps: 10 }, 75) === 300
    && workoutSetLoadLabel({ exercise: "원 암 덤벨 로우", weight: 30 }) === "30kg"
    && workoutSetLoadLabel({ exercise: "덤벨 풀오버", weight: 24 }) === "24kg"
    && estimateExerciseE1RM([{ set_no: 1, weight: 30, reps: 10, done: 1 }], "원 암 덤벨 로우") === 40
    && estimateExerciseE1RM([{ set_no: 1, weight: 24, reps: 10, done: 1 }], "덤벨 풀오버") === 32);

  check("1RM 구간별 추정식(Brzycki 1~6 · Epley 7~14 · O'Conner 15+ · Nuzzo·분모 방어)",
    estimateSet1RM(100, 1) === 100
    && estimateSet1RM(100, 1.4, { repScale: 0.68 }) === 100
    && Number.isFinite(WORKOUT_RULES.oneRm.tiers[0].calc(100, 37))
    && WORKOUT_RULES.oneRm.tiers[0].calc(100, 37) === 3600
    && Math.round(estimateSet1RM(100, 5)) === 113
    && Math.round(estimateSet1RM(100, 6)) === 116
    && Math.round(estimateSet1RM(100, 7)) === 123
    && Math.round(estimateSet1RM(100, 10)) === 133
    && Math.round(estimateSet1RM(100, 14)) === 147
    && Math.round(estimateSet1RM(100, 15)) === 138
    && Math.round(estimateSet1RM(100, 20)) === 150
    && estimateSet1RM(200, 10, { repScale: 0.68 }) < estimateSet1RM(200, 10)
    && estimateSet1RM(0, 10) === 0);

  // 맨몸 푸시업·딥스: 개별 종목 e1RM에서는 제외되되, 3대 운동 예측에서는 체중 기반으로 벤치 보조 추정에 활용
  const bwBenchPushup = estimateBig3(
    [{ date: "2026-12-20", exercise: "푸시업", weight: null, reps: 15, done: 1 }],
    { bodyWeightKg: 75 }, null, "2026-12-22");
  const bwBenchDips = estimateBig3(
    [{ date: "2026-12-20", exercise: "딥스", weight: null, reps: 10, done: 1 }],
    { bodyWeightKg: 75 }, null, "2026-12-22");
  check("종목별 e1RM 판별·계산(무의미 종목 제외·덤벨 양손×2·원암×1·맨몸 3대 분리·규칙 순서)",
    isMeaningful1RMExercise("바벨 벤치프레스")
    && isMeaningful1RMExercise("덤벨 벤치프레스")
    && isMeaningful1RMExercise("원 암 덤벨 로우")
    && isMeaningful1RMExercise("랫 풀다운")
    && !isMeaningful1RMExercise("푸시업")
    && !isMeaningful1RMExercise("딥스")
    && !isMeaningful1RMExercise("풀업")
    && !isMeaningful1RMExercise("어시스트 딥스")
    && !isMeaningful1RMExercise("플랭크")
    && !isMeaningful1RMExercise("레그 레이즈")
    && !isMeaningful1RMExercise("AB 슬라이드 (롤아웃)")
    && !isMeaningful1RMExercise("천국의 계단")
    && !isMeaningful1RMExercise("트레드밀")
    && !isMeaningful1RMExercise("점핑 스쿼트")
    && !isMeaningful1RMExercise("점핑 런지")
    && bodyweightLoadFactor("벤치딥") === 0.65
    && bodyweightLoadFactor("딥스") === 0.95
    && bodyweightLoadFactor("무릎 푸시업") === 0.49
    && bodyweightLoadFactor("점핑 스쿼트") === 0.88
    && bodyweightLoadFactor("점핑 런지") === 0.88
    && estimateExerciseE1RM([
      { set_no: 1, weight: 80, reps: 10, done: 1 }, // Epley: 106.67 -> 107
      { set_no: 2, weight: 90, reps: 5, done: 1 },  // Brzycki: 101.25 -> 101
      { set_no: 3, weight: 120, reps: 5, done: 0 }, // 미완료 제외
    ], "바벨 벤치프레스") === 107
    && estimateExerciseE1RM([
      { set_no: 1, weight: 30, reps: 10, done: 1 }, // 덤벨 한쪽 30 -> 양손 60 × (1+10/30) = 80
    ], "덤벨 벤치프레스") === 80
    && estimateExerciseE1RM([{ set_no: 1, weight: null, reps: 20, done: 1 }], "푸시업") === null
    && estimateExerciseE1RM([{ set_no: 1, weight: null, reps: 10, done: 1 }], "딥스") === null
    && estimateExerciseE1RM([{ set_no: 1, weight: 20, reps: 10, done: 1 }], "어시스트 풀업") === null
    && estimateExerciseE1RM([{ set_no: 1, weight: 10, reps: 15, done: 1 }], "플랭크") === null
    && bwBenchPushup.bench !== null && bwBenchPushup.bench.kg > 50
    && bwBenchDips.bench !== null && bwBenchDips.bench.kg > 60);

  // 직접 바벨 3대 기록 (5회 → Brzycki: 100→113, 80→90, 120→135)
  const directLogs = [
    { date: "2026-12-20", exercise: "바벨 스쿼트", weight: 100, reps: 5, done: 1 },
    { date: "2026-12-20", exercise: "바벨 벤치프레스", weight: 80, reps: 5, done: 1 },
    { date: "2026-12-20", exercise: "데드리프트", weight: 120, reps: 5, done: 1 },
    // 고립·비관련 종목은 3대 예측에 영향을 주지 않아야 한다
    { date: "2026-12-21", exercise: "덤벨 플라이 (플랫 벤치)", weight: 50, reps: 10, done: 1 },
    { date: "2026-12-21", exercise: "벤치 딥스", weight: 100, reps: 10, done: 1 },
  ];
  const bDirect = estimateBig3(directLogs, { bodyWeightKg: 75 }, null, "2026-12-22");
  check("3대 운동 직접 바벨 추정", bDirect.knownCount === 3
    && bDirect.squat.direct && bDirect.squat.kg === 113
    && bDirect.bench.direct && bDirect.bench.kg === 90
    && bDirect.deadlift.direct && bDirect.deadlift.kg === 135
    && bDirect.total === 113 + 90 + 135);

  // 덤벨 한쪽 입력(30kg) ×2 = 양손 합계(60kg) ÷ 0.85 정확 검증 (1회 기준 오차 없음)
  const dbLogs = [
    { date: "2026-12-20", exercise: "덤벨 벤치프레스", weight: 30, reps: 1, done: 1 },
    { date: "2026-12-20", exercise: "프론트 스쿼트", weight: 80, reps: 1, done: 1 },
    { date: "2026-12-20", exercise: "루마니안 데드리프트", weight: 90, reps: 1, done: 1 },
  ];
  const bDb = estimateBig3(dbLogs, {}, null, "2026-12-22");
  check("덤벨(한쪽×2) ÷0.85 · 프론트스쿼트 ÷0.80 · RDL ÷0.75 환산",
    bDb.bench.kg === Math.round(60 / 0.85) && !bDb.bench.direct
    && bDb.squat.kg === Math.round(80 / 0.80) && !bDb.squat.direct
    && bDb.deadlift.kg === Math.round(90 / 0.75) && !bDb.deadlift.direct);

  // 인클라인 덤벨 프레스: 한쪽 30kg ×2 = 60kg ÷ (0.85 × 0.83), 트랩바 ÷ 1.08, 레그프레스 Nuzzo+Wong
  const varLogs = [
    { date: "2026-12-20", exercise: "인클라인 덤벨 프레스", weight: 30, reps: 1, done: 1 },
    { date: "2026-12-20", exercise: "트랩바 데드리프트", weight: 162, reps: 1, done: 1 },
    { date: "2026-12-20", exercise: "레그 프레스", weight: 200, reps: 10, done: 1 },
  ];
  const bVar = estimateBig3(varLogs, {}, null, "2026-12-22");
  check("인클라인 덤벨(한쪽×2) · 트랩바 · 레그프레스 환산",
    bVar.bench.kg === Math.round(60 / (0.85 * 0.83))
    && bVar.deadlift.kg === Math.round(162 / 1.08)
    && bVar.squat.kg >= 130 && bVar.squat.kg <= 145);

  // 직접 바벨 기록이 유사 종목보다 항상 우선
  const prioLogs = [
    { date: "2026-12-20", exercise: "바벨 벤치프레스", weight: 80, reps: 1, done: 1 },
    { date: "2026-12-21", exercise: "덤벨 벤치프레스", weight: 45, reps: 1, done: 1 },
  ];
  const bPrio = estimateBig3(prioLogs, {}, null, "2026-12-22");
  check("3대 운동 직접 기록이 유사 종목보다 우선",
    bPrio.bench.direct && bPrio.bench.kg === 80 && bPrio.bench.exercise === "바벨 벤치프레스");

  // 스쿼트 → 데드리프트 교차 추정(데드/힌지 기록 없을 때만) 및 90일 초과 폴백
  const crossLogs = [
    { date: "2026-08-01", exercise: "바벨 스쿼트", weight: 100, reps: 1, done: 1 },
  ];
  const bCross = estimateBig3(crossLogs, {}, null, "2026-12-22");
  check("스쿼트→데드 교차 추정 및 90일 초과 이전 기록 폴백",
    bCross.squat.kg === 100 && !bCross.squat.recent
    && bCross.deadlift.kg === 115 && bCross.deadlift.cross === true
    && bCross.bench === null && bCross.knownCount === 2);
}

// 루틴 주간 부위별/총 볼륨 및 반복주기 계산
{
  const pplDefault = normalizeWorkoutPlan({ rest: true, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {} });
  const st6 = routineWeeklyStats(pplDefault.routines[0], {});
  const totalExpected = WORKOUT_DAYS.reduce((s, d) => s + d.exercises.reduce((a, e) => a + e.sets, 0), 0);
  const sumPct = st6.groups.reduce((s, g) => s + g.sharePct, 0);
  const chest = st6.groups.find((g) => g.id === "chest");
  const back = st6.groups.find((g) => g.id === "back");
  const calves = st6.groups.find((g) => g.id === "calves");
  check("기본 6일 PPL 주간 볼륨·8개 부위 비중 합 100%·반복주기",
    st6.trainingDaysPerWeek === 6 && st6.cycleDays === 6 && st6.cyclesPerWeek === 1
    && st6.totalWeeklySets === totalExpected
    && st6.groups.length === 8
    && Math.abs(sumPct - 100) < 0.1
    && chest.weeklyFreq === 2 && Math.abs(chest.intervalDays - 3.5) < 0.01
    && back.weeklyFreq === 2 && Math.abs(back.intervalDays - 3.5) < 0.01
    && calves.weeklyFreq === 1 && Math.abs(calves.intervalDays - 7) < 0.01);

  // 휴식 2일(주 5일 운동)에 6일 사이클이면 주당 5/6 사이클로 환산
  const pplTwoRest = normalizeWorkoutPlan({ rest: true, restDows: [1, 4], offset: 0, extra: {}, sets: {}, replace: {} });
  const st5of6 = routineWeeklyStats(pplTwoRest.routines[0], {});
  check("휴식 2일·6일 사이클 주간 환산(5/6)",
    st5of6.trainingDaysPerWeek === 5
    && Math.abs(st5of6.totalWeeklySets - totalExpected * (5 / 6)) < 0.01
    && Math.abs(st5of6.groups.find((g) => g.id === "chest").weeklyFreq - 2 * (5 / 6)) < 0.01);

  // 빈 루틴은 0세트·미포함
  const stEmpty = routineWeeklyStats(emptyWorkoutRoutineFields(), {});
  check("빈 루틴 주간 볼륨 0·간격 null",
    stEmpty.totalWeeklySets === 0
    && stEmpty.groups.every((g) => g.weeklySets === 0 && g.sharePct === 0 && g.intervalDays === null));
}

// 설정 탭 UI: 신체 지표(스파크라인), 보기/닫기/수정완료, 루틴 수정 폼 당기기·밀기 제거, 주간 볼륨·반복주기 카드
{
  const overviewSlice = workoutTabSrc.slice(
    workoutTabSrc.indexOf("function overviewHtml"),
    workoutTabSrc.indexOf("function settingsHtml"),
  );
  const settingsSlice = workoutTabSrc.slice(
    workoutTabSrc.indexOf("function settingsHtml"),
    workoutTabSrc.indexOf("function routineWeeklyStatsHtml"),
  );
  check("체중은 설정 탭으로 이동·홈 볼륨 카드에 없음",
    !overviewSlice.includes("data-workout-body-weight")
    && workoutTabSrc.includes("bodyMetricsCardHtml()")
    && workoutTabSrc.includes("workout-metrics-card")
    && workoutTabSrc.includes("data-workout-bw-trend")
    && workoutTabSrc.includes("data-workout-sm-trend")
    && workoutTabSrc.includes("sparkline(pts"));
  check("당기기·밀기는 홈 하단 카드에만 존재하고 루틴 설정 폼에서 제거",
    overviewSlice.includes('data-workout-shift="-1"')
    && overviewSlice.includes('data-workout-shift="1"')
    && !settingsSlice.includes("data-workout-shift"));
  const summaryText = workoutCalcSummaryRows().map(([k, v]) => `${k} ${v}`).join("\n");
  check("설정 탭 보기/닫기/수정완료 전환 및 주간 볼륨·반복주기 카드",
    workoutTabSrc.includes('isEditing ? (rowDirty ? "수정완료" : "닫기") : "보기"')
    && workoutTabSrc.includes("syncRoutineEditButton")
    && workoutTabSrc.includes("routineWeeklyStatsHtml(editing)")
    && workoutTabSrc.includes("workout-routine-stats-grid")
    && summaryText.includes("3대 운동 예측(1RM)")
    && summaryText.includes("LeSuer DA et al. (1997)")
    && summaryText.includes("Saeterbakken AH et al. (2011)")
    && summaryText.includes("Nuzzo JL et al. (2024)")
    && skeletonHtml("workout", { workoutTab: "routine" }).includes("workout-routine-sidebar")
    && skeletonHtml("workout", { workoutTab: "settings" }).includes("workout-routine-sidebar"));
}

// 루틴 목표 무게 API 검증·정규화·더티 체크
{
  const planWithWeights = {
    name: "무게 테스트",
    activeRoutineId: "r-w",
    routines: [{
      id: "r-w", name: "무게 테스트", rest: true, restDows: [1], offset: 0,
      extra: {}, sets: {}, replace: {}, targets: { "1": { "바벨 벤치프레스": "6~8" } },
      weights: { "1": { "바벨 벤치프레스": [60, 65, null, 70, null, null], "인클라인 덤벨 프레스": 40 } },
      blank: false, cycleDays: 6,
      dayTitles: ["푸시", "풀", "하체", "푸시", "풀", "하체·복근"],
    }],
  };
  let rw = await call("PUT", "/api/workouts/plan", planWithWeights);
  check("서버 루틴 무게 저장·끝 null 정리·단일 숫자 배열화",
    rw.status === 200
    && JSON.stringify(rw.data.plan.weights["1"]["바벨 벤치프레스"]) === "[60,65,null,70]"
    && JSON.stringify(rw.data.plan.weights["1"]["인클라인 덤벨 프레스"]) === "[40]"
    && JSON.stringify(rw.data.plan.routines[0].weights["1"]["바벨 벤치프레스"]) === "[60,65,null,70]");
  rw = await call("GET", "/api/workouts/plan");
  check("서버 루틴 무게 조회 유지",
    rw.status === 200 && JSON.stringify(rw.data.plan.weights["1"]["바벨 벤치프레스"]) === "[60,65,null,70]");
  rw = await call("PUT", "/api/workouts/plan", {
    ...planWithWeights,
    routines: [{ ...planWithWeights.routines[0], weights: { "1": { "바벨 벤치프레스": [1500] } } }],
  });
  check("서버 루틴 무게 상한 초과 400", rw.status === 400);
  rw = await call("PUT", "/api/workouts/plan", {
    ...planWithWeights,
    routines: [{ ...planWithWeights.routines[0], weights: { "1": { "바벨 벤치프레스": [-5] } } }],
  });
  check("서버 루틴 무게 음수 400", rw.status === 400);
  rw = await call("PUT", "/api/workouts/plan", {
    ...planWithWeights,
    routines: [{ ...planWithWeights.routines[0], weights: { "1": { "바벨 벤치프레스": Array(11).fill(50) } } }],
  });
  check("서버 루틴 무게 11세트 초과 400", rw.status === 400);

  const normW = normalizeWeightsMap({ "1": { "A": [60, null, null], "B": [null, null], "C": 35.556 } });
  const baseR = normalizeWorkoutPlan({ activeRoutineId: "r1", routines: [
    { id: "r1", name: "기본", rest: true, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {}, targets: {}, weights: {} },
  ] }).routines[0];
  const withWeightDraft = { ...baseR, weights: { "1": { "바벨 벤치프레스": [60, 60] } } };
  const day1Ex = exercisesOfPlan(WORKOUT_DAYS[0], withWeightDraft)[0];
  check("클라이언트 무게 정규화·더티 감지·exercisesOfPlan 연동",
    JSON.stringify(normW) === '{"1":{"A":[60],"C":[35.56]}}'
    && isRoutineDraftDirty(baseR, withWeightDraft)
    && !isRoutineDraftDirty(baseR, { ...baseR, weights: { "1": { "바벨 벤치프레스": [null, null] } } })
    && JSON.stringify(day1Ex.weights) === "[60,60,null,null]");
}

// 3대 운동 근육군 유사도 기반 가중 블렌딩
{
  const simBenchSelf = big3MuscleSimilarity(
    [["대흉근 중부", 50], ["대흉근 상부", 20], ["삼두근 외측두", 20], ["전면 삼각근", 10]], "bench");
  const simBiceps = big3MuscleSimilarity([["이두근", 100]], "bench");
  const simTriceps = big3MuscleSimilarity([["삼두근 장두", 50], ["삼두근 외측두", 50]], "bench");
  check("3대 운동 근육군 코사인 유사도",
    simBenchSelf.cosSim > 0.99
    && simBiceps.cosSim === 0
    && simTriceps.cosSim > 0.2 && simTriceps.cosSim < 0.35);

  const mockTargets = {
    "케이블 체스트 프레스": [["대흉근 중부", 60], ["삼두근 외측두", 25], ["전면 삼각근", 15]],
    "트라이셉스 푸시다운": [["삼두근 외측두", 60], ["삼두근 장두", 40]],
    "바벨 컬": [["이두근", 100]],
    "크런치": [["상복근", 60], ["중복근", 40]],
    "어시스트 풀업 머신": [["광배근 상부", 60], ["이두근", 40]],
    "어시스트 딥스": [["대흉근 하부", 50], ["삼두근 외측두", 35], ["전면 삼각근", 15]],
  };
  const blendLogs = [
    { date: "2026-12-20", exercise: "케이블 체스트 프레스", weight: 70, reps: 1, done: 1 },
    { date: "2026-12-20", exercise: "트라이셉스 푸시다운", weight: 40, reps: 1, done: 1 },
    { date: "2026-12-20", exercise: "바벨 컬", weight: 100, reps: 5, done: 1 },
    { date: "2026-12-20", exercise: "크런치", weight: 100, reps: 10, done: 1 },
    { date: "2026-12-20", exercise: "어시스트 풀업 머신", weight: 20, reps: 10, done: 1 },
  ];
  const bBlend = estimateBig3(blendLogs, { bodyWeightKg: 75 }, mockTargets, "2026-12-22");
  check("근육군 유사도 다중 블렌딩 및 무관 종목 제외",
    bBlend.bench !== null
    && bBlend.bench.sourceCount === 2
    && bBlend.bench.exercise === "케이블 체스트 프레스"
    && bBlend.bench.contributors[0].weightPct > bBlend.bench.contributors[1].weightPct * 4
    && bBlend.squat === null
    && bBlend.deadlift === null);

  // 어시스트 딥스: 보조 무게(20kg)만큼 차감해 계산해야 하며, 보조 무게 자체를 부하로 쓰면 안 된다
  const assistLogs = [
    { date: "2026-12-20", exercise: "어시스트 딥스", weight: 20, reps: 1, done: 1 },
  ];
  const bAssist = estimateBig3(assistLogs, { bodyWeightKg: 80 }, mockTargets, "2026-12-22");
  // 체중 80 * 0.95 - 20 = 56kg (raw 1RM) -> 보조 무게 20kg보다 반드시 크고 합리적 범위
  check("어시스트 종목은 보조 차감 부하 사용",
    bAssist.bench !== null && bAssist.bench.kg > 50 && bAssist.bench.kg < 110);
}

// 루틴 목표 횟수 파싱 및 주간 볼륨 모드 계산
{
  check("목표 횟수 파싱(범위·단일·빈값)",
    parseRoutineTargetReps("6~8") === 7
    && parseRoutineTargetReps("8-12") === 10
    && parseRoutineTargetReps("10회") === 10
    && parseRoutineTargetReps("") === 0
    && parseRoutineTargetReps("AMRAP") === 0
    && WORKOUT_ROUTINE_STAT_MODES.map((m) => m.label).join("/") === "세트/볼륨");

  const volRoutine = normalizeWorkoutPlan({
    rest: true, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {},
    bodyWeightKg: 70,
    targets: { "1": { "바벨 벤치프레스": "10" }, "3": { "바벨 스쿼트": "10" } },
    weights: { "1": { "바벨 벤치프레스": [60, 60, 60, 60] }, "3": { "바벨 스쿼트": [100, 100, 100, 100] } },
  });
  const stVol = routineWeeklyStats(volRoutine.routines[0], {}, volRoutine.bodyWeightKg);
  const volSumPct = stVol.groups.reduce((s, g) => s + g.volumeSharePct, 0);
  check("루틴 주간 볼륨 모드 비중 합 100%·미입력 종목 집계",
    stVol.totalWeeklyVolume > 0
    && Math.abs(volSumPct - 100) < 0.1
    && stVol.groups.find((g) => g.id === "legs").volumeSharePct > stVol.groups.find((g) => g.id === "chest").volumeSharePct
    && stVol.unweightedCount > 0);
  const dbVolRoutine = normalizeWorkoutPlan({
    rest: true, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {},
    bodyWeightKg: null,
    targets: { "1": { "인클라인 덤벨 프레스": "10" } },
    weights: { "1": { "인클라인 덤벨 프레스": [20, 20, 20] } },
  });
  check("루틴 주간 볼륨 덤벨 한쪽 입력 ×2 합산",
    routineWeeklyStats(dbVolRoutine.routines[0], {}, null).totalCycleVolume === 1200);
}

// 계산 방법 총정리 해라체(~이다/~한다)·기록 카드 개선·루틴 무게 입력 UI
{
  const calcSlice = workoutTabSrc.slice(
    workoutTabSrc.indexOf("function workoutCalcSummaryHtml()"),
    workoutTabSrc.indexOf("function historyTabHtml()"),
  );
  const calcBody = workoutCalcSummaryRows().map(([k, v]) => `${k} ${v}`).join("\n");
  check("계산 방법 총정리 설명 문체(~이다/~한다) 통일 및 WORKOUT_RULES 연동",
    !/합니다|입니다|습니다/.test(calcSlice)
    && !/합니다|입니다|습니다/.test(calcBody)
    && calcBody.includes("코사인 유사도")
    && calcBody.includes("세트/볼륨 토글")
    && calcBody.includes("Brzycki")
    && calcBody.includes("Epley")
    && calcBody.includes("O'Conner")
    && calcBody.includes(`√(부하 ÷ ${WORKOUT_RULES.stimulus.loadRefKg})`));
  check("기록 카드 종목별 총볼륨·세트 칩 UI",
    workoutTabSrc.includes("workout-history-item")
    && workoutTabSrc.includes("workout-history-vol")
    && workoutTabSrc.includes("workout-history-set-chip")
    && workoutTabSrc.includes("총 볼륨")
    && workoutTabSrc.includes("체중 미입력"));
  check("루틴 무게 입력 폼 및 세트/볼륨 토글 UI",
    workoutTabSrc.includes("data-routine-weight")
    && workoutTabSrc.includes("workout-set-routine-weighted")
    && workoutTabSrc.includes("data-workout-routine-stats")
    && workoutTabSrc.includes('dataAttr: "routine-stat-mode"')
    && workoutTabSrc.includes("patchRoutineStatsUi")
    && workoutTabSrc.includes("bindRoutineStats"));
}

// 운동 탭 오늘만 종목 추가(dailyExtra): 루틴 자체를 수정하지 않고 날짜별로 분리
{
  const basePlan = normalizeWorkoutPlan({
    name: "푸시풀하체",
    activeRoutineId: "r-daily",
    routines: [{
      id: "r-daily", name: "푸시풀하체", rest: true, restDows: [1], offset: 0,
      extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {},
      blank: false, cycleDays: 6,
      dayTitles: ["푸시", "풀", "하체", "푸시", "풀", "하체·복근"],
    }],
  });
  const dateA = "2026-12-22";
  const dateB = "2026-12-29";
  const addedOnce = withDailyExtra(basePlan, dateA, (list) => [
    ...list,
    { name: "케이블 크런치", sets: 3, target: "12~15", id: "db:55", muscles: [["상복근", 60], ["하복근", 40]], insertAt: 1 },
    { name: "행잉 레그 레이즈", sets: 2, target: "", id: "custom:daily-1", muscles: [], insertAt: 3 },
    { name: "플랭크", sets: 1, target: "60", id: "custom:daily-2", muscles: [] },
  ]);
  const listA = exercisesOfPlanForDate(WORKOUT_DAYS[0], addedOnce, dateA);
  const listB = exercisesOfPlanForDate(WORKOUT_DAYS[0], addedOnce, dateB);
  const routineOnly = exercisesOfPlan(WORKOUT_DAYS[0], addedOnce.routines[0]);
  const payload = workoutPlanPayload(addedOnce);
  check("오늘만 종목 추가: 해당 날짜에만 삽입되고 루틴·다른 날짜는 그대로",
    listA.length === WORKOUT_DAYS[0].exercises.length + 3
    && listA[1].name === "케이블 크런치" && listA[1].todayOnly === true && listA[1].custom === false
    && listA[3].name === "행잉 레그 레이즈"
    && listA.at(-1).name === "플랭크"
    && listB.length === WORKOUT_DAYS[0].exercises.length
    && routineOnly.length === WORKOUT_DAYS[0].exercises.length
    && !("dailyExtra" in payload.routines[0])
    && Object.keys(payload.routines[0].extra || {}).length === 0
    && Object.keys(payload.routines[0].targets || {}).length === 0
    && Object.keys(payload.routines[0].order || {}).length === 0
    && !isRoutineDraftDirty(basePlan.routines[0], addedOnce.routines[0]));

  // 첫 번째 끼워넣기 항목 삭제 시 뒤 항목의 insertAt이 1 줄어 원래 자리 유지
  const afterRemove = withDailyExtra(addedOnce, dateA, (list) => removeDailyExtraItem(list, "케이블 크런치"));
  const listAfterRemove = exercisesOfPlanForDate(WORKOUT_DAYS[0], afterRemove, dateA);
  check("오늘만 종목 삭제 시 뒤 항목 위치 유지·빈 날짜 정리",
    listAfterRemove[2].name === "행잉 레그 레이즈"
    && listAfterRemove.at(-1).name === "플랭크"
    && Object.keys(withDailyExtra(afterRemove, dateA, () => []).dailyExtra).length === 0);

  // 중복 이름(루틴과 겹침) 스킵, 비DB/별칭 자극 비율 조회, 타깃 부위 포함
  const withDup = withDailyExtra(basePlan, dateA, () => [
    { name: "바벨 벤치프레스", sets: 3, target: "8", id: "db:4", muscles: [["대흉근 중부", 100]] },
    { name: "별칭 복근", sets: 4, target: "15", id: "db:777", muscles: [["상복근", 100]] },
  ]);
  check("오늘만 추가 중복 스킵·자극 비율 및 오늘 타깃 부위 반영",
    exercisesOfPlanForDate(WORKOUT_DAYS[0], withDup, dateA).length === WORKOUT_DAYS[0].exercises.length + 1
    && exerciseMuscles("별칭 복근", withDup, {}, "db:777")[0]?.[0] === "상복근"
    && routineTargetParts(WORKOUT_DAYS[0], withDup, {}, dateA).has("상복근")
    && !routineTargetParts(WORKOUT_DAYS[0], withDup, {}, dateB).has("상복근"));

  // 최대 60일 보관 상한
  const manyDates = {};
  for (let i = 1; i <= 70; i++) {
    const d = `2026-01-${String(((i - 1) % 28) + 1).padStart(2, "0")}`;
    const m = i <= 28 ? "01" : i <= 56 ? "02" : "03";
    manyDates[`2026-${m}-${d.slice(8)}`] = [{ name: "테스트", sets: 1, target: "" }];
  }
  const capped = normalizeDailyExtra(manyDates);
  check("dailyExtra 최대 60일 보관",
    Object.keys(capped).length === 60
    && !("2026-01-01" in capped)
    && "2026-03-14" in capped);

  // 서버 API: 저장·루틴 미수정·생략 시 유지·null 삭제·유효성 검증
  const baseApiPlan = {
    name: "푸시풀하체",
    activeRoutineId: "r-api-daily",
    routines: [{
      id: "r-api-daily", name: "푸시풀하체", rest: true, restDows: [1], offset: 0,
      extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {},
      blank: false, cycleDays: 6,
      dayTitles: ["푸시", "풀", "하체", "푸시", "풀", "하체·복근"],
    }],
    dailyExtra: {
      [todayKst]: [
        { name: "케이블 크런치", sets: 3, target: "12~15", id: "db:55", muscles: [["상복근", 60], ["하복근", 40]], insertAt: 2 },
      ],
    },
  };
  let rd = await call("PUT", "/api/workouts/plan", { ...baseApiPlan, skip_history: true });
  check("서버 dailyExtra 저장 및 루틴 분리",
    rd.status === 200
    && rd.data.plan.dailyExtra?.[todayKst]?.[0]?.name === "케이블 크런치"
    && rd.data.plan.dailyExtra[todayKst][0].insertAt === 2
    && !("dailyExtra" in rd.data.plan.routines[0])
    && Object.keys(rd.data.plan.routines[0].extra || {}).length === 0);

  const { dailyExtra: _omitted, ...withoutDaily } = baseApiPlan;
  rd = await call("PUT", "/api/workouts/plan", withoutDaily);
  check("서버 dailyExtra 생략 시 기존 값 유지",
    rd.status === 200 && rd.data.plan.dailyExtra?.[todayKst]?.[0]?.name === "케이블 크런치");

  rd = await call("GET", "/api/workouts/plan");
  check("서버 dailyExtra 조회 유지",
    rd.status === 200 && rd.data.plan.dailyExtra?.[todayKst]?.[0]?.name === "케이블 크런치");

  rd = await call("PUT", "/api/workouts/plan", { ...baseApiPlan, dailyExtra: { "2026-02-30": [{ name: "x", sets: 1 }] } });
  check("서버 dailyExtra 잘못된 날짜 거부 400", rd.status === 400);

  rd = await call("PUT", "/api/workouts/plan", { ...baseApiPlan, dailyExtra: { [todayKst]: [{ name: "x", sets: 3, insertAt: 99 }] } });
  check("서버 dailyExtra 잘못된 위치 거부 400", rd.status === 400);

  rd = await call("PUT", "/api/workouts/plan", { ...baseApiPlan, dailyExtra: { [todayKst]: [{ name: "중복", sets: 1 }, { name: "중복", sets: 2 }] } });
  check("서버 dailyExtra 중복 종목명 거부 400", rd.status === 400);

  rd = await call("PUT", "/api/workouts/plan", { ...baseApiPlan, dailyExtra: null });
  check("서버 dailyExtra 명시적 null 전체 비우기",
    rd.status === 200 && Object.keys(rd.data.plan.dailyExtra || {}).length === 0);

  // UI 계약: 운동 탭은 오늘만 추가 문구·배지·dailyExtra 경로 사용
  check("운동 탭 오늘만 추가 UI 및 분기",
    workoutTabSrc.includes('+ 오늘만 종목 추가')
    && workoutTabSrc.includes('오늘만 추가')
    && workoutTabSrc.includes('data-today-only="1"')
    && workoutTabSrc.includes('if (isTodayMode)')
    && workoutTabSrc.includes('if (current.todayOnly)')
    && workoutTabSrc.includes('if (btn.dataset.todayOnly === "1")')
    && workoutTabSrc.includes("루틴 자체는 수정되지 않습니다"));
}

// 2번: 밀기/당기기 오늘 이후(>= fromDate)만 적용, 과거 날짜 유지
{
  const basePlan = normalizeWorkoutPlan({
    name: "푸시풀하체", activeRoutineId: "r-shift",
    routines: [{
      id: "r-shift", name: "푸시풀하체", rest: true, restDows: [1], offset: 0,
      extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {},
    }],
  });
  // 기본: 12-22 화 DAY1, 12-23 수 DAY2, 12-24 목 DAY3, 12-25 금 DAY4, 12-26 토 DAY5
  const shifted = workoutPlanWithShiftFrom(basePlan, 1, "2026-12-25");
  check("밀기(+1) 적용 시 어제까지는 고정·오늘 이후만 이동",
    workoutRoutineForDate("2026-12-22", shifted)?.day === 1
    && workoutRoutineForDate("2026-12-23", shifted)?.day === 2
    && workoutRoutineForDate("2026-12-24", shifted)?.day === 3
    && workoutRoutineForDate("2026-12-25", shifted)?.day === 3
    && workoutRoutineForDate("2026-12-26", shifted)?.day === 4
    && effectiveOffsetAt("2026-12-24", shifted) === 0
    && effectiveOffsetAt("2026-12-25", shifted) === 1);
  // 같은 날 밀기(+1) 후 당기기(-1) 하면 0으로 상쇄 정리
  const cancelled = workoutPlanWithShiftFrom(shifted, -1, "2026-12-25");
  check("같은 날 밀기·당기기 상쇄 정리",
    cancelled.shiftHistory.length === 0
    && workoutRoutineForDate("2026-12-25", cancelled)?.day === 4);
  // 여러 날 누적 이력
  const multi = workoutPlanWithShiftFrom(shifted, -2, "2026-12-26");
  check("날짜별 shiftHistory 누적 계산",
    effectiveOffsetAt("2026-12-24", multi) === 0
    && effectiveOffsetAt("2026-12-25", multi) === 1
    && effectiveOffsetAt("2026-12-26", multi) === -1);
  // 서버 API 저장·조회·검증
  let rs = await call("PUT", "/api/workouts/plan", {
    name: "푸시풀하체", activeRoutineId: "r-shift",
    routines: [{
      id: "r-shift", name: "푸시풀하체", rest: true, restDows: [1], offset: 0,
      shiftHistory: [{ from: "2026-12-25", delta: 1 }, { from: "2026-12-25", delta: 1 }, { from: "2026-12-26", delta: -1 }],
    }],
  });
  check("서버 shiftHistory 저장·같은 날짜 병합",
    rs.status === 200
    && rs.data.plan.routines[0].shiftHistory.length === 2
    && rs.data.plan.routines[0].shiftHistory[0].delta === 2
    && rs.data.plan.routines[0].shiftHistory[1].delta === -1);
  rs = await call("PUT", "/api/workouts/plan", {
    name: "푸시풀하체", activeRoutineId: "r-shift",
    routines: [{
      id: "r-shift", name: "푸시풀하체", rest: true, restDows: [1], offset: 0,
      shiftHistory: [{ from: "2026-02-30", delta: 1 }],
    }],
  });
  check("서버 shiftHistory 잘못된 날짜 400", rs.status === 400);
}

// 3번: 기록 탭 주요 부위 필터 + 투명 PNG 공유 SVG(연속 운동주·세트별 상세·총볼륨·e1RM)
{
  const pushDay = [
    { exercise: "바벨 벤치프레스", exercise_id: "routine:바벨 벤치프레스", set_no: 1, weight: 80, reps: 10, done: 1, to_failure: 1 },
    { exercise: "바벨 벤치프레스", exercise_id: "routine:바벨 벤치프레스", set_no: 2, weight: 85, reps: 5, done: 1, to_failure: 0 },
    { exercise: "덤벨 레터럴 레이즈", exercise_id: "routine:덤벨 레터럴 레이즈", set_no: 1, weight: 10, reps: 15, done: 1, to_failure: 0 },
    { exercise: "푸시업", exercise_id: "db:35", set_no: 1, weight: null, reps: 20, done: 1, to_failure: 1 },
  ];
  const topParts = workoutHistoryTopParts(pushDay, null, {});
  const stim = workoutDayStimulatedParts(pushDay, null, {});
  const shareExs = buildWorkoutShareExercises([
    { name: "바벨 벤치프레스", sets: pushDay.slice(0, 2) },
    { name: "덤벨 레터럴 레이즈", sets: [pushDay[2]] },
    { name: "푸시업", sets: [pushDay[3]] },
  ], 75);
  const lightSvg = buildWorkoutShareSvg({
    date: "2026-12-25", partSummary: "가슴 47% · 어깨 35%",
    volumeNumber: "4,800", volumeUnit: "kg", doneSets: 4, streakWeeks: 6,
    exercises: shareExs, stimulated: stim, theme: "light",
  });
  const darkSvg = buildWorkoutShareSvg({
    date: "2026-12-25", partSummary: "가슴 47% · 어깨 35%",
    volumeNumber: "4,800", volumeUnit: "kg", doneSets: 4, streakWeeks: 6,
    exercises: shareExs, stimulated: stim, theme: "dark",
  });
  const manyExs = Array.from({ length: 7 }, (_, i) => ({
    name: `종목 테스트 ${i + 1}`,
    setLabels: ["1세트 60kg × 10회", "2세트 60kg × 10회", "3세트 60kg × 10회", "4세트 60kg × 10회"],
    volumeText: "총볼륨 2,400kg",
    e1rm: 80,
  }));
  const tallSvg = buildWorkoutShareSvg({
    date: "2026-12-25", partSummary: "가슴 47% · 어깨 35%",
    volumeNumber: "16,800", volumeUnit: "kg", doneSets: 28, streakWeeks: 6,
    exercises: manyExs, stimulated: stim, theme: "light",
  });
  const tallH = Number(tallSvg.match(/\bheight="(\d+)"/)?.[1] || 0);
  check("기록 주요 부위 추출·공유 종목 변환(세트별·총볼륨·e1RM·실패 제외)",
    topParts.map((p) => p.id).includes("chest")
    && topParts.map((p) => p.id).includes("shoulders")
    && !topParts.map((p) => p.id).includes("legs")
    && stim.get("측면 삼각근") > 0 && stim.get("대흉근 중부") > 0
    && shareExs.length === 3
    && shareExs[0].volumeText === "총볼륨 1,225kg"
    && shareExs[0].e1rm === 107 // 80×10 Epley 106.67 > 85×5 Brzycki 95.63
    && shareExs[0].setLabels.join("|") === "1세트 80kg × 10회|2세트 85kg × 5회"
    && shareExs[1].e1rm === 28 // 덤벨 한쪽 10 -> 양손 20×15 O'Conner = 27.5 -> 28
    && shareExs[2].e1rm === null // 맨몸 푸시업 e1RM 제외
    && shareExs[2].volumeText === "총볼륨 960kg");
  check("투명 공유 SVG(워터마크·종목·실패 제거, 연속 운동주·세트 상세·동적 높이)",
    lightSvg.startsWith("<svg") && !lightSvg.includes("<rect")
    && !lightSvg.includes("KDJ LIGHTHOUSE")
    && !lightSvg.includes("종목")
    && !lightSvg.includes("실패")
    && lightSvg.includes('fill="#ffffff"') && lightSvg.includes('fill="#fc4c02"')
    && lightSvg.includes("4,800") && lightSvg.includes("연속 운동주") && lightSvg.includes("주째")
    && lightSvg.includes("바벨 벤치프레스")
    && lightSvg.includes("1세트 80kg × 10회")
    && lightSvg.includes("총볼륨 1,225kg · e1RM 107kg")
    && lightSvg.includes("총볼륨 960kg") && !lightSvg.includes("총볼륨 960kg · e1RM")
    && darkSvg.includes('fill="#111111"')
    && tallH > 1350);
  check("기록 탭 주요부위 필터·공유 버튼·투명 모달 UI",
    workoutTabSrc.includes('name: "workout-history-group"')
    && workoutTabSrc.includes("data-workout-history-share")
    && workoutTabSrc.includes("openWorkoutShareModal")
    && workoutShareSrc.includes("data-workout-share-copy")
    && workoutShareSrc.includes("data-workout-share-download")
    && workoutShareSrc.includes("data-workout-share-theme")
    && styleCss.includes(".workout-share-stage.theme-light")
    && styleCss.includes(".workout-share-stage.theme-dark"));
}

// 4번: 루틴 DAY 수(기본 2·최소 2·최대 7, 기존 6 유지 및 임의 DAY 삭제)
{
  const blank = emptyWorkoutRoutineFields();
  check("새 빈 루틴 기본 2일(최소 2·최대 7)",
    MIN_WORKOUT_CYCLE_DAYS === 2 && MAX_WORKOUT_CYCLE_DAYS === 7
    && blank.cycleDays === 2 && blank.dayTitles.length === 2
    && workoutDaysOf(blank).length === 2);
  let cur = blank;
  for (let i = 0; i < 10; i++) cur = routineDraftWithAddedDay(cur);
  check("DAY 추가 최대 7일 상한", cur.cycleDays === 7 && workoutDaysOf(cur).length === 7
    && workoutDaysOf(cur)[6].day === 7 && workoutDaysOf(cur)[6].title === "DAY 7");
  // 임의 DAY 삭제 시 뒤 DAY 데이터(extra/targets/weights/order/dayTitles) 앞으로 당김
  const withData = {
    ...blank, cycleDays: 4, dayTitles: ["A", "B", "C", "D"],
    extra: {
      "1": [{ name: "종목1", sets: 3, target: "10", id: "custom:1", muscles: [] }],
      "2": [{ name: "종목2", sets: 3, target: "10", id: "custom:2", muscles: [] }],
      "3": [{ name: "종목3", sets: 4, target: "8", id: "custom:3", muscles: [] }],
      "4": [{ name: "종목4", sets: 2, target: "12", id: "custom:4", muscles: [] }],
    },
    targets: { "1": { "종목1": "10" }, "2": { "종목2": "10" }, "3": { "종목3": "8" }, "4": { "종목4": "12" } },
    weights: { "3": { "종목3": [50, 50] } },
    order: { "3": ["종목3"] },
  };
  const afterDel2 = routineDraftWithDeletedDay(withData, 2);
  check("DAY 2 삭제 시 DAY 3·4가 DAY 2·3으로 당겨짐",
    afterDel2.cycleDays === 3
    && afterDel2.dayTitles.join("/") === "A/C/D"
    && afterDel2.extra["1"][0].name === "종목1"
    && afterDel2.extra["2"][0].name === "종목3"
    && afterDel2.extra["3"][0].name === "종목4"
    && afterDel2.weights["2"]["종목3"][0] === 50
    && !afterDel2.extra["4"]);
  // 최소 2일 미만 삭제 차단
  const atTwo = routineDraftWithDeletedDay(afterDel2, 1);
  const blocked = routineDraftWithDeletedDay(atTwo, 1);
  check("최소 2일 유지(더 이상 삭제 불가)", atTwo.cycleDays === 2 && blocked.cycleDays === 2);
  // 기존 기본 6일 루틴(blank: false)에서 DAY 1 삭제해도 남은 DAY 2(풀) 종목이 새 DAY 1에 그대로 유지
  const std6 = normalizeWorkoutPlan({ rest: true, restDows: [1], offset: 0 }).routines[0];
  const stdAfterDel1 = routineDraftWithDeletedDay(std6, 1);
  check("기존 6일 루틴 DAY 1 삭제 시 DAY 2(풀) 종목 유지·2일까지 축소 가능",
    std6.cycleDays === 6
    && stdAfterDel1.cycleDays === 5
    && stdAfterDel1.dayTitles[0] === "풀"
    && exercisesOfPlan(workoutDaysOf(stdAfterDel1)[0], stdAfterDel1)[0].name === "풀업"
    && workoutTabSrc.includes("data-routine-day-add")
    && workoutTabSrc.includes("data-routine-day-delete"));
}

// 최적화·리팩토링 검증: 날짜 유효성, 동일 값 PUT no-op 생략, 프런트 캐시·지연 렌더
{
  const badDate = await call("GET", "/api/workouts?from=2026-02-30&to=2026-03-01");
  check("GET /api/workouts 존재하지 않는 날짜(2026-02-30) 400 거부", badDate.status === 400);

  const histCount = () => sqlite.prepare("SELECT COUNT(*) AS c FROM history WHERE entity = 'workout_logs'").get().c;
  const noopBody = { date: todayKst, exercise: "덤벨 숄더프레스", exercise_id: "custom:noop_test", set_no: 9, weight: 20, reps: 10, done: 1, to_failure: 0 };
  const first = await call("PUT", "/api/workouts", noopBody);
  const afterFirstHist = histCount();
  const second = await call("PUT", "/api/workouts", noopBody);
  const afterSecondHist = histCount();
  const third = await call("PUT", "/api/workouts", { ...noopBody, reps: 9 });
  check("PUT /api/workouts 동일 값 재전송 시 DB 쓰기·변경 이력 생략(unchanged: true)",
    first.status === 200
    && second.status === 200 && second.data?.unchanged === true
    && afterSecondHist === afterFirstHist
    && third.status === 200 && !third.data?.unchanged && third.data?.item?.reps === 9
    && histCount() === afterSecondHist + 1);
}

// NULL exercise_id 기존 행 갱신 + workout_plan 동시성 충돌(409) (p0_fixes·audit_fixes 병합)
{
  const kstToday = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  sqlite.prepare(
    `INSERT INTO workout_logs (user_id, date, exercise, exercise_id, set_no, weight, reps, to_failure, done, created_at, updated_at)
     VALUES (1, ?, '벤치프레스', NULL, 1, 60, 10, 0, 1, ?, ?)`
  ).run(kstToday, kstToday + "T00:00:00Z", kstToday + "T00:00:00Z");
  const upRes = await call("PUT", "/api/workouts", {
    date: kstToday, exercise: "벤치프레스", exercise_id: "db:10", set_no: 1, weight: 65, reps: 10, done: true,
  });
  check("PUT /api/workouts 기존 NULL exercise_id 행을 200으로 갱신",
    upRes.status === 200 && upRes.data?.item?.weight === 65 && upRes.data?.item?.exercise_id === "db:10",
    JSON.stringify(upRes.data));

  const wDomainSrc = readFileSync(new URL("../src/worker/domains/workouts.js", import.meta.url), "utf8");
  check("workout_plan WHERE value IS ? 낙관적 잠금 및 409",
    wDomainSrc.includes("WHERE user_id = ? AND key = 'workout_plan' AND value IS ?")
    && wDomainSrc.includes('code: "version_conflict"'));
  check("workout_logs 신규 INSERT에서 ON CONFLICT(id) DO UPDATE 제거",
    !wDomainSrc.includes("ON CONFLICT(id) DO UPDATE"));

  const basePlan = { rest: true, restDows: [0], offset: 0, extra: {}, sets: {}, name: "기본" };
  const init = await call("PUT", "/api/workouts/plan", basePlan);
  check("workout_plan 초기 저장 200", init.status === 200);
  let mutatedOnce = false;
  const raceEnv = {
    ...env,
    DB: {
      prepare(sql) {
        const stmt = env.DB.prepare(sql);
        if (sql.includes("SELECT key, value FROM settings WHERE user_id = ? AND key = 'workout_plan'")) {
          const wrap = (s) => ({
            bind: (...args) => wrap(s.bind(...args)),
            async all() {
              const res = await s.all();
              if (!mutatedOnce) {
                mutatedOnce = true;
                sqlite.prepare("UPDATE settings SET value = ? WHERE user_id = 1 AND key = 'workout_plan'")
                  .run(JSON.stringify({ ...init.data.plan, name: "다른탭수정" }));
              }
              return res;
            },
            first: () => s.first(),
            run: () => s.run(),
          });
          return wrap(stmt);
        }
        return stmt;
      },
      batch: env.DB.batch ? (stmts) => env.DB.batch(stmts) : undefined,
    },
  };
  const rConflict = await worker.fetch(new Request(HOST + "/api/workouts/plan", {
    method: "PUT",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ ...basePlan, name: "충돌시도" }),
  }), raceEnv, {});
  const cData = await rConflict.json().catch(() => null);
  check("workout_plan 실제 동시 수정 409 충돌",
    rConflict.status === 409 && cData?.code === "version_conflict",
    JSON.stringify({ status: rConflict.status, data: cData }));
}

finish();
