// 일정 · 월간 달력 · 중요도×집중 칸반 · 일정 편집 모달 · 일정 통계
import {
  $, $$, api, apiWrite, esc, iso, todayIso, addDaysIso, dayDiff,
  DOW, NOTION_TAG_FG, bindSearchInput, getCurrentView, showView,
  PAGE_SIZE, pagerHtml, bindPager, clampPage, listCountHtml,
  updateSettingsCache, friendlyErrorMessage,
} from "../core.js";
import {
  card, statCard, donutChart, bindTips, tipAttr, skeletonRows,
  startPointerDrag, isDragClickSuppressed, showAlert, showConfirm, flashAndFocus,
} from "../ui.js";
import { pageHead, filterChips } from "../components.js";

const EVENT_CATEGORIES = [
  "데이트", "회사", "약속", "시험", "교회", "일정", "가족", "마라톤", "생일",
  "구독", "여행", "카드값", "러닝", "예약", "리마인드", "기록", "할일",
  "일일회고", "회의록", "독서", "운동", "병원", "경조사", "맛집", "채용마감",
  "취업", "마감", "만남", "공휴일",
];

const CATEGORY_NOTION_COLOR = {
  "데이트": "pink", "회사": "blue", "약속": "yellow", "시험": "red",
  "교회": "orange-deep", "일정": "green", "가족": "purple", "마라톤": "indigo",
  "생일": "mint", "구독": "orange", "여행": "violet", "카드값": "crimson",
  "러닝": "slate", "예약": "brown", "리마인드": "rose", "기록": "lavender",
  "할일": "magenta", "일일회고": "steel", "회의록": "graphite", "독서": "olive",
  "운동": "lime", "병원": "cyan", "경조사": "peach", "맛집": "coral",
  "채용마감": "gold", "취업": "teal", "마감": "scarlet", "만남": "sky",
  "대회": "flame", "기타": "gray", "기본": "default", "공휴일": "holiday",
};

const PRIORITIES = ["중요도1", "중요도2", "기록"];
const PRI_COLOR = {
  "중요도1": "var(--pri1)",
  "중요도2": "var(--pri2)",
  "기록": "var(--pri3)",
  "없음": "var(--pri0)",
};

const tagClass = (c) => "tag-" + (CATEGORY_NOTION_COLOR[c] || "default");
const catColor = (c) => NOTION_TAG_FG[CATEGORY_NOTION_COLOR[c] || "default"];
const evStart = (e) => String(e.date).slice(0, 10);
const evEnd = (e) => String(e.end_date || e.date).slice(0, 10);
const evTime = (e) => (String(e.date).match(/T(\d{2}:\d{2})/) || [])[1] || null;
const evPriority = (e) => (PRIORITIES.includes(e.priority) ? e.priority : "없음");
const evFocus = (e) => (e.focus === "집중" ? "집중" : "여유");

const EVENTS_BY_ID = new Map();
// 같은 일정의 모든 객체 사본(달력·오늘 카드·다가오는 일정·칸반·검색)을 추적해
// 완료 토글 시 전부 같은 상태로 맞춘다
const EVENT_COPIES = new Map();
const MAX_CACHED_EVENTS = 2500;
function registerEvent(e) {
  if (!e || e.id == null) return e;
  if (!EVENTS_BY_ID.has(e.id) && EVENTS_BY_ID.size >= MAX_CACHED_EVENTS) {
    const oldest = EVENTS_BY_ID.keys().next().value;
    if (oldest !== undefined) {
      EVENTS_BY_ID.delete(oldest);
      EVENT_COPIES.delete(oldest);
    }
  }
  EVENTS_BY_ID.set(e.id, e);
  let set = EVENT_COPIES.get(e.id);
  if (!set) { set = new Set(); EVENT_COPIES.set(e.id, set); }
  if (set.size > 16) {
    const first = set.values().next().value;
    if (first !== undefined) set.delete(first);
  }
  set.add(e);
  return e;
}
let calViewMode = (() => {
  try { return localStorage.getItem("kdj-cal-view") || "calendar"; } catch { return "calendar"; }
})();
let kbRange = "upcoming";
let kbEvents = null;
let calQuery = "";
let delegationBound = false;

function priorityBadges(e) {
  let out = "";
  if (e.priority) out += `<span class="badge badge-pri-${esc(e.priority)}">${esc(e.priority)}</span>`;
  if (evFocus(e) === "집중") out += '<span class="badge tag-red">집중</span>';
  return out;
}

export function eventItem(e) {
  registerEvent(e);
  const time = evTime(e);
  const endTime = e.end_date ? (String(e.end_date).match(/T(\d{2}:\d{2})/) || [])[1] : null;
  const range = evEnd(e) !== evStart(e) ? `${evStart(e)} ~ ${evEnd(e)}` : evStart(e);
  const timeLabel = time ? time + (endTime && endTime !== time ? `~${endTime}` : "") : "";
  return `<div class="event-item ${e.done ? "done" : ""}" data-event-id="${e.id}" title="클릭해서 수정">
    <input type="checkbox" class="event-check" data-check-id="${e.id}" ${e.done ? "checked" : ""} title="완료">
    <span class="event-bar" style="background:${e.priority ? PRI_COLOR[e.priority] : catColor(e.category)}"></span>
    <div class="event-main">
      <div class="event-title">${esc(e.title)}</div>
      <div class="event-meta">${range}${timeLabel ? " · " + timeLabel : ""}${e.category ? " · " + esc(e.category) : ""}</div>
    </div>
    ${priorityBadges(e)}
    ${e.category ? `<span class="badge ${tagClass(e.category)}">${esc(e.category)}</span>` : ""}
  </div>`;
}

// ---------- 일정 편집 모달 ----------
function ensureEventModal() {
  if ($("#event-modal")) return;
  const wrap = document.createElement("div");
  wrap.id = "event-modal";
  wrap.className = "modal-backdrop hidden";
  wrap.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="ev-modal-title">
      <div class="modal-head"><div class="modal-grab"></div><div class="modal-head-row">
        <h3 class="modal-title" id="ev-modal-title">일정 수정</h3>
        <button type="button" class="btn info-modal-x" id="ev-x" aria-label="닫기">✕</button>
      </div></div>
      <label class="field"><span>제목</span><input id="ev-title" type="text"></label>
      <label class="field"><span>유형</span><select id="ev-category"></select></label>
      <div class="field-row">
        <label class="field"><span>중요도</span><select id="ev-priority">
          <option value="">없음</option>
          <option value="중요도1">🔴 중요도1</option>
          <option value="중요도2">🟠 중요도2</option>
          <option value="기록">🟡 기록</option>
        </select></label>
        <label class="field"><span>집중</span><select id="ev-focus">
          <option value="여유">여유</option>
          <option value="집중">집중</option>
        </select></label>
      </div>
      <div class="field-row" style="gap:24px">
        <label class="field field-check"><input id="ev-allday" type="checkbox"><span>종일</span></label>
        <label class="field field-check"><input id="ev-done" type="checkbox"><span>완료</span></label>
      </div>
      <div class="field-row">
        <label class="field"><span>시작 날짜</span><input id="ev-date" type="date"></label>
        <label class="field" id="ev-time-wrap"><span>시작 시간</span><input id="ev-time" type="time"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>종료 날짜</span><input id="ev-end-date" type="date"></label>
        <label class="field" id="ev-end-time-wrap"><span>종료 시간</span><input id="ev-end-time" type="time"></label>
      </div>
      <p class="modal-msg" id="ev-msg"></p>
      <div class="modal-actions">
        <button class="btn btn-danger" id="ev-delete">삭제</button>
        <span style="flex:1"></span>
        <a class="btn hidden" id="ev-ext" target="_blank" rel="noopener noreferrer">원본 열기</a>
        <button class="btn" id="ev-cancel">취소</button>
        <button class="btn btn-primary" id="ev-save">저장</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const syncAllday = () => {
    const allday = $("#ev-allday").checked;
    $("#ev-time-wrap").classList.toggle("hidden", allday);
    $("#ev-end-time-wrap").classList.toggle("hidden", allday);
  };
  $("#ev-allday").addEventListener("change", syncAllday);
  wrap._syncAllday = syncAllday;
  $("#ev-x").addEventListener("click", closeEventModal);
  $("#ev-cancel").addEventListener("click", closeEventModal);
  wrap.addEventListener("click", (e) => { if (e.target === wrap) closeEventModal(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || wrap.classList.contains("hidden")) return;
    if (!$("#app-dialog")?.classList.contains("hidden")) return;
    closeEventModal();
  });
}

