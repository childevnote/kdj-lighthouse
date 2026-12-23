// 노트 7종 (브리핑 · 매일묵상 · 설교노트 · 이력서 · 업무일지 · 프로젝트 · 메일정리) + 전역 노트 검색
// 모든 내부 셀렉터를 뷰 요소(el)와 data-role로 스코핑해 숨겨진 다른 노트 섹션과의 충돌 원천 차단
import {
  $, $$, api, apiWrite, esc, num, todayIso, ROUTES,
  bindSearchInput, cleanSnippet, getCurrentView, navigateTo, showView, goToTabView,
  PAGE_SIZE, pagerHtml, bindPager, pageFromUrl, setPageUrl, clampPage, listCountHtml,
  setLeaveGuard,
  friendlyErrorMessage,
} from "../core.js";
import { skeletonNoteDoc, showAlert, showConfirm } from "../ui.js";
import { scrollToBlockAnchor } from "../rich.js";
import { segTabs, filterChips, pageHead } from "../components.js";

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
    const d = await api("/api/settings");
    syncBlocksCache = d.settings?.sync_blocks || {};
  } catch { syncBlocksCache = {}; }
  return syncBlocksCache;
}
async function saveSyncBlock(id, content) {
  const all = { ...(await loadSyncBlocks()), [id]: content };
  syncBlocksCache = all;
  await apiWrite("/api/settings/sync_blocks", "PUT", { value: all }, { silent: true });
}
async function searchNotesForLink(query) {
  const q = String(query || "").trim();
  if (!q) {
    const kinds = ["briefing", "qt", "project", "worklog"];
    const lists = await Promise.all(kinds.map((kind) =>
      api(`/api/notes?kind=${kind}&per_page=4&page=1`).catch(() => ({ notes: [] }))));
    return lists.flatMap((d) => d.notes || [])
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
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

export const NOTE_CONFIG = {
  qt: { label: "매일묵상", view: "qt", addLabel: "+ 묵상 등록" },
  sermon: { label: "설교노트", view: "sermon", addLabel: "+ 설교노트 등록" },
  resume: { label: "이력서", view: "resume", addLabel: "+ 문서 추가" },
  project: { label: "프로젝트", view: "project", addLabel: "+ 프로젝트 추가" },
  worklog: { label: "업무", view: "worklog", addLabel: "+ 일지 추가" },
  briefing: { label: "보고", view: "briefing", addLabel: "+ 보고 등록" },
  mail: { label: "메일", view: "mail", addLabel: "+ 메일 등록" },
};

const notesState = {};
export function noteState(kind) {
  return (notesState[kind] ??= {
    list: null, selectedId: null, mode: "list", query: "",
    results: null, resultsQuery: null, group: "전체", seq: 0,
    page: null, total: 0, groups: null, tag: "전체", tags: null, selected: new Set(), category: "전체",
    sort: null, sortDir: "desc",
    month: "", dateState: "", preacher: "", passage: "", mailState: "",
    selectedTags: [], months: null, dateStates: null, preachers: null,
    passages: null, mailStates: null, urlHydrated: false,
  });
}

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
  st.dateState = params.get("date_state") || "";
  st.group = params.get("group") || "전체";
  st.category = params.get("category") || "전체";
  st.preacher = params.get("preacher") || "";
  st.passage = params.get("passage") || "";
  st.mailState = params.get("mail_state") || "";
  st.selectedTags = [...new Set([
    ...params.getAll("tag"), ...(params.get("tags") || "").split(","),
  ].map((v) => v.trim()).filter(Boolean))];
  st.tag = st.selectedTags[0] || "전체";
}
function syncNoteUrl(kind, st) {
  if (st.mode !== "list") return;
  const url = new URL(location.href);
  for (const k of NOTE_URL_KEYS) url.searchParams.delete(k);
  if (st.query) url.searchParams.set("q", st.query);
  if ((st.page || 1) > 1) url.searchParams.set("page", st.page);
  if (st.sort) { url.searchParams.set("sort", st.sort); url.searchParams.set("dir", st.sortDir); }
  if (st.month) url.searchParams.set("month", st.month);
  if (st.dateState) url.searchParams.set("date_state", st.dateState);
  if (kind === "project" && st.group !== "전체") url.searchParams.set("group", st.group);
  if (kind === "sermon" && st.category !== "전체") url.searchParams.set("category", st.category);
  if (kind === "sermon" && st.preacher) url.searchParams.set("preacher", st.preacher);
  if (["sermon", "qt"].includes(kind) && st.passage) url.searchParams.set("passage", st.passage);
  if (kind === "mail" && st.mailState) url.searchParams.set("mail_state", st.mailState);
  if (kind === "worklog") for (const t of st.selectedTags) url.searchParams.append("tag", t);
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

const noteCheckHtml = (n, seq, st) => `
      <label class="note-check" title="선택">
        <input type="checkbox" data-note-check="${n.id}" ${st.selected.has(n.id) ? "checked" : ""}>
        <span class="note-seq">${seq}</span>
      </label>`;

function noteItemHtml(kind, n, seq, st) {
  const badges = noteBadges(kind, n, st);
  return `
    <div class="note-item ${st.selected.has(n.id) ? "selected" : ""}" data-note="${n.id}">
      ${noteCheckHtml(n, seq, st)}
      <div class="event-main">
        <div class="event-title">${esc(n.title)}</div>
        ${badges ? `<div class="note-badges">${badges}</div>` : ""}
        ${n.snippet ? `<div class="search-snippet">${esc(cleanSnippet(n.snippet))}</div>` : ""}
      </div>
      <div class="note-col-date col-note-date">${n.date ? esc(n.date) : "—"}</div>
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
// 정렬 선택 컨트롤 옵션: 컬럼 헤더 정렬 + 종류별 메타 정렬 (모바일은 헤더가 숨겨져 이걸 쓴다)
function noteSortOptions(kind) {
  const base = [
    ["title", "제목"], ["date", "날짜"], ["created", "등록날짜"],
    ["updated", "수정날짜"], ["body_len", "본문 길이"],
  ];
  if (kind === "worklog") base.splice(1, 0, ["tag", "종류"]);
  if (kind === "sermon") base.push(["preacher", "설교자"], ["category", "종류"], ["passage", "본문"]);
  if (kind === "mail") base.push(
    ["mail_review", "검토 필요"], ["mail_new", "신규"],
    ["mail_read", "읽음 처리"], ["mail_deleted", "삭제 처리"]);
  return base;
}
const WORKLOG_COLUMNS = [
  { key: "title", label: "제목" },
  { key: "tag", label: "종류" },
  { key: "date", label: "날짜" },
  { key: "created", label: "등록날짜", cls: "col-date-meta" },
  { key: "updated", label: "수정날짜", cls: "col-date-meta" },
  { key: "body_len", label: "본문 길이", cls: "note-table-len" },
];
function sortHeadHtml(st, col) {
  const active = st.sort === col.key;
  const arrow = active ? (st.sortDir === "asc" ? " ↑" : " ↓") : "";
  return `<button type="button" class="note-sort-btn ${active ? "active" : ""}"
    data-sort="${col.key}" title="${col.label} 기준 정렬">${col.label}${arrow}</button>`;
}
const noteListHeadHtml = (st) => `
  <div class="note-list-head">
    <span></span>
    ${NOTE_COLUMNS.map((c) => `<span class="${c.cls || ""}">${sortHeadHtml(st, c)}</span>`).join("")}
  </div>`;

// 선택 도구바: 하나라도 선택되면 개수·전체선택·선택 해제·선택삭제 표시
function paintSelBar(kind, el, st, base) {
  const bar = $('[data-role="note-selbar"]', el);
  if (!bar) return;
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
  const hasFilter = searching || st.month || st.dateState || st.preacher || st.passage
    || st.mailState || st.selectedTags.length
    || (kind === "project" && st.group !== "전체")
    || (kind === "sermon" && st.category !== "전체");
  const empty = `<p class="empty">${hasFilter ? "조건에 맞는 항목이 없습니다" : "항목이 없습니다"}</p>`;
  if (kind === "worklog") {
    // 업무만 노션 표 보기처럼 표로 (다른 노트 메뉴는 리스트 + 컬럼 헤더)
    const rows = base.map((n) => {
      const pills = worklogTagPills(n);
      return `<tr class="clickable ${st.selected.has(n.id) ? "selected" : ""}" data-note="${n.id}">
        <td class="note-table-check">${noteCheckHtml(n, nextSeq(), st)}</td>
        <td class="note-table-title">${esc(n.title)}${n.snippet ? `<div class="cell-sub search-snippet">${esc(cleanSnippet(n.snippet))}</div>` : ""}</td>
        <td class="note-table-tags">${pills || "—"}</td>
        <td>${n.date ? esc(n.date) : "—"}</td>
        <td class="note-table-date col-date-meta">${noteCreated(n)}</td>
        <td class="note-table-date col-date-meta">${noteUpdated(n)}</td>
        <td class="note-table-len">${num(n.body_len, 0)}자</td>
      </tr>`;
    }).join("");
    html = rows
      ? `<div class="table-wrap note-table-wrap"><table class="note-table">
          <thead><tr><th class="note-table-check"></th>${WORKLOG_COLUMNS.map((c) =>
            `<th class="${c.cls || ""}">${sortHeadHtml(st, c)}</th>`).join("")}</tr></thead>
          <tbody>${rows}</tbody></table></div>`
      : `<div class="card"><p class="empty">${hasFilter ? "조건에 맞는 항목이 없습니다" : "항목이 없습니다"}</p></div>`;
  } else {
    html = `<div class="card note-list-card">${noteListHeadHtml(st)}<div class="event-list">${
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
  $$("[data-note]", box).forEach((item) =>
    item.addEventListener("click", (e) => {
      if (e.target.closest(".note-check")) return;
      st.selectedId = Number(item.dataset.note);
      st.mode = "read";
      st.enteredViaPush = true;
      renderNotes(kind);
    }));
}

async function fetchNotePage(kind, st) {
  const params = new URLSearchParams({ kind, per_page: PAGE_SIZE, page: st.page || 1 });
  if (st.query) params.set("q", st.query);
  if (kind === "project" && st.group !== "전체") params.set("group", st.group);
  if (kind === "worklog") for (const t of st.selectedTags) params.append("tag", t);
  if (kind === "sermon" && st.category !== "전체") params.set("category", st.category);
  if (st.month) params.set("month", st.month);
  if (st.dateState) params.set("date_state", st.dateState);
  if (kind === "sermon" && st.preacher) params.set("preacher", st.preacher);
  if (["sermon", "qt"].includes(kind) && st.passage) params.set("passage", st.passage);
  if (kind === "mail" && st.mailState) params.set("mail_state", st.mailState);
  if (st.sort) { params.set("sort", st.sort); params.set("dir", st.sortDir); }
  const d = await api("/api/notes?" + params);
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
  st.results = st.query ? d.notes : null;
  st.resultsQuery = st.query || null;
  return d;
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
  let n = null;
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
  const defaultDate = ["qt", "sermon", "briefing", "mail"].includes(kind) ? todayIso() : "";
  let metaFields = "";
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
    if (!st.tags) {
      try {
        const d = await api("/api/notes?kind=worklog&per_page=1&page=1");
        if (d.tags) st.tags = d.tags;
      } catch { /* 태그 조회 실패 시 기본 종류만 표시 */ }
      if (token !== st.renderSeq) return;
    }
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
  document.title = (n?.title || defaultTitle || cfg.label) + " · KDJ Lighthouse";
  el.innerHTML = `
    <div class="note-head">
      <button class="btn" data-role="note-back">← 목록</button>
      <span class="note-save-status" data-role="nt-status" role="status"></span>
      <span style="flex:1"></span>
      <button class="btn" data-role="nt-raw-toggle">원문</button>
      <button class="btn" data-role="note-del" ${n ? "" : "hidden"}>삭제</button>
    </div>
    <div class="card note-doc">
      <input data-role="nt-title" type="text" class="note-title-input"
        placeholder="제목" value="${esc(n?.title || defaultTitle)}">
      ${noteBadges(kind, n || { meta: m }) ? `<div class="note-meta">${noteBadges(kind, n || { meta: m })}</div>` : ""}
      <div class="field-row note-meta-row">
        <label class="field"><span>날짜</span>
          <input data-role="nt-date" type="date" value="${esc(n?.date || defaultDate)}"></label>
      </div>
      ${metaFields}
      <div data-role="nt-editor"></div>
      <textarea data-role="nt-body" class="md-editor hidden" spellcheck="false"></textarea>
      <p class="modal-msg" data-role="nt-msg"></p>
    </div>`;
  st.detailRenderedId = st.selectedId;

  // ----- 자동 저장 컨트롤러 -----
  let noteId = n?.id || null;
  let noteVersion = n?.version ?? null; // 동시 수정 잠금
  let dirty = false;
  let saving = null;
  let failed = false;
  let rawMode = false;
  let editor = null; // 동적 로드 완료 후 할당 (로드 중 자동저장 가드)
  let timer = null;
  const statusEl = $('[data-role="nt-status"]', el);
  const setStatus = (text, isFail = false) => {
    statusEl.textContent = text;
    statusEl.classList.toggle("fail", isFail);
    statusEl.title = isFail ? "눌러서 다시 저장" : "";
  };
  const collect = () => {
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
    return {
      kind,
      title: $('[data-role="nt-title"]', el).value.trim(),
      date: $('[data-role="nt-date"]', el).value || null,
      meta,
      body: rawMode || !editor ? $('[data-role="nt-body"]', el).value || n?.body || "" : editor.getBody(),
    };
  };
  async function flush(opts = {}) {
    clearTimeout(timer);
    if (saving) { await saving.catch(() => {}); }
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
      if (r?.version != null) noteVersion = r.version;
      if (!noteId && r?.id) {
        noteId = r.id;
        st.selectedId = r.id;
        st.detailRenderedId = r.id;
        st.mode = "read";
        st.enteredViaPush = true;
        $('[data-role="note-del"]', el)?.removeAttribute("hidden");
        if (getCurrentView() === cfg.view) navigateTo(ROUTES[cfg.view] + "/" + r.id);
      }
      st.current = { ...(n || {}), ...payload, id: noteId };
      document.title = payload.title + " · KDJ Lighthouse";
      st.list = null;
      st.results = null;
      st.resultsQuery = null;
      const t = new Date();
      setStatus(dirty ? "편집 중…" : `저장됨 ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`);
      return true;
    }).catch((e) => {
      dirty = true;
      failed = true;
      setStatus("저장 실패 · 다시 시도", true);
      $('[data-role="nt-msg"]', el).textContent = "자동 저장 실패: " + friendlyErrorMessage(e);
      return false;
    }).finally(() => { saving = null; });
    const ok = await saving;
    if (ok && dirty) return flush(opts); // 저장 중 또 입력된 경우 이어서 저장
    return ok;
  }
  const scheduleSave = () => {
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
  statusEl.addEventListener("click", () => { if (failed) flush(); });

  const { createBlockEditor } = await prefetchEditor();
  if (token !== st.renderSeq || !el.isConnected || activeNoteSaver !== saver) return;
  destroyActiveEditor();
  editor = createBlockEditor($('[data-role="nt-editor"]', el), n?.body || "",
    { toggleScope: n ? "note-" + n.id : null, onChange: scheduleSave,
      searchNotes: searchNotesForLink, loadSyncBlocks, saveSyncBlock });
  activeEditor = editor;
  scrollToBlockAnchor(el);

  // 제목·날짜·메타 입력도 자동 저장 대상
  $$("[data-role^='nt-']", el).forEach((input) => {
    if (["nt-editor", "nt-raw-toggle", "nt-status", "nt-msg"].includes(input.dataset.role)) return;
    input.addEventListener("input", scheduleSave);
    input.addEventListener("change", scheduleSave);
  });
  $('[data-role="nt-body"]', el).addEventListener("input", scheduleSave);

  $('[data-role="nt-raw-toggle"]', el).addEventListener("click", (e) => {
    const ta = $('[data-role="nt-body"]', el);
    const edBox = $('[data-role="nt-editor"]', el);
    if (!rawMode) {
      ta.value = editor ? editor.getBody() : n?.body || "";
      ta.classList.remove("hidden");
      edBox.classList.add("hidden");
      e.target.textContent = "편집기";
      rawMode = true;
    } else {
      editor?.setBody(ta.value);
      ta.classList.add("hidden");
      edBox.classList.remove("hidden");
      e.target.textContent = "원문";
      rawMode = false;
      scheduleSave();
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
  $('[data-role="note-del"]', el).addEventListener("click", async () => {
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
    if (st.total != null) st.total = Math.max(0, st.total - 1);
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
    mail: ["메일", "메일 정리 기록"],
  };
  const withChips = ["sermon", "project", "worklog", "mail"].includes(kind);
  const toolbarSkel = (label, cls) => `<label class="note-filter-select ${cls}"><span class="note-filter-label">${label}</span>
      <span class="skel skel-input note-filter-skel" aria-hidden="true"></span></label>`;
  el.innerHTML = `
    ${pageHead(PAGE_HEAD[kind][0], PAGE_HEAD[kind][1], switchTabs)}
    <div class="filters note-list-controls">
      <input type="search" data-role="note-q" placeholder="제목·본문 검색" value="${esc(st.query)}" class="search-input note-search-input">
      <div class="note-filter-toolbar" data-role="note-toolbar" aria-label="노트 필터와 정렬">
        ${toolbarSkel("연월", "note-month-select")}
        ${toolbarSkel("날짜", "note-date-select")}
        ${kind === "sermon" ? toolbarSkel("설교자", "note-preacher-select") : ""}
        ${["sermon", "qt"].includes(kind) ? toolbarSkel("본문", "note-passage-select") : ""}
        ${toolbarSkel("정렬", "note-sort-select")}
      </div>
      <button class="btn btn-primary note-add-btn" data-role="note-add">${cfg.addLabel}</button>
    </div>
    <div data-role="note-chips">${withChips
      ? `<div class="skel-chips" aria-hidden="true">${Array.from({ length: 6 }, (_, i) =>
          `<div class="skel skel-chip" style="width:${[64, 92, 78, 104, 72, 88][i]}px"></div>`).join("")}</div>` : ""}</div>
    <div data-role="note-list">
      ${kind === "worklog" ? "" : '<div class="skel skel-line" style="width:90px;height:13px;margin-bottom:10px"></div>'}
      <div class="card note-list-card">${Array.from({ length: 10 }, () =>
        '<div class="skel skel-note-row"></div>').join("")}</div>
    </div>`;
  $$("[data-kind-switch]", el).forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.kindSwitch !== kind) goToTabView(NOTE_CONFIG[b.dataset.kindSwitch].view);
  }));
  $('[data-role="note-add"]', el).addEventListener("click", () => {
    st.mode = "edit";
    st.selectedId = null;
    st.current = null;
    st.detailRenderedId = null;
    renderNotes(kind);
  });
  bindSearchInput($('[data-role="note-q"]', el), (q) => {
    if (q === st.query) return;
    st.query = q;
    resetNotePage(kind, st);
    renderNotes(kind);
  });
  if (st.listFresh && st.list) st.listFresh = false;
  else await fetchNotePage(kind, st);
  if (token !== st.renderSeq) return; // stale 목록 렌더 버림

  // ----- 필터 툴바: 종류 칩 + 연월/날짜유무/설교자/본문/메일상태 + 정렬 선택 -----
  const opt = (v, text, cur) =>
    `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${esc(text)}</option>`;
  const selectHtml = (role, label, options, cur, cls = "") => `<label class="note-filter-select ${cls}">
      <span class="note-filter-label">${label}</span><select data-note-filter="${role}" aria-label="${label} 필터"
        class="${cur ? "active" : ""}">${options}</select></label>`;
  const monthOpts = opt("", `연월 전체${st.totalAll != null ? ` (${num(st.totalAll, 0)})` : ""}`, st.month)
    + (st.months || []).map((m) => opt(m.month, `${m.month} (${num(m.c, 0)})`, st.month)).join("")
    + (st.month && !(st.months || []).some((m) => m.month === st.month)
      ? opt(st.month, `${st.month} (0)`, st.month) : "");
  const ds = st.dateStates || {};
  const dateOpts = opt("", "날짜 전체", st.dateState)
    + opt("has", `날짜 있음 (${num(ds.has_date || 0, 0)})`, st.dateState)
    + opt("none", `날짜 없음 (${num(ds.no_date || 0, 0)})`, st.dateState);
  const sortValue = st.sort ? `${st.sort}:${st.sortDir}` : "";
  const sortOpts = opt("", "정렬·기본 날짜순", sortValue)
    + noteSortOptions(kind).flatMap(([key, label]) => ["asc", "desc"].map((dir) =>
      opt(`${key}:${dir}`, `정렬·${label} ${dir === "asc" ? "오름차순" : "내림차순"}`, sortValue))).join("");
  let toolbar = selectHtml("month", "연월", monthOpts, st.month, "note-month-select")
    + selectHtml("dateState", "날짜", dateOpts, st.dateState, "note-date-select");
  if (kind === "sermon") {
    const preOpts = opt("", "설교자 전체", st.preacher)
      + (st.preachers || []).map((x) => opt(x.preacher,
        `${x.preacher === "__none__" ? "설교자 없음" : x.preacher} (${num(x.c, 0)})`, st.preacher)).join("");
    toolbar += selectHtml("preacher", "설교자", preOpts, st.preacher, "note-preacher-select");
  }
  if (["sermon", "qt"].includes(kind) && (st.passages?.length || st.passage)) {
    const passOpts = opt("", "본문 전체", st.passage)
      + (st.passages || []).map((x) => opt(x.passage,
        `${x.passage} (${num(x.c, 0)})`, st.passage)).join("")
      + (st.passage && !(st.passages || []).some((x) => x.passage === st.passage)
        ? opt(st.passage, `${st.passage} (0)`, st.passage) : "");
    toolbar += selectHtml("passage", "본문", passOpts, st.passage, "note-passage-select");
  }
  toolbar += `<label class="note-filter-select note-sort-select"><span class="note-filter-label">정렬</span>
    <select data-note-sort-select aria-label="정렬" class="${sortValue ? "active" : ""}">${sortOpts}</select></label>`;
  const toolbarBox = $('[data-role="note-toolbar"]', el);
  if (toolbarBox) toolbarBox.innerHTML = toolbar;

  let tabs = "";
  if (kind === "project" && st.groups?.length) {
    const order = ["synq", "mate", "royaldd", "NAELM", "기타"];
    const names = [...st.groups.map((g) => g.root)]
      .sort((a, b) => (order.indexOf(a) + 99 * (order.indexOf(a) < 0)) - (order.indexOf(b) + 99 * (order.indexOf(b) < 0)));
    const totalAll = st.groups.reduce((a, g) => a + g.c, 0);
    tabs = filterChips(
      ["전체", ...names].map((g) => ({
        id: g, label: g,
        count: g === "전체" ? totalAll : st.groups.find((x) => x.root === g)?.c,
      })),
      st.group, { name: "project-group", label: "프로젝트 그룹" });
  }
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
  if (kind === "worklog" && st.tags?.length) {
    // 종류 다중선택 칩: 여러 개 고르면 하나라도 붙은 일지를 보여준다. 전체 칩은 해제.
    const allActive = st.selectedTags.length === 0;
    tabs = `<div class="filter-chips" role="group" aria-label="업무 종류 (다중선택)">
      <button type="button" class="filter-chip ${allActive ? "active" : ""}" data-worklog-tag-all
        aria-pressed="${allActive}">전체<span class="filter-chip-count">${num(st.totalAll || 0, 0)}</span></button>
      ${st.tags.map((t) => {
        const on = st.selectedTags.includes(t.tag);
        return `<button type="button" class="filter-chip ${on ? "active" : ""}"
          data-worklog-tag="${esc(t.tag)}" aria-pressed="${on}">${esc(t.tag)}<span class="filter-chip-count">${num(t.c, 0)}</span></button>`;
      }).join("")}
    </div>`;
  }
  if (kind === "mail") {
    const ms = st.mailStates || {};
    tabs = filterChips([
      { id: "", label: "전체", count: st.totalAll },
      { id: "review", label: "검토 필요 있음", count: ms.review || 0 },
      { id: "new", label: "신규 있음", count: ms.new || 0 },
      { id: "read", label: "읽음 처리 있음", count: ms.read || 0 },
      { id: "deleted", label: "삭제 처리 있음", count: ms.deleted || 0 },
    ], st.mailState, { name: "mail-state", label: "메일 상태" });
  }
  const chipsBox = $('[data-role="note-chips"]', el);
  if (chipsBox) chipsBox.innerHTML = tabs;
  const rerender = () => { resetNotePage(kind, st); renderNotes(kind); };
  $$("[data-note-filter]", el).forEach((sel) => sel.addEventListener("change", () => {
    st[sel.dataset.noteFilter] = sel.value;
    rerender();
  }));
  $("[data-note-sort-select]", el)?.addEventListener("change", (e) => {
    const [key, dir] = e.target.value.split(":");
    st.sort = key || null;
    st.sortDir = dir || "desc";
    rerender();
  });
  $$('input[name="project-group"]', el).forEach((r) => r.addEventListener("change", () => {
    st.group = r.value;
    rerender();
  }));
  $$('input[name="sermon-category"]', el).forEach((r) => r.addEventListener("change", () => {
    st.category = r.value;
    rerender();
  }));
  $$('input[name="mail-state"]', el).forEach((r) => r.addEventListener("change", () => {
    st.mailState = r.value;
    rerender();
  }));
  $("[data-worklog-tag-all]", el)?.addEventListener("click", () => {
    st.selectedTags = [];
    st.tag = "전체";
    rerender();
  });
  $$("[data-worklog-tag]", el).forEach((b) => b.addEventListener("click", () => {
    const t = b.dataset.worklogTag;
    st.selectedTags = st.selectedTags.includes(t)
      ? st.selectedTags.filter((x) => x !== t) : [...st.selectedTags, t];
    st.tag = st.selectedTags[0] || "전체";
    rerender();
  }));
  paintNoteList(kind, el, st);
}

export async function openNoteById(id) {
  const n = await api(`/api/notes/${id}`);
  const kind = n.kind;
  const st = noteState(kind);
  st.selectedId = id;
  st.mode = "read";
  st.enteredViaPush = true;
  if (getCurrentView() !== NOTE_CONFIG[kind].view) await showView(NOTE_CONFIG[kind].view);
  else await renderNotes(kind);
}

let globalNotesBound = false;
export function initGlobalNotesSearch() {
  if (globalNotesBound) return;
  globalNotesBound = true;

  document.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-note-link]");
    if (!a) return;
    e.preventDefault();
    try { await openNoteById(Number(a.dataset.noteLink)); }
    catch (err) { showAlert("문서를 열 수 없습니다: " + friendlyErrorMessage(err)); }
  });

  const gsInput = $("#global-search");
  const gsResults = $("#search-results");
  let gsSeq = 0;
  let gsKind = ""; // 전역 검색 종류 필터 (""=전체, 노트 kind 또는 expense)
  let gsQuery = "";
  const gsItem = (n) => {
    const label = n.type === "expense" ? "지출" : (NOTE_CONFIG[n.kind]?.label || n.kind);
    return `<button data-gs="${n.id}" data-gs-type="${n.type === "expense" ? "expense" : "note"}">
      <span class="sr-main"><span class="sr-title">${esc(n.title)}</span>
      ${n.snippet ? `<span class="sr-snippet">${esc(cleanSnippet(n.snippet))}</span>` : ""}</span>
      <span class="sr-kind">${esc(label)}${n.date ? "<br>" + esc(n.date) : ""}</span>
    </button>`;
  };
  const bindGsItems = () => {
    $$("[data-gs]", gsResults).forEach((b) => {
      if (b.dataset.bound) return;
      b.dataset.bound = "1";
      b.addEventListener("click", async () => {
        gsResults.classList.add("hidden");
        gsInput.value = "";
        try {
          if (b.dataset.gsType === "expense") {
            const { openExpenseById } = await import("./expenses.js");
            await openExpenseById(Number(b.dataset.gs));
          } else await openNoteById(Number(b.dataset.gs));
        }
        catch (err) { showAlert("열 수 없습니다: " + friendlyErrorMessage(err)); }
      });
    });
  };
  const gsKindChips = (kindCounts) => {
    if (!kindCounts?.length) return "";
    const totalAll = kindCounts.reduce((a, x) => a + x.c, 0);
    const chip = (id, label, count) => `<button type="button"
      class="sr-kind-chip ${gsKind === id ? "active" : ""}" data-gs-kind="${esc(id)}"
      aria-pressed="${gsKind === id}">${esc(label)}<span>${num(count, 0)}</span></button>`;
    return `<div class="sr-kind-chips" role="group" aria-label="검색 종류 필터">
      ${chip("", "전체", totalAll)}
      ${kindCounts.map((x) => chip(x.kind,
        x.kind === "expense" ? "지출" : (NOTE_CONFIG[x.kind]?.label || x.kind), x.c)).join("")}
    </div>`;
  };
  const runGs = async (q, page, seq) => {
    const kindParam = gsKind ? `&kind=${encodeURIComponent(gsKind)}` : "";
    const d = await api(`/api/search?q=${encodeURIComponent(q)}&per_page=${PAGE_SIZE}&page=${page}${kindParam}`);
    if (seq !== gsSeq) return;
    const hits = d.results;
    const total = d.total ?? hits.length;
    const shown = (page - 1) * PAGE_SIZE + hits.length;
    gsResults.querySelector("[data-gs-more]")?.remove();
    if (page === 1)
      gsResults.innerHTML = `<div class="sr-count">검색 결과 총 ${num(total, 0)}건</div>`
        + gsKindChips(d.kind_counts)
        + (hits.length ? hits.map(gsItem).join("") : "<button disabled>결과 없음</button>");
    else gsResults.insertAdjacentHTML("beforeend", hits.map(gsItem).join(""));
    if (shown < total)
      gsResults.insertAdjacentHTML("beforeend",
        `<button data-gs-more="1">더 보기 (${num(shown, 0)}/${num(total, 0)}건)</button>`);
    bindGsItems();
    $$("[data-gs-kind]", gsResults).forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (gsKind === b.dataset.gsKind) return;
      gsKind = b.dataset.gsKind;
      const seq2 = ++gsSeq;
      runGs(gsQuery, 1, seq2).catch((err) => showAlert("검색 실패: " + friendlyErrorMessage(err)));
    }));
    gsResults.querySelector("[data-gs-more]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      runGs(q, page + 1, seq).catch((err) => showAlert("검색 실패: " + friendlyErrorMessage(err)));
    });
  };
  bindSearchInput(gsInput, async (q) => {
    if (!q) { gsKind = ""; gsQuery = ""; gsResults.classList.add("hidden"); return; }
    if (q !== gsQuery) gsKind = ""; // 새 검색어는 종류 필터 초기화
    gsQuery = q;
    const seq = ++gsSeq;
    gsResults.innerHTML = '<div style="padding:10px"><div class="skel skel-line"></div><div class="skel skel-line" style="width:70%"></div><div class="skel skel-line" style="width:85%"></div></div>';
    gsResults.classList.remove("hidden");
    try { await runGs(q, 1, seq); }
    catch (e) {
      if (seq === gsSeq) gsResults.innerHTML = `<button disabled>검색 실패: ${esc(friendlyErrorMessage(e))}</button>`;
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) gsResults?.classList.add("hidden");
  });
}

export const renderQt = () => renderNotes("qt");
export const renderSermon = () => renderNotes("sermon");
export const renderResume = () => renderNotes("resume");
export const renderProject = () => renderNotes("project");
export const renderWorklog = () => renderNotes("worklog");
export const renderBriefing = () => renderNotes("briefing");
export const renderMail = () => renderNotes("mail");
