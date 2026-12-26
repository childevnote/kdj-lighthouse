// 관리 성능 실측 카드·측정 기록 행 (현황·성능 탭 공용)
// 큰 값은 저장된 최신 측정값, 그래프는 일별 중앙값의 직전 3일 이동평균 추이다.
import { esc, num } from "../core.js";
import { statCard, sparkline } from "../ui.js";

export const PERF_METRICS = [
  { key: "ttfb_ms", label: "문서 TTFB" },
  { key: "api_ms", label: "API 핑" },
  { key: "db_ms", label: "DB 응답" },
  { key: "stats_ms", label: "통계 집계" },
];

// 일별 지점마다 그날을 포함한 직전 3일(기록 있는 날 기준) 일별 중앙값 평균.
export function perfMovingAverage3(daily, key) {
  const days = (daily || []).filter((d) => Number.isFinite(d?.[key]));
  return days.map((d, i) => {
    const win = days.slice(Math.max(0, i - 2), i + 1);
    return { x: d.day, y: win.reduce((s, w) => s + w[key], 0) / win.length };
  });
}

export const perfRecent3Average = (daily, key) => {
  const pts = perfMovingAverage3(daily, key);
  return pts.length ? pts[pts.length - 1].y : null;
};

// 최신순 샘플에서 항목별 가장 최근의 측정값 (없는 값은 건너뜀)
export function perfLatestValue(samples, key) {
  for (const s of samples || []) {
    if (Number.isFinite(s?.[key])) return s[key];
  }
  return null;
}

const fmtMs = (v) => (v == null ? "-" : `${num(Math.round(v), 0)}ms`);

export function perfCardsHtml(history) {
  const daily = history?.daily || [];
  const samples = history?.samples || [];
  const cards = PERF_METRICS.map(({ key, label }) => {
    const latest = perfLatestValue(samples, key);
    const avg3 = perfRecent3Average(daily, key);
    const change = latest != null && avg3 > 0
      ? ((latest - avg3) / avg3) * 100 : null;
    const sub = avg3 == null
      ? "최근 3일 평균 기록이 없습니다"
      : `최근 3일 평균 ${fmtMs(avg3)}`
        + (change == null ? ""
          : ` · 평균 대비 <b class="${change > 0 ? "perf-delta-bad" : change < 0 ? "perf-delta-good" : ""}">`
            + `${change > 0 ? "▲ +" : change < 0 ? "▼ " : ""}${change.toFixed(1)}%</b>`);
    const color = change == null || change === 0 ? "var(--down)"
      : change > 0 ? "var(--up)" : "var(--ok)";
    return statCard(label, fmtMs(latest), sub, "",
      sparkline(perfMovingAverage3(daily, key), { color, fmt: (v) => fmtMs(v) }));
  }).join("");
  return `<div class="perf-cards" data-perf-cards>${cards}</div>`;
}

function perfSampleTime(v) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return esc(v || "-");
  return d.toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });
}

// 측정 기록 행 목록 (최신순, 행 클릭 동작 없음).
// 기본 30건만 보여주고 펼치면 서버가 내려준 전체(최대 100건)를 표시합니다.
export const PERF_ROWS_SHOWN = 30;
export function perfRowsHtml(history, expanded = false) {
  const samples = history?.samples || [];
  if (!samples.length) {
    return '<p class="empty">측정 기록이 없습니다. 성능 탭을 열면 자동으로 측정합니다.</p>';
  }
  const shown = expanded ? samples : samples.slice(0, PERF_ROWS_SHOWN);
  const head = ["측정 시각", ...PERF_METRICS.map((m) => m.label)];
  const foldBtn = samples.length > PERF_ROWS_SHOWN
    ? `<button type="button" class="btn fold-toggle" data-perf-fold aria-expanded="${expanded}">${
        expanded ? "접기" : `펼치기 · 전체 ${num(samples.length, 0)}건 보기`}</button>`
    : "";
  return `<div class="table-wrap resp-table perf-rows"><table>
    <thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${shown.map((s) => `<tr>
      <td data-label="측정 시각">${perfSampleTime(s.created_at)}</td>
      ${PERF_METRICS.map((m) =>
        `<td data-label="${esc(m.label)}">${fmtMs(s[m.key] ?? null)}</td>`).join("")}
    </tr>`).join("")}</tbody>
  </table></div>${foldBtn}`;
}