let eventModalPrevFocus = null;
function closeEventModal({ savedId = null } = {}) {
  $("#event-modal")?.classList.add("hidden");
  const prev = eventModalPrevFocus;
  eventModalPrevFocus = null;
  if (savedId != null) {
    const view = $("#view-calendar");
    const target = view?.querySelector(
      `.event-item[data-event-id="${savedId}"], .kb-card[data-kb="${savedId}"], .cal-chip[data-chip="${savedId}"]`);
    if (target && flashAndFocus(target, { scroll: false })) return;
  }
  if (prev?.isConnected && typeof prev.focus === "function") {
    try { prev.focus({ preventScroll: true }); } catch {}
  }
}

function openEventEditor(ev, defaultDate) {
  ensureEventModal();
  const prev = document.activeElement;
  eventModalPrevFocus = (prev && prev !== document.body && typeof prev.focus === "function") ? prev : null;
  const wrap = $("#event-modal");
  const isNew = !ev;
  $("#ev-modal-title").textContent = isNew ? "일정 추가" : "일정 수정";
  $("#ev-msg").textContent = "";
  $("#ev-title").value = ev?.title || "";
  const sel = $("#ev-category");
  const cats = [...EVENT_CATEGORIES];
  if (ev?.category && !cats.includes(ev.category)) cats.unshift(ev.category);
  sel.innerHTML = '<option value="">(유형 없음)</option>' +
    cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  sel.value = ev?.category || "";
  $("#ev-priority").value = ev?.priority || "";
  $("#ev-focus").value = evFocus(ev || {});
  const startDate = ev ? evStart(ev) : (defaultDate || todayIso());
  const startTime = ev ? evTime(ev) : null;
  const endDate = ev ? evEnd(ev) : startDate;
  const endTime = ev?.end_date ? (String(ev.end_date).match(/T(\d{2}:\d{2})/) || [])[1] || null : null;
  $("#ev-date").value = startDate;
  $("#ev-time").value = startTime || "";
  $("#ev-end-date").value = endDate;
  $("#ev-end-time").value = endTime || "";
  $("#ev-allday").checked = !startTime;
  $("#ev-done").checked = !!ev?.done;
  wrap._syncAllday();
  const delBtn = $("#ev-delete");
  const saveBtn = $("#ev-save");
  delBtn.classList.toggle("hidden", isNew);
  saveBtn.disabled = false;
  delBtn.disabled = false;
  const ext = $("#ev-ext");
  if (ev?.notion_url && /^https?:\/\//i.test(ev.notion_url)) {
    ext.href = ev.notion_url;
    ext.classList.remove("hidden");
  } else {
    ext.classList.add("hidden");
  }

  let submitting = false;
  saveBtn.onclick = async () => {
    if (submitting) return;
    const title = $("#ev-title").value.trim();
    const date = $("#ev-date").value;
    const endDateV = $("#ev-end-date").value;
    const allday = $("#ev-allday").checked;
    const time = $("#ev-time").value;
    const endTimeV = $("#ev-end-time").value;
    const msg = $("#ev-msg");
    if (!title) { msg.textContent = "제목을 입력해주세요."; return; }
    if (!date) { msg.textContent = "시작 날짜를 입력해주세요."; return; }
    if (!allday && !time) { msg.textContent = "시작 시간을 입력하거나 종일을 선택해주세요."; return; }
    const body = {
      title,
      category: sel.value || null,
      priority: $("#ev-priority").value || null,
      focus: $("#ev-focus").value || null,
      done: $("#ev-done").checked,
      date: allday ? date : `${date}T${time}`,
      end_date: null,
    };
    if (endDateV && (endDateV !== date || (!allday && endTimeV))) {
      body.end_date = allday ? endDateV : `${endDateV}T${endTimeV || time}`;
    } else if (!allday && endTimeV) {
      body.end_date = `${date}T${endTimeV}`;
    }
    submitting = true;
    saveBtn.disabled = true;
    delBtn.disabled = true;
    // 낙관적 업데이트: 모달을 바로 닫고 화면 먼저 반영, 저장은 백그라운드
    if (isNew) {
      const temp = { id: -Date.now(), notion_url: null, version: 1, ...body, done: body.done ? 1 : 0 };
      insertEventLocal(temp);
      paintAllEventViews();
      closeEventModal({ savedId: temp.id });
      apiWrite("/api/events", "POST", body, { silent: true }).then((r) => {
        if (r?.id) {
          const tempId = temp.id;
          const copies = EVENT_COPIES.get(tempId);
          EVENT_COPIES.delete(tempId);
          EVENTS_BY_ID.delete(tempId);
          const nextVer = r.version ?? 1;
          for (const c of copies || [temp]) { c.id = r.id; c.version = nextVer; }
          EVENT_COPIES.set(r.id, copies || new Set([temp]));
          EVENTS_BY_ID.set(r.id, temp);
          document.querySelectorAll(`[data-check-id="${tempId}"]`)
            .forEach((b) => { b.dataset.checkId = r.id; });
          document.querySelectorAll(`[data-event-id="${tempId}"]`)
            .forEach((b) => { b.dataset.eventId = r.id; });
          document.querySelectorAll(`[data-kb="${tempId}"]`)
            .forEach((b) => { b.dataset.kb = r.id; });
          document.querySelectorAll(`[data-chip="${tempId}"]`)
            .forEach((b) => { b.dataset.chip = r.id; });
        }
      }).catch((e) => {
        removeEventLocal(temp.id);
        paintAllEventViews();
        showAlert("일정 저장 실패: " + friendlyErrorMessage(e));
      });
    } else {
      const prev = {};
      for (const k of Object.keys(body)) prev[k] = ev[k];
      prev.done = ev.done;
      mutateEventCopies(ev.id, { ...body, done: body.done ? 1 : 0 });
      paintAllEventViews();
      closeEventModal({ savedId: ev.id });
      apiWrite(`/api/events/${ev.id}`, "PUT",
        { ...body, ...(ev.version != null ? { expected_version: ev.version } : {}) }, { silent: true })
        .then((r) => { if (r?.version != null) mutateEventCopies(ev.id, { version: r.version }); })
        .catch((e) => {
        mutateEventCopies(ev.id, prev);
        paintAllEventViews();
        showAlert("일정 저장 실패: " + friendlyErrorMessage(e));
      });
    }
  };

  delBtn.onclick = async () => {
    if (submitting) return;
    if (!await showConfirm(`"${ev.title}" 일정을 삭제할까요?`, { okLabel: "삭제", danger: true })) return;
    submitting = true;
    saveBtn.disabled = true;
    delBtn.disabled = true;
    closeEventModal();
    const snapshot = { ...ev };
    removeEventLocal(ev.id);
    paintAllEventViews();
    apiWrite(`/api/events/${ev.id}`, "DELETE", null, { silent: true }).catch((e) => {
      insertEventLocal(snapshot);
      paintAllEventViews();
      showAlert("일정 삭제 실패: " + friendlyErrorMessage(e));
    });
  };

  wrap.classList.remove("hidden");
  const isTouch = typeof matchMedia === "function" && !matchMedia("(pointer: fine)").matches;
  (isTouch ? $("#ev-x") : $("#ev-title"))?.focus({ preventScroll: true });
}

