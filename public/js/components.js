// 공통 UI 컴포넌트 — 새 UI는 여기 있는 것부터 쓰고, 없으면 여기에 추가해서 쓴다.
// 모바일 너비 규칙(min-width:0, 말줄임, 화면 너비 안에 들어가기)은 컴포넌트 CSS에 내장돼 있다.
// 규칙 정본: repo 루트 UI_RULES.md
import { esc } from "./core.js";

// 기존 ui.js 컴포넌트도 여기서 한 번에 가져다 쓸 수 있게 재노출
export {
  card, statCard, skeletonRows, skeletonHtml, viewShellHtml, pageHead, segTabs,
  openGenericModal, closeGenericModal, openInfoModal, closeInfoModal,
  showAlert, showConfirm, showPrompt,
} from "./ui.js";

// 진행 바 (예산·실적·목표 게이지 공용)
export function progressBar(ratio, { fillCls = "", trackCls = "" } = {}) {
  const pct = Math.min(Math.max(ratio || 0, 0), 1) * 100;
  return `<div class="budget-track ${trackCls}"><div class="budget-fill ${fillCls}" style="transform:scaleX(${(pct / 100).toFixed(4)})"></div></div>`;
}

// stat 블록: 라벨 / 큰 숫자 / 설명 / (선택) 진행 바 — 같은 행 카드끼리 구조 대칭 유지
export function statBlock({ label, value, sub = "", valueCls = "", bar = null, actionHtml = "" }) {
  return `<div class="stat-block">
    ${actionHtml
      ? `<div class="stat-head"><div class="stat-label">${esc(label)}</div>${actionHtml}</div>`
      : `<div class="stat-label">${esc(label)}</div>`}
    <div class="stat-value ${valueCls}">${value}</div>
    ${sub ? `<div class="stat-sub">${sub}</div>` : ""}
    ${bar == null ? "" : progressBar(bar.ratio, bar)}
  </div>`;
}

// 필터 라디오 칩 — 둥근 칩, 선택된 건 검정 배경+흰 글자, 개수 숫자 함께 표시.
// 화면 전환용 segTabs와 구분: 목록을 거르는 필터는 이걸 쓴다.
// items: [{ id, label, count }], name: 라디오 그룹 이름 (change 이벤트로 받는다)
export function filterChips(items, activeId, { name, label = "" } = {}) {
  return `<div class="filter-chips" role="radiogroup" ${label ? `aria-label="${esc(label)}"` : ""}>
    ${items.map((t) => `<label class="filter-chip ${t.id === activeId ? "active" : ""}">
      <input type="radio" name="${esc(name)}" value="${esc(t.id)}" ${t.id === activeId ? "checked" : ""}>
      <span class="filter-chip-label">${esc(t.label)}</span>${t.count != null ? `<span class="filter-chip-count">${Number(t.count).toLocaleString("ko-KR")}</span>` : ""}
    </label>`).join("")}
  </div>`;
}

// 작은 태그/칩
export const tag = (text, cls = "") =>
  `<span class="news-tag ${cls}">${esc(text)}</span>`;

// 파일명: 길면 본문만 말줄임하고 확장자(.webp 등)는 항상 그대로 보인다.
// 전체 이름은 title로 확인 가능.
export function fileName(name) {
  const full = String(name || "-");
  const dot = full.lastIndexOf(".");
  const hasExt = dot > 0 && full.length - dot - 1 >= 1 && full.length - dot - 1 <= 10
    && !/\s/.test(full.slice(dot + 1));
  if (!hasExt) return `<span class="file-name" title="${esc(full)}"><span class="file-name-base">${esc(full)}</span></span>`;
  return `<span class="file-name" title="${esc(full)}"><span class="file-name-base">${esc(full.slice(0, dot))}</span><span class="file-name-ext">${esc(full.slice(dot))}</span></span>`;
}

// 빈 상태
export const emptyState = (text) => `<p class="empty">${esc(text)}</p>`;

