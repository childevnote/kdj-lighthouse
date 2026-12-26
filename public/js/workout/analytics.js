// 운동 피로도·자극 비율·3대 예측·주간 볼륨·연속 운동주 분석 엔진 (views/workout.js에서 SRP 분리)
import { todayIso, addDaysIso } from "../core.js";
import {
  WORKOUT_RULES, BODY_SHAPE_GROUPS, FATIGUE_TYPE_I, fatigueRecoveryOf,
  bodyweightLoadFactor, isAssistedExercise, isBodyweightExercise, isDumbbellExercise,
  isSingleDumbbellExercise, isDualDumbbellExercise, dumbbellMultiplier, workoutSetLoad,
  workoutSetVolume, workoutSetEffectiveIntensity, workoutSetRepFactor, workoutSetLoadFactor,
  workoutSetStimulus, estimateSet1RM, isMeaningful1RMExercise, estimateExerciseE1RM,
} from "../workout-rules.js";
import {
  WORKOUT_DAYS, DEFAULT_WORKOUT_PLAN, normalizeWorkoutPlan, workoutDaysOf,
  workoutRoutineForDate, workoutRestDows, exercisesOfPlan, exercisesOfPlanForDate, mod,
} from "./model.js";

export const muscleText = (muscles) =>
  (muscles || []).map(([part, pct]) => `${part} ${pct}%`).join(" · ");

// 부위별 피로도 모델 (근거: IUSCA 근비대 포지션 스탠드 Schoenfeld et al. 2021 —
// 볼륨·실패지점 근접도·종목 자극/피로 균형; RP Israetel SFR·볼륨 랜드마크
// MV/MEV/MAV/MRV — 부위별 주간 유효세트 기준; Schoenfeld, Science and
// Development of Muscle Hypertrophy — 기계적 장력 대 대사 스트레스·근손상·
// 신경근 피로; ACSM/NSCA 가이드라인 — 부하·볼륨·회복 주기)
// 유효세트 = 완료 세트 × 부위 자극 비율 × 강도계수(실패지점 1.25, 그 외 1.0)
//   × 횟수계수(10회 기준, 0.7~1.3으로 제한 — 무게는 개인 1RM을 모르므로
//   절대 볼륨 대신 횟수 구간으로 강도를 근사한다)
// 잔여 피로 = Σ 유효세트 × exp(-경과일/τ_부위)
// τ_부위(일) = (2.8 - 1.8 × 지근(Type I) 비율) × 손상 민감도 보정.
// 지근 비율이 높은 근육일수록 미토콘드리아·모세혈관 밀도가 높아 피로 저항과
// 산화적 회복이 빠르다는 생리학(Schiaffino & Reggiani 2011, Physiol Rev)을
// 시간상수에 반영한다. 부위별 지근 비율은 Johnson et al. 1973(J Neurol Sci,
// 36개 근육 분포)과 이를 종합한 리뷰(예: erector spinae Type I 약 61%,
// soleus 약 81%, triceps 약 36%, rectus femoris 약 38%, tibialis anterior
// 약 74%)의 대표값을 쓰고, 직접 측정값이 없는 세부 부위는 같은 근육·기능군의
// 값으로 보간한 추정치다. 개인차가 커서 절대값이 아니라 부위 간 상대 속도로만
// 해석한다. 손상 민감도 보정은 Chen et al. 2011(Eur J Appl Physiol: 팔 근육 >
// 무릎 굴곡근 > 무릎 신전근 순으로 손상 지표 변화가 큼)과 Jamurtas et al.
// 2005(팔꿈치 굴곡근이 무릎 신전근보다 회복 느림)를 반영해 팔·햄스트링 1.15,
// 척추기립근 1.20(축성 부하 누적), 가슴·광배·대둔근 1.05, 대퇴사두 0.95,
// 가자미근·전경골근 0.90(일상 보행 부하 적응)으로 둔다. 문헌에 부위별 회복
// 반감기를 직접 측정한 표는 없으므로, 위 두 근거를 결합한 모델 추정치임을
// 화면에도 명시한다.
// 피로도% = min(100, 잔여 유효세트 / 8 × 100)
//   (8유효세트 잔여 = 주간 MRV 하단 수준의 피로가 한 번에 쌓인 상태로 본다)
// 세부 근육 부위 (앞면/뒷면 대분류 → 세부 부위)
export const FATIGUE_FRONT_GROUPS = [
  ["어깨", ["전면 삼각근", "측면 삼각근"]],
  ["가슴", ["대흉근 상부", "대흉근 중부", "대흉근 하부"]],
  ["팔", ["이두근", "상완근"]],
  ["전완", ["전완 굴곡근", "전완 신전근"]],
  ["복부", ["상복근", "중복근", "하복근"]],
  ["옆구리", ["외복사근", "내복사근"]],
  ["허벅지", ["대퇴직근", "외측광근", "내측광근"]],
  ["허벅지 안쪽", ["박근", "장내전근"]],
  ["고관절", ["장요근", "대퇴근막장근"]],
  ["종아리", ["전경골근", "장지신근"]],
];
export const FATIGUE_BACK_GROUPS = [
  ["목", ["승모근 상부"]],
  ["어깨", ["후면 삼각근"]],
  ["등 상부", ["승모근 중부", "승모근 하부"]],
  ["등", ["광배근 상부", "광배근 하부"]],
  ["등 안쪽", ["능형근"]],
  ["등 측면", ["대원근", "소원근"]],
  ["팔", ["삼두근 장두", "삼두근 외측두", "삼두근 내측두"]],
  ["전완", ["전완 신전근"]],
  ["허리", ["척추기립근"]],
  ["엉덩이", ["대둔근", "중둔근"]],
  ["허벅지 뒤쪽", ["대퇴이두근", "반건양근", "반막양근"]],
  ["종아리", ["비복근 내측두", "비복근 외측두", "가자미근"]],
];
const FATIGUE_PARTS = [...new Set([...FATIGUE_FRONT_GROUPS, ...FATIGUE_BACK_GROUPS]
  .flatMap(([, parts]) => parts))];
