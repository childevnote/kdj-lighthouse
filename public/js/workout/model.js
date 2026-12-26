// 운동 루틴·계획 모델, 사이클 계산, 일별 종목 배치 (views/workout.js에서 SRP 분리)
import { addDaysIso, DOW } from "../core.js";
import {
  WORKOUT_RULES, MAX_WORKOUT_REST_DAYS, MIN_WORKOUT_CYCLE_DAYS, MAX_WORKOUT_CYCLE_DAYS,
} from "../workout-rules.js";

// 부위 자극 비율: 세부 근육 기준, 합계 100% 분석값 (주동근·협응근 비중)
const ex = (name, sets, target, muscles) => ({ name, sets, target, muscles });

export const WORKOUT_DAYS = [
  { day: 1, title: "푸시", sub: "가슴·어깨·삼두", exercises: [
    ex("바벨 벤치프레스", 4, "6~8", [["대흉근 중부", 45], ["대흉근 상부", 15], ["대흉근 하부", 10], ["삼두근 장두", 8], ["삼두근 외측두", 7], ["삼두근 내측두", 5], ["전면 삼각근", 10]]),
    ex("인클라인 덤벨 프레스", 3, "8~10", [["대흉근 상부", 45], ["대흉근 중부", 25], ["대흉근 하부", 5], ["전면 삼각근", 10], ["측면 삼각근", 5], ["삼두근 장두", 4], ["삼두근 외측두", 3], ["삼두근 내측두", 3]]),
    ex("시티드 숄더 프레스", 3, "8~10", [["전면 삼각근", 35], ["측면 삼각근", 35], ["삼두근 장두", 8], ["삼두근 외측두", 7], ["삼두근 내측두", 5], ["대흉근 상부", 10]]),
    ex("덤벨 레터럴 레이즈", 3, "12~15", [["측면 삼각근", 85], ["승모근 상부", 15]]),
    ex("케이블 체스트 플라이", 3, "12~15", [["대흉근 중부", 50], ["대흉근 하부", 25], ["대흉근 상부", 15], ["전면 삼각근", 10]]),
    ex("트라이셉스 푸시다운", 3, "10~12", [["삼두근 외측두", 45], ["삼두근 내측두", 30], ["삼두근 장두", 20], ["전완 신전근", 5]]),
    ex("오버헤드 트라이셉스 익스텐션", 3, "10~12", [["삼두근 장두", 60], ["삼두근 외측두", 15], ["삼두근 내측두", 15], ["측면 삼각근", 10]]),
  ] },
  { day: 2, title: "풀", sub: "등·이두", exercises: [
    ex("풀업", 4, "6~10", [["광배근 상부", 40], ["광배근 하부", 25], ["이두근", 15], ["상완근", 5], ["능형근", 8], ["대원근", 7]]),
    ex("바벨 로우", 4, "8~10", [["능형근", 15], ["승모근 중부", 15], ["승모근 하부", 10], ["대원근", 5], ["광배근 상부", 20], ["광배근 하부", 15], ["이두근", 15], ["상완근", 5]]),
    ex("랫 풀다운", 3, "10~12", [["광배근 상부", 45], ["광배근 하부", 30], ["이두근", 12], ["상완근", 3], ["능형근", 6], ["대원근", 4]]),
    ex("시티드 케이블 로우", 3, "10~12", [["승모근 중부", 15], ["능형근", 15], ["승모근 하부", 10], ["광배근 상부", 25], ["광배근 하부", 15], ["이두근", 15], ["상완근", 5]]),
    ex("페이스 풀", 3, "12~15", [["후면 삼각근", 60], ["승모근 중부", 20], ["승모근 하부", 10], ["소원근", 10]]),
    ex("덤벨 컬", 3, "10~12", [["이두근", 70], ["상완근", 15], ["전완 굴곡근", 15]]),
    ex("해머 컬", 3, "10~12", [["상완근", 40], ["이두근", 35], ["전완 굴곡근", 15], ["전완 신전근", 10]]),
  ] },
  { day: 3, title: "하체", sub: "", exercises: [
    ex("바벨 스쿼트", 4, "6~8", [["대퇴직근", 20], ["외측광근", 18], ["내측광근", 12], ["대둔근", 25], ["중둔근", 5], ["대퇴이두근", 5], ["반건양근", 3], ["반막양근", 2], ["척추기립근", 5], ["하복근", 5]]),
    ex("루마니안 데드리프트", 3, "8~10", [["대퇴이두근", 25], ["반건양근", 13], ["반막양근", 12], ["대둔근", 35], ["중둔근", 5], ["척추기립근", 10]]),
    ex("레그 프레스", 3, "10~12", [["대퇴직근", 25], ["외측광근", 20], ["내측광근", 15], ["대둔근", 20], ["중둔근", 5], ["대퇴이두근", 8], ["반건양근", 4], ["반막양근", 3]]),
    ex("워킹 런지", 3, "한쪽 10", [["대퇴직근", 20], ["외측광근", 18], ["내측광근", 12], ["대둔근", 28], ["중둔근", 7], ["대퇴이두근", 8], ["반건양근", 4], ["반막양근", 3]]),
    ex("레그 익스텐션", 3, "12~15", [["대퇴직근", 40], ["외측광근", 35], ["내측광근", 25]]),
    ex("레그 컬", 3, "12~15", [["대퇴이두근", 50], ["반건양근", 23], ["반막양근", 22], ["가자미근", 5]]),
    ex("스탠딩 카프 레이즈", 4, "12~15", [["비복근 내측두", 35], ["비복근 외측두", 35], ["가자미근", 30]]),
  ] },
  { day: 4, title: "푸시", sub: "가슴·어깨·삼두", exercises: [
    ex("인클라인 바벨 프레스", 4, "6~8", [["대흉근 상부", 45], ["대흉근 중부", 20], ["대흉근 하부", 5], ["전면 삼각근", 15], ["측면 삼각근", 5], ["삼두근 장두", 4], ["삼두근 외측두", 3], ["삼두근 내측두", 3]]),
    ex("머신 체스트 프레스", 3, "8~10", [["대흉근 중부", 45], ["대흉근 상부", 20], ["대흉근 하부", 10], ["삼두근 장두", 6], ["삼두근 외측두", 5], ["삼두근 내측두", 4], ["전면 삼각근", 10]]),
    ex("아놀드 프레스", 3, "8~10", [["전면 삼각근", 40], ["측면 삼각근", 35], ["삼두근 장두", 6], ["삼두근 외측두", 5], ["삼두근 내측두", 4], ["대흉근 상부", 10]]),
    ex("케이블 레터럴 레이즈", 3, "12~15", [["측면 삼각근", 85], ["승모근 상부", 15]]),
    ex("펙덱 플라이", 3, "12~15", [["대흉근 중부", 50], ["대흉근 상부", 25], ["대흉근 하부", 15], ["전면 삼각근", 10]]),
    ex("클로즈그립 벤치프레스", 3, "8~10", [["삼두근 장두", 20], ["삼두근 외측두", 20], ["삼두근 내측두", 15], ["대흉근 중부", 25], ["대흉근 하부", 10], ["전면 삼각근", 10]]),
    ex("로프 트라이셉스 푸시다운", 3, "10~12", [["삼두근 외측두", 45], ["삼두근 내측두", 30], ["삼두근 장두", 20], ["전완 신전근", 5]]),
  ] },
  { day: 5, title: "풀", sub: "등·이두", exercises: [
    ex("데드리프트", 4, "5~6", [["대둔근", 30], ["중둔근", 5], ["대퇴이두근", 15], ["반건양근", 8], ["반막양근", 7], ["척추기립근", 20], ["광배근 하부", 5], ["대퇴직근", 5], ["외측광근", 3], ["내측광근", 2]]),
    ex("체스트 서포티드 로우", 3, "8~10", [["능형근", 15], ["승모근 중부", 15], ["승모근 하부", 10], ["대원근", 5], ["광배근 상부", 20], ["광배근 하부", 15], ["이두근", 15], ["상완근", 5]]),
    ex("클로즈그립 랫 풀다운", 3, "10~12", [["광배근 상부", 40], ["광배근 하부", 30], ["이두근", 15], ["상완근", 5], ["능형근", 6], ["대원근", 4]]),
    ex("스트레이트 암 풀다운", 3, "12~15", [["광배근 상부", 50], ["광배근 하부", 35], ["삼두근 장두", 15]]),
    ex("리어 델트 플라이", 3, "12~15", [["후면 삼각근", 80], ["승모근 중부", 20]]),
    ex("이지바 컬", 3, "8~10", [["이두근", 70], ["상완근", 15], ["전완 굴곡근", 15]]),
    ex("프리처 컬", 3, "10~12", [["이두근", 75], ["상완근", 15], ["전완 굴곡근", 10]]),
  ] },
  { day: 6, title: "하체·복근", sub: "", exercises: [
    ex("프론트 스쿼트", 4, "6~8", [["대퇴직근", 30], ["외측광근", 20], ["내측광근", 15], ["대둔근", 17], ["중둔근", 3], ["상복근", 5], ["중복근", 5], ["하복근", 5]]),
    ex("불가리안 스플릿 스쿼트", 3, "한쪽 8~10", [["대퇴직근", 20], ["외측광근", 18], ["내측광근", 12], ["대둔근", 33], ["중둔근", 7], ["대퇴이두근", 5], ["반건양근", 3], ["반막양근", 2]]),
    ex("힙 스러스트", 3, "8~12", [["대둔근", 70], ["중둔근", 10], ["대퇴이두근", 10], ["반건양근", 5], ["반막양근", 5]]),
    ex("레그 익스텐션", 3, "12~15", [["대퇴직근", 40], ["외측광근", 35], ["내측광근", 25]]),
    ex("시티드 레그 컬", 3, "12~15", [["대퇴이두근", 50], ["반건양근", 23], ["반막양근", 22], ["가자미근", 5]]),
    ex("행잉 레그 레이즈", 3, "12~15", [["하복근", 40], ["중복근", 20], ["상복근", 10], ["장요근", 30]]),
    ex("케이블 크런치", 3, "12~15", [["상복근", 40], ["중복근", 35], ["하복근", 25]]),
  ] },
];

