// 노션 방식 마우스 드래그(올가미) 다중 블록 선택 + 선택 블록 일괄 복사/복제/삭제
// 편집기 표면·여백(텍스트 글자 위가 아닌 곳)에서 드래그하면 파란 선택 사각형이 뜨고,
// 겹치는 최상위 블록(.bn-block-outer)을 파란 하이라이트로 강조한다.
// 텍스트 글자 위에서 시작한 드래그는 브라우저/ProseMirror 네이티브 텍스트 선택을 그대로 둔다.
import { blocksToMd } from "./convert.js";

const IGNORE_START_SELECTOR = [
  "button", "a", "input", "textarea", "select", "summary", "label",
  ".bn-side-menu", ".bn-suggestion-menu", ".bn-formatting-toolbar",
  ".bn-drag-handle-menu", ".bn-link-toolbar", ".bn-file-panel",
  ".mantine-Popover-dropdown", ".modal-backdrop", ".kdj-frame-bar",
  ".kdj-tabs-bar", ".kdj-leaf-edit-btn", ".blk-raw-bar", ".csel-panel",
].join(", ");

const DRAG_THRESHOLD_PX = 4;
const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_STEP_PX = 14;

function isPointOnText(x, y) {
  const range = document.caretRangeFromPoint
    ? document.caretRangeFromPoint(x, y)
    : (() => {
        const pos = document.caretPositionFromPoint?.(x, y);
        if (!pos) return null;
        const r = document.createRange();
        r.setStart(pos.offsetNode, pos.offset);
        r.setEnd(pos.offsetNode, pos.offset);
        return r;
      })();
  if (!range) return false;
  const node = range.startContainer;
  if (!node || node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return false;
  const len = node.textContent.length;
  if (!len) return false;
  // 실제 글자 영역(Bounding rect) 안인지 확인: 블록 우측 빈 여백 클릭은 텍스트 위가 아님
  const probe = document.createRange();
  const s = Math.max(0, Math.min(range.startOffset, len - 1));
  const e = Math.min(len, s + 1);
  probe.setStart(node, s);
  probe.setEnd(node, e);
  for (const r of probe.getClientRects()) {
    if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 4 && y <= r.bottom + 4) {
      return true;
    }
  }
  return false;
}

function getBlockIdOfEl(el) {
  if (!el) return null;
  if (el.dataset?.id) return el.dataset.id;
  const inner = el.querySelector(":scope > [data-node-view-wrapper] > [data-id], :scope > [data-id], :scope > .bn-block[data-id], [data-id]");
  return inner?.dataset?.id || null;
}

function getBlockBoxEl(el) {
  if (!el) return null;
  if (el.dataset?.id) return el;
  // BlockNote 0.59: layoutOnly 블록(callout·columns·tabs·syncBlock·templateButton)의 바깥
  // .bn-frame-node-view와 [data-node-view-wrapper]는 display:contents라 containing block이 되지 못한다.
  // 실제 박스를 갖는 data-id 요소를 반환해야 ::after 오버레이가 편집기 전체로 번지지 않는다.
  const inner = el.querySelector(":scope > [data-node-view-wrapper] > [data-id], :scope > [data-id], :scope > .bn-block[data-id], [data-id]");
  return inner || null;
}

function getTopBlockEls(rootEl) {
  const topGroup = rootEl.querySelector(".bn-editor > .bn-block-group");
  if (!topGroup) return [];
  return [...topGroup.children].map(getBlockBoxEl).filter((el) => !!el?.dataset?.id);
}

function cloneBlockForInsert(block) {
  return {
    type: block.type,
    props: { ...(block.props || {}) },
    ...(block.content !== undefined ? { content: structuredClone(block.content) } : {}),
    children: (block.children || []).map(cloneBlockForInsert),
  };
}

