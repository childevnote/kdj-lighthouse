// KDJ Lighthouse 프론트엔드 엔트리 (ES Modules, 빌드 도구 없음)
import {
  $, $$, esc, TITLES, ROUTES, PATH_TO_VIEW, NOTE_VIEW_KIND, setRouter,
  apiWrite, loadSettings, checkLeaveGuard, reportClientError,
} from "./js/core.js";
import { hideTip, viewShellHtml, initCustomSelects, closeTopModal } from "./js/ui.js";
import { renderHome } from "./js/views/home.js";
import { renderCalendar, initCalendarEvents } from "./js/views/calendar.js";
import { renderTx, renderReports, reportState } from "./js/views/records.js";
import {
  noteState, initGlobalNotesSearch,
  renderQt, renderSermon, renderResume, renderProject, renderWorklog,
  renderBriefing, renderMail,
} from "./js/views/notes.js";
import { initMotion, animateViewEnter, syncIndicatorNow } from "./js/motion.js";

const viewModCache = new Map();
const lazyView = (path, exportName) => async (...args) => {
  let p = viewModCache.get(path);
  if (!p) {
    p = import(path).catch((err) => { viewModCache.delete(path); throw err; });
    viewModCache.set(path, p);
  }
  const mod = await p;
  return mod[exportName](...args);
};
const renderWorkout = lazyView("./js/views/workout.js", "renderWorkout");

const renderers = {
  home: renderHome,
  stocks: lazyView("./js/views/stocks.js", "renderStocks"),
  assets: lazyView("./js/views/assets.js", "renderAssets"),
  calendar: renderCalendar,
  expenses: lazyView("./js/views/expenses.js", "renderExpenses"),
  tx: renderTx,
  reports: renderReports,
  qt: renderQt,
  sermon: renderSermon,
  resume: renderResume,
  project: renderProject,
  worklog: renderWorklog,
  briefing: renderBriefing,
  mail: renderMail,
  admin: lazyView("./js/views/admin.js", "renderAdmin"),
  workout: renderWorkout,
};

let currentView = "home";
let showSeq = 0;
let pendingScrollRestore = null;
const rendered = new Set();
// 히스토리 항목마다 순번(idx)을 붙여 뒤로/앞으로 방향을 판정한다.
// 모든 push는 이 navigate() 하나로만 한다 (직접 pushState 금지 —
// 순번 없는 항목이 섞이면 방향 판정과 취소 복원이 꼬인다).
let histIdx = Number.isInteger(history.state?.idx) ? history.state.idx : 0;
let lastPath = location.pathname + location.search;
if (!Number.isInteger(history.state?.idx))
  history.replaceState({ ...history.state, idx: histIdx }, "", lastPath);

function navigate(path, { replace = false } = {}) {
  const cur = location.pathname + location.search;
  // 같은 화면 중복 push 금지. 쿼리 없는 경로는 쿼리만 다른 현재 항목과도
  // 같은 화면으로 본다 (관리 ?tab=·페이징 ?page= 유지, popstate 렌더가
  // 다시 push해 목록↔상세가 번갈아 쌓이던 원인 차단)
  if (path === cur || (!path.includes("?") && path === location.pathname)) return;
  if (replace) {
    history.replaceState({ idx: histIdx }, "", path);
  } else {
    // 떠나는 화면의 스크롤 위치를 현재 히스토리 항목에 저장 (뒤로가기 복원용)
    history.replaceState({ idx: histIdx, scrollY: window.scrollY }, "", cur);
    histIdx += 1;
    history.pushState({ idx: histIdx }, "", path);
  }
  lastPath = path;
}

function parseRoute(pathname) {
  const seg = pathname.split("/").filter(Boolean);
  if (!seg.length) return { view: "home", noteId: null };
  const view = PATH_TO_VIEW["/" + seg[0]];
  if (!view) return null;
  const detailId = seg[1] && /^\d+$/.test(seg[1]) && (NOTE_VIEW_KIND[view] || view === "reports")
    ? Number(seg[1]) : null;
  return { view, noteId: detailId };
}

