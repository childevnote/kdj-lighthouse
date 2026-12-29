// 노트 7종 (브리핑 · 매일묵상 · 설교노트 · 이력서 · 업무일지 · 프로젝트 · 메일정리) + 전역 노트 검색
// 모든 내부 셀렉터를 뷰 요소(el)와 data-role로 스코핑해 숨겨진 다른 노트 섹션과의 충돌 원천 차단
import {
  $, $$, api, apiWrite, esc, num, todayIso, ROUTES,
  bindSearchInput, cleanSnippet, getCurrentView, navigateTo, showView, goToTabView,
  PAGE_SIZE, pagerHtml, bindPager, pageFromUrl, setPageUrl, clampPage, listCountHtml,
  setLeaveGuard, loadSettings, updateSettingsCache,
  friendlyErrorMessage,
} from "../core.js";
import { skeletonNoteDoc, showAlert, showConfirm, openGenericModal, closeGenericModal } from "../ui.js";
import { renderMarkdown, bindToggleState } from "../markdown.js";
import { hydrateRich, scrollToBlockAnchor } from "../rich.js";
import { segTabs, filterChips, pageHead } from "../components.js";
import { NOTE_CONFIG, noteState, initGlobalNotesSearch } from "../route-state.js";
import { buildExportContent, exportFilename, downloadTextFile } from "../note-export.js";
export { NOTE_CONFIG, noteState, initGlobalNotesSearch };

// 날짜 컬럼을 두지 않는 메뉴 (등록날짜·수정날짜와 중복, 2026-12-28).
// 메일·메모(기타)와 성능 기록은 범위 밖이라 날짜 컬럼 유지.
const NOTE_NO_DATE_KINDS = new Set(["briefing", "qt", "sermon", "resume", "project", "worklog"]);

// 일일 업무 일지 노트에만 편집기 위에 회사 일정 캘린더를 얹는다 (2026-12-28)
const WORKLOG_CAL_NOTE_ID = 252;

// 편집기(148KB)는 노트 상세 진입 시에만 동적 로드한다 (초기 번들에서 분리).
// 목록 진입 시 프리페치해 상세 전환 체감 지연을 없앤다.
let editorModulePromise = null;
export function prefetchEditor() {
  editorModulePromise ??= import("../editor.js");
  return editorModulePromise;
}

// 동기화 블록 정본: settings.sync_blocks { id: 본문 }
let syncBlocksCache = null;
async function loadSyncBlocks() {
  if (syncBlocksCache) return syncBlocksCache;
  try {
    const settings = await loadSettings();
    syncBlocksCache = settings?.sync_blocks || {};
  } catch { syncBlocksCache = {}; }
  return syncBlocksCache;
}
async function saveSyncBlock(id, content) {
  const all = { ...(await loadSyncBlocks()), [id]: content };
  syncBlocksCache = all;
  updateSettingsCache({ sync_blocks: all });
  await apiWrite("/api/settings/sync_blocks", "PUT", { value: all }, { silent: true });
}
async function searchNotesForLink(query) {
  const q = String(query || "").trim();
  if (!q) {
    const kinds = ["briefing", "qt", "project", "worklog"];
    const lists = await Promise.all(kinds.map((kind) =>
      api(`/api/notes?kind=${kind}&per_page=4&page=1`).catch(() => ({ notes: [] }))));
    return lists.flatMap((d) => d.notes || [])
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
      .slice(0, 8)
      .map((n) => ({ id: n.id, title: n.title,
        hint: NOTE_CONFIG[n.kind]?.label || n.kind || "" }));
  }
  const d = await api(`/api/search?q=${encodeURIComponent(q)}&per_page=8&page=1`);
  return (d.results || []).filter((n) => n.type !== "expense").map((n) => ({
    id: n.id, title: n.title, hint: NOTE_CONFIG[n.kind]?.label || n.kind || "",
  }));
}

const SERMON_CATEGORIES = {
  "주일설교": "red", "새벽기도회": "yellow", "수련회": "blue", "일일묵상": "default",
  "제자훈련": "orange", "깊은뜻": "green", "와낫프": "gray",
};
// 업무 일지 종류 pill 색 (노션 시절 분류)
const WORKLOG_TAG_COLORS = {
  "회의": "blue", "업무": "green", "공부": "purple", "환경": "orange",
  "신입교육": "pink", "과제": "yellow", "개발로그": "brown", "총괄표": "red",
};

// 필터·정렬·검색·페이지를 URL에 남겨 새로고침해도 같은 목록으로 돌아온다.
// 히스토리 push는 하지 않고 현재 항목만 replace한다 (뒤로가기 단계 오염 방지).
const NOTE_URL_KEYS = ["q", "page", "sort", "dir", "month", "date_state", "group",
  "category", "preacher", "passage", "mail_state", "tag", "tags"];
function hydrateNoteUrl(kind, st) {
  if (st.urlHydrated) return;
  st.urlHydrated = true;
  const params = new URLSearchParams(location.search);
  st.query = params.get("q") || "";
  st.page = pageFromUrl();
  const sort = params.get("sort");
  if (sort) { st.sort = sort; st.sortDir = params.get("dir") === "asc" ? "asc" : "desc"; }
  st.month = params.get("month") || "";
  st.dateState = ""; // 날짜 유무 폼 제거 (2026-12-23) — 옛 URL 값은 무시한다
  st.group = params.get("group") || "전체";
  st.category = params.get("category") || "전체";
  st.preacher = params.get("preacher") || "";
  st.passage = kind === "sermon" ? (params.get("passage") || "") : ""; // 묵상 본문 필터 제거 (2026-12-23) — 옛 URL 값은 무시한다
  st.mailState = ""; // 메일 상태 칩 제거 (2026-12-23) — 옛 URL 값은 무시한다
  st.customFilters = {};
  for (const [k, v] of params.entries())
    if (k.startsWith("cf_") && v) st.customFilters[k.slice(3)] = v;
  st.selectedTags = [...new Set([
    ...params.getAll("tag"), ...(params.get("tags") || "").split(","),
  ].map((v) => v.trim()).filter(Boolean))];
  st.tag = st.selectedTags[0] || "전체";
  // 업무 종류는 컬럼 선택 필터(단일)로 바뀌어 옛 다중선택 URL은 첫 값만 남긴다
  if (kind === "worklog") st.selectedTags = st.selectedTags.slice(0, 1);
  // 정렬 폼 제거: 컬럼 머리 클릭으로 가능한 정렬만 남긴다 (업무 종류·메일 건수 등 제외)
  if (st.sort && !["title", "date", "created", "updated", "body_len"].includes(st.sort)
      && !st.sort.startsWith("col:"))
    st.sort = null;
  if (NOTE_NO_DATE_KINDS.has(kind) && st.sort === "date") st.sort = null; // 날짜 컬럼 제거 메뉴 — 옛 URL 정렬 무시
}
function syncNoteUrl(kind, st) {
  if (st.mode !== "list") return;
  const url = new URL(location.href);
  for (const k of NOTE_URL_KEYS) url.searchParams.delete(k);
  for (const k of [...url.searchParams.keys()])
    if (k.startsWith("cf_")) url.searchParams.delete(k);
  if (st.query) url.searchParams.set("q", st.query);
  if ((st.page || 1) > 1) url.searchParams.set("page", st.page);
  if (st.sort) { url.searchParams.set("sort", st.sort); url.searchParams.set("dir", st.sortDir); }
  if (st.month) url.searchParams.set("month", st.month);
  if (kind === "project" && st.group !== "전체") url.searchParams.set("group", st.group);
  if (kind === "sermon" && st.category !== "전체") url.searchParams.set("category", st.category);
  if (kind === "sermon" && st.preacher) url.searchParams.set("preacher", st.preacher);
  if (kind === "sermon" && st.passage) url.searchParams.set("passage", st.passage);
  if (kind === "worklog") for (const t of st.selectedTags) url.searchParams.append("tag", t);
  for (const [cid, v] of Object.entries(st.customFilters || {}))
    if (v) url.searchParams.set("cf_" + cid, v);
  history.replaceState(history.state, "", url.pathname + url.search);
}
function resetNotePage(kind, st) {
  st.selected.clear();
  st.page = 1;
  syncNoteUrl(kind, st);
}

function noteMeta(n) {
  try { return n.meta ? (typeof n.meta === "string" ? JSON.parse(n.meta) : n.meta) : {}; }
  catch { return {}; }
}

// 사용자/시스템 컬럼 값: 시스템은 metaPath, 사용자 컬럼은 meta.custom_columns[id]
const NOTE_BADGE_COLORS = ["blue", "green", "purple", "orange", "pink", "yellow", "teal", "indigo"];
function noteBadgeColor(text) {
  let h = 0;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return NOTE_BADGE_COLORS[h % NOTE_BADGE_COLORS.length];
}
function filterBadgeList(raw) {
  const arr = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const t = String(item ?? "").trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}
function filterBadgesHtml(col, badges, { noteId = null, detail = false, readOnly = false } = {}) {
  const scopeAttr = detail
    ? `data-detail-badge-remove data-column-id="${esc(col.id)}"`
    : `data-badge-remove data-note-id="${noteId}" data-column-id="${esc(col.id)}"`;
  const addAttr = detail
    ? `data-detail-badge-add data-column-id="${esc(col.id)}" data-column-label="${esc(col.label)}"`
    : `data-badge-add data-note-id="${noteId}" data-column-id="${esc(col.id)}" data-column-label="${esc(col.label)}"`;
  const pills = badges.map((val) => `<span class="badge tag-${noteBadgeColor(val)} note-col-badge">`
    + `<span class="note-col-badge-text">${esc(val)}</span>`
    + (readOnly ? "" : `<button type="button" class="note-badge-del" ${scopeAttr} data-badge-value="${esc(val)}" aria-label="${esc(val)} 삭제" title="삭제">×</button>`)
    + `</span>`).join("");
  if (readOnly) return pills || "—";
  const addBtn = `<button type="button" class="note-badge-add${detail ? " note-badge-add--detail" : ""}" ${addAttr} aria-label="${esc(col.label)} 배지 추가" title="배지 추가">${detail ? "+ 추가" : "+"}</button>`;
  return pills + addBtn;
}
function metaValueByPath(n, path) {
  if (!path) return null;
  return path.split(".").reduce((o, k) => o?.[k], noteMeta(n)) ?? null;
}
function columnValue(col, n) {
  if (col.system) return metaValueByPath(n, col.metaPath);
  return noteMeta(n).custom_columns?.[col.id] ?? null;
}
function fmtPerfMetric(val, unit) {
  if (val == null || val === "") return "";
  const n = Number(val);
  if (!Number.isFinite(n)) return "";
  return unit === "bytes" ? `${(n / 1024).toFixed(1)}KB` : `${Math.round(n)}ms`;
}
function columnCellHtml(col, n, readOnly = false) {
  const v = columnValue(col, n);
  if (col.system) {
    if (col.format === "pct") {
      const pct = col.pctPath ? metaValueByPath(n, col.pctPath) : null;
      const valText = col.pctPath ? fmtPerfMetric(v, col.unit) : "";
      const rawPct = col.pctPath ? pct : v;
      const hasPct = rawPct != null && rawPct !== "" && Number.isFinite(Number(rawPct));
      if (!valText && !hasPct) return `<div class="note-col-custom muted">—</div>`;
      const pctNum = hasPct ? Number(rawPct) : null;
      const cls = pctNum > 0 ? "note-pct-pos" : pctNum < 0 ? "note-pct-neg" : "muted";
      const pctHtml = hasPct
        ? `<span class="${cls}">(${pctNum > 0 ? "+" : ""}${pctNum.toFixed(1)}%)</span>`
        : "";
      const body = valText
        ? `<span class="note-perf-val">${esc(valText)}</span>${pctHtml ? ` ${pctHtml}` : ""}`
        : pctHtml;
      return `<div class="note-col-custom note-perf-cell">${body}</div>`;
    }
    if (v == null || v === "") return `<div class="note-col-custom muted">—</div>`;
    const tag = v === "정상" ? "tag-green" : v === "관찰" ? "tag-blue" : v === "주의" ? "tag-orange" : v === "이상" ? "tag-red" : "tag-gray";
    return `<div class="note-col-custom"><span class="badge ${tag}">${esc(v)}</span></div>`;
  }
  if (col.mode === "filter") {
    const badges = filterBadgeList(v);
    return `<div class="note-col-custom note-badge-cell" data-badge-cell>${filterBadgesHtml(col, badges, { noteId: n.id, readOnly })}</div>`;
  }
  if (readOnly)
    return `<div class="note-col-custom">${v == null || v === "" ? "—" : esc(v)}</div>`;
  return `<div class="note-col-custom"><input type="text" class="note-custom-input"
    data-custom-value data-note-id="${n.id}" data-column-id="${esc(col.id)}"
    value="${esc(v ?? "")}" placeholder="—" maxlength="100"
    aria-label="${esc(col.label)} 값"></div>`;
}
const noteGridStyle = (kind, st) => {
  const cols = st.columns || [];
  const noDate = NOTE_NO_DATE_KINDS.has(kind);
  if (!cols.length && kind !== "project" && kind !== "admindoc" && !noDate) return "";
  const isAdminDoc = kind === "admindoc";
  const parts = ["64px"];
  if (!isAdminDoc) parts.push("minmax(160px, 1fr)");
  if (kind === "project") parts.push("132px");
  let colMinW = 0;
  for (const c of cols) {
    const w = c.format === "pct" || (c.mode === "filter" && !c.system) ? 156 : 132;
    parts.push(`${w}px`);
    colMinW += w;
  }
  if (!noDate) parts.push("92px");
  parts.push("92px", "92px", "76px");
  const minW = 64 + (isAdminDoc ? 0 : 160) + (kind === "project" ? 132 : 0) + colMinW + 92 * (noDate ? 2 : 3) + 76
    + (parts.length - 1) * 10;
  return ` style="--note-grid:${parts.join(" ")};--note-minw:${minW}px"`;
};

