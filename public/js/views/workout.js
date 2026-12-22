// 운동 루틴 체크 — DAY 1~6 순서 유지, 휴식일 편집·삭제, 순서 밀기/당기기,
// 종목 추가, 세트별 무게·횟수·실패지점 기록. 설정(plan)은 DB settings.workout_plan.
import { $, api, apiWrite, esc, iso, todayIso, addDaysIso, DOW, friendlyErrorMessage } from "../core.js";
import { pageHead, progressBar, statBlock, openGenericModal, showConfirm } from "../components.js";

// 부위 자극 비율: 합계 100% 기준 분석값 (주동근·협응근 비중)
const ex = (name, sets, target, muscles) => ({ name, sets, target, muscles });
export const WORKOUT_DAYS = [
  { day: 1, title: "푸시", sub: "가슴·어깨·삼두", exercises: [
    ex("바벨 벤치프레스", 4, "6~8", [["가슴", 70], ["삼두", 20], ["어깨", 10]]),
    ex("인클라인 덤벨 프레스", 3, "8~10", [["가슴", 75], ["어깨", 15], ["삼두", 10]]),
    ex("시티드 숄더 프레스", 3, "8~10", [["어깨", 70], ["삼두", 20], ["가슴", 10]]),
    ex("덤벨 레터럴 레이즈", 3, "12~15", [["어깨", 85], ["승모", 15]]),
    ex("케이블 체스트 플라이", 3, "12~15", [["가슴", 90], ["어깨", 10]]),
    ex("트라이셉스 푸시다운", 3, "10~12", [["삼두", 95], ["전완", 5]]),
    ex("오버헤드 트라이셉스 익스텐션", 3, "10~12", [["삼두", 90], ["어깨", 10]]),
  ] },
  { day: 2, title: "풀", sub: "등·이두", exercises: [
    ex("풀업", 4, "6~10", [["광배", 65], ["이두", 20], ["상부등", 15]]),
    ex("바벨 로우", 4, "8~10", [["상부등", 45], ["광배", 35], ["이두", 20]]),
    ex("랫 풀다운", 3, "10~12", [["광배", 75], ["이두", 15], ["상부등", 10]]),
    ex("시티드 케이블 로우", 3, "10~12", [["상부등", 40], ["광배", 40], ["이두", 20]]),
    ex("페이스 풀", 3, "12~15", [["후면어깨", 60], ["승모", 30], ["회전근개", 10]]),
    ex("덤벨 컬", 3, "10~12", [["이두", 85], ["전완", 15]]),
    ex("해머 컬", 3, "10~12", [["이두", 60], ["상완요골근", 25], ["전완", 15]]),
  ] },
  { day: 3, title: "하체", sub: "", exercises: [
    ex("바벨 스쿼트", 4, "6~8", [["대퇴사두", 50], ["둔근", 30], ["햄스트링", 10], ["코어", 10]]),
    ex("루마니안 데드리프트", 3, "8~10", [["햄스트링", 50], ["둔근", 40], ["등", 10]]),
    ex("레그 프레스", 3, "10~12", [["대퇴사두", 60], ["둔근", 25], ["햄스트링", 15]]),
    ex("워킹 런지", 3, "한쪽 10", [["대퇴사두", 50], ["둔근", 35], ["햄스트링", 15]]),
    ex("레그 익스텐션", 3, "12~15", [["대퇴사두", 100]]),
    ex("레그 컬", 3, "12~15", [["햄스트링", 95], ["종아리", 5]]),
    ex("스탠딩 카프 레이즈", 4, "12~15", [["종아리", 100]]),
  ] },
  { day: 4, title: "푸시", sub: "가슴·어깨·삼두", exercises: [
    ex("인클라인 바벨 프레스", 4, "6~8", [["가슴", 70], ["어깨", 20], ["삼두", 10]]),
    ex("머신 체스트 프레스", 3, "8~10", [["가슴", 75], ["삼두", 15], ["어깨", 10]]),
    ex("아놀드 프레스", 3, "8~10", [["어깨", 75], ["삼두", 15], ["가슴", 10]]),
    ex("케이블 레터럴 레이즈", 3, "12~15", [["어깨", 85], ["승모", 15]]),
    ex("펙덱 플라이", 3, "12~15", [["가슴", 90], ["어깨", 10]]),
    ex("클로즈그립 벤치프레스", 3, "8~10", [["삼두", 55], ["가슴", 35], ["어깨", 10]]),
    ex("로프 트라이셉스 푸시다운", 3, "10~12", [["삼두", 95], ["전완", 5]]),
  ] },
  { day: 5, title: "풀", sub: "등·이두", exercises: [
    ex("데드리프트", 4, "5~6", [["둔근", 35], ["햄스트링", 30], ["등", 25], ["대퇴사두", 10]]),
    ex("체스트 서포티드 로우", 3, "8~10", [["상부등", 45], ["광배", 35], ["이두", 20]]),
    ex("클로즈그립 랫 풀다운", 3, "10~12", [["광배", 70], ["이두", 20], ["상부등", 10]]),
    ex("스트레이트 암 풀다운", 3, "12~15", [["광배", 85], ["삼두", 15]]),
    ex("리어 델트 플라이", 3, "12~15", [["후면어깨", 80], ["승모", 20]]),
    ex("이지바 컬", 3, "8~10", [["이두", 85], ["전완", 15]]),
    ex("프리처 컬", 3, "10~12", [["이두", 90], ["전완", 10]]),
  ] },
  { day: 6, title: "하체·복근", sub: "", exercises: [
    ex("프론트 스쿼트", 4, "6~8", [["대퇴사두", 65], ["둔근", 20], ["코어", 15]]),
    ex("불가리안 스플릿 스쿼트", 3, "한쪽 8~10", [["대퇴사두", 50], ["둔근", 40], ["햄스트링", 10]]),
    ex("힙 스러스트", 3, "8~12", [["둔근", 80], ["햄스트링", 20]]),
    ex("레그 익스텐션", 3, "12~15", [["대퇴사두", 100]]),
    ex("시티드 레그 컬", 3, "12~15", [["햄스트링", 95], ["종아리", 5]]),
    ex("행잉 레그 레이즈", 3, "12~15", [["복근", 70], ["고관절굴근", 30]]),
    ex("케이블 크런치", 3, "12~15", [["복근", 100]]),
  ] },
];

