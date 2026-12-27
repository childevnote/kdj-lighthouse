// 주식 포트폴리오 뷰 (노션 Stocks 페이지 재현)
import {
  $, $$, esc, won, wonShort, pct, num, cls, api, apiWrite,
  loadSummary, loadHoldings, loadReports, loadSettings, updateSettingsCache,
  reportSeries, pnlDiffByDate, signedWon, listCountHtml,
} from "../core.js";
import {
  card, statCard, sparkline, lineChart, mountLineCharts, donutChart,
  bindTips, tipAttr, fxCurrentBody, stockTabsHtml, bindStockTabs,
} from "../ui.js";
import {
  pageHead, applyColumnFilterSort, nextColumnSort, columnSortHeadHtml,
  listControlsHtml, listControlsSkeletonHtml,
} from "../components.js";

// 보유 종목 필터·정렬 (UI_RULES: 계좌·시장 선택 필터 AND, 수량·평가금·비중·목표·
// 수익률 컬럼 머리 정렬 순환, 기본은 평가금 내림차순, 모바일은 선택 컨트롤)
export const HOLDING_FILTER_COLUMNS = [
  { key: "account", label: "계좌" },
  { key: "market", label: "시장" },
];
export const HOLDING_SORT_COLUMNS = [
  { key: "qty", label: "수량" },
  { key: "eval_krw", label: "평가금" },
  { key: "weight", label: "비중" },
  { key: "target_weight", label: "목표" },
  { key: "return_rate", label: "수익률" },
];
const holdingFilters = { account: "", market: "" };
let holdingSort = { key: null, dir: "asc" };
// 비중은 전체 평가금 기준이라 평가금과 순서가 같지만 값 자체로 정렬한다.
// 목표·수익률이 없는 종목은 null이라 방향과 무관하게 뒤로 간다.
export const holdingSortValue = (h, key, total) => key === "weight"
  ? (total ? (h.eval_krw || 0) / total : null)
  : h[key] == null ? null : Number(h[key]);
const holdingTieBreak = (a, b) =>
  (b.eval_krw || 0) - (a.eval_krw || 0) || String(a.name).localeCompare(String(b.name), "ko");
export const filterSortHoldings = (held, total, filters = holdingFilters, sort = holdingSort) =>
  applyColumnFilterSort(held, {
    filterColumns: HOLDING_FILTER_COLUMNS, filters, sort,
    sortValue: (h, key) => holdingSortValue(h, key, total),
    tieBreak: holdingTieBreak,
  });

// 환율 카드: 현재 USD/KRW(기본) ↔ 평균 환전환율 토글.
// 토글 상태는 서버 settings(fx_card_mode)에 저장돼 기기 간 유지 + 변경 기록에 남는다.
function fxCardBody(s, fx, mode) {
  if (mode === "avg") {
    return `
      <div class="stat-value">${num(s.fx.lifo_avg)}원</div>
      <div class="stat-sub">전체 평균 ${num(s.fx.overall_avg)}원 · 유효 환전 ${s.fx.valid_count}건</div>
      <div class="spark-spacer"></div>`;
  }
  return fxCurrentBody(fx);
}

function fxCard(s, fx, mode) {
  const label = mode === "avg" ? "평균 환전환율 (보유분)" : "현재 환율 (USD/KRW)";
  return `<div class="card stat-card fx-card">
    <div class="fx-head">
      <div class="stat-label" id="fx-label">${esc(label)}</div>
      <div class="seg seg-mini" id="fx-toggle" role="tablist" aria-label="환율 카드 표시 전환">
        <button type="button" data-fx-mode="current" class="${mode === "current" ? "active" : ""}">현재</button>
        <button type="button" data-fx-mode="avg" class="${mode === "avg" ? "active" : ""}">평균</button>
      </div>
    </div>
    <div id="fx-body">${fxCardBody(s, fx, mode)}</div>
  </div>`;
}