// 세부 부위별 지근 비율·손상 민감도·회복 시간상수 τ는 ../workout-rules.js (WORKOUT_RULES.fatigue)에서 관리한다.
// 구 대분류 자극(추가 종목·기존 저장분)은 세부 부위로 나눠 매핑한다 (합계 100%).
const COARSE_PART_SPLIT = {
  "가슴": [["대흉근 상부", 25], ["대흉근 중부", 50], ["대흉근 하부", 25]],
  "어깨": [["전면 삼각근", 50], ["측면 삼각근", 50]],
  "후면어깨": [["후면 삼각근", 100]], "회전근개": [["후면 삼각근", 100]],
  "삼두": [["삼두근 장두", 40], ["삼두근 외측두", 35], ["삼두근 내측두", 25]],
  "이두": [["이두근", 80], ["상완근", 20]],
  "전완": [["전완 굴곡근", 50], ["전완 신전근", 50]],
  "상완요골근": [["전완 굴곡근", 100]],
  "복근": [["상복근", 30], ["중복근", 40], ["하복근", 30]],
  "코어": [["상복근", 25], ["중복근", 30], ["하복근", 25], ["척추기립근", 20]],
  "고관절굴근": [["장요근", 100]],
  "광배": [["광배근 상부", 50], ["광배근 하부", 50]],
  "상부등": [["승모근 중부", 30], ["승모근 하부", 20], ["능형근", 25], ["대원근", 15], ["소원근", 10]],
  "등": [["광배근 상부", 25], ["광배근 하부", 25], ["척추기립근", 30], ["승모근 중부", 10], ["능형근", 10]],
  "승모": [["승모근 상부", 50], ["승모근 중부", 30], ["승모근 하부", 20]],
  "대퇴사두": [["대퇴직근", 40], ["외측광근", 35], ["내측광근", 25]],
  "둔근": [["대둔근", 80], ["중둔근", 20]],
  "햄스트링": [["대퇴이두근", 50], ["반건양근", 25], ["반막양근", 25]],
  "종아리": [["비복근 내측두", 30], ["비복근 외측두", 30], ["가자미근", 40]],
  // 종목 타깃 비율 DB(exercise_muscle_targets)의 근육 표기 -> 세부 부위.
  // 표기만 다른 같은 근육은 1:1, 대분류·복합 표기는 세부 부위로 나눈다.
  "가슴 상부(대흉근)": [["대흉근 상부", 100]],
  "가슴 중부(대흉근)": [["대흉근 중부", 100]],
  "가슴 하부(대흉근)": [["대흉근 하부", 100]],
  "가슴(보조)": [["대흉근 상부", 25], ["대흉근 중부", 50], ["대흉근 하부", 25]],
  "가슴·삼두근": [["대흉근 상부", 15], ["대흉근 중부", 25], ["대흉근 하부", 10],
    ["삼두근 장두", 20], ["삼두근 외측두", 18], ["삼두근 내측두", 12]],
  "광배근": [["광배근 상부", 50], ["광배근 하부", 50]],
  "광배근·등": [["광배근 상부", 25], ["광배근 하부", 25], ["척추기립근", 25],
    ["승모근 중부", 10], ["능형근", 15]],
  "내전근": [["장내전근", 70], ["박근", 30]],
  "내전근(장·단·대내전근)": [["장내전근", 70], ["박근", 30]],
  "대둔근·하지 안정근": [["대둔근", 80], ["중둔근", 20]],
  "대퇴근막장근(보조)": [["대퇴근막장근", 100]],
  "대퇴사두근": [["대퇴직근", 40], ["외측광근", 35], ["내측광근", 25]],
  "대퇴사두근(대퇴직근·외측광근·내측광근)":
    [["대퇴직근", 40], ["외측광근", 35], ["내측광근", 25]],
  "대퇴사두근·둔근": [["대퇴직근", 20], ["외측광근", 18], ["내측광근", 12],
    ["대둔근", 40], ["중둔근", 10]],
  "둔근·햄스트링": [["대둔근", 40], ["중둔근", 10], ["대퇴이두근", 25],
    ["반건양근", 13], ["반막양근", 12]],
  "복부 안정근": [["상복근", 20], ["중복근", 25], ["하복근", 20],
    ["외복사근", 18], ["내복사근", 17]],
  "복직근": [["상복근", 30], ["중복근", 40], ["하복근", 30]],
  "복직근 상부": [["상복근", 100]],
  "복직근 하부": [["하복근", 100]],
  "복직근(안정화)": [["상복근", 30], ["중복근", 40], ["하복근", 30]],
  "비복근": [["비복근 내측두", 50], ["비복근 외측두", 50]],
  "비복근·가자미근": [["비복근 내측두", 25], ["비복근 외측두", 25], ["가자미근", 50]],
  "삼각근": [["전면 삼각근", 34], ["측면 삼각근", 33], ["후면 삼각근", 33]],
  "삼두근": [["삼두근 장두", 40], ["삼두근 외측두", 35], ["삼두근 내측두", 25]],
  "삼두근 장두(보조)": [["삼두근 장두", 100]],
  "상부 승모근": [["승모근 상부", 100]],
  "상완근(보조)": [["상완근", 100]],
  "승모근·광배근(등 안정화)": [["승모근 상부", 20], ["승모근 중부", 15],
    ["승모근 하부", 10], ["광배근 상부", 30], ["광배근 하부", 25]],
  "외복사근(보조)": [["외복사근", 100]],
  "외복사근·내복사근": [["외복사근", 50], ["내복사근", 50]],
  "이두근(보조)": [["이두근", 100]],
  "이두근(안정화)": [["이두근", 100]],
  "이두근·상완근": [["이두근", 70], ["상완근", 30]],
  "전경골근(안정화)": [["전경골근", 100]],
  "전완 굴곡근·그립": [["전완 굴곡근", 100]],
  "전완 굴곡근·그립근": [["전완 굴곡근", 100]],
  "전완근": [["전완 굴곡근", 50], ["전완 신전근", 50]],
  "전완근(그립)": [["전완 굴곡근", 100]],
  "전완근(보조)": [["전완 굴곡근", 50], ["전완 신전근", 50]],
  "중부 승모근": [["승모근 중부", 100]],
  "척추기립근(안정화)": [["척추기립근", 100]],
  "하부 승모근": [["승모근 하부", 100]],
  "햄스트링(대퇴이두근·반건양근·반막양근)":
    [["대퇴이두근", 50], ["반건양근", 25], ["반막양근", 25]],
};
// 세부 부위 목록에 대응 근육이 없어 피로도에 반영하지 못하는 DB 표기.
// (견갑거근·극상근·외회전근·소둔근·복횡근/복부 심부·대내전근은 목록에 없음)
export const MUSCLE_UNMAPPED = new Set([
  "견갑거근", "극상근(회전근개)", "외회전근(회전근개)", "소둔근",
  "복부 심부 안정근", "복횡근·복부 심부 안정근", "내전근(대내전근)",
]);
export const expandMuscleParts = (muscles) => (muscles || []).flatMap(([part, pct]) =>
  MUSCLE_UNMAPPED.has(part) ? []
    : COARSE_PART_SPLIT[part]
      ? COARSE_PART_SPLIT[part].map(([sub, share]) => [sub, pct * share / 100])
      : [[part, pct]]);
