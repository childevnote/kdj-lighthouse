// 공통 유틸리티 · 포맷터 · HTTP 클라이언트 · 데이터 캐시 · 라우터 브릿지

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export const won = (n) => (n == null ? "-" : Math.round(n).toLocaleString("ko-KR") + "원");
export const wonShort = (n) => {
  if (n == null) return "-";
  const a = Math.abs(n);
  if (a >= 1e8) return (n / 1e8).toFixed(2) + "억";
  if (a >= 1e4) return Math.round(n / 1e4).toLocaleString("ko-KR") + "만";
  return Math.round(n).toLocaleString("ko-KR");
};
export const pct = (n, d = 2) => (n == null ? "-" : (n * 100).toFixed(d) + "%");
export const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "");
export const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const num = (n, d = 2) =>
  n == null ? "-" : Number(n).toLocaleString("ko-KR", { maximumFractionDigits: d });

export const PALETTE = [
  "#111827", "#1e40af", "#166534", "#92400e", "#5b21b6", "#9d174d",
  "#155e75", "#3f6212", "#991b1b", "#3730a3", "#115e59", "#6b21a8",
];
export const colorOf = (i) => PALETTE[i % PALETTE.length];

export const NOTION_TAG_FG = {
  default: "#787774", gray: "#787774", brown: "#9f6b53", orange: "#d9730d",
  yellow: "#cb912f", green: "#448361", blue: "#337ea9", purple: "#9065b0",
  pink: "#c14c8a", red: "#d44c47",
  "orange-deep": "#e8590c", violet: "#7c3aed",
  indigo: "#4f46e5", mint: "#0d9488", crimson: "#be123c", slate: "#64748b", rose: "#e11d78", lavender: "#a78bca", amber: "#d97706", steel: "#5b7a99", graphite: "#525252", olive: "#65a30d", lime: "#84cc16", cyan: "#0891b2", peach: "#f08c4a", coral: "#f0654a", gold: "#b8860b", teal: "#0f766e", scarlet: "#dc2626", sky: "#0284c7", flame: "#ea580c",
};

export const DOW = ["일", "월", "화", "수", "목", "금", "토"];

export const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const todayIso = () => iso(new Date());
export const addDaysIso = (dayIso, n) => {
  const d = new Date(dayIso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const dayDiff = (a, b) =>
  Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 864e5);

// ---------- 라우트 메타 · 브릿지 (순환 참조 방지) ----------
export const TITLES = {
  home: "홈", stocks: "주식", assets: "자산", calendar: "일정", expenses: "지출",
  tx: "거래내역", reports: "리포트", qt: "묵상", sermon: "묵상",
  resume: "CV", project: "CV", worklog: "업무",
  briefing: "보고", mail: "메일", admin: "관리", workout: "운동",
};
export const ROUTES = {
  home: "/", stocks: "/stocks", assets: "/assets", calendar: "/schedule", expenses: "/expenses",
  tx: "/transactions", reports: "/reports", qt: "/qt", sermon: "/sermon",
  resume: "/resume", project: "/projects", worklog: "/worklog",
  briefing: "/briefing", mail: "/mail", admin: "/admin", workout: "/workout",
};
export const PATH_TO_VIEW = Object.fromEntries(Object.entries(ROUTES).map(([v, p]) => [p, v]));
export const NOTE_VIEW_KIND = {
  qt: "qt", sermon: "sermon", resume: "resume", project: "project",
  worklog: "worklog", briefing: "briefing", mail: "mail",
};

const routerBridge = {
  show: async () => {},
  goToTab: async () => {},
  navigate: () => {},
  getCurrentView: () => "home",
};
export function setRouter(impl) {
  Object.assign(routerBridge, impl);
}
export const showView = (view) => routerBridge.show(view);
// 탭/메뉴 전환 전용: 대상 탭 상세 상태를 초기화해 항상 목록부터 보여준다
// (상세 열기처럼 상태를 먼저 세팅하는 이동은 showView를 쓴다)
export const goToTabView = (view) => routerBridge.goToTab(view);
// 화면 이탈 가드: 노트 자동 저장처럼 떠나기 전 마무리가 필요한 화면이 등록한다.
// fn이 false를 반환하면 이동을 취소한다 (async 가능).
let leaveGuard = null;
export function setLeaveGuard(fn) { leaveGuard = fn; }
export async function checkLeaveGuard() {
  if (!leaveGuard) return true;
  const fn = leaveGuard;
  const ok = await fn();
  if (ok && leaveGuard === fn) leaveGuard = null;
  return !!ok;
}
export const navigateTo = (path, opts) => routerBridge.navigate(path, opts);
export const getCurrentView = () => routerBridge.getCurrentView();

// ---------- 에러 표시·기록 ----------
// 원문 에러(JS 예외·서버 내부 메시지)는 화면에 그대로 노출하지 않는다.
// 한글 안내 문구만 통과시키고, 나머지는 공통 안내로 바꾼다. 원문은
// reportClientError로 api_errors에 남겨 관리 페이지에서 해석해 본다.
const TECHNICAL_RE = /null is not|undefined is not|is not a function|is not an object|Cannot read|Cannot set|TypeError|ReferenceError|SyntaxError|Failed to fetch|NetworkError|Load failed|\/api\/|evaluating|\bat \w+ \(/i;
export function friendlyErrorMessage(e, fallback = "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.") {
  const msg = String(e?.message ?? e ?? "").trim();
  if (msg && /[가-힣]/.test(msg) && !TECHNICAL_RE.test(msg) && msg.length <= 160) return msg;
  return fallback;
}
const reportedErrors = new Map();
export function reportClientError(e, context = "") {
  try {
    const message = String(e?.message ?? e ?? "").slice(0, 1000);
    if (!message || typeof fetch === "undefined") return;
    const key = context + "|" + message.slice(0, 160);
    const now = Date.now();
    if (now - (reportedErrors.get(key) || 0) < 10 * 60 * 1000) return;
    reportedErrors.set(key, now);
    fetch("/api/client-error", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message,
        stack: String(e?.stack || "").slice(0, 4000),
        context: String(context || "").slice(0, 120),
        path: typeof location !== "undefined" ? location.pathname : "",
      }),
      keepalive: true,
    }).catch(() => {});
  } catch { /* 기록 실패가 화면을 막지 않음 */ }
}

