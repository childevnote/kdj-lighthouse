// 운동 루틴 체크 — DAY 1~6 순서 유지, 휴식일 편집·삭제, 순서 밀기/당기기,
// 종목 추가, 세트별 무게·횟수·실패지점 기록. 설정(plan)은 DB settings.workout_plan.
import { $, api, apiWrite, esc, iso, todayIso, addDaysIso, DOW, friendlyErrorMessage, navigateTo, colorOf } from "../core.js";
import { pageHead, progressBar, statBlock, openGenericModal, showConfirm, showPrompt, segTabs, emptyState, skeletonHtml, filterChips } from "../components.js";
import { BODY_FRONT, BODY_BACK } from "../body-map.js";
import { syncIndicatorNow } from "../motion.js";
import { barChart, bindTips, sparkline, openInfoModal } from "../ui.js";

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

export const MAX_WORKOUT_REST_DAYS = 4;
export const MIN_WORKOUT_CYCLE_DAYS = 2;
export const MAX_WORKOUT_CYCLE_DAYS = 7;
// 루틴별 DAY 사이클 길이(2~7, 기존 기본 루틴 6·새 빈 루틴 기본 2)와 DAY 제목(dayTitles).
// 사이클 길이만큼 DAY 1~cycleDays가 돌고, 제목도 루틴마다 다르게 표시한다.
export const DEFAULT_DAY_TITLES = [...WORKOUT_DAYS.map((d) => d.title), "DAY 7"];
export const DEFAULT_WORKOUT_PLAN = { rest: true, restDow: 1, restDows: [1], offset: 0, shiftHistory: [], extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {}, blank: false, cycleDays: 6, dayTitles: DEFAULT_DAY_TITLES.slice(0, 6) };
// 빈 루틴: 기본 DAY 종목 없이 2일 사이클로 시작한다. 종목이 하나도 없어도 그대로 저장된다.
export const emptyWorkoutRoutineFields = () => ({ rest: true, restDow: 1, restDows: [1],
  offset: 0, shiftHistory: [], extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {}, blank: true,
  cycleDays: MIN_WORKOUT_CYCLE_DAYS, dayTitles: DEFAULT_DAY_TITLES.slice(0, MIN_WORKOUT_CYCLE_DAYS) });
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
const normalizeCycleDays = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= MIN_WORKOUT_CYCLE_DAYS && n <= MAX_WORKOUT_CYCLE_DAYS ? n : 6;
};
const normalizeDayTitles = (titles, cycleDays) => Array.from({ length: cycleDays }, (_, i) => {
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
const mod = (n, m) => ((n % m) + m) % m;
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
function upsertMetricHistoryLocal(hist, date, value) {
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
const restDaysLabel = (plan) =>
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
// 세부 부위별 지근(Type I) 비율 대표값과 손상 민감도 보정 (근거는 위 주석).
export const FATIGUE_TYPE_I = {
  "전면 삼각근": 0.57, "측면 삼각근": 0.57, "후면 삼각근": 0.60,
  "대흉근 상부": 0.45, "대흉근 중부": 0.45, "대흉근 하부": 0.45,
  "이두근": 0.46, "상완근": 0.66,
  "전완 굴곡근": 0.55, "전완 신전근": 0.50,
  "상복근": 0.46, "중복근": 0.46, "하복근": 0.46,
  "외복사근": 0.55, "내복사근": 0.55,
  "대퇴직근": 0.38, "외측광근": 0.46, "내측광근": 0.53,
  "박근": 0.66, "장내전근": 0.58,
  "장요근": 0.45, "대퇴근막장근": 0.55,
  "전경골근": 0.74, "장지신근": 0.65,
  "승모근 상부": 0.54, "승모근 중부": 0.54, "승모근 하부": 0.54,
  "광배근 상부": 0.51, "광배근 하부": 0.51,
  "능형근": 0.45, "대원근": 0.50, "소원근": 0.55,
  "삼두근 장두": 0.40, "삼두근 외측두": 0.33, "삼두근 내측두": 0.35,
  "척추기립근": 0.61, "대둔근": 0.52, "중둔근": 0.60,
  "대퇴이두근": 0.54, "반건양근": 0.48, "반막양근": 0.49,
  "비복근 내측두": 0.44, "비복근 외측두": 0.51, "가자미근": 0.81,
};
const FATIGUE_SUSCEPTIBILITY = {
  "이두근": 1.15, "상완근": 1.15,
  "삼두근 장두": 1.15, "삼두근 외측두": 1.15, "삼두근 내측두": 1.15,
  "대퇴이두근": 1.15, "반건양근": 1.15, "반막양근": 1.15,
  "척추기립근": 1.20,
  "대흉근 상부": 1.05, "대흉근 중부": 1.05, "대흉근 하부": 1.05,
  "광배근 상부": 1.05, "광배근 하부": 1.05, "대둔근": 1.05,
  "대퇴직근": 0.95, "외측광근": 0.95, "내측광근": 0.95,
  "가자미근": 0.90, "전경골근": 0.90,
};
// 부위별 회복 시간상수 τ와 반감기(일). 지근 비율이 높을수록 τ가 짧다.
export function fatigueRecoveryOf(part) {
  const typeI = FATIGUE_TYPE_I[part] ?? 0.50;
  const tauDays = (2.8 - 1.8 * typeI) * (FATIGUE_SUSCEPTIBILITY[part] ?? 1);
  return { typeI, tauDays, halfLifeDays: tauDays * Math.LN2 };
}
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
export function exerciseGroupShare(muscles, groupId) {
  const group = WORKOUT_MUSCLE_GROUPS.find((g) => g.id === groupId);
  if (!group || group.id === "all") return 100;
  const parts = new Set(group.parts);
  return expandMuscleParts(muscles)
    .reduce((sum, [part, pct]) => sum + (parts.has(part) ? pct : 0), 0);
}
export const muscleGroupOfPart = (part) =>
  WORKOUT_MUSCLE_GROUPS.find((g) => g.parts.includes(part))?.id || null;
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
      const group = WORKOUT_MUSCLE_GROUPS.find((g) => g.parts.includes(part));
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
      label: WORKOUT_MUSCLE_GROUPS.find((g) => g.id === id)?.label || id,
      share: value / mapped * 100,
    }))
    .sort((a, b) => b.share - a.share);
  return ranked.filter((r, i) => i === 0 || r.share >= 5).slice(0, 3);
}
export function workoutHistoryPartSummary(logRows, planArg, targets) {
  const shown = workoutHistoryTopParts(logRows, planArg, targets);
  if (!shown.length) return "부위 정보 없음";
  return shown.map((r) => `${r.label} ${Math.round(r.share)}%`).join(" · ");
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
    for (const r of WORKOUT_DAYS) {
      const found = r.exercises.find((e) => e.name === name);
      if (found) return found.muscles;
    }
  }
  return [];
}
// 횟수가 0이거나 비어 있는 세트는 기록이 아니다 (저장·계산·표시 전부 제외)
export const isWorkoutSetRecorded = (l) => Number(l?.reps) > 0;
export function muscleFatigue(logRows, planArg, asOfDate, targets) {
  const acc = new Map(FATIGUE_PARTS.map((part) => [part, { part, residual: 0, lastDate: null }]));
  for (const l of logRows || []) {
    if (!l.done || !isWorkoutSetRecorded(l) || l.date > asOfDate) continue;
    const ageDays = Math.max(0, Math.round(
      (Date.parse(asOfDate + "T00:00:00Z") - Date.parse(l.date + "T00:00:00Z")) / 86400000));
    if (ageDays > 14) continue;
    const intensity = l.to_failure ? 1.25 : 1.0;
    const repFactor = Math.min(1.3, Math.max(0.7, (Number(l.reps) || 10) / 10));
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
    fatigue: Math.min(100, Math.round(row.residual / 8 * 100)),
    daysAgo: row.lastDate ? Math.max(0, Math.round(
      (Date.parse(asOfDate + "T00:00:00Z") - Date.parse(row.lastDate + "T00:00:00Z")) / 86400000)) : null,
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

// ---------- 운동 볼륨·연속 운동주 ----------
// 볼륨 = 완료 세트의 부하(kg) × 횟수 합계.
// 맨몸 부하 = 체중 × 체중 비율. 맨몸 종목은 무게를 입력하지 않는다.
// 어시스트 종목만 보조 무게를 입력하고, 그만큼 부하에서 뺀다(0 아래로는 안 감).
// 체중을 입력하지 않으면 맨몸·어시스트 볼륨은 넣지 않는다.
// 체중 비율 근거: 푸시업 계열은 Ebben et al. 2011(J Strength Cond Res)
// 포스플레이트 실측(일반 0.64·무릎 0.49·손 올림 0.55·발 올림 0.70),
// 그 외는 de Leva 1996(J Biomechanics) 신체 분절 질량에서 바닥·바에 고정된
// 분절을 뺀 값이다 (풀업·딥스: 손·전완 제외 0.95, 스쿼트·런지: 하퇴·발
// 제외 0.88, 한쪽 다리: 지지 하퇴·발 제외 0.94, 카프 레이즈: 발 제외 0.97,
// 행잉 레그 레이즈: 양다리 전체 0.32). 키는 비율에 거의 영향을 주지 않아 쓰지 않는다.
export function bodyweightLoadFactor(name) {
  const n = String(name || "").replace(/\s+/g, "");
  if (/무릎.*(푸시업|팔굽혀펴기)|니푸시업/.test(n)) return 0.49;
  if (/(인클라인|손올린).*(푸시업|팔굽혀펴기)/.test(n)) return 0.55;
  if (/(디클라인|발올린).*(푸시업|팔굽혀펴기)/.test(n)) return 0.70;
  if (/푸시업|팔굽혀펴기|push-?up/i.test(n)) return 0.64;
  if (/풀업|친업|턱걸이|pull-?up|chin-?up/i.test(n)) return 0.95;
  if (/벤치딥|체어딥|chairdip/i.test(n)) return 0.65;
  if (/딥스|딥\b|dips?\b/i.test(n)) return 0.95;
  if (/행잉.*레그레이즈|hanginglegraise/i.test(n)) return 0.32;
  if (/불가리안|피스톨|한쪽.*스쿼트|스텝업|step-?up/i.test(n)) return 0.94;
  if (/카프레이즈|calfraise/i.test(n)) return 0.97;
  if (/맨몸.*(스쿼트|런지)|에어스쿼트|워킹런지|런지|lunge/i.test(n)) return 0.88;
  if (/크런치|싯업|sit-?up|crunch/i.test(n)) return 0.35;
  if (/버피|burpee/i.test(n)) return 0.88;
  if (/인버티드로우|invertedrow/i.test(n)) return 0.55;
  return null;
}
export function isAssistedExercise(name) {
  return /어시스트|어시스티드|보조|assisted/i.test(String(name || ""));
}
export function isBodyweightExercise(name) {
  return bodyweightLoadFactor(name) != null;
}
// 덤벨 종목은 한쪽 무게(kg)로 입력·표시하고, 볼륨·1RM 등 합계 계산 시 ×2(양손 합계)를 적용한다. 바벨 1RM 환산 시 양손 합계 ÷0.85를 적용한다.
export function isDumbbellExercise(name) {
  const s = String(name || "");
  if (/덤벨|dumbbell|\bdb\b/i.test(s)) return true;
  if (/케이블|머신|로프|바벨|cable|machine|rope|barbell/i.test(s)) return false;
  return /해머\s*컬|hammer\s*curl|아놀드\s*프레스|arnold\s*press/i.test(s);
}
export function dumbbellMultiplier(name) {
  return !isAssistedExercise(name) && !isBodyweightExercise(name) && isDumbbellExercise(name) ? 2 : 1;
}
export function workoutSetLoad(log, bodyWeightKg) {
  const weight = Number(log?.weight) || 0;
  const factor = bodyweightLoadFactor(log?.exercise);
  if (factor == null) return Math.max(0, weight * dumbbellMultiplier(log?.exercise));
  const bw = Number(bodyWeightKg);
  if (!Number.isFinite(bw) || bw <= 0) return 0;
  const assist = isAssistedExercise(log?.exercise) ? weight : 0;
  return Math.max(0, bw * factor - assist);
}
export function workoutSetVolume(log, bodyWeightKg) {
  const reps = Number(log?.reps) || 0;
  return workoutSetLoad(log, bodyWeightKg) * reps;
}
// 세트 자극 총량 = 강도계수(실패지점 1.25 / 일반 1.0) × 횟수계수(0.7~1.3) × 중량계수(√(부하÷40), 0.6~2.0; 무중량 1.0).
// 부하(kg)와 횟수를 중복 곱셈 없이 각각 반영하고, 고중량 다관절 종목이 소근육 고립 종목을 과도하게 압도하지 않게 제곱근 압축을 적용한다.
export function workoutSetStimulus(log, bodyWeightKg) {
  const intensity = log?.to_failure ? 1.25 : 1.0;
  const repFactor = Math.min(1.3, Math.max(0.7, (Number(log?.reps) || 10) / 10));
  const load = workoutSetLoad(log, bodyWeightKg);
  const loadFactor = load > 0 ? Math.min(2.0, Math.max(0.6, Math.sqrt(load / 40))) : 1.0;
  return intensity * repFactor * loadFactor;
}
// 기록 표시: 맨몸은 무게 없이, 어시스트는 보조 무게를 -로, 덤벨은 한쪽 무게로 표시한다.
export function workoutSetLoadLabel(log) {
  if (isAssistedExercise(log?.exercise)) {
    return log?.weight != null ? `보조 -${log.weight}kg` : "보조 없음";
  }
  if (isBodyweightExercise(log?.exercise)) return "맨몸";
  if (log?.weight == null) return "맨몸";
  if (isDumbbellExercise(log?.exercise)) return `한쪽 ${log.weight}kg`;
  return `${log.weight}kg`;
}

// ---------- 3대 운동(스쿼트·벤치프레스·데드리프트) 1RM 예측 & 종목별 e1RM ----------
// 근거:
// - 1RM 추정식(반복 구간별 공식 적용):
//   * 저반복(1~6회): Brzycki(1993) — W × 36 ÷ (37 − R)
//   * 중반복(7~14회): Epley(1985) — W × (1 + R ÷ 30)
//   * 고반복(15회 이상): O'Conner(1989) — W × (1 + R ÷ 40)
// - 레그 프레스 반복-강도 보정: Nuzzo et al. 2024 (Sports Med 54:303–321, 269편 메타회귀) —
//   80% 1RM에서 레그 프레스는 벤치프레스 대비 약 1.48배 많은 반복이 가능하므로 유효 반복수에 0.68 보정.
// - 근육군 유사도 기반 가중 블렌딩: 직접 바벨 기록(Tier 1)이 없을 때, 같은 기능 근육군을
//   사용하는 모든 기록 종목을 코사인 유사도(sim)로 비교해 tierWeight × sim² 비중으로 합산한다.
//   비중이 적은 보조·고립 종목은 sim²로 반영 강도가 크게 줄고, 무관 종목(sim = 0)은 제외된다.
// - 유사 종목→바벨 환산:
//   * 덤벨(한쪽 입력 ×2 = 양손 합계) → 바벨: 양손 합계 ÷ 0.85 (사용자 기준 · Saeterbakken et al. 2011, J Sports Sci)
//   * 인클라인 프레스 → 플랫 벤치: ÷ 0.83 (Rodríguez-Ridao et al. 2020, IJERPH)
//   * 클로즈그립 벤치: ÷ 0.90 (Wagner et al. 1992) · 스미스 벤치: ÷ 0.97 / 스미스 스쿼트: × 0.92 (Cotterman et al. 2005)
//   * 프론트 스쿼트 → 백 스쿼트: ÷ 0.80 (Gullett et al. 2009, JSCR)
//   * 레그 프레스 → 백 스쿼트: (LP - 16.1) / 1.66 (Wong et al. 2010, JSCR)
//   * 트랩바 → 컨벤셔널 데드: ÷ 1.08 (Swinton et al. 2011, JSCR) · RDL/SLDL: ÷ 0.75
//   * 스쿼트↔데드리프트 교차 추정: 1.15 비율 (Ebben et al. 2008 / Wong et al. 2010)
export function estimateSet1RM(weight, reps, { repScale = 1 } = {}) {
  const w = Number(weight);
  const rawReps = Number(reps);
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(rawReps) || rawReps < 1) return 0;
  if (rawReps === 1) return w;
  const effReps = rawReps * repScale;
  if (!Number.isFinite(effReps) || effReps <= 1) return w;
  if (effReps <= 6) return (w * 36) / (37 - effReps); // Brzycki (저반복 1~6회)
  if (effReps <= 14) return w * (1 + effReps / 30); // Epley (중반복 7~14회)
  return w * (1 + effReps / 40); // O'Conner (고반복 15회 이상)
}

// 중량 기반 1RM 추정이 의미 없는 종목(맨몸·어시스트·유산소·등척성 홀드·코어·스트레칭) 판별
const NON_1RM_EXERCISE_RE = /트레드밀|러닝|런닝|달리기|조깅|걷기|인클라인\s*워킹|사이클|싸이클|자전거|스핀|스텝밀|천국의\s*계단|일립티컬|로잉\s*머신|에르고|에어\s*바이크|줄넘기|점핑|유산소|인터벌|hiit|cardio|treadmill|running|cycling|stair|elliptical|rowing\s*machine|jump\s*rope|ski\s*erg|플랭크|plank|데드\s*행|dead\s*hang|매달리기|월\s*싯|wall\s*sit|할로우|hollow|엘\s*싯|l-?sit|버드\s*독|bird\s*dog|데드\s*버그|dead\s*bug|슈퍼맨|superman|스태틱|홀드|hold|버티기|파머스\s*워크|farmer|레그\s*레이즈|leg\s*raise|ab\s*슬라이드|ab\s*wheel|ab\s*roller|롤\s*아웃|rollout|러시안\s*트위스트|russian\s*twist|마운틴\s*클라이머|mountain\s*climber|바이시클|bicycle|v-?\s*업|브이\s*업|니\s*(업|레이즈)|knee\s*(up|raise)|토\s*투\s*바|toes?\s*to\s*bar|플러터\s*킥|flutter\s*kick|시저스|scissor|힐\s*터치|팔로프|pallof|스트레칭|stretch|폼롤러|foam\s*roll|모빌리티|mobility|워밍업|warm\s*up|쿨다운|cool\s*down|밴드\s*풀\s*어파트|band\s*pull|외회전|내회전|로테이터|회전근개/i;
export function isMeaningful1RMExercise(name) {
  const raw = String(name || "").trim();
  if (!raw) return false;
  if (isBodyweightExercise(raw) || isAssistedExercise(raw)) return false;
  if (NON_1RM_EXERCISE_RE.test(raw)) return false;
  return true;
}

// 단일 종목의 완료 세트 중 구간별 1RM 공식(Brzycki·Epley·O'Conner) 최고 예상 1RM(kg). 중량·1RM이 무의미한 종목은 null.
export function estimateExerciseE1RM(sets, name) {
  if (!isMeaningful1RMExercise(name)) return null;
  const mult = dumbbellMultiplier(name);
  let best = 0;
  for (const l of sets || []) {
    if (!l?.done) continue;
    const w = Number(l.weight);
    const reps = Number(l.reps);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(reps) || reps < 1) continue;
    const est = estimateSet1RM(w * mult, reps);
    if (est > best) best = est;
  }
  return best > 0 ? Math.round(best) : null;
}

const BIG3_DUMBBELL_RATIO = 0.85;
const BIG3_TIER_WEIGHT = { 2: 1.0, 3: 0.55, 4: 0.25 };
const BIG3_CROSS_WEIGHT = { 1: 0.10, 2: 0.12, 3: 0.06 };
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
    if (isTrap) return { lift: "deadlift", tier: 2, convert: (v) => v / 1.08 };
    if (isRdl) {
      if (isDb) return { lift: "deadlift", tier: 2, convert: (v) => v / (0.75 * BIG3_DUMBBELL_RATIO) };
      if (isSmith) return { lift: "deadlift", tier: 2, convert: (v) => (v * 0.92) / 0.75 };
      if (!isMachine && !/브이|vsquat/.test(n)) return { lift: "deadlift", tier: 2, convert: (v) => v / 0.75 };
      return { lift: "deadlift", tier: 3, convert: (v) => (v * 0.85) / 0.75 };
    }
    if (isDb) return { lift: "deadlift", tier: 2, convert: (v) => v / BIG3_DUMBBELL_RATIO };
    if (isSmith) return { lift: "deadlift", tier: 2, convert: (v) => v * 0.92 };
    if (isHalf) return { lift: "deadlift", tier: 2, convert: (v) => v * 0.85 };
    if (isMachine) return { lift: "deadlift", tier: 3, convert: (v) => v * 0.85 };
    return null;
  }
  if (/힙스러스트|힙쓰러스트|hipthrust/.test(n) && !isSingle) {
    return { lift: "deadlift", tier: 3, convert: (v) => v * 0.80 };
  }

  // 2) 스쿼트 · 레그 프레스 계열
  if (/레그프레스|legpress/.test(n)) {
    const lpToSquat = (lp) => (lp > 32 ? (lp - 16.1) / 1.66 : lp * 0.50);
    if (isSingle) {
      return { lift: "squat", tier: 3, repScale: 0.68, convert: (v) => lpToSquat(v * 2 * 0.90) };
    }
    return { lift: "squat", tier: 3, repScale: 0.68, convert: lpToSquat };
  }
  if (/스쿼트|squat/.test(n)) {
    if (/불가리안|스플릿|bulgarian|splitsquat/.test(n)) {
      return { lift: "squat", tier: 4, useBodyweight: true, bwFallback: 0.94, convert: (v) => v / 0.75 };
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
        ? { lift: "squat", tier: 2, convert: (v) => (v * 0.92) / 0.80 }
        : { lift: "squat", tier: 2, convert: (v) => v / 0.80 };
    }
    if (isZercher) return { lift: "squat", tier: 2, convert: (v) => v / 0.82 };
    if (isSmith) return { lift: "squat", tier: 2, convert: (v) => v * 0.92 };
    if (isDb) return { lift: "squat", tier: 2, convert: (v) => v / BIG3_DUMBBELL_RATIO };
    if (isGoblet) return { lift: "squat", tier: 2, convert: (v) => v / 0.65 };
    if (isGuided && !/리버스|reverse/.test(n)) return { lift: "squat", tier: 2, convert: (v) => v * 0.83 };
    return null;
  }

  // 3) Tier 4 보조·고립 종목 (부위 유사도 sim² 가중 반영)
  if (/펙덱|pecdeck/.test(n)) {
    return { lift: "bench", tier: 4, convert: (v) => v / 0.87 };
  }
  if (/플라이|fly|크로스오버|crossover/.test(n) && !/리어|리버스|후면|rear|reverse/.test(n)) {
    return { lift: "bench", tier: 4, convert: (v) => v / (isDb ? 0.48 : 0.50) };
  }
  if (/오버헤드프레스|숄더프레스|밀리터리프레스|아놀드프레스|overheadpress|shoulderpress|militarypress|arnoldpress/.test(n) && !isSingle) {
    return { lift: "bench", tier: 4, convert: (v) => (isDb ? v / BIG3_DUMBBELL_RATIO : v) / 0.65 };
  }
  if (/트라이셉|삼두|푸시다운|pushdown|스컬크러셔|skullcrusher|라잉트라이셉|클로즈그립푸시/.test(n)
    || (/익스텐션|extension/.test(n) && !/레그|leg|백|back|허리|하이퍼|hyper|힙|hip/.test(n))) {
    if (isSingle) return null;
    return { lift: "bench", tier: 4, convert: (v) => v / 0.52 };
  }
  if (/런지|스텝업|lunge|step-?up/.test(n)) {
    return { lift: "squat", tier: 4, useBodyweight: true, convert: (v) => v / 0.75 };
  }
  if (/레그익스텐션|legextension/.test(n) && !isSingle) {
    return { lift: "squat", tier: 4, repScale: 0.85, convert: (v) => v / 0.72 };
  }
  if (/레그컬|legcurl/.test(n) && !isSingle) {
    return { lift: "deadlift", tier: 4, repScale: 0.85, convert: (v) => v / 0.52 };
  }
  if (/굿모닝|goodmorning/.test(n)) {
    return { lift: "deadlift", tier: 4, convert: (v) => v / 0.55 };
  }
  if (/백익스텐션|하이퍼익스텐션|backextension|hyperextension/.test(n)) {
    return { lift: "deadlift", tier: 4, useBodyweight: true, bwFallback: 0.55, convert: (v) => v / 0.45 };
  }
  if (/바벨로우|티바로우|펜들레이로우|barbellrow|t-?barrow|pendlayrow/.test(n)) {
    return { lift: "deadlift", tier: 4, convert: (v) => v / 0.58 };
  }

  // 4) 벤치프레스 · 가슴 프레스 계열
  if (/컬|curl|레이즈|raise|트위스트|twist|로우|row|크런치|crunch|숄더|shoulder|오버헤드|아놀드|밀리터리|military|풀오버|pullover/.test(n)) {
    return null;
  }
  if (/벤치프레스|benchpress|체스트프레스|chestpress|인클라인.*프레스|디클라인.*프레스|가슴프레스/.test(n)) {
    if (isSingle || /케이블|cable|플로어|floor/.test(n)) return null;
    if (isMachine || /체스트프레스|chestpress/.test(n)) {
      if (isDb) {
        const mod = isIncline ? 0.83 : isDecline ? 1.05 : 1;
        return { lift: "bench", tier: 2, convert: (v) => v / (BIG3_DUMBBELL_RATIO * mod) };
      }
      const mod = isIncline ? 0.83 : isDecline ? 1.05 : 1;
      return { lift: "bench", tier: 3, convert: (v) => (v * 0.85) / mod };
    }
    if (isDb) {
      const mod = isIncline ? 0.83 : isDecline ? 1.05 : 1;
      return { lift: "bench", tier: 2, convert: (v) => v / (BIG3_DUMBBELL_RATIO * mod) };
    }
    if (isSmith) {
      const mod = isIncline ? 0.83 : isDecline ? 1.05 : isClose ? 0.90 : 1;
      return { lift: "bench", tier: 2, convert: (v) => v / (0.97 * mod) };
    }
    if (isIncline) return { lift: "bench", tier: 2, convert: (v) => v / 0.83 };
    if (isDecline) return { lift: "bench", tier: 2, convert: (v) => v / 1.05 };
    if (isClose) return { lift: "bench", tier: 2, convert: (v) => v / 0.90 };
    return { lift: "bench", tier: 1, convert: (v) => v };
  }
  // 딥스·푸시업: 체중 입력 시 3순위 보조 추정 (벤치/체어/어시스트/머신 제외)
  if (/딥스|딥$|dips?$/.test(n) && !/벤치|체어|어시스트|보조|머신|케이블|링/.test(n)) {
    return { lift: "bench", tier: 3, useBodyweight: true, convert: (v) => v * 0.78 };
  }
  if (/푸시업|팔굽혀펴기|push-?up/.test(n) && !/무릎|니|파이크|코브라/.test(n)) {
    return { lift: "bench", tier: 3, useBodyweight: true, convert: (v) => v * 0.95 };
  }
  return null;
}

