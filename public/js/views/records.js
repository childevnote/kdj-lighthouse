// 거래내역 · 리포트 뷰
import {
  $, $$, api, esc, won, wonShort, pct, num, cls, colorOf,
  loadReports, reportSeries, pnlDiffByDate, signedWon, bindSearchInput, cleanSnippet,
  navigateTo, getCurrentView, PAGE_SIZE, pagerHtml, bindPager, pageFromUrl, setPageUrl, clampPage, listCountHtml,
  friendlyErrorMessage,
} from "../core.js";
import { card, lineChart, stackedBarChart, mountLineCharts, skeletonRows, skeletonNoteDoc, stockTabsHtml, bindStockTabs } from "../ui.js";
import { renderMarkdown, bindToggleState } from "../markdown.js";
import { hydrateRich, scrollToBlockAnchor } from "../rich.js";
import { pageHead } from "../components.js";
import { reportState } from "../route-state.js";

// ---------- 거래내역 ----------
export async function renderTx() {
  const el = $("#view-tx");
  if (!el.dataset.init || !$("#tx-from", el)) {
    el.innerHTML = `
      ${pageHead("거래내역", "매수·매도 거래 기록", stockTabsHtml("tx"))}
      <div class="card tx-chart-card">
        <div class="tx-chart-head">
          <div>
            <h3 class="card-title">거래 추이</h3>
            <p class="card-desc">거래구분별 누적 · 필터 적용</p>
          </div>
          <div class="tx-chart-toggles">
            <div class="seg" id="tx-metric">
              <button data-v="c" class="active">건수</button>
              <button data-v="amt">금액</button>
            </div>
            <div class="seg" id="tx-gran">
              <button data-v="month" class="active">월별</button>
              <button data-v="year">연별</button>
            </div>
          </div>
        </div>
        <div id="tx-chart">${skeletonRows(4)}</div>
        <div id="tx-legend" class="tx-legend"></div>
        <p class="muted tx-chart-note" id="tx-chart-note"></p>
      </div>
      <div class="filters filters-tx">
        <input type="search" id="tx-q" placeholder="종목·거래구분 검색" class="search-input">
        <div class="date-range">
          <label class="date-field"><span>시작일</span><input type="date" id="tx-from" required aria-label="시작일"></label>
          <span class="date-sep muted">~</span>
          <label class="date-field"><span>종료일</span><input type="date" id="tx-to" required aria-label="종료일"></label>
        </div>
        <div class="filter-row">
          <select id="tx-type"><option value="">전체 거래구분</option></select>
          <button id="tx-fx" class="btn">환전만 보기</button>
          <button id="tx-reset" class="btn">초기화</button>
        </div>
      </div>
      <div id="tx-table">${skeletonRows(8)}</div>`;
    el.dataset.init = "1";
    bindStockTabs(el);
    let txSeq = 0;
    let txPage = pageFromUrl();
    let chartRows = [];
    let metric = "c"; // c(건수) | amt(금액) — 서버 집계 필드명
    let gran = "month"; // month | year
    const paintChart = () => {
      const box = $("#tx-chart", el);
      const legend = $("#tx-legend", el);
      const note = $("#tx-chart-note", el);
      const fmt = metric === "c" ? (v) => num(Math.round(v), 0) + "건" : (v) => wonShort(v) + "원";
      note.textContent = metric === "amt"
        ? "금액은 거래대금 원화 합계 기준입니다. 달러 거래는 거래 시점 환율로 환산된 금액으로 합산합니다. 상위 8개 거래구분 외에는 기타로 묶었습니다."
        : "상위 8개 거래구분 외에는 기타로 묶었습니다.";
      if (!chartRows.length) {
        box.innerHTML = '<p class="empty">데이터가 없습니다</p>';
        legend.innerHTML = "";
        return;
      }
      // 거래구분별 총합 → 상위 8개 + 기타
      const typeTotals = new Map();
      for (const r of chartRows) typeTotals.set(r.type, (typeTotals.get(r.type) || 0) + (r[metric] || 0));
      const ranked = [...typeTotals.entries()].sort((a, b) => b[1] - a[1]);
      const top = ranked.slice(0, 8).map(([t]) => t);
      const hasEtc = ranked.length > 8;
      const series = top.map((t, i) => ({ label: t, color: colorOf(i) }));
      if (hasEtc) series.push({ label: "기타", color: "#9ca3af" });
      const idxOf = (t) => {
        const i = top.indexOf(t);
        return i >= 0 ? i : series.length - 1;
      };
      // 기간 축: 빈 기간도 0으로 채워 시간 흐름 유지
      const keyOf = (ym) => (gran === "month" ? ym : ym.slice(0, 4));
      const keys = chartRows.map((r) => keyOf(r.ym)).sort();
      const periods = [];
      if (gran === "month") {
        let [y, m] = keys[0].split("-").map(Number);
        const [ey, em] = keys[keys.length - 1].split("-").map(Number);
        while (y < ey || (y === ey && m <= em)) {
          const k = `${y}-${String(m).padStart(2, "0")}`;
          periods.push({ key: k, label: k, tipLabel: `${y}년 ${m}월`, values: series.map(() => 0) });
          if (++m > 12) { m = 1; y++; }
        }
      } else {
        for (let y = Number(keys[0]); y <= Number(keys[keys.length - 1]); y++)
          periods.push({ key: String(y), label: `${y}년`, tipLabel: `${y}년`, values: series.map(() => 0) });
      }
      const byKey = new Map(periods.map((p) => [p.key, p]));
      for (const r of chartRows) byKey.get(keyOf(r.ym)).values[idxOf(r.type)] += r[metric] || 0;
      box.innerHTML = stackedBarChart(periods, series, { fmt });
      mountLineCharts(box);
      const grand = ranked.reduce((s, [, v]) => s + v, 0) || 1;
      legend.innerHTML = series.map((s, i) => {
        const v = i < top.length
          ? typeTotals.get(top[i])
          : ranked.slice(8).reduce((sum, [, x]) => sum + x, 0);
        return `<div class="legend-row">
          <span class="dot" style="background:${s.color}"></span>
          <span class="name">${esc(s.label)}</span>
          <span class="amt">${fmt(v)}</span>
          <span class="pct">${((v / grand) * 100).toFixed(1)}%</span>
        </div>`;
      }).join("");
    };
    const bindSeg = (sel, set) => {
      $$(sel + " button", el).forEach((b) => b.addEventListener("click", () => {
        $$(sel + " button", el).forEach((x) => x.classList.toggle("active", x === b));
        set(b.dataset.v);
        paintChart();
      }));
    };
    bindSeg("#tx-metric", (v) => { metric = v; });
    bindSeg("#tx-gran", (v) => { gran = v; });
    const load = async (scrollTop = false) => {
      const seq = ++txSeq;
      const q = new URLSearchParams({ per_page: PAGE_SIZE, page: txPage });
      if ($("#tx-from", el).value) q.set("from", $("#tx-from", el).value);
      if ($("#tx-to", el).value) q.set("to", $("#tx-to", el).value);
      if ($("#tx-type", el).value) q.set("type", $("#tx-type", el).value);
      if ($("#tx-q", el).value.trim()) q.set("q", $("#tx-q", el).value.trim());
      let res;
      try {
        res = await api("/api/transactions?" + q);
      } catch (e) {
        if (seq !== txSeq || !$("#tx-table", el)) return;
        $("#tx-table", el).innerHTML = `<div class="card"><p class="empty">거래내역을 불러오지 못했습니다: ${esc(friendlyErrorMessage(e))}</p></div>`;
        return;
      }
      const { transactions, types, chart, total } = res;
      if (seq !== txSeq || !$("#tx-table", el)) return;
      chartRows = chart || [];
      paintChart();
      const sel = $("#tx-type", el);
      if (sel.options.length === 1) types.forEach((t) => sel.add(new Option(t, t)));
      const txFiltered = !!($("#tx-from", el).value || $("#tx-to", el).value
        || $("#tx-type", el).value || $("#tx-q", el).value.trim());
      $("#tx-table", el).innerHTML = `
        ${listCountHtml(total, { label: txFiltered ? "필터 결과" : "" })}
        <div class="table-wrap tx-table resp-table"><table>
          <thead><tr><th>날짜</th><th>거래구분</th><th>종목</th><th>수량</th><th>거래대금</th><th>환율</th><th>잔고</th></tr></thead>
          <tbody>${transactions.map((t) => `<tr>
            <td class="mono" data-label="날짜">${esc(t.date)}</td>
            <td style="text-align:left" data-label="거래구분"><span class="badge">${esc(t.type)}</span></td>
            <td style="text-align:left" data-label="종목">${esc(t.name || "-")}</td>
            <td data-label="수량">${t.qty != null ? num(t.qty, 4) : "-"}</td>
            <td data-label="거래대금">${t.section === "달러" && t.amount_usd != null ? "$" + num(t.amount_usd) : won(t.amount_krw)}</td>
            <td data-label="환율">${t.fx != null ? num(t.fx) : "-"}</td>
            <td data-label="잔고">${t.section === "달러" && t.balance_usd != null ? "$" + num(t.balance_usd) : won(t.balance_krw)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
        ${pagerHtml(txPage, total)}`;
      bindPager($("#tx-table", el), (p) => {
        txPage = clampPage(p, total);
        setPageUrl(txPage);
        load(true);
      });
      if (scrollTop) $("#tx-table", el).scrollIntoView({ behavior: "smooth", block: "start" });
    };
    const resetPageLoad = () => { txPage = 1; setPageUrl(1); load(); };
    ["#tx-from", "#tx-to", "#tx-type"].forEach((sel) => $(sel, el).addEventListener("change", resetPageLoad));
    bindSearchInput($("#tx-q", el), resetPageLoad);
    $("#tx-fx", el).addEventListener("click", () => { $("#tx-type", el).value = "환전원화출금"; resetPageLoad(); });
    $("#tx-reset", el).addEventListener("click", () => {
      $("#tx-from", el).value = "";
      $("#tx-to", el).value = "";
      $("#tx-type", el).value = "";
      $("#tx-q", el).value = "";
      resetPageLoad();
    });
    el._load = load;
  }
  await el._load();
}

// ---------- 리포트 (날짜별 1행, 상세는 /reports/<id> 새 화면) ----------
let reportQuery = "";
let reportPage = null; // null이면 URL에서 읽음

export { reportState };

async function loadMergedReports(page, q = "") {
  const params = new URLSearchParams({ per_page: PAGE_SIZE, page, merged: "1" });
  if (q) params.set("q", q);
  return api("/api/reports?" + params);
}

let reportRenderSeq = 0;
export async function renderReports() {
  const token = ++reportRenderSeq;
  const el = $("#view-reports");
  if (getCurrentView() === "reports") {
    navigateTo("/reports" + (reportState.mode === "read" && reportState.selectedId
      ? "/" + reportState.selectedId : ""));
  }
  if (reportState.mode === "read" && reportState.selectedId)
    return renderReportDetail(el, reportState.selectedId, token);

  if (reportPage == null) reportPage = pageFromUrl();
  // 고정 제목·탭·카드 제목·검색·표 머리는 즉시, 값만 스켈레톤으로 둔다.
  // 차트와 목록은 도착하는 대로 따로 채운다.
  el.innerHTML = `
    ${pageHead("리포트", "일별 포트폴리오 리포트", stockTabsHtml("reports"))}
    <div class="grid grid-2">
      ${card("총수익률 추이", "환율 고려", '<div id="report-chart-rate"><div class="skel skel-chart" style="height:220px"></div></div>')}
      ${card("총평가금 추이", "총수익률 리포트 기준", '<div id="report-chart-eval"><div class="skel skel-chart" style="height:220px"></div></div>')}
    </div>
    <h2 class="section-title">리포트 목록</h2>
    <div class="filters">
      <input type="search" id="report-q" placeholder="날짜·본문 검색" value="${esc(reportQuery)}" class="search-input" style="flex:1;max-width:420px">
    </div>
    <div id="report-table">
      <div class="table-wrap resp-table"><table>
        <thead><tr><th>날짜</th><th>총평가금</th><th>원금</th><th>수익률</th><th>전일대비</th><th>기준환율</th><th>환차손익</th><th aria-label="본문"></th></tr></thead>
        <tbody>${Array.from({ length: 8 }, () =>
          '<tr><td colspan="8"><div class="skel skel-line" style="width:100%;height:18px"></div></td></tr>').join("")}</tbody>
      </table></div>
    </div>`;
  bindStockTabs(el);

  let pnlDiffs = new Map();
  let mergedRows = null;
  let mergedTotal = 0;
  let reportSearchSeq = 0;
  let reportSearching = false;
  const paintReports = (rows, total = mergedTotal) => {
    const tableBox = $("#report-table", el);
    tableBox.innerHTML = `
    ${listCountHtml(total, { label: reportQuery ? "검색 결과" : "" })}
    <div class="table-wrap resp-table"><table>
      <thead><tr><th>날짜</th><th>총평가금</th><th>원금</th><th>수익률</th><th>전일대비</th><th>기준환율</th><th>환차손익</th><th aria-label="본문"></th></tr></thead>
      <tbody>${rows.map((r) => { const d = pnlDiffs.get(r.date); return `<tr class="${r.has_body ? "clickable" : ""}" ${r.has_body ? `data-report="${r.id}"` : ""}>
        <td class="mono" style="text-align:left" data-label="날짜">${esc(r.date)}${r.snippet ? `<div class="cell-sub search-snippet">${esc(cleanSnippet(r.snippet))}</div>` : ""}</td>
        <td data-label="총평가금">${won(r.total_eval_krw)}</td>
        <td data-label="원금">${won(r.principal_krw)}</td>
        <td data-label="수익률" class="${cls(r.return_rate)}">${pct(r.return_rate)}</td>
        <td data-label="전일대비" class="${cls(d)}">${d != null ? signedWon(d) : "-"}</td>
        <td data-label="기준환율">${r.fx_rate != null ? num(r.fx_rate) : "-"}</td>
        <td data-label="환차손익" class="${cls(r.fx_pnl_krw)}">${r.fx_pnl_krw != null ? won(r.fx_pnl_krw) : "-"}</td>
        <td class="report-open">${r.has_body ? "›" : ""}</td>
      </tr>`; }).join("") || '<tr><td colspan="8" class="empty">결과가 없습니다</td></tr>'}</tbody>
    </table></div>
    ${pagerHtml(reportPage, total)}`;
    bindPager(tableBox, (p) => {
      reportPage = clampPage(p, total);
      setPageUrl(reportPage);
      runReportSearch(reportQuery).then(() =>
        $("#report-table", el)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    });
    $$("[data-report]", tableBox).forEach((row) =>
      row.addEventListener("click", () => {
        reportState.selectedId = Number(row.dataset.report);
        reportState.mode = "read";
        reportState.enteredViaPush = true;
        renderReports();
      }));
  };

  // 검색 중에는 화면 전체를 다시 그리지 않는다. 입력칸을 교체하면 포커스·커서가
  // 풀려 백스페이스가 뒤로가기로 먹히므로, 표 영역만 스켈레톤→결과로 바꾼다.
  const reportTableSkeleton = () => {
    const box = $("#report-table", el);
    if (box) box.innerHTML = `<div class="table-wrap resp-table"><table>
        <thead><tr><th>날짜</th><th>총평가금</th><th>원금</th><th>수익률</th><th>전일대비</th><th>기준환율</th><th>환차손익</th><th aria-label="본문"></th></tr></thead>
        <tbody>${Array.from({ length: 8 }, () =>
          '<tr><td colspan="8"><div class="skel skel-line" style="width:100%;height:18px"></div></td></tr>').join("")}</tbody>
      </table></div>`;
  };
  const runReportSearch = async (q) => {
    const input = $("#report-q", el);
    const seq = ++reportSearchSeq;
    reportSearching = true;
    reportTableSkeleton();
    try {
      const mergedRes = await loadMergedReports(reportPage, q);
      if (seq !== reportSearchSeq || !input?.isConnected) return; // stale 결과 버림
      mergedRows = mergedRes.reports;
      mergedTotal = mergedRes.total ?? mergedRows.length;
      reportSearching = false;
      paintReports(mergedRows, mergedTotal);
    } catch {
      if (seq !== reportSearchSeq || !input?.isConnected) return;
      reportSearching = false;
      const box = $("#report-table", el);
      if (box) box.innerHTML = `<div class="card"><p class="empty">불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p></div>`;
    }
  };
  bindSearchInput($("#report-q", el), (q) => {
    if (q === reportQuery) return;
    reportQuery = q;
    reportPage = 1;
    setPageUrl(1);
    runReportSearch(q);
  });

  const chartsDone = loadReports().then((reports) => {
    if (token !== reportRenderSeq) return;
    pnlDiffs = pnlDiffByDate(reports);
    const rateBox = $("#report-chart-rate", el);
    if (rateBox) rateBox.innerHTML = lineChart(reportSeries(reports, "return_rate"),
      { fmt: (v) => pct(v, 1), color: "#1e40af", zeroLine: true });
    const evalBox = $("#report-chart-eval", el);
    if (evalBox) evalBox.innerHTML = lineChart(reportSeries(reports, "total_eval_krw"),
      { fmt: (v) => wonShort(v) + "원" });
    mountLineCharts(el);
    if (mergedRows && !reportSearching) paintReports(mergedRows, mergedTotal); // 전일대비 채우기 (검색 중이면 검색 결과가 표를 소유)
  }).catch(() => {
    if (token !== reportRenderSeq) return;
    for (const id of ["#report-chart-rate", "#report-chart-eval"]) {
      const box = $(id, el);
      if (box) box.innerHTML = `<div class="stat-sub">데이터를 불러오지 못했습니다</div>`;
    }
  });
  const tableDone = loadMergedReports(reportPage, reportQuery).then((mergedRes) => {
    if (token !== reportRenderSeq || reportSearchSeq > 0) return; // 검색이 시작됐으면 그쪽이 표를 소유
    mergedRows = mergedRes.reports;
    mergedTotal = mergedRes.total ?? mergedRows.length;
    paintReports(mergedRows, mergedTotal);
  }).catch(() => {
    if (token !== reportRenderSeq) return;
    const box = $("#report-table", el);
    if (box) box.innerHTML = `<div class="card"><p class="empty">불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p></div>`;
  });
  await Promise.all([chartsDone, tableDone]);
}

async function renderReportDetail(el, id, token) {
  el.innerHTML = `
    ${stockTabsHtml("reports")}
    <div class="note-head"><button class="btn" id="report-back">← 목록</button></div>
    ${skeletonNoteDoc()}`;
  bindReportTabs(el);
  bindReportBack(el);
  let r;
  try {
    r = await api("/api/reports/" + id);
    if (token !== reportRenderSeq) return; // stale 상세 렌더 버림
  } catch (e) {
    el.innerHTML = `
      ${stockTabsHtml("reports")}
      <div class="note-head"><button class="btn" id="report-back">← 목록</button></div>
      <div class="card"><p class="empty">리포트를 불러올 수 없습니다: ${esc(friendlyErrorMessage(e))}</p></div>`;
    bindReportTabs(el);
    bindReportBack(el);
    return;
  }
  document.title = r.date + " 리포트 · 주식 · KDJ Lighthouse";
  const stat = (label, value, klass = "") =>
    `<div class="report-stat"><span>${label}</span><strong class="${klass}">${value}</strong></div>`;
  el.innerHTML = `
    ${stockTabsHtml("reports")}
    <div class="note-head">
      <button class="btn" id="report-back">← 목록</button>
    </div>
    <div class="card note-doc">
      <h2 class="note-title">${esc(r.date)} 리포트</h2>
      <div class="report-stats">
        ${stat("총평가금", won(r.total_eval_krw))}
        ${stat("원금", won(r.principal_krw))}
        ${stat("수익률", pct(r.return_rate), cls(r.return_rate))}
        ${stat("기준환율", r.fx_rate != null ? num(r.fx_rate) : "-")}
        ${stat("환차손익", r.fx_pnl_krw != null ? won(r.fx_pnl_krw) : "-", cls(r.fx_pnl_krw))}
      </div>
      ${r.summary_body ? `<div class="md-body report-summary">${renderMarkdown(r.summary_body)}</div>` : ""}
      ${r.report_body ? `<div class="md-body">${renderMarkdown(r.report_body)}</div>` : ""}
      ${!r.summary_body && !r.report_body ? '<p class="empty">본문이 없습니다</p>' : ""}
    </div>`;
  bindReportTabs(el);
  bindToggleState(el, "report-" + r.id);
  hydrateRich(el, { renderMarkdown }).then(() => scrollToBlockAnchor(el));
  bindReportBack(el);
  window.scrollTo({ top: 0 });
}

// 상세 화면 탭: 다른 탭으로 이동하거나, 리포트 탭 재클릭 시 목록으로 복귀
function bindReportTabs(el) {
  bindStockTabs(el, (view, isActive) => {
    const wasRead = reportState.mode === "read";
    reportState.mode = "list";
    reportState.selectedId = null;
    reportState.enteredViaPush = false;
    if (view === "reports" && isActive && wasRead) {
      navigateTo("/reports", { replace: true });
      renderReports();
    }
  });
}

function bindReportBack(el) {
  $("#report-back", el)?.addEventListener("click", () => {
    // 목록 버튼은 히스토리 이전 항목이 아니라 리포트 목록으로 간다
    // (노트 상세 목록 버튼과 같은 규칙, 현재 항목 replace)
    reportState.mode = "list";
    reportState.selectedId = null;
    reportState.enteredViaPush = false;
    navigateTo("/reports", { replace: true });
    renderReports();
  });
}