// 루틴별 DAY 사이클 길이(WORKOUT_RULES.routine 정본 기반)와 DAY 제목(dayTitles).
// 사이클 길이만큼 DAY 1~cycleDays가 돌고, 제목도 루틴마다 다르게 표시한다.
export const DEFAULT_DAY_TITLES = [...WORKOUT_DAYS.map((d) => d.title), "DAY 7"];
export const DEFAULT_WORKOUT_PLAN = { rest: true, restDow: 1, restDows: [1], offset: 0, shiftHistory: [], extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {}, blank: false, cycleDays: WORKOUT_RULES.routine.defaultLegacyCycleDays, dayTitles: DEFAULT_DAY_TITLES.slice(0, WORKOUT_RULES.routine.defaultLegacyCycleDays) };
// 빈 루틴: 기본 DAY 종목 없이 기본 사이클 길이로 시작한다. 종목이 하나도 없어도 그대로 저장된다.
export const emptyWorkoutRoutineFields = () => ({ rest: true, restDow: 1, restDows: [1],
  offset: 0, shiftHistory: [], extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {}, blank: true,
  cycleDays: WORKOUT_RULES.routine.defaultBlankCycleDays, dayTitles: DEFAULT_DAY_TITLES.slice(0, WORKOUT_RULES.routine.defaultBlankCycleDays) });