// 같은 일정이 오늘 카드·다가오는 일정·달력 칩·칸반·검색 결과에 동시에 떠 있을 수 있어
// 완료 토글 시 화면의 모든 사본을 같은 상태로 맞춘다 (PC·모바일 공통 코드)
function syncEventDone(id, done) {
  for (const copy of EVENT_COPIES.get(id) || []) copy.done = done ? 1 : 0;
  const kb = kbEvents?.find((e) => e.id === id);
  if (kb) kb.done = done ? 1 : 0;
  for (const e of upcomingCache || []) if (e.id === id) e.done = done ? 1 : 0;
  document.querySelectorAll(`[data-check-id="${id}"]`)
    .forEach((b) => { b.checked = done; });
  document.querySelectorAll(`.event-item[data-event-id="${id}"], .kb-card[data-kb="${id}"]`)
    .forEach((el) => el.classList.toggle("done", done));
  document.querySelectorAll(`.cal-chip[data-chip="${id}"]`).forEach((chip) => {
    chip.classList.toggle("done", done);
    const title = chip.querySelector(".chip-title");
    if (title) title.textContent = (done ? "✓ " : "") + title.textContent.replace(/^✓ /, "");
  });
}

// 다가오는 일정은 마지막 조회 결과를 캐시해 두고, 완료 토글 시
// 서버 응답을 기다리지 않고 로컬에서 즉시 다시 그린다 (낙관적 업데이트)
let upcomingCache = null;
let doneToggleSeq = 0;
// 홈 다가오는 일정은 캘린더보다 길어지지 않게 기본 4개만 접어 보여준다
const HOME_UPCOMING_SHOWN = 4;
let homeUpcomingExpanded = false;

function upcomingListHtml(foldable = false) {
  const from = todayIso();
  const upcoming = (upcomingCache || [])
    .filter((e) => evEnd(e) >= from && !e.done).slice(0, 8);
  if (!upcoming.length) return '<p class="empty">다가오는 일정이 없습니다</p>';
  const shown = foldable && !homeUpcomingExpanded
    ? upcoming.slice(0, HOME_UPCOMING_SHOWN) : upcoming;
  const foldBtn = foldable && upcoming.length > HOME_UPCOMING_SHOWN
    ? `<button type="button" class="btn fold-toggle" data-upcoming-fold aria-expanded="${homeUpcomingExpanded}">${
        homeUpcomingExpanded ? "접기" : `펼치기 · 전체 ${upcoming.length}건 보기`}</button>`
    : "";
  return `<div class="event-list">${shown.map(eventItem).join("")}</div>${foldBtn}`;
}

function paintUpcomingLists() {
  if (!upcomingCache) return;
  const home = document.querySelector("#home-upcoming");
  if (home && home.isConnected) home.innerHTML = upcomingListHtml(true);
  const cal = document.querySelector("#cal-upcoming");
  if (cal && cal.isConnected) cal.innerHTML = upcomingListHtml();
}

// 일정 추가/수정/삭제 낙관적 반영: 달력·오늘 카드·다가오는 일정·칸반을
// 서버 응답 전에 한 번에 다시 그린다
function paintAllEventViews() {
  paintUpcomingLists();
  const board = document.querySelector("#kb-board");
  if (board && kbEvents) paintKanban(board);
  for (const inst of [...calendarInstances]) {
    if (!inst.el.isConnected) { calendarInstances.delete(inst); continue; }
    inst.rerender();
  }
}

function insertEventLocal(ev) {
  registerEvent(ev);
  if (upcomingCache && !upcomingCache.some((e) => e.id === ev.id)) {
    upcomingCache.push(ev);
    upcomingCache.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }
  if (kbEvents && !kbEvents.some((e) => e.id === ev.id)) kbEvents.push(ev);
  for (const inst of calendarInstances) {
    if (inst.state.rawEvents && !inst.state.rawEvents.some((e) => e.id === ev.id)) {
      const r = inst.state.range;
      if (!r || (evEnd(ev) >= r.from && evStart(ev) <= r.to)) inst.state.rawEvents.push(ev);
    }
    const f = inst.effectiveFilter || inst.filter;
    if (f && !f(ev)) continue;
    if (!inst.state.events.some((e) => e.id === ev.id)) inst.state.events.push(ev);
  }
}

function removeEventLocal(id) {
  if (upcomingCache) upcomingCache = upcomingCache.filter((e) => e.id !== id);
  if (kbEvents) kbEvents = kbEvents.filter((e) => e.id !== id);
  for (const inst of calendarInstances) {
    if (inst.state.rawEvents) inst.state.rawEvents = inst.state.rawEvents.filter((e) => e.id !== id);
    inst.state.events = inst.state.events.filter((e) => e.id !== id);
  }
  document.querySelectorAll(
    `.event-item[data-event-id="${id}"], .kb-card[data-kb="${id}"], .cal-chip[data-chip="${id}"]`
  ).forEach((el) => el.remove());
}

function mutateEventCopies(id, fields) {
  for (const copy of EVENT_COPIES.get(id) || []) Object.assign(copy, fields);
  const kb = kbEvents?.find((e) => e.id === id);
  if (kb) Object.assign(kb, fields);
  for (const e of upcomingCache || []) if (e.id === id) Object.assign(e, fields);
  // 검색 결과처럼 다시 그려지지 않는 사본의 제목도 맞춘다
  if (fields.title) {
    document.querySelectorAll(`.event-item[data-event-id="${id}"] .event-title`)
      .forEach((t) => { t.textContent = fields.title; });
  }
}