// 상세 목록 행 (팝업 내역 등): 이름+보조 / 오른쪽 금액. 긴 이름은 말줄임.
export function detailRow({ name, sub = "", amount = "", dataAttrs = "" }) {
  return `<div class="detail-row" ${dataAttrs} role="button" tabindex="0">
    <div class="detail-main">
      <span class="detail-name">${name}</span>
      ${sub ? `<span class="detail-when">${esc(sub)}</span>` : ""}
    </div>
    ${amount ? `<span class="detail-amt">${amount}</span>` : ""}
  </div>`;
}

export const detailList = (rowsHtml, emptyText = "내역이 없습니다") =>
  `<div class="detail-list">${rowsHtml || emptyState(emptyText)}</div>`;

// 목록 컬럼 필터·정렬 공통 (지출 목록 패턴 재사용 — 보유 종목·포트폴리오 처방전 등).
// 필터는 선택 방식(전체+값별 건수, 여러 필터 AND, 활성 표시), 정렬은 컬럼 머리 클릭
// 순환(기본 → 오름차순 ↑ → 내림차순 ↓ → 정렬 해제)이며 모바일은 표 머리가 숨겨지므로
// 같은 필터·정렬을 목록 위 선택 컨트롤로 제공한다. 클라이언트에서만 거르고 정렬한다.
export const columnFilterValue = (row, key) => row[key] || "__none__";

// 정렬 순환 다음 상태: 다른 컬럼이면 오름차순부터, 같은 컬럼이면 오름→내림→해제.
export function nextColumnSort(sort, key) {
  if (!sort || sort.key !== key) return { key, dir: "asc" };
  if (sort.dir === "asc") return { key, dir: "desc" };
  return { key: null, dir: "asc" };
}

// 필터(AND) 후 정렬. sortValue가 null인 행(목표·수익률 없음 등)은 방향과 무관하게
// 항상 뒤로 보내고, 동률은 tieBreak(기본 순서 유지용 비교 함수)로 고정한다.
export function applyColumnFilterSort(rows, {
  filterColumns = [], filters = {}, sort = { key: null, dir: "asc" },
  sortValue, tieBreak = () => 0,
} = {}) {
  const list = rows.filter((row) => filterColumns.every(({ key }) =>
    !filters[key] || columnFilterValue(row, key) === filters[key]));
  if (!sort?.key) return list;
  const dir = sort.dir === "asc" ? 1 : -1;
  return list.slice().sort((a, b) => {
    const av = sortValue(a, sort.key);
    const bv = sortValue(b, sort.key);
    if (av == null || bv == null) {
      if (av == null && bv == null) return tieBreak(a, b);
      return av == null ? 1 : -1;
    }
    const primary = (av < bv ? -1 : av > bv ? 1 : 0) * dir;
    return primary || tieBreak(a, b);
  });
}

