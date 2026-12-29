// 자산관리 뷰 — 전부 데이터화.
// 수치는 DB 값(assets 잔액 · holdings 총평가 · settings 가정값)에서 계산하고,
// 하드코딩된 숫자는 없다 (시드 기본값은 워커 settings 기본값이 정본).
import {
  $, $$, esc, won, wonShort, pct, num, cls, api, apiWrite,
  updateSettingsCache, listCountHtml, goToTabView,
  friendlyErrorMessage,
} from "../core.js";
import {
  card, statCard, lineChart, mountLineCharts, donutChart, bindTips, openGenericModal, showAlert, viewShellHtml, flashAndFocus,
} from "../ui.js";
import {
  pageHead, nextColumnSort, columnSortHeadHtml, listControlsHtml,
} from "../components.js";
import {
  HOLDING_FILTER_COLUMNS, HOLDING_SORT_COLUMNS, filterSortHoldings,
} from "./stocks.js";

const KINDS = ["적금", "청약", "예금", "현금", "기타"];

// 포트폴리오 처방전 필터·정렬: 보유 종목과 같은 데이터·규칙 (계좌·시장 필터 AND,
// 표시 컬럼인 평가금·비중·수익률 정렬 순환, 기본은 평가금 내림차순, 모바일 선택 컨트롤)
const RX_SORT_COLUMNS = HOLDING_SORT_COLUMNS.filter(({ key }) =>
  ["eval_krw", "weight", "return_rate"].includes(key));
const rxFilters = { account: "", market: "" };
let rxSort = { key: null, dir: "asc" };

// ---------- 시뮬레이션 (순수 함수 — 테스트에서 직접 검증) ----------
// 입력은 전부 실데이터: 계좌 예상 잔액·월납입, 현금성 자산 평가액, 주식(현금성 자산 제외) 평가액.
// 미래적금은 만기월에 만기 수령액으로 교체된 뒤 자유적금 금리로 굴리고,
// 자유적금·청약은 월복리+납입, 주식은 연수익률 월복리+ISA 월납입, 현금성 자산은 고정.
export function fullMonthsBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  return months;
}

export function simulateAssets(input) {
  const {
    today, months, stockReturn,
    future, free, cheongyak, other, sgov, stockExSgov, isaMonthly,
    futureMaturityAmount, freeRate, cheongyakRate,
  } = input;
  const maturityMonth = future?.maturity
    ? Math.max(0, fullMonthsBetween(today, future.maturity)) : null;
  let futureBal = future?.est_balance || 0;
  let freeBal = free?.est_balance || 0;
  let cheongBal = cheongyak?.est_balance || 0;
  let stockBal = stockExSgov || 0;
  const rows = [];
  for (let m = 0; m <= months; m++) {
    if (m > 0) {
      if (maturityMonth != null && m === maturityMonth) {
        futureBal = futureMaturityAmount;
      } else if (maturityMonth != null && m > maturityMonth) {
        futureBal = futureBal * (1 + freeRate / 12) + (future?.monthly || 0);
      } else {
        futureBal += future?.monthly || 0;
      }
      freeBal = freeBal * (1 + freeRate / 12) + (free?.monthly || 0);
      cheongBal = cheongBal * (1 + cheongyakRate / 12) + (cheongyak?.monthly || 0);
      stockBal = stockBal * (1 + stockReturn / 12) + isaMonthly;
    }
    const otherBal = (other?.est_balance || 0) + m * (other?.monthly || 0);
    const cashPool = futureBal + sgov + freeBal;
    const stock = stockBal + sgov;
    rows.push({
      month: m,
      future: Math.round(futureBal),
      sgov: Math.round(sgov),
      free: Math.round(freeBal),
      cashPool: Math.round(cashPool),
      cheongyak: Math.round(cheongBal),
      stock: Math.round(stock),
      other: Math.round(otherBal),
      total: Math.round(cashPool + cheongBal + stockBal + otherBal),
    });
  }
  return { rows, maturityMonth };
}

// ---------- 순자산 추이 (순수 함수 — 테스트에서 직접 검증) ----------
// history: [{ date, stock_krw, cash_krw, total_krw }] 날짜 오름차순 (워커 재구성)
export function filterTrend(history, today, months) {
  // months=0: 어제 대비 — 가장 최근 기록 2개 (전일 기록이 없으면 직전 기록일과 비교, 기준일은 화면에 표시)
  if (months === 0) return (history || []).slice(-2);
  const [ty, tm, td] = today.split("-").map(Number);
  const cutoff = new Date(Date.UTC(ty, tm - 1 - months, td)).toISOString().slice(0, 10);
  const pts = (history || []).filter((p) => p.date >= cutoff);
  // 구간 안에 점이 2개 미만이면 가장 최근 2개로 (그래프 최소 조건)
  return pts.length >= 2 ? pts : (history || []).slice(-2);
}

