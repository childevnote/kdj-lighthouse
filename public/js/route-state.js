// 경량 라우트 상태 + 전역 검색 (홈 초기 번들에서 notes.js · records.js · markdown.js · rich.js 분리)
import {
  $, $$, api, esc, num, bindSearchInput, cleanSnippet, PAGE_SIZE, friendlyErrorMessage,
} from "./core.js";
import { showAlert } from "./ui.js";

export const NOTE_CONFIG = {
  qt: { label: "매일묵상", view: "qt", addLabel: "+ 묵상 등록" },
  sermon: { label: "설교노트", view: "sermon", addLabel: "+ 설교노트 등록" },
  resume: { label: "이력서", view: "resume", addLabel: "+ 문서 추가" },
  project: { label: "프로젝트", view: "project", addLabel: "+ 프로젝트 추가" },
  worklog: { label: "업무", view: "worklog", addLabel: "+ 일지 추가" },
  briefing: { label: "보고", view: "briefing", addLabel: "+ 보고 등록" },
  mail: { label: "메일", view: "mail", addLabel: "+ 메일 등록" },
  memo: { label: "메모", view: "memo", addLabel: "+ 메모 추가" },
  // 관리 메뉴 성능 탭 안에 공통 노트 폼으로 임베드되는 주간 점검 기록
  admindoc: { label: "성능", view: "admindoc", addLabel: "+ 성능 기록 추가" },
};

const notesState = {};
export function noteState(kind) {
  return (notesState[kind] ??= {
    list: null, selectedId: null, mode: "list", query: "",
    results: null, resultsQuery: null, group: "전체", seq: 0,
    page: null, total: 0, groups: null, tag: "전체", tags: null, selected: new Set(), category: "전체",
    sort: null, sortDir: "desc",
    month: "", preacher: "", passage: "",
    selectedTags: [], months: null, preachers: null,
    columns: null, columnFacets: {}, customFilters: {},
    passages: null, pinnedNotes: null, pinBusy: new Set(), urlHydrated: false,
  });
}

export const reportState = { selectedId: null, mode: "list", enteredViaPush: false };

let globalNotesBound = false;
export function initGlobalNotesSearch() {
  if (globalNotesBound) return;
  globalNotesBound = true;

  document.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-note-link]");
    if (!a) return;
    e.preventDefault();
    try {
      const { openNoteById } = await import("./views/notes.js");
      await openNoteById(Number(a.dataset.noteLink));
    } catch (err) {
      showAlert("문서를 열 수 없습니다: " + friendlyErrorMessage(err));
    }
  });

  const gsInput = $("#global-search");
  const gsResults = $("#search-results");
  if (!gsInput || !gsResults) return;
  let gsSeq = 0;
  let gsKind = ""; // 전역 검색 종류 필터 (""=전체, 노트 kind 또는 expense)
  let gsQuery = "";
  const gsItem = (n) => {
    const label = n.type === "expense" ? "지출" : (NOTE_CONFIG[n.kind]?.label || n.kind);
    return `<button type="button" data-gs="${n.id}" data-gs-type="${n.type === "expense" ? "expense" : "note"}">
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
            const { openExpenseById } = await import("./views/expenses.js");
            await openExpenseById(Number(b.dataset.gs));
          } else {
            const { openNoteById } = await import("./views/notes.js");
            await openNoteById(Number(b.dataset.gs));
          }
        } catch (err) {
          showAlert("열 수 없습니다: " + friendlyErrorMessage(err));
        }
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
        `<button type="button" data-gs-more="1">더 보기 (${num(shown, 0)}/${num(total, 0)}건)</button>`);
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
