// 노션 방식 마우스 드래그(올가미) 다중 블록 선택 + 콜아웃 테두리 클릭 선택/드래그 이동
// + 선택 블록 일괄 복사/복제/삭제
import { blocksToMd } from "./convert.js";

const IGNORE_START_SELECTOR = [
  "button", "a", "input", "textarea", "select", "summary", "label",
  ".bn-side-menu", ".bn-suggestion-menu", ".bn-formatting-toolbar",
  ".bn-drag-handle-menu", ".bn-link-toolbar", ".bn-file-panel",
  ".mantine-Popover-dropdown", ".modal-backdrop", ".kdj-frame-bar",
  ".kdj-tabs-bar", ".kdj-leaf-edit-btn", ".blk-raw-bar", ".csel-panel",
].join(", ");

const DRAG_THRESHOLD_PX = 4;
const CALLOUT_BORDER_OUTER_PX = 3;
const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_STEP_PX = 14;
const GHOST_MAX_HEIGHT_PX = 280;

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

function findBlockLocation(list, targetId, parentId = null) {
  for (let i = 0; i < (list || []).length; i++) {
    const b = list[i];
    if (b.id === targetId) return { parentId, siblings: list, index: i, block: b };
    if (b.children?.length) {
      const hit = findBlockLocation(b.children, targetId, b.id);
      if (hit) return hit;
    }
  }
  return null;
}

function collectSubtreeIds(block, out = new Set()) {
  if (!block) return out;
  out.add(block.id);
  for (const ch of block.children || []) collectSubtreeIds(ch, out);
  return out;
}

function getSiblingBoxEls(rootEl, editor, parentId) {
  if (!parentId) return getTopBlockEls(rootEl);
  const parentEl = rootEl.querySelector(`[data-id="${CSS.escape(parentId)}"]`);
  const group = parentEl?.querySelector(":scope > .bn-block-group, :scope > div > .bn-block-group, .bn-block-group");
  if (!group) return [];
  return [...group.children].map(getBlockBoxEl).filter((el) => !!el?.dataset?.id);
}

function isInCalloutBorderBand(calloutEl, x, y) {
  const r = calloutEl.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  if (
    x < r.left - CALLOUT_BORDER_OUTER_PX || x > r.right + CALLOUT_BORDER_OUTER_PX
    || y < r.top - CALLOUT_BORDER_OUTER_PX || y > r.bottom + CALLOUT_BORDER_OUTER_PX
  ) {
    return false;
  }
  const slot = calloutEl.querySelector(":scope > .kdj-callout-slot");
  if (slot) {
    const sr = slot.getBoundingClientRect();
    if (sr.width > 0 && sr.height > 0 && x >= sr.left && x <= sr.right && y >= sr.top && y <= sr.bottom) {
      return false;
    }
  }
  return true;
}

// 중첩 콜아웃은 안쪽 콜아웃 테두리가 우선되도록 DOM 깊이 내림차순으로 검사
function findCalloutBorderTarget(rootEl, target, x, y) {
  if (!target || target.nodeType !== 1) return null;
  if (target.closest(IGNORE_START_SELECTOR)) return null;
  const direct = target.closest?.(".kdj-callout");
  if (direct && rootEl.contains(direct) && direct.dataset?.id && isInCalloutBorderBand(direct, x, y)) {
    return { el: direct, id: direct.dataset.id };
  }
  // 콜아웃 1px 테두리 바깥 3px 허용 구간에서 클릭/드래그 시작한 경우 탐색
  const candidates = [...rootEl.querySelectorAll(".kdj-callout[data-id]")].reverse();
  for (const el of candidates) {
    if (isInCalloutBorderBand(el, x, y)) {
      return { el, id: el.dataset.id };
    }
  }
  return null;
}

function cloneBlockForInsert(block, keepId = false) {
  return {
    ...(keepId && block.id ? { id: block.id } : {}),
    type: block.type,
    props: { ...(block.props || {}) },
    ...(block.content !== undefined ? { content: structuredClone(block.content) } : {}),
    children: (block.children || []).map((ch) => cloneBlockForInsert(ch, keepId)),
  };
}

function isCoarseOnly() {
  return !!window.matchMedia?.("(pointer: coarse)").matches
    && !window.matchMedia?.("(pointer: fine)").matches;
}