// 종목 탭 큰 부위 선택(라디오): 세부 부위를 큰 부위로 묶는다.
// 종목의 큰 부위 비중은 세부 부위 자극 비율을 합산한 값이며,
// 비중이 15% 이상인 종목만 그 부위 목록에 넣는다 (보조 자극만 있는 종목 제외).
export const WORKOUT_MUSCLE_GROUPS = [
  { id: "all", label: "전체", parts: [] },
  { id: "chest", label: "가슴", parts: ["대흉근 상부", "대흉근 중부", "대흉근 하부"] },
  { id: "back", label: "등", parts: ["승모근 상부", "승모근 중부", "승모근 하부",
    "광배근 상부", "광배근 하부", "능형근", "대원근", "소원근", "척추기립근"] },
  { id: "shoulders", label: "어깨", parts: ["전면 삼각근", "측면 삼각근", "후면 삼각근"] },
  { id: "arms", label: "팔", parts: ["이두근", "상완근",
    "삼두근 장두", "삼두근 외측두", "삼두근 내측두"] },
  { id: "legs", label: "하체", parts: ["대퇴직근", "외측광근", "내측광근", "박근",
    "장내전근", "장요근", "대퇴근막장근", "대둔근", "중둔근",
    "대퇴이두근", "반건양근", "반막양근"] },
  { id: "abs", label: "복근", parts: ["상복근", "중복근", "하복근", "외복사근", "내복사근"] },
  { id: "forearms", label: "전완", parts: ["전완 굴곡근", "전완 신전근"] },
  { id: "calves", label: "종아리", parts: ["전경골근", "장지신근",
    "비복근 내측두", "비복근 외측두", "가자미근"] },
];
export const WORKOUT_GROUP_MIN_SHARE = 15;
export const GROUP_BY_ID = new Map(WORKOUT_MUSCLE_GROUPS.map((g) => [g.id, g]));
const GROUP_PARTS_SET = new Map(WORKOUT_MUSCLE_GROUPS.map((g) => [g.id, new Set(g.parts)]));
const PART_TO_GROUP = new Map();
for (const g of WORKOUT_MUSCLE_GROUPS) {
  for (const part of g.parts) PART_TO_GROUP.set(part, g);
}
const ROUTINE_DEFAULT_MUSCLES = new Map();
for (const d of WORKOUT_DAYS) {
  for (const e of d.exercises) {
    if (!ROUTINE_DEFAULT_MUSCLES.has(e.name)) ROUTINE_DEFAULT_MUSCLES.set(e.name, e.muscles);
  }
}
export function exerciseGroupShare(muscles, groupId) {
  if (groupId === "all") return 100;
  const parts = GROUP_PARTS_SET.get(groupId);
  if (!parts) return 100;
  let total = 0;
  for (const [part, pct] of expandMuscleParts(muscles)) {
    if (parts.has(part)) total += pct;
  }
  return total;
}
export const muscleGroupOfPart = (part) => PART_TO_GROUP.get(part)?.id || null;
// 기록 탭 날짜별 주요 부위(상위 3개, 5% 이상): 완료 세트의 자극 총량 기준(필터·요약·공유 카드 공통 정본).
// 완료 세트가 하나도 없는 날짜는 기록된 세트로 폴백한다.
export function workoutHistoryTopParts(logRows, planArg, targets) {
  const recorded = (logRows || []).filter((l) => isWorkoutSetRecorded(l));
  const doneOnly = recorded.filter((l) => l.done);
  const pool = doneOnly.length ? doneOnly : recorded;
  const totals = new Map();
  let mapped = 0;
  for (const l of pool) {
    const stim = workoutSetStimulus(l, planArg?.bodyWeightKg);
    for (const [part, pct] of expandMuscleParts(
      exerciseMuscles(l.exercise, planArg, targets, l.exercise_id))) {
      const group = PART_TO_GROUP.get(part);
      if (!group) continue;
      const val = (pct / 100) * stim;
      totals.set(group.id, (totals.get(group.id) || 0) + val);
      mapped += val;
    }
  }
  if (!mapped) return [];
  const ranked = [...totals.entries()]
    .map(([id, value]) => ({
      id,
      label: GROUP_BY_ID.get(id)?.label || id,
      share: value / mapped * 100,
    }))
    .sort((a, b) => b.share - a.share);
  const { minSharePct, maxCount } = WORKOUT_RULES.historyTopParts;
  return ranked.filter((r, i) => i === 0 || r.share >= minSharePct).slice(0, maxCount);
}
export function formatHistoryTopParts(shown) {
  if (!shown?.length) return "부위 정보 없음";
  return shown.map((r) => `${r.label} ${Math.round(r.share)}%`).join(" · ");
}
export function workoutHistoryPartSummary(logRows, planArg, targets) {
  return formatHistoryTopParts(workoutHistoryTopParts(logRows, planArg, targets));
}
// 공유 카드 미니 신체도용: 그날 자극받은 세부 근육별 상대 자극 총량(0~1)을 계산한다.
export function workoutDayStimulatedParts(logRows, planArg, targets) {
  const recorded = (logRows || []).filter((l) => isWorkoutSetRecorded(l));
  const doneOnly = recorded.filter((l) => l.done);
  const pool = doneOnly.length ? doneOnly : recorded;
  const totals = new Map();
  for (const l of pool) {
    const stim = workoutSetStimulus(l, planArg?.bodyWeightKg);
    for (const [part, pct] of expandMuscleParts(
      exerciseMuscles(l.exercise, planArg, targets, l.exercise_id))) {
      totals.set(part, (totals.get(part) || 0) + (pct / 100) * stim);
    }
  }
  const maxVal = Math.max(0, ...totals.values());
  const out = new Map();
  if (maxVal <= 0) return out;
  for (const [part, v] of totals.entries()) out.set(part, Math.min(1, v / maxVal));
  return out;
}

// 자극 비율 정본은 D1 exercise_muscle_targets (API /api/workouts/targets).
// targets: { 종목명: [[근육, %], ...] } (별칭은 서버가 종목명으로 함께 내려준다)
// 기록은 종목명 문자열이 아니라 고정 ID로 연결한다: DB 종목은 db:<targets.id>,
// DB에 없는 종목은 추가·교체 시 발급해 plan에 저장한 custom:<uuid>.
// DB에 없는 종목(custom:)은 자극 비율을 비워 피로도 계산에서 제외한다
// (원래 종목 비율을 물려받지 않는다). 루틴 기본 종목만 DB 조회 실패 시
// 하드코딩 비율로 폴백한다 (routine:).
export function exerciseMuscles(name, planArg, targets, exerciseId) {
  if (exerciseId?.startsWith("custom:")) return [];
  if (targets?.[name]?.length) return targets[name];
  if (exerciseId?.startsWith("db:")) {
    // 표시명이 DB명·별칭과 다른 추가 종목(예: 클로즈 그립 시티드 로우)은
    // plan extra/replace/dailyExtra에 저장한 자극 비율을 쓴다.
    const pools = [
      ...Object.values(planArg?.extra || {}).flatMap((l) => (Array.isArray(l) ? l : [])),
      ...Object.values(planArg?.replace || {}).flatMap((m) => Object.values(m || {})),
      ...Object.values(planArg?.dailyExtra || {}).flatMap((l) => (Array.isArray(l) ? l : [])),
      ...((planArg?.routines || []).flatMap((r) => [
        ...Object.values(r?.extra || {}).flatMap((l) => (Array.isArray(l) ? l : [])),
        ...Object.values(r?.replace || {}).flatMap((m) => Object.values(m || {})),
      ])),
    ];
    const found = pools.find((e) => e?.id === exerciseId && e?.muscles?.length)
      || pools.find((e) => e?.name === name && e?.muscles?.length);
    return found?.muscles || [];
  }
  if (!exerciseId || exerciseId.startsWith("routine:")) {
    return ROUTINE_DEFAULT_MUSCLES.get(name) || [];
  }
  return [];
}
// 횟수가 0이거나 비어 있는 세트는 기록이 아니다 (저장·계산·표시 전부 제외)
export const isWorkoutSetRecorded = (l) => Number(l?.reps) > 0;
export function muscleFatigue(logRows, planArg, asOfDate, targets) {
  const { windowDays, fullEffectiveSets } = WORKOUT_RULES.fatigue;
  const asOfMs = Date.parse(asOfDate + "T00:00:00Z");
  const acc = new Map(FATIGUE_PARTS.map((part) => [part, { part, residual: 0, lastDate: null }]));
  for (const l of logRows || []) {
    if (!l.done || !isWorkoutSetRecorded(l) || l.date > asOfDate) continue;
    const ageDays = Math.max(0, Math.round((asOfMs - Date.parse(l.date + "T00:00:00Z")) / 86400000));
    if (ageDays > windowDays) continue;
    const intensity = workoutSetEffectiveIntensity(l);
    const repFactor = workoutSetRepFactor(l);
    for (const [part, pct] of expandMuscleParts(exerciseMuscles(l.exercise, planArg, targets, l.exercise_id))) {
      const row = acc.get(part);
      if (!row) continue;
      row.residual += (pct / 100) * intensity * repFactor
        * Math.exp(-ageDays / fatigueRecoveryOf(part).tauDays);
      if (!row.lastDate || l.date > row.lastDate) row.lastDate = l.date;
    }
  }
  return [...acc.values()].map((row) => ({
    ...row,
    ...fatigueRecoveryOf(row.part),
    fatigue: Math.min(100, Math.round(row.residual / fullEffectiveSets * 100)),
    daysAgo: row.lastDate ? Math.max(0, Math.round(
      (asOfMs - Date.parse(row.lastDate + "T00:00:00Z")) / 86400000)) : null,
  }));
}

