// 운동 루틴 체크 — 월요일 휴식, 화~일 DAY 1~6 할당, 세트별 무게·횟수·실패지점 기록
import { $, $$, api, apiWrite, esc, iso, todayIso, addDaysIso, DOW, friendlyErrorMessage } from "../core.js";
import { pageHead, progressBar, statBlock } from "../components.js";

// 요일 인덱스(0=일 … 6=토) → 루틴. 월요일(1)은 휴식.
export const WORKOUT_ROUTINE = {
  2: { day: 1, title: "푸시", sub: "가슴·어깨·삼두", exercises: [
    ["바벨 벤치프레스", 4, "6~8"], ["인클라인 덤벨 프레스", 3, "8~10"],
    ["시티드 숄더 프레스", 3, "8~10"], ["덤벨 레터럴 레이즈", 3, "12~15"],
    ["케이블 체스트 플라이", 3, "12~15"], ["트라이셉스 푸시다운", 3, "10~12"],
    ["오버헤드 트라이셉스 익스텐션", 3, "10~12"],
  ] },
  3: { day: 2, title: "풀", sub: "등·이두", exercises: [
    ["풀업", 4, "6~10"], ["바벨 로우", 4, "8~10"], ["랫 풀다운", 3, "10~12"],
    ["시티드 케이블 로우", 3, "10~12"], ["페이스 풀", 3, "12~15"],
    ["덤벨 컬", 3, "10~12"], ["해머 컬", 3, "10~12"],
  ] },
  4: { day: 3, title: "하체", sub: "", exercises: [
    ["바벨 스쿼트", 4, "6~8"], ["루마니안 데드리프트", 3, "8~10"],
    ["레그 프레스", 3, "10~12"], ["워킹 런지", 3, "한쪽 10"],
    ["레그 익스텐션", 3, "12~15"], ["레그 컬", 3, "12~15"],
    ["스탠딩 카프 레이즈", 4, "12~15"],
  ] },
  5: { day: 4, title: "푸시", sub: "가슴·어깨·삼두", exercises: [
    ["인클라인 바벨 프레스", 4, "6~8"], ["머신 체스트 프레스", 3, "8~10"],
    ["아놀드 프레스", 3, "8~10"], ["케이블 레터럴 레이즈", 3, "12~15"],
    ["펙덱 플라이", 3, "12~15"], ["클로즈그립 벤치프레스", 3, "8~10"],
    ["로프 트라이셉스 푸시다운", 3, "10~12"],
  ] },
  6: { day: 5, title: "풀", sub: "등·이두", exercises: [
    ["데드리프트", 4, "5~6"], ["체스트 서포티드 로우", 3, "8~10"],
    ["클로즈그립 랫 풀다운", 3, "10~12"], ["스트레이트 암 풀다운", 3, "12~15"],
    ["리어 델트 플라이", 3, "12~15"], ["이지바 컬", 3, "8~10"],
    ["프리처 컬", 3, "10~12"],
  ] },
  0: { day: 6, title: "하체·복근", sub: "", exercises: [
    ["프론트 스쿼트", 4, "6~8"], ["불가리안 스플릿 스쿼트", 3, "한쪽 8~10"],
    ["힙 스러스트", 3, "8~12"], ["레그 익스텐션", 3, "12~15"],
    ["시티드 레그 컬", 3, "12~15"], ["행잉 레그 레이즈", 3, "12~15"],
    ["케이블 크런치", 3, "12~15"],
  ] },
};

let selectedDate = todayIso();
let logs = []; // 조회 범위(선택 주 + 이전 8주) 전체 기록
const saveTimers = new Map();