export function attachLassoSelection({ rootEl, editor, readOnly = false }) {
  if (!rootEl || !editor || typeof document === "undefined") return () => {};

  let selectedIds = [];
  let marqueeEl = null;
  let mode = null; // null | "lasso" | "move"
  let pendingLasso = false;
  let pendingMove = null; // { anchorId, dragIds, parentId, anchorEl, anchorRect, startX, startY, offsetX, offsetY }
  let ghostEl = null;
  let indicatorEl = null;
  let dropTarget = null; // { targetId, placement, lineY, left, width }
  let hoverBorderEl = null;
  let startX = 0;
  let startY = 0;
  let lastEv = null;
  let scrollTimer = null;

  const isSelected = (id) => selectedIds.includes(id);

  const paintSelection = () => {
    const idSet = new Set(selectedIds);
    for (const prev of rootEl.querySelectorAll(".kdj-bn-selected")) {
      if (!idSet.has(prev.dataset?.id)) prev.classList.remove("kdj-bn-selected");
    }
    for (const el of getTopBlockEls(rootEl)) {
      const id = getBlockIdOfEl(el);
      el.classList.toggle("kdj-bn-selected", !!id && idSet.has(id));
    }
    // 중첩 콜아웃 등 최상위 외의 직접 선택 블록도 강조 유지
    for (const id of idSet) {
      const el = rootEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (el) el.classList.add("kdj-bn-selected");
    }
    rootEl.classList.toggle("kdj-bn-has-selection", selectedIds.length > 0);
  };

  const setBorderHover = (el) => {
    if (hoverBorderEl === el) return;
    hoverBorderEl?.classList.remove("is-border-hover");
    hoverBorderEl = el || null;
    hoverBorderEl?.classList.add("is-border-hover");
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

  const removeMoveUi = () => {
    ghostEl?.remove();
    ghostEl = null;
    indicatorEl?.remove();
    indicatorEl = null;
    for (const el of rootEl.querySelectorAll(".kdj-bn-dragging")) {
      el.classList.remove("kdj-bn-dragging");
    }
    document.body.classList.remove("kdj-bn-is-dragging");
    dropTarget = null;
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

  const buildDragGhost = (anchorEl, anchorRect, count) => {
    const ghost = document.createElement("div");
    ghost.className = "kdj-bn-drag-ghost";
    ghost.setAttribute("aria-hidden", "true");
    const clone = anchorEl.cloneNode(true);
    clone.classList.remove("kdj-bn-selected", "kdj-bn-dragging", "is-border-hover");
    clone.removeAttribute("data-id");
    clone.querySelectorAll("[data-id]").forEach((n) => n.removeAttribute("data-id"));
    clone.querySelectorAll("[contenteditable]").forEach((n) => n.setAttribute("contenteditable", "false"));
    clone.querySelectorAll(".kdj-frame-bar").forEach((n) => n.remove());
    const origChecks = anchorEl.querySelectorAll('input[type="checkbox"]');
    const cloneChecks = clone.querySelectorAll('input[type="checkbox"]');
    cloneChecks.forEach((chk, i) => {
      chk.checked = !!origChecks[i]?.checked;
      chk.tabIndex = -1;
    });
    ghost.appendChild(clone);
    if (count > 1) {
      const badge = document.createElement("div");
      badge.className = "kdj-bn-drag-badge";
      badge.textContent = `${count}개 블록 이동`;
      ghost.appendChild(badge);
    }
    Object.assign(ghost.style, {
      width: `${anchorRect.width}px`,
      maxHeight: `${GHOST_MAX_HEIGHT_PX}px`,
    });
    document.body.appendChild(ghost);
    return ghost;
  };

  const wouldOrderChange = (siblings, dragIdSet, targetId, placement) => {
    const beforeIds = siblings.map((b) => b.id);
    const moved = beforeIds.filter((id) => dragIdSet.has(id));
    const remaining = beforeIds.filter((id) => !dragIdSet.has(id));
    const idx = remaining.indexOf(targetId);
    if (idx < 0) return false;
    const insertAt = placement === "after" ? idx + 1 : idx;
    const afterIds = [...remaining.slice(0, insertAt), ...moved, ...remaining.slice(insertAt)];
    return afterIds.some((id, i) => id !== beforeIds[i]);
  };

  const updateDropTarget = (clientX, clientY) => {
    if (!pendingMove || !ghostEl) return;
    Object.assign(ghostEl.style, {
      left: `${clientX - pendingMove.offsetX}px`,
      top: `${clientY - pendingMove.offsetY}px`,
    });
    const loc = findBlockLocation(editor.document, pendingMove.anchorId);
    if (!loc) {
      dropTarget = null;
      if (indicatorEl) indicatorEl.style.display = "none";
      return;
    }
    const dragIdSet = new Set(pendingMove.dragIds);
    const siblingEls = getSiblingBoxEls(rootEl, editor, loc.parentId);
    const nonDragged = siblingEls
      .map((el) => ({ el, id: el.dataset?.id, rect: el.getBoundingClientRect() }))
      .filter((item) => item.id && !dragIdSet.has(item.id) && (item.rect.width > 0 || item.rect.height > 0));

    if (!nonDragged.length) {
      dropTarget = null;
      if (indicatorEl) indicatorEl.style.display = "none";
      return;
    }

    let chosen = null;
    for (let i = 0; i < nonDragged.length; i++) {
      const cur = nonDragged[i];
      const mid = cur.rect.top + cur.rect.height / 2;
      if (clientY < mid) {
        const prev = i > 0 ? nonDragged[i - 1] : null;
        const lineY = prev ? (prev.rect.bottom + cur.rect.top) / 2 : cur.rect.top - 2;
        chosen = { targetId: cur.id, placement: "before", lineY, left: cur.rect.left, width: cur.rect.width };
        break;
      }
    }
    if (!chosen) {
      const last = nonDragged[nonDragged.length - 1];
      chosen = {
        targetId: last.id,
        placement: "after",
        lineY: last.rect.bottom + 2,
        left: last.rect.left,
        width: last.rect.width,
      };
    }

    if (!wouldOrderChange(loc.siblings, dragIdSet, chosen.targetId, chosen.placement)) {
      dropTarget = null;
      if (indicatorEl) indicatorEl.style.display = "none";
      return;
    }

    dropTarget = chosen;
    if (!indicatorEl) {
      indicatorEl = document.createElement("div");
      indicatorEl.className = "kdj-bn-drop-indicator";
      indicatorEl.setAttribute("aria-hidden", "true");
      document.body.appendChild(indicatorEl);
    }
    Object.assign(indicatorEl.style, {
      display: "block",
      left: `${chosen.left}px`,
      top: `${chosen.lineY - 1.5}px`,
      width: `${chosen.width}px`,
    });
  };

  const commitMove = (dragIds, drop) => {
    if (!drop || !dragIds.length) return;
    const blocks = dragIds.map((id) => editor.getBlock(id)).filter(Boolean);
    if (!blocks.length) return;
    const blocked = new Set();
    for (const b of blocks) collectSubtreeIds(b, blocked);
    if (blocked.has(drop.targetId)) return;

    const clones = blocks.map((b) => cloneBlockForInsert(b, true));
    let movedIds = [];
    editor.transact(() => {
      editor.removeBlocks(blocks.map((b) => b.id));
      const inserted = editor.insertBlocks(clones, drop.targetId, drop.placement);
      movedIds = (inserted || []).map((b) => b.id);
    });
    selectedIds = movedIds.length ? movedIds : blocks.map((b) => b.id);
    requestAnimationFrame(() => paintSelection());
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

  const detachDragListeners = () => {
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", onCancel);
  };

  const startAutoScroll = () => {
    if (scrollTimer) return;
    scrollTimer = setInterval(() => {
      if (!lastEv) return;
      const d = lastEv.clientY < AUTO_SCROLL_EDGE_PX ? -1
        : lastEv.clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX ? 1 : 0;
      if (!d) { stopScroll(); return; }
      window.scrollBy(0, d * AUTO_SCROLL_STEP_PX);
      if (mode === "lasso") updateMarquee(lastEv.clientX, lastEv.clientY);
      else if (mode === "move") updateDropTarget(lastEv.clientX, lastEv.clientY);
    }, 16);
  };

  const onMove = (ev) => {
    if (!(ev.buttons & 1)) {
      onUp();
      return;
    }
    if (!mode) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
      if (pendingMove) {
        if (readOnly) {
          pendingMove = null;
          detachDragListeners();
          return;
        }
        mode = "move";
        setBorderHover(null);
        ghostEl = buildDragGhost(pendingMove.anchorEl, pendingMove.anchorRect, pendingMove.dragIds.length);
        for (const id of pendingMove.dragIds) {
          const el = rootEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
          el?.classList.add("kdj-bn-dragging");
        }
        document.body.classList.add("kdj-bn-is-dragging");
      } else if (pendingLasso) {
        mode = "lasso";
        window.getSelection()?.removeAllRanges();
        // 입력 중 포커스/캐럿을 내려놓고 블록 선택 모드로 전환
        const active = document.activeElement;
        if (active && (rootEl.contains(active) || active === rootEl)) active.blur?.();
      } else {
        return;
      }
    }
    ev.preventDefault();
    lastEv = ev;
    if (mode === "lasso") updateMarquee(ev.clientX, ev.clientY);
    else if (mode === "move") updateDropTarget(ev.clientX, ev.clientY);

    const dir = ev.clientY < AUTO_SCROLL_EDGE_PX ? -1
      : ev.clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX ? 1 : 0;
    if (!dir) stopScroll();
    else startAutoScroll();
  };

  const finishInteraction = (commit) => {
    detachDragListeners();
    stopScroll();
    const prevMode = mode;
    const moveInfo = pendingMove;
    const drop = dropTarget;
    if (prevMode === "lasso") removeMarquee();
    if (prevMode === "move") removeMoveUi();
    if (prevMode === "lasso" || prevMode === "move" || moveInfo) {
      // 직후 발생하는 합성 click이 선택을 곧바로 지우지 않게 한 틱 보호
      rootEl.dataset.lassoJustEnded = String(Date.now());
      window.getSelection()?.removeAllRanges();
    }
    mode = null;
    pendingLasso = false;
    pendingMove = null;
    lastEv = null;
    if (commit && prevMode === "move" && moveInfo && drop) {
      commitMove(moveInfo.dragIds, drop);
    }
  };

  const onUp = () => finishInteraction(true);
  const onCancel = () => finishInteraction(false);

  const onHoverMove = (e) => {
    if (mode || pendingMove || pendingLasso || e.pointerType !== "mouse" || isCoarseOnly()) return;
    if (!rootEl.isConnected) { setBorderHover(null); return; }
    const hit = findCalloutBorderTarget(rootEl, e.target, e.clientX, e.clientY);
    if (hit && !isPointOnText(e.clientX, e.clientY)) setBorderHover(hit.el);
    else setBorderHover(null);
  };

  const onPointerDown = (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (!rootEl.isConnected || isCoarseOnly()) return;

    // 1) 콜아웃 테두리 클릭/드래그: 즉시 선택 + 움직이면 위치 이동
    const borderHit = findCalloutBorderTarget(rootEl, e.target, e.clientX, e.clientY);
    if (borderHit && !isPointOnText(e.clientX, e.clientY)) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      const active = document.activeElement;
      if (active && (rootEl.contains(active) || active === rootEl)) active.blur?.();

      const loc = findBlockLocation(editor.document, borderHit.id);
      if (isSelected(borderHit.id) && selectedIds.length > 1 && loc) {
        const selSet = new Set(selectedIds);
        const siblingDragIds = loc.siblings.map((b) => b.id).filter((id) => selSet.has(id));
        selectedIds = siblingDragIds.length ? siblingDragIds : [borderHit.id];
      } else if (!isSelected(borderHit.id)) {
        selectedIds = [borderHit.id];
      }
      paintSelection();

      const rect = borderHit.el.getBoundingClientRect();
      const dragIds = selectedIds.length && loc
        ? loc.siblings.map((b) => b.id).filter((id) => selectedIds.includes(id))
        : [borderHit.id];
      startX = e.clientX;
      startY = e.clientY;
      mode = null;
      pendingLasso = false;
      pendingMove = readOnly ? null : {
        anchorId: borderHit.id,
        dragIds: dragIds.length ? dragIds : [borderHit.id],
        anchorEl: borderHit.el,
        anchorRect: rect,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: Math.max(0, Math.min(e.clientX - rect.left, rect.width)),
        offsetY: Math.max(0, Math.min(e.clientY - rect.top, GHOST_MAX_HEIGHT_PX - 12)),
      };
      lastEv = null;
      document.addEventListener("pointermove", onMove, { passive: false });
      document.addEventListener("pointerup", onUp);
      document.addEventListener("pointercancel", onCancel);
      return;
    }

    // 기존 선택이 있을 때 테두리 외 새 클릭은 일단 해제
    if (selectedIds.length) clearSelection();

    if (!isValidStartTarget(e.target)) return;
    // 텍스트 글자 위 클릭은 네이티브 텍스트 선택/캐럿 배치에 맡긴다
    if (rootEl.contains(e.target) && isPointOnText(e.clientX, e.clientY)) return;

    startX = e.clientX;
    startY = e.clientY;
    mode = null;
    pendingLasso = true;
    pendingMove = null;
    lastEv = null;
    document.addEventListener("pointermove", onMove, { passive: false });
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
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
    if (e.key === "Escape" && mode === "move") {
      e.preventDefault();
      finishInteraction(false);
      return;
    }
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
      editor.insertBlocks(blocks.map((b) => cloneBlockForInsert(b, false)), last.id, "after");
      clearSelection();
    }
  };

  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointermove", onHoverMove, { passive: true });
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown);

  return () => {
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("pointermove", onHoverMove);
    detachDragListeners();
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown);
    stopScroll();
    removeMarquee();
    removeMoveUi();
    setBorderHover(null);
    clearSelection();
  };
}
