// 노션 방식 마우스 드래그(올가미) 다중 블록 선택 + 콜아웃 테두리 클릭 선택/드래그 이동
// + 선택 블록 일괄 복사/복제/삭제
import {
  writeBlocksToClipboard,
  blocksToClipboardHtml,
  blocksToClipboardText,
  parseClipboardDataToBlocks,
  insertPastedBlocks,
} from "./clipboard.js";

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

function isEmptyPlaceholder(block) {
  return block?.type === "paragraph"
    && (!block.content || block.content.length === 0)
    && (!block.children || block.children.length === 0);
}

function getCalloutGroupEl(calloutEl) {
  const slot = calloutEl?.querySelector(":scope > .kdj-callout-slot");
  if (!slot) return null;
  return slot.querySelector(":scope > [data-node-view-content-react]") || slot;
}

function getToggleParts(el) {
  if (!el) return null;
  const frame = el.querySelector(":scope > .bn-block > .bn-toggle-frame");
  if (!frame) return null;
  const btn = frame.querySelector(":scope > .bn-toggle-button");
  const slot = frame.querySelector(":scope > .bn-toggle-slot");
  const content = slot?.querySelector(":scope > .bn-block-content");
  const group = slot?.querySelector(":scope > .bn-block-group");
  if (!content) return null;
  const isToggle = content.dataset?.isToggleable === "true" || content.dataset?.contentType === "toggleListItem";
  if (!isToggle) return null;
  return {
    frame,
    btn,
    content,
    group,
    expanded: btn ? btn.getAttribute("aria-expanded") !== "false" : true,
  };
}