// 선택일 루틴의 주요 타깃 부위: 세트 수로 가중한 자극 비중 2% 이상만
export function routineTargetParts(routine, planArg, targets, dateIso = null) {
  if (!routine) return new Set();
  const acc = new Map();
  let total = 0;
  const list = dateIso ? exercisesOfPlanForDate(routine, planArg, dateIso) : exercisesOfPlan(routine, planArg);
  for (const e of list) {
    total += e.sets * 100;
    const eid = e.id || (e.custom || e.todayOnly || e.replacedFrom ? `custom:${e.name}` : `routine:${e.name}`);
    for (const [part, pct] of expandMuscleParts(exerciseMuscles(e.name, planArg, targets, eid))) {
      acc.set(part, (acc.get(part) || 0) + e.sets * pct);
    }
  }
  if (!total) return new Set();
  return new Set([...acc].filter(([, v]) => v / total >= 0.02).map(([part]) => part));
}

// ---------- 3대 운동(스쿼트·벤치프레스·데드리프트) 1RM 예측 ----------
// 볼륨·맨몸·덤벨·자극 총량·구간별 1RM 공식과 환산 계수는 ../workout-rules.js (WORKOUT_RULES)가 정본이다.
const BIG3_DUMBBELL_RATIO = WORKOUT_RULES.big3.dumbbellRatio;
const BIG3_TIER_WEIGHT = WORKOUT_RULES.big3.tierWeight;
const BIG3_CROSS_WEIGHT = WORKOUT_RULES.big3.crossWeight;
const BIG3_CONV = WORKOUT_RULES.big3.conversions;
const BIG3_PROFILES = {
  squat: { quads: 0.50, glutes: 0.30, hamstrings: 0.10, erectors: 0.05, other: 0.05 },
  bench: { chest: 0.70, triceps: 0.20, frontDelt: 0.10 },
  deadlift: { glutes: 0.35, hamstrings: 0.30, erectors: 0.20, quads: 0.10, lats: 0.05 },
};
const BIG3_PART_MAP = new Map([
  ["대흉근 상부", "chest"], ["대흉근 중부", "chest"], ["대흉근 하부", "chest"],
  ["삼두근 장두", "triceps"], ["삼두근 외측두", "triceps"], ["삼두근 내측두", "triceps"],
  ["전면 삼각근", "frontDelt"],
  ["대퇴직근", "quads"], ["외측광근", "quads"], ["내측광근", "quads"],
  ["대둔근", "glutes"], ["중둔근", "glutes"],
  ["대퇴이두근", "hamstrings"], ["반건양근", "hamstrings"], ["반막양근", "hamstrings"],
  ["척추기립근", "erectors"],
  ["광배근 상부", "lats"], ["광배근 하부", "lats"], ["대원근", "lats"],
  ["승모근 상부", "upperBack"], ["승모근 중부", "upperBack"], ["승모근 하부", "upperBack"],
  ["능형근", "upperBack"], ["소원근", "upperBack"],
]);
export function big3MuscleSimilarity(muscles, lift) {
  const target = BIG3_PROFILES[lift];
  if (!target || !Array.isArray(muscles) || !muscles.length) {
    return { cosSim: 0, primaryShare: 0 };
  }
  const vec = {};
  let total = 0;
  for (const [part, pct] of expandMuscleParts(muscles)) {
    const val = Number(pct) || 0;
    if (val <= 0) continue;
    const key = BIG3_PART_MAP.get(part) || "other";
    vec[key] = (vec[key] || 0) + val;
    total += val;
  }
  if (total <= 0) return { cosSim: 0, primaryShare: 0 };
  let dot = 0;
  let exNormSq = 0;
  let primaryShare = 0;
  for (const [k, raw] of Object.entries(vec)) {
    const w = raw / total;
    exNormSq += w * w;
    if (k !== "other" && target[k]) {
      dot += w * target[k];
      if (target[k] >= 0.10) primaryShare += w;
    }
  }
  let tNormSq = 0;
  for (const v of Object.values(target)) tNormSq += v * v;
  const denom = Math.sqrt(exNormSq) * Math.sqrt(tNormSq);
  return { cosSim: denom > 0 ? dot / denom : 0, primaryShare };
}