const dowOf = (dateIso) => new Date(dateIso + "T00:00:00").getDay();
// 해당 날짜가 속한 주의 월요일
const mondayOf = (dateIso) => {
  const d = new Date(dateIso + "T00:00:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return iso(d);
};
const routineOf = (dateIso) => WORKOUT_ROUTINE[dowOf(dateIso)] || null;
const totalSetsOf = (routine) => routine.exercises.reduce((s, e) => s + e[1], 0);
const logKey = (date, exercise, setNo) => `${date}|${exercise}|${setNo}`;
const fmtDate = (dateIso) => {
  const d = new Date(dateIso + "T00:00:00");
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${DOW[d.getDay()]}요일`;
};

function dayStats(dateIso) {
  const routine = routineOf(dateIso);
  if (!routine) return { done: 0, total: 0, volume: 0 };
  const rows = logs.filter((l) => l.date === dateIso && l.done);
  return {
    done: rows.length,
    total: totalSetsOf(routine),
    volume: rows.reduce((s, l) => s + (Number(l.weight) || 0) * (Number(l.reps) || 0), 0),
  };
}

// 같은 운동의 직전 기록(선택일 이전 가장 최근 날짜) 요약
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
  const data = await api(`/api/workouts?from=${from}&to=${to}`);
  logs = data.workouts || [];
  draw(el, monday);
}

function draw(el, monday) {
  const routine = routineOf(selectedDate);
  const stats = dayStats(selectedDate);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
  const weekDone = weekDays.reduce((s, d) => s + dayStats(d).done, 0);
  const weekTotal = weekDays.reduce((s, d) => s + dayStats(d).total, 0);

  const weekStrip = `<div class="workout-week" role="tablist" aria-label="요일 선택">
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

  const head = pageHead("운동", "월요일은 쉬는 날입니다. 화요일부터 일요일까지 DAY 1~6 순서로 진행합니다.",
    `<div class="workout-nav">
      <button type="button" class="btn" data-workout-week="-7" aria-label="이전 주">‹</button>
      <button type="button" class="btn" data-workout-today>오늘</button>
      <button type="button" class="btn" data-workout-week="7" aria-label="다음 주">›</button>
    </div>`);

  const summary = `<div class="grid grid-3 stack">
    <div class="card">${statBlock({ label: "오늘 진행", value: routine ? `${stats.done} / ${stats.total}세트` : "휴식",
      sub: routine ? `${fmtDate(selectedDate)} · DAY ${routine.day} ${routine.title}` : fmtDate(selectedDate),
      bar: routine ? { ratio: stats.total ? stats.done / stats.total : 0 } : null })}</div>
    <div class="card">${statBlock({ label: "오늘 볼륨", value: `${Math.round(stats.volume).toLocaleString("ko-KR")}kg`,
      sub: "완료 세트의 무게 × 횟수 합계입니다." })}</div>
    <div class="card">${statBlock({ label: "이번 주 진행", value: `${weekDone} / ${weekTotal}세트`,
      sub: "월요일 휴식을 제외한 6일 기준입니다.",
      bar: { ratio: weekTotal ? weekDone / weekTotal : 0 } })}</div>
  </div>`;

  let body;
  if (!routine) {
    body = `<div class="card stack"><div class="workout-rest">
      <p class="workout-rest-title">오늘은 쉬는 날입니다.</p>
      <p class="card-desc">월요일은 휴식입니다. 위 요일을 눌러 다른 날 기록을 확인하거나 미리 볼 수 있습니다.</p>
    </div></div>`;
  } else {
    const byKey = new Map(logs.filter((l) => l.date === selectedDate)
      .map((l) => [logKey(l.date, l.exercise, l.set_no), l]));
    body = routine.exercises.map(([name, sets, target]) => {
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
            <h3 class="card-title">${esc(name)}</h3>
            <p class="card-desc">${sets}세트 × ${esc(target)}회${prev ? ` · ${esc(prev)}` : ""}</p>
          </div>
          <span class="workout-ex-count">${doneCount}/${sets}</span>
        </div>
        <div class="workout-sets">${rows}</div></div>`;
    }).join("");
  }

  el.innerHTML = `${head}${weekStrip}${summary}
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
      // 낙관적 반영: 로컬 기록 먼저 갱신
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
        // 진행률·볼륨·요일 바 갱신 (입력 포커스 유지 위해 전체 재렌더는 하지 않음)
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

// 저장 후 요약 카드·요일 바만 다시 그린다 (입력 중 포커스 보존)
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