export function normalizeWeightsMap(weightsIn) {
  const weights = {};
  if (!weightsIn || typeof weightsIn !== "object" || Array.isArray(weightsIn)) return weights;
  for (const [dayKey, map] of Object.entries(weightsIn)) {
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    const dayWeights = {};
    for (const [exKey, raw] of Object.entries(map)) {
      const list = Array.isArray(raw) ? raw : (raw == null || raw === "" ? [] : [raw]);
      const arr = list.slice(0, 10).map((v) => {
        if (v == null || v === "") return null;
        const num = Number(v);
        if (!Number.isFinite(num) || num < 0 || num > 1000) return null;
        return Math.round(num * 100) / 100;
      });
      while (arr.length && arr[arr.length - 1] == null) arr.pop();
      if (arr.length) dayWeights[exKey] = arr;
    }
    if (Object.keys(dayWeights).length) weights[dayKey] = dayWeights;
  }
  return weights;
}
export const normalizeCycleDays = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= MIN_WORKOUT_CYCLE_DAYS && n <= MAX_WORKOUT_CYCLE_DAYS ? n : 6;
};
export const normalizeDayTitles = (titles, cycleDays) => Array.from({ length: cycleDays }, (_, i) => {
  const t = Array.isArray(titles) ? String(titles[i] ?? "").trim().slice(0, 20) : "";
  return t || DEFAULT_DAY_TITLES[i] || `DAY ${i + 1}`;
});
const METRIC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function normalizeShiftHistory(arr) {
  if (!Array.isArray(arr)) return [];
  const byDate = new Map();
  for (const item of arr) {
    const from = String(item?.from || "").trim();
    const delta = Number(item?.delta);
    if (!METRIC_DATE_RE.test(from) || !Number.isInteger(delta) || delta === 0 || delta < -366 || delta > 366) continue;
    const sum = (byDate.get(from) || 0) + delta;
    if (sum === 0) byDate.delete(from);
    else byDate.set(from, Math.max(-366, Math.min(366, sum)));
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-200)
    .map(([from, delta]) => ({ from, delta }));
}
// 기준일: 2026-12-21(월) 휴식, 다음 날부터 DAY 1~6
const ANCHOR = "2026-12-21";
export const mod = (n, m) => ((n % m) + m) % m;
const daysSinceAnchor = (dateIso) =>
  Math.round((Date.parse(dateIso + "T00:00:00Z") - Date.parse(ANCHOR + "T00:00:00Z")) / 86400000);
const dowOfIso = (dateIso) => new Date(dateIso + "T00:00:00Z").getUTCDay();
// 휴식 요일은 월~일 순서로 정렬해 표시·저장한다 (0=일 … 6=토).
const sortRestDows = (dows) => [...new Set(dows)]
  .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  .sort((a, b) => mod(a - 1, 7) - mod(b - 1, 7))
  .slice(0, MAX_WORKOUT_REST_DAYS);