export const DEFAULT_WORKOUT_PLAN = { rest: true, offset: 0, extra: {}, sets: {} };
// 기준일: 2026-12-21(월) 휴식, 다음 날부터 DAY 1~6
const ANCHOR = "2026-12-21";
const mod = (n, m) => ((n % m) + m) % m;
const daysSinceAnchor = (dateIso) =>
  Math.round((Date.parse(dateIso + "T00:00:00Z") - Date.parse(ANCHOR + "T00:00:00Z")) / 86400000);

// 날짜 → 루틴(DAY) 또는 null(휴식). 순서는 항상 DAY 1→6 유지,
// offset +1 = 하루 밀기(전부 하루 뒤로), -1 = 하루 당기기.
// 휴식 삭제(rest=false) 시 6일 주기로 돌아 요일이 매주 밀린다.
export function workoutRoutineForDate(dateIso, plan = DEFAULT_WORKOUT_PLAN) {
  const days = daysSinceAnchor(dateIso);
  const offset = Number(plan?.offset) || 0;
  if (plan?.rest === false) {
    return WORKOUT_DAYS[mod(days - 1 - offset, 6)];
  }
  const pos = mod(days - offset, 7);
  return pos === 0 ? null : WORKOUT_DAYS[pos - 1];
}
export const workoutRestDow = (plan = DEFAULT_WORKOUT_PLAN) =>
  plan?.rest === false ? null : mod(1 + (Number(plan?.offset) || 0), 7);

const MUSCLE_COLORS = {
  "가슴": "#991b1b", "삼두": "#9a3412", "어깨": "#a16207", "후면어깨": "#854d0e",
  "광배": "#1e40af", "상부등": "#155e75", "등": "#1e3a5f", "이두": "#6d28d9",
  "대퇴사두": "#166534", "둔근": "#0f766e", "햄스트링": "#3f6212", "종아리": "#365314",
  "복근": "#9d174d", "코어": "#831843", "승모": "#57534e", "전완": "#7c2d12",
};
const muscleColor = (part) => MUSCLE_COLORS[part] || "#44403c";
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
// 잔여 피로 = Σ 유효세트 × exp(-경과일/2)  (회복 반감기 약 1.4일, 48~72시간 회복)
// 피로도% = min(100, 잔여 유효세트 / 8 × 100)
//   (8유효세트 잔여 = 주간 MRV 하단 수준의 피로가 한 번에 쌓인 상태로 본다)
const FATIGUE_PARTS = ["어깨", "가슴", "이두", "복근", "대퇴사두", "승모", "등",
  "삼두", "전완", "둔근", "햄스트링", "종아리"];
const PART_ALIASES = { "후면어깨": "어깨", "광배": "등", "상부등": "등",
  "상완요골근": "전완", "코어": "복근", "고관절굴근": "복근", "회전근개": "어깨" };
export function exerciseMuscles(name, planArg) {
  for (const r of WORKOUT_DAYS) {
    const found = r.exercises.find((e) => e.name === name);
    if (found) return found.muscles;
  }
  for (const list of Object.values(planArg?.extra || {})) {
    const found = list.find((e) => e.name === name);
    if (found?.muscles?.length) return found.muscles;
  }
  return [];
}
export function muscleFatigue(logRows, planArg, asOfDate) {
  const acc = new Map(FATIGUE_PARTS.map((part) => [part, { part, residual: 0, lastDate: null }]));
  for (const l of logRows || []) {
    if (!l.done || l.date > asOfDate) continue;
    const ageDays = Math.max(0, Math.round(
      (Date.parse(asOfDate + "T00:00:00Z") - Date.parse(l.date + "T00:00:00Z")) / 86400000));
    if (ageDays > 14) continue;
    const decay = Math.exp(-ageDays / 2);
    const intensity = l.to_failure ? 1.25 : 1.0;
    const repFactor = Math.min(1.3, Math.max(0.7, (Number(l.reps) || 10) / 10));
    for (const [rawPart, pct] of exerciseMuscles(l.exercise, planArg)) {
      const part = PART_ALIASES[rawPart] || rawPart;
      const row = acc.get(part);
      if (!row) continue;
      row.residual += (pct / 100) * intensity * repFactor * decay;
      if (!row.lastDate || l.date > row.lastDate) row.lastDate = l.date;
    }
  }
  return [...acc.values()].map((row) => ({
    ...row,
    fatigue: Math.min(100, Math.round(row.residual / 8 * 100)),
    daysAgo: row.lastDate ? Math.max(0, Math.round(
      (Date.parse(asOfDate + "T00:00:00Z") - Date.parse(row.lastDate + "T00:00:00Z")) / 86400000)) : null,
  }));
}

let selectedDate = todayIso();
let logs = [];
let plan = { ...DEFAULT_WORKOUT_PLAN, extra: {}, sets: {} };
const saveTimers = new Map();

