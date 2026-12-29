// 운동 루틴 체크 — DAY 2~7 가변 사이클, 휴식일 편집·삭제, 미래 전용 순서 밀기/당기기,
// 오늘만 종목 추가, 세트별 무게·횟수·실패지점 기록. 설정(plan)은 DB settings.workout_plan.
// 계산 공식·계수 정본은 ../workout-rules.js (문서: WORKOUT_RULES.md).
import { $, api, apiWrite, esc, iso, todayIso, addDaysIso, DOW, friendlyErrorMessage, navigateTo, colorOf, bindSearchInput } from "../core.js";
import { pageHead, progressBar, statBlock, openGenericModal, showConfirm, showPrompt, segTabs, emptyState, skeletonHtml, filterChips } from "../components.js";
import { BODY_FRONT, BODY_BACK } from "../body-map.js";
import { syncIndicatorNow } from "../motion.js";
import { barChart, bindTips, sparkline, flashAndFocus } from "../ui.js";
import {
  WORKOUT_RULES, BODY_SHAPE_GROUPS, MAX_WORKOUT_REST_DAYS, MIN_WORKOUT_CYCLE_DAYS, MAX_WORKOUT_CYCLE_DAYS,
  FATIGUE_TYPE_I, fatigueRecoveryOf, bodyweightLoadFactor, isAssistedExercise,
  isBodyweightExercise, isDumbbellExercise, isSingleDumbbellExercise, isDualDumbbellExercise,
  dumbbellMultiplier, workoutSetLoad,
  workoutSetVolume, workoutSetLoadLabel, workoutSetEffectiveIntensity, workoutSetRepFactor,
  workoutSetLoadFactor, workoutSetStimulus, estimateSet1RM, isMeaningful1RMExercise,
  estimateExerciseE1RM, workoutCalcSummaryRows,
} from "../workout-rules.js";
import {
  buildWorkoutShareExercises, buildWorkoutShareSvg, showWorkoutShareModal,
} from "../workout-share.js";
export {
  WORKOUT_RULES, BODY_SHAPE_GROUPS, MAX_WORKOUT_REST_DAYS, MIN_WORKOUT_CYCLE_DAYS, MAX_WORKOUT_CYCLE_DAYS,
  FATIGUE_TYPE_I, fatigueRecoveryOf, bodyweightLoadFactor, isAssistedExercise,
  isBodyweightExercise, isDumbbellExercise, isSingleDumbbellExercise, isDualDumbbellExercise,
  dumbbellMultiplier, workoutSetLoad,
  workoutSetVolume, workoutSetLoadLabel, workoutSetEffectiveIntensity, workoutSetRepFactor,
  workoutSetLoadFactor, workoutSetStimulus, estimateSet1RM, isMeaningful1RMExercise,
  estimateExerciseE1RM, workoutCalcSummaryRows, buildWorkoutShareExercises, buildWorkoutShareSvg,
};

import {
  WORKOUT_DAYS, DEFAULT_DAY_TITLES, DEFAULT_WORKOUT_PLAN, emptyWorkoutRoutineFields, normalizeWeightsMap, normalizeCycleDays, normalizeDayTitles, normalizeShiftHistory, mod, upsertMetricHistoryLocal, normalizeDailyExtra, normalizeWorkoutPlan, workoutPlanPayload, workoutPlanWithRoutine, normalizeRoutineDraft, isRoutineDraftDirty, workoutDaysOf, effectiveOffsetAt, workoutPlanWithShiftFrom, routineDraftWithAddedDay, routineDraftWithDeletedDay, workoutRoutineForDate, workoutRestDows, workoutRestDow, restDaysLabel, workoutPlanWithRestDows, WORKOUT_TABS, createLatestWinsQueue, exercisesOfPlan, exercisesOfPlanForDate, withDailyExtra, removeDailyExtraItem,
} from "../workout/model.js";
import {
  muscleText, FATIGUE_FRONT_GROUPS, FATIGUE_BACK_GROUPS, MUSCLE_UNMAPPED, expandMuscleParts, WORKOUT_MUSCLE_GROUPS, WORKOUT_GROUP_MIN_SHARE, GROUP_BY_ID, exerciseGroupShare, muscleGroupOfPart, workoutHistoryTopParts, formatHistoryTopParts, workoutHistoryPartSummary, workoutDayStimulatedParts, exerciseMuscles, isWorkoutSetRecorded, muscleFatigue, routineTargetParts, big3MuscleSimilarity, estimateBig3, WORKOUT_ROUTINE_STAT_MODES, parseRoutineTargetReps, routineWeeklyStats, WORKOUT_VOLUME_MODES, workoutVolumeSeries, workoutStreakWeeks,
} from "../workout/analytics.js";
export {
  WORKOUT_DAYS, DEFAULT_DAY_TITLES, DEFAULT_WORKOUT_PLAN, emptyWorkoutRoutineFields, normalizeWeightsMap, normalizeCycleDays, normalizeDayTitles, normalizeShiftHistory, mod, upsertMetricHistoryLocal, normalizeDailyExtra, normalizeWorkoutPlan, workoutPlanPayload, workoutPlanWithRoutine, normalizeRoutineDraft, isRoutineDraftDirty, workoutDaysOf, effectiveOffsetAt, workoutPlanWithShiftFrom, routineDraftWithAddedDay, routineDraftWithDeletedDay, workoutRoutineForDate, workoutRestDows, workoutRestDow, restDaysLabel, workoutPlanWithRestDows, WORKOUT_TABS, createLatestWinsQueue, exercisesOfPlan, exercisesOfPlanForDate, withDailyExtra, removeDailyExtraItem,
  muscleText, FATIGUE_FRONT_GROUPS, FATIGUE_BACK_GROUPS, MUSCLE_UNMAPPED, expandMuscleParts, WORKOUT_MUSCLE_GROUPS, WORKOUT_GROUP_MIN_SHARE, GROUP_BY_ID, exerciseGroupShare, muscleGroupOfPart, workoutHistoryTopParts, formatHistoryTopParts, workoutHistoryPartSummary, workoutDayStimulatedParts, exerciseMuscles, isWorkoutSetRecorded, muscleFatigue, routineTargetParts, big3MuscleSimilarity, estimateBig3, WORKOUT_ROUTINE_STAT_MODES, parseRoutineTargetReps, routineWeeklyStats, WORKOUT_VOLUME_MODES, workoutVolumeSeries, workoutStreakWeeks,
};


