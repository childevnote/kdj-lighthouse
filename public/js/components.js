// 공통 UI 컴포넌트 — 새 UI는 여기 있는 것부터 쓰고, 없으면 여기에 추가해서 쓴다.
// 모바일 너비 규칙(min-width:0, 말줄임, 화면 너비 안에 들어가기)은 컴포넌트 CSS에 내장돼 있다.
// 규칙 정본: repo 루트 UI_RULES.md
import { esc } from "./core.js";

// 기존 ui.js 컴포넌트도 여기서 한 번에 가져다 쓸 수 있게 재노출
export {
  card, statCard, skeletonRows, skeletonHtml,
  openGenericModal, closeGenericModal, openInfoModal, closeInfoModal,
  showAlert, showConfirm, showPrompt,
} from "./ui.js";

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

// 진행 바 (예산·실적·목표 게이지 공용)
export function progressBar(ratio, { fillCls = "", trackCls = "" } = {}) {
  const pct = Math.min(Math.max(ratio || 0, 0), 1) * 100;
  return `<div class="budget-track ${trackCls}"><div class="budget-fill ${fillCls}" style="transform:scaleX(${(pct / 100).toFixed(4)})"></div></div>`;
}

// stat 블록: 라벨 / 큰 숫자 / 설명 / (선택) 진행 바 — 같은 행 카드끼리 구조 대칭 유지
export function statBlock({ label, value, sub = "", valueCls = "", bar = null }) {
  return `<div class="stat-block">
    <div class="stat-label">${esc(label)}</div>
    <div class="stat-value ${valueCls}">${value}</div>
    ${sub ? `<div class="stat-sub">${sub}</div>` : ""}
    ${bar == null ? "" : progressBar(bar.ratio, bar)}
  </div>`;
}

// 탭(seg) — tabs: [{ id, label }], activeId, dataAttr: 버튼에 붙일 data-* 이름
export function segTabs(tabs, activeId, { dataAttr = "tab", id = "", label = "", mini = true, cls = "" } = {}) {
  return `<div class="seg${mini ? " seg-mini" : ""}${cls ? " " + cls : ""}" ${id ? `id="${id}"` : ""} role="tablist" ${label ? `aria-label="${esc(label)}"` : ""}>
    ${tabs.map((t) =>
      `<button type="button" role="tab" aria-selected="${t.id === activeId}" data-${dataAttr}="${esc(t.id)}" class="${t.id === activeId ? "active" : ""}">${esc(t.label)}</button>`).join("")}
  </div>`;
}

// 필터 라디오 칩 — 둥근 칩, 선택된 건 검정 배경+흰 글자, 개수 숫자 함께 표시.
// 화면 전환용 segTabs와 구분: 목록을 거르는 필터는 이걸 쓴다.
// items: [{ id, label, count }], name: 라디오 그룹 이름 (change 이벤트로 받는다)
export function filterChips(items, activeId, { name, label = "" } = {}) {
  return `<div class="filter-chips" role="radiogroup" ${label ? `aria-label="${esc(label)}"` : ""}>
    ${items.map((t) => `<label class="filter-chip ${t.id === activeId ? "active" : ""}">
      <input type="radio" name="${esc(name)}" value="${esc(t.id)}" ${t.id === activeId ? "checked" : ""}>
      ${esc(t.label)}${t.count != null ? `<span class="filter-chip-count">${Number(t.count).toLocaleString("ko-KR")}</span>` : ""}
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