function classifyBig3Exercise(name) {
  const raw = String(name || "").trim();
  if (!raw) return null;
  const n = raw.replace(/\s+/g, "").toLowerCase();
  const isDb = isDumbbellExercise(raw);
  const isSmith = /스미스|smith/.test(n);
  const isMachine = /머신|machine|해머|hammer/.test(n);
  const isIncline = /인클라인|incline/.test(n);
  const isDecline = /디클라인|decline/.test(n);
  const isClose = /클로즈|close/.test(n);
  const isSingle = /원암|원레그|싱글|한팔|한다리|onearm|oneleg|single/.test(n);

  // 1) 데드리프트 계열 (브이스쿼트 스티프 레그 데드리프트 등이 스쿼트로 분류되지 않게 먼저 판정)
  if (/데드리프트|deadlift|루마니안|romanian|\brdl\b|스티프레그|stiffleg|랙풀|rackpull/.test(n)) {
    if (isSingle || /밴드|band|스내치|snatch|케틀벨|kettlebell/.test(n)) return null;
    const isRdl = /루마니안|romanian|\brdl\b|스티프|stiff/.test(n);
    const isSumo = /스모|sumo/.test(n);
    const isTrap = /트랩|trap|핵스바|hexbar/.test(n);
    const isHalf = /하프|half|랙풀|rackpull/.test(n);
    if (!isRdl && !isDb && !isSmith && !isMachine && !isSumo && !isTrap && !isHalf && !/브이|vsquat/.test(n)) {
      return { lift: "deadlift", tier: 1, convert: (v) => v };
    }
    if (isSumo && !isDb && !isSmith && !isMachine) {
      return { lift: "deadlift", tier: 2, convert: (v) => v };
    }
    if (isTrap) return { lift: "deadlift", tier: 2, convert: (v) => v / BIG3_CONV.trapBar };
    if (isRdl) {
      if (isDb) return { lift: "deadlift", tier: 2, convert: (v) => v / (BIG3_CONV.rdl * BIG3_DUMBBELL_RATIO) };
      if (isSmith) return { lift: "deadlift", tier: 2, convert: (v) => (v * BIG3_CONV.smithSquat) / BIG3_CONV.rdl };
      if (!isMachine && !/브이|vsquat/.test(n)) return { lift: "deadlift", tier: 2, convert: (v) => v / BIG3_CONV.rdl };
      return { lift: "deadlift", tier: 3, convert: (v) => (v * BIG3_CONV.machine) / BIG3_CONV.rdl };
    }
    if (isDb) return { lift: "deadlift", tier: 2, convert: (v) => v / BIG3_DUMBBELL_RATIO };
    if (isSmith) return { lift: "deadlift", tier: 2, convert: (v) => v * BIG3_CONV.smithSquat };
    if (isHalf) return { lift: "deadlift", tier: 2, convert: (v) => v * BIG3_CONV.halfDeadlift };
    if (isMachine) return { lift: "deadlift", tier: 3, convert: (v) => v * BIG3_CONV.machine };
    return null;
  }
  if (/힙스러스트|힙쓰러스트|hipthrust/.test(n) && !isSingle) {
    return { lift: "deadlift", tier: 3, convert: (v) => v * BIG3_CONV.hipThrust };
  }

  // 2) 스쿼트 · 레그 프레스 계열
  if (/레그프레스|legpress/.test(n)) {
    const lpToSquat = (lp) => (lp > BIG3_CONV.legPressLowThreshold
      ? (lp - BIG3_CONV.legPressIntercept) / BIG3_CONV.legPressSlope
      : lp * BIG3_CONV.legPressLowFallback);
    if (isSingle) {
      return {
        lift: "squat", tier: 3, repScale: BIG3_CONV.legPressRepScale,
        convert: (v) => lpToSquat(v * 2 * BIG3_CONV.singleLegPressEfficiency),
      };
    }
    return { lift: "squat", tier: 3, repScale: BIG3_CONV.legPressRepScale, convert: lpToSquat };
  }
  if (/스쿼트|squat/.test(n)) {
    if (/불가리안|스플릿|bulgarian|splitsquat/.test(n)) {
      return { lift: "squat", tier: 4, useBodyweight: true, bwFallback: 0.94, convert: (v) => v / BIG3_CONV.bulgarianLunge };
    }
    if (isSingle || /맨몸|에어|점프|피스톨|쉬림프|코삭|씨씨|sissy|오버헤드|overhead|밴드|band|카프|calf/.test(n)) {
      return null;
    }
    const isFront = /프론트|front/.test(n);
    const isZercher = /저쳐|zercher/.test(n);
    const isGoblet = /고블릿|goblet|케틀벨|kettlebell/.test(n);
    const isGuided = /핵스쿼트|hacksquat|브이스쿼트|vsquat|펜듈럼|pendulum|벨트스쿼트|beltsquat|스쿼트머신|스쿼트프레스/.test(n) || isMachine;
    if (!isFront && !isZercher && !isGoblet && !isGuided && !isDb && !isSmith) {
      return { lift: "squat", tier: 1, convert: (v) => v };
    }
    if (isFront) {
      return isSmith
        ? { lift: "squat", tier: 2, convert: (v) => (v * BIG3_CONV.smithSquat) / BIG3_CONV.frontSquat }
        : { lift: "squat", tier: 2, convert: (v) => v / BIG3_CONV.frontSquat };
    }
    if (isZercher) return { lift: "squat", tier: 2, convert: (v) => v / BIG3_CONV.zercherSquat };
    if (isSmith) return { lift: "squat", tier: 2, convert: (v) => v * BIG3_CONV.smithSquat };
    if (isDb) return { lift: "squat", tier: 2, convert: (v) => v / BIG3_DUMBBELL_RATIO };
    if (isGoblet) return { lift: "squat", tier: 2, convert: (v) => v / BIG3_CONV.gobletSquat };
    if (isGuided && !/리버스|reverse/.test(n)) return { lift: "squat", tier: 2, convert: (v) => v * BIG3_CONV.guidedSquat };
    return null;
  }

  // 3) Tier 4 보조·고립 종목 (부위 유사도 sim² 가중 반영)
  if (/펙덱|pecdeck/.test(n)) {
    return { lift: "bench", tier: 4, convert: (v) => v / BIG3_CONV.pecDeck };
  }
  if (/플라이|fly|크로스오버|crossover/.test(n) && !/리어|리버스|후면|rear|reverse/.test(n)) {
    return { lift: "bench", tier: 4, convert: (v) => v / (isDb ? BIG3_CONV.dbFly : BIG3_CONV.cableFly) };
  }
  if (/오버헤드프레스|숄더프레스|밀리터리프레스|아놀드프레스|overheadpress|shoulderpress|militarypress|arnoldpress/.test(n) && !isSingle) {
    return { lift: "bench", tier: 4, convert: (v) => (isDb ? v / BIG3_DUMBBELL_RATIO : v) / BIG3_CONV.overheadPress };
  }
  if (/트라이셉|삼두|푸시다운|pushdown|스컬크러셔|skullcrusher|라잉트라이셉|클로즈그립푸시/.test(n)
    || (/익스텐션|extension/.test(n) && !/레그|leg|백|back|허리|하이퍼|hyper|힙|hip/.test(n))) {
    if (isSingle) return null;
    return { lift: "bench", tier: 4, convert: (v) => v / BIG3_CONV.tricepsIsolation };
  }
  if (/런지|스텝업|lunge|step-?up/.test(n)) {
    return { lift: "squat", tier: 4, useBodyweight: true, convert: (v) => v / BIG3_CONV.bulgarianLunge };
  }
  if (/레그익스텐션|legextension/.test(n) && !isSingle) {
    return { lift: "squat", tier: 4, repScale: BIG3_CONV.legExtensionRepScale, convert: (v) => v / BIG3_CONV.legExtension };
  }
  if (/레그컬|legcurl/.test(n) && !isSingle) {
    return { lift: "deadlift", tier: 4, repScale: BIG3_CONV.legCurlRepScale, convert: (v) => v / BIG3_CONV.legCurl };
  }
  if (/굿모닝|goodmorning/.test(n)) {
    return { lift: "deadlift", tier: 4, convert: (v) => v / BIG3_CONV.goodMorning };
  }
  if (/백익스텐션|하이퍼익스텐션|backextension|hyperextension/.test(n)) {
    return { lift: "deadlift", tier: 4, useBodyweight: true, bwFallback: 0.55, convert: (v) => v / BIG3_CONV.backExtension };
  }
  if (/바벨로우|티바로우|펜들레이로우|barbellrow|t-?barrow|pendlayrow/.test(n)) {
    return { lift: "deadlift", tier: 4, convert: (v) => v / BIG3_CONV.barbellRow };
  }

  // 4) 벤치프레스 · 가슴 프레스 계열
  if (/컬|curl|레이즈|raise|트위스트|twist|로우|row|크런치|crunch|숄더|shoulder|오버헤드|아놀드|밀리터리|military|풀오버|pullover/.test(n)) {
    return null;
  }
  if (/벤치프레스|benchpress|체스트프레스|chestpress|인클라인.*프레스|디클라인.*프레스|가슴프레스/.test(n)) {
    if (isSingle || /케이블|cable|플로어|floor/.test(n)) return null;
    const benchMod = isIncline ? BIG3_CONV.incline : isDecline ? BIG3_CONV.decline : 1;
    if (isMachine || /체스트프레스|chestpress/.test(n)) {
      if (isDb) {
        return { lift: "bench", tier: 2, convert: (v) => v / (BIG3_DUMBBELL_RATIO * benchMod) };
      }
      return { lift: "bench", tier: 3, convert: (v) => (v * BIG3_CONV.machine) / benchMod };
    }
    if (isDb) {
      return { lift: "bench", tier: 2, convert: (v) => v / (BIG3_DUMBBELL_RATIO * benchMod) };
    }
    if (isSmith) {
      const mod = isIncline ? BIG3_CONV.incline : isDecline ? BIG3_CONV.decline : isClose ? BIG3_CONV.closeGrip : 1;
      return { lift: "bench", tier: 2, convert: (v) => v / (BIG3_CONV.smithBench * mod) };
    }
    if (isIncline) return { lift: "bench", tier: 2, convert: (v) => v / BIG3_CONV.incline };
    if (isDecline) return { lift: "bench", tier: 2, convert: (v) => v / BIG3_CONV.decline };
    if (isClose) return { lift: "bench", tier: 2, convert: (v) => v / BIG3_CONV.closeGrip };
    return { lift: "bench", tier: 1, convert: (v) => v };
  }
  // 딥스·푸시업: 체중 입력 시 3순위 보조 추정 (벤치/체어/어시스트/머신 제외)
  if (/딥스|딥$|dips?$/.test(n) && !/벤치|체어|어시스트|보조|머신|케이블|링/.test(n)) {
    return { lift: "bench", tier: 3, useBodyweight: true, convert: (v) => v * BIG3_CONV.dipsToBench };
  }
  if (/푸시업|팔굽혀펴기|push-?up/.test(n) && !/무릎|니|파이크|코브라/.test(n)) {
    return { lift: "bench", tier: 3, useBodyweight: true, convert: (v) => v * BIG3_CONV.pushupToBench };
  }
  return null;
}