export function trendChange(points) {
  if (!points || points.length < 2) return null;
  const first = points[0].total_krw;
  const last = points[points.length - 1].total_krw;
  return {
    from: points[0].date,
    amount: last - first,
    rate: first ? (last - first) / first : null,
  };
}

function findAsset(assets, keyword) {
  return assets.find((a) => String(a.name).includes(keyword)) || null;
}

function simInput(data, stockReturn) {
  const s = data.settings;
  const future = findAsset(data.assets, "미래적금");
  const cheongyak = findAsset(data.assets, "청약");
  const free = findAsset(data.assets, "자유적금");
  const named = new Set([future, cheongyak, free].filter(Boolean).map((a) => a.id));
  const rest = data.assets.filter((a) => !named.has(a.id));
  return {
    today: data.today,
    months: Math.max(1, Math.round(s.asset_sim_months || 36)),
    stockReturn,
    future, free, cheongyak,
    other: {
      est_balance: rest.reduce((sum, a) => sum + a.est_balance, 0),
      monthly: rest.reduce((sum, a) => sum + (a.monthly || 0), 0),
    },
    sgov: data.stock.sgov_eval_krw || 0,
    stockExSgov: Math.max(0, data.stock.total_eval_krw - (data.stock.sgov_eval_krw || 0)),
    isaMonthly: (s.asset_isa_sp500_monthly || 0) + (s.asset_isa_world_monthly || 0),
    futureMaturityAmount: s.asset_future_maturity_amount || 0,
    freeRate: s.asset_free_rate_after_tax || 0,
    cheongyakRate: s.asset_cheongyak_rate || 0,
  };
}