export function attachLassoSelection({ rootEl, editor, readOnly = false }) {
  if (!rootEl || !editor || typeof document === "undefined") return () => {};

  let selectedIds = [];
  let marqueeEl = null;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let lastEv = null;
  let scrollTimer = null;

  const paintSelection = () => {
    const idSet = new Set(selectedIds);
    for (const prev of rootEl.querySelectorAll(".kdj-bn-selected")) {
      if (!idSet.has(prev.dataset?.id)) prev.classList.remove("kdj-bn-selected");
    }
    for (const el of getTopBlockEls(rootEl)) {
      const id = getBlockIdOfEl(el);
      el.classList.toggle("kdj-bn-selected", !!id && idSet.has(id));
    }
    rootEl.classList.toggle("kdj-bn-has-selection", selectedIds.length > 0);
  };

  const clearSelection = () => {
    if (!selectedIds.length) return;
    selectedIds = [];
    paintSelection();
  };

  const removeMarquee = () => {
    marqueeEl?.remove();
    marqueeEl = null;
  };

  const stopScroll = () => {
    if (scrollTimer) {
      clearInterval(scrollTimer);
      scrollTimer = null;
    }
  };

  const updateMarquee = (clientX, clientY) => {
    if (!marqueeEl) {
      marqueeEl = document.createElement("div");
      marqueeEl.className = "kdj-bn-lasso-rect";
      marqueeEl.setAttribute("aria-hidden", "true");
      document.body.appendChild(marqueeEl);
    }
    const x1 = Math.min(startX, clientX);
    const x2 = Math.max(startX, clientX);
    const y1 = Math.min(startY, clientY);
    const y2 = Math.max(startY, clientY);
    Object.assign(marqueeEl.style, {
      left: `${x1}px`,
      top: `${y1}px`,
      width: `${Math.max(1, x2 - x1)}px`,
      height: `${Math.max(1, y2 - y1)}px`,
    });
    const next = [];
    for (const el of getTopBlockEls(rootEl)) {
      const id = getBlockIdOfEl(el);
      if (!id) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.right >= x1 && r.left <= x2 && r.bottom >= y1 && r.top <= y2) {
        next.push(id);
      }
    }
    selectedIds = next;
    paintSelection();
  };

  const isValidStartTarget = (target) => {
    if (!target || target.nodeType !== 1) return false;
    if (target.closest(IGNORE_START_SELECTOR)) return false;
    if (rootEl.contains(target)) return true;
    const noteDoc = rootEl.closest(".note-doc");
    if (noteDoc && noteDoc.contains(target)) {
      // 제목·날짜·메타 입력 필드 영역에서는 시작하지 않음
      if (target.closest("input, textarea, select, [data-role='nt-title'], .note-meta-row, .field-row")) return false;
      return true;
    }
    const main = rootEl.closest("main");
    if (main && main.contains(target) && !target.closest(".note-head, .modal-backdrop")) {
      // 본문 카드 좌우/하단 바깥 여백에서 시작 가능
      return true;
    }
    return false;
  };

  const onMove = (ev) => {
    if (!(ev.buttons & 1)) {
      onUp();
      return;
    }
    if (!dragging) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
      dragging = true;
      window.getSelection()?.removeAllRanges();
      // 입력 중 포커스/캐럿을 내려놓고 블록 선택 모드로 전환
      const active = document.activeElement;
      if (active && (rootEl.contains(active) || active === rootEl)) active.blur?.();
    }
    ev.preventDefault();
    lastEv = ev;
    updateMarquee(ev.clientX, ev.clientY);

    const dir = ev.clientY < AUTO_SCROLL_EDGE_PX ? -1
      : ev.clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX ? 1 : 0;
    if (!dir) { stopScroll(); return; }
    if (!scrollTimer) {
      scrollTimer = setInterval(() => {
        if (!lastEv) return;
        const d = lastEv.clientY < AUTO_SCROLL_EDGE_PX ? -1
          : lastEv.clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX ? 1 : 0;
        if (!d) { stopScroll(); return; }
        window.scrollBy(0, d * AUTO_SCROLL_STEP_PX);
        updateMarquee(lastEv.clientX, lastEv.clientY);
      }, 16);
    }
  };

  const onUp = () => {
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", onUp);
    stopScroll();
    removeMarquee();
    if (dragging) {
      // 직후 발생하는 합성 click이 선택을 곧바로 지우지 않게 한 틱 보호
      rootEl.dataset.lassoJustEnded = String(Date.now());
      window.getSelection()?.removeAllRanges();
    }
    dragging = false;
    lastEv = null;
  };

  const onPointerDown = (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (!rootEl.isConnected) return;
    const coarse = window.matchMedia?.("(pointer: coarse)").matches
      && !window.matchMedia?.("(pointer: fine)").matches;
    if (coarse) return;

    // 기존 선택이 있을 때 새 클릭은 일단 해제
    if (selectedIds.length) clearSelection();

    if (!isValidStartTarget(e.target)) return;
    // 텍스트 글자 위 클릭은 네이티브 텍스트 선택/캐럿 배치에 맡긴다
    if (rootEl.contains(e.target) && isPointOnText(e.clientX, e.clientY)) return;

    startX = e.clientX;
    startY = e.clientY;
    dragging = false;
    lastEv = null;
    document.addEventListener("pointermove", onMove, { passive: false });
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
  };

  const onClick = (e) => {
    const justEnded = Number(rootEl.dataset.lassoJustEnded || 0);
    if (justEnded && Date.now() - justEnded < 150) {
      delete rootEl.dataset.lassoJustEnded;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (selectedIds.length && !e.target.closest?.(".kdj-bn-selected")) {
      clearSelection();
    }
  };

  const onKeyDown = (e) => {
    if (!selectedIds.length) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      e.preventDefault();
      clearSelection();
      return;
    }
    const blocks = selectedIds.map((id) => editor.getBlock(id)).filter(Boolean);
    if (!blocks.length) {
      clearSelection();
      return;
    }
    if ((e.key === "Backspace" || e.key === "Delete") && !readOnly) {
      e.preventDefault();
      editor.removeBlocks(blocks.map((b) => b.id));
      clearSelection();
      return;
    }
    if (mod && e.key.toLowerCase() === "c") {
      e.preventDefault();
      const md = blocksToMd(blocks, null);
      navigator.clipboard?.writeText(md);
      return;
    }
    if (mod && e.key.toLowerCase() === "x" && !readOnly) {
      e.preventDefault();
      const md = blocksToMd(blocks, null);
      navigator.clipboard?.writeText(md);
      editor.removeBlocks(blocks.map((b) => b.id));
      clearSelection();
      return;
    }
    if (mod && e.key.toLowerCase() === "d" && !readOnly) {
      e.preventDefault();
      const last = blocks[blocks.length - 1];
      editor.insertBlocks(blocks.map(cloneBlockForInsert), last.id, "after");
      clearSelection();
    }
  };

  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown);

  return () => {
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", onUp);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown);
    stopScroll();
    removeMarquee();
    clearSelection();
  };
}