// ---------- HTTP 클라이언트 ----------
async function fetchOrFriendly(path, init) {
  try {
    return await fetch(path, init);
  } catch {
    throw new Error("네트워크 연결을 확인해 주세요.");
  }
}
async function throwFriendly(r) {
  const d = await r.json().catch(() => null);
  // 5xx·기술 메시지는 서버가 api_errors에 기록하므로 화면에는 공통 안내만
  if (r.status >= 500) throw new Error("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  throw new Error(friendlyErrorMessage(d?.error || ""));
}
export async function api(path) {
  const r = await fetchOrFriendly(path);
  if (!r.ok) await throwFriendly(r);
  return r.json();
}

// ---------- 쓰기 로딩 표시 (상단 진행 바 + 버튼 스피너 + 모달 dim) ----------
let writeCount = 0;
let lastClickedBtn = null;
let lastClickAt = 0;
let loadingBtn = null;
let loadingModal = null;
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("button");
    if (b) { lastClickedBtn = b; lastClickAt = Date.now(); }
  }, true);
}
function writeIndicator(on) {
  if (typeof document === "undefined") return;
  let bar = document.getElementById("write-progress");
  if (on) {
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "write-progress";
      document.body.appendChild(bar);
    }
    bar.classList.add("on");
    // 방금 누른 버튼을 로딩 상태로 (중복 클릭 방지)
    if (!loadingBtn && lastClickedBtn && Date.now() - lastClickAt < 2000 && !lastClickedBtn.disabled) {
      loadingBtn = lastClickedBtn;
      loadingBtn.dataset.origText = loadingBtn.textContent;
      loadingBtn.disabled = true;
      loadingBtn.classList.add("btn-loading");
      if (/저장|삭제|등록|추가|확인|적용|되돌리기|복원/.test(loadingBtn.dataset.origText)) {
        loadingBtn.textContent = "저장 중…";
      }
      loadingModal = loadingBtn.closest(".modal");
      loadingModal?.classList.add("modal-busy");
    }
  } else {
    bar?.classList.remove("on");
    if (loadingBtn) {
      loadingBtn.disabled = false;
      loadingBtn.classList.remove("btn-loading");
      if (loadingBtn.dataset.origText != null) loadingBtn.textContent = loadingBtn.dataset.origText;
      delete loadingBtn.dataset.origText;
      loadingBtn = null;
    }
    loadingModal?.classList.remove("modal-busy");
    loadingModal = null;
  }
}

