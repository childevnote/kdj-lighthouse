// 공통 UI 컴포넌트: XSS-안전 툴팁 · SVG 차트 · 스켈레톤 · 모달 · 드래그
import { $, $$, esc, num, cls, won, wonShort, colorOf, goToTabView, friendlyErrorMessage } from "./core.js";

// ---------- XSS-안전 툴팁 (innerHTML 미사용, DOM API 직접 생성) ----------
export function tipAttr(lines) {
  const encoded = lines
    .filter((l) => l != null && l !== "")
    .map((l) => (typeof l === "string" ? l : "\x1f" + String(l.sub ?? "")))
    .join("\n");
  return esc(encoded);
}

export function showTip(spec, x, y) {
  const tooltip = $("#tooltip");
  if (!tooltip) return;
  tooltip.replaceChildren();
  const lines = Array.isArray(spec) ? spec : String(spec || "").split("\n");
  lines.forEach((line, i) => {
    if (i > 0) tooltip.appendChild(document.createElement("br"));
    if (typeof line === "object" && line !== null) {
      const span = document.createElement("span");
      span.className = "tt-sub";
      span.textContent = String(line.sub ?? "");
      tooltip.appendChild(span);
    } else if (typeof line === "string" && line.startsWith("\x1f")) {
      const span = document.createElement("span");
      span.className = "tt-sub";
      span.textContent = line.slice(1);
      tooltip.appendChild(span);
    } else {
      tooltip.appendChild(document.createTextNode(String(line)));
    }
  });
  tooltip.classList.remove("hidden");
  const pad = 14;
  const w = tooltip.offsetWidth;
  const h = tooltip.offsetHeight;
  tooltip.style.left = Math.min(x + pad, innerWidth - w - 8) + "px";
  tooltip.style.top = Math.max(y - h - 10, 8) + "px";
}

export function hideTip() {
  $("#tooltip")?.classList.add("hidden");
}

export function bindTips(root) {
  mountBarCharts(root);
  $$("[data-tip]", root).forEach((el) => {
    if (el.dataset.tipBound) return;
    el.dataset.tipBound = "1";
    el.addEventListener("mousemove", (e) => showTip(el.dataset.tip, e.clientX, e.clientY));
    el.addEventListener("mouseleave", hideTip);
  });
}

// ---------- 차트 공통: 컨테이너 실제 너비(px)로 렌더링해 텍스트 비균일 스케일 방지 ----------
// viewBox 고정 + preserveAspectRatio="none"이면 카드가 넓어질 때 축 라벨까지 가로로
// 늘어나 찌그러진다. 그래서 마운트 시점에 clientWidth를 재서 그 너비로 SVG를 그리고,
// ResizeObserver로 너비가 바뀔 때(카드 리사이즈·창 크기 변경) 다시 그린다.
let chartSeq = 0;
const pendingCharts = new Map(); // id -> { render(wrap, w) }
const MAX_PENDING_CHARTS = 64;

function queueChart(id, render) {
  if (pendingCharts.size >= MAX_PENDING_CHARTS) {
    const oldest = pendingCharts.keys().next().value;
    if (oldest !== undefined) pendingCharts.delete(oldest);
  }
  pendingCharts.set(id, { render });
}

function observeChart(wrap, render) {
  let lastW = 0;
  let raf = 0;
  const draw = () => {
    const w = Math.round(wrap.clientWidth);
    if (!w || Math.abs(w - lastW) < 2) return;
    lastW = w;
    render(wrap, w);
  };
  draw();
  if (typeof ResizeObserver === "undefined") return;
  const ro = new ResizeObserver(() => {
    if (!wrap.isConnected) { ro.disconnect(); return; }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
  });
  ro.observe(wrap);
}

function mountPending(root, selector) {
  $$(selector, root).forEach((wrap) => {
    const cfg = pendingCharts.get(wrap.dataset.chart);
    if (!cfg) return;
    pendingCharts.delete(wrap.dataset.chart);
    observeChart(wrap, cfg.render);
  });
}

// ---------- 라인 차트 (영역 + hover 크로스헤어) ----------
export function lineChart(points, { fmt = (v) => num(v), color = "var(--primary)", height = 220, zeroLine = false, onPointClick = null } = {}) {
  const pts = points.filter((p) => p.y != null && Number.isFinite(p.y));
  if (pts.length < 2) return '<p class="empty">데이터가 부족합니다</p>';
  const id = "lc" + (++chartSeq);
  const h = height, ml = 8, mr = 8, mt = 14, mb = 26;
  const vals = pts.map((p) => p.y);
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  if (zeroLine) { min = Math.min(min, 0); max = Math.max(max, 0); }
  const pad = (max - min) * 0.12 || Math.abs(max) * 0.05 || 1;
  min -= pad;
  max += pad;
  const Y = (v) => mt + (1 - (v - min) / (max - min)) * (h - mt - mb);
  const last = pts[pts.length - 1];
  const render = (wrap, w) => {
    const X = (i) => ml + (i / (pts.length - 1)) * (w - ml - mr);
    const line = pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
    const area = `${line} L${X(pts.length - 1).toFixed(1)},${h - mb} L${X(0).toFixed(1)},${h - mb} Z`;
    let grid = "";
    for (let g = 0; g <= 3; g++) {
      const v = min + ((max - min) * g) / 3;
      const y = Y(v);
      grid += `<line class="chart-grid" x1="${ml}" x2="${w - mr}" y1="${y}" y2="${y}"/>
        <text class="chart-axis" x="${ml + 2}" y="${y - 4}">${esc(fmt(v))}</text>`;
    }
    const zero = zeroLine && min < 0 && max > 0
      ? `<line x1="${ml}" x2="${w - mr}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--muted-foreground)" stroke-width="1" opacity="0.5"/>` : "";
    wrap.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
      <defs><linearGradient id="${id}-g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient></defs>
      ${grid}${zero}
      <path d="${area}" fill="url(#${id}-g)"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <line class="hover-line" x1="0" x2="0" y1="${mt}" y2="${h - mb}" stroke="var(--muted-foreground)" stroke-width="1" opacity="0"/>
      <circle class="hover-dot" r="4" fill="${color}" stroke="var(--background)" stroke-width="2" opacity="0"/>
      <circle cx="${X(pts.length - 1)}" cy="${Y(last.y)}" r="3.5" fill="${color}"/>
      <text class="chart-axis" x="${ml + 2}" y="${h - 8}">${esc(pts[0].x)}</text>
      <text class="chart-axis" x="${w - mr - 2}" y="${h - 8}" text-anchor="end">${esc(last.x)}</text>
    </svg>`;
    const svg = $("svg", wrap);
    const hl = $(".hover-line", wrap);
    const hd = $(".hover-dot", wrap);
    // 호버로 표시되는 지점과 클릭으로 선택되는 지점이 어긋나지 않게 같은 계산을 쓴다.
    const indexAt = (e, rect = svg.getBoundingClientRect()) => {
      const ratio = (e.clientX - rect.left) / (rect.width || 1);
      return Math.max(0, Math.min(pts.length - 1, Math.round(ratio * (pts.length - 1))));
    };
    if (onPointClick) {
      svg.style.cursor = "pointer";
      svg.addEventListener("click", (e) => {
        const i = indexAt(e);
        hideTip();
        onPointClick(pts[i], i);
      });
    }
    svg.addEventListener("mousemove", (e) => {
      const rect = svg.getBoundingClientRect();
      const i = indexAt(e, rect);
      const p = pts[i];
      hl.setAttribute("x1", X(i));
      hl.setAttribute("x2", X(i));
      hl.setAttribute("opacity", "0.4");
      hd.setAttribute("cx", X(i));
      hd.setAttribute("cy", Y(p.y));
      hd.setAttribute("opacity", "1");
      showTip([{ sub: p.tip || p.x }, fmt(p.y)], rect.left + X(i) * (rect.width / w), e.clientY);
    });
    svg.addEventListener("mouseleave", () => {
      hl.setAttribute("opacity", "0");
      hd.setAttribute("opacity", "0");
      hideTip();
    });
  };
  queueChart(id, render);
  return `<div class="chart-wrap" data-chart="${id}" style="height:${h}px"></div>`;
}

export function mountLineCharts(root) {
  mountPending(root, "[data-chart]");
}

// ---------- 도넛 차트 ----------
export function donutChart(items, {
  centerLabel = "",
  centerValue = "",
  clickKey = "",
  fmt = won,
  shortFmt = (v) => wonShort(v) + "원",
} = {}) {
  const data = items.filter((d) => d.value > 0).sort((a, b) => b.value - a.value);
  const total = data.reduce((s, d) => s + d.value, 0);
  if (!total) return '<p class="empty">데이터가 없습니다</p>';
  const r = 62, cx = 74, cy = 74, sw = 20, C = 2 * Math.PI * r;
  // clickKey를 주면 조각·범례에 클릭 식별 속성이 붙어 호출 쪽이 상세 팝업 등을 바인딩한다
  const clickAttr = (d) => (clickKey
    ? ` data-donut-click="${esc(clickKey)}" data-donut-label="${esc(d.label)}"` : "");
  let acc = 0;
  const segs = data.map((d, i) => {
    const frac = d.value / total;
    const tip = tipAttr([d.label, `${(frac * 100).toFixed(1)}% · ${fmt(d.value)}`]);
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none"
      stroke="${d.color || colorOf(i)}" stroke-width="${sw}"
      stroke-dasharray="${Math.max(frac * C - 2, 0).toFixed(1)} ${C.toFixed(1)}"
      stroke-dashoffset="${(-acc * C).toFixed(1)}"
      transform="rotate(-90 ${cx} ${cy})"
      data-tip="${tip}"${clickAttr(d)} style="cursor:pointer"/>`;
    acc += frac;
    return seg;
  }).join("");
  const legend = data.map((d, i) => {
    const tip = tipAttr([d.label, `${((d.value / total) * 100).toFixed(1)}% · ${fmt(d.value)}`]);
    return `<div class="legend-row" data-tip="${tip}"${clickAttr(d)}${clickKey ? ' role="button" tabindex="0"' : ""}>
      <span class="dot" style="background:${d.color || colorOf(i)}"></span>
      <span class="name">${esc(d.label)}</span>
      <span class="amt">${esc(shortFmt(d.value))}</span>
      <span class="pct">${((d.value / total) * 100).toFixed(1)}%</span>
    </div>`;
  }).join("");
  return `<div class="donut-wrap"><div class="donut-flex">
    <div class="donut-box"><svg viewBox="0 0 148 148" style="width:100%;height:auto">${segs}
      <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="var(--muted-foreground)" font-size="11">${esc(centerLabel)}</text>
      <text x="${cx}" y="${cy + 15}" text-anchor="middle" fill="var(--foreground)" font-size="15" font-weight="700">${esc(centerValue)}</text>
    </svg></div>
    <div class="legend">${legend}</div></div></div>`;
}