// meta.종류는 JSON 배열 문자열('["업무","환경"]') — 배열/문자열 모두 허용
function noteTags(n) {
  const v = noteMeta(n)["종류"];
  if (Array.isArray(v)) return v.filter(Boolean);
  if (typeof v === "string" && v.trim()) {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed.filter(Boolean);
    } catch { /* 배열 문자열이 아니면 단일 값으로 취급 */ }
    return [v.trim()];
  }
  return [];
}
// 등록/수정 날짜: UTC 저장값을 KST 날짜로. 등록은 노션 시절 meta 생성 일시가 있으면 그걸 우선
function kstDate(v) {
  if (!v) return "—";
  const iso = String(v).includes("T") ? String(v) : String(v).replace(" ", "T") + "Z";
  const d = new Date(iso);
  if (isNaN(d)) return String(v).slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(d);
}
const noteCreated = (n) => kstDate(noteMeta(n).notion_created || noteMeta(n)["생성 일시"] || n.created_at);
const noteUpdated = (n) => kstDate(n.updated_at); // DB 수정일시는 노션 원본으로 보정됨

const worklogTagPills = (n) => noteTags(n)
  .map((t) => `<span class="badge tag-${WORKLOG_TAG_COLORS[t] || "gray"}">${esc(t)}</span>`)
  .join(" ");

function noteBadges(kind, n, st = null) {
  const m = noteMeta(n);
  const out = [];
  if (kind === "qt" && m.passage) out.push(`<span class="badge tag-green">${esc(m.passage)}</span>`);
  if (kind === "mail") {
    if (m["신규"] != null) out.push(`<span class="badge tag-blue">신규 ${esc(m["신규"])}</span>`);
    if (m["읽음 처리"] != null) out.push(`<span class="badge tag-green">읽음 ${esc(m["읽음 처리"])}</span>`);
    if (m["검토 필요"]) out.push(`<span class="badge tag-orange">검토 ${esc(m["검토 필요"])}</span>`);
    if (m["삭제 처리"]) out.push(`<span class="badge tag-red">삭제 ${esc(m["삭제 처리"])}</span>`);
  }
  if (kind === "sermon") {
    if (m.category) out.push(`<span class="badge tag-${SERMON_CATEGORIES[m.category] || "default"}">${esc(m.category)}</span>`);
    if (m.preacher) out.push(`<span class="badge tag-blue">${esc(m.preacher)}</span>`);
    for (const p of m.passage || []) out.push(`<span class="badge tag-purple">${esc(p)}</span>`);
  }
  return out.join(" ");
}

// 수동 고정: 전 노트 종류 공통. 고정 문서는 검색조건 위 카드로 분리하고
// 목록·건수·facet에서는 제외한다 (서버 pinned_notes).
const pinCountKey = (kind) => "kdj-note-pinned-count:" + kind;
function cachedPinnedCount(kind) {
  try {
    const v = localStorage.getItem(pinCountKey(kind));
    if (v != null) return Math.max(0, Math.min(20, Number(v) || 0));
  } catch { /* 저장소 불가 시 기본값 */ }
  return kind === "worklog" ? 1 : 0; // 기존 일일 업무 일지 승계분
}
function rememberPinnedCount(kind, count) {
  try { localStorage.setItem(pinCountKey(kind), String(count)); } catch { /* 무시 */ }
}
const pinnedSkeletonHtml = (kind, count = cachedPinnedCount(kind)) =>
  Array.from({ length: count }, () =>
    `<div class="card note-pinned-card note-pinned-skel" aria-hidden="true">
      <div class="skel skel-line" style="width:180px;height:16px"></div>
      <div class="skel skel-line" style="width:90px;height:13px"></div></div>`).join("");
const pinIconHtml = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6l1 7 3 3H5l3-3 1-7Z"/><path d="M12 13v8"/></svg>`;
const notePinButtonHtml = (n, kind = "") => `<button type="button" class="note-pin-btn" data-pin-note="${n.id}"
    aria-label="${kind === "admindoc" ? "성능 기록 고정" : esc(n.title) + " 고정"}" title="고정">${pinIconHtml}</button>`;

const noteCheckHtml = (n, seq, st, kind = "") => kind === "admindoc"
  ? `<span class="note-check note-check--readonly"><span class="note-seq">${seq}</span>${notePinButtonHtml(n, kind)}</span>`
  : `
      <label class="note-check" title="선택">
        <input type="checkbox" data-note-check="${n.id}" ${st.selected.has(n.id) ? "checked" : ""}>
        <span class="note-seq">${seq}</span>
      </label>`;

const projectGroupOf = (n) => noteMeta(n).root || "기타";
function noteItemHtml(kind, n, seq, st) {
  const badges = noteBadges(kind, n, st);
  const isAdminDoc = kind === "admindoc";
  return `
    <div class="note-item ${isAdminDoc ? "note-item--admindoc " : ""}${kind === "project" ? "note-item--project " : ""}${NOTE_NO_DATE_KINDS.has(kind) ? "note-item--nodate " : ""}${st.selected.has(n.id) ? "selected" : ""}" data-note="${n.id}"${noteGridStyle(kind, st)}>
      ${noteCheckHtml(n, seq, st, kind)}
      ${isAdminDoc ? "" : `<div class="event-main">
        <div class="note-title-row"><div class="event-title">${esc(n.title)}</div>${notePinButtonHtml(n, kind)}</div>
        ${badges ? `<div class="note-badges">${badges}</div>` : ""}
        ${n.snippet ? `<div class="search-snippet">${esc(cleanSnippet(n.snippet))}</div>` : ""}
      </div>`}
      ${kind === "project" ? `<div class="note-col-kind"><span class="badge tag-gray">${esc(projectGroupOf(n))}</span></div>` : ""}
      ${(st.columns || []).map((c) => columnCellHtml(c, n, isAdminDoc)).join("")}
      ${NOTE_NO_DATE_KINDS.has(kind) ? "" : `<div class="note-col-date col-note-date">${n.date ? esc(n.date) : "—"}</div>`}
      <div class="note-col-date col-created">${noteCreated(n)}</div>
      <div class="note-col-date col-updated">${noteUpdated(n)}</div>
      <div class="note-col-len">${num(n.body_len, 0)}자</div>
    </div>`;
}

// 목록 컬럼 정의 + 정렬 헤더 (컬럼명 클릭 = 정렬, 다시 클릭 = 방향 토글)
const NOTE_COLUMNS = [
  { key: "title", label: "제목" },
  { key: "date", label: "날짜", cls: "col-note-date" },
  { key: "created", label: "등록날짜", cls: "col-created" },
  { key: "updated", label: "수정날짜", cls: "col-updated" },
  { key: "body_len", label: "본문 길이", cls: "note-col-len" },
];
// 업무 목록은 날짜 컬럼을 두지 않는다 (등록날짜·수정날짜와 중복, 2026-12-28)
const WORKLOG_COLUMNS = [
  { key: "title", label: "제목" },
  { key: "tag", label: "종류", filter: true },
  { key: "created", label: "등록날짜", cls: "col-date-meta" },
  { key: "updated", label: "수정날짜", cls: "col-date-meta" },
  { key: "body_len", label: "본문 길이", cls: "note-table-len" },
];
function sortHeadHtml(st, col) {
  const active = st.sort === col.key;
  const arrow = active ? (st.sortDir === "asc" ? " ↑" : " ↓") : "";
  return `<button type="button" class="note-sort-btn ${active ? "active" : ""}"
    data-sort="${esc(col.key)}" title="${esc(col.title || `${col.label} 기준 정렬`)}">${esc(col.label)}${arrow}</button>`;
}
// 종류 컬럼 머리 선택 필터: 전체+값별 건수 (지출 목록 헤더 필터와 같은 방식)
function kindFilterHeadHtml({ attr, options, current, total }) {
  const opt = (v, text) =>
    `<option value="${esc(v)}" ${String(current) === String(v) ? "selected" : ""}>${esc(text)}</option>`;
  const active = current && current !== "전체";
  return `<select class="note-col-filter ${active ? "active" : ""}" ${attr}
    aria-label="종류 필터">${opt("전체", `종류·전체${total != null ? ` (${num(total, 0)})` : ""}`)}${
    options.map((o) => opt(o.value, `종류·${o.label} (${num(o.count, 0)})`)).join("")}</select>`;
}
function projectGroupOptions(st) {
  const order = ["synq", "mate", "royaldd", "NAELM", "기타"];
  return [...(st.groups || [])]
    .sort((a, b) => (order.indexOf(a.root) + 99 * (order.indexOf(a.root) < 0))
      - (order.indexOf(b.root) + 99 * (order.indexOf(b.root) < 0)))
    .map((g) => ({ value: g.root, label: g.root, count: g.c }));
}
function customColumnHeadHtml(st, col, { readOnly = false } = {}) {
  let inner;
  if (col.mode === "filter") {
    const facets = st.columnFacets?.[col.id] || [];
    const current = st.customFilters?.[col.id] || "";
    const opt = (v, text) =>
      `<option value="${esc(v)}" ${String(current) === String(v) ? "selected" : ""}>${esc(text)}</option>`;
    inner = `<select class="note-col-filter ${current ? "active" : ""}" data-custom-filter="${esc(col.id)}"
      aria-label="${esc(col.label)} 필터">${opt("", `${col.label}·전체`)}${
      facets.map((f) => opt(f.value,
        `${col.label}·${f.value === "__none__" ? "없음" : f.value} (${num(f.c, 0)})`)).join("")}</select>`;
  } else {
    inner = sortHeadHtml(st, { key: "col:" + col.id, label: col.label, ...(col.pctPath ? { title: `${col.label} 기록값 기준 정렬` } : {}) });
  }
  if (col.system || readOnly) return inner;
  return `<div class="note-col-head-wrap">${inner}<button type="button" class="note-col-del-btn"
    data-header-delete-col="${esc(col.id)}" title="${esc(col.label)} 컬럼 삭제"
    aria-label="${esc(col.label)} 컬럼 삭제">×</button></div>`;
}
const noteListHeadHtml = (kind, st) => `
  <div class="note-list-head ${kind === "admindoc" ? "note-list-head--admindoc " : ""}${kind === "project" ? "note-list-head--project " : ""}${NOTE_NO_DATE_KINDS.has(kind) ? "note-list-head--nodate" : ""}"${noteGridStyle(kind, st)}>
    <span></span>
    ${kind === "admindoc" ? "" : `<span>${sortHeadHtml(st, NOTE_COLUMNS[0])}</span>`}
    ${kind === "project" ? `<span class="note-col-kind">${kindFilterHeadHtml({
      attr: "data-note-group-filter", options: projectGroupOptions(st),
      current: st.group, total: (st.groups || []).reduce((a, g) => a + g.c, 0) || st.totalAll,
    })}</span>` : ""}
    ${(st.columns || []).map((c) => `<span class="note-col-custom">${customColumnHeadHtml(st, c, { readOnly: kind === "admindoc" })}</span>`).join("")}
    ${NOTE_COLUMNS.slice(1).filter((c) => c.key !== "date" || !NOTE_NO_DATE_KINDS.has(kind)).map((c) => `<span class="${c.cls || ""}">${sortHeadHtml(st, c)}</span>`).join("")}
  </div>`;