let selectedDate = todayIso();
let fatigueListOpen = false;
let logs = [];
let plan = { ...DEFAULT_WORKOUT_PLAN, extra: {}, sets: {}, replace: {} };
let lastConfirmedPlan = plan;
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
const workoutTab = () => {
  const t = new URLSearchParams(location.search).get("tab");
  if (t === "settings") return "routine";
  return WORKOUT_TABS.some((x) => x.id === t) ? t : "home";
};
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
  // 완료 체크 직후 상단/카드 카운터가 뒤처져 보이지 않도록 같은 프레임에 부분 갱신한다.
  const isCountedDone = (r) => r.classList.contains("done")
    && Number(r.querySelector('[data-field="reps"]')?.value) > 0;
  const card = row.closest(".workout-ex-card");
  if (card) {
    const setRows = [...card.querySelectorAll(".workout-set:not(.workout-set-routine)")];
    const cardDone = setRows.filter(isCountedDone).length;
    const countEl = card.querySelector(".workout-ex-count");
    if (countEl && setRows.length && /^\d+\/\d+$/.test(countEl.textContent.trim())) {
      countEl.textContent = `${cardDone}/${setRows.length}`;
    }
  }
  const donePill = el.querySelector(".workout-routine-done");
  if (donePill && /^완료\s+\d+\s*\/\s*\d+\s*세트$/.test(donePill.textContent.trim())) {
    const allSetRows = [...el.querySelectorAll(".workout-set:not(.workout-set-routine)")];
    const allDone = allSetRows.filter(isCountedDone).length;
    donePill.textContent = `완료 ${allDone} / ${allSetRows.length} 세트`;
  }
}
// 입력·저장 중에는 화면 전체를 다시 그리지 않는다 (입력 중인 칸이
// 사라지거나 옛 행 타이머가 옛 값을 다시 쓰는 경합 차단). 요약 갱신은
// 모든 저장이 끝난 뒤 한 번만 한다.
function maybeRefreshSummary(el, monday, message) {
  if (!el?.isConnected || el.classList.contains("hidden")
      || el.classList.contains("workout-switching")
      || !el.querySelector("[data-workout-tab]")) return;
  const active = document.activeElement;
  const isTextControl = active && el.contains(active) && (
    active.isContentEditable
    || active.tagName === "TEXTAREA"
    || active.tagName === "SELECT"
    || (active.tagName === "INPUT" && !/^(checkbox|radio|button|submit|file)$/i.test(active.type))
  );
  if (saveTimers.size || setSaveQueue.hasPending() || isTextControl) {
    deferredSummaryRefresh = { el, monday, message };
    return;
  }
  deferredSummaryRefresh = null;
  refreshSummary(el, monday, message);
}
const setSaveQueue = createLatestWinsQueue(async (item) => {
  await apiWrite("/api/workouts", "PUT", item.payload, { silent: true });
});
const sameSetPayload = (a, b) => !!a && !!b
  && (a.weight ?? null) === (b.weight ?? null)
  && (a.reps ?? null) === (b.reps ?? null)
  && (a.to_failure ? 1 : 0) === (b.to_failure ? 1 : 0)
  && (a.done ? 1 : 0) === (b.done ? 1 : 0);