// ---------- 막대 차트 (지출 일별 · 관리 통계 공용) ----------
const BAR_COLORS = ["#1e40af", "#166534", "#111827", "#92400e", "#5b21b6", "#155e75"];
export function barChart(items, {
  height = 200,
  colorFn = (i) => BAR_COLORS[i % BAR_COLORS.length],
  labelStep = null,
  tipFn = (d) => [d.label + "일", won(d.value)],
  clickKey = "",
  selectedValue = "",
  onBarClick = null,
  ariaLabelFn = null,
} = {}) {
  if (!items.length) return '<p class="empty">아직 데이터가 없습니다</p>';
  const id = "bc" + (++chartSeq);
  const max = Math.max(...items.map((d) => d.value), 1);
  const h = height, mb = 24, mt = 10;
  const externalSelected = typeof selectedValue === "function";
  let selected = String(externalSelected ? selectedValue() : selectedValue || "");
  const currentSelected = () => externalSelected ? String(selectedValue() || "") : selected;
  const render = (wrap, w) => {
    const bw = w / items.length;
    // 라벨 간격: 좁은 폭에서는 더 성기게 (라벨 폭 ~28px 확보)
    const fit = Math.max(1, Math.ceil(28 / bw));
    const base = labelStep ?? (items.length > 20 ? 5 : items.length > 16 ? 4 : items.length > 8 ? 2 : 1);
    const every = Math.max(base, fit);
    const bars = items.map((d, i) => {
      const bh = Math.max((d.value / max) * (h - mb - mt), d.value > 0 ? 2 : 0);
      const barW = Math.min(bw * 0.64, 44);
      const x = i * bw + (bw - barW) / 2;
      const y = h - mb - bh;
      const lastShown = Math.floor((items.length - 1) / every) * every;
      const showLabel = i % every === 0
        || (i === items.length - 1 && (i - lastShown) * bw >= 30);
      const label = showLabel
        ? `<text class="chart-axis" x="${x + barW / 2}" y="${h - 8}" text-anchor="middle">${esc(d.label)}</text>` : "";
      const clickValue = clickKey ? String(d[clickKey] ?? "") : "";
      const isSelected = !!clickValue && clickValue === currentSelected();
      const tip = tipAttr(tipFn(d));
      // 클릭 가능한 막대는 값이 0인 날짜도 누를 수 있게 열 전체를 히트 영역으로 둔다.
      const hit = clickValue ? `<rect class="bar-hit${isSelected ? " selected" : ""}"
        x="${(i * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${h - mb}"
        data-tip="${tip}" data-bar-hit="${esc(clickValue)}" role="button" tabindex="0"
        aria-pressed="${isSelected}" aria-label="${esc(ariaLabelFn ? ariaLabelFn(d) : d.label)}"/>` : "";
      return `${hit}<rect class="bar-rect${isSelected ? " selected" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}"
        rx="4" fill="${d.value > 0 ? colorFn(i) : "var(--muted)"}"
        ${clickValue ? `data-bar-value="${esc(clickValue)}"` : `data-tip="${tip}" style="cursor:pointer"`}/>${label}`;
    }).join("");
    wrap.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${bars}</svg>`;
    $$("[data-tip]", wrap).forEach((el) => {
      el.addEventListener("mousemove", (e) => showTip(el.dataset.tip, e.clientX, e.clientY));
      el.addEventListener("mouseleave", hideTip);
    });
    $$("[data-bar-hit]", wrap).forEach((hit) => {
      const activate = () => {
        selected = hit.dataset.barHit;
        $$("[data-bar-hit]", wrap).forEach((node) => {
          const on = node.dataset.barHit === selected;
          node.classList.toggle("selected", on);
          node.setAttribute("aria-pressed", String(on));
        });
        $$("[data-bar-value]", wrap).forEach((node) =>
          node.classList.toggle("selected", node.dataset.barValue === selected));
        const idx = items.findIndex((d) => String(d[clickKey] ?? "") === selected);
        if (idx >= 0) onBarClick?.(items[idx], idx, selected);
      };
      hit.addEventListener("click", activate);
      hit.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        activate();
      });
    });
  };
  queueChart(id, render);
  return `<div class="chart-wrap" data-chart="${id}" style="height:${h}px"></div>`;
}

function mountBarCharts(root) {
  mountPending(root, "[data-chart]");
}

// ---------- 누적 막대 차트 (거래내역 월/연 × 거래구분) ----------
// periods: [{ label, tipLabel, values: number[] }] (values는 series와 같은 순서)
// series:  [{ label, color }]
export function stackedBarChart(periods, series, { height = 240, fmt = (v) => num(v) } = {}) {
  if (!periods.length || !series.length) return '<p class="empty">데이터가 없습니다</p>';
  const id = "sb" + (++chartSeq);
  const totals = periods.map((p) => p.values.reduce((s, v) => s + v, 0));
  const max = Math.max(...totals, 1);
  const h = height, mb = 26, mt = 16;
  const render = (wrap, w) => {
    const bw = w / periods.length;
    const fit = Math.max(1, Math.ceil(52 / bw)); // 라벨 폭 ~52px 확보
    let grid = "";
    for (let g = 0; g <= 3; g++) {
      const v = (max * g) / 3;
      const y = h - mb - (v / max) * (h - mb - mt);
      grid += `<line class="chart-grid" x1="0" x2="${w}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>
        <text class="chart-axis" x="2" y="${(y - 4).toFixed(1)}">${esc(fmt(v))}</text>`;
    }
    const bars = periods.map((p, i) => {
      const barW = Math.min(Math.max(bw * 0.68, 1), 56);
      const x = i * bw + (bw - barW) / 2;
      let acc = 0;
      const segs = p.values.map((v, si) => {
        if (!(v > 0)) return "";
        const sh = (v / max) * (h - mb - mt);
        const y = h - mb - acc - sh;
        acc += sh;
        const tip = tipAttr([
          { sub: p.tipLabel },
          `${series[si].label} · ${fmt(v)}`,
          `합계 ${fmt(totals[i])}`,
        ]);
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}"
          height="${Math.max(sh, 1).toFixed(1)}" fill="${series[si].color}"
          data-tip="${tip}" style="cursor:pointer"/>`;
      }).join("");
      const showLabel = i % fit === 0 || i === periods.length - 1;
      const label = showLabel
        ? `<text class="chart-axis" x="${(x + barW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle">${esc(p.label)}</text>` : "";
      return segs + label;
    }).join("");
    wrap.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${grid}${bars}</svg>`;
    $$("[data-tip]", wrap).forEach((el) => {
      el.addEventListener("mousemove", (e) => showTip(el.dataset.tip, e.clientX, e.clientY));
      el.addEventListener("mouseleave", hideTip);
      el.addEventListener("click", (e) => showTip(el.dataset.tip, e.clientX, e.clientY));
    });
  };
  queueChart(id, render);
  return `<div class="chart-wrap" data-chart="${id}" style="height:${h}px"></div>`;
}

// ---------- 날씨 아이콘 (인라인 SVG, currentColor) ----------
const WEATHER_ICON_PATHS = {
  clear: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  partly: '<path d="M12 3v1.5M5.6 5.6l1.1 1.1M3 12h1.5"/><circle cx="10" cy="10" r="3"/><path d="M10 18h8.5a3.5 3.5 0 0 0 .6-6.95A5 5 0 0 0 9.4 12 3.2 3.2 0 0 0 10 18Z"/>',
  cloudy: '<path d="M17.5 19a4.5 4.5 0 0 0 .4-8.98 6 6 0 0 0-11.7 1.4A4 4 0 0 0 7 19Z"/>',
  fog: '<path d="M17.5 15a4.5 4.5 0 0 0 .4-8.98 6 6 0 0 0-11.7 1.4A4 4 0 0 0 7 15Z"/><path d="M5 19h14M7 22h10"/>',
  drizzle: '<path d="M17.5 14a4.5 4.5 0 0 0 .4-8.98 6 6 0 0 0-11.7 1.4A4 4 0 0 0 7 14Z"/><path d="M8 18h.01M12 18h.01M16 18h.01M10 21h.01M14 21h.01"/>',
  rain: '<path d="M17.5 14a4.5 4.5 0 0 0 .4-8.98 6 6 0 0 0-11.7 1.4A4 4 0 0 0 7 14Z"/><path d="M8 17l-1 4M12.5 17l-1 4M17 17l-1 4"/>',
  shower: '<path d="M17.5 13a4.5 4.5 0 0 0 .4-8.98 6 6 0 0 0-11.7 1.4A4 4 0 0 0 7 13Z"/><path d="M8 16l-1.5 5M13 16l-1.5 5M18 16l-1.5 5"/>',
  snow: '<path d="M17.5 14a4.5 4.5 0 0 0 .4-8.98 6 6 0 0 0-11.7 1.4A4 4 0 0 0 7 14Z"/><path d="M8 18h.01M12 18h.01M16 18h.01M8 21h.01M12 21h.01M16 21h.01"/>',
  thunder: '<path d="M17.5 13a4.5 4.5 0 0 0 .4-8.98 6 6 0 0 0-11.7 1.4A4 4 0 0 0 7 13Z"/><path d="M12 15l-2 4h3l-2 4"/>',
};
// 달 위상: 기준 삭(2000-01-06 18:14 UTC)부터 삭망월 29.53058867일 주기
export function moonPhase(date = new Date()) {
  const synodic = 29.53058867;
  const known = Date.UTC(2000, 0, 6, 18, 14) / 86400000;
  const days = date.getTime() / 86400000 - known;
  const phase = ((days % synodic) + synodic) % synodic / synodic; // 0=삭, 0.5=보름
  const illum = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  return { phase, illum };
}

// 위상 모양 SVG: 해·구름과 같은 선 아이콘 스타일(currentColor·채움 없음)로
// 밝은 부분의 윤곽만 그린다.
// 위상 이름 (밤 맑음 카드에 작게 표시)
export function moonPhaseName(date = new Date()) {
  const { phase } = moonPhase(date);
  const names = ["삭", "초승달", "상현달", "차오르는 달", "보름달", "기우는 달", "하현달", "그믐달"];
  return names[Math.floor(((phase + 1 / 16) % 1) * 8)];
}

export function moonIconPaths(phase, cx = 12, cy = 12, r = 7) {
  const rx = Math.max(0.01, r * Math.abs(Math.cos(2 * Math.PI * phase)));
  const waxing = phase < 0.5;
  // 밝은 쪽 반원 + 명암경계선(타원 호). 차오를 땐 오른쪽, 기우는 땐 왼쪽이 밝다.
  const outerSweep = waxing ? 1 : 0;
  const termSweep = waxing
    ? (phase < 0.25 ? 0 : 1)
    : (phase < 0.75 ? 0 : 1);
  const lit = `M${cx} ${cy - r} A${r} ${r} 0 0 ${outerSweep} ${cx} ${cy + r}` +
    ` A${rx.toFixed(2)} ${r} 0 0 ${termSweep} ${cx} ${cy - r} Z`;
  return `<path d="${lit}"/>`;
}

export function weatherIcon(icon, size = 22, opts = {}) {
  let paths = WEATHER_ICON_PATHS[icon] || WEATHER_ICON_PATHS.cloudy;
  if (opts.night && (icon === "clear" || icon === "partly")) {
    const { phase } = moonPhase(opts.date || new Date());
    paths = icon === "clear"
      ? moonIconPaths(phase)
      : moonIconPaths(phase, 9.5, 8.5, 4.5) +
        '<path d="M10 19h8.5a3.5 3.5 0 0 0 .6-6.95A5 5 0 0 0 9.4 13 3.2 3.2 0 0 0 10 19Z"/>';
  }
  return `<svg class="weather-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

// ---------- 카드 · 스켈레톤 ----------
export function card(title, desc, body) {
  return `<div class="card"><div class="card-head">
    <h3 class="card-title">${esc(title)}</h3>
    ${desc ? `<p class="card-desc">${esc(desc)}</p>` : ""}
  </div>${body}</div>`;
}