// 지수 카드: 환율 카드와 같은 구조 (현재값 + 전일대비 + 최근 30거래일 추이)
function indexCard(label, data) {
  return `<div class="card stat-card fx-card">
    <div class="stat-label">${esc(label)}</div>
    ${fxCurrentBody(data, { unit: "", failText: "지수 데이터를 가져오지 못했습니다" })}
  </div>`;
}

// 상단 요약 카드: 총평가금/총수익률/총수익금 (환율·지수 카드는 따로 채운다)
function summaryMainCards(s, reports) {
  const r = s.latest_report;
  const pnl = r ? r.total_eval_krw - r.principal_krw : null;
  // 요약 카드 스파크라인: 총수익률 리포트 최근 30건 기준 (환율 카드 30거래일과 동일 범위)
  const trendColor = (pts, bySign) => {
    if (pts.length < 2) return "var(--muted-foreground)";
    const d = bySign ? pts[pts.length - 1].y : pts[pts.length - 1].y - pts[0].y;
    return d > 0 ? "var(--up)" : d < 0 ? "var(--down)" : "var(--muted-foreground)";
  };
  const evalPts = reportSeries(reports, "total_eval_krw").slice(-30);
  const ratePts = reportSeries(reports, "return_rate").slice(-30);
  const pnlPts = reports
    .filter((x) => x.kind === "총수익률" && x.total_eval_krw != null && x.principal_krw != null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-30)
    .map((x) => ({ x: x.date, y: x.total_eval_krw - x.principal_krw }));
  const pnlDiff = r ? pnlDiffByDate(reports).get(r.date) : null;
  const pnlSub = [
    pnlDiff != null ? `전일대비 <span class="${cls(pnlDiff)}">${signedWon(pnlDiff)}</span>` : "",
    r?.fx_pnl_krw != null ? `환차손익 ${won(r.fx_pnl_krw)}` : "",
  ].filter(Boolean).join(" · ");
  return `${statCard("총평가금", won(s.total_eval_krw), `보유 ${s.holdings_count}종목`, "",
        sparkline(evalPts, { color: trendColor(evalPts), fmt: (v) => won(v) }))}
      ${statCard(`총수익률${r ? " · " + esc(r.date) : ""}`, pct(r?.return_rate), `원금 ${won(r?.principal_krw)}`, cls(r?.return_rate),
        sparkline(ratePts, { color: trendColor(ratePts, true), fmt: (v) => pct(v), zeroLine: true }))}
      ${statCard("총수익금", pnl == null ? "-" : (pnl > 0 ? "+" : "") + won(pnl), pnlSub, cls(pnl),
        sparkline(pnlPts, { color: trendColor(pnlPts, true), fmt: (v) => (v > 0 ? "+" : "") + won(v), zeroLine: true }))}`;
}
const fxNoteHtml = (s) =>
  `<p class="fx-note">평균 환전 환율(보유분) ${num(s.fx.lifo_avg)}원 · 보유 달러원금 $${num(s.usd_principal)} / 원화 원금 ${won(s.fx.lifo_krw)} — 최근 환전부터 역산(LIFO), 전체 환전 ${won(s.fx.total_krw)} → $${num(s.fx.total_usd)}</p>`;
const skelStatCard = (label, id) => `<div class="card stat-card" id="${id}">
    <div class="stat-label">${esc(label)}</div>
    <div class="skel skel-line" style="width:65%;height:26px;margin-top:8px"></div>
    <div class="skel skel-line" style="width:80%;height:12px;margin-top:8px"></div>
    <div class="spark-spacer"></div>
  </div>`;