// 선택 도구바: 하나라도 선택되면 개수·전체선택·선택 해제·선택삭제 표시
function paintSelBar(kind, el, st, base) {
  const bar = $('[data-role="note-selbar"]', el);
  if (!bar) return;
  if (kind === "admindoc") { st.selected.clear(); bar.innerHTML = ""; return; }
  const count = st.selected.size;
  if (!count) { bar.innerHTML = ""; return; }
  bar.innerHTML = `<div class="note-selbar">
    <span class="note-selbar-count">${num(count, 0)}개 선택</span>
    <button class="btn" data-sel="all">전체선택</button>
    <button class="btn" data-sel="clear">선택 해제</button>
    <span style="flex:1"></span>
    <button class="btn btn-danger" data-sel="delete">선택삭제</button>
  </div>`;
  bar.querySelector('[data-sel="all"]').addEventListener("click", () => {
    base.forEach((n) => st.selected.add(n.id));
    paintNoteList(kind, el, st);
  });
  bar.querySelector('[data-sel="clear"]').addEventListener("click", () => {
    st.selected.clear();
    paintNoteList(kind, el, st);
  });
  bar.querySelector('[data-sel="delete"]').addEventListener("click", async () => {
    const ids = [...st.selected];
    if (!await showConfirm(`${ids.length}개 노트를 삭제할까요?`, { okLabel: "삭제", danger: true })) return;
    // 낙관적 삭제: 목록에서 먼저 빼고, 실패하면 서버 기준으로 다시 불러온다
    const prevList = st.list, prevResults = st.results, prevTotal = st.total;
    if (st.list) st.list = st.list.filter((x) => !st.selected.has(x.id));
    if (st.results) st.results = st.results.filter((x) => !st.selected.has(x.id));
    if (st.total != null) st.total = Math.max(0, st.total - ids.length);
    st.selected.clear();
    paintNoteList(kind, el, st);
    const results = await Promise.allSettled(ids.map((id) =>
      apiWrite(`/api/notes/${id}`, "DELETE", null, { silent: true })));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) {
      showAlert(`${failed}개 삭제에 실패했습니다. 목록을 다시 불러옵니다.`);
      st.list = null; st.results = null; st.resultsQuery = null;
      renderNotes(kind);
    } else {
      st.list = null; st.results = null; st.resultsQuery = null; // 다음 진입 시 최신 목록
    }
  });
}

function paintNoteList(kind, el, st) {
  const box = $('[data-role="note-list"]', el);
  if (!box) return;
  const base = st.results ?? st.list ?? [];
  const searching = st.results != null;
  let html = "";
  // 순번은 전체 기준 (페이지 오프셋 + 표시 순서)
  let seq = ((st.page || 1) - 1) * PAGE_SIZE;
  const nextSeq = () => ++seq;
  const hasFilter = searching || st.month || st.preacher || (kind === "sermon" && st.passage)
    || Object.values(st.customFilters || {}).some(Boolean)
    || st.selectedTags.length
    || (kind === "project" && st.group !== "전체")
    || (kind === "sermon" && st.category !== "전체");
  const empty = `<p class="empty">${hasFilter ? "조건에 맞는 항목이 없습니다" : "항목이 없습니다"}</p>`;
  if (kind === "worklog") {
    // 업무만 노션 표 보기처럼 표로 (다른 노트 메뉴는 리스트 + 컬럼 헤더)
    const rows = base.map((n) => {
      const pills = worklogTagPills(n);
      return `<tr class="clickable ${st.selected.has(n.id) ? "selected" : ""}" data-note="${n.id}">
        <td class="note-table-check">${noteCheckHtml(n, nextSeq(), st, kind)}</td>
        <td class="note-table-title"><div class="note-title-row"><span>${esc(n.title)}</span>${notePinButtonHtml(n)}</div>${n.snippet ? `<div class="cell-sub search-snippet">${esc(cleanSnippet(n.snippet))}</div>` : ""}</td>
        <td class="note-table-tags">${pills || "—"}</td>
        ${(st.columns || []).map((c) => `<td class="note-col-custom">${columnCellHtml(c, n)}</td>`).join("")}
        <td class="note-table-date col-date-meta">${noteCreated(n)}</td>
        <td class="note-table-date col-date-meta">${noteUpdated(n)}</td>
        <td class="note-table-len">${num(n.body_len, 0)}자</td>
      </tr>`;
    }).join("");
    html = rows
      ? `<div class="table-wrap note-table-wrap"><table class="note-table">
          <thead><tr><th class="note-table-check"></th>${WORKLOG_COLUMNS.slice(0, 2).map((c) =>
            `<th class="${c.cls || ""}">${c.filter ? kindFilterHeadHtml({
              attr: "data-note-tag-filter",
              options: (st.tags || []).map((t) => ({ value: t.tag, label: t.tag, count: t.c })),
              current: st.selectedTags[0] || "전체", total: st.totalAll,
            }) : sortHeadHtml(st, c)}</th>`).join("")}${(st.columns || []).map((c) =>
            `<th class="note-col-custom">${customColumnHeadHtml(st, c, { readOnly: kind === "admindoc" })}</th>`).join("")}${WORKLOG_COLUMNS.slice(2).map((c) =>
            `<th class="${c.cls || ""}">${sortHeadHtml(st, c)}</th>`).join("")}</tr></thead>
          <tbody>${rows}</tbody></table></div>`
      : `<div class="card"><p class="empty">${hasFilter ? "조건에 맞는 항목이 없습니다" : "항목이 없습니다"}</p></div>`;
  } else {
    html = `<div class="card note-list-card ${(st.columns || []).length ? "has-custom-cols" : ""}">${noteListHeadHtml(kind, st)}<div class="event-list">${
      base.map((n) => noteItemHtml(kind, n, nextSeq(), st)).join("") || empty}</div></div>`;
  }
  const countLabel = searching ? "검색 결과"
    : kind === "project" && st.group !== "전체" ? st.group : "";
  // 업무는 총 개수 표시 없음 (종류 칩 숫자로 충분) — 다른 메뉴는 유지
  box.innerHTML = `<div data-role="note-selbar"></div>`
    + (kind === "worklog" ? "" : listCountHtml(st.total, { label: countLabel }))
    + html + pagerHtml(st.page || 1, st.total);
  box.classList.toggle("has-selection", st.selected.size > 0);
  paintSelBar(kind, el, st, base);
  bindPager(box, (p) => {
    st.page = clampPage(p, st.total);
    syncNoteUrl(kind, st);
    renderNotes(kind).then(() =>
      $('[data-role="note-list"]', el)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  });
  // 컬럼명 클릭 정렬 순환: 기본 → 오름차순(↑) → 내림차순(↓) → 기본(정렬 해제, 화살표 사라짐)
  $$("[data-sort]", box).forEach((b) => b.addEventListener("click", () => {
    const key = b.dataset.sort;
    if (st.sort !== key) { st.sort = key; st.sortDir = "asc"; }
    else if (st.sortDir === "asc") st.sortDir = "desc";
    else { st.sort = null; st.sortDir = "desc"; }
    st.page = 1;
    syncNoteUrl(kind, st);
    renderNotes(kind);
  }));
  // 종류 컬럼 선택 필터 (프로젝트 그룹·업무 종류 단일선택)
  $("[data-note-group-filter]", box)?.addEventListener("change", (e) => {
    st.group = e.target.value;
    resetNotePage(kind, st);
    renderNotes(kind);
  });
  $("[data-note-tag-filter]", box)?.addEventListener("change", (e) => {
    st.selectedTags = e.target.value === "전체" ? [] : [e.target.value];
    st.tag = st.selectedTags[0] || "전체";
    resetNotePage(kind, st);
    renderNotes(kind);
  });
  $$("[data-custom-filter]", box).forEach((sel) => sel.addEventListener("change", () => {
    if (sel.value) st.customFilters[sel.dataset.customFilter] = sel.value;
    else delete st.customFilters[sel.dataset.customFilter];
    resetNotePage(kind, st);
    renderNotes(kind);
  }));
  $$("[data-header-delete-col]", box).forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    deleteNoteColumn(kind, st, b.dataset.headerDeleteCol);
  }));
  const applyLocalColPatch = (noteId, columnId, res, fallbackVal = undefined) => {
    const note = base.find((n) => n.id === noteId);
    if (!note) return;
    if (res?.version != null) note.version = res.version;
    const m = noteMeta(note);
    m.custom_columns = { ...(m.custom_columns || {}) };
    const nextVal = res && "value" in res ? res.value : fallbackVal;
    const isEmpty = nextVal == null || nextVal === "" || (Array.isArray(nextVal) && !nextVal.length);
    if (isEmpty) delete m.custom_columns[columnId];
    else m.custom_columns[columnId] = nextVal;
    note.meta = m;
  };
  const needsColRefetch = (columnId) =>
    st.sort === `col:${columnId}` || !!st.colFilters?.[columnId];
  const refreshListAfterColWrite = async (columnId) => {
    if (needsColRefetch(columnId)) {
      await fetchNotePage(kind, st, () => el.isConnected && st.mode === "list");
    }
    if (el.isConnected && st.mode === "list") paintNoteList(kind, el, st);
  };
  $$("[data-badge-remove]", box).forEach((b) => b.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const noteId = Number(b.dataset.noteId);
    const columnId = b.dataset.columnId;
    const badgeValue = b.dataset.badgeValue;
    b.disabled = true;
    try {
      const res = await apiWrite(`/api/notes/${noteId}/column`, "PATCH",
        { column_id: columnId, action: "remove", value: badgeValue }, { silent: true });
      applyLocalColPatch(noteId, columnId, res);
      await refreshListAfterColWrite(columnId);
    } catch (err) {
      b.disabled = false;
      showAlert("배지 삭제에 실패했습니다: " + friendlyErrorMessage(err));
    }
  }));
  $$("[data-badge-add]", box).forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const noteId = Number(b.dataset.noteId);
    const columnId = b.dataset.columnId;
    const col = (st.columns || []).find((c) => c.id === columnId);
    if (!col) return;
    const note = base.find((n) => n.id === noteId);
    const currentBadges = note ? filterBadgeList(columnValue(col, note)) : [];
    openAddBadgeDialog({
      col,
      currentBadges,
      suggestions: (st.columnFacets?.[columnId] || [])
        .map((f) => f.value).filter((v) => v && v !== "__none__"),
      onAdd: async (value) => {
        const res = await apiWrite(`/api/notes/${noteId}/column`, "PATCH",
          { column_id: columnId, action: "add", value }, { silent: true });
        applyLocalColPatch(noteId, columnId, res);
        await refreshListAfterColWrite(columnId);
      },
    });
  }));
  $$("[data-custom-value]", box).forEach((input) => {
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    });
    input.addEventListener("change", async () => {
      const noteId = Number(input.dataset.noteId);
      const columnId = input.dataset.columnId;
      input.disabled = true;
      try {
        const res = await apiWrite(`/api/notes/${noteId}/column`, "PATCH",
          { column_id: columnId, value: input.value }, { silent: true });
        const t = input.value.trim();
        const fallbackVal = t ? (/^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t) : null;
        applyLocalColPatch(noteId, columnId, res, fallbackVal);
        input.disabled = false;
        if (needsColRefetch(columnId)) {
          await refreshListAfterColWrite(columnId);
        }
      } catch (e) {
        input.disabled = false;
        showAlert("컬럼 값 저장에 실패했습니다: " + friendlyErrorMessage(e));
        renderNotes(kind);
      }
    });
  });
  $$("[data-note-check]", box).forEach((cb) => {
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.closest(".note-check")?.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () => {
      const id = Number(cb.dataset.noteCheck);
      if (cb.checked) st.selected.add(id); else st.selected.delete(id);
      cb.closest("[data-note]")?.classList.toggle("selected", cb.checked);
      box.classList.toggle("has-selection", st.selected.size > 0);
      paintSelBar(kind, el, st, base);
    });
  });
  $$("[data-pin-note]", box).forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const note = base.find((n) => n.id === Number(b.dataset.pinNote));
    if (note) toggleNotePin(kind, el, st, note, true);
  }));
  $$("[data-note]", box).forEach((item) =>
    item.addEventListener("click", (e) => {
      if (e.target.closest(".note-check") || e.target.closest("[data-pin-note]")
          || e.target.closest("[data-custom-value]") || e.target.closest("[data-badge-add]")
          || e.target.closest("[data-badge-remove]") || e.target.closest(".note-col-badge")
          || e.target.closest("[data-header-delete-col]")) return;
      st.selectedId = Number(item.dataset.note);
      st.mode = "read";
      st.enteredViaPush = true;
      renderNotes(kind);
    }));
}