export function statCard(label, value, sub, valueCls = "", extra = "", actionHtml = "") {
  return `<div class="card stat-card">
    ${actionHtml
      ? `<div class="stat-head"><div class="stat-label">${esc(label)}</div>${actionHtml}</div>`
      : `<div class="stat-label">${esc(label)}</div>`}
    <div class="stat-value ${valueCls}">${value}</div>
    ${sub ? `<div class="stat-sub">${sub}</div>` : ""}
    ${extra}
  </div>`;
}

// ---------- 스파크라인 (요약 카드용 미니 추이, 호버 툴팁) ----------
// points: [{ x: 날짜 라벨, y: 값 }]
export function sparkline(points, { color = "var(--muted-foreground)", fmt = (v) => num(v), zeroLine = false } = {}) {
  const pts = (points || []).filter((p) => p && Number.isFinite(p.y));
  if (pts.length < 2) return '<div class="spark-spacer"></div>';
  const vals = pts.map((p) => p.y);
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  if (zeroLine) { min = Math.min(min, 0); max = Math.max(max, 0); }
  const pad = (max - min) * 0.15 || Math.abs(max) * 0.05 || 1;
  min -= pad;
  max += pad;
  const W = 100, H = 26;
  const X = (i) => (i / (pts.length - 1)) * W;
  const Y = (v) => 2 + (1 - (v - min) / (max - min)) * (H - 4);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const zero = zeroLine && min < 0 && max > 0
    ? `<line x1="0" x2="${W}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="var(--muted-foreground)" stroke-width="1" stroke-dasharray="3 3" opacity="0.45" vector-effect="non-scaling-stroke"/>` : "";
  // 호버 영역: 점마다 투명 rect + data-tip (bindTips가 툴팁 연결)
  const segW = W / pts.length;
  const hits = pts.map((p, i) => {
    const tip = tipAttr([{ sub: p.x }, fmt(p.y)]);
    return `<rect x="${Math.max(X(i) - segW / 2, 0).toFixed(1)}" y="0" width="${segW.toFixed(1)}" height="${H}" fill="transparent" data-tip="${tip}"/>`;
  }).join("");
  return `<svg class="fx-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="추이 그래프">
    <path d="${line} L${W},${H} L0,${H} Z" fill="${color}" opacity="0.12"/>
    ${zero}
    <path d="${line}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
    <circle cx="${X(pts.length - 1).toFixed(1)}" cy="${Y(last.y).toFixed(1)}" r="2" fill="${color}"/>
    ${hits}
  </svg>`;
}

// ---------- 환율 카드 (주식 상단 요약) ----------
export function fxSparkline(series, up, unit = "원") {
  const color = up == null ? "var(--muted-foreground)" : up ? "var(--up)" : "var(--down)";
  return sparkline(
    (series || []).map((p) => ({ x: p.date, y: p.rate })),
    { color, fmt: (v) => num(v) + unit },
  );
}