export function estimateBig3(logRows, planArg = DEFAULT_WORKOUT_PLAN, targets = null, asOfDate = todayIso()) {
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
    const recent = ageDays <= 90;
    const lowRep = reps <= 12;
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
        const crossKg = spec.lift === "squat" ? kg * 1.15 : kg / 1.15;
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

    // 명시 규칙에 없는 DB 종목: 부위 유사도(cosSim >= 0.20) 기반 일반 보조 추정
    if (!muscles.length) continue;
    const rawName = String(l.exercise || "").replace(/\s+/g, "").toLowerCase();
    if (/원암|원레그|싱글|한팔|한다리|onearm|oneleg|single/.test(rawName)) continue;
    const load = resolveEffectiveLoad(l, null);
    if (!Number.isFinite(load) || load <= 0) continue;
    const raw1rm = estimateSet1RM(load, reps);
    if (!Number.isFinite(raw1rm) || raw1rm <= 0) continue;
    const isDb = isDumbbellExercise(l.exercise);
    const isMachineOrCable = /머신|machine|케이블|cable|스미스|smith/.test(rawName);
    for (const lift of ["squat", "bench", "deadlift"]) {
      const { cosSim, primaryShare } = big3MuscleSimilarity(muscles, lift);
      if (cosSim < 0.20) continue;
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
  const done = (logRows || []).filter((l) => l.done && isWorkoutSetRecorded(l) && l.date <= asOfDate);
  const weekKeys = [...new Set(done.map((l) => mondayKeyOf(l.date)))].sort();
  const weekSet = new Set(weekKeys);
  const thisMonday = mondayKeyOf(asOfDate);
  const prevMonday = addDaysIso(thisMonday, -7);
  const thisWeekDone = weekSet.has(thisMonday);
  let current = 0;
  for (let m = thisWeekDone ? thisMonday : prevMonday; weekSet.has(m); m = addDaysIso(m, -7)) current += 1;
  let longest = 0; let run = 0; let prev = null;
  for (const m of weekKeys) {
    run = prev && addDaysIso(prev, 7) === m ? run + 1 : 1;
    longest = Math.max(longest, run); prev = m;
  }
  const thisWeekRows = done.filter((l) => mondayKeyOf(l.date) === thisMonday);
  return {
    current, longest, thisWeekDone,
    nextWeekStreak: thisWeekDone ? current : current + 1,
    activeWeeks: weekKeys.length,
    thisWeekDays: new Set(thisWeekRows.map((l) => l.date)).size,
    thisWeekSets: thisWeekRows.length,
    thisWeekVolume: Math.round(thisWeekRows.reduce(
      (sum, l) => sum + workoutSetVolume(l, bodyWeightKg), 0)),
    weekDayDone: Array.from({ length: 7 }, (_, i) =>
      done.some((l) => l.date === addDaysIso(thisMonday, i))),
    lastDate: done.length ? done.map((l) => l.date).sort().at(-1) : null,
  };
}

let selectedDate = todayIso();
let fatigueListOpen = false;
let logs = [];
let plan = { ...DEFAULT_WORKOUT_PLAN, extra: {}, sets: {}, replace: {} };
let targetMuscles = {}; // D1 종목 타깃 비율 (종목명/별칭 -> [[근육, %], ...])
let targetIds = {}; // D1 종목 고정 ID (종목명/별칭 -> exercise_muscle_targets.id)
let targetAliases = {}; let targetStatus = {}; let targetCount = 0;
let targetsLoaded = false; let targetsPromise = null;
let pickerDataPromise = null;
let historyLogs = null; let catalogQuery = ""; let catalogGroup = "all"; let historyGroup = "all"; let volumeMode = "month";
let routineStatMode = "sets";
let historyOpenDates = new Set(); // 기록 탭 날짜 카드 펼침 상태 (기본 전부 접힘)
let exerciseCols = 2; let exerciseColsLoaded = false; let muscleDetailOpen = false;
let editingRoutineId = null; let editingDraft = null; let editingDay = 1; let savingRoutineEdit = false; // 루틴 탭 수정 폼 임시 상태 (수정완료 전 미저장)
const cloneRoutine = (r) => JSON.parse(JSON.stringify(r));
const clearRoutineEdit = () => { editingRoutineId = null; editingDraft = null; editingDay = 1; };
const startRoutineEdit = (r) => { editingRoutineId = r.id; editingDraft = cloneRoutine(r); editingDay = 1; };
const isEditingDirty = () => {
  if (!editingRoutineId || !editingDraft) return false;
  const saved = normalizeWorkoutPlan(plan).routines.find((r) => r.id === editingRoutineId);
  return saved ? isRoutineDraftDirty(saved, editingDraft) : false;
};
const loadExerciseCols = () => {
  if (exerciseColsLoaded) return;
  exerciseColsLoaded = true;
  try { if (localStorage.getItem("workout-exercise-cols") === "4") exerciseCols = 4; } catch {}
};
export const WORKOUT_TABS = [
  { id: "home", label: "홈" }, { id: "today", label: "운동" },
  { id: "exercises", label: "종목" },
  { id: "history", label: "기록" }, { id: "routine", label: "설정" },
];
const workoutTab = () => {
  const t = new URLSearchParams(location.search).get("tab");
  if (t === "settings") return "routine";
  return WORKOUT_TABS.some((x) => x.id === t) ? t : "home";
};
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
const saveTimers = new Map(); // key -> { timer, payload } (입력 시점 스냅샷)
const pendingSetPayloads = new Map(); // key -> 전송 대기·전송 중 최신 확정값
const draftSetPayloads = new Map(); // key -> 횟수 없어 DB에 못 넣는 화면 초안
const confirmedSetPayloads = new Map(); // key -> 서버 확정값 (없으면 null)
let deferredSummaryRefresh = null;
let workoutRenderSeq = 0;
let planSaveSeq = 0;
let planSavePending = 0;
let bodyWeightTimer = null;
let skeletalMuscleTimer = null;

const dowOf = (dateIso) => new Date(dateIso + "T00:00:00").getDay();
const mondayOf = (dateIso) => {
  const d = new Date(dateIso + "T00:00:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return iso(d);
};
const routineOf = (dateIso) => workoutRoutineForDate(dateIso, plan);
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
// 종목 고정 ID 확정: 저장된 ID > DB ID > (추가·교체·오늘만 추가 종목은 custom:<이름> 레거시,
// 루틴 기본 종목은 routine:<이름>). 기록 조회·저장은 이 ID 기준이다.
const exerciseIdOf = (exercise) => exercise.id
  || (targetIds[exercise.name] != null ? `db:${targetIds[exercise.name]}`
    : exercise.custom || exercise.todayOnly || exercise.replacedFrom ? `custom:${exercise.name}`
    : `routine:${exercise.name}`);
const logExerciseId = (l) => l.exercise_id
  || (targetIds[l.exercise] != null ? `db:${targetIds[l.exercise]}` : `custom:${l.exercise}`);
const exercisesOf = (routine, dateIso = null) =>
  dateIso ? exercisesOfPlanForDate(routine, plan, dateIso) : exercisesOfPlan(routine, plan);
const totalSetsOf = (routine, dateIso = null) =>
  exercisesOf(routine, dateIso).reduce((s, e) => s + e.sets, 0);
const logKey = (date, exerciseId, setNo) => `${date}|${exerciseId}|${setNo}`;
const fmtDate = (dateIso) => {
  const d = new Date(dateIso + "T00:00:00");
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${DOW[d.getDay()]}요일`;
};

// 확정·초안 값을 로컬 기록에 반영한다. 횟수 없는 초안은 기록으로 세지
// 않되(통계·피로도는 isWorkoutSetRecorded로 거른다) 화면 값은 유지한다.
function applySetPayloadToLogs(payload, { committed = true } = {}) {
  const key = logKey(payload.date, payload.exercise_id, payload.set_no);
  const idx = logs.findIndex((l) => logKey(l.date, logExerciseId(l), l.set_no) === key);
  if (committed && !isWorkoutSetRecorded(payload)) {
    if (idx >= 0) logs.splice(idx, 1);
  } else if (idx >= 0) {
    logs[idx] = { ...logs[idx], ...payload };
  } else {
    logs.push({ ...payload });
  }
  historyLogs = logs;
}
function updateSetRowVisual(el, payload) {
  const row = el?.querySelector?.(
    `.workout-set[data-exercise-id="${CSS.escape(payload.exercise_id)}"][data-set="${payload.set_no}"]`);
  if (!row) return;
  row.classList.toggle("done", !!payload.done);
  row.querySelector(".workout-done-check")?.classList.toggle("active", !!payload.done);
  row.querySelector(".workout-failure-check")?.classList.toggle("active", !!payload.to_failure);
  const doneInput = row.querySelector('[data-field="done"]');
  const failureInput = row.querySelector('[data-field="to_failure"]');
  if (doneInput) doneInput.checked = !!payload.done;
  if (failureInput) failureInput.checked = !!payload.to_failure;
}
// 입력·저장 중에는 화면 전체를 다시 그리지 않는다 (입력 중인 칸이
// 사라지거나 옛 행 타이머가 옛 값을 다시 쓰는 경합 차단). 요약 갱신은
// 모든 저장이 끝난 뒤 한 번만 한다.
function maybeRefreshSummary(el, monday, message) {
  if (!el?.isConnected || el.classList.contains("hidden")
      || el.classList.contains("workout-switching")
      || !el.querySelector("[data-workout-tab]")) return;
  const active = document.activeElement;
  const typing = active && el.contains(active)
    && active.closest?.(".workout-set") && active.type === "number";
  if (saveTimers.size || setSaveQueue.hasPending() || typing) {
    deferredSummaryRefresh = { el, monday, message };
    return;
  }
  deferredSummaryRefresh = null;
  refreshSummary(el, monday, message);
}
const setSaveQueue = createLatestWinsQueue(async (item) => {
  await apiWrite("/api/workouts", "PUT", item.payload, { silent: true });
});
function enqueueSetSave(el, monday, rawPayload) {
  if (rawPayload.date !== todayIso()) return; // 다른 요일은 보기만
  const key = logKey(rawPayload.date, rawPayload.exercise_id, rawPayload.set_no);
  const hadRecord = isWorkoutSetRecorded(confirmedSetPayloads.get(key))
    || isWorkoutSetRecorded(pendingSetPayloads.get(key));
  if (!isWorkoutSetRecorded(rawPayload) && !hadRecord) {
    // 횟수가 없으면 DB에 기록하지 않되, 입력한 무게·체크는 초안으로
    // 화면에 남긴다 (강제로 꺼지거나 사라지지 않게).
    draftSetPayloads.set(key, rawPayload);
    applySetPayloadToLogs(rawPayload, { committed: false });
    updateSetRowVisual(el, rawPayload);
    setSaveState(el, "횟수를 입력해야 기록됩니다.");
    maybeRefreshSummary(el, monday, "횟수를 입력해야 기록됩니다.");
    return;
  }
  const payload = isWorkoutSetRecorded(rawPayload) ? rawPayload
    : { ...rawPayload, reps: null, done: 0, to_failure: 0 };
  draftSetPayloads.delete(key);
  pendingSetPayloads.set(key, payload);
  applySetPayloadToLogs(payload);
  updateSetRowVisual(el, payload);
  setSaveState(el, "저장 중입니다.");
  setSaveQueue.enqueue(key, {
    payload,
    onDone(error, { hasNewer }) {
      if (hasNewer) return; // 최신값이 뒤이어 전송되므로 중간 결과는 버린다
      pendingSetPayloads.delete(key);
      if (!error) {
        confirmedSetPayloads.set(key,
          isWorkoutSetRecorded(payload) ? payload : null);
        const message = isWorkoutSetRecorded(payload)
          ? "저장했습니다." : "횟수가 없어 기록을 삭제했습니다.";
        setSaveState(el, message);
        maybeRefreshSummary(el, monday, message);
        return;
      }
      // 실패 시 서버 확정값으로 되돌리되, 그사이 입력한 초안은 지킨다.
      const draft = draftSetPayloads.get(key);
      const confirmed = confirmedSetPayloads.get(key);
      if (draft) applySetPayloadToLogs(draft, { committed: false });
      else if (isWorkoutSetRecorded(confirmed)) applySetPayloadToLogs(confirmed);
      else applySetPayloadToLogs({ ...payload, reps: null, done: 0, to_failure: 0 });
      const message = friendlyErrorMessage(error, "저장하지 못했습니다. 다시 시도해 주세요.");
      setSaveState(el, message);
      maybeRefreshSummary(el, monday, message);
    },
  });
}

function dayStats(dateIso) {
  const routine = routineOf(dateIso);
  if (!routine) return { done: 0, total: 0, volume: 0, failure: 0 };
  const rows = logs.filter((l) => l.date === dateIso && l.done && isWorkoutSetRecorded(l));
  return {
    done: rows.length,
    total: totalSetsOf(routine, dateIso),
    volume: rows.reduce((s, l) => s + workoutSetVolume(l, plan.bodyWeightKg), 0),
    failure: rows.filter((l) => l.to_failure).length,
  };
}

function prevSummary(exercise, beforeDate) {
  const eid = exerciseIdOf(exercise);
  const rows = logs.filter((l) => logExerciseId(l) === eid && l.date < beforeDate && l.done && isWorkoutSetRecorded(l));
  if (!rows.length) return "";
  const lastDate = rows.map((l) => l.date).sort().at(-1);
  const day = rows.filter((l) => l.date === lastDate).sort((a, b) => a.set_no - b.set_no);
  const sets = day.map((l) =>
    `${workoutSetLoadLabel(l)}×${l.reps ?? "-"}${l.to_failure ? "·실패" : ""}`).join(" / ");
  return `지난 기록 ${lastDate.slice(5).replace("-", "/")} · ${sets}`;
}

let workoutFullLoaded = false;
let workoutFullPromise = null;
function workoutDefaultFrom() {
  return addDaysIso(todayIso(), -95);
}
function needsFullWorkoutLogs() {
  return workoutFullLoaded || workoutTab() === "history" || volumeMode === "half" || volumeMode === "year";
}
function applyServerLogs(rows) {
  logs = (rows || []).filter(isWorkoutSetRecorded);
  confirmedSetPayloads.clear();
  for (const l of logs) {
    confirmedSetPayloads.set(logKey(l.date, logExerciseId(l), l.set_no), l);
  }
  // 저장 중·입력 중인 최신값은 서버 옛값 위에 덮어 유지한다. 탭·메뉴를
  // 오가는 사이 저장이 끝나지 않았어도 값이 되돌아가지 않는다.
  for (const payload of pendingSetPayloads.values()) applySetPayloadToLogs(payload);
  for (const payload of draftSetPayloads.values()) {
    applySetPayloadToLogs(payload, { committed: false });
  }
  historyLogs = logs;
}
function ensureFullWorkoutLogs(el, monday, renderSeq) {
  if (workoutFullLoaded) return Promise.resolve();
  if (!workoutFullPromise) {
    const to = addDaysIso(monday, 6) > todayIso() ? addDaysIso(monday, 6) : todayIso();
    workoutFullPromise = api(`/api/workouts?from=2000-01-01&to=${to}`).then((d) => {
      workoutFullLoaded = true;
      return d.workouts || [];
    }).finally(() => { workoutFullPromise = null; });
  }
  return workoutFullPromise.then((rows) => {
    if (renderSeq !== workoutRenderSeq || !el.isConnected) return;
    applyServerLogs(rows);
    const active = document.activeElement;
    if (!(active && el.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName))) {
      draw(el, monday);
    }
  }).catch(() => {});
}

export async function renderWorkout() {
  const renderSeq = ++workoutRenderSeq;
  const el = $("#view-workout");
  // 새로고침·다른 탭·다른 메뉴 이동 후 진입 시 저장되지 않은 루틴 수정 내용은 버린다
  if (workoutTab() !== "routine" || !el.querySelector(".workout-routine-edit")) {
    clearRoutineEdit();
  }
  const monday = mondayOf(selectedDate);
  // 기본은 최근 95일(피로도 30일·3대 예측 90일·한달 볼륨)만 받고,
  // 기록 탭·6개월/1년 볼륨·장기 연속 운동주일 때만 전체 기록을 불러온다.
  const wantFull = needsFullWorkoutLogs();
  const from = wantFull ? "2000-01-01" : workoutDefaultFrom();
  const weekEnd = addDaysIso(monday, 6);
  const to = weekEnd > todayIso() ? weekEnd : todayIso();
  // 계획·기록이 도착하면 먼저 그리고, 타깃 비율은 최초 1회 캐시(도착하는 대로 다시 채움)
  const targetsDone = targetsLoaded
    ? Promise.resolve()
    : (targetsPromise || (targetsPromise = api("/api/workouts/targets").catch(() => null).then((targetData) => {
      if (!targetData) { targetsPromise = null; return null; }
      if (targetData.targets) targetMuscles = targetData.targets;
      if (targetData.ids) targetIds = targetData.ids;
      if (targetData.aliases) targetAliases = targetData.aliases;
      if (targetData.status) targetStatus = targetData.status;
      if (targetData.count) targetCount = targetData.count;
      targetsLoaded = true;
      return targetData;
    }))).then((targetData) => {
      if (!targetData) return;
      // 입력 중인 값이 있으면 화면을 갈아엎지 않는다 (다음 그리기부터 반영)
      const active = document.activeElement;
      if (renderSeq === workoutRenderSeq
          && el.isConnected && el.querySelector("[data-workout-tab]")
          && !(active && el.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName))) {
        draw(el, monday);
      }
    });
  const saveSeqBefore = planSaveSeq;
  const [data, planData] = await Promise.all([
    api(`/api/workouts?from=${from}&to=${to}`),
    api("/api/workouts/plan"),
  ]);
  if (renderSeq !== workoutRenderSeq) return; // 옛 렌더가 최신 화면을 덮지 않게
  if (wantFull) workoutFullLoaded = true;
  applyServerLogs(data.workouts || []);
  if (planData?.plan && planSaveSeq === saveSeqBefore && planSavePending === 0) {
    plan = normalizeWorkoutPlan(planData.plan);
  }
  draw(el, monday);
  await targetsDone;
  // 연속 운동주가 95일 경계에 닿으면 장기 연속 주수를 정확히 세기 위해 전체 기록을 보강한다.
  if (!workoutFullLoaded && renderSeq === workoutRenderSeq) {
    const streak = workoutStreakWeeks(logs, todayIso(), plan.bodyWeightKg);
    if (streak.current >= 12) ensureFullWorkoutLogs(el, monday, renderSeq);
  }
}

function setBodyWeightStatus(el, text) {
  const s = el.querySelector("[data-workout-bw-status]");
  if (s) s.textContent = text;
}

async function savePlan(el, monday, next, message, { onCommit, redraw = true, onUpdate = null, onRollback = null, showBwStatus = false, skipHistory = false } = {}) {
  const seq = ++planSaveSeq;
  const before = plan;
  plan = normalizeWorkoutPlan(next);
  planSavePending += 1;
  if (redraw) draw(el, monday);
  else if (onUpdate) onUpdate();
  const report = (text) => {
    setSaveState(el, text);
    if (showBwStatus) setBodyWeightStatus(el, text);
  };
  report("저장 중입니다.");
  try {
    const saved = await apiWrite("/api/workouts/plan", "PUT",
      { ...workoutPlanPayload(plan), ...(skipHistory ? { skip_history: true } : {}) },
      { silent: true });
    if (seq !== planSaveSeq) return true;
    if (saved?.plan) plan = normalizeWorkoutPlan(saved.plan);
    onCommit?.();
    if (redraw) draw(el, monday);
    else if (onUpdate) onUpdate();
    report(message || "저장했습니다.");
    return true;
  } catch (e) {
    if (seq !== planSaveSeq) return false;
    plan = before;
    if (redraw) draw(el, monday);
    else {
      if (onRollback) onRollback();
      if (onUpdate) onUpdate();
    }
    report(friendlyErrorMessage(e, "저장하지 못했습니다. 다시 시도해 주세요."));
    return false;
  } finally {
    planSavePending = Math.max(0, planSavePending - 1);
  }
}

function fatigueHtml() {
  const routine = routineOf(selectedDate);
  const todayParts = routineTargetParts(routine, plan, targetMuscles, selectedDate);
  const rows = muscleFatigue(logs, plan, selectedDate, targetMuscles);
  const byPart = new Map(rows.map((row) => [row.part, row]));
  const levelOf = (row) => !row || row.daysAgo == null || row.fatigue <= 0 ? "none"
    : row.fatigue >= 60 ? "high" : row.fatigue >= 30 ? "mid" : "low";
  // 그림 구획이 세부 부위 하나로 나뉘지 않는 영역은 세부 부위 중 가장 높은
  // 피로도로 색을 입힌다 (전완=굴곡·신전, 광배근 상·하부 등).
  // 가슴 상·중·하, 어깨 전면·측면·후면, 이두근·상완근, 비복근 내·외측두·가자미근은
  // 구획이 나뉘어 세부 부위 그대로 색을 입힌다.
  const SHAPE_GROUPS = {
    "전완": ["전완 굴곡근", "전완 신전근"],
    "승모근 중·하부": ["승모근 중부", "승모근 하부"],
    "광배근 상·하부": ["광배근 상부", "광배근 하부"],
    "대둔근·중둔근": ["대둔근", "중둔근"],
    "반건양근·반막양근": ["반건양근", "반막양근"],
  };
  const rowOf = (part) => {
    if (byPart.has(part)) return byPart.get(part);
    const subs = (SHAPE_GROUPS[part] || []).map((sub) => byPart.get(sub)).filter(Boolean);
    if (!subs.length) return null;
    return {
      part,
      fatigue: Math.max(...subs.map((r) => r.fatigue)),
      daysAgo: subs.some((r) => r.daysAgo != null)
        ? Math.min(...subs.filter((r) => r.daysAgo != null).map((r) => r.daysAgo)) : null,
    };
  };
  const isTodayPart = (part) => todayParts.has(part)
    || (SHAPE_GROUPS[part] || []).some((sub) => todayParts.has(sub));
  const fillOf = (part) => {
    const row = rowOf(part);
    // 진하기는 피로도 %에 비례한다: 0%면 옅게, 100%면 가장 진하게.
    const opacityOf = (fatigue) => (0.25 + 0.75 * Math.min(100, Math.max(0, fatigue || 0)) / 100).toFixed(2);
    // 피로도는 무조건 진홍 한 색으로만 표시하고, 회복될수록 옅어진다.
    // 피로도가 우선이라 오늘 루틴 부위라도 회복 중(피로도 > 0)이면
    // 연두를 지우고 진홍을 보여준다. 연두는 피로도 없는 오늘 부위만 쓴다.
    if (row && row.daysAgo != null && row.fatigue > 0) {
      const done = isTodayPart(part) && row.daysAgo === 0 ? ' data-body-done="1"' : "";
      return `fill="#991b1b" fill-opacity="${opacityOf(row.fatigue)}"${done}`;
    }
    if (isTodayPart(part)) return 'fill="#a3e635" fill-opacity=".9"';
    return 'fill="#d6d3d1" fill-opacity=".55"';
  };
  const agoOf = (row) => row.daysAgo == null ? "기록 없음"
    : row.daysAgo === 0 ? "오늘 자극" : `${row.daysAgo}일 전`;
  const labelRows = (groups) => groups.map(([group, parts]) => `
    <div class="workout-body-group">${esc(group)}</div>
    ${parts.map((part) => {
      const row = byPart.get(part);
      return `<div class="workout-body-label">
        <span class="workout-body-dot ${levelOf(row)}" aria-hidden="true"></span>
        <span class="workout-body-part">${esc(part)}</span>
        <span class="workout-fatigue-pct ${levelOf(row)}">${row.fatigue}%</span>
        <span class="workout-fatigue-ago">${agoOf(row)} · 회복 ${100 - row.fatigue}% · 지근 ${Math.round(row.typeI * 100)}% · 반감기 ${row.halfLifeDays.toFixed(1)}일</span>
      </div>`;
    }).join("")}`).join("");
  // 전신 근육 구획은 첨부 이미지 앞면/뒷면을 그대로 벡터화한 body-map.js를 쓴다.
  const bodyPaths = (shapes) => shapes.map(({ part, d }) => part === "base"
    ? `<path d="${d}" class="workout-body-base"/>`
    : `<path d="${d}" ${fillOf(part)} data-body-part="${esc(part)}" data-body-group="${esc(muscleGroupOfPart((SHAPE_GROUPS[part] || [part])[0]) || "")}"${isTodayPart(part) ? ' data-body-today="1"' : ""}
        data-body-name="${esc(SHAPE_GROUPS[part] ? `${part} (${SHAPE_GROUPS[part].join("·")})` : part)}"
        data-body-fatigue="피로도 ${rowOf(part)?.fatigue ?? 0}% · 회복 ${100 - (rowOf(part)?.fatigue ?? 0)}%${isTodayPart(part) ? (rowOf(part)?.daysAgo === 0 ? " · 오늘 운동한 부위" : (rowOf(part)?.fatigue > 0 ? " · 오늘 루틴 부위 · 회복 중" : " · 오늘 루틴 부위(아직 안 함)")) : ""}"></path>`).join("");
  const panel = (title, shapes, groups) => `<section class="workout-body-panel" aria-label="전신 ${title} 피로도">
      <div class="workout-body-figure">
        <svg class="workout-body-svg" viewBox="${title === "앞면" ? "150 0 620 1024" : "785 0 620 1024"}" role="img" aria-label="전신 ${title} 세부 부위별 피로도 그림">
          ${bodyPaths(shapes)}
        </svg>
        <div class="workout-body-tooltip" data-workout-body-tooltip hidden></div>
      </div>
      <div class="workout-body-labels" data-workout-fatigue-labels ${fatigueListOpen ? "" : "hidden"}>${labelRows(groups)}</div>
    </section>`;
  return `<div class="card stack">
    <div class="workout-ex-head"><div class="workout-ex-main">
      <h3 class="card-title">부위별 피로도</h3>
    </div>
    <button type="button" class="btn workout-fatigue-toggle" data-workout-fatigue-toggle
      aria-expanded="${fatigueListOpen}">${fatigueListOpen ? "부위 목록 접기" : "부위 목록 펼치기"}</button></div>
    <div class="workout-body-grid">
      ${panel("앞면", BODY_FRONT, FATIGUE_FRONT_GROUPS)}
      ${panel("뒷면", BODY_BACK, FATIGUE_BACK_GROUPS)}
    </div>
    <p class="card-desc workout-fatigue-basis">산정 근거: IUSCA 근비대 포지션 스탠드(Schoenfeld et al., 2021)의 볼륨·실패지점 근접도, RP(Israetel) SFR·볼륨 랜드마크(MV·MEV·MAV·MRV), Schoenfeld 『Science and Development of Muscle Hypertrophy』의 자극 대 피로 균형, ACSM·NSCA 가이드라인의 회복 주기를 참고했습니다. 실패지점 세트는 1.25배로 반영하고, 회복 속도는 부위마다 다르게 둡니다. 지근(Type I) 비율이 높은 부위(가자미근·전경골근 등)는 산화 능력과 피로 저항이 높아 빨리 회복하고, 속근 비중이 높은 부위(삼두근·대퇴직근 등)와 손상 민감도가 큰 부위(팔·햄스트링·척추기립근)는 느리게 회복하도록 부위별 반감기를 계산합니다(Johnson et al., 1973의 근육별 지근 분포, Schiaffino & Reggiani, 2011의 섬유형 생리학, Chen et al., 2011의 부위별 손상 비교를 결합한 추정 모델이며, 부위 목록에 지근 비율과 반감기를 함께 표시합니다).</p>
  </div>`;
}

// 홈 최상단 3열: 운동 볼륨 그래프 | 3대 운동 예측 | 연속 운동주 + 루틴 순서(당기기/밀기)
function volumeCardParts() {
  const series = workoutVolumeSeries(logs, volumeMode, todayIso(), plan.bodyWeightKg);
  const total = series.reduce((sum, d) => sum + d.value, 0);
  const rangeLabel = volumeMode === "day" ? "오늘 종목별"
    : volumeMode === "half" ? "최근 6개월"
    : volumeMode === "year" ? "최근 1년" : "최근 한달";
  const streak = workoutStreakWeeks(logs, todayIso(), plan.bodyWeightKg);
  const fmtKg = (v) => `${Math.round(v).toLocaleString("ko-KR")}kg`;
  const desc = `${rangeLabel} 합계 ${fmtKg(total)} · 완료 세트의 부하 × 횟수입니다. ${plan.bodyWeightKg
    ? `맨몸 운동은 체중 ${plan.bodyWeightKg}kg에 종목별 체중 비율을 곱해 포함하고, 어시스트는 보조 무게만큼 뺍니다.`
    : "설정 탭에서 체중을 입력하면 맨몸 운동도 체중 비율로 볼륨에 포함됩니다."}`;
  const chart = barChart(series, { height: 180, colorFn: () => "var(--ok)",
    tipFn: (d) => [d.tipLabel, `볼륨 ${fmtKg(d.value)}`, `완료 ${d.sets}세트 · ${d.days}일`] });
  const streakSub = !streak.lastDate
    ? "완료한 세트를 기록하면 연속 운동주가 시작됩니다."
    : streak.thisWeekDone
      ? `이번 주 ${streak.thisWeekDays}일 · 완료 ${streak.thisWeekSets}세트 · 볼륨 ${fmtKg(streak.thisWeekVolume)}입니다.`
      : `이번 주 기록이 아직 없습니다. 이번 주 운동하면 ${streak.nextWeekStreak}주차가 됩니다.`;
  return { streak, fmtKg, desc, chart, streakSub };
}

function bodyMetricTrendHtml(history, emptyHint = "변경 시 추이 그래프가 표시됩니다.") {
  const pts = (history || []).map((p) => ({ x: p.date, y: p.value }));
  if (pts.length < 2) {
    const sub = pts.length === 1
      ? `${pts[0].x.slice(5).replace("-", ".")} 기록 · ${emptyHint}`
      : emptyHint;
    return `<div class="stat-sub workout-metric-sub">${esc(sub)}</div><div class="spark-spacer"></div>`;
  }
  const latest = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const diff = Math.round((latest.y - prev.y) * 10) / 10;
  const arrow = diff > 0 ? "▲ " : diff < 0 ? "▼ " : "";
  const diffCls = diff > 0 ? "up" : diff < 0 ? "down" : "";
  const color = diff > 0 ? "var(--up)" : diff < 0 ? "var(--down)" : "var(--muted-foreground)";
  const diffText = diff === 0
    ? "직전 대비 변동 없음"
    : `직전 대비 <b class="${diffCls}">${arrow}${diff > 0 ? "+" : ""}${diff.toFixed(1)}kg</b>`;
  return `<div class="stat-sub workout-metric-sub">${diffText} · ${esc(latest.x.slice(5).replace("-", "."))} 기준</div>
    ${sparkline(pts, { color, fmt: (v) => `${Number(v).toFixed(1)}kg` })}`;
}

function bodyMetricsCardHtml() {
  const n = normalizeWorkoutPlan(plan);
  return `<div class="card workout-metrics-card">
    <div class="workout-ex-head"><div class="workout-ex-main">
      <h3 class="card-title">신체 지표</h3>
      <p class="card-desc">체중은 맨몸 볼륨 계산에 반영되며, 변경 이력을 추이 그래프로 기록합니다.</p>
    </div></div>
    <div class="workout-metric-list">
      <div class="workout-metric-item">
        <div class="workout-metric-head">
          <label class="workout-metric-label" for="wo-bw-input">체중</label>
          <span class="workout-metric-input-wrap">
            <input id="wo-bw-input" type="number" inputmode="decimal" min="20" max="300" step="0.1"
              data-workout-body-weight placeholder="미입력"
              value="${n.bodyWeightKg ?? ""}" aria-label="체중(kg)">
            <span class="workout-metric-unit">kg</span>
          </span>
        </div>
        <div class="workout-metric-trend" data-workout-bw-trend>${bodyMetricTrendHtml(n.bodyWeightHistory, "2일 이상 기록하면 추이가 표시됩니다.")}</div>
      </div>
      <div class="workout-metric-item">
        <div class="workout-metric-head">
          <label class="workout-metric-label" for="wo-sm-input">골격근량</label>
          <span class="workout-metric-input-wrap">
            <input id="wo-sm-input" type="number" inputmode="decimal" min="5" max="150" step="0.1"
              data-workout-skeletal-muscle placeholder="미입력"
              value="${n.skeletalMuscleKg ?? ""}" aria-label="골격근량(kg)">
            <span class="workout-metric-unit">kg</span>
          </span>
        </div>
        <div class="workout-metric-trend" data-workout-sm-trend>${bodyMetricTrendHtml(n.skeletalMuscleHistory, "2일 이상 기록하면 추이가 표시됩니다.")}</div>
      </div>
    </div>
    <p class="workout-bw-status" data-workout-bw-status aria-live="polite"></p>
  </div>`;
}

function patchBodyWeightUi(el) {
  const n = normalizeWorkoutPlan(plan);
  const bwTrend = el.querySelector("[data-workout-bw-trend]");
  if (bwTrend) {
    bwTrend.innerHTML = bodyMetricTrendHtml(n.bodyWeightHistory, "2일 이상 기록하면 추이가 표시됩니다.");
    bindTips(bwTrend);
  }
  const smTrend = el.querySelector("[data-workout-sm-trend]");
  if (smTrend) {
    smTrend.innerHTML = bodyMetricTrendHtml(n.skeletalMuscleHistory, "2일 이상 기록하면 추이가 표시됩니다.");
    bindTips(smTrend);
  }
  patchRoutineStatsUi(el);
  const descEl = el.querySelector("[data-workout-volume-desc]");
  if (!descEl) return;
  const { fmtKg, desc, chart, streakSub } = volumeCardParts();
  descEl.textContent = desc;
  const chartBox = el.querySelector("[data-workout-volume-chart]");
  if (chartBox) { chartBox.innerHTML = chart; bindTips(chartBox); }
  const streakEl = el.querySelector("[data-workout-streak-sub]");
  if (streakEl) streakEl.textContent = streakSub;
  const sumVal = el.querySelector("[data-workout-summary-volume] .stat-value");
  if (sumVal) sumVal.textContent = fmtKg(dayStats(selectedDate).volume);
}

function big3CardHtml() {
  const big3 = estimateBig3(logs, plan, targetMuscles, todayIso());
  const rows = [
    ["스쿼트", big3.squat],
    ["벤치프레스", big3.bench],
    ["데드리프트", big3.deadlift],
  ];
  const anyOld = rows.some(([, item]) => item && !item.recent);
  const totalHtml = big3.knownCount
    ? `${big3.total.toLocaleString("ko-KR")}<span>kg${big3.knownCount < 3 ? ` (${big3.knownCount}/3종목)` : " 합계"}</span>`
    : `-<span>기록 없음</span>`;
  return `<div class="card workout-big3-card">
    <div class="workout-ex-head"><div class="workout-ex-main">
      <h3 class="card-title">3대 운동 예측</h3>
      <p class="card-desc">${anyOld ? "최근 90일 우선·이전 기록 보완 추정 1RM입니다." : "최근 90일 기록 기준 추정 1RM입니다."}</p>
    </div></div>
    <p class="workout-big3-total">${totalHtml}</p>
    <div class="workout-big3-list">
      ${rows.map(([label, item]) => {
        const srcText = item
          ? `${item.direct ? "직접" : item.cross ? "교차" : "유사"}${item.recent ? "" : "(이전)"} · ${esc(item.exercise)}${item.sourceCount > 1 ? ` 외 ${item.sourceCount - 1}종` : ""}`
          : "기록 없음";
        const tipText = item?.contributors?.length
          ? item.contributors.map((c) => `${c.exercise} ${c.weightPct}%(${c.kg.toLocaleString("ko-KR")}kg)`).join(" · ")
          : "";
        return `<div class="workout-big3-row">
        <div class="workout-big3-info">
          <span class="workout-big3-name">${label}</span>
          <span class="workout-big3-src"${tipText ? ` title="${esc(tipText)}"` : ""}>${srcText}</span>
        </div>
        <strong class="workout-big3-kg">${item ? `${item.kg.toLocaleString("ko-KR")}kg` : "-"}</strong>
      </div>`;
      }).join("")}
    </div>
  </div>`;
}

function overviewHtml() {
  const { streak, desc, chart, streakSub } = volumeCardParts();
  const n = normalizeWorkoutPlan(plan);
  const hasRoutine = n.routines.length > 0;
  return `<div class="grid workout-overview">
    <div class="card workout-volume-card">
      <div class="workout-volume-head">
        <div class="workout-ex-head"><div class="workout-ex-main">
          <h3 class="card-title">운동 볼륨</h3>
        </div>
        ${segTabs(WORKOUT_VOLUME_MODES, volumeMode, { dataAttr: "workout-volume-mode", label: "볼륨 기간" })}</div>
        <p class="card-desc" data-workout-volume-desc>${esc(desc)}</p>
      </div>
      <div data-workout-volume-chart>${chart}</div>
    </div>
    ${big3CardHtml()}
    <div class="workout-overview-side">
      <div class="card workout-streak-card">
        <div class="workout-ex-head"><div class="workout-ex-main">
          <h3 class="card-title">연속 운동주</h3>
          <p class="card-desc">한 주에 완료 세트가 1개 이상이면 운동한 주로 셉니다.</p>
        </div></div>
        <p class="workout-streak-value">${streak.current}<span>주차 연속</span></p>
        <p class="card-desc workout-streak-sub" data-workout-streak-sub>${esc(streakSub)}</p>
        <div class="workout-streak-meta">
          <span>최장 <strong>${streak.longest}주</strong></span>
          <span>누적 <strong>${streak.activeWeeks}주</strong></span>
          <span>최근 <strong>${streak.lastDate ? esc(fmtDate(streak.lastDate)) : "없음"}</strong></span>
        </div>
      </div>
      <div class="card workout-shift-card">
        <div class="workout-shift-head">
          <h3 class="card-title">루틴 순서</h3>
          <span class="card-desc">휴식일은 유지하고 배정만 이동합니다.</span>
        </div>
        <div class="workout-shift-actions">
          <button type="button" class="btn" data-workout-shift="-1" data-routine-id="${esc(n.activeRoutineId || "")}" ${hasRoutine ? "" : "disabled"}>← 당기기</button>
          <button type="button" class="btn" data-workout-shift="1" data-routine-id="${esc(n.activeRoutineId || "")}" ${hasRoutine ? "" : "disabled"}>밀기 →</button>
        </div>
      </div>
    </div>
  </div>`;
}

function settingsHtml(planArg = plan, routineId = plan.activeRoutineId) {
  const restDows = workoutRestDows(planArg);
  const cycleDays = workoutDaysOf(planArg).length;
  const dowOrder = [1, 2, 3, 4, 5, 6, 0]; // 월~일
  const chips = dowOrder.map((dow) => {
    const on = restDows.includes(dow);
    const full = !on && restDows.length >= MAX_WORKOUT_REST_DAYS;
    return `<button type="button" class="filter-chip ${on ? "active" : ""}"
      data-workout-rest="${dow}" data-routine-id="${esc(routineId || "")}" aria-pressed="${on}" ${full ? 'aria-disabled="true"' : ""}
      title="${DOW[dow]}요일${full ? " (휴식일은 최대 4일까지 지정할 수 있습니다)" : ""}">${DOW[dow]}</button>`;
  }).join("")
    + `<button type="button" class="filter-chip workout-chip-danger ${restDows.length === 0 ? "active" : ""}"
      data-workout-rest="none" data-routine-id="${esc(routineId || "")}" aria-pressed="${restDows.length === 0}">휴식 없음</button>`;
  return `<div class="card workout-settings">
    <div class="workout-settings-line">
      <h3 class="card-title workout-settings-title">루틴 설정</h3>
      <span class="workout-setting-label">휴식일 (최대 4일)</span>
      <div class="workout-chips">${chips}</div>
    </div>
    <p class="card-desc workout-setting-note">${restDows.length === 0
      ? `휴식이 없습니다. DAY 1부터 DAY ${cycleDays}까지 순서대로 계속 반복됩니다.`
      : `지금은 ${restDaysLabel(planArg)}이 휴식입니다. 요일을 눌러 휴식일을 최대 4일까지 추가하거나 해제할 수 있습니다.`}</p>
  </div>`;
}

function routineWeeklyStatsParts(planArg) {
  const st = routineWeeklyStats(planArg, targetMuscles, plan?.bodyWeightKg ?? null);
  const isVol = routineStatMode === "volume";
  const fmtNum = (v) => {
    const rounded = Math.round(v * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  };
  const fmtVol = (v) => `${Math.round(v).toLocaleString("ko-KR")}kg`;
  const cycleNote = st.cycleDays !== st.trainingDaysPerWeek
    ? (isVol
      ? ` (1사이클 ${st.cycleDays}일 · ${fmtVol(st.totalCycleVolume)})`
      : ` (1사이클 ${st.cycleDays}일 · ${st.totalCycleSets}세트)`)
    : "";
  const descHtml = isVol
    ? (st.totalWeeklyVolume > 0
      ? `주 ${st.trainingDaysPerWeek}일 운동 · 총 <strong>${fmtVol(st.totalWeeklyVolume)}</strong>${esc(cycleNote)} 기준 부위별 유효볼륨 비중과 주간 반복주기입니다.${st.unweightedCount ? ` (미입력 ${st.unweightedCount}종목 제외)` : ""}`
      : "설정된 무게·목표 횟수가 없어 볼륨을 계산할 수 없습니다. 종목 카드에서 무게를 입력하면 볼륨 비중이 표시됩니다.")
    : `주 ${st.trainingDaysPerWeek}일 운동 · 총 <strong>${fmtNum(st.totalWeeklySets)}세트</strong>${esc(cycleNote)} 기준 부위별 유효세트 비중과 주간 반복주기입니다.`;
  const gridHtml = st.groups.map((g) => {
    const share = isVol ? g.volumeSharePct : g.sharePct;
    const pct = Math.round(share);
    const active = isVol ? g.weeklyVolume > 0 : g.weeklySets > 0;
    const amountText = isVol ? `주 ${fmtVol(g.weeklyVolume)}` : `주 ${fmtNum(g.weeklySets)}세트`;
    const freqText = g.weeklyFreq > 0
      ? `주 ${fmtNum(g.weeklyFreq)}회 · 약 ${g.intervalDays.toFixed(1)}일`
      : "미포함";
    return `<div class="workout-routine-stat-card${active ? "" : " muted-stat"}">
      <div class="workout-routine-stat-top">
        <span class="workout-routine-stat-name">${esc(g.label)}</span>
        <strong class="workout-routine-stat-pct">${pct}%</strong>
      </div>
      ${progressBar(Math.min(1, share / 100))}
      <div class="workout-routine-stat-meta">
        <span>${esc(amountText)}</span>
        <span>${esc(freqText)}</span>
      </div>
    </div>`;
  }).join("");
  return { descHtml, gridHtml };
}

function routineWeeklyStatsHtml(planArg) {
  const { descHtml, gridHtml } = routineWeeklyStatsParts(planArg);
  return `<div class="card workout-routine-stats" data-workout-routine-stats>
    <div class="workout-ex-head"><div class="workout-ex-main">
      <h3 class="card-title">주간 볼륨 · 반복주기</h3>
      <p class="card-desc" data-workout-routine-stats-desc>${descHtml}</p>
    </div>
    ${segTabs(WORKOUT_ROUTINE_STAT_MODES, routineStatMode, { dataAttr: "routine-stat-mode", label: "주간 집계 기준" })}</div>
    <div class="workout-routine-stats-grid" data-workout-routine-stats-grid>${gridHtml}</div>
  </div>`;
}

function bindRoutineStats(el) {
  const box = el?.querySelector?.("[data-workout-routine-stats]");
  if (!box) return;
  box.querySelectorAll("[data-routine-stat-mode]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const nextMode = btn.dataset.routineStatMode;
      if (!nextMode || nextMode === routineStatMode) return;
      routineStatMode = nextMode;
      patchRoutineStatsUi(el);
    }));
}

function patchRoutineStatsUi(el) {
  const box = el?.querySelector?.("[data-workout-routine-stats]");
  if (!box || !editingDraft) return;
  const { descHtml, gridHtml } = routineWeeklyStatsParts(editingDraft);
  const descEl = box.querySelector("[data-workout-routine-stats-desc]");
  if (descEl) descEl.innerHTML = descHtml;
  const gridEl = box.querySelector("[data-workout-routine-stats-grid]");
  if (gridEl) gridEl.innerHTML = gridHtml;
  box.querySelectorAll("[data-routine-stat-mode]").forEach((btn) => {
    const active = btn.dataset.routineStatMode === routineStatMode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function formatRoutineWeightSummary(weights, assisted, dumbbell = false) {
  const vals = (weights || [])
    .filter((w) => w != null && w !== "" && Number.isFinite(Number(w)))
    .map(Number);
  if (!vals.length) return "";
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const fmt = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100));
  const range = min === max ? `${fmt(min)}kg` : `${fmt(min)}~${fmt(max)}kg`;
  if (assisted) return `보조 -${range}`;
  return dumbbell ? `한쪽 ${range}` : range;
}

// 홈 기록 폼과 루틴 수정 폼이 같은 종목 카드를 쓴다. 홈은 세트별
// 무게·횟수·실패·완료를 기록하고(횟수 없는 세트는 기록하지 않음),
// 루틴 수정은 같은 카드에서 종목·세트 수·목표 무게·목표 횟수를 임시 편집하며
// 수정완료를 눌렀을 때 저장된다. 목표 횟수와 무게가 비어 있어도, 종목이 없어도 그대로 저장된다.
function exerciseCardsHtml({ day, planArg, routineId, mode = "home", readOnly = false }) {
  const isToday = selectedDate === todayIso();
  const exercises = mode === "home"
    ? exercisesOfPlanForDate(day, planArg, selectedDate)
    : exercisesOfPlan(day, planArg);
  const totalSets = exercises.reduce((sum, e) => sum + e.sets, 0);
  const stats = mode === "home" ? dayStats(selectedDate) : { done: 0, total: totalSets };
  const dayLogs = logs.filter((l) => l.date === selectedDate);
  const byKey = new Map(dayLogs.map((l) => [logKey(l.date, logExerciseId(l), l.set_no), l]));
  const byName = new Map(dayLogs.map((l) => [logKey(l.date, l.exercise, l.set_no), l]));
  const getLog = (eid, name, setNo) =>
    byKey.get(logKey(selectedDate, eid, setNo)) || byName.get(logKey(selectedDate, name, setNo));
  loadExerciseCols();
  const flameIcon = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c1 3-2 4.5-2 7a2 2 0 0 0 4 0c0-1-.5-1.8-1-2.5 2 1.2 3.5 3.2 3.5 5.5A4.5 4.5 0 0 1 12 17.5 4.5 4.5 0 0 1 7.5 13C7.5 9 11 7 12 3z"/></svg>`;
  const checkIcon = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.5l5 5L19.5 7"/></svg>`;
  const muscleBar = (muscles) => {
    if (!muscles.length) return "";
    const sorted = [...muscles].sort((a, b) => b[1] - a[1]);
    const shown = muscleDetailOpen ? sorted : sorted.slice(0, 2);
    const rest = sorted.length - shown.length;
    return `<div class="workout-muscle">
      <div class="workout-muscle-bar" aria-hidden="true">${sorted.map(([, pct], i) =>
        `<span style="flex:${pct};background:${colorOf(i)}"></span>`).join("")}</div>
      <div class="workout-muscle-legend">${shown.map(([part, pct], i) =>
        `<span class="workout-muscle-item"><span class="workout-muscle-dot" style="background:${colorOf(i)}"></span>${esc(part)} <strong>${pct}%</strong></span>`).join("")}
        ${rest > 0 ? `<button type="button" class="workout-muscle-more" data-workout-muscle-detail
          aria-label="자극 상세 펼치기">+${rest}</button>` : ""}</div>
    </div>`;
  };
  const headTitle = mode === "routine" ? `DAY ${day.day} 루틴 수정`
    : isToday ? "오늘의 루틴" : `${fmtDate(selectedDate)} 루틴`;
  // 루틴 수정 화면에서는 DAY 이름(dayTitles)을 글자 입력칸으로 고칠 수 있다.
  // DAY 1 같은 라벨은 그대로 두고 이름만 바꾼다 (최대 20자, 비우면 기본 이름).
  const dayTitleHtml = mode === "routine"
    ? `<label class="workout-day-title-field"><span class="sr-only">DAY ${day.day} 이름</span>
        <input type="text" maxlength="20" placeholder="DAY 이름" data-routine-day-title
          data-day="${day.day}" data-routine-id="${esc(routineId || "")}"
          value="${esc(day.title)}" aria-label="DAY ${day.day} 이름"></label>`
    : esc(day.title);
  const routineHead = `<div class="workout-routine-head">
    <div class="workout-routine-title"><h2>${esc(headTitle)} <span aria-hidden="true">·</span></h2> ${dayTitleHtml}
      <span class="workout-routine-done">${mode === "routine"
        ? `종목 ${exercises.length}개 · 총 ${totalSets}세트`
        : `완료 ${stats.done} / ${stats.total} 세트`}</span></div>
    <div class="workout-routine-controls">
      ${mode === "routine" ? "" : `<span class="workout-cols-toggle">${segTabs([{ id: 4, label: "4열 보기" }, { id: 2, label: "2열 보기" }], exerciseCols,
        { dataAttr: "workout-cols", label: "종목 카드 열 수" })}</span>`}
    </div>
  </div>`;
  const addLabel = mode === "home" ? "+ 오늘만 종목 추가" : `+ DAY ${day.day}에 종목 추가`;
  const addButton = readOnly ? "" : `<div class="stack"><button type="button" class="btn workout-add-exercise"
      data-workout-add-exercise data-day="${day.day}" data-routine-id="${esc(routineId || "")}">${addLabel}</button></div>`;
  if (!exercises.length) {
    return `${routineHead}<div class="card stack"><div class="workout-rest">
      <p class="workout-rest-title">DAY ${day.day}에 종목이 없습니다.</p>
      <p class="card-desc">${mode === "home"
        ? "여기서 종목을 추가하면 오늘 목록에만 반영되고 루틴 자체는 수정되지 않습니다."
        : "종목이 없어도 루틴은 그대로 저장됩니다. 필요하면 아래에서 종목을 추가해 주세요."}</p>
    </div></div>${addButton}`;
  }
  const cards = exercises.map((exercise, exerciseIndex) => {
    const { name, sets, target, weights = [] } = exercise;
    const exKey = exercise.key || name;
    const todayOnlyAttr = exercise.todayOnly ? ' data-today-only="1"' : "";
    const eid = exerciseIdOf(exercise);
    const muscles = exerciseMuscles(name, planArg, targetMuscles, eid);
    const doneCount = mode === "home" ? Array.from({ length: sets }, (_, i) => {
      const l = getLog(eid, name, i + 1);
      return l?.done && isWorkoutSetRecorded(l);
    }).filter(Boolean).length : 0;
    const prev = mode === "home" ? prevSummary(exercise, selectedDate) : "";
    const assisted = isAssistedExercise(name);
    const bodyweight = !assisted && isBodyweightExercise(name);
    const dumbbell = !assisted && !bodyweight && isDumbbellExercise(name);
    const weightColLabel = assisted ? "보조 무게(kg)" : dumbbell ? "한쪽 무게(kg)" : "무게(kg)";
    const weightPlaceholder = assisted ? "-kg" : dumbbell ? "한쪽 무게" : "kg";
    const weightSummary = !bodyweight ? formatRoutineWeightSummary(weights, assisted, dumbbell) : "";
    const targetSummary = `${sets}세트${target ? ` × ${esc(target)}회` : " · 목표 횟수 없음"}${mode === "routine" && weightSummary ? ` · ${esc(weightSummary)}` : ""}`;
    const targetInput = (setNo) => `<label class="workout-field"><span class="sr-only">목표 횟수</span>
      <input type="text" inputmode="numeric" maxlength="20" placeholder="목표 횟수 없음"
        data-routine-target data-day="${day.day}" data-routine-id="${esc(routineId || "")}"
        data-exercise-key="${esc(exKey)}" value="${esc(target ?? "")}"
        aria-label="${esc(name)} ${setNo}세트 목표 횟수"></label><span class="workout-target-unit">회</span>`;
    const routineWeightInput = (setNo) => `<label class="workout-field"><span class="sr-only">${weightColLabel}</span>
      <input type="number" inputmode="decimal" min="0" max="1000" step="0.5" placeholder="${weightPlaceholder}"
        data-routine-weight data-set="${setNo}" data-day="${day.day}" data-routine-id="${esc(routineId || "")}"
        data-exercise-key="${esc(exKey)}" value="${weights[setNo - 1] ?? ""}"
        aria-label="${esc(name)} ${setNo}세트 ${weightColLabel}"></label>`;
    const showRoutineWeights = mode === "routine" && !bodyweight && sets > 0;
    const rows = mode === "routine"
      ? (sets > 0 ? Array.from({ length: sets }, (_, i) =>
          `<div class="workout-set workout-set-routine${showRoutineWeights ? " workout-set-routine-weighted" : ""}" data-exercise="${esc(name)}" data-set="${i + 1}">
            <span class="workout-set-no">${i + 1}</span>${showRoutineWeights ? routineWeightInput(i + 1) : ""}${targetInput(i + 1)}</div>`).join("")
        : `<div class="workout-set workout-set-routine" data-exercise="${esc(name)}" data-set="0">
            <span class="workout-set-no">-</span>${targetInput(0)}</div>`)
      : Array.from({ length: sets }, (_, i) => {
        const setNo = i + 1;
        const l = getLog(eid, name, setNo) || {};
        const plannedW = weights[i];
        const setWeightPlaceholder = plannedW != null
          ? (assisted ? `-${plannedW}kg` : `${plannedW}kg`)
          : weightPlaceholder;
        return `<div class="workout-set ${bodyweight ? "workout-set-bodyweight " : ""}${l.done ? "done" : ""}" data-exercise="${esc(name)}" data-exercise-id="${esc(eid)}" data-set="${setNo}" data-date="${esc(selectedDate)}">
          <span class="workout-set-no">${setNo}</span>
          ${bodyweight ? "" : `<label class="workout-field"><span class="sr-only">${weightColLabel}</span>
            <input type="number" inputmode="decimal" min="0" step="0.5" placeholder="${esc(setWeightPlaceholder)}"
              data-field="weight" value="${l.weight ?? ""}" ${readOnly ? "disabled" : ""} aria-label="${esc(name)} ${setNo}세트 ${weightColLabel}"></label>`}
          <label class="workout-field"><span class="sr-only">횟수</span>
            <input type="number" inputmode="numeric" min="1" step="1" placeholder="회"
              data-field="reps" value="${l.reps ?? ""}" ${readOnly ? "disabled" : ""} aria-label="${esc(name)} ${setNo}세트 횟수"></label>
          <label class="workout-check workout-failure-check ${l.to_failure ? "active" : ""}" title="실패지점">
            <input type="checkbox" data-field="to_failure" ${l.to_failure ? "checked" : ""} ${readOnly ? "disabled" : ""}
              aria-label="${esc(name)} ${setNo}세트 실패지점">${flameIcon}</label>
          <label class="workout-check workout-done-check ${l.done ? "active" : ""}" title="완료">
            <input type="checkbox" data-field="done" ${l.done ? "checked" : ""} ${readOnly ? "disabled" : ""}
              aria-label="${esc(name)} ${setNo}세트 완료">${checkIcon}</label>
        </div>`;
      }).join("");
    const badgeHtml = exercise.todayOnly
      ? ` <span class="workout-custom-badge">오늘만 추가</span>`
      : exercise.custom ? ` <span class="workout-custom-badge">추가 종목</span>` : "";
    return `<div class="card workout-ex-card"><div class="workout-ex-head">
        <div class="workout-ex-main">
          <h3 class="card-title">${esc(name)}${badgeHtml}</h3>
          <p class="workout-ex-target">${targetSummary}</p>
          ${prev ? `<p class="workout-ex-meta workout-ex-prev">${esc(prev)}</p>` : ""}
        </div>
        <span class="workout-ex-actions"><span class="workout-ex-count">${mode === "routine" ? `${sets}세트` : `${doneCount}/${sets}`}</span>
        <button type="button" class="workout-ex-replace" ${readOnly ? "disabled" : ""}
          data-workout-replace-exercise="${esc(exKey)}" data-day="${day.day}"
          data-routine-id="${esc(routineId || "")}"${todayOnlyAttr}>교체</button>
        ${exercise.custom || exercise.todayOnly ? `<button type="button" class="workout-ex-replace workout-ex-delete" ${readOnly ? "disabled" : ""}
          data-workout-delete-exercise="${esc(name)}" data-exercise-key="${esc(exKey)}" data-day="${day.day}"
          data-routine-id="${esc(routineId || "")}"${todayOnlyAttr}>삭제</button>` : ""}</span>
      </div>
      ${muscleBar(muscles)}
      ${mode === "routine"
        ? (showRoutineWeights
          ? `<div class="workout-set-head workout-set-head-routine-weighted" aria-hidden="true"><span>세트</span><span>${weightColLabel}</span><span>목표 횟수</span><span></span></div>`
          : `<div class="workout-set-head workout-set-head-routine" aria-hidden="true"><span>세트</span><span>목표 횟수</span><span></span></div>`)
        : bodyweight
          ? `<div class="workout-set-head workout-set-head-bodyweight" aria-hidden="true"><span>세트</span><span>횟수</span><span>실패</span><span>완료</span></div>`
          : `<div class="workout-set-head" aria-hidden="true"><span>세트</span><span>${weightColLabel}</span><span>횟수</span><span>실패</span><span>완료</span></div>`}
      <div class="workout-sets">${rows}</div>
      <div class="workout-ex-foot">
        <button type="button" data-workout-set-delta="-1" data-exercise="${esc(name)}" data-exercise-key="${esc(exKey)}" data-day="${day.day}"
          data-routine-id="${esc(routineId || "")}"${todayOnlyAttr} ${readOnly || sets === 0 ? "disabled" : ""}
          aria-label="${esc(name)} 세트 삭제${sets === 1 ? " (종목 삭제)" : ""}">− 세트 삭제</button>
        <button type="button" data-workout-set-delta="1" data-exercise="${esc(name)}" data-exercise-key="${esc(exKey)}" data-day="${day.day}"
          data-routine-id="${esc(routineId || "")}"${todayOnlyAttr}
          aria-label="${esc(name)} 세트 추가" ${readOnly || sets >= 10 ? "disabled" : ""}>+ 세트 추가</button>
      </div>${!readOnly && exerciseIndex < exercises.length - 1
        ? `<button type="button" class="workout-insert-exercise"
            data-workout-add-exercise data-insert-index="${exerciseIndex + 1}"
            data-day="${day.day}" data-routine-id="${esc(routineId || "")}"
            aria-label="${esc(name)} 다음 위치에 ${mode === "home" ? "오늘만 " : ""}종목 추가">+ 여기에 종목 추가</button>` : ""}</div>`;
  }).join("");
  return `${routineHead}${readOnly ? `<p class="card-desc workout-readonly-note">다른 요일은 보기만 할 수 있습니다. 기록은 오늘만 저장됩니다.</p>` : ""}<div class="workout-exercises${mode === "routine" ? "" : ` cols-${exerciseCols}`}">${cards}</div>${addButton}`;
}


// ---------- 종목 탭: 신체도(홈과 동일) + 큰 부위 라디오 + 종목 DB 목록 ----------
function catalogListView() {
  const names = Object.keys(targetMuscles).filter((n) => !(n in targetAliases))
    .sort((a, b) => a.localeCompare(b, "ko"));
  const group = WORKOUT_MUSCLE_GROUPS.find((g) => g.id === catalogGroup)
    || WORKOUT_MUSCLE_GROUPS[0];
  const shareOf = (n) => exerciseGroupShare(targetMuscles[n] || [], group.id);
  const q = catalogQuery.trim().toLowerCase();
  let hits = names.filter((n) => (!q || n.toLowerCase().includes(q))
    && (group.id === "all" || shareOf(n) >= WORKOUT_GROUP_MIN_SHARE));
  if (group.id !== "all") {
    hits = [...hits].sort((a, b) => shareOf(b) - shareOf(a) || a.localeCompare(b, "ko"));
  }
  const shown = hits.slice(0, 200);
  const rows = shown.map((n) => {
    const muscles = targetMuscles[n] || [];
    const top = [...muscles].sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([part, pct]) => `${part} ${pct}%`).join(" · ");
    return `<div class="workout-db-row">
      <span class="workout-db-name">${esc(n)}</span>
      <span class="workout-db-muscles">${muscles.length ? esc(top) : "자극 비율 없음"}</span>
      <span class="workout-custom-badge">${group.id !== "all"
        ? `${esc(group.label)} ${Math.round(shareOf(n))}%`
        : targetStatus[n] === "excluded" ? "제외" : "비율 있음"}</span>
    </div>`;
  }).join("");
  const countText = `${group.id === "all" ? "" : `${group.label} · `}${hits.length.toLocaleString("ko-KR")}종${hits.length > shown.length ? ` 중 ${shown.length}종 표시` : ""}`;
  return { names, group, countText, rowsHtml: rows || emptyState("검색 결과가 없습니다.") };
}
function exercisesTabHtml() {
  const { names, group, countText, rowsHtml } = catalogListView();
  const counts = new Map(WORKOUT_MUSCLE_GROUPS.map((g) => [g.id,
    g.id === "all" ? names.length
      : names.filter((n) => exerciseGroupShare(targetMuscles[n] || [], g.id)
        >= WORKOUT_GROUP_MIN_SHARE).length]));
  const groupChips = filterChips(
    WORKOUT_MUSCLE_GROUPS.map((g) => ({ id: g.id, label: g.label, count: counts.get(g.id) })),
    group.id, { name: "workout-catalog-group", label: "큰 부위 선택" });
  return `${fatigueHtml()}<div class="card stack workout-catalog-card">
    <div class="workout-ex-head"><div class="workout-ex-main">
      <h3 class="card-title">종목 DB</h3>
      <p class="card-desc">종목별 타깃 근육 비율 ${targetCount || names.length}종입니다. 큰 부위를 고르거나 신체도 부위를 누르면 그 부위 비중이 ${WORKOUT_GROUP_MIN_SHARE}% 이상인 종목만 비중 높은 순으로 보여줍니다. 홈에서 종목을 추가·교체할 때 이 DB를 검색합니다.</p>
    </div></div>
    <div class="workout-catalog-groups">${groupChips}</div>
    <label class="field"><span>종목 검색</span>
      <input type="search" data-workout-catalog-search placeholder="종목 이름을 검색해 주세요."
        value="${esc(catalogQuery)}"></label>
    <p class="card-desc workout-db-count">${esc(countText)}</p>
    <div class="workout-db-list">${rowsHtml}</div>
  </div>`;
}

// ---------- 기록 탭: 이전 기록 읽기 전용 (수정·삭제 불가) ----------
// 날짜 카드마다 간단한 부위 설명을 보여주고, 종목·세트 상세는 기본 접힌
// 상태로 둔다. 날짜별 펼치기/접기와 전체 펼치기/접기 버튼으로 연다.
// 기록 탭 최하단: 운동 계산 방법 총정리 (고정 안내 카드)
function workoutCalcSummaryHtml() {
  const rows = [
    ["운동 볼륨", "완료한 세트만 부하(kg) × 횟수를 합산한다. 덤벨 종목은 한쪽 무게(kg)로 입력하고 볼륨·합계 계산 시 ×2(양손 합계)를 적용하며, 하루는 오늘 종목별, 한달은 최근 30일 일별, 6개월·1년은 월별 합계다."],
    ["맨몸·어시스트", "맨몸 부하는 체중 × 종목별 체중 비율이다(푸시업 0.64·풀업/딥스 0.95·스쿼트/런지 0.88·행잉 레그 레이즈 0.32 등, Ebben et al. 2011 실측과 de Leva 1996 분절 질량 기준). 설정 탭에서 체중을 입력하지 않으면 맨몸 볼륨은 제외된다. 어시스트 종목은 (체중 × 비율 − 보조 무게) × 횟수로, 보조 무게만큼 빠진다."],
    ["3대 운동 예측(1RM)", "최근 90일 완료 세트(없으면 전체 기록)로 추정 1RM을 계산한다. 반복 구간에 따라 1~6회는 Brzycki(W × 36 ÷ (37 − R)), 7~14회는 Epley(W × (1 + R ÷ 30)), 15회 이상은 O'Conner(W × (1 + R ÷ 40)) 공식을 쓴다. 직접 바벨 기록이 있으면 그 값을 최우선으로 쓰고, 없을 때 같은 기능 근육군을 쓰는 기록 종목들을 코사인 유사도 제곱(tier 가중 × sim²)으로 가중 평균한다. 비중이 적은 보조·고립 종목은 반영 강도가 크게 줄고 무관 종목은 제외된다. 주요 환산 비율은 덤벨(한쪽 입력 ×2 = 양손 합계) ÷ 0.85(Saeterbakken et al. 2011), 인클라인 ÷ 0.83(Rodríguez-Ridao et al. 2020), 클로즈그립 ÷ 0.90(Wagner et al. 1992), 스미스 벤치 ÷ 0.97·스미스 스쿼트 × 0.92(Cotterman et al. 2005), 프론트 스쿼트 ÷ 0.80(Gullett et al. 2009), 레그 프레스는 반복-강도 보정(×0.68, Nuzzo et al. 2024) 후 (LP−16.1)÷1.66(Wong et al. 2010), 트랩바 ÷ 1.08(Swinton et al. 2011), RDL ÷ 0.75, 스쿼트↔데드리프트 교차 추정은 1.15 비율을 쓴다(Ebben et al. 2008)."],
    ["루틴 주간 볼륨·반복주기", "루틴의 주 운동일(7 − 휴식일) ÷ 사이클 길이로 주당 사이클 수를 구해 총 세트와 큰 부위 8종(가슴·등·어깨·팔·하체·복근·전완·종아리)별 주간 유효세트·비중(%)·주간 반복 횟수·평균 간격(일)을 계산한다. 세트/볼륨 토글로 볼륨 기준(설정 무게 × 목표 횟수, 덤벨은 한쪽 입력 ×2, 맨몸·어시스트는 체중 반영) 비중으로도 전환해 볼 수 있다."],
    ["부위별 피로도", "완료 세트마다 자극 비율 × 강도계수(실패지점 1.25배, 그 외 1.0) × 횟수계수(10회 기준 0.7~1.3)를 유효세트로 환산해 세부 부위 44종에 나눠 쌓고, 잔여 유효세트 8개를 피로도 100%로 표시한다."],
    ["부위별 회복 속도", "잔여 피로는 exp(−경과일 ÷ τ)로 줄고, τ = (2.8 − 1.8 × 지근 비율) × 손상 민감도 보정이다. 지근이 많은 가자미근(81%)은 반감기 약 0.8일, 속근이 많은 삼두근 외측두(지근 33%)는 약 1.8일로, 부위 목록에서 지근 비율과 반감기를 확인할 수 있다. 근거는 Johnson et al. 1973의 근육별 지근 분포, Schiaffino & Reggiani 2011의 섬유형 생리학, Chen et al. 2011의 부위별 손상 비교를 결합한 추정 모델이다."],
    ["날짜별 주요 부위", "완료 세트의 자극 총량을 큰 부위(가슴·등·어깨·팔·하체·복근·전완·종아리)별로 합산해 비중 높은 순 상위 3개를 표시한다. 세트당 자극 총량은 근육 자극 비율(%) × 강도계수(실패지점 1.25배, 일반 1.0) × 횟수계수(10회 기준 0.7~1.3) × 중량계수(√(부하 ÷ 40), 0.6~2.0 범위·덤벨 양손 합계·맨몸/어시스트 체중 반영·무중량 1.0)로 계산한다."],
    ["연속 운동주", "월요일부터 일요일까지 한 주에 완료 세트가 1개라도 있으면 운동한 주로 센다. 이번 주 기록이 아직 없으면 지난주까지의 연속을 유지한다."],
    ["참고 문서", "Johnson MA et al. (1973) Data on the distribution of fibre types in thirty-six human muscles. J Neurol Sci 18(1):111–129. DOI 10.1016/0022-510X(73)90023-3 · Schiaffino S, Reggiani C (2011) Fiber types in mammalian skeletal muscles. Physiol Rev 91(4):1447–1531 · Chen TC et al. (2011) Comparison in eccentric exercise-induced muscle damage among four limb muscles. Eur J Appl Physiol 111(2):211–223 · Jamurtas AZ et al. (2005) Comparison between leg and arm eccentric exercises of the same relative intensity on indices of muscle damage. Eur J Appl Physiol 95:179–185 · Ebben WP et al. (2011) 푸시업 지면반력 실측, J Strength Cond Res · de Leva P (1996) Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters. J Biomech 29(9):1223–1230 · Schoenfeld BJ et al. (2021) IUSCA 근비대 포지션 스탠드 · Brzycki M (1993) Strength testing—Predicting a one-rep max from reps-to-fatigue, JOPERD · Epley B (1985) Poundage Chart · O'Conner B et al. (1989) Weight Training Today · LeSuer DA et al. (1997) The accuracy of prediction equations for estimating 1-RM performance in the bench press, squat, and deadlift. J Strength Cond Res 11(4):211–213 · Nuzzo JL et al. (2024) Number of repetitions to failure across relative loads. Sports Med 54:303–321 · Saeterbakken AH et al. (2011) A comparison of muscle activity and 1-RM strength of three chest-press exercises. J Sports Sci 29(5):533–538 · Rodríguez-Ridao D et al. (2020) Effect of five bench inclinations on the EMG activity. IJERPH 17(19):7339 · Cotterman ML et al. (2005) Comparison of muscle force production using the Smith machine and free weights for bench press and squat. J Strength Cond Res 19(1):169–173 · Gullett JC et al. (2009) A biomechanical comparison of back and front squats. J Strength Cond Res 23(1):284–292 · Swinton PA et al. (2011) A biomechanical analysis of straight and hexagonal barbell deadlifts. J Strength Cond Res 25(7):2000–2009 · Ebben WP et al. (2008) / Wong DP et al. (2010) 하체·3대 운동 1RM 상관·회귀 추정, J Strength Cond Res. 부위별 회복 반감기를 직접 측정한 표는 문헌에 없어, 지근 분포와 손상 비교를 결합한 추정 모델이다."],
    ["기록 규칙", "기록은 오늘 날짜만 저장되고, 횟수가 0이거나 비어 있는 세트는 기록하지 않는다. 타깃 비율 DB에 없는 종목은 피로도 계산에서 제외된다."],
  ];
  return `<div class="card stack workout-calc-summary">
    <h3 class="card-title">계산 방법 총정리</h3>
    <p class="card-desc">볼륨·3대 운동 예측·피로도·회복·연속 운동주가 어떻게 계산되는지 한곳에 정리했다. 모두 추정값이며 의학적 진단이 아니다.</p>
    <div class="workout-history-body">
      ${rows.map(([name, desc]) => `<div class="workout-history-ex">
        <span class="workout-history-name">${esc(name)}</span>
        <span class="workout-history-sets">${esc(desc)}</span>
      </div>`).join("")}
    </div>
  </div>`;
}
let historyByDateCache = new Map();
function historyDayBodyHtml(exs, hasBw) {
  return exs.map(({ name, sets }) => {
    const sorted = [...sets].sort((a, b) => a.set_no - b.set_no);
    const doneEx = sorted.filter((l) => l.done);
    const exVol = doneEx.reduce((sum, l) => sum + workoutSetVolume(l, plan?.bodyWeightKg), 0);
    const isBwEx = bodyweightLoadFactor(name) != null;
    const volText = isBwEx && !hasBw
      ? "볼륨 - (체중 미입력)"
      : `볼륨 ${Math.round(exVol).toLocaleString("ko-KR")}kg`;
    return `<div class="workout-history-item">
      <div class="workout-history-item-head">
        <span class="workout-history-item-name">${esc(name)}</span>
        <span class="workout-history-vol">${esc(volText)}</span>
      </div>
      <div class="workout-history-set-list">
        ${sorted.map((l) => `<span class="workout-history-set-chip${l.done ? " done" : ""}${l.to_failure ? " failure" : ""}">
          <span class="workout-history-set-no">${l.set_no}세트</span>
          <span class="workout-history-set-val">${esc(workoutSetLoadLabel(l))} × ${l.reps ?? "-"}회</span>
          ${l.to_failure ? `<span class="workout-history-badge failure">실패</span>` : ""}
          <span class="workout-history-badge${l.done ? " done" : ""}">${l.done ? "✓" : "미완료"}</span>
        </span>`).join("")}
      </div>
    </div>`;
  }).join("");
}
function historyTabHtml() {
  const rows = [...(historyLogs || [])].filter((l) => l.date <= todayIso() && isWorkoutSetRecorded(l));
  if (!rows.length) {
    historyByDateCache = new Map();
    return `<div class="card stack">${emptyState("아직 운동 기록이 없습니다.")}</div>` + workoutCalcSummaryHtml();
  }
  const bw = Number(plan?.bodyWeightKg);
  const hasBw = Number.isFinite(bw) && bw > 0;
  const byDate = new Map();
  for (const l of rows) {
    if (!byDate.has(l.date)) byDate.set(l.date, new Map());
    const byEx = byDate.get(l.date);
    const key = `${l.exercise_id || ""}\u0000${l.exercise}`;
    if (!byEx.has(key)) byEx.set(key, { name: l.exercise, sets: [] });
    byEx.get(key).sets.push(l);
  }
  historyByDateCache = byDate;
  const allDates = [...byDate.keys()].sort().reverse();
  const topPartsByDate = new Map(allDates.map((date) => {
    const dayRows = [...byDate.get(date).values()].flatMap(({ sets }) => sets);
    return [date, workoutHistoryTopParts(dayRows, plan, targetMuscles)];
  }));
  const groupCounts = new Map(WORKOUT_MUSCLE_GROUPS.map((g) => [g.id,
    g.id === "all"
      ? allDates.length
      : allDates.filter((d) => topPartsByDate.get(d).some((p) => p.id === g.id)).length]));
  const activeGroup = WORKOUT_MUSCLE_GROUPS.some((g) => g.id === historyGroup) ? historyGroup : "all";
  const dates = activeGroup === "all"
    ? allDates
    : allDates.filter((d) => topPartsByDate.get(d).some((p) => p.id === activeGroup));
  const openCount = dates.filter((d) => historyOpenDates.has(d)).length;
  const groupFilterBar = `<div class="workout-history-filter">${filterChips(
    WORKOUT_MUSCLE_GROUPS.map((g) => ({ id: g.id, label: g.label, count: groupCounts.get(g.id) })),
    activeGroup, { name: "workout-history-group", label: "기록 주요 부위 필터" })}</div>`;
  const toolbar = `<div class="workout-history-toolbar">
    <p class="card-desc workout-history-note">이전 기록은 읽기 전용입니다. 수정·삭제할 수 없습니다.</p>
    <span class="workout-history-actions">
      <button type="button" class="btn" data-workout-history-expand-all
        ${!dates.length || openCount === dates.length ? "disabled" : ""}>전체 펼치기</button>
      <button type="button" class="btn" data-workout-history-collapse-all
        ${openCount === 0 ? "disabled" : ""}>전체 접기</button>
    </span>
  </div>`;
  const listHtml = !dates.length
    ? `<div class="card stack">${emptyState("선택한 주요 부위의 운동 기록이 없습니다.")}</div>`
    : dates.map((date) => {
      const exs = [...byDate.get(date).values()];
      const dayRows = exs.flatMap(({ sets }) => sets);
      const doneRows = dayRows.filter((l) => l.done);
      const doneSets = doneRows.length;
      const dayVol = doneRows.reduce((sum, l) => sum + workoutSetVolume(l, plan?.bodyWeightKg), 0);
      const dayMissingBw = !hasBw && doneRows.some((l) => bodyweightLoadFactor(l.exercise) != null);
      const dayVolText = dayVol > 0 || !dayMissingBw
        ? `총 볼륨 ${Math.round(dayVol).toLocaleString("ko-KR")}kg`
        : "총 볼륨 - (체중 미입력)";
      const open = historyOpenDates.has(date);
      const bodyId = `workout-history-${date}`;
      return `<div class="card stack workout-history-day" data-workout-history-day="${esc(date)}">
        <div class="workout-ex-head"><div class="workout-ex-main">
          <h3 class="card-title">${esc(fmtDate(date))}</h3>
          <p class="card-desc">주요 부위 ${esc(workoutHistoryPartSummary(dayRows, plan, targetMuscles))}</p>
          <p class="card-desc">완료 ${doneSets}세트 · 종목 ${exs.length}개 · ${esc(dayVolText)}</p>
        </div>
        <div class="workout-history-day-actions">
          <button type="button" class="btn workout-history-share" data-workout-history-share="${esc(date)}">공유</button>
          <button type="button" class="btn workout-history-toggle" data-workout-history-toggle="${esc(date)}"
            aria-expanded="${open}" aria-controls="${bodyId}">${open ? "접기" : "펼치기"}</button>
        </div></div>
        <div class="workout-history-body" id="${bodyId}" ${open ? 'data-rendered="1"' : "hidden"}>${open ? historyDayBodyHtml(exs, hasBw) : ""}</div>
      </div>`;
    }).join("");
  return groupFilterBar + toolbar + listHtml + workoutCalcSummaryHtml();
}
const BODY_SHAPE_GROUPS = {
  "전완": ["전완 굴곡근", "전완 신전근"],
  "승모근 중·하부": ["승모근 중부", "승모근 하부"],
  "광배근 상·하부": ["광배근 상부", "광배근 하부"],
  "대둔근·중둔근": ["대둔근", "중둔근"],
  "반건양근·반막양근": ["반건양근", "반막양근"],
};
const SHARE_FONT = "-apple-system,BlinkMacSystemFont,'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif";
const approxSharePx = (str, fontSize) => {
  let w = 0;
  for (const ch of String(str || "")) {
    if (ch === " ") w += 0.32;
    else if (/[0-9A-Za-z.,·×\-:%()/]/.test(ch)) w += 0.56;
    else w += 0.96;
  }
  return w * fontSize;
};
const wrapShareItems = (items, fontSize, maxWidth, sep = "  ·  ") => {
  const lines = [];
  let cur = "";
  for (const item of items) {
    const next = cur ? `${cur}${sep}${item}` : item;
    if (cur && approxSharePx(next, fontSize) > maxWidth) {
      lines.push(cur);
      cur = item;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines;
};

export function buildWorkoutShareExercises(exs, bodyWeightKg) {
  const bw = Number(bodyWeightKg);
  const hasBw = Number.isFinite(bw) && bw > 0;
  const allRows = (exs || []).flatMap(({ sets }) => sets || []);
  const hasAnyDone = allRows.some((l) => l.done);
  const out = [];
  for (const { name, sets } of exs || []) {
    const sorted = [...(sets || [])].sort((a, b) => a.set_no - b.set_no);
    const chosen = hasAnyDone ? sorted.filter((l) => l.done) : sorted;
    if (!chosen.length) continue;
    const doneSets = sorted.filter((l) => l.done);
    const exVol = doneSets.reduce((sum, l) => sum + workoutSetVolume(l, bodyWeightKg), 0);
    const isBwEx = bodyweightLoadFactor(name) != null;
    const volumeText = exVol > 0
      ? `총볼륨 ${Math.round(exVol).toLocaleString("ko-KR")}kg`
      : (isBwEx && !hasBw ? "총볼륨 -" : "");
    const e1rm = estimateExerciseE1RM(doneSets, name);
    const setLabels = chosen.map((l) => {
      const reps = l.reps != null ? `${l.reps}회` : "-";
      return `${l.set_no}세트 ${workoutSetLoadLabel(l)} × ${reps}`;
    });
    out.push({ name, setLabels, volume: Math.round(exVol), volumeText, e1rm });
  }
  return out;
}

export function buildWorkoutShareSvg({
  date, partSummary, volumeNumber, volumeUnit = "kg", volumeText,
  doneSets = 0, streakWeeks = 0, exercises = [], stimulated, theme = "light",
}) {
  const W = 1080;
  const PAD = 76;
  const CONTENT_W = W - PAD * 2;
  const isDark = theme === "dark";
  const fg = isDark ? "#111111" : "#ffffff";
  const sub = isDark ? "rgba(17,17,17,0.62)" : "rgba(255,255,255,0.68)";
  const sub2 = isDark ? "rgba(17,17,17,0.82)" : "rgba(255,255,255,0.84)";
  const line = isDark ? "rgba(17,17,17,0.22)" : "rgba(255,255,255,0.22)";
  const bodyBase = isDark ? "rgba(17,17,17,0.82)" : "rgba(14,14,18,0.88)";
  const bodyIdle = isDark ? "rgba(145,145,152,0.68)" : "rgba(128,128,136,0.82)";
  const accent = "#fc4c02";
  const shadow = isDark
    ? "drop-shadow(0 2px 6px rgba(255,255,255,0.32))"
    : "drop-shadow(0 3px 10px rgba(0,0,0,0.45))";

  const intensityOf = (part) => {
    if (stimulated?.has?.(part)) return stimulated.get(part);
    const subs = BODY_SHAPE_GROUPS[part] || [];
    let best = 0;
    for (const s of subs) best = Math.max(best, stimulated?.get?.(s) || 0);
    return best;
  };
  const renderBody = (shapes, offsetX, offsetY, heightPx) => {
    const scale = heightPx / 1024;
    const srcX = shapes === BODY_FRONT ? 150 : 785;
    const paths = shapes.map(({ part, d }) => {
      if (part === "base") return `<path d="${d}" fill="${bodyBase}"/>`;
      const hit = intensityOf(part);
      if (hit > 0) {
        const op = (0.55 + 0.45 * hit).toFixed(2);
        return `<path d="${d}" fill="${accent}" fill-opacity="${op}"/>`;
      }
      return `<path d="${d}" fill="${bodyIdle}"/>`;
    }).join("");
    return `<g transform="translate(${offsetX}, ${offsetY}) scale(${scale.toFixed(5)}) translate(${-srcX}, 0)">${paths}</g>`;
  };

  const dateStr = fmtDate(date);
  const dateLabel = esc(dateStr);
  const dateRuleX1 = Math.min(W - PAD - 80, Math.round(PAD + approxSharePx(dateStr, 40) + 32));
  const partLabel = esc(partSummary || "부위 정보 없음");

  // 총 볼륨 숫자/단위 분리 (volumeNumber 우선, 없으면 volumeText 파싱)
  let volNum = volumeNumber != null ? String(volumeNumber) : "";
  let volUnit = volumeUnit ?? "";
  if (!volNum && volumeText) {
    const m = String(volumeText).trim().match(/^(.+?)\s*(kg)$/i);
    if (m) { volNum = m[1]; volUnit = m[2]; }
    else { volNum = String(volumeText); volUnit = ""; }
  }
  if (!volNum) { volNum = "-"; volUnit = ""; }

  const streakNum = Number(streakWeeks) || 0;
  const streakSvg = streakNum > 0
    ? `${esc(String(streakNum))}<tspan dx="10" fill="${sub2}" font-size="46" font-weight="700" letter-spacing="0">주째</tspan>`
    : `-`;

  // 전/후면 신체도 (높이 410px, 중앙 대칭 배치)
  const bodyY = 696;
  const bodyH = 410;
  const bodyPartsSvg = `${renderBody(BODY_FRONT, 234, bodyY, bodyH)}
    ${renderBody(BODY_BACK, 598, bodyY, bodyH)}`;

  // 종목별 세트 상세 + 총볼륨 + e1RM (실패지점 및 '종목' 단어 제외)
  let cursorY = bodyY + bodyH + 54;
  const exBlocks = [];
  const exList = Array.isArray(exercises) ? exercises : [];
  if (exList.length) {
    exBlocks.push(`<line x1="${PAD}" y1="${cursorY}" x2="${W - PAD}" y2="${cursorY}" stroke="${line}" stroke-width="2"/>`);
    cursorY += 56;
    for (const item of exList) {
      const nameStr = String(item?.name || "").trim();
      if (!nameStr) continue;
      const metaParts = [];
      if (item.volumeText) metaParts.push(item.volumeText);
      if (item.e1rm != null && Number(item.e1rm) > 0) {
        metaParts.push(`e1RM ${Math.round(Number(item.e1rm)).toLocaleString("ko-KR")}kg`);
      }
      const metaStr = metaParts.join(" · ");
      const sameRowMeta = metaStr
        && (approxSharePx(nameStr, 34) + approxSharePx(metaStr, 24) + 32 <= CONTENT_W);

      exBlocks.push(`<text x="${PAD}" y="${cursorY}" fill="${fg}" font-size="34" font-weight="800" letter-spacing="-0.6">${esc(nameStr)}</text>`);
      if (sameRowMeta) {
        exBlocks.push(`<text x="${W - PAD}" y="${cursorY - 2}" fill="${sub}" font-size="24" font-weight="700" text-anchor="end" letter-spacing="-0.3">${esc(metaStr)}</text>`);
      } else if (metaStr) {
        cursorY += 34;
        exBlocks.push(`<text x="${PAD}" y="${cursorY}" fill="${sub}" font-size="24" font-weight="700" letter-spacing="-0.3">${esc(metaStr)}</text>`);
      }

      cursorY += 40;
      const setLines = wrapShareItems(item.setLabels || [], 25, CONTENT_W, "  ·  ");
      for (const sLine of setLines) {
        exBlocks.push(`<text x="${PAD}" y="${cursorY}" fill="${sub2}" font-size="25" font-weight="600" letter-spacing="-0.3">${esc(sLine)}</text>`);
        cursorY += 38;
      }
      cursorY += 22;
    }
  }

  const H = Math.max(1350, Math.ceil(cursorY + 56));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <g style="filter:${shadow};font-family:${SHARE_FONT}" text-anchor="start">
    <text x="${PAD}" y="112" fill="${sub2}" font-size="40" font-weight="700" letter-spacing="-0.5">${dateLabel}</text>
    <line x1="${dateRuleX1}" y1="98" x2="${W - PAD}" y2="98" stroke="${line}" stroke-width="2"/>
    <text x="${PAD}" y="176" fill="${sub2}" font-size="38" font-weight="600" letter-spacing="-0.5">${partLabel}</text>
    <text x="${PAD}" y="286" fill="${sub}" font-size="34" font-weight="700">총 볼륨</text>
    <text x="${PAD}" y="428" fill="${fg}" font-size="136" font-weight="900" letter-spacing="-3">${esc(volNum)}${volUnit ? `<tspan dx="18" fill="${sub}" font-size="68" font-weight="700" letter-spacing="0">${esc(volUnit)}</tspan>` : ""}</text>
    <text x="${PAD}" y="538" fill="${sub}" font-size="34" font-weight="700">완료 세트</text>
    <text x="${PAD}" y="632" fill="${fg}" font-size="80" font-weight="900" letter-spacing="-1.5">${esc(String(doneSets))}<tspan dx="10" fill="${sub2}" font-size="46" font-weight="700" letter-spacing="0">세트</tspan></text>
    <line x1="496" y1="504" x2="496" y2="650" stroke="${line}" stroke-width="2"/>
    <text x="556" y="538" fill="${sub}" font-size="34" font-weight="700">연속 운동주</text>
    <text x="556" y="632" fill="${fg}" font-size="80" font-weight="900" letter-spacing="-1.5">${streakSvg}</text>
    ${bodyPartsSvg}
    ${exBlocks.join("\n    ")}
  </g>
</svg>`;
}
async function renderShareSvgToPngBlob(svgStr) {
  const mW = svgStr.match(/\bwidth="(\d+)"/);
  const mH = svgStr.match(/\bheight="(\d+)"/);
  const width = Number(mW?.[1]) || 1080;
  const height = Number(mH?.[1]) || 1350;
  const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("이미지 렌더링에 실패했습니다."));
      i.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG 생성에 실패했습니다."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}
function openWorkoutShareModal(date) {
  const exMap = historyByDateCache.get(date);
  if (!exMap) return;
  const exs = [...exMap.values()];
  const dayRows = exs.flatMap(({ sets }) => sets);
  const doneRows = dayRows.filter((l) => l.done);
  const bw = Number(plan?.bodyWeightKg);
  const hasBw = Number.isFinite(bw) && bw > 0;
  const dayVol = doneRows.reduce((sum, l) => sum + workoutSetVolume(l, plan?.bodyWeightKg), 0);
  const dayMissingBw = !hasBw && doneRows.some((l) => bodyweightLoadFactor(l.exercise) != null);
  const hasVol = dayVol > 0 || !dayMissingBw;
  const volumeNumber = hasVol ? Math.round(dayVol).toLocaleString("ko-KR") : "-";
  const volumeUnit = hasVol ? "kg" : "";
  const partSummary = workoutHistoryPartSummary(dayRows, plan, targetMuscles);
  const stimulated = workoutDayStimulatedParts(dayRows, plan, targetMuscles);
  const streakWeeks = workoutStreakWeeks(historyLogs || [], date, plan?.bodyWeightKg).current;
  const exercises = buildWorkoutShareExercises(exs, plan?.bodyWeightKg);
  const basePayload = {
    date,
    partSummary,
    volumeNumber,
    volumeUnit,
    doneSets: doneRows.length,
    streakWeeks,
    exercises,
    stimulated,
  };
  let shareTheme = "light"; // light = 흰색 글자(어두운 사진 위), dark = 검정 글자(밝은 사진 위)
  let previewUrl = null;
  const revokePreview = () => {
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  };
  openInfoModal({
    title: `${fmtDate(date)} 기록 공유`,
    sub: "투명 배경 PNG · 복사해서 사진이나 스토리에 바로 붙여넣기할 수 있습니다.",
    bodyHtml: `
      <div class="workout-share-modal">
        <div class="workout-share-top">
          <span class="workout-share-badge">TRANSPARENT PNG</span>
          <div class="workout-share-theme">${segTabs(
            [{ id: "light", label: "흰색 텍스트" }, { id: "dark", label: "검정 텍스트" }],
            shareTheme, { dataAttr: "workout-share-theme", label: "공유 이미지 텍스트 색상" })}</div>
        </div>
        <div class="workout-share-stage theme-light" data-workout-share-stage>
          <img class="workout-share-preview" data-workout-share-img alt="투명 배경 운동 기록 공유 미리보기">
        </div>
        <div class="workout-share-actions">
          <button type="button" class="btn btn-primary" data-workout-share-copy>클립보드 복사</button>
          <button type="button" class="btn" data-workout-share-download>PNG 다운로드</button>
        </div>
        <p class="card-desc workout-share-status" data-workout-share-status aria-live="polite">사진 배경 밝기에 맞춰 흰색/검정 텍스트를 전환할 수 있습니다.</p>
      </div>`,
  });
  const modal = $("#info-modal");
  const imgEl = modal?.querySelector("[data-workout-share-img]");
  const stageEl = modal?.querySelector("[data-workout-share-stage]");
  const statusEl = modal?.querySelector("[data-workout-share-status]");
  const copyBtn = modal?.querySelector("[data-workout-share-copy]");
  const dlBtn = modal?.querySelector("[data-workout-share-download]");
  const setStatus = (t) => { if (statusEl) statusEl.textContent = t; };
  const getSvg = () => buildWorkoutShareSvg({ ...basePayload, theme: shareTheme });
  const refreshPreview = () => {
    revokePreview();
    const blob = new Blob([getSvg()], { type: "image/svg+xml;charset=utf-8" });
    previewUrl = URL.createObjectURL(blob);
    if (imgEl) imgEl.src = previewUrl;
    if (stageEl) {
      stageEl.classList.toggle("theme-light", shareTheme === "light");
      stageEl.classList.toggle("theme-dark", shareTheme === "dark");
    }
    modal?.querySelectorAll("[data-workout-share-theme]").forEach((b) => {
      const active = b.dataset.workoutShareTheme === shareTheme;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    syncIndicatorNow(modal?.querySelector(".workout-share-theme .seg"));
  };
  refreshPreview();
  modal?.querySelectorAll("[data-workout-share-theme]").forEach((b) =>
    b.addEventListener("click", () => {
      const next = b.dataset.workoutShareTheme;
      if (!next || next === shareTheme) return;
      shareTheme = next;
      refreshPreview();
    }));
  const triggerDownload = (blob) => {
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = `workout-${date}-${shareTheme}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };
  copyBtn?.addEventListener("click", async () => {
    copyBtn.disabled = true;
    setStatus("투명 PNG 이미지를 생성하는 중입니다.");
    try {
      const pngBlob = await renderShareSvgToPngBlob(getSvg());
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
        setStatus("클립보드에 투명 PNG를 복사했습니다. 스토리나 메신저에 바로 붙여넣기하세요.");
      } else {
        triggerDownload(pngBlob);
        setStatus("이 브라우저는 이미지 클립보드 복사를 지원하지 않아 PNG 파일로 다운로드했습니다.");
      }
    } catch {
      try {
        const pngBlob = await renderShareSvgToPngBlob(getSvg());
        triggerDownload(pngBlob);
        setStatus("클립보드 복사 권한이 없어 PNG 파일로 대신 다운로드했습니다.");
      } catch {
        setStatus("공유 이미지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      copyBtn.disabled = false;
    }
  });
  dlBtn?.addEventListener("click", async () => {
    dlBtn.disabled = true;
    setStatus("투명 PNG를 준비하는 중입니다.");
    try {
      const pngBlob = await renderShareSvgToPngBlob(getSvg());
      triggerDownload(pngBlob);
      setStatus("투명 PNG 파일을 다운로드했습니다.");
    } catch {
      setStatus("PNG 다운로드에 실패했습니다.");
    } finally {
      dlBtn.disabled = false;
    }
  });
}

// ---------- 설정 탭: 신체 지표(체중·골격근량 추이) + 루틴 목록·보기/수정 폼 (2열 1:3) ----------
function routineTabHtml() {
  const n = normalizeWorkoutPlan(plan);
  if (!n.routines.length) {
    clearRoutineEdit();
    return `<div class="grid workout-routine-layout stack">
      <div class="workout-routine-sidebar">
        ${bodyMetricsCardHtml()}
        <div class="card workout-routine-list-card">
          <div class="workout-ex-head"><div class="workout-ex-main">
            <h3 class="card-title">루틴</h3>
            <p class="card-desc">루틴이 없습니다. 빈 루틴으로 새로 만들거나 기본 루틴으로 시작할 수 있습니다.</p>
          </div>
          <div class="workout-routine-add-actions">
            <button type="button" class="btn" data-workout-routine-add-empty>+ 빈 루틴 추가</button>
            <button type="button" class="btn" data-workout-routine-add-default>+ 기본 루틴 추가</button>
          </div></div>
          ${emptyState("아직 루틴이 없습니다.")}
        </div>
      </div>
      <div class="card workout-routine-edit">
        <div class="workout-ex-head"><div class="workout-ex-main">
          <h3 class="card-title">루틴 보기</h3>
          <p class="card-desc">왼쪽에서 루틴을 추가한 뒤 보기 버튼을 눌러 확인할 수 있습니다.</p>
        </div></div>
        ${emptyState("수정할 루틴을 선택해 주세요.")}
      </div>
    </div>`;
  }
  const savedEditing = editingRoutineId
    ? n.routines.find((r) => r.id === editingRoutineId) : null;
  if (!savedEditing) clearRoutineEdit();
  else if (!editingDraft || editingDraft.id !== savedEditing.id) editingDraft = cloneRoutine(savedEditing);
  const editing = savedEditing ? editingDraft : null;
  const dirtyNow = editing ? isEditingDirty() : false;
  const list = n.routines.map((r) => {
    const active = r.id === n.activeRoutineId;
    const isEditing = r.id === editing?.id;
    const rowDirty = isEditing && dirtyNow;
    const editLabel = isEditing ? (rowDirty ? "수정완료" : "닫기") : "보기";
    const exCount = workoutDaysOf(r).reduce((sum, d) => sum + exercisesOfPlan(d, r).length, 0);
    const setCount = workoutDaysOf(r).reduce((sum, d) =>
      sum + exercisesOfPlan(d, r).reduce((a, e) => a + e.sets, 0), 0);
    return `<div class="workout-routine-row ${active ? "active" : ""} ${isEditing ? "editing" : ""}">
      <div class="workout-ex-main">
        <h3 class="card-title">${esc(r.name)}${active ? ` <span class="workout-custom-badge">현재 루틴</span>` : ""}${r.blank && exCount === 0 ? ` <span class="workout-custom-badge">빈 루틴</span>` : ""}</h3>
        <p class="card-desc">${workoutRestDows(r).length === 0 ? "휴식 없음" : `${restDaysLabel(r)} 휴식`} · 종목 ${exCount}개 · 주 ${setCount}세트</p>
      </div>
      <div class="workout-routine-actions">
        <div class="workout-routine-actions-main${active ? "" : " has-use"}">
          ${active ? "" : `<button type="button" class="btn" data-workout-routine-use="${esc(r.id)}">이 루틴 사용</button>`}
          <button type="button" class="btn${rowDirty ? " btn-primary" : ""}" data-workout-routine-edit="${esc(r.id)}">${editLabel}</button>
        </div>
        <div class="workout-routine-actions-sub">
          <button type="button" class="btn" data-workout-routine-copy="${esc(r.id)}">복제</button>
          <button type="button" class="btn btn-danger" data-workout-routine-delete="${esc(r.id)}">삭제</button>
        </div>
      </div>
    </div>`;
  }).join("");
  const editCard = !editing
    ? `<div class="card workout-routine-edit">
      <div class="workout-ex-head"><div class="workout-ex-main">
        <h3 class="card-title">루틴 보기</h3>
        <p class="card-desc">왼쪽에서 확인할 루틴의 보기 버튼을 눌러 주세요.</p>
      </div></div>
      ${emptyState("수정할 루틴을 선택해 주세요.")}
    </div>`
    : `<div class="card workout-routine-edit">
      <div class="workout-ex-head"><div class="workout-ex-main">
        <h3 class="card-title">${dirtyNow ? "루틴 수정" : "루틴 보기"} · ${esc(editing.name.trim() || "이름 없음")}</h3>
        <p class="card-desc">값을 바꾸면 왼쪽 버튼이 수정완료로 바뀝니다. 수정완료 버튼을 눌러야 저장되며, 다른 탭으로 이동하거나 새로고침하면 저장되지 않습니다.</p>
      </div></div>
      <label class="field"><span>루틴 이름</span>
        <input type="text" maxlength="40" data-workout-routine-name data-routine-id="${esc(editing.id)}" value="${esc(editing.name)}"></label>
      ${settingsHtml(editing, editing.id)}
      ${routineWeeklyStatsHtml(editing)}
      <div class="workout-routine-day-bar">
        <div class="workout-routine-day-seg">${segTabs(workoutDaysOf(editing).map((d) => ({ id: d.day, label: `DAY ${d.day}` })),
          Math.min(editingDay, workoutDaysOf(editing).length), { dataAttr: "routine-edit-day", label: "수정할 DAY" })}</div>
        <div class="workout-routine-day-actions">
          <button type="button" class="btn" data-routine-day-add
            ${workoutDaysOf(editing).length >= MAX_WORKOUT_CYCLE_DAYS ? "disabled" : ""}
            title="최대 ${MAX_WORKOUT_CYCLE_DAYS}일까지 추가할 수 있습니다">+ DAY 추가</button>
          <button type="button" class="btn btn-danger" data-routine-day-delete="${Math.min(editingDay, workoutDaysOf(editing).length)}"
            ${workoutDaysOf(editing).length <= MIN_WORKOUT_CYCLE_DAYS ? "disabled" : ""}
            title="최소 ${MIN_WORKOUT_CYCLE_DAYS}일은 유지해야 합니다">DAY ${Math.min(editingDay, workoutDaysOf(editing).length)} 삭제</button>
        </div>
      </div>
      ${exerciseCardsHtml({ day: workoutDaysOf(editing)[Math.min(editingDay, workoutDaysOf(editing).length) - 1], planArg: editing,
        routineId: editing.id, mode: "routine" })}
    </div>`;
  return `<div class="grid workout-routine-layout stack">
    <div class="workout-routine-sidebar">
      ${bodyMetricsCardHtml()}
      <div class="card workout-routine-list-card">
        <div class="workout-ex-head"><div class="workout-ex-main">
          <h3 class="card-title">루틴</h3>
          <p class="card-desc">루틴은 일주일 사이클 하나입니다. 보기 버튼으로 오른쪽에서 확인하고, 값을 고치면 수정완료로 저장합니다.</p>
        </div>
        <div class="workout-routine-add-actions">
          <button type="button" class="btn" data-workout-routine-add-empty>+ 빈 루틴 추가</button>
        </div></div>
        <div class="workout-routine-list">${list}</div>
      </div>
    </div>
    ${editCard}
  </div>`;
}

function draw(el, monday) {
  const tab = workoutTab();
  if (tab === "today") selectedDate = todayIso(); // 운동 탭은 오늘 기록만
  const isToday = selectedDate === todayIso();
  const readOnly = !isToday; // 다른 요일은 보기만, 기록은 오늘만 저장한다
  const routine = routineOf(selectedDate);
  const stats = dayStats(selectedDate);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
  const weekDone = weekDays.reduce((s, d) => s + dayStats(d).done, 0);
  const weekTotal = weekDays.reduce((s, d) => s + dayStats(d).total, 0);
  const restDows = workoutRestDows(plan);

  const weekStrip = `<div class="workout-week stack" role="tablist" aria-label="요일 선택">
    ${weekDays.map((d) => {
      const r = routineOf(d);
      const st = dayStats(d);
      const pctDone = st.total ? st.done / st.total : 0;
      return `<button type="button" role="tab" aria-selected="${d === selectedDate}"
        class="workout-day ${d === selectedDate ? "active" : ""} ${d === todayIso() ? "today" : ""}"
        data-workout-date="${d}">
        <span class="workout-day-dow">${DOW[dowOf(d)]}</span>
        <span class="workout-day-num">${Number(d.slice(8))}</span>
        <span class="workout-day-label">${r ? `DAY ${r.day}` : "휴식"}</span>
        <span class="workout-day-part">${r ? esc(r.title) : ""}</span>
        <span class="workout-day-bar">${r ? progressBar(pctDone) : ""}</span>
      </button>`;
    }).join("")}
  </div>`;

  const hasRoutine = normalizeWorkoutPlan(plan).routines.length > 0;
  const head = pageHead("운동", tab === "today" ? "오늘 운동만 기록합니다."
    : tab === "exercises" ? "종목 DB에서 타깃 근육 비율을 확인합니다."
    : tab === "history" ? "이전 운동 기록을 날짜별로 확인합니다."
    : tab === "routine" ? "체중·골격근량과 일주일 사이클 루틴을 관리합니다."
    : !hasRoutine ? "루틴이 없습니다. 빈 루틴이나 기본 루틴으로 시작할 수 있습니다."
    : restDows.length === 0
    ? `휴식 없이 DAY 1부터 DAY ${normalizeWorkoutPlan(plan).cycleDays}까지 순서대로 진행합니다.`
    : `${restDaysLabel(plan)}은 쉬는 날입니다. DAY 1부터 DAY ${normalizeWorkoutPlan(plan).cycleDays}까지 순서대로 진행합니다.`,
    `<div class="workout-head-actions">
      ${segTabs(WORKOUT_TABS, tab, { dataAttr: "workout-tab", label: "운동 탭" })}
    </div>`);

  const failureRatio = stats.done ? stats.failure / stats.done : 0;
  const summary = `<div class="grid grid-4 stack workout-summary">
    <div class="card">${statBlock({ label: isToday ? "오늘 진행" : "선택일 진행", value: routine ? `${stats.done} / ${stats.total}세트` : "휴식",
      sub: routine ? `${fmtDate(selectedDate)} · DAY ${routine.day} ${routine.title}` : fmtDate(selectedDate),
      bar: routine ? { ratio: stats.total ? stats.done / stats.total : 0 } : null })}</div>
    <div class="card" data-workout-summary-volume>${statBlock({ label: isToday ? "오늘 볼륨" : "선택일 볼륨", value: `${Math.round(stats.volume).toLocaleString("ko-KR")}kg`,
      sub: "완료 세트의 무게 × 횟수 합계입니다." })}</div>
    <div class="card">${statBlock({ label: "이번 주 진행", value: `${weekDone} / ${weekTotal}세트`,
      sub: `이번 주 운동일 ${7 - restDows.length}일 기준입니다.`,
      bar: { ratio: weekTotal ? weekDone / weekTotal : 0 } })}</div>
    <div class="card">${statBlock({ label: "실패지점 비율",
      value: routine && stats.done ? `${Math.round(failureRatio * 100)}%` : "-",
      sub: routine ? `완료 ${stats.done}세트 중 ${stats.failure}세트를 실패지점까지 했습니다.` : "휴식일입니다.",
      bar: routine ? { ratio: failureRatio } : null })}</div>
  </div>`;

  let body;
  if (!hasRoutine) {
    body = `<div class="card stack"><div class="workout-rest">
      <p class="workout-rest-title">루틴이 없습니다.</p>
      <p class="card-desc">빈 루틴으로 새로 만들거나 기본 루틴으로 시작할 수 있습니다. 운동 기록은 그대로 남아 있습니다.</p>
      <span class="workout-routine-add-actions">
        <button type="button" class="btn" data-workout-routine-add-empty>+ 빈 루틴 추가</button>
        <button type="button" class="btn" data-workout-routine-add-default>+ 기본 루틴 추가</button>
      </span>
    </div></div>`;
  } else if (!routine) {
    body = `<div class="card stack"><div class="workout-rest">
      <p class="workout-rest-title">${isToday ? "오늘은" : `${fmtDate(selectedDate)}은`} 쉬는 날입니다.</p>
      <p class="card-desc">${restDaysLabel(plan)}은 휴식입니다. 다른 요일은 보기만 할 수 있고, 기록은 오늘만 저장됩니다.</p>
    </div></div>`;
  } else {
    body = exerciseCardsHtml({ day: routine, planArg: plan,
      routineId: normalizeWorkoutPlan(plan).activeRoutineId, mode: "home", readOnly });
  }

  el.innerHTML = tab === "home"
    ? `${head}${overviewHtml()}${weekStrip}${summary}${fatigueHtml()}
        <p class="workout-save-state" data-workout-state aria-live="polite"></p>`
    : tab === "today"
    ? `${head}<p class="workout-save-state" data-workout-state aria-live="polite"></p>${body}`
    : `${head}<p class="workout-save-state" data-workout-state aria-live="polite"></p>${
      tab === "exercises" ? exercisesTabHtml()
      : tab === "history" ? historyTabHtml() : routineTabHtml()}`;
  bind(el, monday);
}

function setSaveState(el, text) {
  const s = el.querySelector("[data-workout-state]");
  if (s) s.textContent = text;
}

// 탭 전환 로딩 표시: 스피너가 아니라 스켈레톤이다. 클릭 즉시 활성 탭을
// 옮기고 본문을 대상 탭 배치의 스켈레톤으로 교체한다 (지연 없이 무조건).
// 제목·탭 줄은 실제 요소를 유지해 전환 중에도 다른 탭을 누를 수 있다.
let workoutTabLoadSeq = 0;
function beginWorkoutTabLoading(el, btn) {
  const seq = ++workoutTabLoadSeq;
  el.setAttribute("aria-busy", "true");
  el.classList.add("workout-switching");
  el.querySelectorAll("[data-workout-tab]").forEach((b) => {
    const on = b === btn;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  syncIndicatorNow(btn.closest(".seg"));
  // 제목 줄은 유지하되 설명은 대상 탭 기준으로 즉시 맞춘다
  const id = btn.dataset.workoutTab;
  const desc = el.querySelector(".page-desc");
  const cycleDays = normalizeWorkoutPlan(plan).cycleDays;
  if (desc) desc.textContent = id === "today" ? "오늘 운동만 기록합니다."
    : id === "exercises" ? "종목 DB에서 타깃 근육 비율을 확인합니다."
    : id === "history" ? "이전 운동 기록을 날짜별로 확인합니다."
    : id === "routine" ? "체중·골격근량과 일주일 사이클 루틴을 관리합니다."
    : workoutRestDows(plan).length === 0
    ? `휴식 없이 DAY 1부터 DAY ${cycleDays}까지 순서대로 진행합니다.`
    : `${restDaysLabel(plan)}은 쉬는 날입니다. DAY 1부터 DAY ${cycleDays}까지 순서대로 진행합니다.`;
  const head = el.querySelector(".page-head");
  const skeleton = document.createElement("div");
  skeleton.className = "workout-tab-skeleton";
  skeleton.setAttribute("role", "status");
  skeleton.setAttribute("aria-label", "불러오는 중입니다.");
  skeleton.innerHTML = skeletonHtml("workout",
    { workoutTab: btn.dataset.workoutTab, head: false });
  if (head) {
    // 제목 줄 뒤 본문만 스켈레톤으로 교체 (이전 탭 화면 잔상 제거)
    while (head.nextSibling) head.nextSibling.remove();
    head.after(skeleton);
  } else {
    el.replaceChildren(skeleton);
  }
  return seq;
}
function endWorkoutTabLoading(el, seq) {
  if (seq !== workoutTabLoadSeq) return;
  el.classList.remove("workout-switching");
  el.removeAttribute("aria-busy");
}

function bind(el, monday) {
  bindTips(el);
  const daySeg = el.querySelector(".workout-routine-day-seg .seg");
  if (daySeg) syncIndicatorNow(daySeg);
  const bwInput = el.querySelector("[data-workout-body-weight]");
  const smInput = el.querySelector("[data-workout-skeletal-muscle]");
  const commitBodyWeight = (input, { allowEmpty = true } = {}) => {
    if (!input || !input.isConnected) return;
    const raw = input.value.trim();
    const v = raw === "" ? null : Math.round(Number(raw) * 10) / 10;
    if (v == null && !allowEmpty) return;
    if (v != null && (!Number.isFinite(v) || v < 20 || v > 300)) {
      input.value = plan.bodyWeightKg ?? "";
      setSaveState(el, "체중은 20~300kg 사이로 입력해 주세요.");
      setBodyWeightStatus(el, "체중은 20~300kg 사이로 입력해 주세요.");
      return;
    }
    if (v === (plan.bodyWeightKg ?? null)) return;
    const nextHist = v == null
      ? (plan.bodyWeightHistory || [])
      : upsertMetricHistoryLocal(plan.bodyWeightHistory, todayIso(), v);
    savePlan(el, monday, { ...plan, bodyWeightKg: v, bodyWeightHistory: nextHist },
      v == null ? "체중을 지웠습니다. 맨몸 운동은 볼륨에서 제외됩니다." : "체중을 저장했습니다.",
      {
        redraw: false,
        showBwStatus: true,
        onUpdate: () => patchBodyWeightUi(el),
        onRollback: () => { if (input.isConnected) input.value = plan.bodyWeightKg ?? ""; },
      });
  };
  const commitSkeletalMuscle = (input, { allowEmpty = true } = {}) => {
    if (!input || !input.isConnected) return;
    const raw = input.value.trim();
    const v = raw === "" ? null : Math.round(Number(raw) * 10) / 10;
    if (v == null && !allowEmpty) return;
    if (v != null && (!Number.isFinite(v) || v < 5 || v > 150)) {
      input.value = plan.skeletalMuscleKg ?? "";
      setSaveState(el, "골격근량은 5~150kg 사이로 입력해 주세요.");
      setBodyWeightStatus(el, "골격근량은 5~150kg 사이로 입력해 주세요.");
      return;
    }
    if (v === (plan.skeletalMuscleKg ?? null)) return;
    const nextHist = v == null
      ? (plan.skeletalMuscleHistory || [])
      : upsertMetricHistoryLocal(plan.skeletalMuscleHistory, todayIso(), v);
    savePlan(el, monday, { ...plan, skeletalMuscleKg: v, skeletalMuscleHistory: nextHist },
      v == null ? "골격근량을 지웠습니다." : "골격근량을 저장했습니다.",
      {
        redraw: false,
        showBwStatus: true,
        onUpdate: () => patchBodyWeightUi(el),
        onRollback: () => { if (input.isConnected) input.value = plan.skeletalMuscleKg ?? ""; },
      });
  };
  if (bwInput) {
    bwInput.addEventListener("input", () => {
      clearTimeout(bodyWeightTimer);
      const raw = bwInput.value.trim();
      if (raw === "" || /[.,]$/.test(raw)) return;
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 20 || v > 300) return;
      bodyWeightTimer = setTimeout(() => {
        bodyWeightTimer = null;
        commitBodyWeight(bwInput, { allowEmpty: false });
      }, 500);
    });
    bwInput.addEventListener("change", () => {
      clearTimeout(bodyWeightTimer);
      bodyWeightTimer = null;
      commitBodyWeight(bwInput, { allowEmpty: true });
    });
    bwInput.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      clearTimeout(bodyWeightTimer);
      bodyWeightTimer = null;
      commitBodyWeight(bwInput, { allowEmpty: true });
    });
  }
  if (smInput) {
    smInput.addEventListener("input", () => {
      clearTimeout(skeletalMuscleTimer);
      const raw = smInput.value.trim();
      if (raw === "" || /[.,]$/.test(raw)) return;
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 5 || v > 150) return;
      skeletalMuscleTimer = setTimeout(() => {
        skeletalMuscleTimer = null;
        commitSkeletalMuscle(smInput, { allowEmpty: false });
      }, 500);
    });
    smInput.addEventListener("change", () => {
      clearTimeout(skeletalMuscleTimer);
      skeletalMuscleTimer = null;
      commitSkeletalMuscle(smInput, { allowEmpty: true });
    });
    smInput.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      clearTimeout(skeletalMuscleTimer);
      skeletalMuscleTimer = null;
      commitSkeletalMuscle(smInput, { allowEmpty: true });
    });
  }
  el.querySelectorAll("[data-workout-cols]").forEach((b) =>
    b.addEventListener("click", () => {
      const cols = Number(b.dataset.workoutCols);
      if (cols === exerciseCols) return;
      exerciseCols = cols;
      try { localStorage.setItem("workout-exercise-cols", String(cols)); } catch {}
      draw(el, monday);
    }));
  el.querySelectorAll("[data-workout-muscle-detail]").forEach((b) =>
    b.addEventListener("click", () => { muscleDetailOpen = !muscleDetailOpen; draw(el, monday); }));
  el.querySelectorAll("[data-workout-volume-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      if (bwInput) {
        clearTimeout(bodyWeightTimer);
        bodyWeightTimer = null;
        commitBodyWeight(bwInput, { allowEmpty: true });
      }
      if (b.dataset.workoutVolumeMode === volumeMode) return;
      volumeMode = b.dataset.workoutVolumeMode;
      draw(el, monday);
      if ((volumeMode === "half" || volumeMode === "year") && !workoutFullLoaded) {
        ensureFullWorkoutLogs(el, monday, workoutRenderSeq);
      }
    }));
  el.querySelectorAll("[data-workout-tab]").forEach((b) =>
    b.addEventListener("click", async () => {
      const id = b.dataset.workoutTab;
      if (id === workoutTab() && !el.classList.contains("workout-switching")) return;
      if (bwInput && bodyWeightTimer) {
        clearTimeout(bodyWeightTimer);
        bodyWeightTimer = null;
        commitBodyWeight(bwInput, { allowEmpty: false });
      }
      if (smInput && skeletalMuscleTimer) {
        clearTimeout(skeletalMuscleTimer);
        skeletalMuscleTimer = null;
        commitSkeletalMuscle(smInput, { allowEmpty: false });
      }
      clearRoutineEdit(); // 다른 탭 이동 시 저장되지 않은 루틴 수정 내용은 버린다
      if (id === "history") historyOpenDates = new Set(); // 기록 탭은 기본 접힌 상태로 연다
      const seq = beginWorkoutTabLoading(el, b);
      try {
        navigateTo(`/workout?tab=${id}`);
        window.scrollTo({ top: 0 });
        await renderWorkout();
      } catch {
        // 스켈레톤에 갇히지 않게 메모리의 기존 데이터로 화면을 복원한다
        if (seq === workoutTabLoadSeq) {
          draw(el, monday);
          setSaveState(el, "불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }
      } finally {
        endWorkoutTabLoading(el, seq);
      }
    }));
  el.querySelectorAll('input[name="workout-catalog-group"]').forEach((radio) =>
    radio.addEventListener("change", () => {
      catalogGroup = radio.value;
      draw(el, monday);
    }));
  el.querySelector("[data-workout-catalog-search]")?.addEventListener("input", (e) => {
    catalogQuery = e.target.value;
    const { countText, rowsHtml } = catalogListView();
    const countEl = el.querySelector(".workout-db-count");
    if (countEl) countEl.textContent = countText;
    const listEl = el.querySelector(".workout-db-list");
    if (listEl) listEl.innerHTML = rowsHtml;
  });
  // 루틴: 추가·전환·삭제는 즉시 반영, 보기 후 편집 폼 수정은 수정완료 시에만 저장.
  const syncRoutineEditButton = () => {
    if (!editingRoutineId || !editingDraft) return;
    const dirty = isEditingDirty();
    const btn = el.querySelector(`[data-workout-routine-edit="${CSS.escape(editingRoutineId)}"]`);
    if (btn) {
      btn.textContent = dirty ? "수정완료" : "닫기";
      btn.classList.toggle("btn-primary", dirty);
    }
    const titleEl = el.querySelector(".workout-routine-edit .card-title");
    if (titleEl) {
      titleEl.textContent = `${dirty ? "루틴 수정" : "루틴 보기"} · ${editingDraft.name.trim() || "이름 없음"}`;
    }
    setSaveState(el, dirty ? "변경 사항이 있습니다. 수정완료를 누르면 저장됩니다." : "");
  };
  const routineContext = (btn) => {
    const n = normalizeWorkoutPlan(plan);
    const isDraftEdit = Boolean(btn?.closest?.(".workout-routine-edit"));
    const isTodayMode = !isDraftEdit && workoutTab() === "today";
    const routineId = isDraftEdit ? editingRoutineId : (btn?.dataset.routineId || n.activeRoutineId);
    const target = isDraftEdit ? editingDraft : (n.routines.find((r) => r.id === routineId) || null);
    const days = workoutDaysOf(target || n);
    const day = days[(Number(btn?.dataset.day) || editingDay) - 1] || days[0];
    return { n, isDraftEdit, isTodayMode, routineId, target, day,
      exercises: target
        ? (isDraftEdit ? exercisesOfPlan(day, target)
          : exercisesOfPlanForDate(day, { ...target, dailyExtra: n.dailyExtra }, selectedDate))
        : [] };
  };
  const updateRoutine = (routineId, patch, message, opts) =>
    savePlan(el, monday, workoutPlanWithRoutine(plan, routineId, patch), message, opts);
  const applyRoutinePatch = (ctx, patch, message, opts) => {
    if (ctx.isDraftEdit) {
      if (!editingDraft) return;
      editingDraft = { ...editingDraft, ...patch };
      draw(el, monday);
      setSaveState(el, isEditingDirty() ? "변경 사항이 있습니다. 수정완료를 누르면 저장됩니다." : "");
      return;
    }
    return updateRoutine(ctx.routineId, patch, message, opts);
  };
  const flushDraftInputs = () => {
    if (!editingDraft) return;
    const nameInput = el.querySelector("[data-workout-routine-name]");
    if (nameInput) {
      const nextName = nameInput.value.slice(0, 40);
      if (nextName !== editingDraft.name) editingDraft = { ...editingDraft, name: nextName };
    }
    const dayTitleInput = el.querySelector("[data-routine-day-title]");
    if (dayTitleInput) {
      const dayNo = Number(dayTitleInput.dataset.day) || editingDay;
      const cycleDays = normalizeCycleDays(editingDraft.cycleDays);
      if (dayNo >= 1 && dayNo <= cycleDays) {
        const dayTitles = normalizeDayTitles(editingDraft.dayTitles, cycleDays);
        const nextTitle = dayTitleInput.value.slice(0, 20);
        if (nextTitle !== dayTitles[dayNo - 1]) {
          dayTitles[dayNo - 1] = nextTitle;
          editingDraft = { ...editingDraft, dayTitles };
        }
      }
    }
    const targetInputs = el.querySelectorAll("[data-routine-target]");
    if (targetInputs.length) {
      let targets = null;
      targetInputs.forEach((input) => {
        const dayNo = Number(input.dataset.day) || editingDay;
        const key = input.dataset.exerciseKey;
        const nextVal = input.value.slice(0, 20);
        const ex = exercisesOfPlan(workoutDaysOf(editingDraft)[dayNo - 1] || WORKOUT_DAYS[dayNo - 1], editingDraft)
          .find((x) => (x.key || x.name) === key);
        const currentVal = String(ex?.target ?? "");
        if (nextVal === currentVal) return;
        if (!targets) targets = { ...(editingDraft.targets || {}) };
        targets[dayNo] = { ...(targets[dayNo] || {}), [key]: nextVal };
      });
      if (targets) editingDraft = { ...editingDraft, targets };
    }
    const weightInputs = el.querySelectorAll("[data-routine-weight]");
    if (weightInputs.length) {
      let weights = null;
      weightInputs.forEach((input) => {
        const dayNo = Number(input.dataset.day) || editingDay;
        const key = input.dataset.exerciseKey;
        const setIdx = (Number(input.dataset.set) || 1) - 1;
        if (setIdx < 0 || setIdx >= 10) return;
        const raw = input.value.trim();
        let nextVal = null;
        if (raw !== "") {
          const num = Number(raw);
          if (!Number.isFinite(num) || num < 0 || num > 1000) return;
          nextVal = Math.round(num * 100) / 100;
        }
        const curArr = weights?.[dayNo]?.[key] ?? editingDraft.weights?.[dayNo]?.[key] ?? [];
        const curVal = curArr[setIdx] ?? null;
        if (nextVal === curVal) return;
        if (!weights) weights = { ...(editingDraft.weights || {}) };
        const dayMap = { ...(weights[dayNo] || {}) };
        const arr = [...(dayMap[key] || [])];
        while (arr.length <= setIdx) arr.push(null);
        arr[setIdx] = nextVal;
        while (arr.length && arr[arr.length - 1] == null) arr.pop();
        if (arr.length) dayMap[key] = arr;
        else delete dayMap[key];
        if (Object.keys(dayMap).length) weights[dayNo] = dayMap;
        else delete weights[dayNo];
      });
      if (weights) editingDraft = { ...editingDraft, weights };
    }
  };
  const commitCurrentEdit = async ({ nextTarget = null } = {}) => {
    const saved = normalizeWorkoutPlan(plan).routines.find((r) => r.id === editingRoutineId);
    if (!saved || !editingDraft) {
      clearRoutineEdit();
      draw(el, monday);
      return true;
    }
    flushDraftInputs();
    const name = (editingDraft.name || "").trim().slice(0, 40);
    if (!name) {
      setSaveState(el, "루틴 이름을 입력해 주세요.");
      el.querySelector("[data-workout-routine-name]")?.focus();
      return false;
    }
    const normalized = normalizeRoutineDraft({ ...editingDraft, name });
    if (!isRoutineDraftDirty(saved, normalized)) {
      if (nextTarget) startRoutineEdit(nextTarget);
      else clearRoutineEdit();
      draw(el, monday);
      setSaveState(el, nextTarget ? `“${nextTarget.name}” 루틴을 열었습니다.` : "루틴 보기를 닫았습니다.");
      return true;
    }
    if (savingRoutineEdit) return false;
    savingRoutineEdit = true;
    const { id: _id, ...patch } = normalized;
    const message = nextTarget
      ? `“${name}” 루틴 수정사항을 저장하고 “${nextTarget.name}” 루틴을 열었습니다.`
      : `“${name}” 루틴 수정사항을 저장했습니다.`;
    try {
      return await savePlan(el, monday, workoutPlanWithRoutine(plan, saved.id, patch), message, {
        onCommit: () => {
          if (nextTarget) {
            const latest = normalizeWorkoutPlan(plan).routines.find((r) => r.id === nextTarget.id) || nextTarget;
            startRoutineEdit(latest);
          } else {
            clearRoutineEdit();
          }
        },
      });
    } finally {
      savingRoutineEdit = false;
    }
  };
  const cloneRoutineFields = (r) => {
    const { id: _id, name: _name, ...fields } = r;
    return JSON.parse(JSON.stringify(fields));
  };
  const addRoutine = async ({ fields, defaultName, message }) => {
    const input = await showPrompt("새 루틴 이름", defaultName);
    if (input == null) return;
    const name = (input.trim() || defaultName).slice(0, 40);
    const n = normalizeWorkoutPlan(plan);
    const id = `routine-${crypto.randomUUID()}`;
    await savePlan(el, monday, { ...n, ...fields, name, activeRoutineId: id,
      routines: [...n.routines, { id, name, ...fields }] }, message(name));
  };
  const copyRoutine = (source) => addRoutine({
    fields: cloneRoutineFields(source),
    defaultName: `${source.name} 복제`.slice(0, 40),
    message: (name) => `“${name}” 루틴을 복제해서 추가했습니다. 보기 버튼으로 확인·수정할 수 있습니다.`,
  });
  el.querySelectorAll("[data-workout-routine-copy]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const source = normalizeWorkoutPlan(plan).routines
        .find((r) => r.id === btn.dataset.workoutRoutineCopy);
      if (source) copyRoutine(source);
    }));
  el.querySelectorAll("[data-workout-routine-add-empty]").forEach((btn) =>
    btn.addEventListener("click", () => addRoutine({
      fields: emptyWorkoutRoutineFields(), defaultName: "새 루틴",
      message: (name) => `“${name}” 빈 루틴을 추가했습니다. 보기 버튼으로 확인·수정할 수 있습니다.`,
    })));
  el.querySelectorAll("[data-workout-routine-add-default]").forEach((btn) =>
    btn.addEventListener("click", () => addRoutine({
      fields: { ...DEFAULT_WORKOUT_PLAN, extra: {}, sets: {}, replace: {}, targets: {}, weights: {} },
      defaultName: "푸시풀하체",
      message: (name) => `“${name}” 기본 루틴을 추가했습니다.`,
    })));
  el.querySelectorAll("[data-workout-routine-edit]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const targetId = btn.dataset.workoutRoutineEdit;
      const target = normalizeWorkoutPlan(plan).routines.find((r) => r.id === targetId);
      if (!target) return;
      if (editingRoutineId === targetId) {
        await commitCurrentEdit();
        return;
      }
      if (editingRoutineId && editingDraft) {
        flushDraftInputs();
        if (isEditingDirty()) {
          const currentSaved = normalizeWorkoutPlan(plan).routines.find((r) => r.id === editingRoutineId);
          const save = await showConfirm(
            `지금까지의 “${currentSaved?.name || editingDraft.name}” 수정사항을 저장할까요?\n취소하면 계속 수정할 수 있습니다.`,
            { title: "수정사항 저장", okLabel: "저장" });
          if (!save) return;
          const ok = await commitCurrentEdit({ nextTarget: target });
          if (!ok) return;
        } else {
          startRoutineEdit(target);
          draw(el, monday);
          setSaveState(el, `“${target.name}” 루틴을 열었습니다.`);
        }
      } else {
        startRoutineEdit(target);
        draw(el, monday);
        setSaveState(el, `“${target.name}” 루틴을 열었습니다. 값을 바꾸면 수정완료 버튼으로 저장할 수 있습니다.`);
      }
      if (window.innerWidth <= 1100) {
        el.querySelector(".workout-routine-edit")?.scrollIntoView({ block: "start" });
      }
    }));
  el.querySelectorAll("[data-routine-edit-day]").forEach((btn) =>
    btn.addEventListener("click", () => {
      flushDraftInputs();
      editingDay = Number(btn.dataset.routineEditDay) || 1;
      draw(el, monday);
    }));
  bindRoutineStats(el);
  el.querySelectorAll("[data-workout-routine-use]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const n = normalizeWorkoutPlan(plan);
      const target = n.routines.find((r) => r.id === btn.dataset.workoutRoutineUse);
      if (!target) return;
      savePlan(el, monday, { ...n, ...cloneRoutineFields(target), name: target.name,
        activeRoutineId: target.id, routines: n.routines },
        `“${target.name}” 루틴으로 바꿨습니다.`);
    }));
  el.querySelectorAll("[data-workout-routine-delete]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const n = normalizeWorkoutPlan(plan);
      const target = n.routines.find((r) => r.id === btn.dataset.workoutRoutineDelete);
      if (!target) return;
      const last = n.routines.length === 1;
      const ok = await showConfirm(last
        ? `마지막 루틴입니다. “${target.name}” 루틴을 삭제하면 루틴이 없어집니다. 그래도 삭제할까요? 운동 기록은 그대로 남습니다.`
        : `“${target.name}” 루틴을 삭제할까요? 운동 기록은 그대로 남습니다.`);
      if (!ok) return;
      const routines = n.routines.filter((r) => r.id !== target.id);
      if (!routines.length) {
        savePlan(el, monday, { ...n, name: "", activeRoutineId: null, routines: [] },
          `마지막 루틴 “${target.name}”을(를) 삭제했습니다.`, { onCommit: clearRoutineEdit });
        return;
      }
      const nextActive = target.id === n.activeRoutineId
        ? routines[0] : routines.find((r) => r.id === n.activeRoutineId);
      savePlan(el, monday, { ...n, ...cloneRoutineFields(nextActive),
        name: nextActive.name, activeRoutineId: nextActive.id, routines },
        `“${target.name}” 루틴을 삭제했습니다.`, {
          onCommit: () => { if (editingRoutineId === target.id) clearRoutineEdit(); },
        });
    }));
  el.querySelector("[data-workout-routine-name]")?.addEventListener("input", (e) => {
    if (!editingDraft) return;
    editingDraft = { ...editingDraft, name: e.target.value.slice(0, 40) };
    syncRoutineEditButton();
  });
  // DAY 이름: 입력 중 화면을 다시 그리지 않아 커서가 풀리지 않는다.
  el.querySelector("[data-routine-day-title]")?.addEventListener("input", (e) => {
    if (!editingDraft) return;
    const dayNo = Number(e.target.dataset.day) || editingDay;
    const cycleDays = normalizeCycleDays(editingDraft.cycleDays);
    if (dayNo < 1 || dayNo > cycleDays) return;
    const dayTitles = normalizeDayTitles(editingDraft.dayTitles, cycleDays);
    dayTitles[dayNo - 1] = e.target.value.slice(0, 20);
    editingDraft = { ...editingDraft, dayTitles };
    syncRoutineEditButton();
  });
  const updateRoutineCardSummary = (card, dayNo, key) => {
    if (!card || !editingDraft) return;
    const targetText = card.querySelector(".workout-ex-target");
    const ex = exercisesOfPlan(workoutDaysOf(editingDraft)[dayNo - 1] || WORKOUT_DAYS[dayNo - 1], editingDraft)
      .find((x) => (x.key || x.name) === key);
    if (!targetText || !ex) return;
    const trimmed = String(ex.target ?? "").trim();
    const assisted = isAssistedExercise(ex.name);
    const bodyweight = !assisted && isBodyweightExercise(ex.name);
    const dumbbell = !assisted && !bodyweight && isDumbbellExercise(ex.name);
    const weightSummary = !bodyweight ? formatRoutineWeightSummary(ex.weights, assisted, dumbbell) : "";
    targetText.textContent = `${ex.sets}세트${trimmed ? ` × ${trimmed}회` : " · 목표 횟수 없음"}${weightSummary ? ` · ${weightSummary}` : ""}`;
  };
  // 루틴 목표 횟수: 수정완료 시까지 임시 상태로 보관하며, 비워도 그대로 저장된다.
  el.querySelectorAll("[data-routine-target]").forEach((input) =>
    input.addEventListener("input", () => {
      if (!editingDraft) return;
      const dayNo = Number(input.dataset.day) || editingDay;
      const key = input.dataset.exerciseKey;
      const value = input.value.slice(0, 20);
      const targets = { ...(editingDraft.targets || {}) };
      targets[dayNo] = { ...(targets[dayNo] || {}), [key]: value };
      editingDraft = { ...editingDraft, targets };
      const card = input.closest(".workout-ex-card");
      card?.querySelectorAll("[data-routine-target]").forEach((other) => {
        if (other !== input && other.dataset.exerciseKey === key) other.value = value;
      });
      updateRoutineCardSummary(card, dayNo, key);
      syncRoutineEditButton();
      patchRoutineStatsUi(el);
    }));
  // 루틴 목표 무게: 세트별 임시 상태로 보관하고 수정완료 시 저장한다.
  el.querySelectorAll("[data-routine-weight]").forEach((input) =>
    input.addEventListener("input", () => {
      if (!editingDraft) return;
      const dayNo = Number(input.dataset.day) || editingDay;
      const key = input.dataset.exerciseKey;
      const setIdx = (Number(input.dataset.set) || 1) - 1;
      if (setIdx < 0 || setIdx >= 10) return;
      const raw = input.value.trim();
      let nextVal = null;
      if (raw !== "") {
        const num = Number(raw);
        if (!Number.isFinite(num) || num < 0 || num > 1000) return;
        nextVal = Math.round(num * 100) / 100;
      }
      const weights = { ...(editingDraft.weights || {}) };
      const dayMap = { ...(weights[dayNo] || {}) };
      const arr = [...(dayMap[key] || [])];
      while (arr.length <= setIdx) arr.push(null);
      arr[setIdx] = nextVal;
      while (arr.length && arr[arr.length - 1] == null) arr.pop();
      if (arr.length) dayMap[key] = arr;
      else delete dayMap[key];
      if (Object.keys(dayMap).length) weights[dayNo] = dayMap;
      else delete weights[dayNo];
      editingDraft = { ...editingDraft, weights };
      updateRoutineCardSummary(input.closest(".workout-ex-card"), dayNo, key);
      syncRoutineEditButton();
      patchRoutineStatsUi(el);
    }));
  // 신체도 호버/탭: 해당 근육을 다른 색으로 칠하고, 마우스(터치) 위치 옆에 작은 카드로 부위명을 띄운다.
  // 아래쪽에 글자로 표시하지 않는다.
  el.querySelectorAll(".workout-body-figure").forEach((figure) => {
    const tip = figure.querySelector("[data-workout-body-tooltip]");
    if (!tip) return;
    const nameEl = document.createElement("span");
    nameEl.className = "workout-body-tip-name";
    const subEl = document.createElement("span");
    subEl.className = "workout-body-tip-sub";
    tip.replaceChildren(nameEl, subEl);
    const root = figure.closest(".card") || el;
    const clear = () => {
      tip.hidden = true;
      root.querySelectorAll(".workout-body-svg path.is-hovered")
        .forEach((p) => p.classList.remove("is-hovered"));
    };
    const show = (e) => {
      const path = e.target.closest?.("[data-body-part]");
      if (!path) { clear(); return; }
      // 같은 부위 구획(좌우·앞뒤면)을 전부 강조 색으로
      const part = path.dataset.bodyPart;
      root.querySelectorAll(".workout-body-svg path[data-body-part]").forEach((p) =>
        p.classList.toggle("is-hovered", p.dataset.bodyPart === part));
      nameEl.textContent = path.dataset.bodyName;
      subEl.textContent = path.dataset.bodyFatigue;
      tip.hidden = false;
      // 커서 오른쪽 아래에 붙이고, 그림 밖으로 나가면 반대쪽으로 뒤집는다
      const rect = figure.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const gap = 14;
      let left = x + gap;
      let top = y + gap;
      if (left + tip.offsetWidth > rect.width) left = x - gap - tip.offsetWidth;
      if (top + tip.offsetHeight > rect.height) top = y - gap - tip.offsetHeight;
      tip.style.left = `${Math.max(0, Math.min(left, rect.width - tip.offsetWidth))}px`;
      tip.style.top = `${Math.max(0, Math.min(top, rect.height - tip.offsetHeight))}px`;
    };
    figure.addEventListener("pointermove", show);
    figure.addEventListener("pointerdown", show);
    figure.addEventListener("click", (e) => {
      if (workoutTab() !== "exercises") return;
      const groupId = e.target.closest?.("[data-body-part]")?.dataset.bodyGroup;
      if (!groupId) return;
      catalogGroup = catalogGroup === groupId ? "all" : groupId;
      draw(el, monday);
      el.querySelector(".workout-catalog-card")
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    figure.addEventListener("pointerleave", clear);
    figure.addEventListener("pointercancel", clear);
  });
  el.querySelector("[data-workout-fatigue-toggle]")?.addEventListener("click", (e) => {
    fatigueListOpen = !fatigueListOpen;
    e.currentTarget.setAttribute("aria-expanded", String(fatigueListOpen));
    e.currentTarget.textContent = fatigueListOpen ? "부위 목록 접기" : "부위 목록 펼치기";
    el.querySelectorAll("[data-workout-fatigue-labels]").forEach((box) => {
      box.hidden = !fatigueListOpen;
    });
  });
  // 기록 탭 날짜 카드 펼치기/접기: 처음 펼칠 때만 본문 DOM을 생성하고 이후에는 숨김 토글로 유지한다.
  const syncHistoryToggles = () => {
    const bw = Number(plan?.bodyWeightKg);
    const hasBw = Number.isFinite(bw) && bw > 0;
    const cards = [...el.querySelectorAll("[data-workout-history-day]")];
    let openCount = 0;
    for (const card of cards) {
      const date = card.dataset.workoutHistoryDay;
      const open = historyOpenDates.has(date);
      if (open) openCount += 1;
      const body = card.querySelector(".workout-history-body");
      if (body) {
        if (open && body.dataset.rendered !== "1") {
          const exMap = historyByDateCache.get(date);
          if (exMap) body.innerHTML = historyDayBodyHtml([...exMap.values()], hasBw);
          body.dataset.rendered = "1";
        }
        body.hidden = !open;
      }
      const btn = card.querySelector("[data-workout-history-toggle]");
      if (btn) {
        btn.setAttribute("aria-expanded", String(open));
        btn.textContent = open ? "접기" : "펼치기";
      }
    }
    const expandAll = el.querySelector("[data-workout-history-expand-all]");
    const collapseAll = el.querySelector("[data-workout-history-collapse-all]");
    if (expandAll) expandAll.disabled = openCount === cards.length;
    if (collapseAll) collapseAll.disabled = openCount === 0;
  };
  el.querySelectorAll('input[name="workout-history-group"]').forEach((radio) =>
    radio.addEventListener("change", () => {
      historyGroup = radio.value;
      draw(el, monday);
    }));
  el.querySelectorAll("[data-workout-history-share]").forEach((btn) =>
    btn.addEventListener("click", () => openWorkoutShareModal(btn.dataset.workoutHistoryShare)));
  el.querySelectorAll("[data-workout-history-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const date = btn.dataset.workoutHistoryToggle;
      if (historyOpenDates.has(date)) historyOpenDates.delete(date);
      else historyOpenDates.add(date);
      syncHistoryToggles();
    }));
  el.querySelector("[data-workout-history-expand-all]")?.addEventListener("click", () => {
    el.querySelectorAll("[data-workout-history-day]").forEach((card) =>
      historyOpenDates.add(card.dataset.workoutHistoryDay));
    syncHistoryToggles();
  });
  el.querySelector("[data-workout-history-collapse-all]")?.addEventListener("click", () => {
    historyOpenDates = new Set();
    syncHistoryToggles();
  });
  el.querySelectorAll("[data-workout-date]").forEach((b) =>
    b.addEventListener("click", () => { selectedDate = b.dataset.workoutDate; draw(el, mondayOf(selectedDate)); }));
  // 휴식일 추가·해제 (최대 4일). 홈은 즉시 저장, 루틴 수정 폼은 수정완료 시 저장.
  el.querySelectorAll("[data-workout-rest]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const ctx = routineContext(btn);
      const { target } = ctx;
      if (!target) return;
      if (ctx.isDraftEdit) flushDraftInputs();
      const base = ctx.isDraftEdit ? editingDraft : target;
      const value = btn.dataset.workoutRest;
      const current = workoutRestDows(base);
      const applyRest = (nextDows, message) => {
        const next = workoutPlanWithRestDows(base, nextDows, selectedDate);
        applyRoutinePatch(ctx, { rest: next.rest, restDow: next.restDow,
          restDows: next.restDows, offset: next.offset }, message);
      };
      if (value === "none") {
        if (current.length === 0) return;
        applyRest([], "휴식일을 모두 해제했습니다. DAY 순서는 그대로 이어집니다.");
        return;
      }
      const targetDow = Number(value);
      const on = current.includes(targetDow);
      if (!on && current.length >= MAX_WORKOUT_REST_DAYS) {
        setSaveState(el, "휴식일은 최대 4일까지 지정할 수 있습니다.");
        return;
      }
      const next = on ? current.filter((d) => d !== targetDow) : [...current, targetDow];
      applyRest(next,
        on ? `${DOW[targetDow]}요일 휴식을 해제했습니다. DAY 순서는 그대로 이어집니다.`
          : `${DOW[targetDow]}요일을 휴식일로 추가했습니다. DAY 순서는 그대로 이어집니다.`);
    }));

  // 순서 밀기/당기기 (휴식일과 지난 날짜는 유지, 오늘 이후 배정만 하루 이동)
  el.querySelectorAll("[data-workout-shift]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const ctx = routineContext(btn);
      const { target } = ctx;
      if (!target) return;
      if (ctx.isDraftEdit) flushDraftInputs();
      const base = ctx.isDraftEdit ? editingDraft : target;
      const delta = Number(btn.dataset.workoutShift);
      const nextHistory = normalizeShiftHistory([
        ...(base.shiftHistory || []),
        { from: todayIso(), delta },
      ]);
      applyRoutinePatch(ctx, { shiftHistory: nextHistory },
        delta > 0 ? "지난 날짜와 휴식일은 유지하고 오늘 이후 운동을 하루 밀었습니다."
          : "지난 날짜와 휴식일은 유지하고 오늘 이후 운동을 하루 당겼습니다.");
    }));

  const trimWeightKey = (weightsIn, dayNo, exKey, maxLen) => {
    const weights = { ...(weightsIn || {}) };
    if (!weights[dayNo]?.[exKey]) return weights;
    const dayMap = { ...weights[dayNo] };
    if (maxLen <= 0) {
      delete dayMap[exKey];
    } else {
      const arr = [...dayMap[exKey]].slice(0, maxLen);
      while (arr.length && arr[arr.length - 1] == null) arr.pop();
      if (arr.length) dayMap[exKey] = arr;
      else delete dayMap[exKey];
    }
    if (Object.keys(dayMap).length) weights[dayNo] = dayMap;
    else delete weights[dayNo];
    return weights;
  };
  // 종목별 세트 수 줄이기/늘리기 (1세트에서 줄이면 종목 삭제)
  el.querySelectorAll("[data-workout-set-delta]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const ctx = routineContext(btn);
      const { target, day, exercises } = ctx;
      if (!target) return;
      const name = btn.dataset.exercise;
      const exKeyAttr = btn.dataset.exerciseKey;
      const delta = Number(btn.dataset.workoutSetDelta);
      const current = (exKeyAttr ? exercises.find((e) => (e.key || e.name) === exKeyAttr) : null)
        || exercises.find((e) => e.name === name);
      if (!current) return;
      const nextSets = current.sets + delta;
      if (nextSets > 10 || nextSets < 0) return;
      if (current.todayOnly) {
        const dateKey = selectedDate;
        if (dateKey !== todayIso()) return;
        if (nextSets === 0) {
          const ok = await showConfirm(`“${current.name}” 종목을 오늘 목록에서 삭제할까요? 이미 기록한 세트 기록은 그대로 남습니다.`);
          if (!ok) return;
        }
        const nextPlan = withDailyExtra(plan, dateKey, (list) => (
          nextSets === 0
            ? removeDailyExtraItem(list, current.name)
            : list.map((e) => e.name === current.name ? { ...e, sets: nextSets } : e)
        ));
        savePlan(el, monday, nextPlan,
          nextSets === 0 ? `“${current.name}” 종목을 오늘 목록에서 삭제했습니다.` : `“${current.name}”을 ${nextSets}세트로 바꿨습니다.`,
          { skipHistory: true });
        return;
      }
      if (nextSets === 0) {
        const ok = await showConfirm(`“${name}” 종목을 DAY ${day.day}에서 삭제할까요? 이미 기록한 세트 기록은 그대로 남습니다.`);
        if (!ok) return;
      }
      if (ctx.isDraftEdit) flushDraftInputs();
      const base = ctx.isDraftEdit ? editingDraft : target;
      const exKey = current.key || name;
      const weightsPatch = delta < 0
        ? { weights: trimWeightKey(base.weights, day.day, exKey, nextSets) }
        : {};
      if (current.custom) {
        const extra = { ...(base.extra || {}) };
        extra[day.day] = (extra[day.day] || [])
          .map((e) => e.name === name ? { ...e, sets: nextSets } : e)
          .filter((e) => e.sets > 0);
        applyRoutinePatch(ctx, { extra, ...weightsPatch },
          nextSets === 0 ? `“${name}” 종목을 삭제했습니다.` : `“${name}”을 ${nextSets}세트로 바꿨습니다.`);
      } else {
        const sets = { ...(base.sets || {}) };
        sets[day.day] = { ...(sets[day.day] || {}), [exKey]: nextSets };
        applyRoutinePatch(ctx, { sets, ...weightsPatch },
          nextSets === 0 ? `“${name}” 종목을 삭제했습니다.` : `“${name}”을 ${nextSets}세트로 바꿨습니다.`);
      }
    }));

  // 종목 추가·교체 (기본 운동 DB 검색 포함). 교체는 순서·세트 수를 유지한다.
  const loadPickerData = () => {
    if (!pickerDataPromise) {
      pickerDataPromise = Promise.all([
        fetch("/data/default_exercises.json").then((r) => {
          if (!r.ok) throw new Error("catalog");
          return r.json();
        }),
        fetch("/data/raw_scraped_exercises.json").then((r) => {
          if (!r.ok) throw new Error("raw");
          return r.json();
        }),
      ]).then(([a, b]) => ({
        catalog: Array.isArray(a) ? a : [],
        rawNames: Array.isArray(b) ? b : [],
      })).catch((err) => {
        pickerDataPromise = null;
        throw err;
      });
    }
    return pickerDataPromise;
  };
  const openExercisePicker = async ({ routine, title, initialName = "", initialTarget = "10~12",
    initialSets = 3, showSets = true, note, onSave }) => {
    let catalog = [];
    let rawNames = [];
    try {
      const loaded = await loadPickerData();
      catalog = loaded.catalog;
      rawNames = loaded.rawNames;
    } catch { /* DB 로딩 실패 시 직접 입력만 허용 */ }
    const BODY_PART_KO = { chest: "대흉근 중부", back: "광배근 상부", legs: "대퇴직근",
      shoulders: "측면 삼각근", biceps: "이두근", triceps: "삼두근 외측두", core: "중복근",
      forearms: "전완 굴곡근", fullBody: "광배근 상부", cardio: "중복근",
      stretching: "중복근", other: "중복근" };
    openGenericModal({
      title,
      bodyHtml: `
        <label class="field"><span>운동 DB 검색 (타깃 비율 ${Object.keys(targetMuscles).length}종 · 기본 ${catalog.length}종)</span>
          <input id="wo-ex-search" type="search" placeholder="운동 이름을 검색해 주세요."></label>
        <div id="wo-ex-results" class="workout-catalog-results"></div>
        <label class="field"><span>운동 이름</span>
          <input id="wo-ex-name" type="text" maxlength="80" placeholder="예: 인클라인 덤벨 플라이" value="${esc(initialName)}"></label>
        <div class="field-row">
          ${showSets ? `<label class="field"><span>세트 수</span>
            <input id="wo-ex-sets" type="number" inputmode="numeric" min="0" max="10" value="${initialSets}"></label>` : ""}
          <label class="field"><span>목표 횟수</span>
            <input id="wo-ex-target" type="text" maxlength="20" placeholder="비워도 됩니다" value="${esc(initialTarget ?? "")}"></label>
        </div>
        <p class="muted" style="font-size:13px">${esc(note)}</p>`,
      onOpen: () => {
        const search = $("#wo-ex-search");
        const results = $("#wo-ex-results");
        const resetResultBox = () => {
          results.style.maxHeight = "";
          results.scrollTop = 0;
        };
        const fitThreeResults = () => {
          results.style.maxHeight = "";
          results.scrollTop = 0;
          const items = results.querySelectorAll(".workout-catalog-item");
          if (items.length <= 3) return;
          const measure = () => Math.ceil(items[2].offsetTop + items[2].offsetHeight - items[0].offsetTop);
          // 모바일(키보드 포함)에서는 결과 상자가 모달 하단 버튼·아래 입력칸을
          // 덮지 않게 화면 높이의 일부로 제한하고, 나머지는 상자 안에서 스크롤한다
          const cap = window.innerWidth <= 768
            ? Math.max(160, Math.floor(window.innerHeight * 0.32)) : Infinity;
          results.style.maxHeight = `${Math.min(measure(), cap)}px`;
          results.style.maxHeight = `${Math.min(measure(), cap)}px`;
        };
        const renderResults = () => {
          const q = search.value.trim().toLowerCase();
          if (!q) { results.innerHTML = ""; resetResultBox(); return; }
          const targetHits = Object.keys(targetMuscles)
            .filter((n) => n.toLowerCase().includes(q));
          const targetSet = new Set(targetHits);
          const hits = catalog.filter((item) =>
            [item.names?.ko, item.names?.en].some((n) => n?.toLowerCase().includes(q))
            && !targetSet.has(item.names?.ko));
          const hitNames = new Set(hits.map((h) => h.names?.ko).filter(Boolean));
          const rawHits = rawNames.filter((n) => n.toLowerCase().includes(q)
            && !targetSet.has(n) && !hitNames.has(n));
          results.innerHTML = targetHits.map((n) =>
            `<button type="button" class="workout-catalog-item" data-target-name="${esc(n)}">
              <span>${esc(n)}</span>
              <span class="muted">자극 ${esc(muscleText(targetMuscles[n]))}</span>
            </button>`).join("")
            + hits.map((item) =>
            `<button type="button" class="workout-catalog-item" data-catalog-code="${esc(item.code)}">
              <span>${esc(item.names?.ko || item.code)}</span>
              <span class="muted">${esc(BODY_PART_KO[item.bodyPart] || item.bodyPart || "")} · ${esc(item.desc?.ko || "")}</span>
            </button>`).join("")
            + rawHits.map((n) =>
            `<button type="button" class="workout-catalog-item" data-raw-name="${esc(n)}"><span>${esc(n)}</span></button>`).join("")
            || `<p class="muted" style="font-size:13px">검색 결과가 없습니다. 아래에 직접 입력해 주세요.</p>`;
          fitThreeResults();
          results.querySelectorAll("[data-target-name]").forEach((btn) =>
            btn.addEventListener("click", () => {
              const name = btn.dataset.targetName;
              $("#wo-ex-name").value = name;
              results.innerHTML = `<p class="muted" style="font-size:13px">선택했습니다: ${esc(name)} · 자극 ${esc(muscleText(targetMuscles[name]))}</p>`;
              resetResultBox();
            }));
          results.querySelectorAll("[data-catalog-code]").forEach((btn) =>
            btn.addEventListener("click", () => {
              const item = catalog.find((c) => c.code === btn.dataset.catalogCode);
              if (!item) return;
              $("#wo-ex-name").value = item.names?.ko || item.code;
              const inDb = targetMuscles[item.names?.ko]?.length;
              results.innerHTML = `<p class="muted" style="font-size:13px">선택했습니다: ${esc(item.names?.ko || "")}${inDb ? ` · 자극 ${esc(muscleText(targetMuscles[item.names.ko]))}` : " · 타깃 비율 DB에 없어 피로도 계산에서 제외됩니다."}</p>`;
              resetResultBox();
            }));
          results.querySelectorAll("[data-raw-name]").forEach((btn) =>
            btn.addEventListener("click", () => {
              $("#wo-ex-name").value = btn.dataset.rawName;
              results.innerHTML = targetMuscles[btn.dataset.rawName]?.length ? ""
                : `<p class="muted" style="font-size:13px">타깃 비율 DB에 없어 피로도 계산에서 제외됩니다.</p>`;
              resetResultBox();
            }));
        };
        let searchTimer = 0;
        search.addEventListener("input", () => {
          clearTimeout(searchTimer);
          searchTimer = setTimeout(renderResults, 80);
        });
      },
      onSave: async () => {
        const name = $("#wo-ex-name").value.trim();
        const sets = showSets ? Number($("#wo-ex-sets").value) : initialSets;
        const target = $("#wo-ex-target").value.trim(); // 비워도 루틴에 그대로 저장된다
        if (!name) throw new Error("운동 이름을 입력해 주세요.");
        if (showSets && (!Number.isInteger(sets) || sets < 0 || sets > 10)) {
          throw new Error("세트 수는 0부터 10 사이로 입력해 주세요.");
        }
        // 고정 ID: DB 종목은 db:<id>, DB에 없는 종목은 custom:<uuid>를 발급해
        // plan에 저장한다. 자극 비율은 DB에 있을 때만, 없으면 빈 배열(피로도 제외).
        const id = targetIds[name] != null ? `db:${targetIds[name]}`
          : `custom:${crypto.randomUUID()}`;
        const muscles = targetMuscles[name]?.length ? targetMuscles[name] : [];
        await onSave({ name, sets, target, id, muscles });
      },
    });
  };

  el.querySelectorAll("[data-workout-add-exercise]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const ctx = routineContext(btn);
      const { target, day, exercises, isTodayMode } = ctx;
      if (!target) return;
      const dateKey = selectedDate;
      if (isTodayMode && dateKey !== todayIso()) return;
      const hasInsertIndex = btn.dataset.insertIndex != null;
      const insertIndex = hasInsertIndex
        ? Number(btn.dataset.insertIndex) : exercises.length;
      if (isTodayMode) {
        openExercisePicker({
          routine: day, title: "오늘 종목 추가",
          note: `추가한 종목은 오늘(${fmtDate(dateKey)})에만 표시되며, 루틴 자체는 수정되지 않습니다. 세트 수와 목표 횟수는 비워도 그대로 추가됩니다. 타깃 비율 DB에 있는 종목만 자극 비율이 저장되고, 없는 종목은 피로도 계산에서 제외됩니다.`,
          onSave: async ({ name, sets, target: goal, id, muscles }) => {
            if (exercises.some((e) => e.name === name)) {
              throw new Error("이미 오늘 목록에 있는 종목입니다.");
            }
            const item = {
              name, sets, target: goal, id, muscles,
              ...(hasInsertIndex ? { insertAt: Math.max(0, Math.min(insertIndex, 40)) } : {}),
            };
            const nextPlan = withDailyExtra(plan, dateKey, (list) => [...list, item]);
            await savePlan(el, monday, nextPlan, `“${name}” 종목을 오늘만 추가했습니다.`, { skipHistory: true });
          },
        });
        return;
      }
      openExercisePicker({
        routine: day, title: `DAY ${day.day} 종목 추가`,
        note: `추가한 종목은 DAY ${day.day}이 돌아올 때마다 함께 표시됩니다. 세트 수와 목표 횟수는 비워도 루틴에 그대로 저장됩니다. 타깃 비율 DB에 있는 종목만 자극 비율이 저장되고, 없는 종목은 피로도 계산에서 제외됩니다.`,
        onSave: async ({ name, sets, target: goal, id, muscles }) => {
          if (exercises.some((e) => e.name === name)) {
            throw new Error("이미 DAY " + day.day + "에 있는 종목입니다.");
          }
          if (ctx.isDraftEdit) flushDraftInputs();
          const base = ctx.isDraftEdit ? editingDraft : target;
          const extra = { ...(base.extra || {}) };
          extra[day.day] = [...(extra[day.day] || []),
            { name, sets, target: goal, id, muscles }];
          const targets = { ...(base.targets || {}) };
          targets[day.day] = { ...(targets[day.day] || {}), [name]: goal };
          const order = { ...(base.order || {}) };
          const keys = exercises.map((e) => e.key || e.name);
          keys.splice(Math.max(0, Math.min(insertIndex, keys.length)), 0, name);
          order[day.day] = keys;
          await applyRoutinePatch(ctx, { extra, targets, order }, `“${name}” 종목을 추가했습니다.`);
        },
      });
    }));

  // 종목 교체: 순서·세트 수 유지, 종목만 변경. 원래 종목으로 되돌리기도 같은 모달에서.
  el.querySelectorAll("[data-workout-replace-exercise]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const ctx = routineContext(btn);
      const { target, day, exercises } = ctx;
      if (!target) return;
      const key = btn.dataset.workoutReplaceExercise;
      const current = exercises.find((e) => (e.key || e.name) === key);
      if (!current) return;
      if (current.todayOnly) {
        const dateKey = selectedDate;
        if (dateKey !== todayIso()) return;
        openExercisePicker({
          routine: day, title: "오늘 추가 종목 교체",
          initialName: current.name, initialTarget: current.target ?? "",
          initialSets: current.sets, showSets: false,
          note: `순서와 세트 수(${current.sets}세트)는 그대로 두고 오늘 추가한 종목만 바꿉니다. 루틴 자체는 수정되지 않습니다. 목표 횟수는 비워도 그대로 저장됩니다. 기록은 종목 고정 ID로 연결되어 원래 종목 기록은 그대로 남고, 타깃 비율 DB에 없는 종목은 피로도 계산에서 제외됩니다.`,
          onSave: async ({ name, target: goal, id, muscles }) => {
            if (name === current.name && goal === (current.target ?? "")) {
              throw new Error("바뀐 내용이 없습니다.");
            }
            if (exercises.some((e) => e.name === name && (e.key || e.name) !== key)) {
              throw new Error("이미 오늘 목록에 있는 종목입니다.");
            }
            const nextPlan = withDailyExtra(plan, dateKey, (list) =>
              list.map((e) => e.name === current.name ? { ...e, name, target: goal, id, muscles } : e));
            await savePlan(el, monday, nextPlan,
              `“${current.name}”을(를) “${name}”(으)로 교체했습니다.`, { skipHistory: true });
          },
        });
        return;
      }
      if (current.replacedFrom) {
        const revert = await showConfirm(
          `“${current.name}”은(는) “${current.replacedFrom}”에서 교체된 종목입니다. 원래 종목으로 되돌릴까요? 취소하면 다른 종목으로 교체합니다.`);
        if (revert) {
          if (ctx.isDraftEdit) flushDraftInputs();
          const base = ctx.isDraftEdit ? editingDraft : target;
          const replace = { ...(base.replace || {}) };
          replace[day.day] = { ...(replace[day.day] || {}) };
          delete replace[day.day][key];
          const targets = { ...(base.targets || {}) };
          targets[day.day] = { ...(targets[day.day] || {}) };
          delete targets[day.day][key];
          const weights = trimWeightKey(base.weights, day.day, key, 0);
          await applyRoutinePatch(ctx, { replace, targets, weights },
            `“${current.replacedFrom}”(으)로 되돌렸습니다.`, { skipHistory: true });
          return;
        }
      }
      openExercisePicker({
        routine: day, title: `DAY ${day.day} 종목 교체`,
        initialName: current.name, initialTarget: current.target ?? "",
        initialSets: current.sets, showSets: false,
        note: `순서와 세트 수(${current.sets}세트)는 그대로 두고 종목만 바꿉니다. 목표 횟수는 비워도 그대로 저장됩니다. 기록은 종목 고정 ID로 연결되어 원래 종목 기록은 그대로 남고, 타깃 비율 DB에 없는 종목은 피로도 계산에서 제외됩니다.`,
        onSave: async ({ name, target: goal, id, muscles }) => {
          if (name === current.name && goal === (current.target ?? "")) {
            throw new Error("바뀐 내용이 없습니다.");
          }
          if (exercises.some((e) => e.name === name && (e.key || e.name) !== key)) {
            throw new Error("이미 DAY " + day.day + "에 있는 종목입니다.");
          }
          if (ctx.isDraftEdit) flushDraftInputs();
          const base = ctx.isDraftEdit ? editingDraft : target;
          const targets = { ...(base.targets || {}) };
          targets[day.day] = { ...(targets[day.day] || {}), [key]: goal };
          const weightsPatch = name !== current.name
            ? { weights: trimWeightKey(base.weights, day.day, key, 0) }
            : {};
          if (current.custom) {
            const extra = { ...(base.extra || {}) };
            extra[day.day] = (extra[day.day] || []).map((e) =>
              e.name === key ? { ...e, name, target: goal, id, muscles } : e);
            await applyRoutinePatch(ctx, { extra, targets, ...weightsPatch },
              `“${current.name}”을(를) “${name}”(으)로 교체했습니다.`, { skipHistory: true });
          } else {
            const replace = { ...(base.replace || {}) };
            replace[day.day] = { ...(replace[day.day] || {}) };
            if (name === key) delete replace[day.day][key];
            else replace[day.day][key] = { name, target: goal, id, muscles };
            await applyRoutinePatch(ctx, { replace, targets, ...weightsPatch },
              `“${current.name}”을(를) “${name}”(으)로 교체했습니다.`, { skipHistory: true });
          }
        },
      });
    }));

  // 추가 종목 삭제
  el.querySelectorAll("[data-workout-delete-exercise]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const ctx = routineContext(btn);
      const { target, day } = ctx;
      const name = btn.dataset.workoutDeleteExercise;
      if (!target) return;
      if (btn.dataset.todayOnly === "1") {
        const dateKey = selectedDate;
        if (dateKey !== todayIso()) return;
        const ok = await showConfirm(`“${name}” 종목을 오늘 목록에서 삭제할까요? 이미 기록한 세트 기록은 그대로 남습니다.`);
        if (!ok) return;
        const nextPlan = withDailyExtra(plan, dateKey, (list) => removeDailyExtraItem(list, name));
        savePlan(el, monday, nextPlan, `“${name}” 종목을 오늘 목록에서 삭제했습니다.`, { skipHistory: true });
        return;
      }
      const ok = await showConfirm(`“${name}” 종목을 DAY ${day.day}에서 삭제할까요? 이미 기록한 세트 기록은 그대로 남습니다.`);
      if (!ok) return;
      if (ctx.isDraftEdit) flushDraftInputs();
      const base = ctx.isDraftEdit ? editingDraft : target;
      const extra = { ...(base.extra || {}) };
      extra[day.day] = (extra[day.day] || []).filter((e) => e.name !== name);
      const targets = { ...(base.targets || {}) };
      targets[day.day] = { ...(targets[day.day] || {}) };
      delete targets[day.day][name];
      const weights = trimWeightKey(base.weights, day.day, name, 0);
      applyRoutinePatch(ctx, { extra, targets, weights }, `“${name}” 종목을 삭제했습니다.`);
    }));

  el.querySelectorAll(".workout-set:not(.workout-set-routine)").forEach((row) => {
    const exercise = row.dataset.exercise;
    const exerciseId = row.dataset.exerciseId;
    const setNo = Number(row.dataset.set);
    const date = row.dataset.date || selectedDate;
    const key = logKey(date, exerciseId, setNo);
    const collect = () => {
      const num = (f) => {
        const input = row.querySelector(`[data-field="${f}"]`);
        if (!input) return null; // 맨몸 종목은 무게 입력칸이 없다
        const v = input.value.trim();
        return v === "" ? null : Number(v);
      };
      return {
        date, exercise, exercise_id: exerciseId, set_no: setNo,
        weight: num("weight"), reps: num("reps"),
        to_failure: row.querySelector('[data-field="to_failure"]').checked ? 1 : 0,
        done: row.querySelector('[data-field="done"]').checked ? 1 : 0,
      };
    };
    // 확정 저장은 입력 시점 스냅샷으로만 한다. 화면이 다시 그려져 행이
    // 떨어져 나가도 옛 행 값을 뒤늦게 수집해 덮지 않는다.
    const commit = (payload) => {
      const pending = saveTimers.get(key);
      if (pending) { clearTimeout(pending.timer); saveTimers.delete(key); }
      enqueueSetSave(el, monday, payload);
    };
    row.querySelectorAll("input").forEach((input) => {
      input.addEventListener("change", () => commit(collect()));
      if (input.type === "number") {
        input.addEventListener("input", () => {
          const payload = collect();
          draftSetPayloads.set(key, payload);
          applySetPayloadToLogs(payload, { committed: false });
          updateSetRowVisual(el, payload);
          setSaveState(el, "저장 중입니다.");
          const pending = saveTimers.get(key);
          if (pending) clearTimeout(pending.timer);
          saveTimers.set(key, {
            payload,
            timer: setTimeout(() => {
              saveTimers.delete(key);
              commit(payload);
            }, 700),
          });
        });
      }
    });
  });
}

function refreshSummary(el, monday, message = "저장했습니다.") {
  const active = document.activeElement;
  const activeKey = active?.closest?.(".workout-set")
    ? `${active.closest(".workout-set").dataset.exerciseId}|${active.closest(".workout-set").dataset.set}|${active.dataset.field}`
    : null;
  const scrollY = window.scrollY;
  draw(el, monday);
  window.scrollTo({ top: scrollY });
  if (activeKey) {
    const [exerciseId, setNo, field] = activeKey.split("|");
    const input = el.querySelector(
      `.workout-set[data-exercise-id="${CSS.escape(exerciseId)}"][data-set="${setNo}"] [data-field="${field}"]`);
    input?.focus({ preventScroll: true });
  }
  setSaveState(el, message);
}