// 날짜 → 루틴(DAY) 또는 null(휴식). 휴식일은 최대 4개 요일까지 지정할 수 있고,
// 운동하는 날만 세어 DAY 1→N 순서를 그대로 이어 반복한다. 그래서 휴식이
// 늘어도 DAY가 건너뛰거나 한 주 안에서 잘리지 않는다.
// 예: 월·목 휴식 → 화 DAY 1, 수 DAY 2, 금 DAY 3, 토 DAY 4, 일 DAY 5,
//     다음 화 DAY 6, 수 DAY 1 …
// offset은 기본 운동 회전이고, shiftHistory([{from, delta}])는 해당 날짜 이상에만
// 누적 적용되어 밀기/당기기를 눌러도 과거 날짜의 할당이 바뀌지 않는다.
// +1 = 하루 밀기, -1 = 하루 당기기 (월 휴식 + -1 → 화 DAY 2 … 일 DAY 1).
// 구버전 plan(restDows·restDow 없음)은 offset이 휴식일까지 밀던 값이라,
// 표시가 바뀌지 않게 휴식 요일로 환산하고 운동 회전은 0으로 정규화한다.
const routineFields = (src = {}) => {
  const cycleDays = normalizeCycleDays(src?.cycleDays);
  const base = { ...DEFAULT_WORKOUT_PLAN,
    offset: src?.offset,
    shiftHistory: normalizeShiftHistory(src?.shiftHistory),
    extra: src?.extra || {}, sets: src?.sets || {}, replace: src?.replace || {},
    targets: src?.targets || {}, weights: normalizeWeightsMap(src?.weights),
    order: src?.order || {}, blank: !!src?.blank,
    cycleDays, dayTitles: normalizeDayTitles(src?.dayTitles, cycleDays) };
  let restDows;
  let offset = Number(base.offset) || 0;
  if (src?.rest === false) {
    restDows = [];
  } else if (Array.isArray(src?.restDows)) {
    restDows = sortRestDows(src.restDows.map(Number));
  } else if (Number.isInteger(src?.restDow) && src.restDow >= 0 && src.restDow <= 6) {
    restDows = [src.restDow];
  } else if (src && ("rest" in src || "offset" in src)) {
    restDows = [mod(1 + offset, 7)];
    offset = 0;
  } else {
    restDows = [...DEFAULT_WORKOUT_PLAN.restDows];
  }
  return { ...base, rest: restDows.length > 0,
    restDow: restDows[0] ?? null, restDows, offset };
};
function normalizeMetricHistory(arr, min, max) {
  if (!Array.isArray(arr)) return [];
  const byDate = new Map();
  for (const item of arr) {
    const date = String(item?.date || "").trim();
    const val = Number(item?.value);
    if (!METRIC_DATE_RE.test(date) || !Number.isFinite(val) || val < min || val > max) continue;
    byDate.set(date, Math.round(val * 10) / 10);
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-365)
    .map(([date, value]) => ({ date, value }));
}
export function upsertMetricHistoryLocal(hist, date, value) {
  const byDate = new Map((hist || []).map((p) => [p.date, p.value]));
  byDate.set(date, Math.round(value * 10) / 10);
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-365)
    .map(([d, v]) => ({ date: d, value: v }));
}
function normalizeMetricVal(raw, min, max) {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 10) / 10 : null;
}
// 운동 탭에서 오늘만 추가한 종목(날짜별): 루틴 자체(routines[])에 넣지 않고
// 최상위 사용자 필드로 보관한다 (최대 60일, 날짜당 20종목).
export function normalizeDailyExtra(dailyExtraIn) {
  if (!dailyExtraIn || typeof dailyExtraIn !== "object" || Array.isArray(dailyExtraIn)) return {};
  const entries = [];
  for (const [dateKey, list] of Object.entries(dailyExtraIn)) {
    if (!METRIC_DATE_RE.test(dateKey) || !Array.isArray(list)) continue;
    const seen = new Set();
    const items = [];
    for (const item of list.slice(0, 20)) {
      const name = String(item?.name || "").trim().slice(0, 80);
      const sets = Number(item?.sets);
      if (!name || seen.has(name) || !Number.isInteger(sets) || sets < 0 || sets > 10) continue;
      seen.add(name);
      const target = item?.target == null ? "" : String(item.target).trim().slice(0, 20);
      const exId = item?.id == null ? null : String(item.id).trim();
      const validId = exId && /^(db:\d+|custom:[^\s]{1,80})$/.test(exId) ? exId : null;
      let muscles;
      if (Array.isArray(item?.muscles)) {
        const cleaned = item.muscles.slice(0, 12).map((m) => [
          String(Array.isArray(m) ? m[0] : "").trim(),
          Number(Array.isArray(m) ? m[1] : NaN),
        ]).filter(([part, pct]) => part && part.length <= 40 && Number.isFinite(pct) && pct >= 0 && pct <= 100);
        if (cleaned.length === 0 || cleaned.reduce((sum, [, pct]) => sum + pct, 0) === 100) {
          muscles = cleaned;
        }
      }
      const insertAt = Number.isInteger(item?.insertAt) && item.insertAt >= 0 && item.insertAt <= 40
        ? item.insertAt : undefined;
      items.push({ name, sets, target, ...(validId ? { id: validId } : {}),
        ...(muscles !== undefined ? { muscles } : {}),
        ...(insertAt !== undefined ? { insertAt } : {}) });
    }
    if (items.length) entries.push([dateKey, items]);
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const out = {};
  for (const [dateKey, items] of entries.slice(-60)) out[dateKey] = items;
  return out;
}

// 루틴 = 일주일 사이클 하나(휴식일·할당·DAY별 종목/세트 패턴). plan 최상위
// 필드는 현재 루틴의 복사본이라 기존 계산이 그대로 동작하고, routines 목록이
// 전체 루틴을 보관한다. 패턴을 고치면 현재 루틴에 즉시 자동 저장(덮어쓰기)된다.
export function normalizeWorkoutPlan(plan = DEFAULT_WORKOUT_PLAN) {
  const src = plan || {};
  const bodyWeightKg = normalizeMetricVal(src.bodyWeightKg, 20, 300);
  const skeletalMuscleKg = normalizeMetricVal(src.skeletalMuscleKg, 5, 150);
  const bodyWeightHistory = normalizeMetricHistory(src.bodyWeightHistory, 20, 300);
  const skeletalMuscleHistory = normalizeMetricHistory(src.skeletalMuscleHistory, 5, 150);
  const dailyExtra = normalizeDailyExtra(src.dailyExtra);
  const bodyMetrics = { bodyWeightKg, skeletalMuscleKg, bodyWeightHistory, skeletalMuscleHistory, dailyExtra };
  // 마지막 루틴까지 삭제한 상태(routines: [])는 기본 루틴으로 되살리지 않는다.
  if (Array.isArray(src.routines) && src.routines.length === 0) {
    return { ...routineFields({ rest: true, restDows: [1] }), name: "",
      activeRoutineId: null, routines: [], ...bodyMetrics };
  }
  let routines = Array.isArray(src.routines) && src.routines.length
    ? src.routines.map((r, i) => ({ id: String(r?.id || `routine-${i + 1}`),
        name: String(r?.name || "푸시풀하체").slice(0, 40), ...routineFields(r) }))
    : [{ id: "routine-1", name: String(src.name || "푸시풀하체").slice(0, 40),
        ...routineFields(src) }];
  const active = routines.find((r) => r.id === src.activeRoutineId) || routines[0];
  // 최상위 필드는 현재 루틴의 작업 복사본이라, 홈에서 고친 값이 routines의
  // 옛 항목보다 우선하고 현재 루틴 항목에도 그대로 동기화된다 (자동 저장).
  const top = {};
  if (Array.isArray(src.routines) && src.routines.length) {
    for (const k of ["rest", "restDow", "restDows", "offset", "shiftHistory", "extra", "sets", "replace", "targets", "weights", "order", "blank", "cycleDays", "dayTitles"]) {
      if (k in src) top[k] = src[k];
    }
  }
  const merged = { ...active, ...top };
  // 최상위에 옛 단일 휴식일만 있으면 routines의 restDows가 이기지 않게 지운다
  if (!("restDows" in top) && ("restDow" in top || top.rest === false)) delete merged.restDows;
  const activeFields = routineFields(merged);
  const name = String(src.name || active.name).slice(0, 40);
  routines = routines.map((r) => r.id === active.id
    ? { id: r.id, name, ...activeFields } : r);
  return { ...activeFields, name, activeRoutineId: active.id, routines, ...bodyMetrics };
}
export const workoutPlanPayload = (planArg) => {
  const n = normalizeWorkoutPlan(planArg);
  const { routines, activeRoutineId, name, bodyWeightKg, skeletalMuscleKg,
    bodyWeightHistory: _bwh, skeletalMuscleHistory: _smh, dailyExtra, ...fields } = n;
  if (!routines.length) {
    return { ...fields, name: "", activeRoutineId: null, bodyWeightKg, skeletalMuscleKg, dailyExtra, routines: [] };
  }
  return { ...fields, name, activeRoutineId, bodyWeightKg, skeletalMuscleKg, dailyExtra,
    routines: routines.map((r) => r.id === activeRoutineId
      ? { id: r.id, name, ...fields } : r) };
};
// 특정 루틴(현재 루틴이 아니어도) 필드만 바꿔 전체 plan을 만든다.
// 루틴 탭 수정 폼의 자동 저장이 이 경로를 쓴다.
export function workoutPlanWithRoutine(planArg, routineId, patch) {
  const n = normalizeWorkoutPlan(planArg);
  const routines = n.routines.map((r) => {
    if (r.id !== routineId) return r;
    const next = typeof patch === "function" ? patch({ ...r }) : { ...r, ...patch };
    return { ...next, id: r.id, name: String(next.name || r.name).slice(0, 40),
      ...routineFields(next) };
  });
  const updated = routines.find((r) => r.id === routineId);
  if (!updated) return n;
  if (routineId !== n.activeRoutineId) return { ...n, routines };
  const { id: _id, name, ...fields } = updated;
  return { ...n, ...fields, name, routines };
}
function stableStringify(val) {
  if (Array.isArray(val)) return `[${val.map(stableStringify).join(",")}]`;
  if (val && typeof val === "object") {
    return `{${Object.keys(val).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`).join(",")}}`;
  }
  return JSON.stringify(val);
}
export function normalizeRoutineDraft(draft) {
  if (!draft) return null;
  const targets = {};
  for (const [day, map] of Object.entries(draft.targets || {})) {
    if (!map || typeof map !== "object") continue;
    targets[day] = {};
    for (const [k, v] of Object.entries(map)) {
      targets[day][k] = String(v ?? "").trim().slice(0, 20);
    }
  }
  const weights = normalizeWeightsMap(draft.weights);
  return {
    id: String(draft.id || ""),
    name: String(draft.name ?? "").trim().slice(0, 40),
    ...routineFields({ ...draft, targets, weights }),
  };
}
export function isRoutineDraftDirty(saved, draft) {
  if (!saved || !draft) return false;
  return stableStringify(normalizeRoutineDraft(saved))
    !== stableStringify(normalizeRoutineDraft(draft));
}
// 기준일 다음 날부터 dateIso까지(기준일 이전이면 그 반대 구간) 운동하는
// 날의 누적 개수. 연속한 운동일끼리는 정확히 1씩 늘어난다.
function trainingOrdinal(dateIso, restDows) {
  const rest = new Set(restDows);
  const days = daysSinceAnchor(dateIso);
  const n = Math.abs(days);
  const perWeek = 7 - rest.size;
  let count = Math.floor(n / 7) * perWeek;
  const rem = n % 7;
  for (let i = 0; i < rem; i++) {
    // days>0: 기준일 다음 날부터, days<0: 기준일을 끝으로 하는 구간
    const dow = days >= 0 ? mod(2 + i, 7) : mod(2 - rem + i, 7);
    if (!rest.has(dow)) count++;
  }
  return days >= 0 ? count : -count;
}
// 루틴의 DAY 목록: 사이클 길이(2~7)만큼 생성하며, DAY 7은 빈 기본 종목으로 둔다.
export function workoutDaysOf(planArg) {
  const fields = routineFields(planArg || {});
  return Array.from({ length: fields.cycleDays }, (_, i) => {
    const base = WORKOUT_DAYS[i] || { day: i + 1, title: `DAY ${i + 1}`, sub: "", exercises: [] };
    return { ...base, day: i + 1, title: fields.dayTitles[i] || base.title };
  });
}
export function effectiveOffsetAt(dateIso, planArg) {
  const fields = routineFields(planArg || {});
  let sum = Number(fields.offset) || 0;
  for (const item of fields.shiftHistory) {
    if (item.from <= dateIso) sum += item.delta;
  }
  return sum;
}
export function workoutPlanWithShiftFrom(planArg, delta, fromDateIso) {
  const before = normalizeWorkoutPlan(planArg);
  const d = Number(delta);
  if (!Number.isInteger(d) || d === 0 || !METRIC_DATE_RE.test(String(fromDateIso || ""))) return before;
  const shiftHistory = normalizeShiftHistory([...(before.shiftHistory || []), { from: fromDateIso, delta: d }]);
  return normalizeWorkoutPlan({ ...before, shiftHistory });
}
export function routineDraftWithAddedDay(draft) {
  if (!draft) return draft;
  const cur = normalizeCycleDays(draft.cycleDays);
  if (cur >= MAX_WORKOUT_CYCLE_DAYS) return draft;
  const nextCycle = cur + 1;
  const dayTitles = [...normalizeDayTitles(draft.dayTitles, cur), `DAY ${nextCycle}`];
  return { ...draft, cycleDays: nextCycle, dayTitles };
}
export function routineDraftWithDeletedDay(draft, dayNo) {
  if (!draft) return draft;
  const cur = normalizeCycleDays(draft.cycleDays);
  if (cur <= MIN_WORKOUT_CYCLE_DAYS || !Number.isInteger(dayNo) || dayNo < 1 || dayNo > cur) return draft;
  const nextCycle = cur - 1;
  const curTitles = normalizeDayTitles(draft.dayTitles, cur);
  const dayTitles = curTitles.filter((_, i) => i + 1 !== dayNo);
  const remapDayMap = (mapIn) => {
    const out = {};
    if (!mapIn || typeof mapIn !== "object") return out;
    for (const [k, v] of Object.entries(mapIn)) {
      const n = Number(k);
      if (!Number.isInteger(n) || n < 1 || n > cur || n === dayNo) continue;
      out[String(n > dayNo ? n - 1 : n)] = v;
    }
    return out;
  };
  // 기본 템플릿(blank: false)은 DAY 번호에 기본 종목이 묶여 있어, 삭제 시 남은 각 DAY의
  // 실제 종목 목록을 extra에 고정(blank: true)해야 뒤 DAY의 종목이 엉키지 않는다.
  if (!draft.blank) {
    const days = workoutDaysOf(draft);
    const extra = {};
    const targets = {};
    const weights = {};
    const order = {};
    let newDay = 1;
    for (const d of days) {
      if (d.day === dayNo) continue;
      const exList = exercisesOfPlan(d, draft);
      const key = String(newDay);
      if (exList.length) {
        extra[key] = exList.map((e) => ({
          name: e.name,
          sets: e.sets,
          target: e.target ?? "",
          ...(e.id ? { id: e.id } : {}),
          ...(e.muscles?.length ? { muscles: e.muscles } : {}),
        }));
        targets[key] = Object.fromEntries(exList.map((e) => [e.name, e.target ?? ""]));
        const dayWeights = {};
        for (const e of exList) {
          const arr = [...(e.weights || [])];
          while (arr.length && arr[arr.length - 1] == null) arr.pop();
          if (arr.length) dayWeights[e.name] = arr;
        }
        if (Object.keys(dayWeights).length) weights[key] = dayWeights;
        order[key] = exList.map((e) => e.name);
      }
      newDay += 1;
    }
    return {
      ...draft,
      blank: true,
      cycleDays: nextCycle,
      dayTitles,
      extra,
      sets: {},
      replace: {},
      targets,
      weights,
      order,
    };
  }
  return {
    ...draft,
    cycleDays: nextCycle,
    dayTitles,
    extra: remapDayMap(draft.extra),
    sets: remapDayMap(draft.sets),
    replace: remapDayMap(draft.replace),
    targets: remapDayMap(draft.targets),
    weights: remapDayMap(draft.weights),
    order: remapDayMap(draft.order),
  };
}
export function workoutRoutineForDate(dateIso, plan = DEFAULT_WORKOUT_PLAN) {
  const normalized = normalizeWorkoutPlan(plan);
  if (!normalized.routines.length) return null;
  if (normalized.restDows.includes(dowOfIso(dateIso))) return null;
  const index = trainingOrdinal(dateIso, normalized.restDows) - 1
    - effectiveOffsetAt(dateIso, normalized);
  return workoutDaysOf(normalized)[mod(index, normalized.cycleDays)];
}
export const workoutRestDows = (plan = DEFAULT_WORKOUT_PLAN) =>
  normalizeWorkoutPlan(plan).restDows;
export const workoutRestDow = (plan = DEFAULT_WORKOUT_PLAN) =>
  normalizeWorkoutPlan(plan).restDow;
export const restDaysLabel = (plan) =>
  workoutRestDows(plan).map((dow) => `${DOW[dow]}요일`).join("·");
// 휴식일을 바꿔도 루틴 순서가 끊기지 않게 offset을 맞춘다: 기준일 이후
// 첫 운동일이 바꾸기 전 첫 운동일과 같은 DAY를 받는다. 휴식이 늘어 그날이
// 쉬는 날이 되면 다음 운동일이 그 DAY를 이어받고, 휴식이 줄면 앞당겨진
// 운동일이 그 DAY를 먼저 받는다 (DAY 건너뜀·반복 없음).
export function workoutPlanWithRestDows(plan, restDows, referenceDate) {
  const before = normalizeWorkoutPlan(plan);
  const nextRestDows = sortRestDows((restDows || []).map(Number));
  const next = { ...before, rest: nextRestDows.length > 0,
    restDow: nextRestDows[0] ?? null, restDows: nextRestDows };
  if (!referenceDate) return normalizeWorkoutPlan(next);
  const firstTraining = (restSet) => {
    let d = referenceDate;
    while (restSet.includes(dowOfIso(d))) d = addDaysIso(d, 1);
    return d;
  };
  const beforeDate = firstTraining(before.restDows);
  const afterDate = firstTraining(nextRestDows);
  const beforeIndex = trainingOrdinal(beforeDate, before.restDows) - 1
    - effectiveOffsetAt(beforeDate, before);
  const cycle = before.cycleDays || WORKOUT_DAYS.length;
  const wanted = mod(trainingOrdinal(afterDate, nextRestDows) - 1 - beforeIndex, cycle);
  const oldEffective = effectiveOffsetAt(afterDate, before);
  // offset은 사이클 길이로 나눈 나머지만 할당에 영향을 주므로 기존 값과 가장 가깝게 맞춘다
  const half = Math.floor(cycle / 2);
  const delta = mod(wanted - oldEffective + half, cycle) - half;
  return normalizeWorkoutPlan({ ...next, offset: (Number(before.offset) || 0) + delta });
}


export const WORKOUT_TABS = [
  { id: "home", label: "홈" }, { id: "today", label: "운동" },
  { id: "exercises", label: "종목" },
  { id: "history", label: "기록" }, { id: "routine", label: "설정" },
];

// 세트 저장 경합 방지: 같은 세트 저장은 순차 전송하고, 전송 중 들어온
// 새 값은 대기 중인 옛 값을 교체해 최신값만 보낸다 (옛 요청이 늦게
// 도착해 최신 무게·횟수·완료·실패를 덮는 일이 없게).
export function createLatestWinsQueue(send) {
  const queues = new Map();
  const run = async (key, q) => {
    q.running = true;
    let item = q.pending;
    q.pending = null;
    while (item) {
      let error = null;
      try { await send(item); } catch (e) { error = e; }
      item.onDone?.(error, { hasNewer: !!q.pending });
      item = q.pending;
      q.pending = null;
    }
    q.running = false;
    if (!q.pending) queues.delete(key);
  };
  return {
    enqueue(key, item) {
      let q = queues.get(key);
      if (!q) { q = { running: false, pending: null }; queues.set(key, q); }
      const replaced = q.pending;
      q.pending = item;
      if (replaced && replaced !== item) replaced.onSuperseded?.();
      if (!q.running) run(key, q);
    },
    hasPending(key) {
      return key ? queues.has(key) : queues.size > 0;
    },
  };
}

// 기본 종목 세트 수 조정: plan.sets[DAY][종목명] = 세트 수 (0이면 종목 삭제)
// 종목 교체: plan.replace[DAY][원래 종목명] = { name, target?, id?, muscles? }.
// 순서·세트 수는 원래 자리 그대로 두고 종목만 바꾼다. 교체 종목의 기록은
// 그 종목의 고정 ID(db:<id> 또는 custom:<uuid>)로 연결되며, DB에 없는
// 종목은 muscles가 빈 배열이라 피로도에서 제외된다 (원래 비율 미상속).
export const exercisesOfPlan = (routine, planArg) => {
  const targetOf = (key, fallback) => {
    const v = planArg?.targets?.[routine.day]?.[key];
    return v === undefined ? fallback : v; // 빈 문자열도 목표 없음으로 유지
  };
  const weightsOf = (key, setsCount) => {
    const raw = planArg?.weights?.[routine.day]?.[key];
    const arr = Array.isArray(raw) ? raw : (raw == null || raw === "" ? [] : [raw]);
    return Array.from({ length: Math.max(0, Number(setsCount) || 0) }, (_, i) => {
      const v = arr[i];
      if (v == null || v === "") return null;
      const num = Number(v);
      return Number.isFinite(num) && num >= 0 && num <= 1000 ? Math.round(num * 100) / 100 : null;
    });
  };
  const list = [
    ...(planArg?.blank ? [] : routine.exercises)
      .map((e) => {
        const rep = planArg?.replace?.[routine.day]?.[e.name];
        const sets = planArg?.sets?.[routine.day]?.[e.name] ?? e.sets;
        return { ...e, key: e.name, id: rep?.id || null,
          ...(rep ? { name: rep.name, target: rep.target ?? e.target,
            muscles: rep.muscles || [], replacedFrom: e.name } : {}),
          target: targetOf(e.name, rep ? (rep.target ?? e.target) : e.target),
          sets, weights: weightsOf(e.name, sets) };
      })
      .filter((e) => e.sets > 0),
    ...((planArg?.extra?.[routine.day] || []).map((e) =>
      ({ ...e, custom: true, key: e.name, id: e.id || null,
        target: targetOf(e.name, e.target ?? ""),
        weights: weightsOf(e.name, e.sets) }))),
  ];
  // 카드 사이 종목 추가 위치: order[DAY]의 종목 키 순서대로 정렬하고,
  // order에 없는 종목은 기존 순서 그대로 뒤에 둔다.
  const order = planArg?.order?.[routine.day];
  if (!Array.isArray(order) || !order.length) return list;
  const rank = new Map(order.map((k, i) => [k, i]));
  return list.map((e, i) => [e, i]).sort((a, b) =>
    (rank.get(a[0].key || a[0].name) ?? order.length + a[1])
    - (rank.get(b[0].key || b[0].name) ?? order.length + b[1])).map(([e]) => e);
};
// 운동 탭에서 오늘만 추가한 종목은 루틴(exercisesOfPlan)과 분리해 해당 날짜 목록에만 끼워 넣는다.
export const exercisesOfPlanForDate = (routine, planArg, dateIso) => {
  const list = [...exercisesOfPlan(routine, planArg)];
  const daily = dateIso && Array.isArray(planArg?.dailyExtra?.[dateIso]) ? planArg.dailyExtra[dateIso] : [];
  if (!daily.length) return list;
  for (const e of daily) {
    if (!e?.name || list.some((x) => x.name === e.name)) continue;
    const item = {
      ...e,
      custom: false,
      todayOnly: true,
      key: `daily:${e.name}`,
      id: e.id || null,
      target: e.target ?? "",
      weights: Array.from({ length: Math.max(0, Number(e.sets) || 0) }, () => null),
    };
    const idx = Number.isInteger(e.insertAt)
      ? Math.max(0, Math.min(e.insertAt, list.length))
      : list.length;
    list.splice(idx, 0, item);
  }
  return list;
};
export function withDailyExtra(planArg, dateIso, updater) {
  const n = normalizeWorkoutPlan(planArg);
  const nextDaily = { ...(n.dailyExtra || {}) };
  const currentList = Array.isArray(nextDaily[dateIso])
    ? nextDaily[dateIso].map((item) => ({ ...item }))
    : [];
  const updatedList = updater(currentList);
  if (updatedList.length) nextDaily[dateIso] = updatedList;
  else delete nextDaily[dateIso];
  return normalizeWorkoutPlan({ ...n, dailyExtra: nextDaily });
}
export function removeDailyExtraItem(list, name) {
  const idx = list.findIndex((e) => e.name === name);
  if (idx < 0) return list;
  const removed = list[idx];
  const hasPos = Number.isInteger(removed.insertAt);
  return list
    .filter((_, i) => i !== idx)
    .map((e, i) => (hasPos && i >= idx && Number.isInteger(e.insertAt) && e.insertAt > removed.insertAt
      ? { ...e, insertAt: e.insertAt - 1 }
      : e));
}