export function fxAsOfText(fx) {
  if (!fx?.as_of) return "";
  if (fx.source === "reports") return `${fx.as_of} 리포트 기준`;
  if (fx.source === "frankfurter") return `${fx.as_of} ECB 기준`;
  const d = new Date(fx.as_of);
  if (Number.isNaN(d.getTime())) return `${fx.as_of} 기준`;
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} 기준`;
}

// 현재 환율·지수 카드 본문: 값 + 전일대비 + 최근 30거래일 스파크라인
export function fxCurrentBody(fx, { unit = "원", failText = "현재 환율을 가져오지 못했습니다" } = {}) {
  if (!fx) {
    return `
      <div class="stat-value">-</div>
      <div class="stat-sub">${esc(failText)}</div>
      <div class="spark-spacer"></div>`;
  }
  const chg = fx.change_pct;
  const arrow = chg == null ? "" : chg > 0 ? "▲ " : chg < 0 ? "▼ " : "";
  const chgText = chg == null
    ? "전일대비 -"
    : `전일대비 <b class="${cls(chg)}">${arrow}${chg > 0 ? "+" : ""}${chg.toFixed(2)}% (${fx.change > 0 ? "+" : ""}${num(fx.change)}${unit})</b>`;
  return `
    <div class="stat-value">${num(fx.rate)}${unit}</div>
    <div class="stat-sub">${chgText} · ${esc(fxAsOfText(fx))}</div>
    ${fxSparkline(fx.series, chg == null ? null : chg >= 0, unit)}`;
}

export const skelLines = (n, widths = ["92%", "78%", "85%", "64%", "88%"]) =>
  Array.from({ length: n }, (_, i) =>
    `<div class="skel skel-line" style="width:${widths[i % widths.length]}"></div>`).join("");
// 주식 하위 탭 (홈 / 리포트 / 거래내역) — 세 화면 우측 상단 공통
const STOCK_TABS = [["stocks", "홈"], ["reports", "리포트"], ["tx", "거래내역"]];
export function stockTabsHtml(active) {
  return `<div class="stock-tabs"><div class="seg stock-seg" role="tablist" aria-label="주식 하위 메뉴">${
    STOCK_TABS.map(([view, label]) =>
      `<button role="tab" data-stock-tab="${view}" aria-selected="${view === active}" class="${view === active ? "active" : ""}">${label}</button>`
    ).join("")
  }</div></div>`;
}
export function bindStockTabs(el, onSelect) {
  $$("[data-stock-tab]", el).forEach((b) => b.addEventListener("click", () => {
    // 활성 탭 재클릭은 onSelect에만 맡긴다 (리포트 상세 → 목록 복귀 등)
    if (b.classList.contains("active")) { onSelect?.(b.dataset.stockTab, true); return; }
    onSelect?.(b.dataset.stockTab, false);
    // 주식 하위 탭 전환도 항상 그 탭 첫 화면(리포트는 목록)부터
    goToTabView(b.dataset.stockTab);
  }));
}

// 페이지 제목 머리: 좌측 상단 제목 + 한 줄 설명, 우측 슬롯(seg 탭 등)과 같은 줄
export function pageHead(title, desc = "", rightHtml = "") {
  return `<div class="page-head">
    <div class="page-head-main">
      <h1 class="page-heading">${esc(title)}</h1>
      ${desc ? `<p class="page-desc">${esc(desc)}</p>` : ""}
    </div>
    ${rightHtml ? `<div class="page-head-right">${rightHtml}</div>` : ""}
  </div>`;
}

// 탭(seg) — tabs: [{ id, label }], activeId, dataAttr: 버튼에 붙일 data-* 이름
export function segTabs(tabs, activeId, { dataAttr = "tab", id = "", label = "", mini = true, cls = "" } = {}) {
  return `<div class="seg${mini ? " seg-mini" : ""}${cls ? " " + cls : ""}" ${id ? `id="${id}"` : ""} data-slide-key="${esc(dataAttr)}" role="tablist" ${label ? `aria-label="${esc(label)}"` : ""}>
    ${tabs.map((t) =>
      `<button type="button" role="tab" aria-selected="${t.id === activeId}" data-${dataAttr}="${esc(t.id)}" class="${t.id === activeId ? "active" : ""}">${esc(t.label)}</button>`).join("")}
  </div>`;
}

export const skeletonRows = (n = 5) =>
  `<div class="skel-card">${Array.from({ length: n }, () => '<div class="skel skel-row"></div>').join("")}</div>`;
// 스켈레톤은 실제 화면 카드 배치(카드 개수·열 구조·높이 비율)와 똑같이 맞춘다 (UI_RULES).
// 실제 뷰의 그리드 클래스(grid-main/grid-2/grid-3/grid-4/grid-summary/weather-grid)와
// stack·section-title·page-head 간격을 그대로 재사용해 로딩→실화면 전환 시 배치가 튀지 않게 한다.
const skelLine = (w, h = 14, extra = "") =>
  `<div class="skel skel-line" style="width:${w};height:${h}px;${extra}"></div>`;
const skeletonStats = (n = 4, cls = "grid-4", { actionIndex = -1 } = {}) =>
  `<div class="grid ${cls}">${Array.from({ length: n }, (_, i) =>
    `<div class="skel-card skel-stat-card">${i === actionIndex
      ? `<div class="stat-head">${skelLine("45%", 12)}<div class="skel skel-export-btn"></div></div>`
      : skelLine("45%", 12)}${skelLine("70%", 26, "margin-top:8px")}${skelLine("55%", 12, "margin-top:8px")}</div>`).join("")}</div>`;
const skeletonCard = (inner, cls = "") => `<div class="skel-card ${cls}">${inner}</div>`;
const skelHead = (titleW = "38%") =>
  `<div class="card-head">${skelLine(titleW, 16)}${skelLine("55%", 12, "margin-top:6px")}</div>`;
const skelChartCard = (h = 220) =>
  skeletonCard(`${skelHead()}<div class="skel skel-chart" style="height:${h}px"></div>`);
const skelDonutCard = () =>
  skeletonCard(`${skelHead()}<div class="skel-donut-wrap"><div class="skel-donut-flex">
    <div class="skel skel-donut"></div>
    <div class="skel-legend">${skelLines(5, ["80%", "65%", "72%", "58%", "68%"])}</div>
  </div></div>`);
const skelRowsCard = (n, head = true) =>
  skeletonCard(`${head ? skelHead() : ""}${Array.from({ length: n }, () => '<div class="skel skel-row"></div>').join("")}`);
const skelTableCard = (n = 8) =>
  skeletonCard(`${skelLine("100%", 16, "margin-bottom:14px")}${Array.from({ length: n }, () => '<div class="skel skel-trow"></div>').join("")}`);
// 목록 컨트롤 행 스켈레톤 (components.listControlsSkeletonHtml과 같은 배치:
// 필터 2개 + 모바일 정렬 한 줄 — 순환 참조라 마크업만 맞춘다)
const skelListControls = () =>
  `<div class="list-controls list-controls-skel" aria-hidden="true">
    <div class="skel skel-input" style="width:150px"></div>
    <div class="skel skel-input" style="width:150px"></div>
    <div class="skel skel-input list-sort-select" style="width:auto"></div>
  </div>`;
const skelSeg = (w = 190) => `<div class="skel skel-seg" style="width:${w}px"></div>`;
const skelPageHead = (right = "") =>
  `<div class="page-head" aria-hidden="true"><div class="page-head-main">
     ${skelLine("110px", 28)}${skelLine("210px", 13, "margin-top:8px")}
   </div>${right ? `<div class="page-head-right">${right}</div>` : ""}</div>`;
const skelSection = (flush = false) =>
  `<h2 class="section-title${flush ? " flush" : ""}" aria-hidden="true">${skelLine("150px", 17)}</h2>`;
const skelFilters = (inner, cls = "") => `<div class="filters ${cls}" aria-hidden="true">${inner}</div>`;
const skelSearch = (w = "min(420px,100%)") =>
  `<div class="skel skel-input" style="width:${w};flex:1"></div>`;
const skelBtn = (w = 104) => `<div class="skel skel-input" style="width:${w}px"></div>`;
const skelChips = (n = 6) =>
  `<div class="skel-chips" aria-hidden="true">${Array.from({ length: n }, (_, i) =>
    `<div class="skel skel-chip" style="width:${[64, 92, 78, 104, 72, 88][i % 6]}px"></div>`).join("")}</div>`;
const skelCalCard = () =>
  skeletonCard(`${skelLine("180px", 22)}<div class="skel-cal" style="margin-top:14px">${'<div class="skel"></div>'.repeat(35)}</div>`);
const skelSideCol = () =>
  `<div style="display:flex;flex-direction:column;gap:16px;min-width:0">${skelRowsCard(3)}${skelRowsCard(3)}</div>`;

export function skeletonHtml(view, opts = {}) {
  // 탭·보기 모드별 실제 배치와 맞춘다 (관리 탭, 일정 칸반)
  const adminTab = opts.adminTab || (() => {
    try {
      const t = new URLSearchParams(location.search).get("tab");
      return t === "registry" ? "skill" : (t || "status");
    } catch { return "status"; }
  })();
  const calMode = opts.calMode || (() => {
    try { return localStorage.getItem("kdj-cal-view") || "calendar"; } catch { return "calendar"; }
  })();
  // 고정 제목·탭은 실제 요소로 즉시 표시하고, 스켈레톤은 불러오는 값만 담당한다.
  // head:false면 제목 자리 없이 본문 스켈레톤만 반환한다 (viewShellHtml·탭 전환용).
  const head = (right = "") => opts.head === false ? "" : skelPageHead(right);
  switch (view) {
    case "home":
      // pageHead → 날씨 1:3 → grid-main(뉴스|남은 돈) → grid-main(달력|오늘+다가오는) → grid-2 추이
      return `${head()}
        <div class="grid weather-grid">
          <div class="skel-card skel-weather weather-now-card">
            <div class="fx-head">${skelLine("70px", 12)}${skelSeg(110)}</div>
            ${skelLine("45%", 40, "margin-top:16px")}
            ${skelLine("80%", 12, "margin-top:14px")}${skelLine("65%", 12, "margin-top:8px")}
          </div>
          <div class="skel-card skel-weather weather-week-card">
            ${skelLine("120px", 12)}
            <div class="skel-week">${'<div class="skel skel-day"></div>'.repeat(7)}</div>
          </div>
          <div class="skel-card skel-weather worklog-shortcut-skel" aria-hidden="true">
            ${skelLine("36px", 12)}${skelLine("80%", 16, "margin-top:12px")}
          </div>
        </div>
        <div class="grid grid-main stack">
          ${skeletonCard(`<div class="fx-head home-news-head">${skelLine("60px", 16)}${skelSeg(250)}</div>
            ${Array.from({ length: 7 }, () => '<div class="skel skel-news-row"></div>').join("")}`)}
          ${skeletonCard(`${skelLine("60%", 12)}${skelLine("45%", 28, "margin-top:8px")}
            ${skelLine("75%", 12, "margin-top:8px")}<div class="skel skel-bar"></div>
            <div class="home-perf"><div class="stat-head">${skelLine("50%", 12)}<div class="skel skel-export-btn"></div></div>${skelLine("45%", 28, "margin-top:8px")}
            ${skelLine("65%", 12, "margin-top:8px")}<div class="skel skel-bar"></div></div>`)}
        </div>
        <div class="grid grid-main stack">
          ${skelCalCard()}
          ${skelSideCol()}
        </div>
        <div class="grid grid-2 stack">${skelChartCard()}${skelChartCard()}</div>`;
    case "stocks":
      // pageHead+탭 → 요약 6카드 → 환율 노트 → USD/KRW 차트 → grid-2 → 도넛 3카드(비중 전폭 + 시장·계좌 2열) → 비중 → 보유 표
      return `${head(stockTabsHtml("stocks"))}${skeletonStats(6, "grid-summary")}
        ${skelLine("72%", 12, "margin-top:8px")}
        ${skelSection()}${skelChartCard(200)}
        <div class="grid grid-2 stack">${skelChartCard()}${skelChartCard()}</div>
        <div class="grid grid-2 stack stock-donuts">${skelDonutCard()}${skelDonutCard()}${skelDonutCard()}</div>
        ${skelSection()}${skelRowsCard(8, false)}
        ${skelSection()}${skelListControls()}${skelTableCard(8)}`;
    case "workout": {
      // 탭별 배치: 홈=볼륨·3대예측·연속주+순서 3열·요일·요약·피로도, 운동=오늘 종목 카드, 종목/기록=목록 카드, 설정=신체지표+루틴목록|보기폼
      const rawWtab = opts.workoutTab || (() => {
        try { return new URLSearchParams(location.search).get("tab") || "home"; }
        catch { return "home"; }
      })();
      const wtab = rawWtab === "settings" ? "routine" : rawWtab;
      const whead = head(skelSeg(340));
      if (wtab === "today") {
        return `${whead}<div class="stack">${skelLine("45%", 18)}</div>
          <div class="workout-exercises cols-${(() => { try { return localStorage.getItem("workout-exercise-cols") === "4" ? 4 : 2; } catch { return 2; } })()}">${skelRowsCard(3).repeat(7)}</div>`;
      }
      if (wtab === "exercises") {
        // 신체도 카드(앞·뒤 2열) + 종목 DB 카드(큰 부위 라디오·검색·목록)
        return `${whead}<div class="stack">${skeletonCard(`${skelHead("120px")}
          <div class="workout-body-grid">
            <div class="skel skel-chart" style="height:280px"></div>
            <div class="skel skel-chart" style="height:280px"></div>
          </div>${skelLine("80%", 12, "margin-top:12px")}`)}</div>
          <div class="stack">${skelRowsCard(8)}</div>`;
      }
      if (wtab === "history") {
        // 안내·전체 펼치기/접기 줄 + 기본 접힌 날짜 카드 반복 + 최하단 계산 방법 총정리 카드
        const dayCard = skeletonCard(`${skelHead("150px")}
          ${skelLine("55%", 12, "margin-top:8px")}${skelLine("35%", 12, "margin-top:8px")}`);
        return `${whead}<div class="stack">${skelLine("45%", 12)}</div>
          <div class="stack">${dayCard}</div><div class="stack">${dayCard}</div>
          <div class="stack">${dayCard}</div>
          <div class="stack">${skelRowsCard(8)}</div>`;
      }
      if (wtab === "routine") {
        // 신체 지표 + 루틴 목록(1) + 보기/수정 폼 빈 안내 카드(3) 2열 배치
        return `${whead}<div class="grid workout-routine-layout stack">
          <div class="workout-routine-sidebar">
            ${skeletonCard(`${skelHead("100px")}${skelLine("100%", 40, "margin-top:8px")}${skelLine("100%", 40, "margin-top:12px")}`)}
            ${skelRowsCard(2)}
          </div>
          ${skeletonCard(`${skelHead("120px")}${skelLine("45%", 14, "margin-top:16px")}`)}
        </div>`;
      }
      return `${whead}
        <div class="grid workout-overview">
          ${skeletonCard(`${skelHead("120px")}<div class="skel skel-chart" style="height:180px"></div>`, "workout-volume-card")}
          ${skeletonCard(`${skelHead("120px")}${skelLine("55%", 34)}${skelLine("100%", 16, "margin-top:14px")}${skelLine("100%", 16, "margin-top:10px")}${skelLine("100%", 16, "margin-top:10px")}`, "workout-big3-card")}
          <div class="workout-overview-side">
            ${skeletonCard(`${skelHead("110px")}${skelLine("50%", 34)}${skelLine("85%", 12, "margin-top:10px")}${skelLine("70%", 12, "margin-top:12px")}`, "workout-streak-card")}
            ${skeletonCard(`${skelLine("80px", 14)}${skelLine("100%", 36, "margin-top:10px")}`, "workout-shift-card")}
          </div>
        </div>
        <div class="workout-week stack">${'<div class="skel-card skel-workout-day"></div>'.repeat(7)}</div>
        <div style="margin-top:16px">${skeletonStats(4, "grid-4 workout-summary")}</div>
        <div class="stack">${skeletonCard(`${skelHead("120px")}
          <div class="workout-body-grid">
            <div class="skel skel-chart" style="height:280px"></div>
            <div class="skel skel-chart" style="height:280px"></div>
          </div>${skelLine("80%", 12, "margin-top:12px")}`)}</div>`;
    }
    case "calendar":
      // 달력: pageHead+seg → 검색 → grid-main → 통계 → 도넛 / 칸반: 보드 열 배치
      if (calMode === "kanban") {
        return `${head(skelSeg(150))}
          ${skelFilters(skelSearch(), "cal-filters")}
          <div class="kb-board skel-kb-board">${Array.from({ length: 4 }, () =>
            `<div class="skel-card">${skelLine("60%", 14)}${skelLine("90%", 12, "margin-top:12px")}${skelLine("80%", 12, "margin-top:8px")}${skelLine("85%", 12, "margin-top:8px")}</div>`).join("")}</div>
          ${skelSection()}${skeletonStats(4, "grid-4")}
          <div class="grid grid-2 stack">${skelDonutCard()}${skelDonutCard()}</div>`;
      }
      return `${head(skelSeg(150))}
        ${skelFilters(skelSearch(), "cal-filters")}
        <div class="grid grid-main">
          ${skelCalCard()}
          ${skelSideCol()}
        </div>
        ${skelSection()}${skeletonStats(4, "grid-4")}
        <div class="grid grid-2 stack">${skelDonutCard()}${skelDonutCard()}</div>`;
    case "assets":
      // pageHead → 순자산 추이 카드 → grid-3 → grid-2(도넛|목표) → 시뮬레이션 → grid-4 → grid-2(배분|계좌) → 처방 표 → 체크리스트
      return `${head()}
        ${skeletonCard(`<div class="tx-chart-head"><div style="min-width:0">
            ${skelLine("150px", 16)}${skelLine("240px", 28, "margin-top:8px")}
            ${skelLine("200px", 12, "margin-top:8px")}${skelLine("220px", 12, "margin-top:8px")}
          </div>${skelSeg(190)}</div>
          <div class="skel skel-chart" style="height:240px"></div>
          ${skelLine("60%", 12, "margin-top:10px")}`)}
        <div style="margin-top:16px">${skeletonStats(3, "grid-3")}</div>
        <div class="grid grid-2 stack">
          ${skelDonutCard()}
          ${skeletonCard(`${skelHead()}${skelLine("55%", 28)}${skelLine("80%", 12, "margin-top:8px")}
            <div class="skel skel-bar"></div>${skelLine("70%", 12, "margin-top:12px")}${skelBtn(150)}`)}
        </div>
        ${skelSection()}
        ${skeletonCard(`${skelFilters(`<div class="skel skel-input" style="width:120px"></div><span style="flex:1"></span>${skelSeg(150)}${skelBtn(120)}${skelBtn(100)}`)}
          <div class="skel skel-chart" style="height:240px"></div>
          ${skelLine("85%", 12, "margin-top:10px")}${skelTableCardInner(7)}`)}
        ${skelSection()}${skeletonStats(4, "grid-4")}
        <div class="grid grid-2 stack">
          <div>${skelSection(true)}${skelTableCard(7)}</div>
          <div>${skelSection(true)}${skelFilters(`<div class="skel skel-input" style="width:70px"></div><span style="flex:1"></span>${skelBtn(110)}${skelBtn(100)}`)}${skelTableCard(6)}</div>
        </div>
        ${skelSection()}${skelListControls()}${skelTableCard(8)}
        <div class="stack">${skelRowsCard(5)}</div>`;
    case "expenses":
      // pageHead → 필터(월·추가) → 남은 돈 카드 → grid-4 → grid-2 도넛 → grid-2 차트 → 검색 → 내역 표
      return `${head()}
        ${opts.filters === false ? "" : skelFilters(`${skelBtn(120)}${skelBtn(116)}`)}
        ${skeletonCard(`<div class="budget-head"><div style="min-width:0">
            ${skelLine("180px", 12)}${skelLine("160px", 28, "margin-top:8px")}
            ${skelLine("260px", 12, "margin-top:8px")}
          </div><div class="budget-side">${skelLine("80px", 24)}${skelBtn(92)}</div></div>
          <div class="skel skel-bar" style="margin-top:16px"></div>`)}
        <div class="stack">${skeletonStats(4, "grid-4", { actionIndex: 3 })}</div>
        <div class="grid grid-2 stack">${skelDonutCard()}${skelDonutCard()}</div>
        <div class="grid grid-2 stack">${skelChartCard(200)}${skelChartCard()}</div>
        ${skelSection()}${skelFilters(`${skelSearch()}${skelBtn(190)}${skelBtn(92)}`, "exp-search-filters exp-search-skel")}
        <div class="exp-list-controls-skel" aria-hidden="true">${skelBtn(120).repeat(4)}</div>
        ${skelTableCard(9)}`;
    case "admin": {
      // 탭별 실제 배치: 현황(구성도→3:1→요약 3카드→성능→grid-2) /
      // 데이터(용량→grid-2) / 보안(보안→단축어→grid-2 에러) / 성능(4카드→측정 기록) /
      // 변경(기록 카드) / 스킬(실행 상태→레지스트리)
      const adminHead = head(skelSeg(340));
      if (adminTab === "data") {
        return `${adminHead}${skelRowsCard(6)}
          <div class="grid grid-2 stack">${skelRowsCard(8)}${skelRowsCard(8)}</div>`;
      }
      if (adminTab === "security") {
        return `${adminHead}${skelRowsCard(6)}
          <div class="stack">${skelRowsCard(3)}</div>
          <div class="grid grid-2 stack">${skelRowsCard(6)}${skelRowsCard(6)}</div>`;
      }
      if (adminTab === "history") {
        return `${adminHead}${skeletonCard(`${skelHead("160px")}${skelFilters(skelSearch())}${skelRowsCardInner(8)}`)}`;
      }
      if (adminTab === "docs") {
        // 성능: 4카드 2열 2행 + 측정 기록 행 목록 카드
        return `${adminHead}
          <div class="perf-cards">${Array.from({ length: 4 }, () =>
            `<div class="skel-card skel-stat-card">${skelLine("45%", 12)}${skelLine("65%", 26, "margin-top:8px")}${skelLine("80%", 12, "margin-top:8px")}<div class="skel skel-chart" style="height:26px;margin-top:12px"></div></div>`).join("")}</div>
          <div class="stack">${skelRowsCard(8)}</div>`;
      }
      if (adminTab === "skill") {
        return `${adminHead}${skelRowsCard(6)}
          <div class="stack">${skelRowsCard(8)}</div>`;
      }
      return `${adminHead}
        <div style="margin-bottom:20px">${skelChartCard(320)}</div>
        <div class="grid grid-3-1">${skeletonCard(`<div class="tx-chart-head"><div style="min-width:0">${skelLine("90px", 16)}${skelLine("160px", 12, "margin-top:6px")}</div>${skelSeg(200)}</div>
          <div class="skel skel-chart" style="height:200px"></div>`)}${skelRowsCard(6)}</div>
        <div style="margin-top:20px">${skeletonStats(3, "grid-summary")}</div>
        <div class="stack"><div class="perf-cards">${Array.from({ length: 4 }, () =>
          `<div class="skel-card skel-stat-card">${skelLine("45%", 12)}${skelLine("65%", 26, "margin-top:8px")}${skelLine("80%", 12, "margin-top:8px")}<div class="skel skel-chart" style="height:26px;margin-top:12px"></div></div>`).join("")}</div></div>
        <div class="grid grid-2 stack admin-quota-grid">${skelRowsCard(4)}<div class="admin-health-col">${skelRowsCard(8)}<div class="stack">${skelRowsCard(4)}</div></div></div>`;
    }
    case "tx":
      // pageHead+탭 → 거래 추이 차트 카드 → 필터 → 표
      return `${head(stockTabsHtml("tx"))}
        ${skeletonCard(`<div class="tx-chart-head"><div style="min-width:0">${skelLine("90px", 16)}${skelLine("180px", 12, "margin-top:6px")}</div>
            <div class="tx-chart-toggles">${skelSeg(120)}${skelSeg(120)}</div></div>
          <div class="skel skel-chart" style="height:240px"></div>
          ${skelLine("70%", 12, "margin-top:12px")}`)}
        ${skelFilters(`${skelSearch("min(300px,100%)")}${skelBtn(150)}${skelBtn(150)}${skelBtn(140)}${skelBtn(90)}`)}
        ${skelTableCard(9)}`;
    case "reports":
      // pageHead+탭 → grid-2 차트 → 목록 섹션 → 검색 필터 → 표
      return `${head(stockTabsHtml("reports"))}
        <div class="grid grid-2">${skelChartCard()}${skelChartCard()}</div>
        ${skelSection()}
        ${skelFilters(skelSearch())}
        ${skelTableCard(9)}`;
    case "qt":
    case "sermon":
    case "resume":
    case "project":
    case "worklog":
    case "briefing":
    case "mail":
    case "memo": {
      // 노트 목록 공통: pageHead(+종류 seg) → (수동 고정 카드) → 검색+필터 폼+추가 한 줄 → (설교 칩) → 목록 카드/표
      const pinnedCount = (() => {
        try {
          const v = localStorage.getItem("kdj-note-pinned-count:" + view);
          if (v != null) return Math.max(0, Math.min(20, Number(v) || 0));
        } catch { /* 저장소 불가 시 기본값 */ }
        return view === "worklog" ? 1 : 0;
      })();
      const pinnedSkel = Array.from({ length: pinnedCount }, () =>
        `<div class="card note-pinned-card note-pinned-skel" aria-hidden="true">${skelLine("180px", 16)}${skelLine("90px", 13)}</div>`).join("");
      const withSeg = ["qt", "sermon", "resume", "project", "mail", "memo"].includes(view);
      const withChips = view === "sermon";
      const noteSkelSelect = (label, cls) => `<label class="note-filter-select ${cls}"><span class="note-filter-label">${label}</span><span class="skel skel-input note-filter-skel"></span></label>`;
      const noteToolbarSkel = `<div class="note-filter-toolbar">
        ${noteSkelSelect("연월", "note-month-select")}
        ${view === "sermon" ? noteSkelSelect("설교자", "note-preacher-select") : ""}
        ${view === "sermon" ? noteSkelSelect("본문", "note-passage-select") : ""}
      </div>`;
      return `${head(withSeg ? skelSeg(190) : "")}
        <div class="note-pinned-list">${pinnedSkel}</div>
        ${skelFilters(`<div class="skel skel-input note-search-input"></div>${noteToolbarSkel}<div class="skel skel-input note-col-add-skel"></div><div class="skel skel-input note-add-skel"></div>`, "note-list-controls")}
        ${withChips ? skelChips(6) : ""}
        ${view === "worklog" ? "" : skelLine("90px", 13, "margin-bottom:10px")}
        ${view === "worklog" ? skelTableCard(10)
          : skeletonCard(`${skelLine("100%", 15, "margin-bottom:12px")}${
              Array.from({ length: 10 }, () => '<div class="skel skel-note-row"></div>').join("")}`, "note-list-card")}`;
    }
    default:
      return `${head()}
        ${skelFilters(`${skelSearch()}${skelBtn(110)}`)}
        ${skelRowsCard(8, false)}`;
  }
}
const skelRowsCardInner = (n = 8) =>
  Array.from({ length: n }, () => '<div class="skel skel-note-row"></div>').join("");
const skelTableCardInner = (n = 7) =>
  `<div style="margin-top:14px">${skelLine("100%", 16, "margin-bottom:14px")}${Array.from({ length: n }, () => '<div class="skel skel-trow"></div>').join("")}</div>`;

export const skeletonNoteDoc = () =>
  skeletonCard(`<div class="skel skel-line" style="width:55%;height:26px;margin-bottom:18px"></div>${skelLines(14)}`);

// ---------- 전 페이지 고정 셸 ----------
// 규칙: 제목·설명·탭·필터 라벨처럼 불러올 필요 없는 고정 데이터는 진입 즉시
// 실제 요소로 표시하고, 서버에서 불러오는 값만 실제 배치·규격 그대로의
// 스켈레톤으로 둔다. 데이터는 도착하는 대로 해당 자리만 채운다.
// 셸 탭은 data-shell-*로 구분해 app.js가 로딩 중에도 전환을 받는다.
const SHELL_HEADS = {
  home: ["홈", "오늘 일정·날씨·뉴스와 자산 요약"],
  stocks: ["주식", "보유 종목·비중과 수익률"],
  tx: ["거래내역", "매수·매도 거래 기록"],
  reports: ["리포트", "일별 포트폴리오 리포트"],
  assets: ["자산", "순자산 추이와 월 배분 계획"],
  calendar: ["일정", "달력과 칸반으로 보는 일정"],
  expenses: ["지출", "월 예산·카드 실적과 혜택 관리"],
  qt: ["묵상", "매일 묵상과 설교노트"],
  sermon: ["묵상", "매일 묵상과 설교노트"],
  resume: ["CV", "이력서와 프로젝트 기록"],
  project: ["CV", "이력서와 프로젝트 기록"],
  worklog: ["업무", "업무 기록과 일일 업무일지"],
  briefing: ["보고", "아침 브리핑 기록"],
  mail: ["기타", "메일 정리 기록과 메모"],
  memo: ["기타", "메일 정리 기록과 메모"],
  admin: ["관리", "사이트 상태·데이터와 보안 관리"],
  workout: ["운동", "DAY 1부터 DAY 6까지 순서대로 진행합니다."],
};
const SHELL_NOTE_SWITCH = {
  qt: [["qt", "매일묵상"], ["sermon", "설교노트"]],
  sermon: [["qt", "매일묵상"], ["sermon", "설교노트"]],
  resume: [["resume", "이력서"], ["project", "프로젝트"]],
  project: [["resume", "이력서"], ["project", "프로젝트"]],
  mail: [["mail", "메일"], ["memo", "메모"]],
  memo: [["mail", "메일"], ["memo", "메모"]],
};
const SHELL_ADMIN_TABS = [
  { id: "status", label: "현황" }, { id: "data", label: "데이터" },
  { id: "security", label: "보안" }, { id: "history", label: "변경" },
  { id: "skill", label: "스킬" }, { id: "docs", label: "성능" },
];
const SHELL_WORKOUT_TABS = [
  { id: "home", label: "홈" }, { id: "today", label: "운동" },
  { id: "exercises", label: "종목" },
  { id: "history", label: "기록" }, { id: "routine", label: "설정" },
];
const shellQueryTab = (fallback) => {
  try { return new URLSearchParams(location.search).get("tab") || fallback; }
  catch { return fallback; }
};
export function viewShellHtml(view, opts = {}) {
  if (opts.detail) {
    // 상세: 목록 버튼·탭 같은 고정 요소는 즉시, 제목·본문만 스켈레톤
    const tabs = view === "reports"
      ? stockTabsHtml("reports").replaceAll("data-stock-tab", "data-shell-stock") : "";
    return `${tabs}<div class="note-head">
      <button type="button" class="btn" data-shell-back>← 목록</button>
    </div>${skeletonNoteDoc()}`;
  }
  const [title, desc] = SHELL_HEADS[view] || [view, ""];
  let right = "";
  let headDesc = desc;
  if (["stocks", "tx", "reports"].includes(view)) {
    right = stockTabsHtml(view).replaceAll("data-stock-tab", "data-shell-stock");
  } else if (SHELL_NOTE_SWITCH[view]) {
    right = segTabs(SHELL_NOTE_SWITCH[view].map(([id, label]) => ({ id, label })),
      view, { dataAttr: "shell-note-kind", label: "종류 전환" });
  } else if (view === "admin") {
    const t = shellQueryTab("status");
    const tab = SHELL_ADMIN_TABS.some((x) => x.id === t) ? t
      : t === "registry" ? "skill" : "status";
    right = `<div class="admin-tabs-wrap">${segTabs(SHELL_ADMIN_TABS, tab,
      { dataAttr: "shell-admin-tab", label: "관리 섹션", mini: false, cls: "admin-tabs" })}</div>`;
  } else if (view === "workout") {
    const rawT = shellQueryTab("home");
    const t = rawT === "settings" ? "routine" : rawT;
    const tab = SHELL_WORKOUT_TABS.some((x) => x.id === t) ? t : "home";
    headDesc = tab === "today" ? "오늘 운동만 기록합니다."
      : tab === "exercises" ? "종목 DB에서 타깃 근육 비율을 확인합니다."
      : tab === "history" ? "이전 운동 기록을 날짜별로 확인합니다."
      : tab === "routine" ? "체중·골격근량과 일주일 사이클 루틴을 관리합니다." : desc;
    right = segTabs(SHELL_WORKOUT_TABS, tab,
      { dataAttr: "shell-workout-tab", label: "운동 탭" });
  } else if (view === "calendar") {
    let mode = "calendar";
    try { mode = localStorage.getItem("kdj-cal-view") || "calendar"; } catch {}
    right = `<div class="seg" role="tablist" aria-label="일정 보기">
      <button type="button" role="tab" data-shell-cal-mode="calendar"
        aria-selected="${mode === "calendar"}" class="${mode === "calendar" ? "active" : ""}">달력</button>
      <button type="button" role="tab" data-shell-cal-mode="kanban"
        aria-selected="${mode === "kanban"}" class="${mode === "kanban" ? "active" : ""}">칸반</button>
    </div>`;
  }
  const headHtml = pageHead(title, headDesc, right);
  if (opts.body === false) return headHtml;
  return `${headHtml}<div class="view-shell-body" role="status"
    aria-label="불러오는 중입니다.">${skeletonHtml(view, { ...opts, head: false })}</div>`;
}

// ---------- 오버레이 배경 스크롤 잠금 ----------
// 모달/시트/다이얼로그/셀렉트·날짜 피커/편집기 메뉴/검색 결과 등 오버레이가
// 하나라도 열려 있으면 배경(body) 스크롤을 잠근다. iOS Safari는 overflow:hidden만으로
// 안 막혀서 position:fixed + top:-스크롤위치 방식을 쓰고, 닫을 때 위치를 복원한다.
// 중첩 오버레이(모달 위 확인창 등)는 전부 닫힐 때만 해제된다.
const OVERLAY_SEL =
  ".modal-backdrop:not(.hidden), .csel-panel, .slash-menu, .search-results:not(.hidden)";
let scrollLockY = null;

function syncScrollLock(muts) {
  if (Array.isArray(muts)) {
    const relevant = muts.some((m) => {
      if (m.type === "attributes" && m.target === document.body) return false;
      return true;
    });
    if (!relevant) return;
    if (scrollLockRaf) return;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    scrollLockRaf = raf(() => {
      scrollLockRaf = 0;
      syncScrollLock();
    });
    return;
  }
  const open = document.querySelector(OVERLAY_SEL);
  if (open && scrollLockY === null) {
    scrollLockY = window.scrollY;
    // 스크롤바가 사라지며 레이아웃이 흔들리지 않게 그 너비만큼 패딩 보정 (PC)
    const sbw = window.innerWidth - document.documentElement.clientWidth;
    const b = document.body.style;
    b.position = "fixed";
    b.top = `-${scrollLockY}px`;
    b.left = "0";
    b.right = "0";
    b.width = "100%";
    if (sbw > 0) b.paddingRight = `${sbw}px`;
    document.body.classList.add("scroll-locked");
  } else if (!open && scrollLockY !== null) {
    const y = scrollLockY;
    scrollLockY = null;
    const b = document.body.style;
    b.position = b.top = b.left = b.right = b.width = b.paddingRight = "";
    document.body.classList.remove("scroll-locked");
    window.scrollTo(0, y);
  }
}

// 오버레이 열림/닫힘을 DOM 변화로 감지해 잠금을 자동 동기화한다.
// (새 오버레이를 추가해도 OVERLAY_SEL에 클래스만 맞으면 따로 호출할 필요 없음)
let scrollLockRaf = 0;
export function initScrollLock() {
  syncScrollLock();
  new MutationObserver(syncScrollLock).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["class"],
  });
}


const modalHeadHtml = (inner) =>
  `<div class="modal-head"><div class="modal-grab"></div><div class="modal-head-row">${inner}</div></div>`;

const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const modalPrevFocus = new Map();
const modalResolveFocus = new Map();
const isTouchDevice = () => typeof matchMedia === "function" && !matchMedia("(pointer: fine)").matches;

// 수정·추가 완료 후 대상 행/카드를 재렌더된 DOM에서 찾아 강조하고 포커스를 복원한다.
export function flashAndFocus(target, { scroll = true, duration = 1400 } = {}) {
  if (!target?.isConnected) return false;
  const flashCls = target.tagName === "TR" ? "row-flash" : "item-flash";
  target.classList.remove(flashCls);
  void target.offsetWidth;
  target.classList.add(flashCls);
  setTimeout(() => target.classList.remove(flashCls), duration);
  if (scroll) target.scrollIntoView({ behavior: "smooth", block: "nearest" });
  const focusable = /^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(target.tagName)
    || target.hasAttribute("tabindex");
  if (!focusable) {
    target.setAttribute("tabindex", "-1");
    target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
  }
  try { target.focus({ preventScroll: true }); } catch {}
  return true;
}

function saveModalFocus(id, resolveFocus = null) {
  const active = document.activeElement;
  if (active && active !== document.body && typeof active.focus === "function") {
    modalPrevFocus.set(id, active);
  }
  if (typeof resolveFocus === "function") modalResolveFocus.set(id, resolveFocus);
  else modalResolveFocus.delete(id);
}
function restoreModalFocus(id, { useResolved = false } = {}) {
  const resolver = modalResolveFocus.get(id);
  modalResolveFocus.delete(id);
  const prev = modalPrevFocus.get(id);
  modalPrevFocus.delete(id);
  if (useResolved && resolver) {
    const target = resolver();
    if (target && flashAndFocus(target, { scroll: false })) return;
  }
  if (prev?.isConnected && typeof prev.focus === "function") {
    try { prev.focus({ preventScroll: true }); } catch {}
  }
}

let modalKeydownBound = false;
function bindModalKeydown() {
  if (modalKeydownBound) return;
  modalKeydownBound = true;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      const dlg = $("#app-dialog");
      const activeBackdrop = (dlg && !dlg.classList.contains("hidden"))
        ? dlg
        : [...document.querySelectorAll(".modal-backdrop:not(.hidden)")].pop();
      if (!activeBackdrop) return;
      const focusables = [...activeBackdrop.querySelectorAll(FOCUSABLE_SEL)]
        .filter((el) => !el.closest(".hidden") && el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || !activeBackdrop.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !activeBackdrop.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
      return;
    }
    if (e.key === "Escape") {
      const dlg = $("#app-dialog");
      if (dlg && !dlg.classList.contains("hidden")) { $("#dlg-cancel")?.click(); return; }
      const wraps = [...document.querySelectorAll(".modal-backdrop:not(.hidden)")]
        .filter((w) => w.id !== "app-dialog");
      const top = wraps[wraps.length - 1];
      if (!top) return;
      if (top.id === "info-modal") closeInfoModal();
      else if (top.id === "generic-modal") closeGenericModal();
      else top.querySelector(".info-modal-x")?.click();
      return;
    }
    if (e.key === "Enter" && !e.isComposing) {
      const dlg = $("#app-dialog");
      if (dlg && !dlg.classList.contains("hidden") && !$("#dlg-field")?.classList.contains("hidden")) {
        $("#dlg-ok")?.click();
      }
    }
  });
}

// ---------- 범용 모달 ----------
function ensureGenericModal() {
  if ($("#generic-modal")) return;
  const wrap = document.createElement("div");
  wrap.id = "generic-modal";
  wrap.className = "modal-backdrop hidden";
  wrap.innerHTML = `
    <div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="gm-title">
      ${modalHeadHtml(`<h3 class="modal-title" id="gm-title"></h3>
        <button type="button" class="btn info-modal-x" id="gm-x" aria-label="닫기">✕</button>`)}
      <div id="gm-body"></div>
      <p class="modal-msg" id="gm-msg"></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-danger" id="gm-delete">삭제</button>
        <span style="flex:1"></span>
        <button type="button" class="btn" id="gm-cancel">취소</button>
        <button type="button" class="btn btn-primary" id="gm-save">저장</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  $("#gm-x").addEventListener("click", () => closeGenericModal());
  $("#gm-cancel").addEventListener("click", () => closeGenericModal());
  wrap.addEventListener("click", (e) => { if (e.target === wrap) closeGenericModal(); });
  bindModalKeydown();
}