// 저장 성공 후 서버 값으로 조용히 맞춘다 (그 사이 또 토글했으면 버린다)
async function refreshUpcomingLists(seq) {
  const targets = ["#home-upcoming", "#cal-upcoming"]
    .map((s) => document.querySelector(s)).filter(Boolean);
  if (!targets.length) return;
  const events = await fetchUpcomingEvents();
  if (seq !== doneToggleSeq) return;
  upcomingCache = events;
  paintUpcomingLists();
}

export function initCalendarEvents() {
  if (delegationBound) return;
  delegationBound = true;

  document.addEventListener("change", async (e) => {
    const box = e.target.closest("[data-check-id]");
    if (!box) return;
    const id = Number(box.dataset.checkId);
    const done = box.checked;
    const seq = ++doneToggleSeq;
    // 낙관적 업데이트: 서버 응답 전에 오늘 카드·다가오는 일정·달력 칩·칸반을
    // 한 번에 먼저 반영한다 (완료하면 다가오는 일정에서 즉시 빠지고,
    // 완료를 풀면 즉시 다시 나타난다)
    syncEventDone(id, done);
    paintUpcomingLists();
    const board = document.querySelector("#kb-board");
    if (board && kbEvents) paintKanban(board);
    try {
      const r = await apiWrite(`/api/events/${id}`, "PATCH",
        { done, ...(EVENTS_BY_ID.get(id)?.version != null ? { expected_version: EVENTS_BY_ID.get(id).version } : {}) },
        { silent: true });
      if (r?.version != null) mutateEventCopies(id, { version: r.version });
      refreshUpcomingLists(seq).catch(() => {});
    } catch (err) {
      // 저장 실패 시 원래 상태로 롤백
      syncEventDone(id, !done);
      paintUpcomingLists();
      if (board && kbEvents) paintKanban(board);
      showAlert("완료 저장 실패: " + friendlyErrorMessage(err));
    }
  });

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-upcoming-fold]")) {
      homeUpcomingExpanded = !homeUpcomingExpanded;
      paintUpcomingLists();
      return;
    }
    if (e.target.closest("[data-check-id]")) return;
    const add = e.target.closest("[data-add-day]");
    if (add) { openEventEditor(null, add.dataset.addDay); return; }
    const item = e.target.closest(".event-item[data-event-id]");
    if (item) {
      const ev = EVENTS_BY_ID.get(Number(item.dataset.eventId));
      if (ev) openEventEditor(ev);
    }
  });
}

// ---------- 월간 달력 컴포넌트 ----------
const calendarInstances = new Set();
const EVENT_CATEGORY_ORDER = new Map(EVENT_CATEGORIES.map((c, i) => [c, i]));

function buildCalendarCategoryItems(rawEvents, activeCat, loaded) {
  if (!loaded) return [{ id: "all", label: "전체" }];
  const counts = new Map();
  for (const e of rawEvents) {
    const cat = e.category || "기타";
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    const ia = EVENT_CATEGORY_ORDER.has(a[0]) ? EVENT_CATEGORY_ORDER.get(a[0]) : 999;
    const ib = EVENT_CATEGORY_ORDER.has(b[0]) ? EVENT_CATEGORY_ORDER.get(b[0]) : 999;
    if (ia !== ib) return ia - ib;
    return a[0].localeCompare(b[0], "ko");
  });
  const items = [{ id: "all", label: "전체", count: rawEvents.length }];
  if (activeCat !== "all" && !counts.has(activeCat)) {
    items.push({ id: activeCat, label: activeCat, count: 0 });
  }
  for (const [cat, count] of sorted) items.push({ id: cat, label: cat, count });
  return items;
}