const dowOf = (dateIso) => new Date(dateIso + "T00:00:00").getDay();
const mondayOf = (dateIso) => {
  const d = new Date(dateIso + "T00:00:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return iso(d);
};
const routineOf = (dateIso) => workoutRoutineForDate(dateIso, plan);
// 기본 종목 세트 수 조정: plan.sets[DAY][종목명] = 세트 수 (0이면 종목 삭제)
export const exercisesOfPlan = (routine, planArg) => [
  ...routine.exercises
    .map((e) => ({ ...e, sets: planArg?.sets?.[routine.day]?.[e.name] ?? e.sets }))
    .filter((e) => e.sets > 0),
  ...((planArg?.extra?.[routine.day] || []).map((e) => ({ ...e, custom: true }))),
];
const exercisesOf = (routine) => exercisesOfPlan(routine, plan);
const totalSetsOf = (routine) => exercisesOf(routine).reduce((s, e) => s + e.sets, 0);
const logKey = (date, exercise, setNo) => `${date}|${exercise}|${setNo}`;
const fmtDate = (dateIso) => {
  const d = new Date(dateIso + "T00:00:00");
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${DOW[d.getDay()]}요일`;
};

function dayStats(dateIso) {
  const routine = routineOf(dateIso);
  if (!routine) return { done: 0, total: 0, volume: 0, failure: 0 };
  const rows = logs.filter((l) => l.date === dateIso && l.done);
  return {
    done: rows.length,
    total: totalSetsOf(routine),
    volume: rows.reduce((s, l) => s + (Number(l.weight) || 0) * (Number(l.reps) || 0), 0),
    failure: rows.filter((l) => l.to_failure).length,
  };
}

function prevSummary(exercise, beforeDate) {
  const rows = logs.filter((l) => l.exercise === exercise && l.date < beforeDate && l.done);
  if (!rows.length) return "";
  const lastDate = rows.map((l) => l.date).sort().at(-1);
  const day = rows.filter((l) => l.date === lastDate).sort((a, b) => a.set_no - b.set_no);
  const sets = day.map((l) =>
    `${l.weight != null ? `${l.weight}kg` : "맨몸"}×${l.reps ?? "-"}${l.to_failure ? "·실패" : ""}`).join(" / ");
  return `지난 기록 ${lastDate.slice(5).replace("-", "/")} · ${sets}`;
}

export async function renderWorkout() {
  const el = $("#view-workout");
  const monday = mondayOf(selectedDate);
  const from = addDaysIso(monday, -56);
  const to = addDaysIso(monday, 6);
  const [data, planData] = await Promise.all([
    api(`/api/workouts?from=${from}&to=${to}`),
    api("/api/workouts/plan"),
  ]);
  logs = data.workouts || [];
  if (planData?.plan) plan = { ...DEFAULT_WORKOUT_PLAN, ...planData.plan, extra: planData.plan.extra || {}, sets: planData.plan.sets || {} };
  draw(el, monday);
}

async function savePlan(el, monday, next, message) {
  const before = plan;
  plan = next;
  draw(el, monday);
  setSaveState(el, "저장 중입니다.");
  try {
    await apiWrite("/api/workouts/plan", "PUT", plan, { silent: true });
    setSaveState(el, message || "저장했습니다.");
  } catch (e) {
    plan = before;
    draw(el, monday);
    setSaveState(el, friendlyErrorMessage(e, "저장하지 못했습니다. 다시 시도해 주세요."));
  }
}

function fatigueHtml() {
  const rows = muscleFatigue(logs, plan, selectedDate);
  const byPart = new Map(rows.map((row) => [row.part, row]));
  const levelOf = (row) => !row || row.daysAgo == null ? "none"
    : row.fatigue >= 60 ? "high" : row.fatigue >= 30 ? "mid" : "low";
  const fillOf = (part) => {
    const row = byPart.get(part);
    const level = levelOf(row);
    if (level === "none") return 'fill="#d6d3d1" fill-opacity=".55"';
    const color = level === "high" ? "#991b1b" : level === "mid" ? "#9a3412" : "#166534";
    const opacity = (0.35 + 0.65 * Math.max(row.fatigue, 20) / 100).toFixed(2);
    return `fill="${color}" fill-opacity="${opacity}"`;
  };
  const agoOf = (row) => row.daysAgo == null ? "기록 없음"
    : row.daysAgo === 0 ? "오늘 자극" : `${row.daysAgo}일 전`;
  const labelRows = (parts) => parts.map((part) => {
    const row = byPart.get(part);
    return `<div class="workout-body-label">
      <span class="workout-body-dot ${levelOf(row)}" aria-hidden="true"></span>
      <span class="workout-body-part">${esc(part)}</span>
      <span class="workout-fatigue-pct ${levelOf(row)}">${row.fatigue}%</span>
      <span class="workout-fatigue-ago">${agoOf(row)} · 회복 ${100 - row.fatigue}%</span>
    </div>`;
  }).join("");
  // 전신 실루엣 + 부위 근육 모양. 앞면/뒷면 모두 같은 골격에 부위만 다르게 칠한다.
  const silhouette = `
    <circle cx="100" cy="34" r="22" class="workout-body-base"/>
    <path class="workout-body-base" d="M82 58 Q100 50 118 58 L128 86 L124 168 Q123 200 116 216 L84 216 Q77 200 76 168 L72 86 Z"/>
    <path class="workout-body-base" d="M70 208 L96 208 L92 398 Q91 406 82 406 Q73 406 72 398 Z"/>
    <path class="workout-body-base" d="M104 208 L130 208 L128 398 Q127 406 118 406 Q109 406 108 398 Z"/>
    <path class="workout-body-base" d="M62 82 Q40 92 30 132 L18 196 Q15 210 27 212 Q38 213 42 198 L58 140 Z"/>
    <path class="workout-body-base" d="M138 82 Q160 92 170 132 L182 196 Q185 210 173 212 Q162 213 158 198 L142 140 Z"/>`;
  const frontMuscles = `
    <ellipse cx="63" cy="94" rx="17" ry="24" transform="rotate(18 63 94)" ${fillOf("어깨")}><title>어깨 피로도 ${byPart.get("어깨").fatigue}%</title></ellipse>
    <ellipse cx="137" cy="94" rx="17" ry="24" transform="rotate(-18 137 94)" ${fillOf("어깨")}><title>어깨 피로도 ${byPart.get("어깨").fatigue}%</title></ellipse>
    <path d="M68 88 Q84 78 98 86 L98 122 Q80 128 68 116 Q62 100 68 88Z" ${fillOf("가슴")}><title>가슴 피로도 ${byPart.get("가슴").fatigue}%</title></path>
    <path d="M132 88 Q116 78 102 86 L102 122 Q120 128 132 116 Q138 100 132 88Z" ${fillOf("가슴")}><title>가슴 피로도 ${byPart.get("가슴").fatigue}%</title></path>
    <ellipse cx="45" cy="130" rx="11" ry="27" transform="rotate(14 45 130)" ${fillOf("이두")}><title>이두 피로도 ${byPart.get("이두").fatigue}%</title></ellipse>
    <ellipse cx="155" cy="130" rx="11" ry="27" transform="rotate(-14 155 130)" ${fillOf("이두")}><title>이두 피로도 ${byPart.get("이두").fatigue}%</title></ellipse>
    <ellipse cx="31" cy="182" rx="9" ry="25" transform="rotate(10 31 182)" ${fillOf("전완")}><title>전완 피로도 ${byPart.get("전완").fatigue}%</title></ellipse>
    <ellipse cx="169" cy="182" rx="9" ry="25" transform="rotate(-10 169 182)" ${fillOf("전완")}><title>전완 피로도 ${byPart.get("전완").fatigue}%</title></ellipse>
    ${[0,1,2].map((i) => `<rect x="84" y="${130 + i * 24}" width="13" height="19" rx="5" ${fillOf("복근")}><title>복근 피로도 ${byPart.get("복근").fatigue}%</title></rect><rect x="103" y="${130 + i * 24}" width="13" height="19" rx="5" ${fillOf("복근")}><title>복근 피로도 ${byPart.get("복근").fatigue}%</title></rect>`).join("")}
    <ellipse cx="82" cy="268" rx="16" ry="52" transform="rotate(4 82 268)" ${fillOf("대퇴사두")}><title>대퇴사두 피로도 ${byPart.get("대퇴사두").fatigue}%</title></ellipse>
    <ellipse cx="118" cy="268" rx="16" ry="52" transform="rotate(-4 118 268)" ${fillOf("대퇴사두")}><title>대퇴사두 피로도 ${byPart.get("대퇴사두").fatigue}%</title></ellipse>
    <ellipse cx="79" cy="356" rx="10" ry="34" ${fillOf("종아리")}><title>종아리 피로도 ${byPart.get("종아리").fatigue}%</title></ellipse>
    <ellipse cx="121" cy="356" rx="10" ry="34" ${fillOf("종아리")}><title>종아리 피로도 ${byPart.get("종아리").fatigue}%</title></ellipse>`;
  const backMuscles = `
    <path d="M74 66 Q100 54 126 66 L116 104 Q100 96 84 104 Z" ${fillOf("승모")}><title>승모 피로도 ${byPart.get("승모").fatigue}%</title></path>
    <ellipse cx="63" cy="94" rx="17" ry="24" transform="rotate(18 63 94)" ${fillOf("어깨")}><title>어깨 피로도 ${byPart.get("어깨").fatigue}%</title></ellipse>
    <ellipse cx="137" cy="94" rx="17" ry="24" transform="rotate(-18 137 94)" ${fillOf("어깨")}><title>어깨 피로도 ${byPart.get("어깨").fatigue}%</title></ellipse>
    <path d="M70 104 Q88 98 97 112 L94 176 Q76 168 68 140 Q65 118 70 104Z" ${fillOf("등")}><title>등 피로도 ${byPart.get("등").fatigue}%</title></path>
    <path d="M130 104 Q112 98 103 112 L106 176 Q124 168 132 140 Q135 118 130 104Z" ${fillOf("등")}><title>등 피로도 ${byPart.get("등").fatigue}%</title></path>
    <ellipse cx="45" cy="130" rx="11" ry="27" transform="rotate(14 45 130)" ${fillOf("삼두")}><title>삼두 피로도 ${byPart.get("삼두").fatigue}%</title></ellipse>
    <ellipse cx="155" cy="130" rx="11" ry="27" transform="rotate(-14 155 130)" ${fillOf("삼두")}><title>삼두 피로도 ${byPart.get("삼두").fatigue}%</title></ellipse>
    <ellipse cx="31" cy="182" rx="9" ry="25" transform="rotate(10 31 182)" ${fillOf("전완")}><title>전완 피로도 ${byPart.get("전완").fatigue}%</title></ellipse>
    <ellipse cx="169" cy="182" rx="9" ry="25" transform="rotate(-10 169 182)" ${fillOf("전완")}><title>전완 피로도 ${byPart.get("전완").fatigue}%</title></ellipse>
    <ellipse cx="84" cy="202" rx="17" ry="22" ${fillOf("둔근")}><title>둔근 피로도 ${byPart.get("둔근").fatigue}%</title></ellipse>
    <ellipse cx="116" cy="202" rx="17" ry="22" ${fillOf("둔근")}><title>둔근 피로도 ${byPart.get("둔근").fatigue}%</title></ellipse>
    <ellipse cx="82" cy="278" rx="15" ry="46" transform="rotate(4 82 278)" ${fillOf("햄스트링")}><title>햄스트링 피로도 ${byPart.get("햄스트링").fatigue}%</title></ellipse>
    <ellipse cx="118" cy="278" rx="15" ry="46" transform="rotate(-4 118 278)" ${fillOf("햄스트링")}><title>햄스트링 피로도 ${byPart.get("햄스트링").fatigue}%</title></ellipse>
    <ellipse cx="79" cy="356" rx="11" ry="36" ${fillOf("종아리")}><title>종아리 피로도 ${byPart.get("종아리").fatigue}%</title></ellipse>
    <ellipse cx="121" cy="356" rx="11" ry="36" ${fillOf("종아리")}><title>종아리 피로도 ${byPart.get("종아리").fatigue}%</title></ellipse>`;
  const panel = (title, muscles, parts) => `<section class="workout-body-panel" aria-label="전신 ${title} 피로도">
      <h4 class="workout-body-title">${title}</h4>
      <svg class="workout-body-svg" viewBox="0 0 200 420" role="img" aria-label="전신 ${title} 부위별 피로도 그림">
        ${silhouette}${muscles}
      </svg>
      <div class="workout-body-labels">${labelRows(parts)}</div>
    </section>`;
  return `<div class="card stack">
    <div class="workout-ex-head"><div class="workout-ex-main">
      <h3 class="card-title">부위별 피로도</h3>
      <p class="card-desc">완료한 세트의 자극 비율·실패지점 여부·횟수를 유효세트로 환산하고, 경과일에 따라 회복을 반영한 추정값입니다. 의학적 진단이 아닙니다.</p>
    </div></div>
    <div class="workout-body-grid">
      ${panel("앞면", frontMuscles, ["어깨", "가슴", "이두", "전완", "복근", "대퇴사두", "종아리"])}
      ${panel("뒷면", backMuscles, ["승모", "어깨", "등", "삼두", "전완", "둔근", "햄스트링", "종아리"])}
    </div>
    <p class="card-desc workout-fatigue-basis">산정 근거: IUSCA 근비대 포지션 스탠드(Schoenfeld et al., 2021)의 볼륨·실패지점 근접도, RP(Israetel) SFR·볼륨 랜드마크(MV·MEV·MAV·MRV), Schoenfeld 『Science and Development of Muscle Hypertrophy』의 자극 대 피로 균형, ACSM·NSCA 가이드라인의 회복 주기를 참고했습니다. 실패지점 세트는 1.25배, 회복은 약 48~72시간에 걸쳐 지수 감소로 반영합니다.</p>
  </div>`;
}

function settingsHtml() {
  const restDow = workoutRestDow(plan);
  const dowOrder = [1, 2, 3, 4, 5, 6, 0]; // 월~일
  const chips = dowOrder.map((dow) =>
    `<button type="button" class="filter-chip ${restDow === dow ? "active" : ""}"
      data-workout-rest="${dow}" aria-pressed="${restDow === dow}" title="${DOW[dow]}요일">${DOW[dow]}</button>`).join("")
    + `<button type="button" class="filter-chip workout-chip-danger ${plan.rest === false ? "active" : ""}"
      data-workout-rest="none" aria-pressed="${plan.rest === false}">휴식 없음</button>`;
  return `<div class="card workout-settings">
    <div class="workout-settings-line">
      <h3 class="card-title workout-settings-title">루틴 설정</h3>
      <span class="workout-setting-label">휴식일</span>
      <div class="workout-chips">${chips}</div>
      <div class="workout-shift">
        <button type="button" class="btn" data-workout-shift="-1">← 당기기</button>
        <button type="button" class="btn" data-workout-shift="1">밀기 →</button>
      </div>
    </div>
    <p class="card-desc workout-setting-note">${plan.rest === false
      ? "휴식이 없습니다. DAY 1~6이 6일 주기로 돌아 요일이 매주 밀립니다. 운동 순서는 DAY 1부터 DAY 6까지 그대로 유지됩니다."
      : `지금은 ${DOW[restDow]}요일이 휴식입니다. 다른 요일을 누르면 휴식일이 그 요일로 옮겨지고, “휴식 없음”을 누르면 휴식이 삭제됩니다. 운동 순서는 DAY 1부터 DAY 6까지 그대로 유지됩니다.`}</p>
  </div>`;
}

function draw(el, monday) {
  const routine = routineOf(selectedDate);
  const stats = dayStats(selectedDate);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
  const weekDone = weekDays.reduce((s, d) => s + dayStats(d).done, 0);
  const weekTotal = weekDays.reduce((s, d) => s + dayStats(d).total, 0);
  const restDow = workoutRestDow(plan);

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
        <span class="workout-day-bar">${r ? progressBar(pctDone) : ""}</span>
      </button>`;
    }).join("")}
  </div>`;

  const head = pageHead("운동", plan.rest === false
    ? "휴식 없이 DAY 1부터 DAY 6까지 순서대로 진행합니다."
    : `${DOW[restDow]}요일은 쉬는 날입니다. DAY 1부터 DAY 6까지 순서대로 진행합니다.`,
    `<div class="workout-nav">
      <button type="button" class="btn" data-workout-week="-7" aria-label="이전 주">‹</button>
      <button type="button" class="btn" data-workout-today>오늘</button>
      <button type="button" class="btn" data-workout-week="7" aria-label="다음 주">›</button>
    </div>`);

  const failureRatio = stats.done ? stats.failure / stats.done : 0;
  const summary = `<div class="grid grid-4 stack">
    <div class="card">${statBlock({ label: "선택일 진행", value: routine ? `${stats.done} / ${stats.total}세트` : "휴식",
      sub: routine ? `${fmtDate(selectedDate)} · DAY ${routine.day} ${routine.title}` : fmtDate(selectedDate),
      bar: routine ? { ratio: stats.total ? stats.done / stats.total : 0 } : null })}</div>
    <div class="card">${statBlock({ label: "선택일 볼륨", value: `${Math.round(stats.volume).toLocaleString("ko-KR")}kg`,
      sub: "완료 세트의 무게 × 횟수 합계입니다." })}</div>
    <div class="card">${statBlock({ label: "이번 주 진행", value: `${weekDone} / ${weekTotal}세트`,
      sub: plan.rest === false ? "휴식 없는 7일 기준입니다." : "휴식일을 제외한 6일 기준입니다.",
      bar: { ratio: weekTotal ? weekDone / weekTotal : 0 } })}</div>
    <div class="card">${statBlock({ label: "실패지점 비율",
      value: routine && stats.done ? `${Math.round(failureRatio * 100)}%` : "-",
      sub: routine ? `완료 ${stats.done}세트 중 ${stats.failure}세트를 실패지점까지 했습니다.` : "휴식일입니다.",
      bar: routine ? { ratio: failureRatio } : null })}</div>
  </div>`;

  let body;
  if (!routine) {
    body = `<div class="card stack"><div class="workout-rest">
      <p class="workout-rest-title">오늘은 쉬는 날입니다.</p>
      <p class="card-desc">${DOW[restDow]}요일은 휴식입니다. 위 요일을 눌러 다른 날 기록을 확인하거나 미리 볼 수 있습니다.</p>
    </div></div>`;
  } else {
    const byKey = new Map(logs.filter((l) => l.date === selectedDate)
      .map((l) => [logKey(l.date, l.exercise, l.set_no), l]));
    body = exercisesOf(routine).map((exercise) => {
      const { name, sets, target } = exercise;
      const doneCount = Array.from({ length: sets }, (_, i) =>
        byKey.get(logKey(selectedDate, name, i + 1))?.done).filter(Boolean).length;
      const prev = prevSummary(name, selectedDate);
      const rows = Array.from({ length: sets }, (_, i) => {
        const setNo = i + 1;
        const l = byKey.get(logKey(selectedDate, name, setNo)) || {};
        return `<div class="workout-set ${l.done ? "done" : ""}" data-exercise="${esc(name)}" data-set="${setNo}">
          <span class="workout-set-no">${setNo}세트</span>
          <label class="workout-field"><span>무게</span>
            <input type="number" inputmode="decimal" min="0" step="0.5" placeholder="kg"
              data-field="weight" value="${l.weight ?? ""}" aria-label="${esc(name)} ${setNo}세트 무게(kg)"></label>
          <label class="workout-field"><span>횟수</span>
            <input type="number" inputmode="numeric" min="0" step="1" placeholder="회"
              data-field="reps" value="${l.reps ?? ""}" aria-label="${esc(name)} ${setNo}세트 횟수"></label>
          <label class="workout-check ${l.to_failure ? "active" : ""}">
            <input type="checkbox" data-field="to_failure" ${l.to_failure ? "checked" : ""}>실패지점</label>
          <label class="workout-check workout-done-check ${l.done ? "active" : ""}">
            <input type="checkbox" data-field="done" ${l.done ? "checked" : ""}>완료</label>
        </div>`;
      }).join("");
      return `<div class="card stack"><div class="workout-ex-head">
          <div class="workout-ex-main">
            <h3 class="card-title">${esc(name)}${exercise.custom ? ` <span class="workout-custom-badge">추가 종목</span>` : ""}</h3>
            <p class="card-desc">${sets}세트 × ${esc(target)}회${exercise.muscles?.length ? ` · 자극 ${esc(muscleText(exercise.muscles))}` : ""}${prev ? ` · ${esc(prev)}` : ""}</p>
          </div>
          <span class="workout-ex-count">${doneCount}/${sets}</span>
          <span class="workout-set-stepper" role="group" aria-label="${esc(name)} 세트 수 조정">
            <button type="button" class="btn" data-workout-set-delta="-1" data-exercise="${esc(name)}"
              aria-label="${esc(name)} 세트 줄이기${sets === 1 ? " (종목 삭제)" : ""}">−</button>
            <span class="workout-set-stepper-value">${sets}세트</span>
            <button type="button" class="btn" data-workout-set-delta="1" data-exercise="${esc(name)}"
              aria-label="${esc(name)} 세트 늘리기" ${sets >= 10 ? "disabled" : ""}>+</button>
          </span>
          ${exercise.custom ? `<button type="button" class="btn btn-danger workout-ex-delete"
            data-workout-delete-exercise="${esc(name)}">삭제</button>` : ""}
        </div>
        <div class="workout-sets">${rows}</div></div>`;
    }).join("")
    + `<div class="stack"><button type="button" class="btn workout-add-exercise"
        data-workout-add-exercise>+ DAY ${routine.day}에 종목 추가</button></div>`;
  }

  el.innerHTML = `${head}${settingsHtml()}${weekStrip}${summary}${fatigueHtml()}
    <p class="workout-save-state" data-workout-state aria-live="polite"></p>${body}`;
  bind(el, monday);
}

function setSaveState(el, text) {
  const s = el.querySelector("[data-workout-state]");
  if (s) s.textContent = text;
}

function bind(el, monday) {
  el.querySelectorAll("[data-workout-date]").forEach((b) =>
    b.addEventListener("click", () => { selectedDate = b.dataset.workoutDate; draw(el, mondayOf(selectedDate)); }));
  el.querySelectorAll("[data-workout-week]").forEach((b) =>
    b.addEventListener("click", async () => {
      selectedDate = addDaysIso(selectedDate, Number(b.dataset.workoutWeek));
      await renderWorkout();
    }));
  el.querySelector("[data-workout-today]")?.addEventListener("click", async () => {
    selectedDate = todayIso();
    await renderWorkout();
  });

  // 휴식일 수정·삭제
  el.querySelectorAll("[data-workout-rest]").forEach((b) =>
    b.addEventListener("click", () => {
      const value = b.dataset.workoutRest;
      if (value === "none") {
        if (plan.rest === false) return;
        savePlan(el, monday, { ...plan, rest: false }, "휴식을 삭제했습니다.");
        return;
      }
      const targetDow = Number(value);
      const currentDow = workoutRestDow(plan);
      if (currentDow === targetDow) return;
      // 휴식일이 목표 요일에 오도록 전체 순서를 가장 가까운 방향으로 이동
      let delta = mod(targetDow - mod(1 + (Number(plan.offset) || 0), 7), 7);
      if (delta > 3) delta -= 7;
      savePlan(el, monday,
        { ...plan, rest: true, offset: (Number(plan.offset) || 0) + delta },
        `휴식일을 ${DOW[targetDow]}요일로 바꿨습니다.`);
    }));

  // 순서 밀기/당기기 (운동 순서는 유지, 할당만 하루 이동)
  el.querySelectorAll("[data-workout-shift]").forEach((b) =>
    b.addEventListener("click", () => {
      const delta = Number(b.dataset.workoutShift);
      savePlan(el, monday,
        { ...plan, offset: (Number(plan.offset) || 0) + delta },
        delta > 0 ? "순서를 하루 밀었습니다." : "순서를 하루 당겼습니다.");
    }));

  // 종목별 세트 수 줄이기/늘리기 (1세트에서 줄이면 종목 삭제)
  el.querySelectorAll("[data-workout-set-delta]").forEach((b) =>
    b.addEventListener("click", async () => {
      const routine = routineOf(selectedDate);
      if (!routine) return;
      const name = b.dataset.exercise;
      const delta = Number(b.dataset.workoutSetDelta);
      const current = exercisesOf(routine).find((e) => e.name === name);
      if (!current) return;
      const nextSets = current.sets + delta;
      if (nextSets > 10) return;
      if (nextSets <= 0) {
        const ok = await showConfirm(`“${name}” 종목을 DAY ${routine.day}에서 삭제할까요? 이미 기록한 세트 기록은 그대로 남습니다.`);
        if (!ok) return;
      }
      if (current.custom) {
        const extra = { ...(plan.extra || {}) };
        extra[routine.day] = (extra[routine.day] || [])
          .map((e) => e.name === name ? { ...e, sets: nextSets } : e)
          .filter((e) => e.sets > 0);
        savePlan(el, monday, { ...plan, extra },
          nextSets <= 0 ? `“${name}” 종목을 삭제했습니다.` : `“${name}”을 ${nextSets}세트로 바꿨습니다.`);
      } else {
        const sets = { ...(plan.sets || {}) };
        sets[routine.day] = { ...(sets[routine.day] || {}), [name]: Math.max(0, nextSets) };
        savePlan(el, monday, { ...plan, sets },
          nextSets <= 0 ? `“${name}” 종목을 삭제했습니다.` : `“${name}”을 ${nextSets}세트로 바꿨습니다.`);
      }
    }));

  // 종목 추가 (기본 운동 DB 검색 포함)
  el.querySelector("[data-workout-add-exercise]")?.addEventListener("click", async () => {
    const routine = routineOf(selectedDate);
    if (!routine) return;
    let catalog = [];
    let rawNames = [];
    try {
      const [a, b] = await Promise.all([
        fetch("/data/default_exercises.json").then((r) => r.json()),
        fetch("/data/raw_scraped_exercises.json").then((r) => r.json()),
      ]);
      catalog = Array.isArray(a) ? a : [];
      rawNames = Array.isArray(b) ? b : [];
    } catch { /* DB 로딩 실패 시 직접 입력만 허용 */ }
    const BODY_PART_KO = { chest: "가슴", back: "등", legs: "대퇴사두", shoulders: "어깨",
      biceps: "이두", triceps: "삼두", core: "복근", forearms: "전완",
      fullBody: "등", cardio: "복근", stretching: "복근", other: "복근" };
    let pickedMuscles = null;
    openGenericModal({
      title: `DAY ${routine.day} 종목 추가`,
      bodyHtml: `
        <label class="field"><span>기본 운동 DB 검색 (기본 ${catalog.length}종 · 수집 ${rawNames.length}종)</span>
          <input id="wo-ex-search" type="search" placeholder="운동 이름을 검색해 주세요."></label>
        <div id="wo-ex-results" class="workout-catalog-results"></div>
        <label class="field"><span>운동 이름</span>
          <input id="wo-ex-name" type="text" maxlength="80" placeholder="예: 인클라인 덤벨 플라이"></label>
        <div class="field-row">
          <label class="field"><span>세트 수</span>
            <input id="wo-ex-sets" type="number" inputmode="numeric" min="1" max="10" value="3"></label>
          <label class="field"><span>목표 횟수</span>
            <input id="wo-ex-target" type="text" maxlength="20" value="10~12"></label>
        </div>
        <p class="muted" style="font-size:13px">추가한 종목은 DAY ${routine.day}이 돌아올 때마다 함께 표시됩니다. DB에서 고른 종목은 부위 자극 비율도 함께 저장됩니다.</p>`,
      onOpen: () => {
        const search = $("#wo-ex-search");
        const results = $("#wo-ex-results");
        const renderResults = () => {
          const q = search.value.trim().toLowerCase();
          if (!q) { results.innerHTML = ""; return; }
          const hits = catalog.filter((item) =>
            [item.names?.ko, item.names?.en].some((n) => n?.toLowerCase().includes(q))).slice(0, 8);
          const rawHits = rawNames.filter((n) => n.toLowerCase().includes(q)
            && !hits.some((h) => h.names?.ko === n)).slice(0, 4);
          results.innerHTML = hits.map((item) =>
            `<button type="button" class="workout-catalog-item" data-catalog-code="${esc(item.code)}">
              <span>${esc(item.names?.ko || item.code)}</span>
              <span class="muted">${esc(BODY_PART_KO[item.bodyPart] || item.bodyPart || "")} · ${esc(item.desc?.ko || "")}</span>
            </button>`).join("")
            + rawHits.map((n) =>
            `<button type="button" class="workout-catalog-item" data-raw-name="${esc(n)}"><span>${esc(n)}</span></button>`).join("")
            || `<p class="muted" style="font-size:13px">검색 결과가 없습니다. 아래에 직접 입력해 주세요.</p>`;
          results.querySelectorAll("[data-catalog-code]").forEach((btn) =>
            btn.addEventListener("click", () => {
              const item = catalog.find((c) => c.code === btn.dataset.catalogCode);
              if (!item) return;
              $("#wo-ex-name").value = item.names?.ko || item.code;
              const part = BODY_PART_KO[item.bodyPart];
              pickedMuscles = part ? [[part, 100]] : null;
              results.innerHTML = `<p class="muted" style="font-size:13px">선택했습니다: ${esc(item.names?.ko || "")}${part ? ` · 자극 ${esc(part)} 100%` : ""}</p>`;
            }));
          results.querySelectorAll("[data-raw-name]").forEach((btn) =>
            btn.addEventListener("click", () => {
              $("#wo-ex-name").value = btn.dataset.rawName;
              pickedMuscles = null;
              results.innerHTML = "";
            }));
        };
        search.addEventListener("input", renderResults);
      },
      onSave: async () => {
        const name = $("#wo-ex-name").value.trim();
        const sets = Number($("#wo-ex-sets").value);
        const target = $("#wo-ex-target").value.trim() || "10~12";
        if (!name) throw new Error("운동 이름을 입력해 주세요.");
        if (!Number.isInteger(sets) || sets < 1 || sets > 10) {
          throw new Error("세트 수는 1부터 10 사이로 입력해 주세요.");
        }
        if (exercisesOf(routine).some((e) => e.name === name)) {
          throw new Error("이미 DAY " + routine.day + "에 있는 종목입니다.");
        }
        const extra = { ...(plan.extra || {}) };
        extra[routine.day] = [...(extra[routine.day] || []),
          { name, sets, target, ...(pickedMuscles ? { muscles: pickedMuscles } : {}) }];
        await savePlan(el, monday, { ...plan, extra }, `“${name}” 종목을 추가했습니다.`);
      },
    });
  });

  // 추가 종목 삭제
  el.querySelectorAll("[data-workout-delete-exercise]").forEach((b) =>
    b.addEventListener("click", async () => {
      const routine = routineOf(selectedDate);
      const name = b.dataset.workoutDeleteExercise;
      if (!routine) return;
      const ok = await showConfirm(`“${name}” 종목을 DAY ${routine.day}에서 삭제할까요? 이미 기록한 세트 기록은 그대로 남습니다.`);
      if (!ok) return;
      const extra = { ...(plan.extra || {}) };
      extra[routine.day] = (extra[routine.day] || []).filter((e) => e.name !== name);
      savePlan(el, monday, { ...plan, extra }, `“${name}” 종목을 삭제했습니다.`);
    }));

  el.querySelectorAll(".workout-set").forEach((row) => {
    const exercise = row.dataset.exercise;
    const setNo = Number(row.dataset.set);
    const collect = () => {
      const num = (f) => {
        const v = row.querySelector(`[data-field="${f}"]`).value.trim();
        return v === "" ? null : Number(v);
      };
      return {
        date: selectedDate, exercise, set_no: setNo,
        weight: num("weight"), reps: num("reps"),
        to_failure: row.querySelector('[data-field="to_failure"]').checked ? 1 : 0,
        done: row.querySelector('[data-field="done"]').checked ? 1 : 0,
      };
    };
    const save = async () => {
      const payload = collect();
      const key = logKey(payload.date, payload.exercise, payload.set_no);
      const idx = logs.findIndex((l) => logKey(l.date, l.exercise, l.set_no) === key);
      const before = idx >= 0 ? logs[idx] : null;
      if (idx >= 0) logs[idx] = { ...logs[idx], ...payload };
      else logs.push({ ...payload });
      row.classList.toggle("done", !!payload.done);
      row.querySelector(".workout-done-check")?.classList.toggle("active", !!payload.done);
      row.querySelector(".workout-check:not(.workout-done-check)")?.classList.toggle("active", !!payload.to_failure);
      setSaveState(el, "저장 중입니다.");
      try {
        await apiWrite("/api/workouts", "PUT", payload, { silent: true });
        setSaveState(el, "저장했습니다.");
        refreshSummary(el, monday);
      } catch (e) {
        if (before) logs[idx] = before;
        else logs = logs.filter((l) => logKey(l.date, l.exercise, l.set_no) !== key);
        setSaveState(el, friendlyErrorMessage(e, "저장하지 못했습니다. 다시 시도해 주세요."));
        draw(el, monday);
      }
    };
    row.querySelectorAll("input").forEach((input) => {
      input.addEventListener("change", save);
      if (input.type === "number") {
        input.addEventListener("input", () => {
          const key = logKey(selectedDate, exercise, setNo);
          clearTimeout(saveTimers.get(key));
          saveTimers.set(key, setTimeout(save, 700));
        });
      }
    });
  });
}

function refreshSummary(el, monday) {
  const active = document.activeElement;
  const activeKey = active?.closest?.(".workout-set")
    ? `${active.closest(".workout-set").dataset.exercise}|${active.closest(".workout-set").dataset.set}|${active.dataset.field}`
    : null;
  const scrollY = window.scrollY;
  draw(el, monday);
  window.scrollTo({ top: scrollY });
  if (activeKey) {
    const [exercise, setNo, field] = activeKey.split("|");
    const input = el.querySelector(
      `.workout-set[data-exercise="${CSS.escape(exercise)}"][data-set="${setNo}"] [data-field="${field}"]`);
    input?.focus({ preventScroll: true });
  }
  setSaveState(el, "저장했습니다.");
}