export function closeGenericModal({ saved = false } = {}) {
  $("#generic-modal")?.classList.add("hidden");
  restoreModalFocus("generic-modal", { useResolved: saved });
}

export function openGenericModal({ title, bodyHtml, onSave, onDelete, deleteLabel, saveLabel, onOpen, resolveFocus }) {
  ensureGenericModal();
  saveModalFocus("generic-modal", resolveFocus);
  $("#gm-title").textContent = title;
  $("#gm-body").innerHTML = bodyHtml;
  $("#gm-msg").textContent = "";
  const delBtn = $("#gm-delete");
  const saveBtn = $("#gm-save");
  delBtn.classList.toggle("hidden", !onDelete);
  saveBtn.textContent = saveLabel || "저장";
  saveBtn.disabled = false;
  delBtn.disabled = false;
  let submitting = false;
  saveBtn.onclick = async () => {
    if (submitting) return;
    submitting = true;
    saveBtn.disabled = true;
    delBtn.disabled = true;
    try { await onSave(); closeGenericModal({ saved: true }); }
    catch (e) { $("#gm-msg").textContent = friendlyErrorMessage(e); }
    finally { submitting = false; saveBtn.disabled = false; delBtn.disabled = false; }
  };
  delBtn.onclick = async () => {
    if (submitting) return;
    if (!await showConfirm(`"${deleteLabel || title}" 항목을 삭제할까요?`, { okLabel: "삭제", danger: true })) return;
    submitting = true;
    saveBtn.disabled = true;
    delBtn.disabled = true;
    try { await onDelete(); closeGenericModal(); }
    catch (e) { $("#gm-msg").textContent = friendlyErrorMessage(e); }
    finally { submitting = false; saveBtn.disabled = false; delBtn.disabled = false; }
  };
  $("#generic-modal").classList.remove("hidden");
  onOpen?.();
  // 모바일(터치 기기)은 열리자마자 입력칸에 포커스를 주면 시트 애니메이션과
  // 가상 키보드 올라옴이 충돌하므로 닫기 버튼으로 포커스 트랩만 잡아둔다.
  const openTarget = isTouchDevice()
    ? $("#gm-x")
    : ($("#gm-body input, #gm-body textarea") || $("#gm-x"));
  openTarget?.focus({ preventScroll: true });
}