export function createCalendar(el, { onSelect, filter = null, categoryFilter = false, filterName = "cal-cat-filter" } = {}) {
  // filter: 일정 표시 조건 (예: 회사 유형만). 칩·선택일 목록·낙관적 삽입에 모두 적용.
  // setFilter로 교체 가능 (업무 일지 달력 회사/전체 토글). 교체 시 다시 불러온다.
  // categoryFilter: 홈·일정 메인 캘린더용 유형별 가로 스크롤 필터 (네트워크 재조회 없이 rawEvents 로컬 필터링).
  let currentFilter = filter;
  let activeCat = "all";
  const effectiveFilter = () =>
    currentFilter || (categoryFilter && activeCat !== "all" ? (e) => (e.category || "기타") === activeCat : null);
  const passes = (e) => {
    const f = effectiveFilter();
    return !f || f(e);
  };
  for (const inst of [...calendarInstances]) {
    if (!inst.el?.isConnected) calendarInstances.delete(inst);
  }
  const now = new Date();
  const state = {
    year: now.getFullYear(), month: now.getMonth(), selected: todayIso(),
    rawEvents: [], events: [], range: null, loaded: false,
  };
  let calLoadSeq = 0;

  async function load(sourceEvents = null, sourceRange = null) {
    const seq = ++calLoadSeq;
    const first = new Date(state.year, state.month, 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    const end = new Date(start); end.setDate(start.getDate() + 41);
    const fromIso = iso(start);
    const toIso = iso(end);
    if (Array.isArray(sourceEvents) && (!sourceRange || (sourceRange.from <= fromIso && sourceRange.to >= toIso))) {
      const inRange = sourceEvents.filter((e) => evEnd(e) >= fromIso && evStart(e) <= toIso);
      inRange.forEach(registerEvent);
      state.rawEvents = inRange;
      state.loaded = true;
      state.events = inRange.filter(passes);
      state.range = { from: fromIso, to: toIso };
      render();
      return;
    }
    try {
      const { events } = await api(`/api/events?from=${fromIso}&to=${toIso}`);
      if (seq !== calLoadSeq || !el.isConnected) return;
      events.forEach(registerEvent);
      state.rawEvents = events;
      state.loaded = true;
      state.events = events.filter(passes);
      state.range = { from: fromIso, to: toIso };
    } catch {
      if (seq !== calLoadSeq || !el.isConnected) return;
      state.rawEvents = [];
      state.loaded = true;
      state.events = [];
      state.range = null;
    }
    render();
  }

  function eventsOn(dayIso) {
    return state.events.filter((e) => passes(e) && evStart(e) <= dayIso && dayIso <= evEnd(e));
  }

  function render() {
    const prevScrollLeft = categoryFilter ? ($(".cal-cat-filter-wrap", el)?.scrollLeft || 0) : 0;
    const first = new Date(state.year, state.month, 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    const today = todayIso();
    let cells = DOW.map((d, i) =>
      `<div class="cal-dow ${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${d}</div>`).join("");
    // 여러 날 일정은 주 단위 레인에 배정해 날짜 칸을 가로지르는 막대로 이어 표시한다
    const chipHtml = (e, dayIso, spanCls = "", showTitle = true, spanDays = 1) => {
      registerEvent(e);
      const multi = evEnd(e) !== evStart(e);
      const handles = multi
        ? `${dayIso === evStart(e) ? '<span class="chip-resize l" data-resize="start"></span>' : ""}${dayIso === evEnd(e) ? '<span class="chip-resize r" data-resize="end"></span>' : ""}`
        : "";
      const tipLines = [e.title];
      if (e.priority) tipLines.push({ sub: e.priority + (evFocus(e) === "집중" ? " · 집중" : "") });
      if (e.category) tipLines.push({ sub: e.category });
      return `<span class="cal-chip ${spanCls} ${tagClass(e.category)} ${e.done ? "done" : ""}"
        data-chip="${e.id}" data-day="${dayIso}"
        data-tip="${tipAttr(tipLines)}">${handles}${showTitle ? `<span class="chip-dot"></span><span class="chip-title"${spanDays > 1 ? ` style="max-width:calc(${spanDays} * 100% + ${(spanDays - 1) * 17}px)"` : ""}>${e.done ? "✓ " : ""}${esc(e.title)}</span>` : ""}</span>`;
    };
    const weekLanes = []; // [주][레인] = {e, from, to} (from/to는 주 안 열 인덱스)
    for (let w = 0; w < 6; w++) {
      const weekStart = new Date(start); weekStart.setDate(start.getDate() + w * 7);
      const ws = iso(weekStart);
      const weDate = new Date(weekStart); weDate.setDate(weekStart.getDate() + 6);
      const we = iso(weDate);
      const multis = state.events
        .filter((e) => passes(e) && evEnd(e) !== evStart(e) && evStart(e) <= we && evEnd(e) >= ws)
        .sort((a, b) => evStart(a).localeCompare(evStart(b)) || evEnd(b).localeCompare(evEnd(a)));
      const lanes = [];
      for (const e of multis) {
        const from = Math.max(0, dayDiff(ws, evStart(e)));
        const to = Math.min(6, dayDiff(ws, evEnd(e)));
        let lane = lanes.findIndex((l) => l.every((s) => to < s.from || from > s.to));
        if (lane < 0) { lanes.push([]); lane = lanes.length - 1; }
        lanes[lane].push({ e, from, to });
      }
      weekLanes.push(lanes);
    }
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const dayIso = iso(d);
      const evs = eventsOn(dayIso);
      const lanes = weekLanes[Math.floor(i / 7)];
      const col = i % 7;
      // 막대 레인이 위쪽 줄, 하루 칩은 그 아래. 합쳐서 최대 3줄.
      // 단, 이 칸이 속한 마지막 레인 아래쪽 빈 레인은 자리를 차지하지 않는다:
      // 스팬이 없는 칸/주는 하루 칩이 맨 위부터 채워진다 (애플 캘린더 방식).
      // 칸이 아래 레인에만 속하면 위 레인 정렬용 spacer는 유지해 막대가 이어진다.
      const segs = lanes.map((lane) => lane.find((s) => col >= s.from && col <= s.to) || null);
      let lastSegLane = -1;
      segs.forEach((seg, li) => { if (seg) lastSegLane = li; });
      let rows = "";
      let shown = 0;
      let multiShown = 0;
      for (let li = 0; li <= lastSegLane && shown < 3; li++) {
        const seg = segs[li];
        if (!seg) { rows += '<div class="cal-span-spacer"></div>'; shown++; continue; }
        const isStart = dayIso === evStart(seg.e);
        const isEnd = dayIso === evEnd(seg.e);
        const cls = ["span", isStart ? "span-start" : "span-cont-l", isEnd ? "span-end" : "span-cont-r"].join(" ");
        rows += chipHtml(seg.e, dayIso, cls, isStart || col === seg.from, seg.to - col + 1);
        shown++;
        multiShown++;
      }
      const singles = evs.filter((e) => evEnd(e) === evStart(e));
      const multiCount = evs.length - singles.length;
      const singleShown = singles.slice(0, Math.max(0, 3 - shown));
      rows += singleShown.map((e) => chipHtml(e, dayIso)).join("");
      const hidden = multiCount - multiShown + singles.length - singleShown.length;
      const chips = rows;
      const more = hidden > 0 ? `<div class="cal-more">+${hidden}개</div>` : "";
      cells += `<div class="cal-cell ${d.getMonth() !== state.month ? "other" : ""} ${dayIso === today ? "today" : ""} ${dayIso === state.selected ? "selected" : ""}" data-day="${dayIso}">
        <span class="cal-day ${d.getDay() === 0 ? "sun" : d.getDay() === 6 ? "sat" : ""}">${d.getDate()}</span>
        ${chips}${more}</div>`;
    }
    const catFilterHtml = categoryFilter
      ? `<div class="cal-cat-filter-wrap">${filterChips(buildCalendarCategoryItems(state.rawEvents, activeCat, state.loaded), activeCat, { name: filterName, label: "일정 유형 필터" })}</div>`
      : "";
    el.innerHTML = `
      <div class="cal-head${categoryFilter ? " has-cat-filter" : ""}">
        <div class="cal-title">${state.year}년 ${state.month + 1}월</div>
        <div class="cal-nav">
          <button data-cal="today" title="오늘" style="width:auto;padding:0 10px;font-size:12.5px;font-weight:500">오늘</button>
          <button data-cal="prev" title="이전 달"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></button>
          <button data-cal="next" title="다음 달"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></button>
        </div>
      </div>
      ${catFilterHtml}
      <div class="cal-grid">${cells}</div>`;
    bindTips(el);
    if (categoryFilter) {
      const wrap = $(".cal-cat-filter-wrap", el);
      if (wrap) {
        if (prevScrollLeft > 0) wrap.scrollLeft = prevScrollLeft;
        const updateFade = () => {
          const max = wrap.scrollWidth - wrap.clientWidth;
          wrap.classList.toggle("fade-r", max > 4 && wrap.scrollLeft < max - 4);
          wrap.classList.toggle("fade-l", wrap.scrollLeft > 4);
        };
        wrap.addEventListener("scroll", updateFade, { passive: true });
        wrap.addEventListener("wheel", (e) => {
          if (wrap.scrollWidth <= wrap.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            wrap.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        }, { passive: false });
        requestAnimationFrame(updateFade);
        $$(`input[name="${filterName}"]`, wrap).forEach((inp) => inp.addEventListener("change", () => {
          activeCat = inp.value || "all";
          state.events = state.rawEvents.filter(passes);
          render();
          onSelect?.(state.selected, eventsOn(state.selected));
        }));
      }
    }
    $$("[data-cal]", el).forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.cal === "prev") state.month--;
      else if (b.dataset.cal === "next") state.month++;
      else { const n = new Date(); state.year = n.getFullYear(); state.month = n.getMonth(); state.selected = todayIso(); }
      if (state.month < 0) { state.month = 11; state.year--; }
      if (state.month > 11) { state.month = 0; state.year++; }
      load().then(() => onSelect?.(state.selected, eventsOn(state.selected)));
    }));
    $$(".cal-cell", el).forEach((c) => c.addEventListener("click", () => {
      if (isDragClickSuppressed()) return;
      state.selected = c.dataset.day;
      $$(".cal-cell.selected", el).forEach((x) => x.classList.remove("selected"));
      c.classList.add("selected");
      onSelect?.(state.selected, eventsOn(state.selected));
    }));
    $$("[data-chip]", el).forEach((chip) => {
      chip.addEventListener("pointerdown", (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        const ev = EVENTS_BY_ID.get(Number(chip.dataset.chip));
        if (!ev) return;
        const resize = e.target.closest("[data-resize]")?.dataset.resize || null;
        let targetDay = null;
        startPointerDrag(e, chip, {
          onMove: (under) => {
            const cell = under?.closest?.(".cal-cell");
            $$(".cal-cell.drop-target", el).forEach((c) => c.classList.remove("drop-target"));
            targetDay = cell?.dataset.day || null;
            if (cell) cell.classList.add("drop-target");
          },
          onDrop: async (under) => {
            $$(".cal-cell.drop-target", el).forEach((c) => c.classList.remove("drop-target"));
            const cell = under?.closest?.(".cal-cell");
            const day = cell?.dataset.day || targetDay;
            if (!day) return;
            const s0 = evStart(ev), e0 = evEnd(ev);
            const startTime = String(ev.date).slice(10);
            const endTime = ev.end_date ? String(ev.end_date).slice(10) : "";
            let newStart = s0, newEnd = e0;
            if (resize === "start") newStart = day <= e0 ? day : e0;
            else if (resize === "end") newEnd = day >= s0 ? day : s0;
            else {
              const delta = dayDiff(chip.dataset.day, day);
              if (!delta) return;
              newStart = addDaysIso(s0, delta);
              newEnd = addDaysIso(e0, delta);
            }
            if (newStart === s0 && newEnd === e0) return;
            const prev = { date: ev.date, end_date: ev.end_date };
            ev.date = newStart + startTime;
            ev.end_date = newEnd !== newStart || endTime ? newEnd + (endTime || startTime) : null;
            state.selected = newStart;
            render();
            onSelect?.(state.selected, eventsOn(state.selected));
            try {
              const r = await apiWrite(`/api/events/${ev.id}`, "PATCH",
                { date: ev.date, end_date: ev.end_date, ...(ev.version != null ? { expected_version: ev.version } : {}) },
                { silent: true });
              if (r?.version != null) mutateEventCopies(ev.id, { version: r.version });
              kbEvents = null;
            } catch (err) {
              ev.date = prev.date; ev.end_date = prev.end_date;
              render();
              onSelect?.(state.selected, eventsOn(state.selected));
              showAlert("날짜 변경 저장 실패: " + friendlyErrorMessage(err));
            }
          },
        });
      });
      chip.addEventListener("click", (e) => {
        if (isDragClickSuppressed()) return;
        e.stopPropagation();
        const ev = EVENTS_BY_ID.get(Number(chip.dataset.chip));
        if (ev) openEventEditor(ev);
      });
    });
  }

  const inst = {
    el, state, eventsOn,
    get filter() { return currentFilter; },
    get effectiveFilter() { return effectiveFilter(); },
    rerender: () => {
      if (state.loaded) state.events = state.rawEvents.filter(passes);
      render();
      onSelect?.(state.selected, eventsOn(state.selected));
    },
  };
  calendarInstances.add(inst);
  const setFilter = (fn) => {
    currentFilter = fn || null;
    return load().then(() => onSelect?.(state.selected, eventsOn(state.selected)));
  };
  return { load, render, state, eventsOn, setFilter };
}