function enqueueSetSave(el, monday, rawPayload) {
  if (rawPayload.date !== todayIso()) return; // 다른 요일은 보기만
  const key = logKey(rawPayload.date, rawPayload.exercise_id, rawPayload.set_no);
  const hadRecord = isWorkoutSetRecorded(confirmedSetPayloads.get(key))
    || isWorkoutSetRecorded(pendingSetPayloads.get(key));
  if (!isWorkoutSetRecorded(rawPayload) && !hadRecord) {
    // 횟수가 없으면 DB에 기록하지 않되, 입력한 무게·체크는 초안으로
    // 화면에 남긴다 (강제로 꺼지거나 사라지지 않게).
    // 초안 변경만으로 draw()가 돌면 weight→reps 이동 중 입력칸이
    // 교체돼 방금 누른 탭·입력이 사라지므로 부분 갱신만 수행한다.
    draftSetPayloads.set(key, rawPayload);
    applySetPayloadToLogs(rawPayload, { committed: false });
    updateSetRowVisual(el, rawPayload);
    setSaveState(el, "횟수를 입력해야 기록됩니다.");
    return;
  }
  const payload = isWorkoutSetRecorded(rawPayload) ? rawPayload
    : { ...rawPayload, reps: null, done: 0, to_failure: 0 };
  const activeRef = pendingSetPayloads.has(key)
    ? pendingSetPayloads.get(key)
    : confirmedSetPayloads.get(key);
  if (sameSetPayload(payload, activeRef)
      || (!isWorkoutSetRecorded(payload) && !hadRecord)) {
    draftSetPayloads.delete(key);
    return;
  }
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

function buildLogIndexes(logRows = logs) {
  const doneByDate = new Map();
  const doneByExId = new Map();
  for (const l of logRows) {
    if (!l.done || !isWorkoutSetRecorded(l)) continue;
    let dList = doneByDate.get(l.date);
    if (!dList) { dList = []; doneByDate.set(l.date, dList); }
    dList.push(l);
    const eid = logExerciseId(l);
    let eList = doneByExId.get(eid);
    if (!eList) { eList = []; doneByExId.set(eid, eList); }
    eList.push(l);
  }
  return { doneByDate, doneByExId };
}

function dayStats(dateIso, logIndex = null, routineArg = undefined) {
  const routine = routineArg !== undefined ? routineArg : routineOf(dateIso);
  if (!routine) return { done: 0, total: 0, volume: 0, failure: 0 };
  const rows = logIndex
    ? (logIndex.doneByDate.get(dateIso) || [])
    : logs.filter((l) => l.date === dateIso && l.done && isWorkoutSetRecorded(l));
  let volume = 0;
  let failure = 0;
  for (const l of rows) {
    volume += workoutSetVolume(l, plan.bodyWeightKg);
    if (l.to_failure) failure += 1;
  }
  return {
    done: rows.length,
    total: totalSetsOf(routine, dateIso),
    volume,
    failure,
  };
}

function prevSummary(exercise, beforeDate, logIndex = null) {
  const eid = exerciseIdOf(exercise);
  const src = logIndex ? (logIndex.doneByExId.get(eid) || []) : logs;
  let lastDate = null;
  for (const l of src) {
    if (!logIndex && (logExerciseId(l) !== eid || !l.done || !isWorkoutSetRecorded(l))) continue;
    if (l.date < beforeDate && (!lastDate || l.date > lastDate)) lastDate = l.date;
  }
  if (!lastDate) return "";
  const day = [];
  for (const l of src) {
    if (!logIndex && (logExerciseId(l) !== eid || !l.done || !isWorkoutSetRecorded(l))) continue;
    if (l.date === lastDate) day.push(l);
  }
  day.sort((a, b) => a.set_no - b.set_no);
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

let workoutLoadedFrom = null;
let workoutLoadedTo = null;
let workoutPlanLoaded = false;

export async function renderWorkout({ force = false } = {}) {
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
  const rangeCovered = !force && workoutPlanLoaded && workoutLoadedFrom && workoutLoadedTo
    && workoutLoadedFrom <= from && workoutLoadedTo >= to && (!wantFull || workoutFullLoaded);
  if (!rangeCovered) {
    const saveSeqBefore = planSaveSeq;
    const [data, planData] = await Promise.all([
      api(`/api/workouts?from=${from}&to=${to}`),
      workoutPlanLoaded && !force ? Promise.resolve(null) : api("/api/workouts/plan"),
    ]);
    if (renderSeq !== workoutRenderSeq) return; // 옛 렌더가 최신 화면을 덮지 않게
    if (wantFull) workoutFullLoaded = true;
    workoutLoadedFrom = workoutLoadedFrom && workoutLoadedFrom < from ? workoutLoadedFrom : from;
    workoutLoadedTo = workoutLoadedTo && workoutLoadedTo > to ? workoutLoadedTo : to;
    applyServerLogs(data.workouts || []);
    if (planData?.plan) {
      workoutPlanLoaded = true;
      if (planSaveSeq === saveSeqBefore && planSavePending === 0) {
        plan = normalizeWorkoutPlan(planData.plan);
        lastConfirmedPlan = plan;
      }
    }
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

const planSaveQueue = createLatestWinsQueue(async (item) => {
  const saved = await apiWrite("/api/workouts/plan", "PUT", item.payload, { silent: true });
  item.saved = saved;
});

function savePlan(el, monday, next, message, { onCommit, redraw = true, onUpdate = null, onRollback = null, showBwStatus = false, skipHistory = false } = {}) {
  const seq = ++planSaveSeq;
  plan = normalizeWorkoutPlan(next);
  planSavePending += 1;
  if (redraw) draw(el, monday);
  else if (onUpdate) onUpdate();
  const report = (text) => {
    setSaveState(el, text);
    if (showBwStatus) setBodyWeightStatus(el, text);
  };
  report("저장 중입니다.");
  const payload = { ...workoutPlanPayload(plan), ...(skipHistory ? { skip_history: true } : {}) };
  return new Promise((resolve) => {
    planSaveQueue.enqueue("plan", {
      payload,
      saved: null,
      onDone(error, { hasNewer, item }) {
        planSavePending = Math.max(0, planSavePending - 1);
        if (hasNewer || seq !== planSaveSeq) {
          resolve(!error);
          return;
        }
        if (!error) {
          if (item?.saved?.plan) plan = normalizeWorkoutPlan(item.saved.plan);
          lastConfirmedPlan = plan;
          onCommit?.();
          if (redraw) draw(el, monday);
          else if (onUpdate) onUpdate();
          report(message || "저장했습니다.");
          resolve(true);
          return;
        }
        plan = lastConfirmedPlan;
        if (redraw) draw(el, monday);
        else {
          if (onRollback) onRollback();
          if (onUpdate) onUpdate();
        }
        report(friendlyErrorMessage(error, "저장하지 못했습니다. 다시 시도해 주세요."));
        resolve(false);
      },
    });
  });
}

function fatigueHtml() {
  const routine = routineOf(selectedDate);
  const todayParts = routineTargetParts(routine, plan, targetMuscles, selectedDate);
  const rows = muscleFatigue(logs, plan, selectedDate, targetMuscles);
  const byPart = new Map(rows.map((row) => [row.part, row]));
  const levelOf = (row) => !row || row.daysAgo == null || row.fatigue <= 0 ? "none"
    : row.fatigue >= 60 ? "high" : row.fatigue >= 30 ? "mid" : "low";
  // 그림 구획이 세부 부위 하나로 나뉘지 않는 영역(BODY_SHAPE_GROUPS)은 세부 부위 중 가장 높은
  // 피로도로 색을 입힌다 (전완=굴곡·신전, 광배근 상·하부 등).
  // 가슴 상·중·하, 어깨 전면·측면·후면, 이두근·상완근, 비복근 내·외측두·가자미근은
  // 구획이 나뉘어 세부 부위 그대로 색을 입힌다.
  const rowOf = (part) => {
    if (byPart.has(part)) return byPart.get(part);
    const subs = (BODY_SHAPE_GROUPS[part] || []).map((sub) => byPart.get(sub)).filter(Boolean);
    if (!subs.length) return null;
    let maxFatigue = 0;
    let minDaysAgo = null;
    for (const r of subs) {
      if (r.fatigue > maxFatigue) maxFatigue = r.fatigue;
      if (r.daysAgo != null && (minDaysAgo == null || r.daysAgo < minDaysAgo)) minDaysAgo = r.daysAgo;
    }
    return { part, fatigue: maxFatigue, daysAgo: minDaysAgo };
  };
  const isTodayPart = (part) => todayParts.has(part)
    || (BODY_SHAPE_GROUPS[part] || []).some((sub) => todayParts.has(sub));
  // 진하기는 피로도 %에 비례한다: 0%면 옅게, 100%면 가장 진하게.
  const opacityOf = (fatigue) => (0.25 + 0.75 * Math.min(100, Math.max(0, fatigue || 0)) / 100).toFixed(2);
  const fillOf = (row, todayHit) => {
    // 피로도는 무조건 진홍 한 색으로만 표시하고, 회복될수록 옅어진다.
    // 피로도가 우선이라 오늘 루틴 부위라도 회복 중(피로도 > 0)이면
    // 연두를 지우고 진홍을 보여준다. 연두는 피로도 없는 오늘 부위만 쓴다.
    // 다크모드는 카드 배경(#1a1a1a)과 fill-opacity 합성 시 저피로가 더 어두워지므로
    // --fatigue-mix를 내려 CSS(color-mix)로 밝은 회색→진홍 순서를 유지한다.
    if (row && row.daysAgo != null && row.fatigue > 0) {
      const done = todayHit && row.daysAgo === 0 ? ' data-body-done="1"' : "";
      const mixPct = Math.round(Number(opacityOf(row.fatigue)) * 100);
      return `fill="#991b1b" fill-opacity="${opacityOf(row.fatigue)}"${done} data-body-fatigued="1" style="--fatigue-mix:${mixPct}%"`;
    }
    if (todayHit) return 'fill="#a3e635" fill-opacity=".9"';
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
  const bodyPaths = (shapes) => shapes.map(({ part, d }) => {
    if (part === "base") return `<path d="${d}" class="workout-body-base"/>`;
    const row = rowOf(part);
    const todayHit = isTodayPart(part);
    const fatigue = row?.fatigue ?? 0;
    const subs = BODY_SHAPE_GROUPS[part];
    const todaySuffix = todayHit
      ? (row?.daysAgo === 0 ? " · 오늘 운동한 부위" : (fatigue > 0 ? " · 오늘 루틴 부위 · 회복 중" : " · 오늘 루틴 부위(아직 안 함)"))
      : "";
    return `<path d="${d}" ${fillOf(row, todayHit)} data-body-part="${esc(part)}" data-body-group="${esc(muscleGroupOfPart((subs || [part])[0]) || "")}"${todayHit ? ' data-body-today="1"' : ""}
        data-body-name="${esc(subs ? `${part} (${subs.join("·")})` : part)}"
        data-body-fatigue="피로도 ${fatigue}% · 회복 ${100 - fatigue}%${todaySuffix}"></path>`;
  }).join("");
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
function exerciseCardsHtml({ day, planArg, routineId, mode = "home", readOnly = false, logIndex = null }) {
  const isToday = selectedDate === todayIso();
  const exercises = mode === "home"
    ? exercisesOfPlanForDate(day, planArg, selectedDate)
    : exercisesOfPlan(day, planArg);
  const totalSets = exercises.reduce((sum, e) => sum + e.sets, 0);
  const idx = mode === "home" ? (logIndex || buildLogIndexes(logs)) : null;
  const stats = mode === "home" ? dayStats(selectedDate, idx, day) : { done: 0, total: totalSets };
  const dayLogs = mode === "home" ? logs.filter((l) => l.date === selectedDate) : [];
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
    const prev = mode === "home" ? prevSummary(exercise, selectedDate, idx) : "";
    const assisted = isAssistedExercise(name);
    const bodyweight = !assisted && isBodyweightExercise(name);
    const dumbbell = isDualDumbbellExercise(name);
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
// 타깃 DB(약 500+종)는 세션 중 한 번만 바뀌므로, 그룹별 정렬 목록·개수·상위 3근육 문구를
// 캐시해 검색어 입력·부위 전환 시 매번 수천 번의 share 계산과 정렬을 반복하지 않는다.
let catalogIndexCache = null;
function getCatalogIndex() {
  if (catalogIndexCache
      && catalogIndexCache.targets === targetMuscles
      && catalogIndexCache.aliases === targetAliases) {
    return catalogIndexCache;
  }
  const names = Object.keys(targetMuscles).filter((n) => !(n in targetAliases))
    .sort((a, b) => a.localeCompare(b, "ko"));
  const topText = new Map();
  const byGroup = new Map(WORKOUT_MUSCLE_GROUPS.map((g) => [g.id, []]));
  const allList = byGroup.get("all");
  for (const name of names) {
    const muscles = targetMuscles[name] || [];
    const lower = name.toLowerCase();
    topText.set(name, muscles.length
      ? [...muscles].sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([part, pct]) => `${part} ${pct}%`).join(" · ")
      : "자극 비율 없음");
    allList.push({ name, lower, share: 0 });
    for (const g of WORKOUT_MUSCLE_GROUPS) {
      if (g.id === "all") continue;
      const share = exerciseGroupShare(muscles, g.id);
      if (share >= WORKOUT_GROUP_MIN_SHARE) byGroup.get(g.id).push({ name, lower, share });
    }
  }
  for (const [gid, list] of byGroup) {
    if (gid !== "all") list.sort((a, b) => b.share - a.share || a.name.localeCompare(b.name, "ko"));
  }
  const counts = new Map(WORKOUT_MUSCLE_GROUPS.map((g) => [g.id, byGroup.get(g.id).length]));
  catalogIndexCache = { targets: targetMuscles, aliases: targetAliases, names, topText, byGroup, counts };
  return catalogIndexCache;
}
function catalogListView() {
  const idx = getCatalogIndex();
  const group = GROUP_BY_ID.get(catalogGroup) || WORKOUT_MUSCLE_GROUPS[0];
  const base = idx.byGroup.get(group.id) || [];
  const q = catalogQuery.trim().toLowerCase();
  const hits = q ? base.filter((it) => it.lower.includes(q)) : base;
  const shown = hits.slice(0, 200);
  const rows = shown.map(({ name, share }) => `<div class="workout-db-row">
      <span class="workout-db-name">${esc(name)}</span>
      <span class="workout-db-muscles">${esc(idx.topText.get(name) || "자극 비율 없음")}</span>
      <span class="workout-custom-badge">${group.id !== "all"
        ? `${esc(group.label)} ${Math.round(share)}%`
        : targetStatus[name] === "excluded" ? "제외" : "비율 있음"}</span>
    </div>`).join("");
  const countText = `${group.id === "all" ? "" : `${group.label} · `}${hits.length.toLocaleString("ko-KR")}종${hits.length > shown.length ? ` 중 ${shown.length}종 표시` : ""}`;
  return { names: idx.names, counts: idx.counts, group, countText, rowsHtml: rows || emptyState("검색 결과가 없습니다.") };
}
function exercisesTabHtml() {
  const { names, counts, group, countText, rowsHtml } = catalogListView();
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
  const rows = workoutCalcSummaryRows();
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
  const today = todayIso();
  const rows = (historyLogs || []).filter((l) => l.date <= today && isWorkoutSetRecorded(l));
  if (!rows.length) {
    historyByDateCache = new Map();
    return `<div class="card stack">${emptyState("아직 운동 기록이 없습니다.")}</div>` + workoutCalcSummaryHtml();
  }
  const bw = Number(plan?.bodyWeightKg);
  const hasBw = Number.isFinite(bw) && bw > 0;
  const byDate = new Map();
  for (const l of rows) {
    let byEx = byDate.get(l.date);
    if (!byEx) { byEx = new Map(); byDate.set(l.date, byEx); }
    const key = `${l.exercise_id || ""}\u0000${l.exercise}`;
    let entry = byEx.get(key);
    if (!entry) { entry = { name: l.exercise, sets: [] }; byEx.set(key, entry); }
    entry.sets.push(l);
  }
  historyByDateCache = byDate;
  const allDates = [...byDate.keys()].sort().reverse();
  const dayData = new Map();
  const topPartsByDate = new Map();
  const groupCounts = new Map(WORKOUT_MUSCLE_GROUPS.map((g) => [g.id, g.id === "all" ? allDates.length : 0]));
  for (const date of allDates) {
    const exs = [...byDate.get(date).values()];
    const dayRows = exs.flatMap(({ sets }) => sets);
    const topParts = workoutHistoryTopParts(dayRows, plan, targetMuscles);
    dayData.set(date, { exs, dayRows });
    topPartsByDate.set(date, topParts);
    for (const p of topParts) {
      if (groupCounts.has(p.id)) groupCounts.set(p.id, groupCounts.get(p.id) + 1);
    }
  }
  const activeGroup = GROUP_BY_ID.has(historyGroup) ? historyGroup : "all";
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
      const { exs, dayRows } = dayData.get(date);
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
          <p class="card-desc">주요 부위 ${esc(formatHistoryTopParts(topPartsByDate.get(date)))}</p>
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
  showWorkoutShareModal({
    date,
    partSummary: workoutHistoryPartSummary(dayRows, plan, targetMuscles),
    volumeNumber: hasVol ? Math.round(dayVol).toLocaleString("ko-KR") : "-",
    volumeUnit: hasVol ? "kg" : "",
    doneSets: doneRows.length,
    streakWeeks: workoutStreakWeeks(historyLogs || [], date, plan?.bodyWeightKg).current,
    exercises: buildWorkoutShareExercises(exs, plan?.bodyWeightKg),
    stimulated: workoutDayStimulatedParts(dayRows, plan, targetMuscles),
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
          <p class="card-desc">루틴은 일주일 사이클 하나입니다. 보기 버튼으로 열어서 확인하고, 값을 고치면 수정완료로 저장합니다.</p>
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
  const today = todayIso();
  if (tab === "today") selectedDate = today; // 운동 탭은 오늘 기록만
  const normPlan = normalizeWorkoutPlan(plan);
  const hasRoutine = normPlan.routines.length > 0;
  const restDows = workoutRestDows(normPlan);

  const head = pageHead("운동", tab === "today" ? "오늘 운동만 기록합니다."
    : tab === "exercises" ? "종목 DB에서 타깃 근육 비율을 확인합니다."
    : tab === "history" ? "이전 운동 기록을 날짜별로 확인합니다."
    : tab === "routine" ? "체중·골격근량과 일주일 사이클 루틴을 관리합니다."
    : !hasRoutine ? "루틴이 없습니다. 빈 루틴이나 기본 루틴으로 시작할 수 있습니다."
    : restDows.length === 0
    ? `휴식 없이 DAY 1부터 DAY ${normPlan.cycleDays}까지 순서대로 진행합니다.`
    : `${restDaysLabel(normPlan)}은 쉬는 날입니다. DAY 1부터 DAY ${normPlan.cycleDays}까지 순서대로 진행합니다.`,
    `<div class="workout-head-actions">
      ${segTabs(WORKOUT_TABS, tab, { dataAttr: "workout-tab", label: "운동 탭" })}
    </div>`);

  let contentHtml;
  if (tab === "home") {
    const isToday = selectedDate === today;
    const logIndex = buildLogIndexes(logs);
    const weekDays = Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
    let weekDone = 0;
    let weekTotal = 0;
    let selectedEntry = null;
    const weekInfo = weekDays.map((d) => {
      const r = routineOf(d);
      const st = dayStats(d, logIndex, r);
      weekDone += st.done;
      weekTotal += st.total;
      const entry = { d, r, st };
      if (d === selectedDate) selectedEntry = entry;
      return entry;
    });
    const routine = selectedEntry ? selectedEntry.r : routineOf(selectedDate);
    const stats = selectedEntry ? selectedEntry.st : dayStats(selectedDate, logIndex, routine);

    const weekStrip = `<div class="workout-week stack" role="tablist" aria-label="요일 선택">
      ${weekInfo.map(({ d, r, st }) => {
        const pctDone = st.total ? st.done / st.total : 0;
        return `<button type="button" role="tab" aria-selected="${d === selectedDate}"
          class="workout-day ${d === selectedDate ? "active" : ""} ${d === today ? "today" : ""}"
          data-workout-date="${d}">
          <span class="workout-day-dow">${DOW[dowOf(d)]}</span>
          <span class="workout-day-num">${Number(d.slice(8))}</span>
          <span class="workout-day-label">${r ? `DAY ${r.day}` : "휴식"}</span>
          <span class="workout-day-part">${r ? esc(r.title) : ""}</span>
          <span class="workout-day-bar">${r ? progressBar(pctDone) : ""}</span>
        </button>`;
      }).join("")}
    </div>`;

    const failureRatio = stats.done ? stats.failure / stats.done : 0;
    const summary = `<div class="grid grid-4 stack workout-summary">
      <div class="card">${statBlock({ label: isToday ? "오늘 진행" : "선택일 진행", value: routine ? `${stats.done} / ${stats.total}세트` : "휴식",
        sub: routine ? `${fmtDate(selectedDate)} · DAY ${routine.day} ${esc(routine.title)}` : fmtDate(selectedDate),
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

    contentHtml = `${overviewHtml()}${weekStrip}${summary}${fatigueHtml()}
        <p class="workout-save-state" data-workout-state aria-live="polite"></p>`;
  } else if (tab === "today") {
    const isToday = selectedDate === today;
    const readOnly = !isToday; // 다른 요일은 보기만, 기록은 오늘만 저장한다
    const routine = routineOf(selectedDate);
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
        <p class="card-desc">${restDaysLabel(normPlan)}은 휴식입니다. 다른 요일은 보기만 할 수 있고, 기록은 오늘만 저장됩니다.</p>
      </div></div>`;
    } else {
      const logIndex = buildLogIndexes(logs);
      body = exerciseCardsHtml({ day: routine, planArg: plan,
        routineId: normPlan.activeRoutineId, mode: "home", readOnly, logIndex });
    }
    contentHtml = `<p class="workout-save-state" data-workout-state aria-live="polite"></p>${body}`;
  } else {
    contentHtml = `<p class="workout-save-state" data-workout-state aria-live="polite"></p>${
      tab === "exercises" ? exercisesTabHtml()
      : tab === "history" ? historyTabHtml() : routineTabHtml()}`;
  }

  el.innerHTML = `${head}${contentHtml}`;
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
  const bindBodyMetric = (input, {
    field, histField, min, max, rangeMsg, clearMsg, saveMsg, getTimer, setTimer,
  }) => {
    const commit = (inp, { allowEmpty = true } = {}) => {
      if (!inp || !inp.isConnected) return;
      const raw = inp.value.trim();
      const v = raw === "" ? null : Math.round(Number(raw) * 10) / 10;
      if (v == null && !allowEmpty) return;
      if (v != null && (!Number.isFinite(v) || v < min || v > max)) {
        inp.value = plan[field] ?? "";
        setSaveState(el, rangeMsg);
        setBodyWeightStatus(el, rangeMsg);
        return;
      }
      if (v === (plan[field] ?? null)) return;
      const nextHist = v == null
        ? (plan[histField] || [])
        : upsertMetricHistoryLocal(plan[histField], todayIso(), v);
      savePlan(el, monday, { ...plan, [field]: v, [histField]: nextHist },
        v == null ? clearMsg : saveMsg,
        {
          redraw: false,
          showBwStatus: true,
          onUpdate: () => patchBodyWeightUi(el),
          onRollback: () => { if (inp.isConnected) inp.value = plan[field] ?? ""; },
        });
    };
    if (input) {
      input.addEventListener("input", () => {
        clearTimeout(getTimer());
        const raw = input.value.trim();
        if (raw === "" || /[.,]$/.test(raw)) return;
        const v = Number(raw);
        if (!Number.isFinite(v) || v < min || v > max) return;
        setTimer(setTimeout(() => { setTimer(null); commit(input, { allowEmpty: false }); }, 500));
      });
      input.addEventListener("change", () => {
        clearTimeout(getTimer());
        setTimer(null);
        commit(input, { allowEmpty: true });
      });
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        clearTimeout(getTimer());
        setTimer(null);
        commit(input, { allowEmpty: true });
      });
    }
    return commit;
  };
  const commitBodyWeight = bindBodyMetric(bwInput, {
    field: "bodyWeightKg", histField: "bodyWeightHistory", min: 20, max: 300,
    rangeMsg: "체중은 20~300kg 사이로 입력해 주세요.",
    clearMsg: "체중을 지웠습니다. 맨몸 운동은 볼륨에서 제외됩니다.",
    saveMsg: "체중을 저장했습니다.",
    getTimer: () => bodyWeightTimer, setTimer: (t) => { bodyWeightTimer = t; },
  });
  const commitSkeletalMuscle = bindBodyMetric(smInput, {
    field: "skeletalMuscleKg", histField: "skeletalMuscleHistory", min: 5, max: 150,
    rangeMsg: "골격근량은 5~150kg 사이로 입력해 주세요.",
    clearMsg: "골격근량을 지웠습니다.",
    saveMsg: "골격근량을 저장했습니다.",
    getTimer: () => skeletalMuscleTimer, setTimer: (t) => { skeletalMuscleTimer = t; },
  });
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
  const catalogSearchInput = el.querySelector("[data-workout-catalog-search]");
  if (catalogSearchInput) {
    bindSearchInput(catalogSearchInput, (q) => {
      catalogQuery = q;
      const { countText, rowsHtml } = catalogListView();
      const countEl = el.querySelector(".workout-db-count");
      if (countEl) countEl.textContent = countText;
      const listEl = el.querySelector(".workout-db-list");
      if (listEl) listEl.innerHTML = rowsHtml;
    });
  }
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
      const btn = el.querySelector(`[data-workout-routine-edit="${CSS.escape(nextTarget?.id || saved.id)}"]`);
      if (btn) flashAndFocus(btn, { scroll: !nextTarget });
      return true;
    }
    if (savingRoutineEdit) return false;
    savingRoutineEdit = true;
    const savedId = saved.id;
    const { id: _id, ...patch } = normalized;
    const message = nextTarget
      ? `“${name}” 루틴 수정사항을 저장하고 “${nextTarget.name}” 루틴을 열었습니다.`
      : `“${name}” 루틴 수정사항을 저장했습니다.`;
    try {
      const ok = await savePlan(el, monday, workoutPlanWithRoutine(plan, saved.id, patch), message, {
        onCommit: () => {
          if (nextTarget) {
            const latest = normalizeWorkoutPlan(plan).routines.find((r) => r.id === nextTarget.id) || nextTarget;
            startRoutineEdit(latest);
          } else {
            clearRoutineEdit();
          }
        },
      });
      if (ok) {
        const focusId = nextTarget?.id || savedId;
        const btn = el.querySelector(`[data-workout-routine-edit="${CSS.escape(focusId)}"]`);
        if (btn) flashAndFocus(btn, { scroll: !nextTarget });
      }
      return ok;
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
  el.querySelector("[data-routine-day-add]")?.addEventListener("click", () => {
    if (!editingDraft) return;
    flushDraftInputs();
    const next = routineDraftWithAddedDay(editingDraft);
    if (next === editingDraft) return;
    editingDraft = next;
    editingDay = workoutDaysOf(editingDraft).length;
    draw(el, monday);
    setSaveState(el, `DAY ${editingDay}을 추가했습니다. 수정완료 버튼으로 저장하세요.`);
  });
  el.querySelector("[data-routine-day-delete]")?.addEventListener("click", (e) => {
    if (!editingDraft) return;
    flushDraftInputs();
    const dayNo = Number(e.currentTarget.dataset.routineDayDelete) || editingDay;
    const next = routineDraftWithDeletedDay(editingDraft, dayNo);
    if (next === editingDraft) return;
    editingDraft = next;
    editingDay = Math.min(editingDay, workoutDaysOf(editingDraft).length);
    draw(el, monday);
    setSaveState(el, `DAY ${dayNo}을 삭제했습니다. 수정완료 버튼으로 저장하세요.`);
  });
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
    const dumbbell = isDualDumbbellExercise(ex.name);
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
    const paths = [...root.querySelectorAll(".workout-body-svg path[data-body-part]")];
    let hoveredPart = null;
    let moveRaf = 0;
    let lastEvt = null;
    const clear = () => {
      if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
      lastEvt = null;
      if (hoveredPart !== null) {
        paths.forEach((p) => p.classList.remove("is-hovered"));
        hoveredPart = null;
      }
      tip.hidden = true;
    };
    const show = (e) => {
      const path = e.target.closest?.("[data-body-part]");
      if (!path) { clear(); return; }
      // 같은 부위 구획(좌우·앞뒤면)을 전부 강조 색으로
      const part = path.dataset.bodyPart;
      if (part !== hoveredPart) {
        hoveredPart = part;
        paths.forEach((p) => p.classList.toggle("is-hovered", p.dataset.bodyPart === part));
        nameEl.textContent = path.dataset.bodyName;
        subEl.textContent = path.dataset.bodyFatigue;
      }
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
    const onMove = (e) => {
      lastEvt = e;
      if (moveRaf) return;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0;
        if (lastEvt) show(lastEvt);
      });
    };
    figure.addEventListener("pointermove", onMove);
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
      pickerDataPromise = fetch("/data/default_exercises.json")
        .then((r) => {
          if (!r.ok) throw new Error("catalog");
          return r.json();
        })
        .then((a) => ({ catalog: Array.isArray(a) ? a : [] }))
        .catch((err) => {
          pickerDataPromise = null;
          throw err;
        });
    }
    return pickerDataPromise;
  };
  const openExercisePicker = async ({ routine, title, initialName = "", initialTarget = "10~12",
    initialSets = 3, showSets = true, note, onSave }) => {
    let catalog = [];
    try {
      const loaded = await loadPickerData();
      catalog = loaded.catalog;
    } catch { /* DB 로딩 실패 시 직접 입력만 허용 */ }
    const BODY_PART_KO = { chest: "대흉근 중부", back: "광배근 상부", legs: "대퇴직근",
      shoulders: "측면 삼각근", biceps: "이두근", triceps: "삼두근 외측두", core: "중복근",
      forearms: "전완 굴곡근", fullBody: "광배근 상부", cardio: "중복근",
      stretching: "중복근", other: "기타" };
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
        };
        const renderResults = () => {
          const q = search.value.trim().toLowerCase();
          if (!q) { results.innerHTML = ""; resetResultBox(); return; }
          const targetHits = Object.keys(targetMuscles)
            .filter((n) => n.toLowerCase().includes(q));
          const targetSet = new Set(targetHits);
          const hits = [];
          catalog.forEach((item, idx) => {
            const ko = item.names?.ko;
            if (!ko || targetSet.has(ko)) return;
            if ([ko, item.names?.en].some((n) => n?.toLowerCase().includes(q))) {
              hits.push({ item, idx });
            }
          });
          results.innerHTML = targetHits.map((n) =>
            `<button type="button" class="workout-catalog-item" data-target-name="${esc(n)}">
              <span>${esc(n)}</span>
              <span class="muted">자극 ${esc(muscleText(targetMuscles[n]))}</span>
            </button>`).join("")
            + hits.map(({ item, idx }) =>
            `<button type="button" class="workout-catalog-item" data-catalog-idx="${idx}">
              <span>${esc(item.names?.ko || "")}</span>
              <span class="muted">${esc(BODY_PART_KO[item.bodyPart] || item.bodyPart || "")}${item.names?.en ? ` · ${esc(item.names.en)}` : ""}</span>
            </button>`).join("")
            || `<p class="muted" style="font-size:13px">검색 결과가 없습니다. 아래에 직접 입력해 주세요.</p>`;
          fitThreeResults();
          results.querySelectorAll("[data-target-name]").forEach((btn) =>
            btn.addEventListener("click", () => {
              const name = btn.dataset.targetName;
              $("#wo-ex-name").value = name;
              results.innerHTML = `<p class="muted" style="font-size:13px">선택했습니다: ${esc(name)} · 자극 ${esc(muscleText(targetMuscles[name]))}</p>`;
              resetResultBox();
            }));
          results.querySelectorAll("[data-catalog-idx]").forEach((btn) =>
            btn.addEventListener("click", () => {
              const item = catalog[Number(btn.dataset.catalogIdx)];
              if (!item) return;
              const ko = item.names?.ko || "";
              $("#wo-ex-name").value = ko;
              const inDb = targetMuscles[ko]?.length;
              results.innerHTML = `<p class="muted" style="font-size:13px">선택했습니다: ${esc(ko)}${inDb ? ` · 자극 ${esc(muscleText(targetMuscles[ko]))}` : " · 타깃 비율 DB에 없어 피로도 계산에서 제외됩니다."}</p>`;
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