// opts.silent: 토글·테마·배치처럼 화면이 먼저 바뀌는 백그라운드 저장은
// 진행 바·버튼 비활성화 없이 조용히 보낸다 (전환 지연 체감 제거).
// 생성 POST 중복 방지: 같은 요청이 진행 중이면 새 요청을 보내지 않고
// 진행 중인 응답을 공유한다 (더블클릭·재시도 중복 행 방지).
// 서버에도 멱등 키를 보내 같은 키 재전송이 중복 행을 만들지 않게 한다.
const inFlightCreates = new Map();
const CREATE_PATHS = new Set(["/api/events", "/api/expenses", "/api/notes",
  "/api/assets", "/api/registry", "/api/files"]);
export async function apiWrite(path, method, body, opts = {}) {
  const isCreate = method === "POST" && CREATE_PATHS.has(path);
  const flightKey = isCreate ? path + "\n" + JSON.stringify(body || {}) : null;
  if (flightKey && inFlightCreates.has(flightKey)) return inFlightCreates.get(flightKey);
  const run = (async () => {
    const silent = !!opts.silent;
    if (!silent) { writeCount++; writeIndicator(true); }
    try {
      const headers = { "content-type": "application/json" };
      if (isCreate && globalThis.crypto?.randomUUID) {
        headers["idempotency-key"] = crypto.randomUUID();
      }
      const r = await fetchOrFriendly(path, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        keepalive: !!opts.keepalive,
      });
      if (!r.ok) await throwFriendly(r);
      return r.json().catch(() => ({}));
    } finally {
      if (!silent && --writeCount <= 0) { writeCount = 0; writeIndicator(false); }
    }
  })();
  if (flightKey) {
    inFlightCreates.set(flightKey, run);
    run.finally(() => inFlightCreates.delete(flightKey)).catch(() => {});
  }
  return run;
}

// ---------- 데이터 캐시 (중복 요청 방지) ----------
const cache = {
  summary: null,
  reports: null,
  holdings: null,
  expenses: null,
  settings: null,
};

export function loadSummary() {
  return (cache.summary ??= api("/api/summary").catch((e) => { cache.summary = null; throw e; }));
}
export function loadReports() {
  return (cache.reports ??= api("/api/reports?limit=500")
    .then((d) => d.reports)
    .catch((e) => { cache.reports = null; throw e; }));
}
export function loadHoldings() {
  return (cache.holdings ??= api("/api/holdings")
    .then((d) => d.holdings)
    .catch((e) => { cache.holdings = null; throw e; }));
}
export function loadExpenses() {
  return (cache.expenses ??= api("/api/expenses")
    .then((d) => d.expenses)
    .catch((e) => { cache.expenses = null; throw e; }));
}
const expenseMonthCache = new Map();
let expenseSummaryCache = null;
export function loadExpensesMonth(month, { includeSummary = false } = {}) {
  const key = /^\d{4}-(0[1-9]|1[0-2])$/.test(month || "") ? month : todayIso().slice(0, 7);
  if (!includeSummary && expenseMonthCache.has(key)) {
    return expenseMonthCache.get(key);
  }
  if (includeSummary && expenseMonthCache.has(key) && expenseSummaryCache) {
    return Promise.all([expenseMonthCache.get(key), expenseSummaryCache]).then(([rows, months]) => ({
      expenses: rows, month: key, months,
    }));
  }
  const qs = `month=${encodeURIComponent(key)}${includeSummary ? "&include_summary=1" : ""}`;
  const req = api("/api/expenses?" + qs).then((d) => {
    const resolved = d.month || key;
    const rowsP = Promise.resolve(d.expenses || []);
    expenseMonthCache.set(resolved, rowsP);
    if (resolved !== key && !includeSummary) expenseMonthCache.set(key, rowsP);
    if (includeSummary && Array.isArray(d.months)) {
      expenseSummaryCache = Promise.resolve(d.months);
    }
    return d;
  }).catch((e) => {
    if (!includeSummary) expenseMonthCache.delete(key);
    throw e;
  });
  if (!includeSummary) {
    const arrP = req.then((d) => d.expenses || []);
    expenseMonthCache.set(key, arrP);
    return arrP;
  }
  return req;
}
export function invalidateExpenses() {
  cache.expenses = null;
  expenseMonthCache.clear();
  expenseSummaryCache = null;
}
export function loadSettings() {
  return (cache.settings ??= api("/api/settings")
    .then((d) => d.settings || {})
    .catch(() => { cache.settings = null; return {}; }));
}
export function invalidateSettings() {
  cache.settings = null;
}
// 백그라운드 저장 후 캐시를 비우지 않고 값만 갱신 (다음 화면 재조회 방지)
export function updateSettingsCache(partial) {
  if (cache.settings && typeof cache.settings === "object") {
    cache.settings = cache.settings.then
      ? cache.settings.then((s) => Object.assign(s, partial))
      : Object.assign(cache.settings, partial);
  }
}