export function dayListHtml(dayIso, evs) {
  const d = new Date(dayIso + "T00:00:00");
  const label = `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})${dayIso === todayIso() ? " · 오늘" : ""}`;
  return `<div class="card-head" style="display:flex;align-items:flex-start;justify-content:space-between">
    <div><h3 class="card-title">${label}</h3>
    <p class="card-desc">일정 ${evs.length}건 · 클릭해서 수정</p></div>
    <button class="btn" data-add-day="${dayIso}">+ 일정 추가</button></div>
    ${evs.length ? `<div class="event-list">${evs.map(eventItem).join("")}</div>`
      : '<p class="empty">일정이 없습니다</p>'}`;
}

async function fetchUpcomingEvents(days = 14) {
  const from = todayIso();
  const to = iso(new Date(Date.now() + days * 864e5));
  let events = [];
  try { events = (await api(`/api/events?from=${from}&to=${to}`)).events; } catch {}
  events.forEach(registerEvent);
  return events;
}

export async function upcomingHtml(days = 14, { foldable = false, sourceEvents = null } = {}) {
  if (foldable) homeUpcomingExpanded = false;
  if (Array.isArray(sourceEvents)) {
    const from = todayIso();
    const to = iso(new Date(Date.now() + days * 864e5));
    upcomingCache = sourceEvents.filter((e) => evEnd(e) >= from && evStart(e) <= to);
  } else {
    upcomingCache = await fetchUpcomingEvents(days);
  }
  // 다가오는 일정에는 미완료만 (완료한 일정이 미완료로 남아 보이지 않게)
  return upcomingListHtml(foldable);
}

// ---------- 칸반 ----------
function kbCardHtml(e) {
  registerEvent(e);
  const time = evTime(e);
  const range = evEnd(e) !== evStart(e)
    ? `${evStart(e).slice(5)} ~ ${evEnd(e).slice(5)}` : evStart(e).slice(5);
  return `<div class="kb-card pri-${evPriority(e)} ${e.done ? "done" : ""}" data-kb="${e.id}">
    <span class="kb-grip" title="끌어서 이동">⠿</span>
    <div class="kb-title">${esc(e.title)}</div>
    <div class="kb-meta">
      <input type="checkbox" class="kb-check" data-check-id="${e.id}" ${e.done ? "checked" : ""} title="완료">
      <span>${range}${time ? " · " + time : ""}</span>
      ${e.category ? `<span class="badge ${tagClass(e.category)}">${esc(e.category)}</span>` : ""}
    </div>
  </div>`;
}