let stocksRenderSeq = 0;
export async function renderStocks() {
  const el = $("#view-stocks");
  const seq = ++stocksRenderSeq;
  const alive = () => seq === stocksRenderSeq && el.isConnected;
  const slot = (id) => (alive() ? $(id, el) : null);
  // 고정 제목·탭·카드 제목·표 머리는 즉시, 불러오는 값만 스켈레톤으로 둔다.
  // 각 데이터는 도착하는 대로 자기 자리만 채운다.
  el.innerHTML = `
    ${pageHead("주식", "보유 종목·비중과 수익률", stockTabsHtml("stocks"))}
    <div class="grid grid-summary">
      ${skelStatCard("총평가금", "stock-card-eval")}
      ${skelStatCard("총수익률", "stock-card-rate")}
      ${skelStatCard("총수익금", "stock-card-pnl")}
      ${skelStatCard("현재 환율 (USD/KRW)", "stock-card-fx")}
      ${skelStatCard("나스닥", "stock-card-nasdaq")}
      ${skelStatCard("S&P 500", "stock-card-sp500")}
    </div>
    <div id="stock-fx-note"><div class="skel skel-line" style="width:72%;height:12px;margin-top:8px"></div></div>
    <h2 class="section-title">USD/KRW</h2>
    ${card("기준환율 추이", "리포트 기록 기준", '<div id="stock-chart-fx"><div class="skel skel-chart" style="height:200px"></div></div>')}
    <div class="grid grid-2 stack">
      ${card("총평가금", "총수익률 리포트 기준", '<div id="stock-chart-eval"><div class="skel skel-chart" style="height:220px"></div></div>')}
      ${card("총수익률", "환율 고려", '<div id="stock-chart-rate"><div class="skel skel-chart" style="height:220px"></div></div>')}
    </div>
    <div class="grid grid-2 stack stock-donuts" id="stock-donuts">
      ${card("비중", "종목별 평가 비중", '<div class="skel skel-chart" style="height:220px"></div>')}
      ${card("시장별", "시장별 평가 비중", '<div class="skel skel-chart" style="height:220px"></div>')}
      ${card("계좌별", "계좌별 평가 비중", '<div class="skel skel-chart" style="height:220px"></div>')}
    </div>
    <h2 class="section-title">현재비중 / 목표비중</h2>
    <div class="card" id="stock-weights">
      ${Array.from({ length: 6 }, () =>
        '<div class="skel skel-line" style="width:100%;height:18px;margin:10px 0"></div>').join("")}
    </div>
    <h2 class="section-title">보유 종목</h2>
    <div id="stock-holdings">
      ${listControlsSkeletonHtml()}
      <div class="table-wrap resp-table"><table>
        <thead><tr><th>종목</th>${columnSortHeadHtml(HOLDING_SORT_COLUMNS[0], holdingSort, "data-holding-sort")}<th>평균매수가</th><th>현재가</th>${HOLDING_SORT_COLUMNS.slice(1).map((col) => columnSortHeadHtml(col, holdingSort, "data-holding-sort")).join("")}</tr></thead>
        <tbody>${Array.from({ length: 6 }, () =>
          '<tr><td colspan="8"><div class="skel skel-line" style="width:100%;height:18px"></div></td></tr>').join("")}</tbody>
      </table></div>
    </div>`;
  bindStockTabs(el);

  const summaryP = loadSummary();
  const holdingsP = loadHoldings();
  const reportsP = loadReports();
  const settingsP = loadSettings();
  const fxP = api("/api/fx").catch(() => null);
  const indicesP = api("/api/indices").catch(() => null);
  const fail = (id) => {
    const box = slot(id);
    if (box) box.innerHTML = `<div class="stat-sub">데이터를 불러오지 못했습니다</div>`;
  };

  const chartsDone = reportsP.then((reports) => {
    const fxBox = slot("#stock-chart-fx");
    if (fxBox) fxBox.innerHTML = lineChart(reportSeries(reports, "fx_rate"),
      { fmt: (v) => num(v, 0) + "원", color: "#92400e", height: 200 });
    const evalBox = slot("#stock-chart-eval");
    if (evalBox) evalBox.innerHTML = lineChart(reportSeries(reports, "total_eval_krw"),
      { fmt: (v) => wonShort(v) + "원" });
    const rateBox = slot("#stock-chart-rate");
    if (rateBox) rateBox.innerHTML = lineChart(reportSeries(reports, "return_rate"),
      { fmt: (v) => pct(v, 1), color: "#1e40af", zeroLine: true });
    if (alive()) mountLineCharts(el);
  }).catch(() => { fail("#stock-chart-fx"); fail("#stock-chart-eval"); fail("#stock-chart-rate"); });

  const mainDone = Promise.all([summaryP, reportsP]).then(([s, reports]) => {
    const grid = slot(".grid-summary");
    if (!grid) return;
    // 앞 3개 자리만 실제 카드로 교체 (환율·지수 자리는 그대로 둔다)
    const tmp = document.createElement("div");
    tmp.innerHTML = summaryMainCards(s, reports);
    [...grid.children].slice(0, 3).forEach((old, i) => old.replaceWith(tmp.children[0]));
    const note = slot("#stock-fx-note");
    if (note) note.innerHTML = fxNoteHtml(s);
    if (alive()) bindTips(el);
  }).catch(() => { fail("#stock-card-eval"); fail("#stock-card-rate"); fail("#stock-card-pnl"); });

  const fxDone = Promise.all([summaryP, settingsP, fxP]).then(([s, settings, fx]) => {
    let fxMode = settings.fx_card_mode === "avg" ? "avg" : "current";
    const old = slot("#stock-card-fx");
    if (!old) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = fxCard(s, fx, fxMode);
    old.replaceWith(tmp.firstElementChild);
    $$("#fx-toggle button", el).forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.fxMode;
        if (mode === fxMode) return;
        fxMode = mode;
        $$("#fx-toggle button", el).forEach((b) => b.classList.toggle("active", b === btn));
        $("#fx-label", el).textContent =
          mode === "avg" ? "평균 환전환율 (보유분)" : "현재 환율 (USD/KRW)";
        $("#fx-body", el).innerHTML = fxCardBody(s, fx, mode);
        bindTips($("#fx-body", el));
        updateSettingsCache({ fx_card_mode: mode });
        apiWrite("/api/settings/fx_card_mode", "PUT", { value: mode }, { silent: true })
          .catch(() => {});
      });
    });
    if (alive()) bindTips(el);
  }).catch(() => fail("#stock-card-fx"));

  const indicesDone = indicesP.then((indices) => {
    for (const [id, label, data] of [
      ["#stock-card-nasdaq", "나스닥", indices?.nasdaq],
      ["#stock-card-sp500", "S&P 500", indices?.sp500],
    ]) {
      const old = slot(id);
      if (!old) continue;
      const tmp = document.createElement("div");
      tmp.innerHTML = indexCard(label, data);
      old.replaceWith(tmp.firstElementChild);
    }
    if (alive()) bindTips(el);
  });

  const holdingsDone = Promise.all([summaryP, holdingsP]).then(([s, holdings]) => {
    if (!alive()) return;
    const held = holdings.filter((h) => h.qty > 0)
      .sort((a, b) => (b.eval_krw || 0) - (a.eval_krw || 0));
    const total = s.total_eval_krw;
    const donuts = slot("#stock-donuts");
    if (donuts) donuts.innerHTML = `
      ${card("비중", "종목별 평가 비중", donutChart(held.map((h) => ({ label: h.name, value: h.eval_krw || 0 })), { centerLabel: "총평가금", centerValue: wonShort(total) + "원" }))}
      ${card("시장별", "시장별 평가 비중", donutChart(Object.entries(s.by_market).map(([k, v]) => ({ label: k, value: v })), { centerLabel: "총평가금", centerValue: wonShort(total) + "원" }))}
      ${card("계좌별", "계좌별 평가 비중", donutChart(Object.entries(s.by_account).map(([k, v]) => ({ label: k, value: v })), { centerLabel: "총평가금", centerValue: wonShort(total) + "원" }))}`;
    const weights = slot("#stock-weights");
    if (weights) weights.innerHTML = held.map((h) => {
      const cur = total ? (h.eval_krw || 0) / total : 0;
      const tgt = h.target_weight;
      const scale = Math.max(cur, tgt || 0, 0.01) * 1.15;
      return `<div class="weight-row">
        <span class="name" title="${esc(h.name)}">${esc(h.name)}</span>
        <div class="weight-track">
          <div class="weight-fill" style="transform:scaleX(${(cur / scale).toFixed(4)})"></div>
          ${tgt != null ? `<div class="weight-target" style="left:${((tgt / scale) * 100).toFixed(1)}%" data-tip="${tipAttr([`목표 ${pct(tgt, 0)}`])}"></div>` : ""}
        </div>
        <span class="weight-nums">${pct(cur, 1)}${tgt != null ? ` <span class="tgt">/ ${pct(tgt, 0)}</span>` : ""}</span>
      </div>`;
    }).join("") + `<p class="muted" style="margin:10px 0 0">막대 = 현재비중 (전체 평가금 기준), <span style="color:var(--up)">│</span> = 목표비중</p>`;
    const table = slot("#stock-holdings");
    // 필터·정렬은 보유 종목 표에만 적용한다 (도넛·현재비중 막대는 전체 기준 유지).
    const paintHoldings = () => {
      if (!table || !alive()) return;
      const list = filterSortHoldings(held, total);
      const hasFilter = HOLDING_FILTER_COLUMNS.some(({ key }) => holdingFilters[key]);
      table.innerHTML = `
      ${listCountHtml(list.length, { label: hasFilter ? "필터 결과" : "", unit: "종목" })}
      ${listControlsHtml({
        filterColumns: HOLDING_FILTER_COLUMNS, sortColumns: HOLDING_SORT_COLUMNS,
        filters: holdingFilters, sort: holdingSort, rows: held,
        filterAttr: "data-holding-filter", sortSelectAttr: "data-holding-sort-select",
        defaultSortLabel: "기본 평가금순", ariaLabel: "보유 종목 필터와 정렬",
      })}
      <div class="table-wrap resp-table"><table>
        <thead><tr><th>종목</th>${columnSortHeadHtml(HOLDING_SORT_COLUMNS[0], holdingSort, "data-holding-sort")}<th>평균매수가</th><th>현재가</th>${HOLDING_SORT_COLUMNS.slice(1).map((col) => columnSortHeadHtml(col, holdingSort, "data-holding-sort")).join("")}</tr></thead>
        <tbody>${list.map((h) => `<tr>
          <td><b style="font-weight:500">${esc(h.name)}</b><div class="cell-sub">${esc(h.account || "")} · ${esc(h.market || "")}</div></td>
          <td data-label="수량">${num(h.qty, 4)}</td>
          <td data-label="평균매수가">${num(h.avg_price)} <span class="cell-sub">${esc(h.currency || "")}</span></td>
          <td data-label="현재가">${num(h.current_price)}</td>
          <td data-label="평가금">${won(h.eval_krw)}</td>
          <td data-label="비중">${total ? pct((h.eval_krw || 0) / total, 1) : "-"}</td>
          <td data-label="목표">${h.target_weight != null ? pct(h.target_weight, 0) : "-"}</td>
          <td data-label="수익률" class="${cls(h.return_rate)}">${pct(h.return_rate)}</td>
        </tr>`).join("")
        || `<tr><td colspan="8" class="empty">${hasFilter ? "조건에 맞는 종목이 없습니다" : "보유 종목이 없습니다"}</td></tr>`}</tbody>
      </table></div>`;
      $$("[data-holding-filter]", table).forEach((sel) =>
        sel.addEventListener("change", () => {
          holdingFilters[sel.dataset.holdingFilter] = sel.value;
          paintHoldings();
        }));
      $$("[data-holding-sort]", table).forEach((btn) =>
        btn.addEventListener("click", () => {
          holdingSort = nextColumnSort(holdingSort, btn.dataset.holdingSort);
          paintHoldings();
        }));
      $("[data-holding-sort-select]", table)?.addEventListener("change", (e) => {
        const [key, dir] = e.target.value.split(":");
        holdingSort = key ? { key, dir } : { key: null, dir: "asc" };
        paintHoldings();
      });
    };
    paintHoldings();
    if (alive()) bindTips(el);
  }).catch(() => { fail("#stock-donuts"); fail("#stock-weights"); fail("#stock-holdings"); });

  await Promise.all([chartsDone, mainDone, fxDone, indicesDone, holdingsDone]);
}