function getDirectChildBoxEls(groupEl) {
  if (!groupEl) return [];
  return [...groupEl.children].map(getBlockBoxEl).filter((el) => !!el?.dataset?.id);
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
  let pendingMove = null; // { anchorId, dragIds, anchorEl, anchorRect, startX, startY, offsetX, offsetY }
  let ghostEl = null;
  let indicatorEl = null;
  let dropBoxEl = null;
  let dropRingEl = null;
  let dropTarget = null;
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

  const hideDropOverlays = () => {
    if (indicatorEl) indicatorEl.style.display = "none";
    if (dropBoxEl) dropBoxEl.style.display = "none";
    if (dropRingEl) dropRingEl.style.display = "none";
  };

  const removeMoveUi = () => {
    ghostEl?.remove();
    ghostEl = null;
    indicatorEl?.remove();
    indicatorEl = null;
    dropBoxEl?.remove();
    dropBoxEl = null;
    dropRingEl?.remove();
    dropRingEl = null;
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

  const sameSliceAt = (arr, sub, startIdx) =>
    sub.every((id, i) => arr[startIdx + i] === id);

  const wouldTreeChange = (dragIds, target) => {
    if (!target) return false;
    const dragIdSet = new Set(dragIds);
    if (target.placement === "into") {
      const container = editor.getBlock(target.targetId);
      if (!container) return false;
      const kids = (container.children || []).map((b) => b.id);
      if (!kids.length) return true;
      const allInSame = dragIds.every((id) => kids.includes(id));
      if (!allInSame) return true;
      const ordered = kids.filter((id) => dragIdSet.has(id));
      if (target.intoPos === "start") return !sameSliceAt(kids, ordered, 0);
      return !sameSliceAt(kids, ordered, kids.length - ordered.length);
    }
    const targetLoc = findBlockLocation(editor.document, target.targetId);
    if (!targetLoc) return false;
    const beforeIds = targetLoc.siblings.map((b) => b.id);
    if (!dragIds.every((id) => beforeIds.includes(id))) return true;
    const moved = beforeIds.filter((id) => dragIdSet.has(id));
    const remaining = beforeIds.filter((id) => !dragIdSet.has(id));
    const idx = remaining.indexOf(target.targetId);
    if (idx < 0) return false;
    const insertAt = target.placement === "after" ? idx + 1 : idx;
    const afterIds = [...remaining.slice(0, insertAt), ...moved, ...remaining.slice(insertAt)];
    return afterIds.some((id, i) => id !== beforeIds[i]);
  };

  const makeBoxDrop = (targetId, intoPos, rect, label, opts = {}) => ({
    kind: "box",
    targetId,
    placement: "into",
    intoPos,
    boxRect: rect,
    label,
    expandToggleId: opts.expandToggleId || null,
  });

  const makeLineDrop = (targetId, placement, lineY, left, width, parentRect = null) => ({
    kind: "line",
    targetId,
    placement,
    lineY,
    left,
    width,
    parentRect,
  });

  const resolveChildrenDrop = (groupEl, x, y, blocked, containerRect, containerId = null, containerType = null) => {
    const rawItems = getDirectChildBoxEls(groupEl)
      .map((el) => ({ el, id: el.dataset?.id, rect: el.getBoundingClientRect() }))
      .filter((item) => item.id && !blocked.has(item.id) && (item.rect.width > 0 || item.rect.height > 0));

    if (!rawItems.length) return null;

    // 1) 커서가 직접 올라가 있는 자식 블록(토글/콜아웃/일반 블록) 우선 판정
    for (let i = 0; i < rawItems.length; i++) {
      const cur = rawItems[i];
      const r = cur.rect;
      const hitLeft = containerRect ? containerRect.left : r.left;
      const hitRight = containerRect ? containerRect.right : r.right;
      if (x < hitLeft || x > hitRight) continue;
      if (y < r.top || y > r.bottom) continue;

      // 1-a) 중첩 콜아웃: 상·하 가장자리는 앞/뒤, 내부는 재귀 탐색(또는 콜아웃 안에 넣기)
      if (cur.el.classList.contains("kdj-callout")) {
        const edge = Math.min(12, Math.max(6, Math.round(r.height * 0.22)));
        if (y <= r.top + edge) {
          const prev = i > 0 ? rawItems[i - 1] : null;
          const lineY = prev ? (prev.rect.bottom + r.top) / 2 : r.top - 2;
          return makeLineDrop(cur.id, "before", lineY, r.left, r.width, containerRect);
        }
        if (y >= r.bottom - edge) {
          const next = i < rawItems.length - 1 ? rawItems[i + 1] : null;
          const lineY = next ? (r.bottom + next.rect.top) / 2 : r.bottom + 2;
          return makeLineDrop(cur.id, "after", lineY, r.left, r.width, containerRect);
        }
        return resolveCalloutDrop(cur.el, x, y, blocked);
      }

      // 1-b) 토글 제목(heading[isToggleable=true]) / 일반 토글(toggleListItem)
      const tog = getToggleParts(cur.el);
      if (tog) {
        const fr = tog.frame.getBoundingClientRect();
        const cr = tog.content.getBoundingClientRect();
        const headerTop = fr.top;
        const headerBottom = cr.bottom;
        const headerH = Math.max(20, headerBottom - headerTop);
        const edge = Math.min(7, Math.max(4, Math.round(headerH * 0.2)));
        if (y <= headerTop + edge) {
          const prev = i > 0 ? rawItems[i - 1] : null;
          const lineY = prev ? (prev.rect.bottom + r.top) / 2 : headerTop - 2;
          return makeLineDrop(cur.id, "before", lineY, fr.left, fr.width, containerRect);
        }
        if (y <= headerBottom - edge) {
          return makeBoxDrop(
            cur.id,
            "start",
            { left: fr.left, top: headerTop, width: fr.width, height: headerH },
            "토글 안에 넣기",
            { expandToggleId: !tog.expanded ? cur.id : null },
          );
        }
        if (tog.expanded && tog.group) {
          const gr = tog.group.getBoundingClientRect();
          if (gr.height > 0 && y >= gr.top) {
            const inner = resolveChildrenDrop(tog.group, x, y, blocked, {
              left: fr.left,
              top: headerTop,
              right: fr.right,
              bottom: fr.bottom,
              width: fr.width,
              height: fr.height,
            }, cur.id, "toggle");
            if (inner) return inner;
          }
        }
        if (y <= headerBottom) {
          return makeBoxDrop(
            cur.id,
            "start",
            { left: fr.left, top: headerTop, width: fr.width, height: headerH },
            "토글 안에 넣기",
            { expandToggleId: !tog.expanded ? cur.id : null },
          );
        }
        const next = i < rawItems.length - 1 ? rawItems[i + 1] : null;
        const lineY = next ? (r.bottom + next.rect.top) / 2 : r.bottom + 2;
        return makeLineDrop(cur.id, "after", lineY, fr.left, fr.width, containerRect);
      }

      // 1-c) 컨테이너(콜아웃/토글) 안 일반 블록 → 들여쓰기된 수평 드롭선
      if (containerRect) {
        if (y < r.top + r.height / 2) {
          const prev = i > 0 ? rawItems[i - 1] : null;
          const lineY = prev ? (prev.rect.bottom + r.top) / 2 : r.top - 2;
          return makeLineDrop(cur.id, "before", lineY, r.left, r.width, containerRect);
        }
        const next = i < rawItems.length - 1 ? rawItems[i + 1] : null;
        const lineY = next ? (r.bottom + next.rect.top) / 2 : r.bottom + 2;
        return makeLineDrop(cur.id, "after", lineY, r.left, r.width, containerRect);
      }
    }

    // 2) 콜아웃/토글 내부 빈 영역(패딩·하단 여백) → 해당 컨테이너 안에 넣기
    if (containerId && containerRect) {
      return makeBoxDrop(
        containerId,
        "end",
        containerRect,
        containerType === "toggle" ? "토글 안에 넣기" : "콜아웃 안에 넣기",
      );
    }

    // 3) 최상위 블록 사이/바깥 여백 → 가장 가까운 최상위 형제 앞/뒤
    for (let i = 0; i < rawItems.length; i++) {
      const cur = rawItems[i];
      const mid = cur.rect.top + cur.rect.height / 2;
      if (y < mid) {
        const prev = i > 0 ? rawItems[i - 1] : null;
        const lineY = prev ? (prev.rect.bottom + cur.rect.top) / 2 : cur.rect.top - 2;
        return makeLineDrop(cur.id, "before", lineY, cur.rect.left, cur.rect.width);
      }
    }
    const last = rawItems[rawItems.length - 1];
    return makeLineDrop(last.id, "after", last.rect.bottom + 2, last.rect.left, last.rect.width);
  };

  const resolveCalloutDrop = (calloutEl, x, y, blocked) => {
    const id = calloutEl.dataset?.id;
    const r = calloutEl.getBoundingClientRect();
    const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    const block = id ? editor.getBlock(id) : null;
    const slot = calloutEl.querySelector(":scope > .kdj-callout-slot");
    const sr = slot?.getBoundingClientRect();
    const onlyEmpty = !!block && block.children?.length === 1 && isEmptyPlaceholder(block.children[0]);

    // 패딩(좌우 테두리 안쪽) 또는 빈 콜아웃은 바로 "콜아웃 안에 넣기"
    const inSlot = sr && sr.width > 0 && sr.height > 0 && x >= sr.left && x <= sr.right && y >= sr.top && y <= sr.bottom;
    if (onlyEmpty || !inSlot) {
      return makeBoxDrop(id, "end", box, "콜아웃 안에 넣기");
    }

    const groupEl = getCalloutGroupEl(calloutEl);
    const inner = resolveChildrenDrop(groupEl, x, y, blocked, box, id, "callout");
    return inner || makeBoxDrop(id, "end", box, "콜아웃 안에 넣기");
  };

  const findDropTargetAt = (x, y, dragIds) => {
    const blocked = new Set();
    for (const id of dragIds) collectSubtreeIds(editor.getBlock(id), blocked);
    const topGroup = rootEl.querySelector(".bn-editor > .bn-block-group");
    if (!topGroup) return null;
    return resolveChildrenDrop(topGroup, x, y, blocked, null, null, null);
  };

  const updateDropTarget = (clientX, clientY) => {
    if (!pendingMove || !ghostEl) return;
    Object.assign(ghostEl.style, {
      left: `${clientX - pendingMove.offsetX}px`,
      top: `${clientY - pendingMove.offsetY}px`,
    });
    const next = findDropTargetAt(clientX, clientY, pendingMove.dragIds);
    if (!next || !wouldTreeChange(pendingMove.dragIds, next)) {
      dropTarget = null;
      hideDropOverlays();
      return;
    }

    dropTarget = next;
    if (next.kind === "box") {
      if (indicatorEl) indicatorEl.style.display = "none";
      if (dropRingEl) dropRingEl.style.display = "none";
      if (!dropBoxEl) {
        dropBoxEl = document.createElement("div");
        dropBoxEl.className = "kdj-bn-drop-box";
        dropBoxEl.setAttribute("aria-hidden", "true");
        const pill = document.createElement("span");
        pill.className = "kdj-bn-drop-label";
        dropBoxEl.appendChild(pill);
        document.body.appendChild(dropBoxEl);
      }
      const pill = dropBoxEl.querySelector(".kdj-bn-drop-label");
      if (pill) pill.textContent = next.label || "여기에 넣기";
      Object.assign(dropBoxEl.style, {
        display: "block",
        left: `${next.boxRect.left}px`,
        top: `${next.boxRect.top}px`,
        width: `${next.boxRect.width}px`,
        height: `${next.boxRect.height}px`,
      });
      return;
    }

    if (dropBoxEl) dropBoxEl.style.display = "none";
    if (!indicatorEl) {
      indicatorEl = document.createElement("div");
      indicatorEl.className = "kdj-bn-drop-indicator";
      indicatorEl.setAttribute("aria-hidden", "true");
      document.body.appendChild(indicatorEl);
    }
    Object.assign(indicatorEl.style, {
      display: "block",
      left: `${next.left}px`,
      top: `${next.lineY - 1.5}px`,
      width: `${next.width}px`,
    });

    if (next.parentRect) {
      if (!dropRingEl) {
        dropRingEl = document.createElement("div");
        dropRingEl.className = "kdj-bn-drop-parent-ring";
        dropRingEl.setAttribute("aria-hidden", "true");
        document.body.appendChild(dropRingEl);
      }
      Object.assign(dropRingEl.style, {
        display: "block",
        left: `${next.parentRect.left}px`,
        top: `${next.parentRect.top}px`,
        width: `${next.parentRect.width}px`,
        height: `${next.parentRect.height}px`,
      });
    } else if (dropRingEl) {
      dropRingEl.style.display = "none";
    }
  };

  const commitMove = (dragIds, drop) => {
    if (!drop || !dragIds.length) return;
    const blocks = dragIds.map((id) => editor.getBlock(id)).filter(Boolean);
    if (!blocks.length) return;
    const blocked = new Set();
    for (const b of blocks) collectSubtreeIds(b, blocked);
    if (blocked.has(drop.targetId)) return;

    const firstLoc = findBlockLocation(editor.document, blocks[0].id);
    const srcParentId = firstLoc?.parentId || null;
    const srcParentBlock = srcParentId ? editor.getBlock(srcParentId) : null;
    const shouldRestoreSrcEmpty =
      !!srcParentBlock
      && srcParentBlock.type === "callout"
      && !blocked.has(srcParentId)
      && (srcParentBlock.children || []).every((ch) => blocked.has(ch.id));

    const originalIds = blocks.map((b) => b.id);
    const freshClones = blocks.map((b) => cloneBlockForInsert(b, false));
    let movedIds = [];
    editor.transact(() => {
      // 원본 삭제 전에 새 ID로 먼저 삽입해야 부모 콜아웃 정규화 등으로
      // drop.targetId(특히 부모 앞/뒤로 꺼낼 때)가 사라지는 문제를 원천 차단한다.
      let inserted = [];
      if (drop.placement === "into") {
        const container = editor.getBlock(drop.targetId);
        if (!container) return;
        const onlyEmpty =
          container.type === "callout"
          && container.children?.length === 1
          && isEmptyPlaceholder(container.children[0]);
        if (onlyEmpty) {
          const placeholderId = container.children[0].id;
          inserted = editor.insertBlocks(freshClones, placeholderId, "after");
          editor.removeBlocks([placeholderId]);
        } else if (!container.children?.length) {
          editor.updateBlock(container.id, { children: freshClones });
          inserted = editor.getBlock(container.id)?.children || [];
        } else if (drop.intoPos === "start") {
          inserted = editor.insertBlocks(freshClones, container.children[0].id, "before");
        } else {
          inserted = editor.insertBlocks(freshClones, container.children[container.children.length - 1].id, "after");
        }
      } else {
        inserted = editor.insertBlocks(freshClones, drop.targetId, drop.placement);
      }

      if (shouldRestoreSrcEmpty) {
        editor.updateBlock(srcParentId, {
          children: [{ type: "paragraph", props: {}, content: [], children: [] }],
        });
      } else {
        editor.removeBlocks(originalIds);
      }
      movedIds = (inserted || []).map((b) => b.id);
    });

    selectedIds = movedIds;
    requestAnimationFrame(() => {
      if (drop.expandToggleId) {
        const tEl = rootEl.querySelector(`[data-id="${CSS.escape(drop.expandToggleId)}"]`);
        const btn = tEl?.querySelector(":scope > .bn-block > .bn-toggle-frame > .bn-toggle-button[aria-expanded='false']");
        btn?.click();
      }
      requestAnimationFrame(() => paintSelection());
    });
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
      writeBlocksToClipboard(blocks);
      return;
    }
    if (mod && e.key.toLowerCase() === "x" && !readOnly) {
      e.preventDefault();
      writeBlocksToClipboard(blocks);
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

  const onCopyOrCut = (e, isCut) => {
    if (!selectedIds.length) return;
    if (isCut && readOnly) return;
    const t = document.activeElement;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    const blocks = selectedIds.map((id) => editor.getBlock(id)).filter(Boolean);
    if (!blocks.length) return;
    e.preventDefault();
    e.clipboardData?.setData("text/html", blocksToClipboardHtml(blocks));
    e.clipboardData?.setData("text/plain", blocksToClipboardText(blocks));
    if (isCut) {
      editor.removeBlocks(blocks.map((b) => b.id));
      clearSelection();
    }
  };
  const onCopy = (e) => onCopyOrCut(e, false);
  const onCut = (e) => onCopyOrCut(e, true);
  const onPaste = (e) => {
    if (!selectedIds.length || readOnly) return;
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
    const parsed = parseClipboardDataToBlocks(e.clipboardData);
    if (!parsed?.length) return;
    e.preventDefault();
    e.stopPropagation();
    const lastId = selectedIds[selectedIds.length - 1];
    insertPastedBlocks(editor, parsed, lastId);
    clearSelection();
  };

  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointermove", onHoverMove, { passive: true });
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("copy", onCopy);
  document.addEventListener("cut", onCut);
  document.addEventListener("paste", onPaste, true);

  return () => {
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("pointermove", onHoverMove);
    detachDragListeners();
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("copy", onCopy);
    document.removeEventListener("cut", onCut);
    document.removeEventListener("paste", onPaste, true);
    stopScroll();
    removeMarquee();
    removeMoveUi();
    setBorderHover(null);
    clearSelection();
  };
}