function paintKanban(el) {
  // 다가오는+미완료: 다가오는 일정과 지난 미완료(밀린) 일정만. 완료 건은 날짜와 무관하게 제외
  const list = (kbEvents || []).filter((e) => kbRange === "all" || !e.done);
  const cols = [...PRIORITIES, "없음"];
  el.innerHTML = `<div class="kb-board">${cols.map((pri) => {
    const inCol = list.filter((e) => evPriority(e) === pri)
      .sort((a, b) => (evStart(a) < evStart(b) ? -1 : 1));
    const sections = ["집중", "여유"].map((foc) => {
      const cards = inCol.filter((e) => evFocus(e) === foc);
      return `<div class="kb-section" data-kb-pri="${pri}" data-kb-foc="${foc}">
        <div class="kb-section-title">${foc} ${cards.length}</div>
        ${cards.map(kbCardHtml).join("") || '<div class="kb-empty">비어 있음</div>'}
      </div>`;
    }).join("");
    return `<div class="kb-col">
      <div class="kb-col-head"><span class="dot" style="background:${PRI_COLOR[pri]}"></span>
        ${pri}<span class="count">${inCol.length}건</span></div>
      ${sections}
    </div>`;
  }).join("")}</div>
  <p class="muted" style="margin-top:12px">카드를 다른 열/섹션으로 끌면 중요도·집중이 바로 바뀝니다. 모바일에서는 ⠿ 핸들을 잡고 끌어주세요.</p>`;

  $$("[data-kb]", el).forEach((cardEl) => {
    cardEl.addEventListener("click", (e) => {
      if (isDragClickSuppressed() || e.target.closest("[data-check-id]")) return;
      const ev = EVENTS_BY_ID.get(Number(cardEl.dataset.kb));
      if (ev) openEventEditor(ev);
    });
    cardEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("[data-check-id]")) return;
      if (e.pointerType === "touch" && !e.target.closest(".kb-grip")) return;
      if (e.button !== undefined && e.button !== 0) return;
      const ev = EVENTS_BY_ID.get(Number(cardEl.dataset.kb));
      if (!ev) return;
      let target = null;
      startPointerDrag(e, cardEl, {
        onMove: (under) => {
          const sec = under?.closest?.(".kb-section");
          $$(".kb-section.drop-target", el).forEach((x) => x.classList.remove("drop-target"));
          target = sec || null;
          if (sec) sec.classList.add("drop-target");
        },
        onDrop: async (under) => {
          $$(".kb-section.drop-target", el).forEach((x) => x.classList.remove("drop-target"));
          const sec = under?.closest?.(".kb-section") || target;
          if (!sec) return;
          const newPri = sec.dataset.kbPri === "없음" ? null : sec.dataset.kbPri;
          const newFoc = sec.dataset.kbFoc;
          if ((ev.priority || null) === newPri && evFocus(ev) === newFoc) return;
          const prev = { priority: ev.priority, focus: ev.focus };
          ev.priority = newPri; ev.focus = newFoc;
          mutateEventCopies(ev.id, { priority: newPri, focus: newFoc });
          paintKanban(el);
          try {
            const r = await apiWrite(`/api/events/${ev.id}`, "PATCH",
                { priority: newPri, focus: newFoc, ...(ev.version != null ? { expected_version: ev.version } : {}) },
                { silent: true });
            if (r?.version != null) {
              ev.version = r.version;
              mutateEventCopies(ev.id, { version: r.version });
            }
          } catch (err) {
            ev.priority = prev.priority; ev.focus = prev.focus;
            mutateEventCopies(ev.id, prev);
            paintKanban(el);
            showAlert("중요도 변경 저장 실패: " + friendlyErrorMessage(err));
          }
        },
      });
    });
  });
}

// ---------- 일정 통계 (이미 조회한 이벤트가 있으면 재사용해 중복 네트워크 요청 제거) ----------
async function calendarStatsHtml(sourceEvents = null) {
  const now = new Date();
  const year = now.getFullYear();
  const yStart = `${year}-01-01`;
  const yEnd = `${year}-12-31`;
  const month = todayIso().slice(0, 7);
  let yearEvents = [];
  if (Array.isArray(sourceEvents)) {
    yearEvents = sourceEvents.filter((e) => evEnd(e) >= yStart && evStart(e) <= yEnd);
  } else {
    try {
      yearEvents = (await api(`/api/events?from=${yStart}&to=${yEnd}&limit=2000`)).events;
    } catch { return ""; }
  }
  const monthEvents = yearEvents.filter((e) => evStart(e).slice(0, 7) === month);
  const byCat = (evs) => {
    const map = {};
    for (const e of evs) map[e.category || "기타"] = (map[e.category || "기타"] || 0) + 1;
    return Object.entries(map).map(([label, value]) => ({ label, value, color: catColor(label) }));
  };
  const doneRate = (evs) => (evs.length ? Math.round((evs.filter((e) => e.done).length / evs.length) * 100) : 0);
  const yearDone = yearEvents.filter((e) => e.done).length;
  const monthDone = monthEvents.filter((e) => e.done).length;
  const yearCats = byCat(yearEvents);
  const monthCats = byCat(monthEvents);
  return `
    <h2 class="section-title">일정 통계</h2>
    <div class="grid grid-4">
      ${statCard(`${year}년 일정`, `${yearEvents.length}건`, `완료 ${yearDone}건 · 완료율 ${doneRate(yearEvents)}%`)}
      ${statCard("이번 달 일정", `${monthEvents.length}건`, `완료 ${monthDone}건 · 완료율 ${doneRate(monthEvents)}%`)}
      ${statCard("올해 분류 수", `${yearCats.length}종`, "분류 기준")}
      ${statCard("이번 달 분류 수", `${monthCats.length}종`, "분류 기준")}
    </div>
    <div class="grid grid-2 stack">
      ${card(`${year}년 분류별 일정`, `총 ${yearEvents.length}건 · 완료율 ${doneRate(yearEvents)}%`,
        donutChart(yearCats, { centerLabel: "올해 일정", centerValue: yearEvents.length + "건",
          fmt: (v) => `${v}건`, shortFmt: (v) => `${v}건` }))}
      ${card("이번 달 분류별 일정", `${month} · 총 ${monthEvents.length}건 · 완료율 ${doneRate(monthEvents)}%`,
        donutChart(monthCats, { centerLabel: "이번 달", centerValue: monthEvents.length + "건",
          fmt: (v) => `${v}건`, shortFmt: (v) => `${v}건` }))}
    </div>`;
}

