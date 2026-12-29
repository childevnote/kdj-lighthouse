// 지출 대시보드 · 지출 추가/수정 모달
import {
  $, $$, api, apiWrite, esc, won, wonShort, iso, todayIso,
  NOTION_TAG_FG, loadExpenses, loadExpensesMonth, invalidateExpenses, loadSettings, invalidateSettings,
  updateSettingsCache,
  includesCI, bindSearchInput, PAGE_SIZE, pagerHtml, bindPager,
  pageFromUrl, setPageUrl, clampPage, pageSlice, listCountHtml,
  friendlyErrorMessage, expenseNet, showView, getCurrentView,
  cardPerfRows, cardPerfTotal, downloadCardPerfMarkdown,
} from "../core.js";
import {
  card, statCard, lineChart, mountLineCharts, donutChart, barChart,
  bindTips, openGenericModal, openInfoModal, closeInfoModal, showAlert, viewShellHtml, skeletonHtml, flashAndFocus,
} from "../ui.js";
import { detailRow, detailList, pageHead, cardPerfExportButton } from "../components.js";
import { computeMonthBudgetStats } from "../domain/finance-math.js";

const EXPENSE_CATEGORIES = {
  "커피전문점": "orange", "주점": "red", "베이커리": "blue", "편의점": "brown",
  "쇼핑": "green", "미용": "pink", "약국": "gray", "교통": "red", "구독": "default",
  "선물": "gray", "여행": "red", "회비": "green", "경조사": "red", "기타": "yellow",
  "식비": "purple", "통신": "red",
};
const EXPENSE_METHODS = {
  "페이코": "red", "카카오페이": "yellow", "신용카드": "default", "현금": "green",
  "포인트": "purple", "계좌이체": "brown", "계좌결제": "gray", "페이스페이": "blue", "토스페이": "blue", "토스카드": "pink",
};

const EXPENSE_SOURCES = {
  "자동입력": "blue", "수동입력": "gray", "사진입력": "purple", "이관입력": "brown",
};
// 지출 도넛은 일정 분류 색상과 별개로 진한 톤 사용 (UI_RULES 색상 규칙)
const DEEP_TAG_FG = {
  default: "#57534e", gray: "#57534e", brown: "#7c4a2d", orange: "#9a3412",
  yellow: "#854d0e", green: "#166534", blue: "#1e40af", purple: "#5b21b6",
  pink: "#9d174d", red: "#991b1b",
};
const deepColor = (name) => DEEP_TAG_FG[name] || NOTION_TAG_FG[name] || DEEP_TAG_FG.default;
const expTag = (v, map) => (v ? `<span class="badge tag-${map[v] || "default"}">${esc(v)}</span>` : "");
const expMonthOf = (e) => String(e.paid_at || "").slice(0, 7);

let expenseMonth = null;
let expenseQuery = "";
let expenseDate = ""; // 검색 조건 결제일 (YYYY-MM-DD, 빈 값이면 날짜 제한 없음)
let expensePage = null; // null이면 URL에서 읽음
let pendingExpenseId = null; // 전역 검색에서 넘어온 지출 건 (해당 월·페이지로 이동해 강조)
let expenseScrollAnchor = null; // 수정 중 행의 화면 위치 (낙관적 렌더·서버 재조회 렌더에서 복원)
const expandedExpenseIds = new Set(); // 모바일에서 할인·적립·누적을 펼친 행
// 목록 컬럼 필터·정렬 상태 (UI_RULES: 유형·종류·기록 출처는 선택 필터,
// 결제일시·금액·할인·적립·실지출은 오름차순 → 내림차순 → 정렬 해제 순환)
const EXPENSE_FILTER_COLUMNS = [
  { key: "category", label: "유형", values: EXPENSE_CATEGORIES },
  { key: "method", label: "종류", values: EXPENSE_METHODS },
  { key: "source", label: "기록 출처", values: EXPENSE_SOURCES },
];
const EXPENSE_SORT_COLUMNS = [
  { key: "paid_at", label: "결제일시" },
  { key: "amount", label: "금액" },
  { key: "card_discount", label: "할인" },
  { key: "prime", label: "적립" },
  { key: "net", label: "실지출" },
];
const expenseFilters = { category: "", method: "", source: "" };
let expenseSort = { key: null, dir: "asc" };
const expenseFilterValue = (e, key) => e[key] || "__none__";
const expenseSortValue = (e, key) => key === "paid_at" ? String(e.paid_at || "")
  : key === "net" ? expenseNet(e) : Number(e[key] || 0);

// 모달 스크롤 잠금 중에는 window.scrollY가 아니라 body top에 원래 위치가 들어 있다.
function effectiveScrollY() {
  if (document.body.classList.contains("scroll-locked")) {
    const y = parseFloat(document.body.style.top);
    if (Number.isFinite(y)) return Math.max(0, -y);
  }
  return window.scrollY || 0;
}

function captureExpenseScrollAnchor(item, row) {
  if (!item) return null;
  return {
    id: item.id,
    followRow: !!row,
    top: row ? row.getBoundingClientRect().top : null,
    scrollY: effectiveScrollY(),
  };
}