function applyRouteState(r) {
  const kind = NOTE_VIEW_KIND[r.view];
  if (kind) {
    const st = noteState(kind);
    st.mode = r.noteId ? "read" : "list";
    st.selectedId = r.noteId;
    if (!r.noteId) st.enteredViaPush = false;
  }
  if (r.view === "reports") {
    reportState.mode = r.noteId ? "read" : "list";
    reportState.selectedId = r.noteId;
    if (!r.noteId) reportState.enteredViaPush = false;
  }
}

// 주식 하위 화면(리포트·거래내역)은 사이드바에서 주식 메뉴가 활성 표시된다
const STOCK_GROUP = new Set(["stocks", "reports", "tx"]);

// ---------- 모바일 하단 네비게이션 (상위 5그룹 ↔ 하위 탭, 같은 줄 교체) ----------
// PC 사이드바는 그대로 두고, 모바일에서만 이 구조가 보인다 (style.css 768px 이하)
// items: 화면 id 문자열 (묵상·CV는 화면 안 seg 토글로 종류 전환, 3단 없음)
const MOBILE_GROUPS = [
  { id: "home", label: "홈", icon: "home", items: ["home"] },
  { id: "schedule", label: "일정", icon: "calendar", items: ["calendar", "workout", "worklog"] },
  { id: "assets", label: "자산", icon: "assets", items: ["stocks", "assets", "expenses"] },
  { id: "records", label: "기록", icon: "briefing", items: [
    "briefing", "qt", "resume", "mail",
  ] },
  { id: "settings", label: "관리", icon: "admin", items: ["admin"] },
];
const mobileGroupViews = (g) =>
  g.items.flatMap((it) => (typeof it === "string" ? [it] : it.views));
const mobileSubgroupOf = (g, sub) =>
  g.items.find((it) => typeof it !== "string" && it.views.includes(sub)) || null;
// 주식 하위 화면은 자산 > 주식으로 판정
const MENU_ALIAS = { sermon: "qt", project: "resume" };
const mobileSubView = (view) =>
  STOCK_GROUP.has(view) ? "stocks" : (MENU_ALIAS[view] || view);
const mobileGroupOf = (view) =>
  MOBILE_GROUPS.find((g) => mobileGroupViews(g).includes(mobileSubView(view))) || MOBILE_GROUPS[0];
// 그룹별 마지막 방문 메뉴 (그룹 탭을 누르면 그 메뉴로 복귀)
const mobileLastView = new Map();
// 하단 바 표시 상태: "top"=상위 5그룹, 그룹 id=그 그룹 하위 탭,
// "그룹id:묶음id"=묶음 안 탭 (하위 모드는 맨 앞 뒤로가기 포함)
// 하위 탭 상태의 뒤로가기(하단 바 버튼·기기 뒤로가기)는 상위 탭 전환이
// 아니라 무조건 홈으로 간다 (2026-12-21 사용자 지시)
let mobileNavMode = "top";
let mobileNavPin = null; // { view, mode }
let mobileNavRenderedKey = null;

function navButtonOf(view) {
  return document.querySelector(`#nav button[data-view="${view}"]`);
}
function navLabelOf(view) {
  const b = navButtonOf(view);
  return b ? b.textContent.replace(/^\d+/, "").trim() : TITLES[view];
}