async function fetchNotePage(kind, st, isCurrent = null) {
  const params = new URLSearchParams({ kind, per_page: PAGE_SIZE, page: st.page || 1 });
  if (st.query) params.set("q", st.query);
  if (kind === "project" && st.group !== "전체") params.set("group", st.group);
  if (kind === "worklog") for (const t of st.selectedTags) params.append("tag", t);
  if (kind === "sermon" && st.category !== "전체") params.set("category", st.category);
  if (st.month) params.set("month", st.month);
  if (kind === "sermon" && st.preacher) params.set("preacher", st.preacher);
  if (kind === "sermon" && st.passage) params.set("passage", st.passage);
  if (st.sort) { params.set("sort", st.sort); params.set("dir", st.sortDir); }
  for (const [cid, v] of Object.entries(st.customFilters || {}))
    if (v) params.set("cf_" + cid, v);
  const d = await api("/api/notes?" + params);
  if (isCurrent && !isCurrent()) return d; // stale 응답: 최신 검색 상태를 덮지 않는다
  st.list = d.notes;
  st.total = d.total ?? d.notes.length;
  if (d.groups) st.groups = d.groups;
  if (d.tags) st.tags = d.tags;
  if (d.months) st.months = d.months;
  if (d.date_states) st.dateStates = d.date_states;
  if (d.preachers) st.preachers = d.preachers;
  if (d.passages) st.passages = d.passages;
  if (d.mail_states) st.mailStates = d.mail_states;
  if (d.total_all != null) st.totalAll = d.total_all;
  if (d.columns) st.columns = d.columns;
  if (d.column_facets) st.columnFacets = d.column_facets;
  st.pinnedNotes = d.pinned_notes || (d.pinned ? [d.pinned] : []);
  rememberPinnedCount(kind, st.pinnedNotes.length);
  st.results = st.query ? d.notes : null;
  st.resultsQuery = st.query || null;
  return d;
}


// 고정 카드 영역: 검색조건보다 위. 카드 클릭=열기, 「고정 해제」=목록으로 복귀.
function paintPinnedNotes(kind, el, st) {
  const box = $('[data-role="note-pinned"]', el);
  if (!box) return;
  const notes = st.pinnedNotes || [];
  rememberPinnedCount(kind, notes.length);
  box.innerHTML = notes.map((p) => {
    const badges = kind === "worklog" ? worklogTagPills(p) : noteBadges(kind, p, st);
    const label = kind === "admindoc" ? (p.date || "—") : p.title;
    return `<div class="card note-pinned-card" data-pinned-note="${p.id}">
      <span class="badge tag-red">고정</span>
      <button type="button" class="note-pinned-open" data-open-pinned="${p.id}"
        aria-label="${esc(label)} 열기"><span class="note-pinned-title">${esc(label)}</span></button>
      ${badges}
      <span class="note-pinned-meta">${kind === "admindoc" ? "" : esc(NOTE_NO_DATE_KINDS.has(kind) ? noteCreated(p) : (p.date || ""))}${p.body_len != null ? `${kind === "admindoc" ? "" : " · "}${num(p.body_len, 0)}자` : ""}</span>
      <button type="button" class="btn note-unpin-btn" data-unpin-note="${p.id}">고정 해제</button>
    </div>`;
  }).join("");
  const openPinned = (id) => {
    st.selectedId = id;
    st.mode = "read";
    st.enteredViaPush = true;
    renderNotes(kind);
  };
  $$("[data-pinned-note]", box).forEach((card) =>
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-unpin-note]")) return;
      openPinned(Number(card.dataset.pinnedNote));
    }));
  $$("[data-unpin-note]", box).forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const note = (st.pinnedNotes || []).find((n) => n.id === Number(b.dataset.unpinNote));
    if (note) toggleNotePin(kind, el, st, note, false);
  }));
}

// 고정/해제 낙관적 토글: 화면 먼저 바꾸고 서버 저장, 실패하면 되돌린다.
// 성공 뒤에는 현재 페이지·facet을 다시 받아 목록 자리와 건수를 정확히 맞춘다.
async function toggleNotePin(kind, el, st, note, pinned) {
  if (st.pinBusy.has(note.id)) return;
  st.pinBusy.add(note.id);
  const prev = {
    list: st.list, results: st.results, total: st.total, totalAll: st.totalAll,
    pinnedNotes: st.pinnedNotes, page: st.page, selected: new Set(st.selected),
  };
  if (pinned) {
    st.pinnedNotes = [{ ...note, pinned_at: new Date().toISOString() },
      ...(st.pinnedNotes || []).filter((n) => n.id !== note.id)];
    if (st.list) st.list = st.list.filter((n) => n.id !== note.id);
    if (st.results) st.results = st.results.filter((n) => n.id !== note.id);
    if (st.total != null) st.total = Math.max(0, st.total - 1);
    if (st.totalAll != null) st.totalAll = Math.max(0, st.totalAll - 1);
    st.selected.delete(note.id);
    st.page = st.total > 0
      ? Math.min(st.page || 1, Math.ceil(st.total / PAGE_SIZE)) : 1;
  } else {
    st.pinnedNotes = (st.pinnedNotes || []).filter((n) => n.id !== note.id);
  }
  paintPinnedNotes(kind, el, st);
  if (pinned) paintNoteList(kind, el, st);
  const seqAtStart = st.renderSeq;
  const stillList = () => st.mode === "list" && el.isConnected && st.renderSeq === seqAtStart;
  let r;
  try {
    r = await apiWrite(`/api/notes/${note.id}`, "PATCH", { pinned }, { silent: true });
  } catch (e) {
    Object.assign(st, prev);
    if (stillList()) {
      paintPinnedNotes(kind, el, st);
      paintNoteList(kind, el, st);
    }
    showAlert((pinned ? "고정" : "고정 해제") + "에 실패했습니다: " + friendlyErrorMessage(e));
    st.pinBusy.delete(note.id);
    return;
  }
  if (pinned && r?.pinned_at && st.pinnedNotes) {
    const item = st.pinnedNotes.find((n) => n.id === note.id);
    if (item) { item.pinned_at = r.pinned_at; if (r.version != null) item.version = r.version; }
  }
  if (stillList()) {
    try {
      await fetchNotePage(kind, st, stillList);
      if (stillList()) {
        paintPinnedNotes(kind, el, st);
        paintNoteToolbar(kind, el, st);
        paintNoteList(kind, el, st);
      }
    } catch { /* 서버 저장은 됐으므로 낙관적 화면 유지, 다음 진입 때 최신 목록 */ }
  }
  st.pinBusy.delete(note.id);
}


async function deleteNoteColumn(kind, st, colId) {
  if (!await showConfirm("이 컬럼을 삭제할까요? 입력된 값은 문서에 남지만 목록에서 보이지 않습니다.",
    { okLabel: "삭제", danger: true })) return;
  try {
    await apiWrite(`/api/notes/columns/${kind}/${colId}`, "DELETE", null, { silent: true });
    delete st.customFilters[colId];
    if (st.sort === "col:" + colId) st.sort = null;
    if (Array.isArray(st.columns)) st.columns = st.columns.filter((c) => c.id !== colId);
    syncNoteUrl(kind, st);
    closeGenericModal();
    renderNotes(kind);
  } catch (e) { showAlert("컬럼 삭제에 실패했습니다: " + friendlyErrorMessage(e)); }
}

function openAddBadgeDialog({ col, currentBadges = [], suggestions = [], onAdd }) {
  const existingSet = new Set(currentBadges);
  const pickable = [...new Set(suggestions)].filter((v) => !existingSet.has(v));
  openGenericModal({
    title: `${col.label} 배지 추가`,
    saveLabel: "추가",
    bodyHtml: `
      <label class="field"><span>새 배지 (추가 후 수정 불가 · 삭제 후 재추가)</span>
        <input id="nb-value" type="text" maxlength="100" placeholder="예: 진행, 완료, 보류"></label>
      ${pickable.length ? `<div class="field"><span>기존 값에서 선택</span>
        <div class="note-badge-suggest">${pickable.map((v) =>
          `<button type="button" class="badge tag-${noteBadgeColor(v)} note-badge-pick" data-badge-pick="${esc(v)}">${esc(v)}</button>`).join("")}
        </div></div>` : ""}`,
    onOpen: () => {
      const inp = document.querySelector("#nb-value");
      inp?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); document.querySelector("#gm-save")?.click(); }
      });
      $$("[data-badge-pick]").forEach((btn) => btn.addEventListener("click", async () => {
        const val = btn.dataset.badgePick;
        try {
          btn.disabled = true;
          await onAdd(val);
          closeGenericModal({ saved: true });
        } catch (e) {
          btn.disabled = false;
          const msgEl = document.querySelector("#gm-msg");
          if (msgEl) msgEl.textContent = friendlyErrorMessage(e);
        }
      }));
    },
    onSave: async () => {
      const value = document.querySelector("#nb-value")?.value.trim() || "";
      if (!value) throw new Error("추가할 배지 값을 입력해 주세요.");
      if (existingSet.has(value)) throw new Error("이미 추가된 배지입니다.");
      await onAdd(value);
    },
  });
}