function restoreExpenseScrollAnchor(anchor, root) {
  if (!anchor || expenseScrollAnchor !== anchor) return;
  const row = anchor.followRow
    ? root.querySelector(`[data-expense="${anchor.id}"]`) : null;
  let targetY = anchor.scrollY;
  if (row && anchor.top != null) {
    targetY = effectiveScrollY() + row.getBoundingClientRect().top - anchor.top;
  }
  targetY = Math.max(0, targetY);
  anchor.scrollY = targetY;
  if (document.body.classList.contains("scroll-locked")) {
    // 모달이 닫힐 때 스크롤 잠금 해제가 이 위치로 복원한다.
    document.body.style.top = `-${targetY}px`;
  } else {
    window.scrollTo(0, targetY);
  }
}

async function renderExpensesAndSettleAnchor(anchor) {
  try {
    await renderExpenses();
  } finally {
    if (expenseScrollAnchor === anchor) expenseScrollAnchor = null;
  }
}

// 전역 검색 지출 결과 클릭: 지출 화면 해당 건으로 이동
export async function openExpenseById(id) {
  expenseScrollAnchor = null;
  pendingExpenseId = Number(id);
  if (getCurrentView() !== "expenses") await showView("expenses");
  else await renderExpenses();
}

let expensesRenderSeq = 0;
export async function renderExpenses() {
  const seq = ++expensesRenderSeq;
  const el = $("#view-expenses");
  const scrollAnchor = expenseScrollAnchor;
  // 스켈레톤으로 본문이 짧아지는 동안 문서 높이가 줄면 브라우저가
  // 스크롤 위치를 최대값으로 잘라내므로, 수정 중에는 기존 높이를 유지한다.
  if (scrollAnchor && el.offsetHeight) el.style.minHeight = `${el.offsetHeight}px`;
  // 고정 제목·필터는 유지하고 값 영역만 스켈레톤으로 되돌린다 (검색 포커스 보존)
  const filters = el.querySelector(":scope > .filters");
  if (filters && el.querySelector(":scope > .page-head")) {
    let node = filters.nextElementSibling;
    while (node) { const next = node.nextElementSibling; node.remove(); node = next; }
    filters.insertAdjacentHTML("afterend",
      `<div class="view-shell-body" role="status" aria-label="불러오는 중입니다.">${skeletonHtml("expenses", { head: false, filters: false })}</div>`);
  } else {
    el.innerHTML = viewShellHtml("expenses");
  }
  const curMonth = todayIso().slice(0, 7);
  if (pendingExpenseId != null) {
    const found = await api(`/api/expenses?id=${encodeURIComponent(pendingExpenseId)}`).catch(() => null);
    if (seq !== expensesRenderSeq) return;
    const hit = found?.expenses?.[0];
    if (hit) {
      expenseMonth = expMonthOf(hit) || expenseMonth || curMonth;
      expenseQuery = "";
      expenseDate = "";
    }
  }
  const [monthData, settings] = await Promise.all([
    loadExpensesMonth(expenseMonth || curMonth, { includeSummary: true }),
    loadSettings(),
  ]).catch((err) => {
    if (scrollAnchor) el.style.minHeight = "";
    throw err;
  });
  if (seq !== expensesRenderSeq || !el.isConnected) return;
  const rows = [...(monthData.expenses || [])]
    .sort((a, b) => (String(a.paid_at) < String(b.paid_at) ? -1 : 1));
  // 월 예산 정본은 D1 settings.month_budget (지출 화면에서 수정, 변경 기록에 남음)
  const budgetSetting = Number(settings.month_budget);
  const monthBudget = Number.isFinite(budgetSetting) && budgetSetting > 0 ? budgetSetting : null;

  // 월별 순지출 집계와 월 목록은 서버 SQL 요약 결과를 사용한다.
  const monthlyTotals = new Map();
  for (const s of (monthData.months || [])) {
    if (s?.m) monthlyTotals.set(s.m, Number(s.net) || 0);
  }
  const months = [...monthlyTotals.keys()].sort();
  expenseMonth = monthData.month || (months.includes(curMonth) ? curMonth : (months[months.length - 1] || curMonth));
  const pendingItem = pendingExpenseId != null
    ? rows.find((e) => e.id === pendingExpenseId) : null;
  if (pendingItem) {
    const idxAsc = rows.findIndex((e) => e.id === pendingItem.id);
    if (idxAsc >= 0) {
      expensePage = Math.floor((rows.length - 1 - idxAsc) / PAGE_SIZE) + 1;
      setPageUrl(expensePage);
    }
  }

  let cumNet = 0;
  let cumSpend = 0;
  let totalDiscount = 0;
  let totalPrime = 0;
  const byCategory = {};
  const byMethod = {};

  const isCurMonth = expenseMonth === todayIso().slice(0, 7);
  const daysInMonth = new Date(+expenseMonth.slice(0, 4), +expenseMonth.slice(5, 7), 0).getDate();
  const daily = Array.from({ length: daysInMonth }, (_, i) => ({
    label: String(i + 1),
    date: `${expenseMonth}-${String(i + 1).padStart(2, "0")}`,
    value: 0,
  }));

  for (const e of rows) {
    const amt = e.amount || 0;
    const net = expenseNet(e);
    const disc = e.card_discount || 0;
    const prm = e.prime || 0;
    cumNet += expenseNet(e);
    cumSpend += amt;
    totalDiscount += disc;
    totalPrime += prm;
    e._cumNet = cumNet;
    e._cumSpend = cumSpend;
    if (e.io !== "수익") {
      byCategory[e.category || "기타"] = (byCategory[e.category || "기타"] || 0) + net;
    }
    byMethod[e.method || "기타"] = (byMethod[e.method || "기타"] || 0) + amt;
    const d = parseInt(String(e.paid_at).slice(8, 10), 10);
    if (d >= 1 && d <= daysInMonth) daily[d - 1].value += net;
  }

  const {
    perf, remain, remainRatio, usedRatioRaw, usedRatio, dayLeft, dailyLimit,
  } = computeMonthBudgetStats(rows, expenseMonth, monthBudget);
  const totalSpend = cumSpend;
  const totalBenefit = totalDiscount + totalPrime;
  const totalNet = cumNet;

  const catItems = Object.entries(byCategory).map(([label, value]) => ({
    label, value, color: deepColor(EXPENSE_CATEGORIES[label] || "default"),
  }));
  // 도넛은 양수 조각만 그리므로(택시처럼 혜택 차감 후 음수인 유형 제외)
  // 중심값도 조각 합계와 맞춘다. 총실지출 자체는 totalNet이 정본이다.
  const catDonutTotal = catItems.reduce((sum, d) => sum + Math.max(d.value, 0), 0);
  const methodItems = Object.entries(byMethod).map(([label, value]) => ({
    label, value, color: deepColor(EXPENSE_METHODS[label] || "default"),
  }));
  const monthlyNet = months.map((m) => ({ x: m, y: monthlyTotals.get(m) || 0 }));
  const monthOptions = months.slice().reverse().map((m) =>
    `<option value="${m}" ${m === expenseMonth ? "selected" : ""}>${m.slice(0, 4)}년 ${+m.slice(5, 7)}월</option>`).join("");

  const expRowHtml = (e, lastCol) => {
    const expanded = expandedExpenseIds.has(e.id);
    return `<tr class="clickable${expanded ? " exp-expanded" : ""}" data-expense="${e.id}">
      <td class="mono exp-date" data-label="결제일시"><span>${esc(String(e.paid_at || "").slice(0, 16).replace("T", " "))}</span><button type="button" class="exp-expand" data-expense-expand="${e.id}" aria-expanded="${expanded}" aria-label="할인·적립·누적 ${expanded ? "접기" : "펼치기"}">${expanded ? "접기" : "펼치기"}</button></td>
      <td class="exp-field" style="text-align:left" data-label="이름"><b style="font-weight:600">${esc(e.name)}</b>${e.io === "수익" ? ' <span class="badge tag-gray">수익</span>' : ""}</td>
      <td class="exp-field exp-pill-field" style="text-align:left" data-label="유형">${expTag(e.category, EXPENSE_CATEGORIES)}</td>
      <td class="exp-field exp-pill-field" style="text-align:left" data-label="종류">${expTag(e.method, EXPENSE_METHODS)}</td>
      <td class="exp-field exp-pill-field" style="text-align:left" data-label="기록 출처">${expTag(e.source, EXPENSE_SOURCES)}</td>
      <td class="exp-field" data-label="금액">${won(e.amount)}</td>
      <td class="exp-field exp-detail neg" data-label="할인">${e.card_discount ? "-" + won(e.card_discount) : "-"}</td>
      <td class="exp-field exp-detail neg" data-label="적립">${e.prime ? "-" + won(e.prime) : "-"}</td>
      <td class="exp-field" data-label="실지출"><b>${won(expenseNet(e))}</b></td>
      <td class="exp-field exp-detail muted" data-label="누적">${lastCol}</td>
    </tr>`;
  };

  const applyExpenseDate = (date, { scroll = false } = {}) => {
    expenseScrollAnchor = null;
    expenseDate = date || "";
    expensePage = 1; setPageUrl(1);
    const input = $("#exp-date", el);
    if (input && input.value !== expenseDate) input.value = expenseDate;
    const clear = $("#exp-date-clear", el);
    if (clear) clear.disabled = !expenseDate;
    // 날짜 해제·수동 선택 때도 일별 막대 선택 표시를 같은 날짜로 맞춘다.
    $$("[data-bar-hit]", el).forEach((node) => {
      const on = node.dataset.barHit === expenseDate;
      node.classList.toggle("selected", on);
      node.setAttribute("aria-pressed", String(on));
    });
    $$("[data-bar-value]", el).forEach((node) =>
      node.classList.toggle("selected", node.dataset.barValue === expenseDate));
    paintExpTable();
    if (scroll) $("#exp-table-title", el)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  el.innerHTML = `
    ${pageHead("지출", "월 예산·카드 실적과 혜택 관리")}
    <div class="filters">
      <select id="exp-month">${monthOptions}</select>
      <button class="btn btn-primary" id="exp-add">+ 지출 추가</button>
    </div>
    <div class="card budget-card">
      <div class="budget-head">
        <div>
          <div class="stat-label">남은 돈 · 월 예산 ${monthBudget == null ? "미설정" : won(monthBudget)}</div>
          <div class="stat-value ${remain != null && remain < 0 ? "pos" : ""}">${remain == null ? "—" : won(remain)}</div>
          <div class="stat-sub">총실지출 ${won(totalNet)}${monthBudget == null ? " · 예산을 설정하면 남은 돈을 계산합니다" : ` · 남은 비율 ${(remainRatio * 100).toFixed(1)}%`}${dailyLimit != null ? ` · 하루 한도 ${won(dailyLimit)} (남은 ${dayLeft}일)` : ""}</div>
        </div>
        <div class="budget-side">
          <div class="budget-pct">${monthBudget == null ? "—" : (usedRatioRaw * 100).toFixed(0) + "%"}<span> 사용</span></div>
          <button class="btn budget-edit-btn" id="exp-budget-edit">예산 수정</button>
        </div>
      </div>
      <div class="budget-track"><div class="budget-fill ${remain != null && remain < 0 ? "over" : ""}" style="transform:scaleX(${usedRatio.toFixed(4)})"></div></div>
    </div>
    <div class="grid grid-4 stack">
      ${statCard("총 지출", won(totalSpend), `${rows.length}건`)}
      ${statCard("실지출 합계", won(totalNet), "")}
      ${statCard("받은 혜택", won(totalBenefit), `할인 ${won(totalDiscount)} · 적립 ${won(totalPrime)}`)}
      ${statCard("카드 실적", won(perf), "신용카드·토스페이·페이스페이", "", "", cardPerfExportButton())}
    </div>
    <div class="grid grid-2 stack">
      ${card("유형별 지출", "실지출 기준 · 클릭하면 내역", donutChart(catItems, { centerLabel: "실지출", centerValue: wonShort(catDonutTotal) + "원", clickKey: "category" }))}
      ${card("결제수단별", "금액 기준 · 클릭하면 내역", donutChart(methodItems, { centerLabel: "총 지출", centerValue: wonShort(totalSpend) + "원", clickKey: "method" }))}
    </div>
    <div class="grid grid-2 stack">
      ${card("일별 지출", `${expenseMonth} · 실지출 · 막대를 누르면 날짜 검색`, barChart(daily, {
        clickKey: "date",
        selectedValue: () => expenseDate,
        ariaLabelFn: (d) => `${d.date} 결제 내역 보기`,
        onBarClick: (d) => applyExpenseDate(d.date, { scroll: true }),
      }))}
      ${card("월별 총실지출 추이", (monthBudget == null ? "혜택 차감 후" : "혜택 차감 후 · 예산 " + wonShort(monthBudget) + "원") + " · 월을 누르면 그 월로 이동", lineChart(monthlyNet, {
        fmt: (v) => wonShort(v) + "원",
        color: "#9f1239",
        onPointClick: async (p) => {
          if (!p?.x || p.x === expenseMonth) return;
          expenseScrollAnchor = null;
          expenseMonth = p.x; expenseDate = "";
          expensePage = 1; setPageUrl(1);
          await renderExpenses();
          window.scrollTo({ top: 0, behavior: "smooth" });
        },
      }))}
    </div>
    <h2 class="section-title" id="exp-table-title"></h2>
    <div class="filters exp-search-filters">
      <input type="search" id="exp-q" placeholder="이름·유형·결제수단·기록 출처 검색 (전체 기간)" value="${esc(expenseQuery)}" class="search-input" style="flex:1;max-width:420px">
      <label class="exp-date-filter"><span>결제일</span>
        <input type="date" id="exp-date" value="${esc(expenseDate)}" data-placeholder="날짜 선택" aria-label="결제일 검색"></label>
      <button type="button" class="btn" id="exp-date-clear" ${expenseDate ? "" : "disabled"}>날짜 해제</button>
    </div>
    <div id="exp-table"></div>
    `;
  mountLineCharts(el);
  bindTips(el);
  $("[data-card-perf-export]", el)?.addEventListener("click", () =>
    downloadCardPerfMarkdown(rows, expenseMonth));

  // 도넛 조각·범례 클릭 → 해당 비중 내역 팝업 (금액 큰 순, 현재 달 기준)
  const openDonutDetail = (kind, label) => {
    const isCat = kind === "category";
    const basis = (e) => (isCat ? expenseNet(e) : (e.amount || 0));
    const list = rows
      .filter((e) => isCat
        ? e.io !== "수익" && (e.category || "기타") === label
        : (e.method || "기타") === label)
      .sort((a, b) => basis(b) - basis(a));
    const sum = list.reduce((s, e) => s + basis(e), 0);
    const total = (isCat ? catItems : methodItems).reduce((s, d) => s + d.value, 0);
    const pct = total ? ((sum / total) * 100).toFixed(1) : "0.0";
    const monthLabel = `${expenseMonth.slice(0, 4)}년 ${+expenseMonth.slice(5, 7)}월`;
    const rowsHtml = list.map((e) => {
      const main = basis(e);
      const net = expenseNet(e);
      const subAmt = isCat
        ? (e.amount !== net ? `금액 ${won(e.amount)}` : "")
        : (net !== e.amount ? `실지출 ${won(net)}` : "");
      const when = String(e.paid_at || "").slice(5, 16).replace("T", " ");
      return detailRow({
        name: `${esc(e.name)}${e.io === "수익" ? ' <span class="badge tag-gray">수익</span>' : ""}`,
        sub: `${when}${e.source ? " · " + esc(e.source) : ""}${subAmt ? " · " + subAmt : ""}`,
        amount: won(main),
        dataAttrs: `data-detail-expense="${e.id}"`,
      });
    }).join("");
    openInfoModal({
      title: `${label} 내역`,
      sub: `${monthLabel} · ${isCat ? "실지출" : "금액"} 합계 ${won(sum)} · 비중 ${pct}% · ${list.length}건 · 금액 큰 순`,
      bodyHtml: detailList(rowsHtml),
    });
    $$("[data-detail-expense]").forEach((row) => {
      const open = () => {
        const item = rows.find((x) => x.id === Number(row.dataset.detailExpense));
        if (item) { closeInfoModal(); openExpenseEditor(item); }
      };
      row.addEventListener("click", open);
      row.addEventListener("keydown", (ev) => { if (ev.key === "Enter") open(); });
    });
  };
  $$("[data-donut-click]", el).forEach((node) => {
    const open = () => openDonutDetail(node.dataset.donutClick, node.dataset.donutLabel);
    node.addEventListener("click", open);
    node.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); } });
  });

  let searchAllRows = null;
  const byId = new Map(rows.map((x) => [x.id, x]));
  if (expenseQuery.trim()) {
    searchAllRows = await loadExpenses().catch(() => null);
    for (const item of (searchAllRows || [])) byId.set(item.id, item);
  }
  if (expensePage == null) expensePage = pageFromUrl();
  const paintExpTable = (scrollTop = false) => {
    const q = expenseQuery.trim();
    const date = expenseDate;
    let list, lastHead, title;
    if (q) {
      const sourceRows = searchAllRows || rows;
      list = sourceRows
        .filter((e) => (!date || String(e.paid_at || "").slice(0, 10) === date)
          && [e.name, e.name_aliases, e.category, e.method, e.io, e.paid_at, e.source, e.memo].some((v) => includesCI(v, q)))
        .sort((a, b) => (String(b.paid_at) < String(a.paid_at) ? -1 : 1));
      lastHead = "월";
      title = date ? `검색 결과 · ${date}` : "검색 결과 · 전체 기간";
    } else if (date) {
      list = rows
        .filter((e) => String(e.paid_at || "").slice(0, 10) === date)
        .slice().reverse();
      lastHead = "총실지출 누적";
      title = `${date} 내역`;
    } else {
      list = rows.slice().reverse();
      lastHead = "총실지출 누적";
      title = `${expenseMonth.slice(0, 4)}년 ${+expenseMonth.slice(5, 7)}월 내역`;
    }
    $("#exp-table-title", el).textContent = title;
    const baseList = list;
    // 컬럼 선택 필터: 세 필터 모두 만족하는 행만 (AND)
    list = baseList.filter((e) => EXPENSE_FILTER_COLUMNS.every(({ key }) =>
      !expenseFilters[key] || expenseFilterValue(e, key) === expenseFilters[key]));
    if (expenseSort.key) {
      const dir = expenseSort.dir === "asc" ? 1 : -1;
      list = list.slice().sort((a, b) => {
        const av = expenseSortValue(a, expenseSort.key);
        const bv = expenseSortValue(b, expenseSort.key);
        const primary = (av < bv ? -1 : av > bv ? 1 : 0) * dir;
        if (primary) return primary;
        // 동률이면 기본 결제일시 최신순으로 고정해 순서가 흔들리지 않게 한다.
        return String(b.paid_at || "").localeCompare(String(a.paid_at || ""))
          || Number(b.id || 0) - Number(a.id || 0);
      });
    }
    const filterOptionsHtml = ({ key, label, values }) => {
      const counts = new Map();
      for (const e of baseList) {
        const v = expenseFilterValue(e, key);
        counts.set(v, (counts.get(v) || 0) + 1);
      }
      if (expenseFilters[key] && !counts.has(expenseFilters[key])) {
        counts.set(expenseFilters[key], 0);
      }
      const order = [...Object.keys(values), "__none__"];
      const vals = [...counts.keys()].sort((a, b) =>
        (order.indexOf(a) < 0 ? 99 : order.indexOf(a))
        - (order.indexOf(b) < 0 ? 99 : order.indexOf(b))
        || a.localeCompare(b, "ko"));
      const opt = (v, text) =>
        `<option value="${esc(v)}" ${expenseFilters[key] === v ? "selected" : ""}>${esc(text)}</option>`;
      return opt("", `${label} 전체`) + vals.map((v) => opt(v,
        `${label}·${v === "__none__" ? "(없음)" : v} (${counts.get(v)})`)).join("");
    };
    const filterHeadHtml = (col) => `<th class="exp-filter-th">
      <select class="exp-head-filter ${expenseFilters[col.key] ? "active" : ""}"
        data-exp-filter="${col.key}" aria-label="${col.label} 필터">${filterOptionsHtml(col)}</select></th>`;
    const sortHeadHtml = ({ key, label }) => {
      const active = expenseSort.key === key;
      const arrow = active ? (expenseSort.dir === "asc" ? " ↑" : " ↓") : "";
      const next = !active ? "오름차순" : expenseSort.dir === "asc" ? "내림차순" : "정렬 해제";
      return `<th class="exp-sort-th" ${active ? `aria-sort="${expenseSort.dir === "asc" ? "ascending" : "descending"}"` : ""}>
        <button type="button" class="note-sort-btn exp-sort-btn ${active ? "active" : ""}"
          data-exp-sort="${key}" title="${label} 기준 ${next}">${label}${arrow}</button></th>`;
    };
    const sortSelectValue = expenseSort.key ? `${expenseSort.key}:${expenseSort.dir}` : "";
    const mobileControlsHtml = `<div class="exp-list-controls" aria-label="지출 목록 필터와 정렬">
      ${EXPENSE_FILTER_COLUMNS.map((col) => `<select data-exp-filter="${col.key}"
        aria-label="${col.label} 필터">${filterOptionsHtml(col)}</select>`).join("")}
      <select data-exp-sort-select aria-label="정렬">
        <option value="" ${!sortSelectValue ? "selected" : ""}>정렬·기본 결제일시순</option>
        ${EXPENSE_SORT_COLUMNS.flatMap(({ key, label }) => ["asc", "desc"].map((dir) =>
          `<option value="${key}:${dir}" ${sortSelectValue === `${key}:${dir}` ? "selected" : ""}>정렬·${label} ${dir === "asc" ? "오름차순" : "내림차순"}</option>`)).join("")}
      </select>
    </div>`;
    const anchor = expenseScrollAnchor;
    if (anchor?.followRow && anchor.id != null) {
      const idx = list.findIndex((e) => e.id === anchor.id);
      if (idx >= 0) {
        // 결제일시 수정으로 순서·페이지가 바뀌어도 수정한 행이 있는 페이지를 연다.
        expensePage = Math.floor(idx / PAGE_SIZE) + 1;
        setPageUrl(expensePage);
      }
    }
    expensePage = clampPage(expensePage, list.length);
    const shown = pageSlice(list, expensePage);
    const tableBox = $("#exp-table", el);
    const hasActiveFilter = !!q || !!date
      || EXPENSE_FILTER_COLUMNS.some(({ key }) => expenseFilters[key]);
    tableBox.innerHTML = `${listCountHtml(list.length, {
        label: q ? "검색 결과" : date ? date : `${+expenseMonth.slice(5, 7)}월`,
      })}${mobileControlsHtml}<div class="table-wrap resp-table expense-table"><table>
      <thead><tr>${sortHeadHtml(EXPENSE_SORT_COLUMNS[0])}<th>이름</th>${EXPENSE_FILTER_COLUMNS.map(filterHeadHtml).join("")}${EXPENSE_SORT_COLUMNS.slice(1).map(sortHeadHtml).join("")}<th>${lastHead}</th></tr></thead>
      <tbody>${shown.map((e) => expRowHtml(e, q ? esc(expMonthOf(e)) : won(e._cumNet))).join("")
        || `<tr><td colspan="10" class="empty">${hasActiveFilter ? "조건에 맞는 내역이 없습니다" : "내역이 없습니다"}</td></tr>`}</tbody>
    </table></div>${pagerHtml(expensePage, list.length)}`;
    $$("[data-exp-filter]", tableBox).forEach((sel) =>
      sel.addEventListener("change", () => {
        expenseScrollAnchor = null;
        expenseFilters[sel.dataset.expFilter] = sel.value;
        expensePage = 1; setPageUrl(1); paintExpTable();
      }));
    $$("[data-exp-sort]", tableBox).forEach((btn) =>
      btn.addEventListener("click", () => {
        expenseScrollAnchor = null;
        const key = btn.dataset.expSort;
        // 노트 목록과 같은 순환: 기본 → 오름차순(↑) → 내림차순(↓) → 기본(결제일시순)
        if (expenseSort.key !== key) expenseSort = { key, dir: "asc" };
        else if (expenseSort.dir === "asc") expenseSort = { key, dir: "desc" };
        else expenseSort = { key: null, dir: "asc" };
        expensePage = 1; setPageUrl(1); paintExpTable();
      }));
    $("[data-exp-sort-select]", tableBox)?.addEventListener("change", (e) => {
      expenseScrollAnchor = null;
      const [key, dir] = e.target.value.split(":");
      expenseSort = key ? { key, dir } : { key: null, dir: "asc" };
      expensePage = 1; setPageUrl(1); paintExpTable();
    });
    bindPager(tableBox, (p) => {
      expenseScrollAnchor = null;
      expensePage = clampPage(p, list.length);
      setPageUrl(expensePage);
      paintExpTable(true);
    });
    if (scrollTop) tableBox.scrollIntoView({ behavior: "smooth", block: "start" });
    $$("[data-expense-expand]", tableBox).forEach((btn) =>
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const id = Number(btn.dataset.expenseExpand);
        const expanded = !expandedExpenseIds.has(id);
        if (expanded) expandedExpenseIds.add(id); else expandedExpenseIds.delete(id);
        btn.closest("tr")?.classList.toggle("exp-expanded", expanded);
        btn.setAttribute("aria-expanded", String(expanded));
        btn.setAttribute("aria-label", `할인·적립·누적 ${expanded ? "접기" : "펼치기"}`);
        btn.textContent = expanded ? "접기" : "펼치기";
      }));
    $$("[data-expense]", tableBox).forEach((row) =>
      row.addEventListener("click", () => {
        const item = byId.get(Number(row.dataset.expense));
        if (item) openExpenseEditor(item, row);
      }));
  };
  paintExpTable();
  if (pendingExpenseId != null) {
    const row = $(`[data-expense="${pendingExpenseId}"]`, el);
    pendingExpenseId = null;
    if (row) {
      row.classList.add("row-flash");
      row.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
  if (scrollAnchor) {
    el.style.minHeight = "";
    restoreExpenseScrollAnchor(scrollAnchor, el);
  }
  bindSearchInput($("#exp-q", el), async (q) => {
    expenseScrollAnchor = null;
    expenseQuery = q; expensePage = 1; setPageUrl(1);
    if (q.trim() && !searchAllRows) {
      searchAllRows = await loadExpenses().catch(() => null);
      for (const item of (searchAllRows || [])) byId.set(item.id, item);
      if (expenseQuery !== q) return;
    }
    paintExpTable();
  });
  $("#exp-date", el).addEventListener("change", async (e) => {
    const date = e.target.value || "";
    if (date && date.slice(0, 7) !== expenseMonth) {
      // 다른 달 날짜를 고르면 통계·일별 막대도 그 달로 함께 이동한다.
      expenseScrollAnchor = null;
      expenseDate = date;
      expenseMonth = date.slice(0, 7);
      expensePage = 1; setPageUrl(1);
      await renderExpenses();
      $("#exp-table-title", el)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    applyExpenseDate(date);
  });
  $("#exp-date-clear", el).addEventListener("click", () => applyExpenseDate(""));
  // 「결제일」 글자 부분을 눌러도 날짜 선택 폼과 같이 데이트피커가 열린다.
  $(".exp-date-filter", el)?.addEventListener("click", (e) => {
    if (e.target.closest(".csel-btn, input")) return;
    e.preventDefault();
    $(".exp-date-filter .csel-btn", el)?.click();
  });
  $("#exp-month", el).addEventListener("change", (e) => {
    expenseScrollAnchor = null;
    expenseMonth = e.target.value; expenseDate = "";
    expensePage = 1; setPageUrl(1); renderExpenses();
  });
  $("#exp-add", el).addEventListener("click", () => openExpenseEditor(null));
  $("#exp-budget-edit", el).addEventListener("click", () => {
    openGenericModal({
      title: "월 예산 수정",
      bodyHtml: `<label class="field"><span>월 예산 (원)</span>
        <input id="ex-budget" type="number" inputmode="numeric" min="1" value="${monthBudget ?? ""}"></label>
        <p class="muted" style="font-size:13px">예산은 DB(settings)에 저장되고 변경 기록에 남습니다.</p>`,
      onSave: async () => {
        const v = Number($("#ex-budget").value);
        if (!Number.isFinite(v) || v <= 0) throw new Error("0보다 큰 금액을 입력해주세요.");
        const prev = monthBudget;
        updateSettingsCache({ month_budget: Math.round(v) });
        renderExpenses();
        apiWrite("/api/settings/month_budget", "PUT", { value: Math.round(v) }, { silent: true })
          .catch((e) => {
            updateSettingsCache({ month_budget: prev });
            renderExpenses();
            showAlert("예산 저장 실패: " + friendlyErrorMessage(e));
          });
      },
    });
  });
}

function openExpenseEditor(e, anchorRow = null) {
  const scrollAnchor = captureExpenseScrollAnchor(e, anchorRow);
  const isNew = !e;
  let savedExpenseId = e?.id ?? null;
  const now = new Date();
  const localNow = `${iso(now)}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const catOpts = Object.keys(EXPENSE_CATEGORIES).map((c) =>
    `<option ${e?.category === c ? "selected" : ""}>${c}</option>`).join("");
  const methodOpts = Object.keys(EXPENSE_METHODS).map((c) =>
    `<option ${e?.method === c ? "selected" : ""}>${c}</option>`).join("");
  openGenericModal({
    title: isNew ? "지출 추가" : "지출 수정",
    bodyHtml: `
      <label class="field"><span>이름</span><input id="ex-name" type="text" value="${esc(e?.name || "")}"></label>
      <label class="field"><span>결제일시</span><input id="ex-paid" type="datetime-local" value="${esc(String(e?.paid_at || localNow).slice(0, 16))}"></label>
      <div class="field-row">
        <label class="field"><span>금액 (원)</span><input id="ex-amount" type="number" inputmode="numeric" value="${e?.amount ?? ""}"></label>
        <label class="field"><span>기록 출처</span><input type="text" value="${esc(e?.source || "수동입력")}" readonly disabled></label>
      </div>
      <div class="field-row">
        <label class="field"><span>할인 (원)</span><input id="ex-discount" type="number" inputmode="numeric" value="${e?.card_discount ?? ""}"></label>
        <label class="field"><span>적립 (원)</span><input id="ex-prime" type="number" inputmode="numeric" value="${e?.prime ?? ""}"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>유형</span><select id="ex-category"><option value="">(없음)</option>${catOpts}</select></label>
        <label class="field"><span>종류</span><select id="ex-method"><option value="">(없음)</option>${methodOpts}</select></label>
        <label class="field"><span>구분</span><select id="ex-io">
          <option ${e?.io !== "수익" ? "selected" : ""}>지출</option>
          <option ${e?.io === "수익" ? "selected" : ""}>수익</option></select></label>
      </div>
      <label class="field"><span>메모 (최대 100자)</span><input id="ex-memo" type="text" maxlength="100" value="${esc(e?.memo || "")}"></label>`,
    resolveFocus: () => {
      const id = savedExpenseId;
      return id != null ? $(`[data-expense="${id}"]`, $("#view-expenses")) : null;
    },
    onSave: async () => {
      const amount = $("#ex-amount").value === "" ? null : Number($("#ex-amount").value);
      const body = {
        name: $("#ex-name").value.trim(),
        paid_at: $("#ex-paid").value || null,
        amount,
        // 실지출은 금액-(할인+적립) 계산값이라 입력받지 않는다.
        // 기준액(actual)은 금액과 맞추되, 택시처럼 금액과 다르게 잡힌 기존 행은 보존한다.
        actual: isNew || e?.actual == null || e.actual === e.amount ? amount : e.actual,
        card_discount: $("#ex-discount").value === "" ? 0 : Number($("#ex-discount").value),
        prime: $("#ex-prime").value === "" ? 0 : Number($("#ex-prime").value),
        category: $("#ex-category").value || null,
        method: $("#ex-method").value || null,
        io: $("#ex-io").value,
        memo: $("#ex-memo").value.trim() || null,
      };
      if (!body.name) throw new Error("이름을 입력해주세요.");
      const prevMonth = isNew ? expenseMonth : (expMonthOf(e) || expenseMonth);
      const targetMonth = body.paid_at ? body.paid_at.slice(0, 7) : expenseMonth;
      const monthData = await loadExpensesMonth(targetMonth, { includeSummary: true });
      const all = monthData.expenses;
      if (body.paid_at) {
        expenseMonth = targetMonth;
        if (expenseDate) expenseDate = body.paid_at.slice(0, 10);
      }
      expenseScrollAnchor = isNew ? null : scrollAnchor;
      const onExpensesView = () => getCurrentView() === "expenses";
      if (isNew) {
        const temp = { id: -Date.now(), notion_url: null, source: "수동입력", version: 1, ...body };
        savedExpenseId = temp.id;
        all.push(temp);
        expensePage = 1; setPageUrl(1); // 새 행이 보이는 첫 페이지로
        renderExpenses();
        apiWrite("/api/expenses", "POST", body, { silent: true }).then((r) => {
          if (r?.id) {
            temp.id = r.id;
            savedExpenseId = r.id;
          }
          if (r?.version != null) temp.version = r.version;
          invalidateExpenses(targetMonth);
          if (onExpensesView()) renderExpenses(); // 서버 값으로 목록·통계 즉시 재조회
        }).catch((err) => {
          const i = all.indexOf(temp);
          if (i >= 0) all.splice(i, 1);
          if (onExpensesView()) renderExpenses();
          showAlert("지출 저장 실패: " + friendlyErrorMessage(err));
        });
      } else {
        // loadExpensesMonth(..., { includeSummary: false })는 행 배열을 반환한다
        const prevMonthData = prevMonth !== targetMonth
          ? await loadExpensesMonth(prevMonth, { includeSummary: false }).catch(() => null)
          : null;
        const oldList = Array.isArray(prevMonthData) ? prevMonthData : prevMonthData?.expenses || null;
        const oldIdx = oldList ? oldList.findIndex((x) => x.id === e.id) : -1;
        const foundInTarget = all.find((x) => x.id === e.id);
        const target = foundInTarget || e;
        const prev = { ...target };
        Object.assign(target, body);
        if (!foundInTarget && oldList) {
          if (oldIdx >= 0) oldList.splice(oldIdx, 1);
          all.push(target);
        }
        savedExpenseId = e.id;
        renderExpenses();
        apiWrite(`/api/expenses/${e.id}`, "PUT",
          { ...body, ...(e.version != null ? { expected_version: e.version } : {}) }, { silent: true }).then(async (r) => {
          if (r?.item) Object.assign(target, r.item);
          else if (r?.version != null) target.version = r.version;
          invalidateExpenses(prevMonth !== targetMonth ? [prevMonth, targetMonth] : targetMonth);
          if (!onExpensesView()) return;
          await renderExpensesAndSettleAnchor(scrollAnchor); // 영향받은 월만 재조회
          const updatedRow = $(`[data-expense="${e.id}"]`, $("#view-expenses"));
          if (updatedRow) flashAndFocus(updatedRow, { scroll: false });
        }, async (err) => {
          Object.assign(target, prev);
          if (!foundInTarget && oldList) {
            const ni = all.indexOf(target);
            if (ni >= 0) all.splice(ni, 1);
            if (oldIdx >= 0) oldList.splice(oldIdx, 0, target);
          }
          if (onExpensesView()) await renderExpensesAndSettleAnchor(scrollAnchor);
          showAlert("지출 저장 실패: " + friendlyErrorMessage(err));
        });
      }
    },
    onDelete: isNew ? null : async () => {
      const delMonth = expMonthOf(e) || expenseMonth;
      const monthData = await loadExpensesMonth(delMonth, { includeSummary: true });
      const all = monthData.expenses;
      const idx = all.findIndex((x) => x.id === e.id);
      const removed = idx >= 0 ? all.splice(idx, 1)[0] : e;
      expenseScrollAnchor = scrollAnchor;
      renderExpenses();
      apiWrite(`/api/expenses/${e.id}`, "DELETE", null, { silent: true }).then(async () => {
        invalidateExpenses(delMonth);
        if (getCurrentView() === "expenses") await renderExpensesAndSettleAnchor(scrollAnchor);
      }, async (err) => {
        if (idx >= 0) all.splice(idx, 0, removed);
        if (getCurrentView() === "expenses") await renderExpensesAndSettleAnchor(scrollAnchor);
        showAlert("지출 삭제 실패: " + friendlyErrorMessage(err));
      });
    },
    deleteLabel: e?.name,
  });
}