let assetsRenderSeq = 0;
export async function renderAssets() {
  const seq = ++assetsRenderSeq;
  const el = $("#view-assets");
  el.innerHTML = viewShellHtml("assets");
  const data = await api("/api/assets");
  if (seq !== assetsRenderSeq || !el.isConnected) return;
  const s = data.settings;
  let stockReturn = s.asset_sim_stock_return ?? 0.07;
  let showAllMonths = false;
  let trendMonths = 6;

  const paint = () => {
    const future = findAsset(data.assets, "미래적금");
    const free = findAsset(data.assets, "자유적금");
    const cheongyak = findAsset(data.assets, "청약");
    const isaMonthly = (s.asset_isa_sp500_monthly || 0) + (s.asset_isa_world_monthly || 0);
    const monthlySaving = (data.totals?.monthly_total || 0) + isaMonthly;
    const currentCashPool = (future?.est_balance || 0) + (data.stock?.sgov_eval_krw || 0)
      + (free?.est_balance || 0);
    const sim = simulateAssets(simInput(data, stockReturn));
    const months = sim.rows.length - 1;
    const atMaturity = sim.rows[Math.min(sim.maturityMonth ?? months, months)];
    const atEnd = sim.rows[months];
    const goalPct = s.asset_goal_amount ? currentCashPool / s.asset_goal_amount : 0;
    const maturityGoalPct = s.asset_goal_amount ? atMaturity.cashPool / s.asset_goal_amount : 0;

    const milestoneIdx = [...new Set(
      [0, 6, 12, 18, 24, sim.maturityMonth, months].filter((m) => m != null && m <= months)
    )].sort((a, b) => a - b);
    const tableRows = (showAllMonths ? sim.rows : milestoneIdx.map((m) => sim.rows[m]))
      .map((r) => `<tr${r.month === sim.maturityMonth ? ' class="row-mark"' : ""}>
        <td>${r.month}개월${r.month === sim.maturityMonth ? " · 만기" : ""}</td>
        <td>${wonShort(r.future)}원</td><td>${wonShort(r.sgov)}원</td>
        <td>${wonShort(r.free)}원</td><td><b style="font-weight:600">${wonShort(r.cashPool)}원</b></td>
        <td>${wonShort(r.cheongyak)}원</td><td>${wonShort(r.stock)}원</td>
        <td><b style="font-weight:600">${wonShort(r.total)}원</b></td></tr>`).join("");

    const cashCards = [
      ["적금", atMaturity.future, `만기 수령 ${won(s.asset_future_maturity_amount)}`],
      ["현금성 자산", atMaturity.sgov, "현재 평가액 고정 가정"],
      ["자유적금", atMaturity.free, `세후 연 ${pct(s.asset_free_rate_after_tax, 2)} 월복리`],
    ].map(([label, value, sub]) => statCard(label, won(value), sub)).join("");

    const allocRows = [
      ...data.assets.map((a) => [a.name, a.monthly || 0]),
      ["ISA · 지수 ETF 1", s.asset_isa_sp500_monthly || 0],
      ["ISA · 지수 ETF 2", s.asset_isa_world_monthly || 0],
      ["고정지출 (구독 등)", s.asset_fixed_cost || 0],
    ];
    const allocSum = allocRows.reduce((sum, [, v]) => sum + v, 0);
    const living = (s.asset_salary || 0) - allocSum;
    const allocHtml = allocRows.map(([label, v]) =>
      `<tr><td>${esc(label)}</td><td>${won(v)}</td>
       <td>${s.asset_salary ? pct(v / s.asset_salary, 1) : "-"}</td></tr>`).join("")
      + `<tr><td><b style="font-weight:600">생활비 (잔여)</b></td>
         <td><b style="font-weight:600">${won(living)}</b></td>
         <td>${s.asset_salary ? pct(living / s.asset_salary, 1) : "-"}</td></tr>`;

    const accountRows = data.assets.map((a) => `<tr data-asset-id="${a.id}" class="clickable">
        <td><b style="font-weight:500">${esc(a.name)}</b>
          <div class="cell-sub">${esc(a.kind)}${a.memo ? " · " + esc(a.memo) : ""}</div></td>
        <td data-label="예상 현재 잔액">${won(a.est_balance)}<div class="cell-sub">기록 ${won(a.balance)} · ${esc(a.base_date || "-")} 기준</div></td>
        <td data-label="월 납입">${won(a.monthly)}</td>
        <td data-label="만기">${a.maturity ? esc(a.maturity) : "-"}${a.maturity_est != null
          ? `<div class="cell-sub">납입 원금 기준 ${won(a.maturity_est)}</div>` : ""}</td>
      </tr>`).join("")
      + `<tr data-stock-link="1" class="clickable">
        <td><b style="font-weight:500">주식 포트폴리오</b>
          <div class="cell-sub">holdings 자동 연동 · 주식 화면에서 수정</div></td>
        <td data-label="예상 현재 잔액">${won(data.stock.total_eval_krw)}<div class="cell-sub">${data.stock.holdings_count}종목${data.stock.latest_report_date ? " · " + esc(data.stock.latest_report_date) + " 리포트" : ""}</div></td>
        <td data-label="월 납입">${won(isaMonthly)}<div class="cell-sub">ISA 자동매수</div></td>
        <td data-label="만기">-</td></tr>`;

    const prescriptions = s.asset_prescriptions || {};
    const rxList = filterSortHoldings(
      data.holdings, data.stock.total_eval_krw, rxFilters, rxSort);
    const rxHasFilter = HOLDING_FILTER_COLUMNS.some(({ key }) => rxFilters[key]);
    const rxRows = rxList.map((h) => {
      const key = prescriptions[h.ticker] ? h.ticker : h.name;
      const rx = prescriptions[key] || {};
      const weight = data.stock.total_eval_krw
        ? (h.eval_krw || 0) / data.stock.total_eval_krw : 0;
      return `<tr data-rx-key="${esc(key)}" class="clickable">
        <td><b style="font-weight:500">${esc(h.name)}</b>
          <div class="cell-sub">${esc(h.account || "")} · ${num(h.qty, 4)}주</div></td>
        <td data-label="평가금">${won(h.eval_krw)}</td>
        <td data-label="비중">${pct(weight, 1)}</td>
        <td data-label="수익률" class="${cls(h.return_rate)}">${pct(h.return_rate)}</td>
        <td data-label="처방"><b style="font-weight:600">${esc(rx.action || "—")}</b>
          ${rx.memo ? `<div class="cell-sub">${esc(rx.memo)}</div>` : ""}</td></tr>`;
    }).join("");

    const checklist = s.asset_checklist || [];
    const checkHtml = checklist.map((c, i) => `
      <label class="check-row">
        <input type="checkbox" data-check-idx="${i}" ${c.done ? "checked" : ""}>
        <span><b style="font-weight:500" class="${c.done ? "check-done" : ""}">${esc(c.label)}</b>
        ${c.detail ? `<span class="cell-sub" style="display:block">${esc(c.detail)}</span>` : ""}</span>
      </label>`).join("");

    const trendPts = filterTrend(data.history, data.today, trendMonths);
    const change = trendChange(trendPts);
    const trendLabel = trendMonths === 0 ? "어제 대비"
      : trendMonths === 1 ? "최근 한달" : trendMonths === 12 ? "최근 1년" : `최근 ${trendMonths}개월`;
    const changeHtml = change
      ? `<span class="${cls(change.amount)}" style="font-weight:700">${change.amount >= 0 ? "+" : "−"}${won(Math.abs(change.amount))} (${change.amount >= 0 ? "+" : "−"}${pct(Math.abs(change.rate), 1)})</span>
         <span class="muted">· ${trendLabel} (${esc(change.from)}부터)</span>`
      : `<span class="muted">추이 데이터 부족</span>`;

    el.innerHTML = `
    ${pageHead("자산", "순자산 추이와 월 배분 계획")}
    <div class="card" style="margin-bottom:16px">
      <div class="tx-chart-head">
        <div>
          <h3 class="card-title">현재 총 금융 순자산</h3>
          <div class="stat-value">${won(data.totals.net_worth)}</div>
          <div class="stat-sub">${changeHtml}</div>
          <div class="stat-sub">주식 ${wonShort(data.stock.total_eval_krw)}원 · 현금성 ${wonShort(data.totals.cash)}원</div>
        </div>
        <div class="seg" id="trend-range-seg">
          ${[[0, "하루"], [1, "한달"], [6, "6개월"], [12, "1년"]].map(([m, label]) =>
            `<button type="button" data-months="${m}" class="${trendMonths === m ? "active" : ""}">${label}</button>`).join("")}
        </div>
      </div>
      ${lineChart(trendPts.map((p) => ({
        x: p.date.slice(5),
        y: p.total_krw,
        tip: `${p.date} · 주식 ${wonShort(p.stock_krw)}원 + 현금성 ${wonShort(p.cash_krw)}원`,
      })), { fmt: (v) => wonShort(v) + "원", height: 240 })}
      <p class="tx-chart-note muted">주식 리포트 총평가 + 적금·청약 잔액 역산(월 납입 기준, 이자 제외) 추정
        ${data.history?.length ? `· 기록 시작 ${esc(data.history[0].date)}` : ""}</p>
    </div>

    <div class="grid grid-3">
      ${statCard(`${esc(s.asset_goal_name)} (${esc(s.asset_goal_date)} 만기)`, won(atMaturity.cashPool),
        `목표 ${won(s.asset_goal_amount)} 대비 ${pct(maturityGoalPct, 1)}`)}
      ${statCard(`${months}개월 뒤 예상 총자산`, won(atEnd.total),
        `주식 연 ${pct(stockReturn, 0)} 가정 · 현금 풀 ${wonShort(atEnd.cashPool)}원`)}
      ${statCard("월 적립 합계", won(monthlySaving),
        `적금·청약 ${wonShort(data.totals.monthly_total)}원 + ISA ${wonShort(isaMonthly)}원`)}
    </div>

    <div class="grid grid-2 stack">
      ${card("자산 구성", "예상 현재 잔액 기준",
        donutChart(Object.entries(data.totals.by_kind).map(([k, v]) => ({ label: k, value: v })),
          { centerLabel: "순자산", centerValue: wonShort(data.totals.net_worth) + "원" }))}
      <div class="card">
        <div class="card-head"><h3 class="card-title">${esc(s.asset_goal_name)} 목표</h3>
          <p class="card-desc">현재 현금 풀(적금 + 현금성 자산 + 자유적금) 기준</p></div>
        <div class="stat-value">${won(currentCashPool)}</div>
        <div class="stat-sub">목표 ${won(s.asset_goal_amount)} · ${esc(s.asset_goal_date)}까지 · ${pct(goalPct, 1)} 달성</div>
        <div class="budget-track"><div class="budget-fill${goalPct > 1 ? " over" : ""}"
          style="transform:scaleX(${Math.min(goalPct, 1).toFixed(4)})"></div></div>
        <p class="muted" style="margin:12px 0 0">만기 시점 예상 ${won(atMaturity.cashPool)} (${pct(maturityGoalPct, 1)})
          · ${months}개월 시점 ${won(atEnd.cashPool)}</p>
        <div style="margin-top:12px"><button class="btn" id="asset-goal-edit">목표·가정값 수정</button></div>
      </div>
    </div>

    <h2 class="section-title">자산 시뮬레이션</h2>
    <div class="card">
      <div class="filters" style="margin-bottom:12px">
        <span class="muted" style="font-size:13px">주식 연수익률</span>
        <span style="flex:1"></span>
        <div class="seg" id="sim-return-seg">
          ${[0, 0.07, 0.1].map((r) =>
            `<button type="button" data-ret="${r}" class="${stockReturn === r ? "active" : ""}">${pct(r, 0)}</button>`).join("")}
        </div>
        <button class="btn" id="sim-all-toggle">${showAllMonths ? "마일스톤만 보기" : "전체 개월 보기"}</button>
        <button class="btn" id="asset-assump-edit">가정값 수정</button>
      </div>
      ${lineChart(sim.rows.map((r) => ({ x: `${r.month}개월`, y: r.total })),
        { fmt: (v) => wonShort(v) + "원", height: 240 })}
      <p class="muted" style="margin:8px 0 12px">현재 실데이터에서 출발 · 미래적금 만기 수령 ${won(s.asset_future_maturity_amount)},
        자유적금 세후 연 ${pct(s.asset_free_rate_after_tax, 2)}, 청약 연 ${pct(s.asset_cheongyak_rate, 1)},
        현금성 자산 현재 평가액 고정, ISA 월 ${won(isaMonthly)} 적립 가정</p>
      <div class="table-wrap" style="border:0;padding:0"><table>
        <thead><tr><th>회차</th><th>적금</th><th>현금성 자산</th><th>자유적금</th>
          <th>현금 풀</th><th>청약</th><th>주식</th><th>총자산</th></tr></thead>
        <tbody>${tableRows}</tbody></table></div>
    </div>

    <h2 class="section-title">현금 풀 조달 구조</h2>
    <div class="grid grid-4">${cashCards}
      ${statCard("합계 (만기 시점)", won(atMaturity.cashPool),
        `목표 ${won(s.asset_goal_amount)} 대비 ${pct(maturityGoalPct, 1)}`)}
    </div>

    <div class="grid grid-2 stack">
      <div>
        <h2 class="section-title flush">월 현금흐름 배분</h2>
        ${card(`월급 ${won(s.asset_salary)}`, "생활비는 잔여로 계산",
          `<div class="table-wrap" style="border:0;padding:0"><table>
            <thead><tr><th>항목</th><th>금액</th><th>비중</th></tr></thead>
            <tbody>${allocHtml}</tbody></table></div>`)}
      </div>
      <div>
        <h2 class="section-title flush">계좌</h2>
        <div class="filters" style="margin-bottom:10px">
          ${listCountHtml(data.assets.length + 1, { unit: "개" })}
          <span style="flex:1"></span>
          <button class="btn" id="asset-snapshot">스냅샷 기록</button>
          <button class="btn btn-primary" id="asset-add">계좌 추가</button>
        </div>
        <div class="table-wrap resp-table"><table>
          <thead><tr><th>계좌</th><th>예상 현재 잔액</th><th>월 납입</th><th>만기</th></tr></thead>
          <tbody>${accountRows}</tbody></table></div>
        <p class="muted" style="margin:8px 0 0">예상 현재 잔액 = 기록 잔액 + 기준일 이후 경과 개월 × 월 납입 (이자 제외).
          잔액을 고치면 기준일이 그날로 갱신됩니다.</p>
      </div>
    </div>

    <h2 class="section-title">포트폴리오 처방전</h2>
    ${listCountHtml(rxList.length, { label: rxHasFilter ? "필터 결과" : "", unit: "종목" })}
    ${listControlsHtml({
      filterColumns: HOLDING_FILTER_COLUMNS, sortColumns: RX_SORT_COLUMNS,
      filters: rxFilters, sort: rxSort, rows: data.holdings,
      filterAttr: "data-rx-filter", sortSelectAttr: "data-rx-sort-select",
      defaultSortLabel: "기본 평가금순", ariaLabel: "포트폴리오 처방전 필터와 정렬",
    })}
    <div class="table-wrap resp-table"><table>
      <thead><tr><th>종목</th>${RX_SORT_COLUMNS.map((col) => columnSortHeadHtml(col, rxSort, "data-rx-sort")).join("")}<th>처방 (눌러서 수정)</th></tr></thead>
      <tbody>${rxRows || `<tr><td colspan="5" class="empty">${rxHasFilter ? "조건에 맞는 종목이 없습니다" : "보유 종목이 없습니다"}</td></tr>`}</tbody></table></div>

    <div class="stack">
      ${card("리스크 · 체크리스트", `${checklist.filter((c) => c.done).length}/${checklist.length} 완료`, checkHtml)}
    </div>`;

    mountLineCharts(el);
    bindTips(el);
    bindEvents(sim);
  };

  const CASH_KINDS = new Set(["적금", "예금", "현금"]);
  const recomputeAssetTotals = () => {
    const today = data.today;
    const stockTotal = Math.round(data.stock?.total_eval_krw || 0);
    let cashTotal = 0;
    let otherTotal = 0;
    let monthlyTotal = 0;
    const byKind = { "주식": stockTotal };
    for (const a of data.assets) {
      const elapsed = Math.max(0, fullMonthsBetween(a.base_date, today));
      const est = Math.round((Number(a.balance) || 0) + (Number(a.monthly) || 0) * elapsed);
      a.est_balance = est;
      if (a.maturity) {
        const rem = Math.max(0, fullMonthsBetween(today, a.maturity));
        a.maturity_est = Math.round(est + (Number(a.monthly) || 0) * rem);
      } else {
        a.maturity_est = null;
      }
      if (CASH_KINDS.has(a.kind)) cashTotal += est;
      else otherTotal += est;
      monthlyTotal += Number(a.monthly) || 0;
      byKind[a.kind] = (byKind[a.kind] || 0) + est;
    }
    const netWorth = stockTotal + cashTotal + otherTotal;
    data.totals = {
      ...(data.totals || {}),
      cash: cashTotal,
      other: otherTotal,
      monthly_total: monthlyTotal,
      net_worth: netWorth,
      by_kind: byKind,
    };
    if (Array.isArray(data.history)) {
      const todayPt = data.history.find((h) => h.date === today);
      if (todayPt) {
        todayPt.total_krw = netWorth;
        todayPt.cash_krw = cashTotal;
        todayPt.stock_krw = stockTotal;
      } else {
        data.history.push({ date: today, total_krw: netWorth, cash_krw: cashTotal, stock_krw: stockTotal });
        data.history.sort((a, b) => a.date.localeCompare(b.date));
      }
    }
  };
  const onAssetsView = () => seq === assetsRenderSeq && el.isConnected;

  const bindEvents = () => {
    $$("#trend-range-seg button", el).forEach((btn) => {
      btn.addEventListener("click", () => {
        trendMonths = Number(btn.dataset.months);
        paint();
      });
    });
    $$("#sim-return-seg button", el).forEach((btn) => {
      btn.addEventListener("click", () => {
        stockReturn = Number(btn.dataset.ret);
        paint();
      });
    });
    $("#sim-all-toggle", el).addEventListener("click", () => {
      showAllMonths = !showAllMonths;
      paint();
    });
    $("#asset-goal-edit", el).addEventListener("click", () => openAssumptions());
    $("#asset-assump-edit", el).addEventListener("click", () => openAssumptions());
    $("#asset-add", el).addEventListener("click", () => openAssetEditor(null));
    $("#asset-snapshot", el).addEventListener("click", async () => {
      const r = await apiWrite("/api/assets/snapshot", "POST", {});
      if (!onAssetsView()) return;
      if (r?.date && r.total_krw != null && Array.isArray(data.history)) {
        const pt = data.history.find((h) => h.date === r.date);
        if (pt) pt.total_krw = r.total_krw;
        else {
          data.history.push({ date: r.date, total_krw: r.total_krw });
          data.history.sort((a, b) => a.date.localeCompare(b.date));
        }
      }
      paint();
    });
    $$("[data-asset-id]", el).forEach((tr) => {
      tr.addEventListener("click", () => {
        const id = Number(tr.dataset.assetId);
        if (id < 0) return; // 생성 POST 응답 대기 중 임시 ID 수정 방지
        const a = data.assets.find((x) => x.id === id);
        if (a) openAssetEditor(a);
      });
    });
    $("[data-stock-link]", el)?.addEventListener("click", () => goToTabView("stocks"));
    $$("[data-rx-key]", el).forEach((tr) => {
      tr.addEventListener("click", () => openPrescriptionEditor(tr.dataset.rxKey));
    });
    $$("[data-rx-filter]", el).forEach((sel) =>
      sel.addEventListener("change", () => {
        rxFilters[sel.dataset.rxFilter] = sel.value;
        paint();
      }));
    $$("[data-rx-sort]", el).forEach((btn) =>
      btn.addEventListener("click", () => {
        rxSort = nextColumnSort(rxSort, btn.dataset.rxSort);
        paint();
      }));
    $("[data-rx-sort-select]", el)?.addEventListener("change", (e) => {
      const [key, dir] = e.target.value.split(":");
      rxSort = key ? { key, dir } : { key: null, dir: "asc" };
      paint();
    });
    $$("[data-check-idx]", el).forEach((box) => {
      box.addEventListener("change", () => {
        const prevList = s.asset_checklist;
        const list = (s.asset_checklist || []).map((c, i) =>
          i === Number(box.dataset.checkIdx) ? { ...c, done: box.checked } : c);
        s.asset_checklist = list;
        updateSettingsCache({ asset_checklist: list });
        box.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done", box.checked);
        apiWrite("/api/settings/asset_checklist", "PUT", { value: list }, { silent: true })
          .catch((e) => {
            s.asset_checklist = prevList;
            updateSettingsCache({ asset_checklist: prevList });
            box.checked = !box.checked;
            box.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done", box.checked);
            showAlert("체크리스트 저장 실패: " + friendlyErrorMessage(e));
          });
      });
    });
  };

  const openAssetEditor = (a) => {
    const isNew = !a;
    let savedAssetId = a?.id ?? null;
    openGenericModal({
      title: isNew ? "계좌 추가" : "계좌 수정",
      bodyHtml: `
        <label class="field"><span>계좌명</span>
          <input id="as-name" type="text" value="${esc(a?.name || "")}"></label>
        <div class="field-row">
          <label class="field"><span>종류</span><select id="as-kind">
            ${KINDS.map((k) => `<option ${a?.kind === k ? "selected" : ""}>${k}</option>`).join("")}
          </select></label>
          <label class="field"><span>잔액 (원)</span>
            <input id="as-balance" type="number" inputmode="numeric" min="0" value="${a?.balance ?? ""}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>월 납입액 (원)</span>
            <input id="as-monthly" type="number" inputmode="numeric" min="0" value="${a?.monthly ?? ""}"></label>
          <label class="field"><span>잔액 기준일</span>
            <input id="as-base" type="date" value="${esc(a?.base_date || data.today)}"></label>
          <label class="field"><span>만기일</span>
            <input id="as-maturity" type="date" value="${esc(a?.maturity || "")}"></label>
        </div>
        <label class="field"><span>메모</span>
          <input id="as-memo" type="text" value="${esc(a?.memo || "")}"></label>`,
      resolveFocus: () => savedAssetId != null
        ? $(`[data-asset-id="${savedAssetId}"]`, el)
        : $("#asset-add", el),
      onSave: async () => {
        const body = {
          name: $("#as-name").value.trim(),
          kind: $("#as-kind").value,
          balance: $("#as-balance").value === "" ? 0 : Number($("#as-balance").value),
          monthly: $("#as-monthly").value === "" ? 0 : Number($("#as-monthly").value),
          base_date: $("#as-base").value || data.today,
          maturity: $("#as-maturity").value || null,
          memo: $("#as-memo").value.trim() || null,
          sort: a?.sort ?? 99,
        };
        if (!body.name) throw new Error("계좌명을 입력해주세요.");
        // 낙관적 반영 + 서버 응답 item으로 로컬 패치 (전체 스켈레톤 리패치 제거)
        if (isNew) {
          const temp = { id: -Date.now(), version: 1, ...body, est_balance: body.balance, maturity_est: null };
          savedAssetId = temp.id;
          data.assets.push(temp);
          recomputeAssetTotals();
          paint();
          apiWrite("/api/assets", "POST", body, { silent: true }).then((r) => {
            if (r?.item) Object.assign(temp, r.item);
            if (r?.id) { temp.id = r.id; savedAssetId = r.id; }
            if (r?.version != null) temp.version = r.version;
            recomputeAssetTotals();
            if (!onAssetsView()) return;
            paint();
            const row = $(`[data-asset-id="${savedAssetId}"]`, el);
            if (row) flashAndFocus(row, { scroll: false });
          }).catch((e) => {
            data.assets = data.assets.filter((x) => x !== temp);
            recomputeAssetTotals();
            if (onAssetsView()) paint();
            showAlert("계좌 저장 실패: " + friendlyErrorMessage(e));
          });
        } else {
          const prev = { ...a };
          Object.assign(a, body);
          recomputeAssetTotals();
          paint();
          apiWrite(`/api/assets/${a.id}`, "PUT",
            { ...body, ...(a.version != null ? { expected_version: a.version } : {}) }, { silent: true })
            .then((r) => {
              if (r?.item) Object.assign(a, r.item);
              else if (r?.version != null) a.version = r.version;
              recomputeAssetTotals();
              if (!onAssetsView()) return;
              paint();
              const row = $(`[data-asset-id="${a.id}"]`, el);
              if (row) flashAndFocus(row, { scroll: false });
            }).catch((e) => {
              Object.assign(a, prev);
              recomputeAssetTotals();
              if (onAssetsView()) paint();
              showAlert("계좌 저장 실패: " + friendlyErrorMessage(e));
            });
        }
      },
      onDelete: isNew ? null : async () => {
        const idx = data.assets.findIndex((x) => x.id === a.id);
        const removed = idx >= 0 ? data.assets.splice(idx, 1)[0] : a;
        recomputeAssetTotals();
        paint();
        apiWrite(`/api/assets/${a.id}`, "DELETE", null, { silent: true }).catch((e) => {
          if (idx >= 0) data.assets.splice(idx, 0, removed);
          recomputeAssetTotals();
          if (onAssetsView()) paint();
          showAlert("계좌 삭제 실패: " + friendlyErrorMessage(e));
        });
      },
      deleteLabel: a?.name,
    });
  };

  const openPrescriptionEditor = (key) => {
    const rx = (s.asset_prescriptions || {})[key] || {};
    const holding = data.holdings.find((h) => h.ticker === key || h.name === key);
    openGenericModal({
      title: `처방 수정 · ${holding?.name || key}`,
      bodyHtml: `
        <label class="field"><span>처방</span>
          <input id="rx-action" type="text" value="${esc(rx.action || "")}"></label>
        <label class="field"><span>메모</span>
          <textarea id="rx-memo" rows="3">${esc(rx.memo || "")}</textarea></label>`,
      resolveFocus: () => $(`[data-rx-key="${CSS.escape(key)}"]`, el),
      onSave: async () => {
        const nextAction = $("#rx-action").value.trim();
        const nextMemo = $("#rx-memo").value.trim();
        if (nextAction === (rx.action || "") && nextMemo === (rx.memo || "")) return;
        const next = {
          ...(s.asset_prescriptions || {}),
          [key]: { action: nextAction, memo: nextMemo },
        };
        const prev = s.asset_prescriptions;
        s.asset_prescriptions = next;
        updateSettingsCache({ asset_prescriptions: next });
        paint();
        apiWrite("/api/settings/asset_prescriptions", "PUT", { value: next }, { silent: true })
          .catch((e) => {
            s.asset_prescriptions = prev;
            updateSettingsCache({ asset_prescriptions: prev });
            if (onAssetsView()) paint();
            showAlert("처방 저장 실패: " + friendlyErrorMessage(e));
          });
      },
    });
  };

  const openAssumptions = () => {
    const numField = (id, label, value, step = "any") =>
      `<label class="field"><span>${label}</span>
        <input id="${id}" type="number" inputmode="decimal" step="${step}" value="${value ?? ""}"></label>`;
    openGenericModal({
      title: "목표 · 가정값 수정",
      resolveFocus: () => $("#asset-goal-edit", el) || $("#asset-assump-edit", el),
      bodyHtml: `
        <label class="field"><span>목표 이름</span>
          <input id="ag-name" type="text" value="${esc(s.asset_goal_name || "")}"></label>
        <div class="field-row">
          ${numField("ag-amount", "목표액 (원)", s.asset_goal_amount)}
          <label class="field"><span>목표일</span>
            <input id="ag-date" type="date" value="${esc(s.asset_goal_date || "")}"></label>
        </div>
        <div class="field-row">
          ${numField("ag-salary", "월급 (원)", s.asset_salary)}
          ${numField("ag-fixed", "고정지출 (원)", s.asset_fixed_cost)}
        </div>
        <div class="field-row">
          ${numField("ag-isa-sp", "ISA S&P500 월 적립 (원)", s.asset_isa_sp500_monthly)}
          ${numField("ag-isa-world", "ISA 토탈월드 월 적립 (원)", s.asset_isa_world_monthly)}
        </div>
        <div class="field-row">
          ${numField("ag-months", "시뮬레이션 개월", s.asset_sim_months, "1")}
          ${numField("ag-ret", "주식 연수익률 (%)", (s.asset_sim_stock_return ?? 0) * 100)}
        </div>
        <div class="field-row">
          ${numField("ag-future-amt", "미래적금 만기 수령액 (원)", s.asset_future_maturity_amount)}
          ${numField("ag-free-rate", "자유적금 세후 금리 (%)", (s.asset_free_rate_after_tax ?? 0) * 100)}
          ${numField("ag-cheong-rate", "청약 금리 (%)", (s.asset_cheongyak_rate ?? 0) * 100)}
        </div>
        <p class="muted" style="font-size:13px">전부 DB(settings)에 저장되고 변경 기록에 남습니다.</p>`,
      onSave: async () => {
        const v = (id) => Number($("#" + id).value);
        const body = {
          asset_goal_name: $("#ag-name").value.trim() || s.asset_goal_name,
          asset_goal_amount: v("ag-amount"),
          asset_goal_date: $("#ag-date").value || s.asset_goal_date,
          asset_salary: v("ag-salary"),
          asset_fixed_cost: v("ag-fixed"),
          asset_isa_sp500_monthly: v("ag-isa-sp"),
          asset_isa_world_monthly: v("ag-isa-world"),
          asset_sim_months: Math.max(1, Math.round(v("ag-months"))),
          asset_sim_stock_return: v("ag-ret") / 100,
          asset_future_maturity_amount: v("ag-future-amt"),
          asset_free_rate_after_tax: v("ag-free-rate") / 100,
          asset_cheongyak_rate: v("ag-cheong-rate") / 100,
        };
        if (Object.values(body).some((x) => typeof x === "number" && !Number.isFinite(x))) {
          throw new Error("숫자 항목을 확인해주세요.");
        }
        if (Object.keys(body).every((k) => body[k] === s[k])) return;
        const prev = {};
        for (const k of Object.keys(body)) prev[k] = s[k];
        Object.assign(s, body);
        updateSettingsCache(body);
        paint();
        apiWrite("/api/settings", "PUT", body, { silent: true }).catch((e) => {
          Object.assign(s, prev);
          updateSettingsCache(prev);
          if (onAssetsView()) paint();
          showAlert("가정값 저장 실패: " + friendlyErrorMessage(e));
        });
      },
    });
  };

  paint();
}