// 컬럼 추가: 이름 + 방식(정렬/필터)을 추가 시점에만 정한다. 이후 방식 변경 불가.
function openAddColumnDialog(kind, el, st) {
  const existing = (st.columns || []).filter((c) => !c.system);
  openGenericModal({
    title: "컬럼 추가",
    saveLabel: "추가",
    bodyHtml: `
      <label class="field"><span>컬럼명 (최대 20자)</span>
        <input id="nc-label" type="text" maxlength="20" placeholder="예: 상태, 점수, 담당"></label>
      <div class="field"><span>컬럼 방식 (추가할 때만 정할 수 있습니다)</span>
        <div class="filter-chips note-tag-chips" role="radiogroup" aria-label="컬럼 방식">
          <label class="filter-chip"><input type="radio" name="nc-mode" value="sort" checked> 정렬 (오름·내림)</label>
          <label class="filter-chip"><input type="radio" name="nc-mode" value="filter"> 필터 (다중 배지)</label>
        </div>
        <p class="muted">정렬 컬럼은 머리 클릭으로 오름·내림차순 정렬하고 셀 값을 수정·비울 수 있습니다. 필터 컬럼은 다중 배지로 추가·삭제만 가능하고 머리에서 값별로 거릅니다.</p>
      </div>
      ${existing.length ? `<div class="field"><span>기존 컬럼</span>
        ${existing.map((c) => `<div class="note-col-existing">
          <span>${esc(c.label)} · ${c.mode === "sort" ? "정렬" : "필터"}</span>
          <button type="button" class="btn" data-delete-column="${esc(c.id)}">삭제</button></div>`).join("")}
      </div>` : ""}`,
    onOpen: () => {
      $$("[data-delete-column]").forEach((b) => b.addEventListener("click", () =>
        deleteNoteColumn(kind, st, b.dataset.deleteColumn)));
    },
    onSave: async () => {
      const label = $("#nc-label")?.value.trim() || "";
      const mode = document.querySelector('input[name="nc-mode"]:checked')?.value || "sort";
      if (!label) throw new Error("컬럼명을 입력해 주세요.");
      const r = await apiWrite("/api/notes/columns", "POST", { kind, label, mode }, { silent: true });
      if (r?.columns) st.columns = r.columns;
      renderNotes(kind);
    },
  });
}

// 필터 툴바 + 설교 종류 칩 (고정 토글 뒤 facet 건수 갱신에도 재사용)
function paintNoteToolbar(kind, el, st) {
  const opt = (v, text, cur) =>
    `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${esc(text)}</option>`;
  const selectHtml = (role, label, options, cur, cls = "") => `<label class="note-filter-select ${cls}">
      <span class="note-filter-label">${label}</span><select data-note-filter="${role}" aria-label="${label} 필터"
        class="${cur ? "active" : ""}">${options}</select></label>`;
  // 모바일은 연월·목록추가·추가 1:1:1 행이라 연월 값에 건수를 붙이면 잘린다
  const compactMonth = typeof matchMedia === "function"
    && matchMedia("(max-width: 768px)").matches;
  const monthOpts = opt("", compactMonth ? "전체"
      : `전체${st.totalAll != null ? ` (${num(st.totalAll, 0)}건)` : ""}`, st.month)
    + (st.months || []).map((m) => opt(m.month,
      compactMonth ? m.month : `${m.month} (${num(m.c, 0)}건)`, st.month)).join("")
    + (st.month && !(st.months || []).some((m) => m.month === st.month)
      ? opt(st.month, `${st.month} (0)`, st.month) : "");
  let toolbar = selectHtml("month", "연월", monthOpts, st.month, "note-month-select");
  if (kind === "sermon") {
    const preOpts = opt("", "전체", st.preacher)
      + (st.preachers || []).map((x) => opt(x.preacher,
        `${x.preacher === "__none__" ? "설교자 없음" : x.preacher} (${num(x.c, 0)})`, st.preacher)).join("");
    toolbar += selectHtml("preacher", "설교자", preOpts, st.preacher, "note-preacher-select");
  }
  if (kind === "sermon" && (st.passages?.length || st.passage)) {
    const passOpts = opt("", "전체", st.passage)
      + (st.passages || []).map((x) => opt(x.passage,
        `${x.passage} (${num(x.c, 0)})`, st.passage)).join("")
      + (st.passage && !(st.passages || []).some((x) => x.passage === st.passage)
        ? opt(st.passage, `${st.passage} (0)`, st.passage) : "");
    toolbar += selectHtml("passage", "본문", passOpts, st.passage, "note-passage-select");
  }
  const toolbarBox = $('[data-role="note-toolbar"]', el);
  if (toolbarBox) toolbarBox.innerHTML = toolbar;

  let tabs = "";
  if (kind === "sermon" && st.tags?.length) {
    const catNames = st.tags.map((t) => t.tag ?? "__none__");
    tabs = filterChips(
      ["전체", ...catNames].map((c) => ({
        id: c,
        label: c === "__none__" ? "종류없음" : c,
        count: c === "전체" ? st.totalAll
          : st.tags.find((x) => (x.tag ?? "__none__") === c)?.c,
      })),
      st.category, { name: "sermon-category", label: "설교 종류" });
  }
  const chipsBox = $('[data-role="note-chips"]', el);
  if (chipsBox) chipsBox.innerHTML = tabs;
  const rerender = () => { resetNotePage(kind, st); renderNotes(kind); };
  $$("[data-note-filter]", el).forEach((sel) => sel.addEventListener("change", () => {
    st[sel.dataset.noteFilter] = sel.value;
    rerender();
  }));
  $$('input[name="sermon-category"]', el).forEach((r) => r.addEventListener("change", () => {
    st.category = r.value;
    rerender();
  }));
}

// ---------- 노트 상세 = 바로 편집 (Notion 방식, 읽기/수정 모드 구분 없음) ----------
// 입력이 멈추면 디바운스 자동 저장. 저장 안 된 변경이 있을 때만 이탈 경고.
let activeNoteSaver = null; // { isDirty(), flush() } — beforeunload/라우터 가드용
let activeEditor = null; // 전역 리스너 누수 방지: 이탈·전환 시 destroy() 호출
function destroyActiveEditor() {
  activeEditor?.destroy?.();
  activeEditor = null;
}
let noteUnloadBound = false;
function bindNoteUnload() {
  if (noteUnloadBound) return;
  noteUnloadBound = true;
  window.addEventListener("beforeunload", (e) => {
    if (activeNoteSaver?.isDirty()) { e.preventDefault(); e.returnValue = ""; }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") activeNoteSaver?.flush({ keepalive: true });
  });
}