// ---------- 정보 팝업 (읽기 전용 목록 등) ----------
// 범용 모달과 같은 딤 배경·팝인·모바일 하단 시트 패턴. 닫기는 오른쪽 위 ✕ 하나만 (바깥 클릭/ESC도 가능).
function ensureInfoModal() {
  if ($("#info-modal")) return;
  const wrap = document.createElement("div");
  wrap.id = "info-modal";
  wrap.className = "modal-backdrop hidden";
  wrap.innerHTML = `
    <div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="im-title">
      ${modalHeadHtml(`<div>
          <h3 class="modal-title" id="im-title"></h3>
          <p class="info-modal-sub" id="im-sub"></p>
        </div>
        <button type="button" class="btn info-modal-x" id="im-x" aria-label="닫기">✕</button>`)}
      <div id="im-body"></div>
    </div>`;
  document.body.appendChild(wrap);
  $("#im-x").addEventListener("click", closeInfoModal);
  wrap.addEventListener("click", (e) => { if (e.target === wrap) closeInfoModal(); });
  bindModalKeydown();
}

// 뒤로가기 시 화면 이동 대신 최상위 모달부터 닫는다 (app.js popstate).
// 확인 다이얼로그(#app-dialog)는 이탈 가드와 얽혀 있어 제외한다.
export function closeTopModal() {
  const wraps = [...document.querySelectorAll(".modal-backdrop:not(.hidden)")]
    .filter((w) => w.id !== "app-dialog");
  const top = wraps[wraps.length - 1];
  if (!top) return false;
  top.querySelector(".info-modal-x")?.click();
  if (!top.classList.contains("hidden")) top.classList.add("hidden");
  return true;
}

