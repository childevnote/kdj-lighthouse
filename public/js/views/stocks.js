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
import { pageHead } from "../components.js";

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

// 상단 요약 카드 6개: 총평가금/총수익률/총수익금/환율/나스닥/S&P 500
function summaryCards(s, reports, fx, fxMode, indices) {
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
  return `<div class="grid grid-summary">
      ${statCard("총평가금", won(s.total_eval_krw), `보유 ${s.holdings_count}종목`, "",
        sparkline(evalPts, { color: trendColor(evalPts), fmt: (v) => won(v) }))}
      ${statCard(`총수익률${r ? " · " + esc(r.date) : ""}`, pct(r?.return_rate), `원금 ${won(r?.principal_krw)}`, cls(r?.return_rate),
        sparkline(ratePts, { color: trendColor(ratePts, true), fmt: (v) => pct(v), zeroLine: true }))}
      ${statCard("총수익금", pnl == null ? "-" : (pnl > 0 ? "+" : "") + won(pnl), pnlSub, cls(pnl),
        sparkline(pnlPts, { color: trendColor(pnlPts, true), fmt: (v) => (v > 0 ? "+" : "") + won(v), zeroLine: true }))}
      ${fxCard(s, fx, fxMode)}
      ${indexCard("나스닥", indices?.nasdaq)}
      ${indexCard("S&P 500", indices?.sp500)}
    </div>
    <p class="fx-note">평균 환전 환율(보유분) ${num(s.fx.lifo_avg)}원 · 보유 달러원금 $${num(s.usd_principal)} / 원화 원금 ${won(s.fx.lifo_krw)} — 최근 환전부터 역산(LIFO), 전체 환전 ${won(s.fx.total_krw)} → $${num(s.fx.total_usd)}</p>`;
}

export async function renderStocks() {
  const el = $("#view-stocks");
  const [s, holdings, reports, settings, fx, indices] = await Promise.all([
    loadSummary(), loadHoldings(), loadReports(), loadSettings(),
    api("/api/fx").catch(() => null),
    api("/api/indices").catch(() => null),
  ]);
  let fxMode = settings.fx_card_mode === "avg" ? "avg" : "current";
  const held = holdings.filter((h) => h.qty > 0).sort((a, b) => (b.eval_krw || 0) - (a.eval_krw || 0));
  const total = s.total_eval_krw;
  const fxSeries = reportSeries(reports, "fx_rate");

  const weightRows = held.map((h) => {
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
  }).join("");

  const rows = held.map((h) => `<tr>
      <td><b style="font-weight:500">${esc(h.name)}</b><div class="cell-sub">${esc(h.account || "")} · ${esc(h.market || "")}</div></td>
      <td data-label="수량">${num(h.qty, 4)}</td>
      <td data-label="평균매수가">${num(h.avg_price)} <span class="cell-sub">${esc(h.currency || "")}</span></td>
      <td data-label="현재가">${num(h.current_price)}</td>
      <td data-label="평가금">${won(h.eval_krw)}</td>
      <td data-label="비중">${total ? pct((h.eval_krw || 0) / total, 1) : "-"}</td>
      <td data-label="목표">${h.target_weight != null ? pct(h.target_weight, 0) : "-"}</td>
      <td data-label="수익률" class="${cls(h.return_rate)}">${pct(h.return_rate)}</td>
    </tr>`).join("");

  el.innerHTML = `
    ${pageHead("주식", "보유 종목·비중과 수익률", stockTabsHtml("stocks"))}
    ${summaryCards(s, reports, fx, fxMode, indices)}
    <h2 class="section-title">USD/KRW</h2>
    ${card("기준환율 추이", "리포트 기록 기준", lineChart(fxSeries, { fmt: (v) => num(v, 0) + "원", color: "#92400e", height: 200 }))}
    <div class="grid grid-2 stack">
      ${card("총평가금", "총수익률 리포트 기준", lineChart(reportSeries(reports, "total_eval_krw"), { fmt: (v) => wonShort(v) + "원" }))}
      ${card("총수익률", "환율 고려", lineChart(reportSeries(reports, "return_rate"), { fmt: (v) => pct(v, 1), color: "#1e40af", zeroLine: true }))}
    </div>
    <div class="grid grid-3 stack">
      ${card("비중", "종목별 평가 비중", donutChart(held.map((h) => ({ label: h.name, value: h.eval_krw || 0 })), { centerLabel: "총평가금", centerValue: wonShort(total) + "원" }))}
      ${card("시장별", "시장별 평가 비중", donutChart(Object.entries(s.by_market).map(([k, v]) => ({ label: k, value: v })), { centerLabel: "총평가금", centerValue: wonShort(total) + "원" }))}
      ${card("계좌별", "계좌별 평가 비중", donutChart(Object.entries(s.by_account).map(([k, v]) => ({ label: k, value: v })), { centerLabel: "총평가금", centerValue: wonShort(total) + "원" }))}
    </div>
    <h2 class="section-title">현재비중 / 목표비중</h2>
    <div class="card">${weightRows}
      <p class="muted" style="margin:10px 0 0">막대 = 현재비중 (전체 평가금 기준), <span style="color:var(--up)">│</span> = 목표비중</p>
    </div>
    <h2 class="section-title">보유 종목</h2>
    ${listCountHtml(held.length, { unit: "종목" })}
    <div class="table-wrap resp-table"><table>
      <thead><tr><th>종목</th><th>수량</th><th>평균매수가</th><th>현재가</th><th>평가금</th><th>비중</th><th>목표</th><th>수익률</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  bindStockTabs(el);
  mountLineCharts(el);
  bindTips(el);
  // 환율 토글: 즉시 전환 + 서버 settings 저장(변경 기록 포함)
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
      // 화면은 이미 전환됨 — 저장은 백그라운드 silent (버튼 비활성화·진행 바 없음)
      updateSettingsCache({ fx_card_mode: mode });
      apiWrite("/api/settings/fx_card_mode", "PUT", { value: mode }, { silent: true })
        .catch(() => {});
    });
  });
}