export function estimateBig3(logRows, planArg = DEFAULT_WORKOUT_PLAN, targets = null, asOfDate = todayIso()) {
  const { recentDays, lowRepMax, minCosSim, squatToDeadliftRatio } = WORKOUT_RULES.big3;
  const bw = Number(planArg?.bodyWeightKg);
  const hasBw = Number.isFinite(bw) && bw > 0;
  const asOfMs = Date.parse(asOfDate + "T00:00:00Z");
  const buckets = { squat: [], bench: [], deadlift: [] };

  const resolveEffectiveLoad = (l, spec = null) => {
    const rawW = Number(l.weight);
    const hasW = Number.isFinite(rawW) && rawW > 0;
    const assisted = isAssistedExercise(l.exercise);
    const factor = bodyweightLoadFactor(l.exercise) ?? spec?.bwFallback ?? 0;
    if (assisted) {
      if (!hasBw || !factor) return 0;
      return Math.max(0, bw * factor - (hasW ? rawW : 0));
    }
    if (spec?.useBodyweight || (factor > 0 && !spec)) {
      if (!hasBw || !factor) return 0;
      return bw * factor + (hasW ? rawW : 0);
    }
    return hasW ? rawW * dumbbellMultiplier(l.exercise) : 0;
  };

  for (const l of logRows || []) {
    if (!l.done || !isWorkoutSetRecorded(l) || !l.date || l.date > asOfDate) continue;
    const reps = Number(l.reps);
    if (!Number.isFinite(reps) || reps < 1) continue;
    const ageDays = Math.max(0, Math.round((asOfMs - Date.parse(l.date + "T00:00:00Z")) / 86400000));
    const recent = ageDays <= recentDays;
    const lowRep = reps <= lowRepMax;
    const muscles = exerciseMuscles(l.exercise, planArg, targets, l.exercise_id);
    const spec = classifyBig3Exercise(l.exercise);

    if (spec) {
      const load = resolveEffectiveLoad(l, spec);
      if (!Number.isFinite(load) || load <= 0) continue;
      const raw1rm = estimateSet1RM(load, reps, { repScale: spec.repScale || 1 });
      const kg = spec.convert(raw1rm);
      if (!Number.isFinite(kg) || kg <= 0) continue;
      const { cosSim } = big3MuscleSimilarity(muscles, spec.lift);
      const fallbackSim = spec.tier === 1 ? 1 : spec.tier === 2 ? 0.90 : spec.tier === 3 ? 0.72 : 0.45;
      const sim = spec.tier === 1 ? 1 : (muscles.length ? cosSim : fallbackSim);
      const tierWeight = spec.tier === 1 ? 1 : (BIG3_TIER_WEIGHT[spec.tier] || 0.25);
      buckets[spec.lift].push({
        tier: spec.tier,
        direct: spec.tier === 1,
        recent,
        lowRep,
        kg,
        sim,
        w: spec.tier === 1 ? 1 : tierWeight * (sim * sim),
        exercise: l.exercise,
        date: l.date,
        cross: false,
      });
      // 스쿼트↔데드리프트 교차 추정 후보 (약한 가중치로 보완)
      if ((spec.lift === "squat" || spec.lift === "deadlift") && spec.tier <= 3) {
        const other = spec.lift === "squat" ? "deadlift" : "squat";
        const crossKg = spec.lift === "squat" ? kg * squatToDeadliftRatio : kg / squatToDeadliftRatio;
        const { cosSim: crossCos } = big3MuscleSimilarity(muscles, other);
        const crossSim = muscles.length ? crossCos : 0.55;
        buckets[other].push({
          tier: 4,
          direct: false,
          recent,
          lowRep,
          kg: crossKg,
          sim: crossSim,
          w: (BIG3_CROSS_WEIGHT[spec.tier] || 0.06) * (crossSim * crossSim),
          exercise: `${l.exercise} 교차 추정`,
          date: l.date,
          cross: true,
        });
      }
      continue;
    }

    // 명시 규칙에 없는 DB 종목: 부위 유사도(cosSim >= minCosSim) 기반 일반 보조 추정
    if (!muscles.length) continue;
    const rawName = String(l.exercise || "").replace(/\s+/g, "").toLowerCase();
    if (/원암|원레그|싱글|한팔|한다리|onearm|oneleg|single/.test(rawName)) continue;
    const load = resolveEffectiveLoad(l, null);
    if (!Number.isFinite(load) || load <= 0) continue;
    const raw1rm = estimateSet1RM(load, reps);
    if (!Number.isFinite(raw1rm) || raw1rm <= 0) continue;
    const isDb = isDualDumbbellExercise(l.exercise);
    const isMachineOrCable = /머신|machine|케이블|cable|스미스|smith/.test(rawName);
    for (const lift of ["squat", "bench", "deadlift"]) {
      const { cosSim, primaryShare } = big3MuscleSimilarity(muscles, lift);
      if (cosSim < minCosSim) continue;
      const baseRatio = Math.min(0.90, Math.max(0.45, 0.35 + 0.55 * primaryShare));
      const kg = (isDb ? raw1rm / BIG3_DUMBBELL_RATIO : raw1rm) / baseRatio * (isMachineOrCable ? 0.90 : 1);
      if (!Number.isFinite(kg) || kg <= 0) continue;
      buckets[lift].push({
        tier: 4,
        direct: false,
        recent,
        lowRep,
        kg,
        sim: cosSim,
        w: BIG3_TIER_WEIGHT[4] * (cosSim * cosSim),
        exercise: l.exercise,
        date: l.date,
        cross: false,
      });
    }
  }

  const pickBest = (list) => {
    if (!list.length) return null;
    const recentList = list.filter((c) => c.recent);
    const pool = recentList.length ? recentList : list;
    const directList = pool.filter((c) => c.direct);
    if (directList.length) {
      const repPool = directList.some((c) => c.lowRep) ? directList.filter((c) => c.lowRep) : directList;
      const best = repPool.reduce((a, b) => (b.kg > a.kg ? b : a));
      return {
        kg: Math.round(best.kg),
        exactKg: best.kg,
        tier: 1,
        direct: true,
        recent: best.recent,
        exercise: best.exercise,
        date: best.date,
        cross: false,
        sourceCount: 1,
        contributors: [{
          exercise: best.exercise,
          kg: Math.round(best.kg),
          sim: 1,
          weightPct: 100,
          cross: false,
          direct: true,
        }],
      };
    }
    // 종목별 최고 추정치 1건만 반영 (세트 수 많은 종목이 과대표되지 않게)
    const byEx = new Map();
    for (const c of pool) {
      const prev = byEx.get(c.exercise);
      if (!prev
        || (c.lowRep && !prev.lowRep)
        || (c.lowRep === prev.lowRep && c.kg > prev.kg)) {
        byEx.set(c.exercise, c);
      }
    }
    const items = [...byEx.values()].filter((c) => c.w > 0);
    if (!items.length) return null;
    const totalW = items.reduce((sum, c) => sum + c.w, 0);
    const blendedKg = items.reduce((sum, c) => sum + c.kg * c.w, 0) / totalW;
    const ranked = [...items].sort((a, b) => b.w - a.w || b.kg - a.kg);
    const top = ranked[0];
    return {
      kg: Math.round(blendedKg),
      exactKg: blendedKg,
      tier: Math.min(...items.map((c) => c.tier)),
      direct: false,
      recent: items.some((c) => c.recent),
      exercise: top.exercise,
      date: top.date,
      cross: items.every((c) => c.cross),
      sourceCount: items.length,
      contributors: ranked.slice(0, 5).map((c) => ({
        exercise: c.exercise,
        kg: Math.round(c.kg),
        sim: Math.round(c.sim * 100) / 100,
        weightPct: Math.max(1, Math.round((c.w / totalW) * 100)),
        cross: c.cross,
        direct: false,
      })),
    };
  };

  const squat = pickBest(buckets.squat);
  const bench = pickBest(buckets.bench);
  const deadlift = pickBest(buckets.deadlift);

  const items = [squat, bench, deadlift].filter(Boolean);
  return {
    total: items.reduce((sum, item) => sum + item.kg, 0),
    knownCount: items.length,
    squat,
    bench,
    deadlift,
  };
}