const MOBILE_BACK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`;

const mobileNavDepth = (mode) =>
  mode === "top" ? 0 : mode.includes(":") ? 2 : 1;

// 하단 바 한 줄을 현재 모드(상위/하위/묶음)로 다시 그린다. 모드가 같으면 활성 표시만 갱신
function renderMobileNav(group, sub) {
  const main = $("#mobile-mainnav");
  if (!main) return;
  const swapped = mobileNavRenderedKey !== mobileNavMode;
  if (swapped) {
    const prevMode = mobileNavRenderedKey;
    mobileNavRenderedKey = mobileNavMode;
    // 인디케이터 위치 기억을 탭 집합별로 분리 (다른 집합에서 미끄러져 오지 않게)
    main.dataset.slideKey = mobileNavMode;
    main.classList.toggle("sub-mode", mobileNavMode !== "top");
    // 집합 교체는 pill 슬라이딩 대신 바 전체가 살짝 밀리며 페이드인
    if (prevMode != null) {
      const fwd = mobileNavDepth(mobileNavMode) > mobileNavDepth(prevMode);
      main.classList.remove("nav-swap-fwd", "nav-swap-back");
      void main.offsetWidth; // 리플로우로 애니메이션 재시작
      main.classList.add(fwd ? "nav-swap-fwd" : "nav-swap-back");
    }
    if (mobileNavMode === "top") {
      main.innerHTML = MOBILE_GROUPS.map((g) => {
        const svg = navButtonOf(g.icon)?.querySelector("svg")?.outerHTML || "";
        return `<button data-group="${g.id}">${svg}<span>${g.label}</span></button>`;
      }).join("");
      main.querySelectorAll("button[data-group]").forEach((b) =>
        b.addEventListener("click", () => {
          const g = MOBILE_GROUPS.find((x) => x.id === b.dataset.group);
          mobileNavPin = null;
          goToView(mobileLastView.get(g.id) || mobileGroupViews(g)[0]);
        }));
    } else {
      const [gid, sgid] = mobileNavMode.split(":");
      const g = MOBILE_GROUPS.find((x) => x.id === gid);
      const sg = sgid ? g.items.find((it) => typeof it !== "string" && it.id === sgid) : null;
      const tabs = sg
        ? sg.views.map((v) =>
            `<button class="mobile-subtab" data-view="${v}">${esc(navLabelOf(v))}</button>`)
        : g.items.map((it) => typeof it === "string"
            ? `<button class="mobile-subtab" data-view="${it}">${esc(navLabelOf(it))}</button>`
            : `<button class="mobile-subtab" data-subgroup="${it.id}">${esc(it.label)}</button>`);
      main.innerHTML =
        `<button class="mobile-back" aria-label="홈으로">${MOBILE_BACK_SVG}<span>뒤로</span></button>` +
        tabs.join("");
      main.querySelector(".mobile-back").addEventListener("click", () => {
        // 상위 탭으로 전환만 하지 않고 무조건 홈 화면으로 이동
        mobileNavPin = null;
        goToView("home");
      });
      main.querySelectorAll("button[data-view]").forEach((b) =>
        b.addEventListener("click", () => {
          mobileNavPin = null;
          goToView(b.dataset.view);
        }));
      main.querySelectorAll("button[data-subgroup]").forEach((b) =>
        b.addEventListener("click", () => {
          const item = g.items.find((it) => typeof it !== "string" && it.id === b.dataset.subgroup);
          mobileNavPin = null;
          goToView(mobileLastView.get(gid + ":" + item.id) || item.views[0]);
        }));
    }
  }
  main.querySelectorAll("button").forEach((b) => {
    let on = false;
    if (mobileNavMode === "top") on = b.dataset.group === group.id;
    else if (b.dataset.view) on = b.dataset.view === sub;
    else if (b.dataset.subgroup) {
      const sg = group.items.find((it) => typeof it !== "string" && it.id === b.dataset.subgroup);
      on = !!sg && sg.views.includes(sub);
    }
    b.classList.toggle("active", on);
    if (on && mobileNavMode !== "top") {
      b.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });
  // 교체로 지워진 인디케이터를 같은 프레임에 제자리에 (활성 탭 흰 글자만
  // 남는 공백 프레임 방지). 같은 집합 안 이동은 여기서 슬라이딩이 시작된다
  syncIndicatorNow(main);
  // 가로로 넘칠 때만 오른쪽 끝 페이드로 "더 있다"는 힌트를 준다
  main.classList.toggle("has-overflow",
    mobileNavMode !== "top" && main.scrollWidth > main.clientWidth + 1);
}

// 현재 화면 기준으로 하단 바 모드·활성 표시를 맞춘다.
// 소속 그룹에 하위가 있으면 가장 깊은 단계(묶음 안이면 묶음 탭)를 보여준다
// (새로고침해도 같은 상태). 단, 뒤로가기로 위 단계에 머무는 중이고
// 화면이 그대로면 그 단계를 유지한다.
function syncMobileNav(view) {
  const group = mobileGroupOf(view);
  const sub = mobileSubView(view);
  mobileLastView.set(group.id, sub);
  const sg = mobileSubgroupOf(group, sub);
  if (sg) mobileLastView.set(group.id + ":" + sg.id, sub);
  if (mobileNavPin && mobileNavPin.view === sub) {
    mobileNavMode = mobileNavPin.mode;
  } else {
    mobileNavPin = null;
    mobileNavMode = sg ? group.id + ":" + sg.id
      : mobileGroupViews(group).length > 1 ? group.id : "top";
  }
  renderMobileNav(group, sub);
}

// 로딩 셸의 고정 탭도 전환을 받는다 (렌더가 끝나면 실제 탭으로 교체됨)
function bindShellTabs(el, view) {
  el.querySelectorAll("[data-shell-stock]").forEach((b) =>
    b.addEventListener("click", () => goToView(b.dataset.shellStock)));
  el.querySelectorAll("[data-shell-note-kind]").forEach((b) =>
    b.addEventListener("click", () => goToView(b.dataset.shellNoteKind)));
  el.querySelectorAll("[data-shell-admin-tab]").forEach((b) =>
    b.addEventListener("click", () => {
      navigate(`/admin?tab=${b.dataset.shellAdminTab}`);
      el.innerHTML = viewShellHtml("admin");
      bindShellTabs(el, "admin");
    }));
  el.querySelectorAll("[data-shell-workout-tab]").forEach((b) =>
    b.addEventListener("click", () => {
      navigate(`/workout?tab=${b.dataset.shellWorkoutTab}`);
      el.innerHTML = viewShellHtml("workout");
      bindShellTabs(el, "workout");
      renderWorkout();
    }));
  el.querySelectorAll("[data-shell-cal-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      try { localStorage.setItem("kdj-cal-view", b.dataset.shellCalMode); } catch {}
      el.innerHTML = viewShellHtml("calendar");
      bindShellTabs(el, "calendar");
      renderCalendar();
    }));
  el.querySelector("[data-shell-back]")?.addEventListener("click", () => goToView(view));
}

async function show(view, opts = {}) {
  // 순번을 가드 대기 전에 잡는다: 빠른 연속 탭·뒤로가기에서 옛 이동이
  // 뒤늦게 화면과 히스토리를 덮어쓰지 않게 (스택 순서 꼬임 방지)
  const seq = ++showSeq;
  // 노트 자동 저장 등 이탈 가드: 다른 화면으로 떠날 때만 확인
  // (같은 메뉴 재클릭으로 상세→목록 복귀하는 prepare 이동도 확인)
  if (!opts.skipGuard && (view !== currentView || opts.prepare)
      && !(await checkLeaveGuard())) return;
  if (seq !== showSeq) return; // 더 새 이동이 시작됨 — 이 이동은 버린다
  opts.prepare?.();
  currentView = view;
  const navView = STOCK_GROUP.has(view) ? "stocks" : (MENU_ALIAS[view] || view);
  $$("#nav button").forEach((b) => b.classList.toggle("active", b.dataset.view === navView));
  syncMobileNav(view);
  $$(".view").forEach((v) => v.classList.add("hidden"));
  const el = $("#view-" + view);
  el.classList.remove("hidden");
  // 스크롤은 렌더 전에 맨 위로 (렌더 후 점프하면 화면이 겹쳐 보인다).
  // 뒤로가기 복원 위치가 있으면 렌더 후 그 자리로 간다
  if (pendingScrollRestore == null) window.scrollTo({ top: 0 });
  animateViewEnter(el);
  $("#page-title").textContent = TITLES[view];
  const isStockSub = view === "reports" || view === "tx";
  $("#crumb-mid")?.classList.toggle("hidden", !isStockSub);
  $("#crumb-mid-sep")?.classList.toggle("hidden", !isStockSub);
  document.title = (isStockSub ? "주식 · " : "") + TITLES[view] + " · KDJ Lighthouse";
  if (!NOTE_VIEW_KIND[view] && view !== "reports") navigate(ROUTES[view]);
  hideTip();
  // 전 페이지 공통: 제목·설명·탭 같은 고정 데이터는 진입 즉시 실제 요소로
  // 표시하고, 불러오는 값만 실제 배치·규격의 스켈레톤으로 둔다 (지연 없음).
  // 렌더러는 데이터가 도착하는 대로 해당 자리를 채운다.
  const noteKind = NOTE_VIEW_KIND[view];
  const detail = (noteKind && ["read", "edit"].includes(noteState(noteKind).mode))
    || (view === "reports" && reportState.mode === "read");
  el.setAttribute("aria-busy", "true");
  el.innerHTML = viewShellHtml(view, { detail });
  bindShellTabs(el, view);
  try {
    await renderers[view]();
    if (seq === showSeq) rendered.add(view);
  } catch (e) {
    // 이미 다른 화면으로 이동했으면 옛 렌더의 실패로 현재 화면을 덮지 않는다
    if (seq !== showSeq) return;
    rendered.delete(view);
    delete el.dataset.init;
    reportClientError(e, `view:${view}`);
    el.innerHTML = `${viewShellHtml(view, { detail, body: false })}
      <div class="card"><p class="empty">불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>
      <p style="text-align:center"><button class="btn" data-view-retry>다시 시도</button></p></div>`;
    bindShellTabs(el, view);
    el.querySelector("[data-view-retry]")?.addEventListener("click", () => show(view));
  } finally {
    if (seq === showSeq) el.removeAttribute("aria-busy");
  }
  if (pendingScrollRestore != null) {
    window.scrollTo({ top: pendingScrollRestore });
    pendingScrollRestore = null;
  }
}

setRouter({
  show,
  goToTab: goToView,
  navigate,
  getCurrentView: () => currentView,
});

// 테마 모드: system(기본 — 시스템 설정 추종) / light / dark.
// 선택은 localStorage + 서버 설정에 저장하고, 시스템 모드에서는 OS 변경을 실시간 반영한다.
const THEME_MODES = ["system", "light", "dark"];
const THEME_LABELS = { system: "시스템", light: "라이트", dark: "다크" };
const systemDarkMq = matchMedia("(prefers-color-scheme: dark)");
function themeMode() {
  try {
    const t = localStorage.getItem("kdj-theme-mode");
    return THEME_MODES.includes(t) ? t : "system";
  } catch { return "system"; }
}
function applyTheme(mode = themeMode()) {
  const dark = mode === "dark" || (mode === "system" && systemDarkMq.matches);
  document.documentElement.classList.toggle("dark", dark);
  const label = document.querySelector("#theme-toggle span");
  if (label) label.textContent = `테마 · ${THEME_LABELS[mode]}`;
  for (const id of ["#theme-toggle"]) {
    const btn = document.querySelector(id);
    if (btn) btn.title = `테마: ${THEME_LABELS[mode]} (눌러서 전환)`;
  }
  return mode;
}
function setThemeMode(mode, { save = true } = {}) {
  if (!THEME_MODES.includes(mode)) mode = "system";
  try { localStorage.setItem("kdj-theme-mode", mode); } catch {}
  applyTheme(mode);
  if (save) {
    // 서버에도 기록해 변경 기록/복원 대상 + 기기 간 공유
    apiWrite("/api/settings/theme", "PUT", { value: mode }, { silent: true }).catch(() => {});
  }
  return mode;
}
function toggleTheme() {
  const next = THEME_MODES[(THEME_MODES.indexOf(themeMode()) + 1) % THEME_MODES.length];
  setThemeMode(next);
}
systemDarkMq.addEventListener?.("change", () => {
  if (themeMode() === "system") applyTheme("system");
});
applyTheme();
// 서버에 저장된 테마 모드가 있으면 적용 (복원·다른 기기 선택 반영).
// 단, 이 기기에서 아직 고른 적 없으면 기본값인 시스템 추종을 유지한다.
loadSettings().then((s) => {
  let local = null;
  try { local = localStorage.getItem("kdj-theme-mode"); } catch {}
  if (local && THEME_MODES.includes(s.theme) && s.theme !== local) setThemeMode(s.theme, { save: false });
}).catch(() => {});

// 화면 밖에서 터진 JS 오류도 원문은 기록만 하고 화면에는 노출하지 않는다
window.addEventListener("error", (e) => {
  if (/^ResizeObserver loop /i.test(String(e?.message || ""))) return;
  reportClientError(e.error || e.message, "window");
});
window.addEventListener("unhandledrejection", (e) => reportClientError(e.reason, "promise"));

// 편집기 밖에 파일을 떨어뜨려도 브라우저가 파일을 열지 않게 막는다.
// 편집기 안 드롭은 editor.js가 삽입 위치를 표시하며 처리한다.
for (const type of ["dragover", "drop"]) {
  window.addEventListener(type, (e) => {
    if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault();
  });
}

// ---------- 앱 초기화 ----------
initMotion();
initCustomSelects();
initCalendarEvents();
initGlobalNotesSearch();

$$("[data-home]").forEach((el) => el.addEventListener("click", () => show("home")));
$("#crumb-mid")?.addEventListener("click", () => {
  show("stocks", { prepare: () => {
    reportState.mode = "list"; reportState.selectedId = null; reportState.enteredViaPush = false;
  } });
});
// 메뉴/탭 이동 공통 (UI_RULES 탭·상세 규칙): 탭을 전환하면 대상 탭은
// 이전에 보던 상세가 아니라 항상 목록부터 보여준다. 그룹 탭의 마지막
// 방문 메뉴 복귀도 마찬가지다. 상태 초기화는 show의 가드 통과 후
// (prepare)에 한다 — 가드 대기 중 다른 이동이 끼어들어도 순서가 안 꼬인다.
function goToView(view) {
  show(view, { prepare: () => {
    const kind = NOTE_VIEW_KIND[view];
    if (kind) {
      const st = noteState(kind);
      st.mode = "list"; st.selectedId = null;
      st.detailRenderedId = null; st.enteredViaPush = false;
    }
    if (view === "stocks" || view === "reports") {
      reportState.mode = "list"; reportState.selectedId = null; reportState.enteredViaPush = false;
    }
  } });
}
$$("#nav button").forEach((b) => b.addEventListener("click", () => goToView(b.dataset.view)));
renderMobileNav(MOBILE_GROUPS[0], "home");
// 모바일 데이터 새로고침: 현재 화면을 다시 불러와 서버 데이터로 새로 그린다
$("#data-refresh")?.addEventListener("click", (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.classList.add("spinning");
  location.reload();
});
// PC 사이드바 접기/펴기: 버튼 + 경계 드래그. 접힌 상태는 localStorage에
// 유지하고, 모바일(768px 이하)에서는 CSS가 접힘·핸들을 적용하지 않는다.
(function initSidebarCollapse() {
  const root = document.documentElement;
  const toggle = $("#sidebar-toggle");
  const resizer = $("#sidebar-resizer");
  if (!toggle || !resizer) return;
  // 접힌 상태에서도 메뉴를 알 수 있게 이름·툴팁 부여
  $$("#nav button").forEach((b) => {
    const label = b.textContent.trim().replace(/^\d+/, "");
    if (label) { b.title = label; b.setAttribute("aria-label", label); }
  });
  const syncToggle = () => {
    const collapsed = root.classList.contains("sidebar-collapsed");
    toggle.title = collapsed ? "사이드바 펴기" : "사이드바 접기";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    const span = toggle.querySelector("span");
    if (span) span.textContent = collapsed ? "펴기" : "접기";
  };
  const setCollapsed = (collapsed) => {
    root.classList.toggle("sidebar-collapsed", collapsed);
    root.style.removeProperty("--sidebar-w");
    try { localStorage.setItem("kdj-sidebar-collapsed", collapsed ? "1" : "0"); } catch {}
    syncToggle();
  };
  syncToggle();
  toggle.addEventListener("click", () =>
    setCollapsed(!root.classList.contains("sidebar-collapsed")));
  resizer.addEventListener("dblclick", () =>
    setCollapsed(!root.classList.contains("sidebar-collapsed")));
  // 경계 드래그: 너비가 포인터를 따라오고, 놓으면 임계값 기준으로 접힘/펼침 스냅
  resizer.addEventListener("pointerdown", (e) => {
    if (window.innerWidth <= 768) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add("dragging");
    document.body.style.cursor = "ew-resize";
    document.body.style.userSelect = "none";
    const onMove = (ev) => {
      const w = Math.max(56, Math.min(260, ev.clientX));
      root.style.setProperty("--sidebar-w", `${w}px`);
      // 드래그 중에도 임계값을 넘으면 아이콘 모드로 미리 전환
      root.classList.toggle("sidebar-collapsed", w < 140);
      syncToggle();
    };
    const onUp = (ev) => {
      resizer.removeEventListener("pointermove", onMove);
      resizer.removeEventListener("pointerup", onUp);
      resizer.removeEventListener("pointercancel", onUp);
      resizer.classList.remove("dragging");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setCollapsed(ev.clientX < 140);
    };
    resizer.addEventListener("pointermove", onMove);
    resizer.addEventListener("pointerup", onUp);
    resizer.addEventListener("pointercancel", onUp);
  });
})();

$("#theme-toggle")?.addEventListener("click", toggleTheme);

// 모바일 입력 중(키보드 올라옴)에는 하단 네비바를 숨긴다 (키보드 위 공간 낭비 방지).
// 텍스트 입력·편집 영역 포커스 + visualViewport 축소(키보드)로 감지하고,
// 입력이 끝나거나 키보드를 내리면 다시 보인다.
(function initKeyboardNavHide() {
  const EDITABLE = 'textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]):not([type="submit"])';
  let kbDismissed = false; // 포커스는 유지한 채 키보드만 내린 상태
  const isEditable = (el) => !!el?.closest?.(EDITABLE);
  const update = () => {
    const open = isEditable(document.activeElement) && !kbDismissed;
    document.body.classList.toggle("kb-open", open);
  };
  document.addEventListener("focusin", () => { kbDismissed = false; update(); });
  document.addEventListener("focusout", () => setTimeout(update, 0));
  const vv = window.visualViewport;
  if (vv) {
    let shrunk = false;
    vv.addEventListener("resize", () => {
      const nowShrunk = window.innerHeight - vv.height > 120;
      if (shrunk && !nowShrunk && isEditable(document.activeElement)) kbDismissed = true;
      if (nowShrunk) kbDismissed = false;
      shrunk = nowShrunk;
      update();
    });
  }
})();

let popSeq = 0;
let popRestoring = false; // 가드 취소로 되돌리는 이동의 popstate는 무시
// 모바일 하위 메뉴 탭(일정/자산/기록 그룹)에 들어간 상태인지.
// 이 상태에서 기기 뒤로가기를 누르면 직전 화면이 아니라 홈으로 간다.
// PC(768px 초과)와 홈·설정(하위 탭 없음)은 기존 히스토리 동작 유지.
const inMobileSubTab = () =>
  matchMedia("(max-width: 768px)").matches
  && currentView !== "home"
  && mobileGroupViews(mobileGroupOf(currentView)).length > 1;
window.addEventListener("popstate", async (e) => {
  if (popRestoring) { popRestoring = false; return; }
  // 도착 지점을 이벤트 시점에 고정한다 (가드 대기 중 또 뒤로가면
  // 그쪽 핸들러가 최종 지점을 맡고 이 핸들러는 버려진다)
  const targetPath = location.pathname + location.search;
  const targetIdx = Number.isInteger(e.state?.idx) ? e.state.idx : null;
  const direction = targetIdx == null ? -1 : Math.sign(targetIdx - histIdx);
  const backToHome = direction < 0 && inMobileSubTab();
  // 해시(#block=)만 바뀐 이동은 화면 전환이 아니다
  if (targetPath === lastPath) return;
  const seq = ++popSeq;
  // 모달이 열려 있으면 뒤로가기는 모달 닫기부터 (화면·스택은 그대로 복원)
  if (closeTopModal()) {
    if (direction !== 0) { popRestoring = true; history.go(-direction); }
    return;
  }
  if (!(await checkLeaveGuard())) {
    if (seq !== popSeq) return;
    // 이동 취소: 새 항목을 push하지 말고 왔던 방향으로 되돌아간다.
    // push로 복원하면 같은 화면 항목이 중복돼 뒤로가기가 제자리걸음한다.
    if (direction !== 0) { popRestoring = true; history.go(-direction); }
    return;
  }
  if (seq !== popSeq) return;
  histIdx = targetIdx ?? histIdx + direction;
  if (backToHome) {
    // 도착한 히스토리 항목을 홈으로 replace — 새 항목 push 없이 홈 표시,
    // 앞으로가기는 원래 다음 항목으로 그대로 간다
    history.replaceState({ idx: histIdx }, "", "/");
    lastPath = "/";
    pendingScrollRestore = null;
    await show("home", { skipGuard: true });
    return;
  }
  lastPath = targetPath;
  const r = parseRoute(location.pathname) || { view: "home", noteId: null };
  applyRouteState(r);
  pendingScrollRestore = e.state?.scrollY ?? null;
  // 렌더 중 navigate()는 현재 URL과 같은 경로라 중복 push되지 않는다
  await show(r.view, { skipGuard: true });
});

(function initRoute() {
  const r = parseRoute(location.pathname);
  if (!r) {
    history.replaceState({ idx: histIdx }, "", "/");
    lastPath = "/";
    show("home");
    return;
  }
  applyRouteState(r);
  show(r.view);
})();

// 서비스워커: 정적 파일만 네트워크 우선 캐시 + 오프라인 안내 (sw.js).
// API·인증 응답은 캐시하지 않는다. 앱이 다시 보일 때 업데이트를 확인한다.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  // 배포 후 이미 열려 있는 화면이 옛 JS를 계속 쓰지 않게, 새 서비스워커가
  // 제어권을 넘겨받으면 한 번 새로고침한다. 입력 중이면 방해하지 않고
  // 다음에 앱으로 돌아올 때 새로고침한다 (미저장 변경은 beforeunload 가드).
  const hadController = !!navigator.serviceWorker.controller;
  let reloadPending = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return;
    const ae = document.activeElement;
    const editing = ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName));
    if (editing && !document.hidden) { reloadPending = true; return; }
    location.reload();
  });
  navigator.serviceWorker.register("/sw.js").then((reg) => {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if (reloadPending) { reloadPending = false; location.reload(); return; }
      reg.update().catch(() => {});
    });
  }).catch(() => {});
}