async function renderNoteDetail(kind, el, st, token) {
  destroyActiveEditor();
  const cfg = NOTE_CONFIG[kind];
  const readOnly = kind === "admindoc"; // 관리 문서는 보기 전용 (수정·삭제 불가)
  let n = null;
  const needMeta = !readOnly && (!st.columns || (kind === "worklog" && !st.tags));
  const metaPromise = needMeta
    ? api(`/api/notes?kind=${kind}&per_page=1&page=1${kind === "worklog" && !st.tags ? "" : "&include_facets=0"}`).catch(() => null)
    : null;
  if (st.selectedId) {
    if (st.currentFresh && st.current?.id === st.selectedId) {
      n = st.current;
      st.currentFresh = false;
    } else if (st.current?.id === st.selectedId && st.detailRenderedId === st.selectedId) {
      n = st.current;
    } else {
      if (st.current?.id !== st.selectedId) {
        el.innerHTML = `<div class="note-head">
          <button class="btn" data-role="note-back">← 목록</button></div>${skeletonNoteDoc()}`;
        $('[data-role="note-back"]', el).addEventListener("click", () => {
          st.mode = "list"; st.selectedId = null; st.detailRenderedId = null;
          st.enteredViaPush = false;
          navigateTo(ROUTES[cfg.view], { replace: true });
          renderNotes(kind);
        });
      }
      n = await api(`/api/notes/${st.selectedId}`);
      // 기다리는 사이 다른 화면/목록으로 이동했으면 옛 상세가 화면·가드를
      // 덮지 않게 버린다 (URL과 화면이 어긋나던 근본 원인 중 하나)
      if (token !== st.renderSeq) return;
      st.current = n;
    }
  }
  const m = n ? noteMeta(n) : {};
  const defaultTitle = kind === "qt" ? todayIso() + "-DailyQT"
    : kind === "briefing" ? todayIso() + "-DailyBriefing"
    : kind === "mail" ? todayIso() + "-MailOptimizing" : "";
  const defaultDate = ["mail", "admindoc"].includes(kind) ? todayIso() : "";
  let metaFields = "";
  if (metaPromise) {
    const d = await metaPromise;
    if (token !== st.renderSeq) return;
    if (d) {
      if (d.tags) st.tags = d.tags;
      if (d.columns) st.columns = d.columns;
      if (d.column_facets) st.columnFacets = d.column_facets;
    }
  }
  if (kind === "qt") {
    metaFields = `<label class="field"><span>본문 범위 (예: 살전 4–5장)</span>
      <input data-role="nt-passage" type="text" value="${esc(m.passage || "")}"></label>`;
  } else if (kind === "sermon") {
    metaFields = `
      <div class="field-row">
        <label class="field"><span>설교자</span><input data-role="nt-preacher" type="text" value="${esc(m.preacher || "")}"></label>
        <label class="field"><span>종류</span><select data-role="nt-category">
          <option value="">(없음)</option>
          ${Object.keys(SERMON_CATEGORIES).map((c) => `<option ${m.category === c ? "selected" : ""}>${c}</option>`).join("")}
        </select></label>
        <label class="field"><span>본문 (쉼표 구분)</span>
          <input data-role="nt-passage" type="text" value="${esc((m.passage || []).join(", "))}"></label>
      </div>`;
  } else if (kind === "worklog") {
    // 종류 다중선택: 기존 종류(색상표 8종 + 서버 태그 + 현재 값) 합집합을 칩 토글로
    const selected = new Set(noteTags(n || { meta: m }));
    const options = [...new Set([
      ...Object.keys(WORKLOG_TAG_COLORS),
      ...(st.tags || []).map((t) => t.tag).filter(Boolean),
      ...selected,
    ])];
    metaFields = `<div class="field"><span>종류 (다중선택)</span>
      <div class="filter-chips note-tag-chips" role="group" aria-label="업무 종류">
        ${options.map((t) => `<label class="filter-chip">
          <input type="checkbox" data-role="nt-tag" value="${esc(t)}" ${selected.has(t) ? "checked" : ""}>
          ${esc(t)}</label>`).join("")}
      </div></div>`;
  } else if (kind === "mail") {
    const numField = (role, label, v) => `<label class="field"><span>${label}</span>
      <input data-role="${role}" type="number" min="0" value="${esc(v ?? "")}"></label>`;
    metaFields = `<div class="field-row">
      ${numField("nt-mail-new", "신규", m["신규"])}
      ${numField("nt-mail-read", "읽음 처리", m["읽음 처리"])}
      ${numField("nt-mail-review", "검토 필요", m["검토 필요"])}
      ${numField("nt-mail-deleted", "삭제 처리", m["삭제 처리"])}
    </div>`;
  }
  // 사용자 컬럼: 정렬은 수정·비움 가능, 필터는 다중 배지(추가·삭제만 가능)
  const customCols = readOnly ? [] : (st.columns || []).filter((c) => !c.system);
  const detailFilterBadges = {};
  for (const c of customCols) {
    if (c.mode === "filter") detailFilterBadges[c.id] = filterBadgeList(m.custom_columns?.[c.id]);
  }
  if (customCols.length) {
    metaFields += `<div class="field-row">${customCols.map((c) =>
      c.mode === "filter"
        ? `<div class="field"><span>${esc(c.label)}</span>
            <div class="note-badge-cell note-badge-cell--detail" data-detail-badge-box="${esc(c.id)}">
              ${filterBadgesHtml(c, detailFilterBadges[c.id], { detail: true })}
            </div></div>`
        : `<label class="field"><span>${esc(c.label)}</span>
            <input data-role="nt-custom" data-column-id="${esc(c.id)}" type="text" maxlength="100"
              value="${esc(m.custom_columns?.[c.id] ?? "")}" placeholder="비워 둘 수 있음"></label>`).join("")}</div>`;
  }
  const touchDevice = typeof window !== "undefined"
    && window.matchMedia?.("(pointer: coarse)").matches
    && !window.matchMedia?.("(pointer: fine)").matches;
  let mobileEditing = !readOnly && (!touchDevice || !n);
  let bodySnapshot = n?.body || "";
  document.title = (readOnly ? (n?.date || cfg.label) : (n?.title || defaultTitle || cfg.label)) + " · KDJ Lighthouse";
  el.innerHTML = `
    <div class="note-head">
      <button class="btn" data-role="note-back">← 목록</button>
      <span class="note-save-status" data-role="nt-status" role="status">${readOnly ? "보기 전용" : (touchDevice && !mobileEditing ? "보기 모드" : "")}</span>
      <span style="flex:1"></span>
      <div class="note-export-wrap" data-role="nt-export-wrap">
        <button type="button" class="btn" data-role="nt-export" aria-haspopup="menu" aria-expanded="false">내보내기 ▾</button>
        <div class="note-export-menu" data-role="nt-export-menu" role="menu" hidden>
          <button type="button" class="note-export-item" data-role="nt-export-md" role="menuitem">Markdown (.md)</button>
          <button type="button" class="note-export-item" data-role="nt-export-txt" role="menuitem">텍스트 (.txt)</button>
        </div>
      </div>
      <button class="btn" data-role="nt-pin" aria-pressed="${n?.pinned_at ? "true" : "false"}"
        ${n ? "" : "hidden"}>${n?.pinned_at ? "고정 해제" : "고정"}</button>
      ${!readOnly && touchDevice ? `<button class="btn ${mobileEditing ? "btn-primary" : ""}" data-role="nt-edit-toggle">${mobileEditing ? "완료" : "편집"}</button>` : ""}
      ${readOnly ? "" : `<button class="btn" data-role="note-del" ${n ? "" : "hidden"}>삭제</button>`}
    </div>
    <div class="card note-doc">
      ${readOnly
        ? ""
        : `<input data-role="nt-title" type="text" class="note-title-input"
        placeholder="제목" value="${esc(n?.title || defaultTitle)}">`}
      ${noteBadges(kind, n || { meta: m }) ? `<div class="note-meta">${noteBadges(kind, n || { meta: m })}</div>` : ""}
      ${(!NOTE_NO_DATE_KINDS.has(kind) || metaFields) ? `<div class="note-meta-fields">
      ${NOTE_NO_DATE_KINDS.has(kind) ? "" : `<div class="field-row note-meta-row">
        ${readOnly
          ? `<div class="field"><span>날짜</span><div class="note-date-readonly">${esc(n?.date || defaultDate || "—")}</div></div>`
          : `<label class="field"><span>날짜</span>
          <input data-role="nt-date" type="date" value="${esc(n?.date || defaultDate)}"></label>`}
      </div>`}
      ${metaFields}
      </div>` : ""}
      ${n?.id === WORKLOG_CAL_NOTE_ID ? `<div class="note-work-cal" data-role="nt-work-cal">
        <div class="note-work-cal-head">
          <div class="note-work-cal-head-row">
            <h3 class="card-title">일정</h3>
            ${filterChips(
              [{ id: "company", label: "회사" }, { id: "all", label: "전체" }],
              "company", { name: "work-cal-filter", label: "일정 유형 필터" })}
          </div>
          <p class="card-desc" data-role="nt-work-cal-desc">유형이 회사인 일정만 표시합니다</p>
        </div>
        <div data-role="nt-work-cal-grid">
          <div class="skel skel-line" style="width:120px;height:18px"></div>
          <div class="skel skel-chart note-work-cal-skel"></div>
        </div>
        <div class="note-work-cal-day" data-role="nt-work-cal-day"></div>
      </div>` : ""}
      <div data-role="nt-editor"></div>
      <p class="modal-msg" data-role="nt-msg"></p>
    </div>`;
  st.detailRenderedId = st.selectedId;

  // 일일 업무 일지 전용: 홈 캘린더 컴포넌트를 회사 유형 필터로 재사용.
  // 캘린더 모듈은 이 노트에서만 동적 로드해 다른 노트 상세에 부담을 주지 않는다.
  if (n?.id === WORKLOG_CAL_NOTE_ID) {
    const gridEl = $('[data-role="nt-work-cal-grid"]', el);
    const dayEl = $('[data-role="nt-work-cal-day"]', el);
    const descEl = $('[data-role="nt-work-cal-desc"]', el);
    // 필터 라디오: 기본 회사만, 전체 선택 시 모든 유형. 모듈 로드 전 클릭도 반영한다.
    let workCalMode = "company";
    let workCal = null;
    const workCalFilter = () => (workCalMode === "company" ? (e) => e.category === "회사" : null);
    $$('input[name="work-cal-filter"]', el).forEach((r) => r.addEventListener("change", () => {
      workCalMode = r.value;
      $$('input[name="work-cal-filter"]', el).forEach((x) =>
        x.closest(".filter-chip")?.classList.toggle("active", x.checked));
      if (descEl?.isConnected) {
        descEl.textContent = workCalMode === "company"
          ? "유형이 회사인 일정만 표시합니다" : "모든 유형의 일정을 표시합니다";
      }
      workCal?.setFilter(workCalFilter());
    }));
    import("./calendar.js").then(({ createCalendar, dayListHtml }) => {
      if (token !== st.renderSeq || !gridEl?.isConnected) return;
      const cal = createCalendar(gridEl, {
        filter: workCalFilter(),
        onSelect: (day, evs) => { if (dayEl?.isConnected) dayEl.innerHTML = dayListHtml(day, evs); },
      });
      workCal = cal;
      cal.render(); // 날짜 격자는 즉시, 회사 일정 칩은 도착하는 대로
      cal.load().then(() => {
        if (token === st.renderSeq && dayEl?.isConnected) {
          dayEl.innerHTML = dayListHtml(cal.state.selected, cal.eventsOn(cal.state.selected));
        }
      }).catch(() => {
        if (token === st.renderSeq && dayEl?.isConnected) {
          dayEl.innerHTML = `<div class="stat-sub">일정을 불러오지 못했습니다</div>`;
        }
      });
    }).catch(() => {
      if (gridEl?.isConnected) {
        gridEl.innerHTML = `<div class="stat-sub">일정을 불러오지 못했습니다</div>`;
      }
    });
  }

  // ----- 자동 저장 컨트롤러 -----
  let noteId = n?.id || null;
  let noteVersion = n?.version ?? null; // 동시 수정 잠금
  let pinnedAt = n?.pinned_at || null;
  let pinBusy = false;
  const pinBtn = $('[data-role="nt-pin"]', el);
  const paintPinBtn = () => {
    if (!pinBtn) return;
    pinBtn.textContent = pinnedAt ? "고정 해제" : "고정";
    pinBtn.setAttribute("aria-pressed", pinnedAt ? "true" : "false");
    pinBtn.disabled = pinBusy;
  };
  let dirty = false;
  let saving = null;
  let failed = false;
  let versionConflicted = false;
  let editor = null; // 동적 로드 완료 후 할당 (로드 중 자동저장 가드)
  let timer = null;
  const statusEl = $('[data-role="nt-status"]', el);
  const setStatus = (text, isFail = false, titleText = "") => {
    statusEl.textContent = text;
    statusEl.classList.toggle("fail", isFail);
    statusEl.title = titleText || (isFail ? "눌러서 다시 저장" : "");
  };
  const collect = () => {
    if (readOnly) return { kind, title: n?.title || "", date: n?.date || null,
      meta: m, body: n?.body || "" };
    const meta = { ...m };
    if (kind === "qt") meta.passage = $('[data-role="nt-passage"]', el).value.trim() || null;
    if (kind === "mail") {
      const numVal = (role) => {
        const v = $(`[data-role="${role}"]`, el).value.trim();
        return v === "" ? null : Number(v);
      };
      meta["신규"] = numVal("nt-mail-new");
      meta["읽음 처리"] = numVal("nt-mail-read");
      meta["검토 필요"] = numVal("nt-mail-review");
      meta["삭제 처리"] = numVal("nt-mail-deleted");
    }
    if (kind === "worklog") {
      // meta.종류는 기존 형식(JSON 배열 문자열) 유지 — 목록 pill·종류 필터와 연동
      meta["종류"] = JSON.stringify(
        $$('[data-role="nt-tag"]:checked', el).map((c) => c.value));
    }
    if (kind === "sermon") {
      meta.preacher = $('[data-role="nt-preacher"]', el).value || null;
      meta.category = $('[data-role="nt-category"]', el).value || null;
      meta.passage = $('[data-role="nt-passage"]', el).value.split(",").map((s) => s.trim()).filter(Boolean);
    }
    const customInputs = $$('[data-role="nt-custom"]', el);
    const filterColIds = Object.keys(detailFilterBadges);
    if (customInputs.length || filterColIds.length) {
      meta.custom_columns = { ...(meta.custom_columns || {}) };
      for (const input of customInputs) {
        const t = input.value.trim();
        if (t) meta.custom_columns[input.dataset.columnId] =
          /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
        else delete meta.custom_columns[input.dataset.columnId];
      }
      for (const cid of filterColIds) {
        const arr = detailFilterBadges[cid] || [];
        if (arr.length) meta.custom_columns[cid] = [...arr];
        else delete meta.custom_columns[cid];
      }
    }
    return {
      kind,
      title: $('[data-role="nt-title"]', el).value.trim(),
      date: NOTE_NO_DATE_KINDS.has(kind) ? null : ($('[data-role="nt-date"]', el)?.value || null),
      meta,
      body: editor ? editor.getBody() : bodySnapshot,
    };
  };
  async function flush(opts = {}) {
    if (readOnly) return true;
    clearTimeout(timer);
    if (saving) { await saving.catch(() => {}); }
    if (versionConflicted) return false;
    if (!dirty) return !failed;
    const payload = collect();
    if (!payload.title) {
      setStatus("제목을 입력하면 저장됩니다", true);
      return false;
    }
    dirty = false;
    setStatus("저장 중…");
    saving = (noteId
      ? apiWrite(`/api/notes/${noteId}`, "PUT",
          { ...payload, ...(noteVersion != null ? { expected_version: noteVersion } : {}) },
          { silent: true, keepalive: opts.keepalive })
      : apiWrite("/api/notes", "POST", payload, { silent: true, keepalive: opts.keepalive })
    ).then((r) => {
      failed = false;
      versionConflicted = false;
      if (r?.version != null) noteVersion = r.version;
      const isActive = activeNoteSaver === saver && el.isConnected;
      if (!noteId && r?.id) {
        noteId = r.id;
        if (isActive) {
          st.selectedId = r.id;
          st.detailRenderedId = r.id;
          st.mode = "read";
          st.enteredViaPush = true;
          $('[data-role="note-del"]', el)?.removeAttribute("hidden");
          pinBtn?.removeAttribute("hidden");
          if (getCurrentView() === cfg.view) navigateTo(ROUTES[cfg.view] + "/" + r.id);
        }
      }
      if (isActive) {
        bodySnapshot = payload.body;
        st.current = { ...(n || {}), ...payload, id: noteId, pinned_at: pinnedAt };
        document.title = payload.title + " · KDJ Lighthouse";
      }
      st.list = null;
      st.results = null;
      st.resultsQuery = null;
      if (isActive) {
        const t = new Date();
        setStatus(dirty ? "편집 중…" : `저장됨 ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`);
      }
      return true;
    }).catch((e) => {
      dirty = true;
      failed = true;
      const isConflict = e?.code === "version_conflict" || e?.status === 409;
      if (isConflict) versionConflicted = true;
      if (activeNoteSaver === saver && el.isConnected) {
        if (isConflict) {
          setStatus("다른 곳에서 수정됨 · 새로고침", true, "눌러서 최신 버전 다시 불러오기");
        } else {
          setStatus("저장 실패 · 다시 시도", true);
        }
        $('[data-role="nt-msg"]', el).textContent = "자동 저장 실패: " + friendlyErrorMessage(e);
      }
      return false;
    }).finally(() => { saving = null; });
    const ok = await saving;
    if (ok && dirty) return flush(opts); // 저장 중 또 입력된 경우 이어서 저장
    return ok;
  }
  const scheduleSave = () => {
    if (readOnly || versionConflicted) return;
    dirty = true;
    failed = false;
    setStatus("편집 중…");
    clearTimeout(timer);
    timer = setTimeout(() => { flush(); }, 1200);
  };
  const saver = { isDirty: () => dirty || !!saving, flush };
  activeNoteSaver = saver;
  bindNoteUnload();
  // 라우터 이탈 가드: 먼저 자동 저장을 마치고, 실패했을 때만 물어본다
  setLeaveGuard(async () => {
    if (activeNoteSaver !== saver) return true;
    if (!saver.isDirty()) { activeNoteSaver = null; destroyActiveEditor(); return true; }
    if (await flush()) { activeNoteSaver = null; destroyActiveEditor(); return true; }
    if (await showConfirm("저장하지 못한 변경이 있습니다. 그래도 나가시겠습니까?", { okLabel: "나가기" })) {
      activeNoteSaver = null;
      destroyActiveEditor();
      return true;
    }
    return false;
  });
  statusEl.addEventListener("click", async () => {
    if (versionConflicted) {
      if (await showConfirm("다른 곳에서 먼저 수정된 최신 버전을 다시 불러올까요? 저장되지 않은 현재 편집 내용은 사라집니다.", { okLabel: "불러오기" })) {
        clearTimeout(timer);
        dirty = false;
        versionConflicted = false;
        if (activeNoteSaver === saver) activeNoteSaver = null;
        destroyActiveEditor();
        setLeaveGuard(null);
        st.detailRenderedId = null;
        renderNotes(kind);
      }
      return;
    }
    if (failed) flush();
  });

  const editorHost = $('[data-role="nt-editor"]', el);
  const editToggleBtn = $('[data-role="nt-edit-toggle"]', el);
  const NON_META_ROLES = new Set([
    "nt-editor", "nt-edit-toggle", "nt-status", "nt-msg", "nt-pin",
    "nt-export", "nt-export-wrap", "nt-export-menu", "nt-export-md", "nt-export-txt",
  ]);
  const syncMetaDisabled = () => {
    const lock = readOnly || (touchDevice && !mobileEditing);
    $$("[data-role^='nt-']", el).forEach((input) => {
      if (NON_META_ROLES.has(input.dataset.role)) return;
      if ("disabled" in input) input.disabled = lock;
    });
  };
  const renderReadOnlyBody = () => {
    destroyActiveEditor();
    editor = null;
    editorHost.className = "md-body note-readonly-body";
    editorHost.innerHTML = bodySnapshot
      ? renderMarkdown(bodySnapshot)
      : '<p class="empty">내용이 없습니다</p>';
    bindToggleState(editorHost, n ? "note-" + n.id : null);
    hydrateRich(editorHost, { loadSyncBlocks, renderMarkdown, anchors: true });
    scrollToBlockAnchor(el);
    syncMetaDisabled();
  };
  const mountEditableBody = async () => {
    const { createBlockEditor } = await prefetchEditor();
    if (token !== st.renderSeq || !el.isConnected || activeNoteSaver !== saver) return;
    if (touchDevice && !mobileEditing) return;
    destroyActiveEditor();
    editorHost.className = "";
    editorHost.innerHTML = "";
    editor = createBlockEditor(editorHost, bodySnapshot,
      { toggleScope: n ? "note-" + n.id : null, onChange: scheduleSave, readOnly,
        searchNotes: searchNotesForLink, loadSyncBlocks, saveSyncBlock });
    activeEditor = editor;
    scrollToBlockAnchor(el);
    syncMetaDisabled();
  };

  if (readOnly || (touchDevice && !mobileEditing)) {
    renderReadOnlyBody();
  } else {
    await mountEditableBody();
    if (token !== st.renderSeq || !el.isConnected || activeNoteSaver !== saver) return;
  }

  // 제목·날짜·메타 입력도 자동 저장 대상
  $$("[data-role^='nt-']", el).forEach((input) => {
    if (NON_META_ROLES.has(input.dataset.role)) return;
    input.addEventListener("input", scheduleSave);
    input.addEventListener("change", scheduleSave);
  });
  const bindDetailBadges = (colId) => {
    const col = customCols.find((c) => c.id === colId);
    const box = $(`[data-detail-badge-box="${colId}"]`, el);
    if (!col || !box) return;
    box.innerHTML = filterBadgesHtml(col, detailFilterBadges[colId] || [], { detail: true });
    $$("[data-detail-badge-remove]", box).forEach((b) => b.addEventListener("click", () => {
      const val = b.dataset.badgeValue;
      detailFilterBadges[colId] = (detailFilterBadges[colId] || []).filter((x) => x !== val);
      bindDetailBadges(colId);
      scheduleSave();
    }));
    $("[data-detail-badge-add]", box)?.addEventListener("click", () => {
      const current = detailFilterBadges[colId] || [];
      openAddBadgeDialog({
        col,
        currentBadges: current,
        suggestions: (st.columnFacets?.[colId] || [])
          .map((f) => f.value).filter((v) => v && v !== "__none__"),
        onAdd: async (value) => {
          if (!detailFilterBadges[colId].includes(value)) {
            detailFilterBadges[colId] = [...detailFilterBadges[colId], value];
          }
          bindDetailBadges(colId);
          scheduleSave();
        },
      });
    });
  };
  for (const cid of Object.keys(detailFilterBadges)) bindDetailBadges(cid);

  // ----- 내보내기 드롭다운 (.md / .txt, 보기 전용 admindoc 포함 전 노트 8종) -----
  const exportWrap = $('[data-role="nt-export-wrap"]', el);
  const exportBtn = $('[data-role="nt-export"]', el);
  const exportMenu = $('[data-role="nt-export-menu"]', el);
  const closeExportMenu = () => {
    if (!exportMenu) return;
    exportMenu.hidden = true;
    exportBtn?.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", onExportDocClick);
    document.removeEventListener("keydown", onExportEsc);
  };
  const onExportDocClick = (e) => {
    if (!exportWrap?.isConnected || !exportWrap.contains(e.target)) closeExportMenu();
  };
  const onExportEsc = (e) => {
    if (!exportWrap?.isConnected) { closeExportMenu(); return; }
    if (e.key === "Escape") { closeExportMenu(); exportBtn?.focus(); }
  };
  exportBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = exportMenu.hidden;
    if (open) {
      exportMenu.hidden = false;
      exportBtn.setAttribute("aria-expanded", "true");
      document.addEventListener("click", onExportDocClick);
      document.addEventListener("keydown", onExportEsc);
    } else {
      closeExportMenu();
    }
  });
  const runExport = (ext) => {
    const data = collect();
    const content = buildExportContent({
      kind, title: data.title, date: data.date, meta: data.meta,
      body: data.body, columns: customCols, format: ext,
    });
    const filename = exportFilename({ kind, id: noteId, title: data.title, date: data.date, ext });
    downloadTextFile(
      filename,
      content,
      ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8",
    );
    closeExportMenu();
  };
  $('[data-role="nt-export-md"]', el)?.addEventListener("click", () => runExport("md"));
  $('[data-role="nt-export-txt"]', el)?.addEventListener("click", () => runExport("txt"));

  pinBtn?.addEventListener("click", async () => {
    if (!noteId || pinBusy) return;
    pinBusy = true;
    const prevPinnedAt = pinnedAt;
    const next = !pinnedAt;
    pinnedAt = next ? new Date().toISOString() : null;
    paintPinBtn();
    try {
      const r = await apiWrite(`/api/notes/${noteId}`, "PATCH", { pinned: next }, { silent: true });
      pinnedAt = r?.pinned_at || null;
      if (n) n.pinned_at = pinnedAt;
      if (st.current?.id === noteId) st.current.pinned_at = pinnedAt;
      if (Array.isArray(st.pinnedNotes)) {
        const cur = el.isConnected ? collect() : null;
        st.pinnedNotes = next
          ? [{ id: noteId, kind, title: cur ? cur.title : (n?.title || ""),
              date: cur ? cur.date : (n?.date || null), meta: cur ? cur.meta : m,
              pinned_at: pinnedAt, body_len: cur ? (cur.body || "").length : (n?.body?.length ?? null) },
             ...st.pinnedNotes.filter((x) => x.id !== noteId)]
          : st.pinnedNotes.filter((x) => x.id !== noteId);
        rememberPinnedCount(kind, st.pinnedNotes.length);
      }
      st.list = null;
      st.results = null;
      st.resultsQuery = null;
    } catch (e) {
      pinnedAt = prevPinnedAt;
      showAlert((next ? "고정" : "고정 해제") + "에 실패했습니다: " + friendlyErrorMessage(e));
    } finally {
      pinBusy = false;
      if (el.isConnected) paintPinBtn();
    }
  });
  editToggleBtn?.addEventListener("click", async () => {
    if (readOnly) return;
    if (mobileEditing) {
      if (saver.isDirty() && !(await flush())) return;
      if (editor) bodySnapshot = editor.getBody();
      mobileEditing = false;
      editToggleBtn.textContent = "편집";
      editToggleBtn.classList.remove("btn-primary");
      setStatus("보기 모드");
      renderReadOnlyBody();
    } else {
      mobileEditing = true;
      editToggleBtn.textContent = "완료";
      editToggleBtn.classList.add("btn-primary");
      setStatus("");
      await mountEditableBody();
    }
  });

  $('[data-role="note-back"]', el).addEventListener("click", async () => {
    if (saver.isDirty() && !(await flush())) {
      if (!await showConfirm("저장하지 못한 변경이 있습니다. 그래도 나가시겠습니까?", { okLabel: "나가기" })) return;
    }
    if (activeNoteSaver === saver) activeNoteSaver = null;
    destroyActiveEditor();
    setLeaveGuard(null);
    // 목록 버튼은 히스토리 이전 항목이 아니라 이 탭의 목록으로 간다.
    // (다른 메뉴를 거쳐 뒤로가기로 이 상세에 돌아온 경우 history.back은
    // 그 메뉴로 가버린다) 현재 상세 항목을 목록으로 replace해
    // 뒤로가기도 이 상세로 되돌아가지 않게 한다.
    st.mode = "list"; st.selectedId = null; st.detailRenderedId = null;
    st.enteredViaPush = false;
    navigateTo(ROUTES[cfg.view], { replace: true });
    renderNotes(kind);
  });
  $('[data-role="note-del"]', el)?.addEventListener("click", async () => {
    if (!noteId) return;
    const title = $('[data-role="nt-title"]', el).value.trim() || n?.title || "";
    if (!await showConfirm(`"${title}" 문서를 삭제할까요?`, { okLabel: "삭제", danger: true })) return;
    clearTimeout(timer);
    dirty = false;
    if (activeNoteSaver === saver) activeNoteSaver = null;
    destroyActiveEditor();
    setLeaveGuard(null);
    // 낙관적 삭제: 목록에서 먼저 빼고 바로 이동, 실패하면 되돌린다
    if (st.list) st.list = st.list.filter((x) => x.id !== noteId);
    if (st.results) st.results = st.results.filter((x) => x.id !== noteId);
    if (Array.isArray(st.pinnedNotes)) {
      st.pinnedNotes = st.pinnedNotes.filter((x) => x.id !== noteId);
      rememberPinnedCount(kind, st.pinnedNotes.length);
    }
    if (st.total != null && !pinnedAt) st.total = Math.max(0, st.total - 1);
    st.listFresh = true;
    st.current = null;
    st.mode = "list";
    st.selectedId = null;
    st.detailRenderedId = null;
    st.enteredViaPush = false;
    // 삭제한 상세 항목을 목록으로 replace (뒤로가기가 삭제된 글로 안 감)
    navigateTo(ROUTES[cfg.view], { replace: true });
    renderNotes(kind);
    apiWrite(`/api/notes/${noteId}`, "DELETE", null, { silent: true }).then(() => {
      st.listFresh = false;
    }).catch((e) => {
      st.list = null;
      st.results = null;
      st.resultsQuery = null;
      st.listFresh = false;
      showAlert("문서 삭제 실패: " + friendlyErrorMessage(e));
      renderNotes(kind);
    });
  });
  if (!n) $('[data-role="nt-title"]', el)?.focus();
  window.scrollTo({ top: 0 });
}