// ---------- 루틴 주간 부위별/총 볼륨 및 반복주기 ----------
// 루틴의 휴식일(restDows)과 사이클 길이(cycleDays)를 반영해 주당 사이클 수
// (주 운동일 ÷ 사이클 길이)로 환산한다. 큰 부위 8종별 주간 유효세트·유효볼륨,
// 비중(%), 주당 반복 횟수 및 평균 반복 간격(일)을 계산한다.
export const WORKOUT_ROUTINE_STAT_MODES = [
  { id: "sets", label: "세트" },
  { id: "volume", label: "볼륨" },
];
export function parseRoutineTargetReps(target) {
  const s = String(target ?? "").trim();
  if (!s) return 0;
  const range = s.match(/(\d+(?:\.\d+)?)\s*[~–—-]\s*(\d+(?:\.\d+)?)/);
  const val = range
    ? (Number(range[1]) + Number(range[2])) / 2
    : Number((s.match(/(\d+(?:\.\d+)?)/) || [])[1]);
  return Number.isFinite(val) && val > 0 && val <= 100 ? val : 0;
}
export function routineWeeklyStats(planArg, targets = null, bodyWeightKg = planArg?.bodyWeightKg ?? null) {
  const days = workoutDaysOf(planArg);
  const restDows = workoutRestDows(planArg);
  const trainingDaysPerWeek = Math.max(0, 7 - restDows.length);
  const cycleDays = days.length || 1;
  const cyclesPerWeek = trainingDaysPerWeek / cycleDays;
  const bw = Number(bodyWeightKg);
  const hasBw = Number.isFinite(bw) && bw > 0;
  const majorGroups = WORKOUT_MUSCLE_GROUPS.filter((g) => g.id !== "all");
  const acc = new Map(majorGroups.map((g) => [g.id, {
    id: g.id, label: g.label, cycleSets: 0, cycleVolume: 0, cycleFreqDays: 0,
  }]));
  let totalCycleSets = 0;
  let totalCycleVolume = 0;
  let unweightedCount = 0;

  for (const day of days) {
    const exercises = exercisesOfPlan(day, planArg);
    const daySets = new Map(majorGroups.map((g) => [g.id, 0]));
    const dayVols = new Map(majorGroups.map((g) => [g.id, 0]));
    const dayPrimary = new Set();
    for (const e of exercises) {
      const sets = Number(e.sets) || 0;
      if (sets <= 0) continue;
      totalCycleSets += sets;
      const targetReps = parseRoutineTargetReps(e.target);
      const bwFactor = bodyweightLoadFactor(e.name);
      const assisted = isAssistedExercise(e.name);
      let exVol = 0;
      let counted = false;
      if (targetReps > 0) {
        if (bwFactor != null) {
          if (hasBw) {
            for (let i = 0; i < sets; i++) {
              const assist = assisted ? (Number(e.weights?.[i]) || 0) : 0;
              exVol += Math.max(0, bw * bwFactor - assist) * targetReps;
            }
            counted = true;
          }
        } else {
          const mult = dumbbellMultiplier(e.name);
          for (let i = 0; i < sets; i++) {
            const w = e.weights?.[i];
            if (w != null && w !== "" && Number.isFinite(Number(w)) && Number(w) > 0) {
              exVol += Number(w) * mult * targetReps;
              counted = true;
            }
          }
        }
      }
      if (!counted) unweightedCount += 1;
      totalCycleVolume += exVol;
      const eid = e.id || (e.custom || e.replacedFrom ? `custom:${e.name}` : `routine:${e.name}`);
      const muscles = exerciseMuscles(e.name, planArg, targets, eid);
      if (!muscles.length) continue;
      for (const g of majorGroups) {
        const share = exerciseGroupShare(muscles, g.id);
        if (share <= 0) continue;
        daySets.set(g.id, daySets.get(g.id) + sets * (share / 100));
        dayVols.set(g.id, dayVols.get(g.id) + exVol * (share / 100));
        if (share >= 25) dayPrimary.add(g.id);
      }
    }
    for (const g of majorGroups) {
      const dSets = daySets.get(g.id);
      const row = acc.get(g.id);
      row.cycleSets += dSets;
      row.cycleVolume += dayVols.get(g.id);
      if (dayPrimary.has(g.id) || dSets >= 1.0) row.cycleFreqDays += 1;
    }
  }

  const totalWeeklySets = totalCycleSets * cyclesPerWeek;
  const totalWeeklyVolume = totalCycleVolume * cyclesPerWeek;
  const rawGroups = [...acc.values()].map((row) => {
    const weeklySets = row.cycleSets * cyclesPerWeek;
    const weeklyVolume = row.cycleVolume * cyclesPerWeek;
    const weeklyFreq = row.cycleFreqDays * cyclesPerWeek;
    return {
      ...row,
      weeklySets,
      weeklyVolume,
      weeklyFreq,
      intervalDays: weeklyFreq > 0 ? 7 / weeklyFreq : null,
    };
  });
  const totalEffectiveWeeklySets = rawGroups.reduce((sum, g) => sum + g.weeklySets, 0);
  const totalEffectiveWeeklyVolume = rawGroups.reduce((sum, g) => sum + g.weeklyVolume, 0);
  const groups = rawGroups.map((g) => ({
    ...g,
    sharePct: totalEffectiveWeeklySets > 0 ? (g.weeklySets / totalEffectiveWeeklySets) * 100 : 0,
    volumeSharePct: totalEffectiveWeeklyVolume > 0 ? (g.weeklyVolume / totalEffectiveWeeklyVolume) * 100 : 0,
  }));

  return {
    cycleDays,
    trainingDaysPerWeek,
    cyclesPerWeek,
    totalCycleSets,
    totalWeeklySets,
    totalEffectiveWeeklySets,
    totalCycleVolume,
    totalWeeklyVolume,
    totalEffectiveWeeklyVolume,
    unweightedCount,
    groups,
  };
}
// 기간 표기는 전 화면 공통(하루·한달·6개월·1년): 하루는 오늘 종목별,
// 한달은 최근 30일 일별, 6개월·1년은 월별 막대다. 빈 구간도 0으로 포함한다.
const utcDate = (dateIso) => new Date(dateIso + "T00:00:00Z");
const isoUtc = (d) => d.toISOString().slice(0, 10);
const mondayKeyOf = (dateIso) => {
  const d = utcDate(dateIso);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return isoUtc(d);
};
export const WORKOUT_VOLUME_MODES = [
  { id: "day", label: "하루" }, { id: "month", label: "한달" },
  { id: "half", label: "6개월" }, { id: "year", label: "1년" },
];
export function workoutVolumeSeries(logRows, mode = "month", asOfDate = todayIso(), bodyWeightKg = null) {
  const done = (logRows || []).filter((l) => l.done && isWorkoutSetRecorded(l) && l.date <= asOfDate);
  const buckets = [];
  const byKey = new Map();
  const addBucket = (key, label, tipLabel) => {
    const b = { key, label, tipLabel, value: 0, sets: 0, days: new Set() };
    buckets.push(b); byKey.set(key, b);
    return b;
  };
  const asOf = utcDate(asOfDate);
  if (mode === "half" || mode === "year") {
    const months = mode === "half" ? 6 : 12;
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() - i, 1));
      const key = isoUtc(d).slice(0, 7);
      addBucket(key, `${String(d.getUTCFullYear()).slice(2)}.${d.getUTCMonth() + 1}`,
        `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월`);
    }
  } else if (mode === "month") {
    for (let i = 29; i >= 0; i--) {
      const d = new Date(asOf); d.setUTCDate(d.getUTCDate() - i);
      const key = isoUtc(d);
      addBucket(key, `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
        `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`);
    }
  }
  const keyOf = (l) => mode === "day" ? (l.exercise || "종목")
    : mode === "month" ? l.date : l.date.slice(0, 7);
  for (const l of done) {
    if (mode === "day" && l.date !== asOfDate) continue;
    const key = keyOf(l);
    let b = byKey.get(key);
    if (!b) {
      if (mode !== "day") continue;
      const name = String(key);
      b = addBucket(key, name.length > 7 ? name.slice(0, 6) + "…" : name, name);
    }
    b.value += workoutSetVolume(l, bodyWeightKg);
    b.sets += 1; b.days.add(l.date);
  }
  if (mode === "day" && !buckets.length) addBucket(asOfDate, "오늘", "오늘");
  return buckets.map(({ days, ...b }) => ({ ...b, value: Math.round(b.value), days: days.size }));
}
// 연속 운동주: 월~일 한 주에 완료 세트가 1개라도 있으면 운동한 주로 센다.
// 이번 주에 아직 기록이 없으면 지난주까지의 연속을 유지해 표시하고(주가 끝나기
// 전에는 끊긴 게 아니다), 이번 주 운동 시 몇 주차가 되는지 함께 알려준다.
export function workoutStreakWeeks(logRows, asOfDate = todayIso(), bodyWeightKg = null) {
  const thisMonday = mondayKeyOf(asOfDate);
  const prevMonday = addDaysIso(thisMonday, -7);
  const weekSet = new Set();
  const thisWeekDates = new Set();
  let thisWeekSets = 0;
  let thisWeekVolume = 0;
  let lastDate = null;
  for (const l of logRows || []) {
    if (!l.done || !isWorkoutSetRecorded(l) || !l.date || l.date > asOfDate) continue;
    const wk = mondayKeyOf(l.date);
    weekSet.add(wk);
    if (!lastDate || l.date > lastDate) lastDate = l.date;
    if (wk === thisMonday) {
      thisWeekDates.add(l.date);
      thisWeekSets += 1;
      thisWeekVolume += workoutSetVolume(l, bodyWeightKg);
    }
  }
  const weekKeys = [...weekSet].sort();
  const thisWeekDone = weekSet.has(thisMonday);
  let current = 0;
  for (let m = thisWeekDone ? thisMonday : prevMonday; weekSet.has(m); m = addDaysIso(m, -7)) current += 1;
  let longest = 0; let run = 0; let prev = null;
  for (const m of weekKeys) {
    run = prev && addDaysIso(prev, 7) === m ? run + 1 : 1;
    longest = Math.max(longest, run); prev = m;
  }
  return {
    current, longest, thisWeekDone,
    nextWeekStreak: thisWeekDone ? current : current + 1,
    activeWeeks: weekKeys.length,
    thisWeekDays: thisWeekDates.size,
    thisWeekSets,
    thisWeekVolume: Math.round(thisWeekVolume),
    weekDayDone: Array.from({ length: 7 }, (_, i) => thisWeekDates.has(addDaysIso(thisMonday, i))),
    lastDate,
  };
}