export function reportSeries(reports, field) {
  return reports
    .filter((r) => r.kind === "총수익률" && r[field] != null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((r) => ({ x: r.date, y: r[field] }));
}

// 행 실지출(혜택 차감 후): actual은 혜택 차감 전 기준액(택시는 0)이라
// 할인·적립을 빼야 화면 실지출·총실지출 누적과 일치한다.
// actual이 비어 있으면 금액을 기준액으로 본다.
export const expenseNet = (e) =>
  (e?.actual ?? e?.amount ?? 0) - (e?.card_discount || 0) - (e?.prime || 0);

// 카드 실적: 해당 월 신용카드·토스페이·페이스페이 행의 결제 금액(amount) 합계.
// 할인·적립은 빼지 않는다. 홈·지출 카드 합계와 MD 내보내기가 같은 행을 쓰도록
// 행 선별을 여기 하나로 둔다.
export const CARD_PERF_METHODS = ["신용카드", "토스페이", "페이스페이"];
export function cardPerfRows(expenses, month) {
  return (expenses || [])
    .filter((e) => String(e?.paid_at || "").slice(0, 7) === month
      && CARD_PERF_METHODS.includes(e?.method))
    .sort((a, b) => {
      const ka = String(a.paid_at || ""), kb = String(b.paid_at || "");
      return ka < kb ? -1 : ka > kb ? 1 : (a.id || 0) - (b.id || 0);
    });
}
export const cardPerfTotal = (rows) =>
  (rows || []).reduce((sum, e) => sum + (e.amount || 0), 0);

const mdCell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
export function cardPerfMarkdown(expenses, month) {
  const rows = cardPerfRows(expenses, month);
  const total = cardPerfTotal(rows);
  const monthLabel = /^\d{4}-\d{2}$/.test(month || "")
    ? `${month.slice(0, 4)}년 ${+month.slice(5, 7)}월` : String(month || "");
  const lines = [
    `# ${monthLabel} 카드 실적 내역`,
    "",
    `- 합계: ${won(total)} (${rows.length}건)`,
    `- 포함 종류: ${CARD_PERF_METHODS.join(" · ")}`,
    "- 산식: 해당 월 포함 종류 행의 결제 금액 합계입니다. 할인·적립은 차감하지 않습니다.",
    "",
    "| 결제일시 | 이름 | 종류 | 유형 | 금액 | 할인 | 적립 | 실지출 | 기록 출처 |",
    "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
    ...rows.map((e) => `| ${mdCell(String(e.paid_at || "").slice(0, 16).replace("T", " "))} | ${mdCell(e.name)} | ${mdCell(e.method)} | ${mdCell(e.category)} | ${won(e.amount)} | ${e.card_discount ? won(e.card_discount) : "-"} | ${e.prime ? won(e.prime) : "-"} | ${won(expenseNet(e))} | ${mdCell(e.source)} |`),
    "",
    `| 합계 | ${rows.length}건 |  |  | ${won(total)} |  |  |  |  |`,
    "",
  ];
  return lines.join("\n");
}

export function downloadCardPerfMarkdown(expenses, month) {
  const blob = new Blob([cardPerfMarkdown(expenses, month)],
    { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `카드실적-${month}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 부호 붙인 원화 (전일대비 증감 표시용)
export const signedWon = (n) => (n == null ? "-" : (n > 0 ? "+" : "") + won(n));

// 날짜별 전일대비 총수익금 증감(원화): (총평가금-원금)의 직전 리포트 대비 차이.
// 원금 변동(매수·입금)은 제외되므로 순수 손익 증감이다. 첫 리포트는 없음(null).
export function pnlDiffByDate(reports) {
  const rows = reports
    .filter((r) => r.kind === "총수익률" && r.total_eval_krw != null && r.principal_krw != null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const map = new Map();
  rows.forEach((r, i) => {
    if (!i) return;
    const prev = rows[i - 1];
    map.set(r.date, (r.total_eval_krw - r.principal_krw) - (prev.total_eval_krw - prev.principal_krw));
  });
  return map;
}

// ---------- 검색 공통 (디바운스 + 한글 IME 조합 가드) ----------
export const includesCI = (hay, q) =>
  String(hay ?? "").toLowerCase().includes(String(q).trim().toLowerCase());

export function bindSearchInput(input, onSearch, delay = 250) {
  if (!input) return;
  let timer = null;
  let composing = false;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => onSearch(input.value.trim()), delay);
  };
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; schedule(); });
  input.addEventListener("input", (e) => {
    if (composing || e.isComposing) return;
    schedule();
  });
  input.addEventListener("search", schedule);
}

export const cleanSnippet = (t) =>
  String(t || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*`[\]()!|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

// ---------- 페이징 (30건 단위 공통) ----------
export const PAGE_SIZE = 30;

export function pageFromUrl() {
  const n = parseInt(new URLSearchParams(location.search).get("page") || "1", 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function setPageUrl(page) {
  const url = new URL(location.href);
  if (page > 1) url.searchParams.set("page", page);
  else url.searchParams.delete("page");
  history.replaceState(history.state, "", url.pathname + url.search);
}

const PAGER_CSS = `
.pager{display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;margin:14px 0 4px}
.pager button{min-width:34px;height:34px;padding:0 10px;border:1px solid var(--border,#e3e6ea);
  background:var(--card,#fff);color:inherit;border-radius:8px;cursor:pointer;font:inherit;font-size:13px}
.pager button:hover:not(:disabled){border-color:var(--muted,#9ca3af)}
.pager button.active{background:#111827;color:#fff;border-color:#111827;font-weight:700}
html.dark .pager button.active{background:#f9fafb;color:#111827;border-color:#f9fafb}
.pager button:disabled{opacity:.35;cursor:default}
.pager .pager-gap{color:var(--muted,#9ca3af);padding:0 2px}
@media (max-width:640px){.pager button{min-width:32px;height:36px;padding:0 8px}}`;

function ensurePagerCss() {
  if (document.getElementById("pager-css")) return;
  const st = document.createElement("style");
  st.id = "pager-css";
  st.textContent = PAGER_CSS;
  document.head.appendChild(st);
}

// 페이지 번호 목록 (모바일 축약: 현재 ±1 + 처음/끝)
export function pageNumbers(page, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const set = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const out = [];
  let prev = 0;
  for (const n of [...set].sort((a, b) => a - b)) {
    if (prev && n - prev > 1) out.push("…");
    out.push(n);
    prev = n;
  }
  return out;
}

export function pagerHtml(page, total, per = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil((total || 0) / per));
  if (!total) return "";
  const nums = pageNumbers(page, pages).map((n) =>
    n === "…" ? '<span class="pager-gap">…</span>'
      : `<button data-page="${n}" class="${n === page ? "active" : ""}" ${n === page ? 'aria-current="page"' : ""}>${n}</button>`
  ).join("");
  return `<nav class="pager" aria-label="페이지">
    <button data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>이전</button>
    ${nums}
    <button data-page="${page + 1}" ${page >= pages ? "disabled" : ""}>다음</button>
  </nav>`;
}

// container 안의 페이저 클릭 바인딩. onPage(page) 호출, 목록 상단 스크롤은 호출측에서.
export function bindPager(container, onPage) {
  ensurePagerCss();
  container?.querySelectorAll(".pager button[data-page]").forEach((b) =>
    b.addEventListener("click", () => {
      const p = Number(b.dataset.page);
      if (p > 0 && !b.disabled) onPage(p);
    }));
}

export const pageSlice = (list, page, per = PAGE_SIZE) =>
  list.slice((page - 1) * per, page * per);

export const clampPage = (page, total, per = PAGE_SIZE) =>
  Math.min(Math.max(1, page || 1), Math.max(1, Math.ceil((total || 0) / per)));

// 표/목록 좌상단 총 개수. label이 있으면 "검색 결과 총 12건"처럼 기준을 밝힌다.
export function listCountHtml(total, { label = "", unit = "건" } = {}) {
  const head = label ? `${esc(label)} ` : "";
  return `<div class="list-count">${head}총 <b>${num(total ?? 0, 0)}</b>${unit}</div>`;
}