// ---------- 일정 뷰 ----------
let calRenderSeq = 0;
export async function renderCalendar() {
  const renderSeq = ++calRenderSeq;
  const el = $("#view-calendar");
  el.innerHTML = `
    ${pageHead("일정", "달력과 칸반으로 보는 일정", `
      <div class="seg" id="cal-view-seg">
        <button data-mode="calendar" class="${calViewMode === "calendar" ? "active" : ""}">달력</button>
        <button data-mode="kanban" class="${calViewMode === "kanban" ? "active" : ""}">칸반</button>
      </div>`)}
    <div class="filters cal-filters">
      <input type="search" id="cal-q" placeholder="제목·분류 검색" aria-label="일정 제목·분류 검색 (전체 기간)" value="${esc(calQuery)}" class="search-input" style="flex:1;max-width:420px">
      <div class="seg ${calViewMode === "kanban" ? "" : "hidden"}" id="kb-range-seg">
        <button data-range="upcoming" class="${kbRange === "upcoming" ? "active" : ""}">다가오는+미완료</button>
        <button data-range="all" class="${kbRange === "all" ? "active" : ""}">전체</button>
      </div>
      <span class="muted" id="cal-q-status"></span>
    </div>
    <div id="cal-search-results"></div>
    <div id="kb-board" class="${calViewMode === "kanban" ? "" : "hidden"}"></div>
    <div class="grid grid-main ${calViewMode === "kanban" ? "hidden" : ""}" id="cal-grid-wrap">
      <div class="card"><div id="cal-main"></div></div>
      <div style="display:flex;flex-direction:column;gap:16px">
        <div class="card" id="cal-day">${skeletonRows(3)}</div>
        ${card("다가오는 일정", "앞으로 2주", '<div id="cal-upcoming">' + skeletonRows(3) + '</div>')}
      </div>
    </div>
    <div id="cal-stats"><h2 class="section-title">일정 통계</h2>
      <div class="grid grid-4">${["올해 일정", "이번 달 일정", "올해 분류 수", "이번 달 분류 수"].map((label) =>
        `<div class="card stat-card"><div class="stat-label">${label}</div>
          <div class="skel skel-line" style="width:55%;height:26px;margin-top:8px"></div>
          <div class="skel skel-line" style="width:70%;height:12px;margin-top:8px"></div></div>`).join("")}</div>
      <div class="grid grid-2 stack">
        ${card("올해 분류별 일정", "", '<div class="skel skel-chart" style="height:220px"></div>')}
        ${card("이번 달 분류별 일정", "", '<div class="skel skel-chart" style="height:220px"></div>')}
      </div></div>
    `;

  const dayEl = $("#cal-day", el);
  let upcomingLoaded = false;
  let kanbanLoadSeq = 0;
  const cal = createCalendar($("#cal-main", el), {
    categoryFilter: true,
    filterName: "cal-main-cat",
    onSelect: (day, evs) => { dayEl.innerHTML = dayListHtml(day, evs); },
  });
  cal.render(); // 날짜 격자(고정 데이터)는 즉시, 일정 칩은 도착하는 대로 채운다
  const loadUpcoming = async (sourceEvents = null) => {
    if (upcomingLoaded && !Array.isArray(sourceEvents)) return;
    upcomingLoaded = true;
    try {
      const upcoming = await upcomingHtml(14, { sourceEvents });
      if (renderSeq !== calRenderSeq) return;
      const u = $("#cal-upcoming", el);
      if (u?.isConnected) u.innerHTML = upcoming;
    } catch {
      upcomingLoaded = false;
    }
  };
  const ensureCalLoaded = async (sourceEvents = null, sourceRange = null) => {
    await cal.load(sourceEvents, sourceRange);
    if (renderSeq !== calRenderSeq) return;
    if (dayEl.isConnected) {
      dayEl.innerHTML = dayListHtml(cal.state.selected, cal.eventsOn(cal.state.selected));
    }
  };
  const loadKanban = async (force = false) => {
    const board = $("#kb-board", el);
    if (!force && kbEvents) {
      if (board?.isConnected) paintKanban(board);
      return kbEvents;
    }
    const seq = ++kanbanLoadSeq;
    if (!kbEvents) board.innerHTML = skeletonRows(6);
    const res = await api("/api/events?limit=2000");
    if (seq !== kanbanLoadSeq || renderSeq !== calRenderSeq) return null;
    kbEvents = res.events;
    kbEvents.forEach(registerEvent);
    if (board?.isConnected) paintKanban(board);
    return kbEvents;
  };

  $$("#cal-view-seg button", el).forEach((b) => b.addEventListener("click", async () => {
    if (b.dataset.mode === calViewMode) return;
    calViewMode = b.dataset.mode;
    try { localStorage.setItem("kdj-cal-view", calViewMode); } catch {}
    updateSettingsCache({ cal_view: calViewMode });
    apiWrite("/api/settings/cal_view", "PUT", { value: calViewMode }, { silent: true }).catch(() => {});
    $$("#cal-view-seg button", el).forEach((x) => x.classList.toggle("active", x === b));
    $("#kb-range-seg", el).classList.toggle("hidden", calViewMode !== "kanban");
    $("#kb-board", el).classList.toggle("hidden", calViewMode !== "kanban");
    $("#cal-grid-wrap", el).classList.toggle("hidden", calViewMode === "kanban");
    if (calViewMode === "kanban") {
      await loadKanban();
    } else {
      await Promise.all([ensureCalLoaded(kbEvents || null), loadUpcoming(kbEvents || null)]);
    }
  }));

  $$("#kb-range-seg button", el).forEach((b) => b.addEventListener("click", () => {
    kbRange = b.dataset.range;
    $$("#kb-range-seg button", el).forEach((x) => x.classList.toggle("active", x === b));
    paintKanban($("#kb-board", el));
  }));

  // 초기 진입 시 겹치는 /api/events 요청(달력 42일 · 다가오는 14일 · 연간 통계 / 칸반)을 1회로 통합
  if (calViewMode === "kanban") {
    const evs = await loadKanban().catch(() => null);
    if (renderSeq !== calRenderSeq) return;
    const stats = await calendarStatsHtml(evs).catch(() => "");
    if (renderSeq !== calRenderSeq) return;
    const statsEl = $("#cal-stats", el);
    if (statsEl?.isConnected) statsEl.innerHTML = stats;
  } else {
    const now = new Date();
    const year = now.getFullYear();
    const first = new Date(cal.state.year, cal.state.month, 1);
    const gridStart = new Date(first); gridStart.setDate(1 - first.getDay());
    const gridEnd = new Date(gridStart); gridEnd.setDate(gridStart.getDate() + 41);
    const upEnd = iso(new Date(Date.now() + 14 * 864e5));
    const supFrom = [iso(gridStart), `${year}-01-01`].sort()[0];
    const supTo = [iso(gridEnd), `${year}-12-31`, upEnd].sort().pop();
    let supEvents = null;
    try {
      supEvents = (await api(`/api/events?from=${supFrom}&to=${supTo}&limit=2000`)).events || [];
      supEvents.forEach(registerEvent);
    } catch { supEvents = null; }
    if (renderSeq !== calRenderSeq) return;
    const supRange = supEvents ? { from: supFrom, to: supTo } : null;
    await Promise.all([
      ensureCalLoaded(supEvents, supRange),
      loadUpcoming(supEvents),
      calendarStatsHtml(supEvents).then((stats) => {
        if (renderSeq !== calRenderSeq) return;
        const statsEl = $("#cal-stats", el);
        if (statsEl?.isConnected) statsEl.innerHTML = stats;
      }).catch(() => {}),
    ]);
  }
  if (renderSeq !== calRenderSeq || !el.isConnected) return;
  bindTips(el);

  let calSeq = 0;
  let calSearchPage = 1;
  const runCalSearch = async (q, page = 1) => {
    calQuery = q;
    calSearchPage = page;
    const box = $("#cal-search-results", el);
    const status = $("#cal-q-status", el);
    if (!box) return;
    if (!q) { box.innerHTML = ""; status.textContent = ""; return; }
    const seq = ++calSeq;
    status.textContent = "검색 중…";
    try {
      const { events, total } = await api(
        `/api/events?q=${encodeURIComponent(q)}&per_page=${PAGE_SIZE}&page=${page}`);
      if (seq !== calSeq) return;
      status.textContent = "";
      box.innerHTML = `<div class="card" style="margin-bottom:16px">
        <div class="card-head"><h3 class="card-title">검색 결과</h3>
        <p class="card-desc">전체 기간 · 클릭해서 수정</p></div>
        ${listCountHtml(total ?? events.length, { label: "검색 결과" })}
        ${events.length ? `<div class="event-list">${events.map(eventItem).join("")}</div>`
          : '<p class="empty">결과가 없습니다</p>'}
        ${pagerHtml(calSearchPage, total ?? events.length)}</div>`;
      bindPager(box, (p) => {
        runCalSearch(q, clampPage(p, total ?? events.length)).then(() =>
          box.scrollIntoView({ behavior: "smooth", block: "start" }));
      });
    } catch (e) {
      if (seq === calSeq) status.textContent = "검색 실패: " + friendlyErrorMessage(e);
    }
  };
  bindSearchInput($("#cal-q", el), (q) => runCalSearch(q, 1));
  if (calQuery) runCalSearch(calQuery, 1);
}