// 필터 옵션: 전체 + 값별 건수. 값 순서는 rows에 처음 나온 순서, (없음)은 맨 뒤.
// 현재 선택값이 rows에 없어도 옵션에 남겨 선택이 조용히 풀리지 않게 한다.
export function columnFilterOptionsHtml({ key, label }, rows, active) {
  const counts = new Map();
  for (const row of rows) {
    const v = columnFilterValue(row, key);
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  if (active && !counts.has(active)) counts.set(active, 0);
  const vals = [...counts.keys()].sort((a, b) =>
    (a === "__none__" ? 1 : 0) - (b === "__none__" ? 1 : 0));
  const opt = (v, text) =>
    `<option value="${esc(v)}" ${active === v ? "selected" : ""}>${esc(text)}</option>`;
  return opt("", `${label} 전체`) + vals.map((v) => opt(v,
    `${label}·${v === "__none__" ? "(없음)" : v} (${counts.get(v)})`)).join("");
}

// 정렬 컬럼 머리: 클릭 순환 버튼 + 활성 화살표·aria-sort (노트·지출 목록과 같은 모양)
export function columnSortHeadHtml({ key, label }, sort, attr) {
  const active = sort?.key === key;
  const arrow = active ? (sort.dir === "asc" ? " ↑" : " ↓") : "";
  const next = !active ? "오름차순" : sort.dir === "asc" ? "내림차순" : "정렬 해제";
  return `<th class="exp-sort-th" ${active ? `aria-sort="${sort.dir === "asc" ? "ascending" : "descending"}"` : ""}>
    <button type="button" class="note-sort-btn exp-sort-btn ${active ? "active" : ""}"
      ${attr}="${esc(key)}" title="${esc(label)} 기준 ${next}">${esc(label)}${arrow}</button></th>`;
}

// 목록 위 컨트롤 행: 필터 선택은 전 너비, 정렬 선택은 모바일 전용(PC는 컬럼 머리 정렬).
// filterAttr/sortSelectAttr는 화면별 data 속성 이름 (예: data-holding-filter).
export function listControlsHtml({
  filterColumns = [], sortColumns = [], filters = {}, sort = { key: null, dir: "asc" },
  rows = [], filterAttr, sortSelectAttr, defaultSortLabel, ariaLabel,
}) {
  const sortValue = sort?.key ? `${sort.key}:${sort.dir}` : "";
  return `<div class="list-controls" aria-label="${esc(ariaLabel)}">
    ${filterColumns.map((col) => `<select class="${filters[col.key] ? "active" : ""}"
      ${filterAttr}="${esc(col.key)}" aria-label="${esc(col.label)} 필터">${columnFilterOptionsHtml(col, rows, filters[col.key])}</select>`).join("")}
    <span class="list-sort-select"><select class="${sortValue ? "active" : ""}" ${sortSelectAttr} aria-label="정렬">
      <option value="" ${!sortValue ? "selected" : ""}>정렬·${esc(defaultSortLabel)}</option>
      ${sortColumns.flatMap(({ key, label }) => ["asc", "desc"].map((dir) =>
        `<option value="${esc(key)}:${dir}" ${sortValue === `${key}:${dir}` ? "selected" : ""}>정렬·${esc(label)} ${dir === "asc" ? "오름차순" : "내림차순"}</option>`)).join("")}
    </select></span>
  </div>`;
}

// 컨트롤 행 스켈레톤: 실제 배치(필터 2개 + 모바일 정렬 한 줄)와 같은 자리
export const listControlsSkeletonHtml = () =>
  `<div class="list-controls list-controls-skel" aria-hidden="true">
    <div class="skel skel-input" style="width:150px"></div>
    <div class="skel skel-input" style="width:150px"></div>
    <div class="skel skel-input list-sort-select" style="width:auto"></div>
  </div>`;

// 목록 컨트롤 행 이벤트 바인딩 (listControlsHtml과 짝)
export function bindListControls(root, { filterAttr, sortSelectAttr, onFilter, onSort } = {}) {
  if (!root) return;
  if (filterAttr && onFilter) {
    root.querySelectorAll(`[${filterAttr}]`).forEach((sel) =>
      sel.addEventListener("change", () => onFilter(sel.getAttribute(filterAttr), sel.value)));
  }
  if (sortSelectAttr && onSort) {
    root.querySelector(`[${sortSelectAttr}]`)?.addEventListener("change", (e) => {
      const val = e.target.value;
      if (!val) { onSort({ key: null, dir: "asc" }); return; }
      const [key, dir] = val.split(":");
      onSort({ key, dir: dir === "desc" ? "desc" : "asc" });
    });
  }
}

// 카드 실적 MD 내보내기 버튼 (홈·지출 카드 우상단 공용)
export const cardPerfExportButton = () =>
  `<button type="button" class="btn card-perf-export-btn" data-card-perf-export aria-label="카드 실적 내역을 MD 파일로 내보내기">MD 내보내기</button>`;