export async function renderNotes(kind) {
  prefetchEditor(); // 상세 진입 전 편집기 프리페치
  const cfg = NOTE_CONFIG[kind];
  const el = $("#view-" + cfg.view);
  const st = noteState(kind);
  const token = (st.renderSeq = (st.renderSeq || 0) + 1);
  if (getCurrentView() === cfg.view && st.mode !== "edit") {
    navigateTo(ROUTES[cfg.view] + (st.mode === "read" && st.selectedId ? "/" + st.selectedId : ""));
  }
  if ((st.mode === "read" && st.selectedId) || st.mode === "edit")
    return renderNoteDetail(kind, el, st, token);
  destroyActiveEditor();
  setLeaveGuard(null);
  if (activeNoteSaver && !activeNoteSaver.isDirty()) activeNoteSaver = null;
  hydrateNoteUrl(kind, st);
  if (st.page == null) st.page = pageFromUrl();
  syncNoteUrl(kind, st);
  // 고정 제목·종류 탭·검색·추가 버튼은 즉시, 건수 칩·목록만 스켈레톤으로 둔다
  const KIND_SWITCH = {
    qt: [["qt", "매일묵상"], ["sermon", "설교노트"]],
    sermon: [["qt", "매일묵상"], ["sermon", "설교노트"]],
    resume: [["resume", "이력서"], ["project", "프로젝트"]],
    project: [["resume", "이력서"], ["project", "프로젝트"]],
    mail: [["mail", "메일"], ["memo", "메모"]],
    memo: [["mail", "메일"], ["memo", "메모"]],
  };
  const switchTabs = KIND_SWITCH[kind]
    ? segTabs(KIND_SWITCH[kind].map(([id, label]) => ({ id, label })), kind,
        { dataAttr: "kind-switch", label: "종류 전환" }) : "";
  const PAGE_HEAD = {
    qt: ["묵상", "매일 묵상과 설교노트"],
    sermon: ["묵상", "매일 묵상과 설교노트"],
    resume: ["CV", "이력서와 프로젝트 기록"],
    project: ["CV", "이력서와 프로젝트 기록"],
    worklog: ["업무", "업무 기록과 일일 업무일지"],
    briefing: ["보고", "아침 브리핑 기록"],
    mail: ["기타", "메일 정리 기록과 메모"],
    memo: ["기타", "메일 정리 기록과 메모"],
    admindoc: ["성능", "주간 컨디션·인프라·성능 실측 기록"],
  };
  const withChips = kind === "sermon"; // 프로젝트·업무·메일 라디오 칩 제거 (2026-12-23)
  const toolbarSkel = (label, cls) => `<label class="note-filter-select ${cls}"><span class="note-filter-label">${label}</span>
      <span class="skel skel-input note-filter-skel" aria-hidden="true"></span></label>`;
  const noteListSkeleton = `
      ${kind === "worklog" ? "" : '<div class="skel skel-line" style="width:90px;height:13px;margin-bottom:10px"></div>'}
      <div class="card note-list-card">${Array.from({ length: 10 }, () =>
        '<div class="skel skel-note-row"></div>').join("")}</div>`;
  el.innerHTML = `
    ${kind === "admindoc" ? "" : pageHead(PAGE_HEAD[kind][0], PAGE_HEAD[kind][1], switchTabs)}
    <div class="note-pinned-list" data-role="note-pinned">${pinnedSkeletonHtml(kind,
      st.pinnedNotes ? st.pinnedNotes.length : cachedPinnedCount(kind))}</div>
    <div class="filters note-list-controls${kind === "admindoc" ? " note-list-controls--readonly" : ""}">
      <input type="search" data-role="note-q" placeholder="${kind === "admindoc" ? "본문 검색" : "제목·본문 검색"}" value="${esc(st.query)}" class="search-input note-search-input">
      <div class="note-filter-toolbar" data-role="note-toolbar" aria-label="노트 필터">
        ${toolbarSkel("연월", "note-month-select")}
        ${kind === "sermon" ? toolbarSkel("설교자", "note-preacher-select") : ""}
        ${kind === "sermon" ? toolbarSkel("본문", "note-passage-select") : ""}
      </div>
      ${kind === "admindoc" ? "" : '<button class="btn note-col-add-btn" data-role="note-col-add">+ 목록추가</button>'}
      ${kind === "admindoc" ? "" : `<button class="btn btn-primary note-add-btn" data-role="note-add">${cfg.addLabel}</button>`}
    </div>
    <div data-role="note-chips">${withChips
      ? `<div class="skel-chips" aria-hidden="true">${Array.from({ length: 6 }, (_, i) =>
          `<div class="skel skel-chip" style="width:${[64, 92, 78, 104, 72, 88][i]}px"></div>`).join("")}</div>` : ""}</div>
    <div data-role="note-list">${noteListSkeleton}</div>`;
  $$("[data-kind-switch]", el).forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.kindSwitch !== kind) goToTabView(NOTE_CONFIG[b.dataset.kindSwitch].view);
  }));
  $('[data-role="note-col-add"]', el)?.addEventListener("click", () =>
    openAddColumnDialog(kind, el, st));
  $('[data-role="note-add"]', el)?.addEventListener("click", () => {
    st.mode = "edit";
    st.selectedId = null;
    st.current = null;
    st.detailRenderedId = null;
    renderNotes(kind);
  });
  // 검색 중에는 화면 전체를 다시 그리지 않는다. 입력칸을 교체하면 포커스·커서가
  // 풀려 백스페이스가 뒤로가기로 먹히므로, 목록 영역만 스켈레톤→결과로 바꾼다.
  const runNoteSearch = async (q) => {
    const input = $('[data-role="note-q"]', el);
    const searchToken = (st.renderSeq = (st.renderSeq || 0) + 1);
    const isCurrent = () => searchToken === st.renderSeq && input?.isConnected;
    const box = $('[data-role="note-list"]', el);
    if (box) box.innerHTML = noteListSkeleton;
    try {
      await fetchNotePage(kind, st, isCurrent);
    } catch {
      if (!isCurrent()) return;
      if (box) {
        box.innerHTML = `<div class="card"><p class="empty">불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>
          <p style="text-align:center"><button class="btn" data-role="note-search-retry">다시 시도</button></p></div>`;
        $('[data-role="note-search-retry"]', box)?.addEventListener("click", () => runNoteSearch(st.query));
      }
      return;
    }
    if (!isCurrent()) return;
    paintPinnedNotes(kind, el, st);
    paintNoteToolbar(kind, el, st);
    paintNoteList(kind, el, st);
  };
  bindSearchInput($('[data-role="note-q"]', el), (q) => {
    if (q === st.query) return;
    st.query = q;
    resetNotePage(kind, st);
    runNoteSearch(q);
  });
  if (st.listFresh && st.list) {
    st.listFresh = false;
  } else {
    try {
      await fetchNotePage(kind, st, () => token === st.renderSeq && el.isConnected);
    } catch (e) {
      if (token !== st.renderSeq || !el.isConnected) return;
      const listBox = $('[data-role="note-list"]', el);
      if (listBox) {
        listBox.innerHTML = `<div class="card stack"><p class="muted">목록을 불러오지 못했습니다: ${esc(friendlyErrorMessage(e))}</p><button type="button" class="btn" data-role="note-retry">다시 시도</button></div>`;
        $('[data-role="note-retry"]', listBox)?.addEventListener("click", () => renderNotes(kind));
      }
      return;
    }
  }
  if (token !== st.renderSeq || !el.isConnected) return; // stale 목록 렌더 버림


  // 고정 카드(검색조건 위) + 필터 툴바 + 목록
  paintPinnedNotes(kind, el, st);
  paintNoteToolbar(kind, el, st);
  paintNoteList(kind, el, st);
}

export async function openNoteById(id) {
  const n = await api(`/api/notes/${id}`);
  const kind = n.kind;
  const st = noteState(kind);
  st.selectedId = id;
  st.mode = "read";
  st.enteredViaPush = true;
  st.current = n;
  st.currentFresh = true;
  if (kind === "admindoc") {
    navigateTo("/admin?tab=docs");
    await showView("admin");
    return;
  }
  if (getCurrentView() !== NOTE_CONFIG[kind].view) await showView(NOTE_CONFIG[kind].view);
  else await renderNotes(kind);
}

export const renderQt = () => renderNotes("qt");
export const renderSermon = () => renderNotes("sermon");
export const renderResume = () => renderNotes("resume");
export const renderProject = () => renderNotes("project");
export const renderWorklog = () => renderNotes("worklog");
export const renderBriefing = () => renderNotes("briefing");
export const renderMail = () => renderNotes("mail");
export const renderMemo = () => renderNotes("memo");
export const renderAdminDoc = () => renderNotes("admindoc");