let infoModalOnClose = null;
export function closeInfoModal() {
  const modal = $("#info-modal");
  if (modal && !modal.classList.contains("hidden")) {
    modal.classList.add("hidden");
  }
  const cb = infoModalOnClose;
  infoModalOnClose = null;
  if (typeof cb === "function") cb();
  restoreModalFocus("info-modal");
}

export function openInfoModal({ title, sub = "", bodyHtml, onClose = null }) {
  ensureInfoModal();
  saveModalFocus("info-modal");
  if (infoModalOnClose) {
    const prev = infoModalOnClose;
    infoModalOnClose = null;
    prev();
  }
  infoModalOnClose = typeof onClose === "function" ? onClose : null;
  $("#im-title").textContent = title;
  $("#im-sub").textContent = sub;
  $("#im-body").innerHTML = bodyHtml;
  $("#info-modal").classList.remove("hidden");
  $("#im-x")?.focus();
}

// ---------- 공통 다이얼로그 (브라우저 alert/confirm/prompt 대체) ----------
// 딤 배경 + 오른쪽 위 ✕ 하나만으로 닫기 (바깥 클릭/ESC = 취소). 액션 버튼은 유지.
let dialogResolve = null;
function ensureDialog() {
  if ($("#app-dialog")) return;
  const wrap = document.createElement("div");
  wrap.id = "app-dialog";
  wrap.className = "modal-backdrop hidden";
  wrap.innerHTML = `
    <div class="modal dialog-modal" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title">
      ${modalHeadHtml(`<h3 class="modal-title" id="dlg-title"></h3>
        <button type="button" class="btn info-modal-x" id="dlg-x" aria-label="닫기">✕</button>`)}
      <p class="dialog-msg" id="dlg-msg"></p>
      <label class="field hidden" id="dlg-field"><span id="dlg-label"></span>
        <input id="dlg-input" type="text"></label>
      <div class="modal-actions">
        <span style="flex:1"></span>
        <button type="button" class="btn" id="dlg-cancel">취소</button>
        <button type="button" class="btn btn-primary" id="dlg-ok">확인</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const done = (v) => {
    wrap.classList.add("hidden");
    dialogResolve?.(v);
    dialogResolve = null;
    restoreModalFocus("app-dialog");
  };
  $("#dlg-x").addEventListener("click", () => done(null));
  $("#dlg-cancel").addEventListener("click", () => done(null));
  wrap.addEventListener("click", (e) => { if (e.target === wrap) done(null); });
  bindModalKeydown();
  $("#dlg-ok").addEventListener("click", () => {
    const field = $("#dlg-field");
    done(field.classList.contains("hidden") ? true : $("#dlg-input").value);
  });
}
function openDialog({ title, msg = "", input = null, okLabel = "확인", danger = false, cancel = true }) {
  ensureDialog();
  saveModalFocus("app-dialog");
  if (dialogResolve) { const prev = dialogResolve; dialogResolve = null; prev(null); }
  $("#dlg-title").textContent = title;
  const msgEl = $("#dlg-msg");
  msgEl.textContent = msg;
  msgEl.classList.toggle("hidden", !msg);
  const field = $("#dlg-field");
  field.classList.toggle("hidden", input == null);
  if (input != null) {
    $("#dlg-label").textContent = input.label || "";
    $("#dlg-input").value = input.value ?? "";
  }
  $("#dlg-cancel").classList.toggle("hidden", !cancel);
  const ok = $("#dlg-ok");
  ok.textContent = okLabel;
  ok.className = "btn " + (danger ? "btn-danger-solid" : "btn-primary");
  $("#app-dialog").classList.remove("hidden");
  (input != null ? $("#dlg-input") : ok).focus();
  if (input != null) $("#dlg-input").select();
  dialogResolve?.(null); // 겹친 다이얼로그: 이전 대기를 취소로 마감해 영구 미해결 방지
  return new Promise((res) => { dialogResolve = res; });
}
// 알림: 확인 버튼만 (✕/ESC/바깥 클릭으로도 닫힘)
export const showAlert = (msg, title = "알림") =>
  openDialog({ title, msg: String(msg ?? ""), cancel: false }).then(() => {});
// 확인: true=확인, false=취소/닫기
export const showConfirm = (msg, { title = "확인", okLabel = "확인", danger = false } = {}) =>
  openDialog({ title, msg: String(msg ?? ""), okLabel, danger }).then((v) => v === true);
// 입력: 문자열 또는 null(취소)
export const showPrompt = (label, value = "") =>
  openDialog({ title: label, input: { label, value } });

// ---------- 포인터 드래그 공통 ----------
let dragSuppressClick = false;
export const isDragClickSuppressed = () => dragSuppressClick;

export function startPointerDrag(e, srcEl, { ghostClass = "", onMove, onDrop }) {
  const startX = e.clientX, startY = e.clientY;
  let ghost = null, started = false;
  const rect = srcEl.getBoundingClientRect();
  const move = (ev) => {
    if (!started) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 7) return;
      started = true;
      ghost = srcEl.cloneNode(true);
      ghost.className += " drag-ghost " + ghostClass;
      ghost.style.width = rect.width + "px";
      document.body.appendChild(ghost);
      srcEl.classList.add("drag-src");
      hideTip();
    }
    ghost.style.left = (ev.clientX - rect.width / 2) + "px";
    ghost.style.top = (ev.clientY - 18) + "px";
    ghost.style.display = "none";
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    ghost.style.display = "";
    onMove?.(under, ev);
  };
  const up = (ev) => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", up);
    if (!started) return;
    ghost.remove();
    srcEl.classList.remove("drag-src");
    dragSuppressClick = true;
    setTimeout(() => { dragSuppressClick = false; }, 50);
    ghost = null;
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    onDrop?.(under, ev);
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);
}

// ---------- 커스텀 셀렉트 (네이티브 select 점진적 교체) ----------
// 원본 select는 숨긴 채 DOM에 남겨 값/이벤트 동작을 그대로 유지하고,
// 버튼+목록 UI만 덧씌운다. 동적 옵션 추가·프로그램 값 변경도 라벨에 동기화.
let cselOpen = null; // { wrap, panel, close }

function closeCsel() {
  if (!cselOpen) return;
  cselOpen.panel.remove();
  cselOpen.wrap.classList.remove("open");
  cselOpen.btn.setAttribute("aria-expanded", "false");
  cselOpen = null;
}

// 팝오버 배치 + 공간 일관성: 패널이 트리거 버튼 위치에서 자라나도록
// transform-origin을 트리거 중심에 맞춘다 (위에 뜨면 아래쪽에서)
function placePanel(panel, btn, minWidth) {
  if (panel.parentNode !== document.body) document.body.appendChild(panel);
  const r = btn.getBoundingClientRect();
  panel.style.minWidth = minWidth + "px";
  const left = Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8));
  panel.style.left = left + "px";
  const below = innerHeight - r.bottom;
  const above = below < panel.offsetHeight + 12 && r.top > below;
  panel.style.top = (above
    ? Math.max(r.top - panel.offsetHeight - 6, 8)
    : r.bottom + 6) + "px";
  const ox = Math.min(Math.max(r.left + r.width / 2 - left, 12), panel.offsetWidth - 12);
  panel.style.transformOrigin = `${ox}px ${above ? "bottom" : "top"}`;
}

function enhanceSelect(sel) {
  if (sel.dataset.csel || sel.multiple) return;
  sel.dataset.csel = "1";
  const wrap = document.createElement("span");
  wrap.className = "csel";
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  sel.classList.add("csel-native");
  sel.setAttribute("aria-hidden", "true");
  sel.tabIndex = -1;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "csel-btn";
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  const label = document.createElement("span");
  label.className = "csel-label";
  const chev = document.createElement("span");
  chev.className = "csel-chev";
  chev.setAttribute("aria-hidden", "true");
  btn.append(label, chev);
  wrap.appendChild(btn);

  const sync = () => {
    const opt = sel.options[sel.selectedIndex];
    label.textContent = opt ? opt.textContent : "";
    btn.disabled = sel.disabled;
  };
  sync();
  sel.addEventListener("change", sync);
  new MutationObserver(sync).observe(sel, { childList: true });
  // 프로그램으로 .value를 바꿔도 라벨 동기화 (예: 환전만 보기 버튼)
  for (const prop of ["value", "selectedIndex"]) {
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
    if (!desc?.set) continue;
    Object.defineProperty(sel, prop, {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); sync(); },
    });
  }

  const open = () => {
    if (cselOpen?.wrap === wrap) { closeCsel(); return; }
    closeCsel();
    sync();
    const panel = document.createElement("div");
    panel.className = "csel-panel";
    panel.setAttribute("role", "listbox");
    let active = Math.max(sel.selectedIndex, 0);
    const items = [...sel.options].map((opt, i) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "csel-item" + (i === sel.selectedIndex ? " selected" : "");
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", i === sel.selectedIndex ? "true" : "false");
      item.textContent = opt.textContent;
      item.disabled = opt.disabled;
      item.addEventListener("click", () => choose(i));
      item.addEventListener("pointermove", () => setActive(i));
      panel.appendChild(item);
      return item;
    });
    const setActive = (i) => {
      active = Math.min(Math.max(i, 0), items.length - 1);
      items.forEach((it, j) => it.classList.toggle("active", j === active));
      items[active]?.scrollIntoView({ block: "nearest" });
    };
    const choose = (i) => {
      const changed = sel.selectedIndex !== i;
      sel.selectedIndex = i;
      sync();
      closeCsel();
      btn.focus();
      if (changed) sel.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const place = () => placePanel(panel, btn, btn.getBoundingClientRect().width);
    place();
    wrap.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    cselOpen = { wrap, panel, btn, place };
    setActive(active);
    panel._choose = choose;
    panel._setActive = setActive;
    panel._active = () => active;
  };

  // label 안에 있는 버튼은 클릭이 라벨 활성화로 숨은 원본을 눌러 패널이 즉시 닫히므로 막는다.
  btn.addEventListener("click", (e) => { e.preventDefault(); open(); });
  btn.addEventListener("keydown", (e) => {
    if (!cselOpen || cselOpen.wrap !== wrap) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    const { panel } = cselOpen;
    if (e.key === "ArrowDown") { e.preventDefault(); panel._setActive(panel._active() + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); panel._setActive(panel._active() - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); panel._choose(panel._active()); }
    else if (e.key === "Escape") { e.preventDefault(); closeCsel(); }
    else if (e.key === "Tab") closeCsel();
  });
}


// ---------- 커스텀 날짜/시간 피커 (네이티브 date/time/datetime-local 교체) ----------
// 셀렉트와 같은 점진적 교체: 원본 input은 숨긴 채 값(HH:MM, YYYY-MM-DD) 유지.
const pad2 = (n) => String(n).padStart(2, "0");
const fmtTimeLabel = (v) => {
  const m = String(v || "").match(/^(\d{2}):(\d{2})/);
  if (!m) return "";
  const h = Number(m[1]);
  return `${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${m[2]}`;
};
const fmtDateLabel = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const dow = "일월화수목금토"[new Date(+m[1], +m[2] - 1, +m[3]).getDay()];
  return `${m[1]}-${m[2]}-${m[3]} (${dow})`;
};

function enhancePicker(input) {
  if (input.dataset.cpick) return;
  input.dataset.cpick = "1";
  const kind = input.type; // time | date | datetime-local
  const wrap = document.createElement("span");
  wrap.className = "csel cpick";
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  input.classList.add("csel-native");
  input.setAttribute("aria-hidden", "true");
  input.tabIndex = -1;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "csel-btn";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  const label = document.createElement("span");
  label.className = "csel-label";
  const chev = document.createElement("span");
  chev.className = "csel-chev";
  chev.setAttribute("aria-hidden", "true");
  btn.append(label, chev);
  wrap.appendChild(btn);

  const labelOf = () => {
    const v = input.value;
    if (!v) return input.dataset.placeholder || "선택";
    if (kind === "time") return fmtTimeLabel(v);
    if (kind === "date") return fmtDateLabel(v);
    const [d, t] = v.split("T");
    return `${fmtDateLabel(d)} ${fmtTimeLabel(t)}`.trim();
  };
  const sync = () => { label.textContent = labelOf(); btn.disabled = input.disabled; };
  sync();
  input.addEventListener("change", sync);
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  if (desc?.set) {
    Object.defineProperty(input, "value", {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); sync(); },
    });
  }
  const setValue = (v) => {
    const changed = input.value !== v;
    input.value = v;
    sync();
    if (changed) input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const parse = () => {
    const v = input.value || "";
    const dm = v.match(/(\d{4})-(\d{2})-(\d{2})/);
    const tm = v.match(/(\d{2}):(\d{2})/);
    const now = new Date();
    return {
      y: dm ? +dm[1] : now.getFullYear(), mo: dm ? +dm[2] : now.getMonth() + 1,
      d: dm ? +dm[3] : now.getDate(),
      h: tm ? +tm[1] : now.getHours(), mi: tm ? +tm[2] : Math.round(now.getMinutes() / 5) * 5 % 60,
      hasDate: !!dm, hasTime: !!tm,
    };
  };

  const open = () => {
    if (cselOpen?.wrap === wrap) { closeCsel(); return; }
    closeCsel();
    const st = parse();
    const panel = document.createElement("div");
    panel.className = "csel-panel cpick-panel";
    panel.setAttribute("role", "dialog");

    const commit = (closeAfter) => {
      const date = `${st.y}-${pad2(st.mo)}-${pad2(st.d)}`;
      const time = `${pad2(st.h)}:${pad2(st.mi)}`;
      setValue(kind === "time" ? time : kind === "date" ? date : `${date}T${time}`);
      if (closeAfter) { closeCsel(); btn.focus(); }
    };

    if (kind !== "time") {
      const head = document.createElement("div");
      head.className = "cpick-head";
      const prev = document.createElement("button"); prev.type = "button"; prev.textContent = "‹"; prev.className = "cpick-nav";
      const next = document.createElement("button"); next.type = "button"; next.textContent = "›"; next.className = "cpick-nav";
      const title = document.createElement("span"); title.className = "cpick-title";
      head.append(prev, title, next);
      const grid = document.createElement("div");
      grid.className = "cpick-days";
      const renderCal = () => {
        title.textContent = `${st.y}년 ${st.mo}월`;
        grid.innerHTML = "";
        for (const w of "일월화수목금토") {
          const s = document.createElement("span");
          s.className = "cpick-dow"; s.textContent = w; grid.appendChild(s);
        }
        const first = new Date(st.y, st.mo - 1, 1).getDay();
        const days = new Date(st.y, st.mo, 0).getDate();
        for (let i = 0; i < first; i++) grid.appendChild(document.createElement("span"));
        for (let d = 1; d <= days; d++) {
          const b = document.createElement("button");
          b.type = "button"; b.textContent = d; b.className = "cpick-day";
          if (st.hasDate && d === st.d) b.classList.add("selected");
          b.addEventListener("click", () => { st.d = d; st.hasDate = true; renderCal(); commit(kind === "date"); });
          grid.appendChild(b);
        }
      };
      prev.addEventListener("click", () => { if (--st.mo < 1) { st.mo = 12; st.y--; } renderCal(); });
      next.addEventListener("click", () => { if (++st.mo > 12) { st.mo = 1; st.y++; } renderCal(); });
      renderCal();
      panel.append(head, grid);
    }

    if (kind !== "date") {
      const seg = document.createElement("div");
      seg.className = "cpick-seg";
      const am = document.createElement("button"); am.type = "button"; am.textContent = "오전";
      const pm = document.createElement("button"); pm.type = "button"; pm.textContent = "오후";
      const syncSeg = () => {
        am.classList.toggle("selected", st.h < 12);
        pm.classList.toggle("selected", st.h >= 12);
      };
      am.addEventListener("click", () => { if (st.h >= 12) st.h -= 12; syncSeg(); renderTime(); commit(false); });
      pm.addEventListener("click", () => { if (st.h < 12) st.h += 12; syncSeg(); renderTime(); commit(false); });
      seg.append(am, pm);

      const hourGrid = document.createElement("div"); hourGrid.className = "cpick-grid";
      const minGrid = document.createElement("div"); minGrid.className = "cpick-grid";
      const renderTime = () => {
        syncSeg();
        hourGrid.innerHTML = ""; minGrid.innerHTML = "";
        for (let h = 1; h <= 12; h++) {
          const b = document.createElement("button");
          b.type = "button"; b.textContent = h; b.className = "cpick-cell";
          if ((st.h % 12 || 12) === h) b.classList.add("selected");
          b.addEventListener("click", () => {
            st.h = (h % 12) + (st.h >= 12 ? 12 : 0);
            renderTime(); commit(false);
          });
          hourGrid.appendChild(b);
        }
        for (let mi = 0; mi < 60; mi += 5) {
          const b = document.createElement("button");
          b.type = "button"; b.textContent = pad2(mi); b.className = "cpick-cell";
          if (st.mi === mi) b.classList.add("selected");
          b.addEventListener("click", () => { st.mi = mi; renderTime(); commit(true); });
          minGrid.appendChild(b);
        }
      };
      const hLabel = document.createElement("div"); hLabel.className = "cpick-sub"; hLabel.textContent = "시";
      const mLabel = document.createElement("div"); mLabel.className = "cpick-sub"; mLabel.textContent = "분 (5분 단위)";
      const direct = document.createElement("input");
      direct.type = "text"; direct.className = "cpick-direct";
      direct.placeholder = "직접 입력 예: 18:30"; direct.inputMode = "numeric";
      direct.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const m = direct.value.trim().match(/^(\d{1,2}):(\d{2})$/);
        if (m && +m[1] < 24 && +m[2] < 60) { st.h = +m[1]; st.mi = +m[2]; commit(true); }
      });
      renderTime();
      panel.append(seg, hLabel, hourGrid, mLabel, minGrid, direct);
    }

    if (kind === "datetime-local") {
      const done = document.createElement("button");
      done.type = "button"; done.className = "btn btn-primary cpick-done"; done.textContent = "확인";
      done.addEventListener("click", () => commit(true));
      panel.appendChild(done);
    }

    const place = () => placePanel(panel, btn, Math.max(btn.getBoundingClientRect().width, 260));
    place();
    wrap.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    cselOpen = { wrap, panel, btn, place };
  };

  // label 안에 있는 버튼은 클릭이 라벨 활성화로 숨은 원본을 눌러 패널이 즉시 닫히므로 막는다.
  btn.addEventListener("click", (e) => { e.preventDefault(); open(); });
  btn.addEventListener("keydown", (e) => {
    if (["ArrowDown", "Enter", " "].includes(e.key) && !(cselOpen?.wrap === wrap)) {
      e.preventDefault(); open();
    } else if (e.key === "Escape" && cselOpen?.wrap === wrap) {
      e.preventDefault(); closeCsel();
    } else if (e.key === "Tab" && cselOpen?.wrap === wrap) closeCsel();
  });
}

// 전 화면 select·날짜/시간 input을 커스텀 UI로 교체. 이후 동적으로 추가되는 select도 자동 적용.
export function initCustomSelects() {
  initScrollLock();
  const scan = (root) => {
    if (root.nodeType !== 1) return;
    if (root.matches?.("select")) enhanceSelect(root);
    root.querySelectorAll?.("select").forEach(enhanceSelect);
    const pickSel = 'input[type="time"], input[type="date"], input[type="datetime-local"]';
    if (root.matches?.(pickSel)) enhancePicker(root);
    root.querySelectorAll?.(pickSel).forEach(enhancePicker);
  };
  scan(document.body);
  const pending = new Set();
  let scanRaf = 0;
  const flushScan = () => {
    scanRaf = 0;
    const nodes = [...pending];
    pending.clear();
    for (const node of nodes) {
      if (node.isConnected) scan(node);
    }
  };
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.classList?.contains("csel") || node.classList?.contains("cpick")
            || node.classList?.contains("csel-panel") || node.classList?.contains("slide-ind")) continue;
        pending.add(node);
      }
    }
    if (pending.size && !scanRaf) {
      const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
      scanRaf = raf(flushScan);
    }
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("pointerdown", (e) => {
    if (cselOpen && !cselOpen.wrap.contains(e.target) && !cselOpen.panel.contains(e.target)) closeCsel();
  });
  addEventListener("resize", closeCsel);
  // 스크롤로 닫으면 포커스·프로그램 스크롤(막대 클릭 이동 등)이 겹칠 때
  // 패널이 열리자마자 사라져 클릭해도 아무것도 안 나오는 것처럼 보인다.
  // 닫는 대신 트리거 버튼 위치로 패널을 따라 붙인다 (rAF로 프레임당 1회 제한).
  let scrollPlaceRaf = 0;
  addEventListener("scroll", (e) => {
    if (!cselOpen || cselOpen.panel.contains(e.target) || scrollPlaceRaf) return;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    scrollPlaceRaf = raf(() => {
      scrollPlaceRaf = 0;
      cselOpen?.place?.();
    });
  }, true);
}
