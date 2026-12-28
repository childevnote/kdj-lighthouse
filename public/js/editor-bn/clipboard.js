// KDJ ↔ 노션 클립보드 양방향 변환기
// - 복사(내 노트 → 노션/외부/내 노트): <aside data-kdj-callout> 기반 semantic text/html + 태그 없는 clean text/plain 동시 기록
// - 붙여넣기(노션/외부/내 노트 → 내 노트): text/html의 콜아웃/토글/체크리스트 구조를 BlockNote의
//   prioritizeMarkdownOverHTML 기본 동작보다 먼저 감지·복원한다.
import { mdToBlocks, blocksToMd, nextBlockId } from "./convert.js";

const VALID_URL_RE = /^(https?:\/\/|mailto:|\/|#)/i;
const VALID_IMG_RE = /^(https?:\/\/|\/api\/files\/\d+|\/)/i;
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const LIST_TYPES = new Set(["bulletListItem", "numberedListItem", "checkListItem"]);
const KDJ_BLOCK_TAG_RE = /<(callout|toggle|columns|tabs|sync-block|template-button)\b/i;

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeHex(val) {
  const s = String(val || "").trim();
  return HEX_COLOR_RE.test(s) ? s : "";
}

function rgbToHexIfTinted(cssColor) {
  const s = String(cssColor || "").trim().toLowerCase();
  if (!s || s === "transparent" || s === "inherit" || s === "initial") return "";
  if (HEX_COLOR_RE.test(s)) {
    // 무채색(기본 회색/흰/검) 배경은 라이트/다크 자동 적응을 위해 빈 값으로 둔다
    const h = s.length === 4 ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` : s;
    const r = parseInt(h.slice(1, 3), 16);
    const g = parseInt(h.slice(3, 5), 16);
    const b = parseInt(h.slice(5, 7), 16);
    if (Math.max(r, g, b) - Math.min(r, g, b) < 12) return "";
    return h.slice(0, 7);
  }
  const m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (!m) return "";
  const alpha = m[4] == null ? 1 : Number(m[4]);
  if (alpha < 0.05) return "";
  const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
  // 노션 기본 회색/다크/화이트 콜아웃은 테마 적응을 위해 비워 둔다
  if (Math.max(r, g, b) - Math.min(r, g, b) < 12) return "";
  if (alpha < 0.9) return "";
  return "#" + [r, g, b].map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0")).join("");
}

// ---------- BlockNote → 클립보드 HTML / clean text ----------
function inlineToHtml(content) {
  if (typeof content === "string") return escHtml(content).replace(/\n/g, "<br>");
  if (!Array.isArray(content)) return "";
  return content.map((c) => {
    if (!c) return "";
    if (c.type === "link") {
      const href = VALID_URL_RE.test(c.href || "") ? c.href : "";
      const inner = inlineToHtml(c.content);
      return href ? `<a href="${escHtml(href)}">${inner}</a>` : inner;
    }
    if (c.type === "dateMention") {
      const date = c.props?.date || "";
      return date ? `<span data-date="${escHtml(date)}">@${escHtml(date)}</span>` : "";
    }
    if (c.type === "inlineMath") {
      const tex = c.props?.tex || "";
      return tex ? `<span data-tex="${escHtml(tex)}">$${escHtml(tex)}$</span>` : "";
    }
    if (c.type !== "text") return escHtml(c.props?.label || "");
    const raw = String(c.text ?? "");
    if (!raw) return "";
    let out = escHtml(raw).replace(/\n/g, "<br>");
    const st = c.styles || {};
    if (st.code) return `<code>${out}</code>`;
    if (st.bold) out = `<strong>${out}</strong>`;
    if (st.italic) out = `<em>${out}</em>`;
    if (st.strike) out = `<s>${out}</s>`;
    if (st.underline) out = `<u>${out}</u>`;
    const color = st.textColor && st.textColor !== "default" ? st.textColor : "";
    const bg = st.backgroundColor && st.backgroundColor !== "default" ? st.backgroundColor : "";
    if (color || bg) {
      const css = [color && `color:${escHtml(color)}`, bg && `background-color:${escHtml(bg)}`].filter(Boolean).join(";");
      out = `<span style="${css}">${out}</span>`;
    }
    return out;
  }).join("");
}

function listGroupToHtml(blocks, startIdx) {
  const type = blocks[startIdx].type;
  const tag = type === "numberedListItem" ? "ol" : "ul";
  const cls = type === "checkListItem" ? ' class="to-do-list"' : "";
  const items = [];
  let i = startIdx;
  while (i < blocks.length && blocks[i].type === type) {
    const b = blocks[i];
    const body = inlineToHtml(b.content);
    const kids = b.children?.length ? blocksToHtmlInner(b.children) : "";
    if (type === "checkListItem") {
      const checked = b.props?.checked ? " checked" : "";
      items.push(`<li data-checked="${b.props?.checked ? "true" : "false"}"><input type="checkbox"${checked}> ${body}${kids}</li>`);
    } else {
      items.push(`<li>${body}${kids}</li>`);
    }
    i++;
  }
  return { html: `<${tag}${cls}>${items.join("")}</${tag}>`, nextIdx: i };
}

function tableToHtml(block) {
  const tc = block.content;
  if (!tc || !Array.isArray(tc.rows) || !tc.rows.length) return "";
  const headerRows = tc.headerRows ?? 1;
  const rowsHtml = tc.rows.map((row, r) => {
    const cellTag = r < headerRows ? "th" : "td";
    const cells = (row.cells || []).map((cell) => {
      const isObj = cell && typeof cell === "object" && !Array.isArray(cell) && cell.type === "tableCell";
      const content = isObj ? cell.content : cell;
      const p = isObj ? (cell.props || {}) : {};
      const attrs = [
        p.colspan > 1 ? ` colspan="${Number(p.colspan)}"` : "",
        p.rowspan > 1 ? ` rowspan="${Number(p.rowspan)}"` : "",
        (p.backgroundColor && p.backgroundColor !== "default") || (p.textColor && p.textColor !== "default")
          ? ` style="${[
              p.backgroundColor && p.backgroundColor !== "default" ? `background-color:${escHtml(p.backgroundColor)}` : "",
              p.textColor && p.textColor !== "default" ? `color:${escHtml(p.textColor)}` : "",
            ].filter(Boolean).join(";")}"`
          : "",
      ].join("");
      return `<${cellTag}${attrs}>${inlineToHtml(content)}</${cellTag}>`;
    }).join("");
    return `<tr>${cells}</tr>`;
  }).join("");
  return `<table><tbody>${rowsHtml}</tbody></table>`;
}

function blocksToHtmlInner(blocks) {
  const out = [];
  for (let i = 0; i < (blocks || []).length; i++) {
    const b = blocks[i];
    if (!b) continue;
    const p = b.props || {};
    if (LIST_TYPES.has(b.type)) {
      const { html, nextIdx } = listGroupToHtml(blocks, i);
      out.push(html);
      i = nextIdx - 1;
      continue;
    }
    const kids = b.children?.length ? blocksToHtmlInner(b.children) : "";
    switch (b.type) {
      case "paragraph":
        out.push(`<p>${inlineToHtml(b.content)}</p>${kids}`);
        break;
      case "heading": {
        const lv = Math.min(6, Math.max(1, Number(p.level) || 1));
        if (p.isToggleable) {
          out.push(`<details data-kdj-toggle="1" data-heading="h${Math.min(3, lv)}" open><summary><h${lv}>${inlineToHtml(b.content)}</h${lv}></summary>${kids}</details>`);
        } else {
          out.push(`<h${lv}>${inlineToHtml(b.content)}</h${lv}>${kids}`);
        }
        break;
      }
      case "toggleListItem":
        out.push(`<details data-kdj-toggle="1" open><summary>${inlineToHtml(b.content)}</summary>${kids}</details>`);
        break;
      case "quote":
        out.push(`<blockquote><p>${inlineToHtml(b.content)}</p>${kids}</blockquote>`);
        break;
      case "divider":
        out.push("<hr>");
        break;
      case "codeBlock": {
        const lang = p.language && p.language !== "text" ? ` class="language-${escHtml(p.language)}"` : "";
        const txt = (b.content || []).map((c) => c?.text || "").join("");
        out.push(`<pre><code${lang}>${escHtml(txt)}</code></pre>`);
        break;
      }
      case "mermaid":
        out.push(`<pre><code class="language-mermaid">${escHtml(p.code || "")}</code></pre>`);
        break;
      case "math":
        out.push(`<pre data-kdj-math="1">${escHtml(p.tex || "")}</pre>`);
        break;
      case "table":
        out.push(tableToHtml(b));
        break;
      case "image": {
        const src = VALID_IMG_RE.test(p.url || "") ? p.url : "";
        if (src) out.push(`<figure><img src="${escHtml(src)}" alt="${escHtml(p.caption || "")}">${p.caption ? `<figcaption>${escHtml(p.caption)}</figcaption>` : ""}</figure>`);
        break;
      }
      case "callout": {
        const bg = safeHex(p.bg);
        const bgAttr = bg ? ` data-kdj-bg="${escHtml(bg)}"` : "";
        const bgStyle = bg || "#f1f1ef";
        out.push(`<aside class="callout" data-kdj-callout="1"${bgAttr} style="display:block;padding:14px 18px;border-radius:6px;background-color:${escHtml(bgStyle)};margin:4px 0;">${kids}</aside>`);
        break;
      }
      case "columns":
        out.push(`<div data-kdj-columns="1" style="display:flex;gap:16px;">${kids}</div>`);
        break;
      case "column":
        out.push(`<div data-kdj-column="1" data-ratio="${escHtml(p.ratio || "50")}" style="flex:${escHtml(p.ratio || "50")} 1 0;">${kids}</div>`);
        break;
      case "tabs":
        out.push(`<div data-kdj-tabs="1">${kids}</div>`);
        break;
      case "tab":
        out.push(`<div data-kdj-tab="1" data-label="${escHtml(p.label || "탭")}">${kids}</div>`);
        break;
      case "syncBlock":
        out.push(`<div data-kdj-sync="${escHtml(p.syncId || "")}">${kids}</div>`);
        break;
      case "templateButton":
        out.push(`<div data-kdj-template="${escHtml(p.label || "템플릿")}">${kids}</div>`);
        break;
      case "bookmark": {
        const href = VALID_URL_RE.test(p.url || "") ? p.url : "";
        if (href) out.push(`<p><a href="${escHtml(href)}">${escHtml(p.title || href)}</a></p>`);
        break;
      }
      case "embed": {
        const href = VALID_URL_RE.test(p.url || "") ? p.url : "";
        if (href) out.push(`<p><a href="${escHtml(href)}">${escHtml(href)}</a></p>`);
        break;
      }
      case "pdf": {
        const href = VALID_IMG_RE.test(p.src || "") ? p.src : "";
        if (href) out.push(`<p><a href="${escHtml(href)}">${escHtml(p.title || "PDF 문서")}</a></p>`);
        break;
      }
      case "kdjRaw":
        out.push(`<pre>${escHtml(p.raw || "")}</pre>`);
        break;
      default:
        if (inlineToHtml(b.content) || kids) out.push(`<p>${inlineToHtml(b.content)}</p>${kids}`);
    }
  }
  return out.join("");
}

export function blocksToClipboardHtml(blocks) {
  return blocksToHtmlInner(blocks);
}

// 외부 일반 텍스트/노션 폴백 시 <callout>, </callout> 같은 커스텀 태그가 문법으로 노출되지 않도록 제거
export function blocksToClipboardText(blocks) {
  const md = blocksToMd(blocks, null);
  return String(md || "")
    .split("\n")
    .filter((line) => !/^\s*<\/?(?:callout|toggle|columns|column|tabs|tab|quote|sync-block|template-button)\b[^>]*>\s*$/i.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function writeBlocksToClipboard(blocks) {
  const html = blocksToClipboardHtml(blocks);
  const text = blocksToClipboardText(blocks);
  if (typeof navigator !== "undefined" && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return { html, text };
    } catch { /* 폴백: writeText */ }
  }
  try {
    await navigator.clipboard?.writeText?.(text);
  } catch { /* 권한 거부 시 무시 */ }
  return { html, text };
}

// ---------- 클립보드 HTML → BlockNote 블록 ----------
function mergeInlineText(out, text, styles = {}) {
  if (!text) return;
  const prev = out[out.length - 1];
  const key = JSON.stringify(styles);
  if (prev && prev.type === "text" && prev._k === key) prev.text += text;
  else out.push({ type: "text", text, styles: { ...styles }, _k: key });
}

function parseColorCss(styleStr) {
  const st = {};
  const color = (String(styleStr || "").match(/(?:^|;)\s*color\s*:\s*([^;]+)/i) || [])[1];
  const bg = (String(styleStr || "").match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i) || [])[1];
  if (color && !/^(inherit|initial|currentcolor)$/i.test(color.trim())) st.textColor = color.trim();
  if (bg && !/^(transparent|inherit|initial)$/i.test(bg.trim())) st.backgroundColor = bg.trim();
  return st;
}

function parseInlineDom(node, inherited = {}) {
  const out = [];
  for (const child of node.childNodes || []) {
    if (child.nodeType === 3) {
      const txt = child.nodeValue || "";
      if (txt) mergeInlineText(out, txt, inherited);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toUpperCase();
    if (tag === "BR") {
      mergeInlineText(out, "\n", {});
      continue;
    }
    if (tag === "INPUT" || tag === "BUTTON" || tag === "SVG" || tag === "STYLE" || tag === "SCRIPT") continue;
    if (child.classList?.contains("checkbox") || child.classList?.contains("checkbox-on") || child.classList?.contains("checkbox-off")) continue;
    if (tag === "A") {
      const href = child.getAttribute("href") || "";
      const inner = parseInlineDom(child, inherited).map((it) =>
        it.type === "text" ? { type: "text", text: it.text, styles: it.styles || {} } : it);
      if (VALID_URL_RE.test(href)) {
        out.push({ type: "link", href, content: inner.length ? inner : [{ type: "text", text: href, styles: { ...inherited } }] });
      } else {
        out.push(...inner);
      }
      continue;
    }
    if (tag === "SPAN" && child.dataset?.date) {
      out.push({ type: "dateMention", props: { date: child.dataset.date } });
      continue;
    }
    if (tag === "SPAN" && child.dataset?.tex) {
      out.push({ type: "inlineMath", props: { tex: child.dataset.tex } });
      continue;
    }
    const nextStyle = { ...inherited };
    if (tag === "B" || tag === "STRONG") nextStyle.bold = true;
    if (tag === "I" || tag === "EM") nextStyle.italic = true;
    if (tag === "S" || tag === "DEL" || tag === "STRIKE") nextStyle.strike = true;
    if (tag === "U") nextStyle.underline = true;
    if (tag === "CODE") nextStyle.code = true;
    if (tag === "SPAN" || tag === "MARK") {
      const css = child.getAttribute("style") || "";
      Object.assign(nextStyle, parseColorCss(css));
      if (/line-through/i.test(css)) nextStyle.strike = true;
      if (/underline/i.test(css)) nextStyle.underline = true;
      if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(css)) nextStyle.bold = true;
      if (/font-style\s*:\s*italic/i.test(css)) nextStyle.italic = true;
      if (tag === "MARK" && !nextStyle.backgroundColor) nextStyle.backgroundColor = "#fef08a";
    }
    out.push(...parseInlineDom(child, nextStyle));
  }
  return out.map((it) => (it.type === "text" ? { type: "text", text: it.text, styles: it.styles || {} } : it));
}

function hasInlineText(content) {
  return (content || []).some((c) => c && ((c.type === "text" && c.text.trim()) || c.type !== "text"));
}

function ensureNonEmptyChildren(children) {
  return children && children.length
    ? children
    : [{ id: nextBlockId(), type: "paragraph", props: {}, content: [], children: [] }];
}

function isCalloutElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === "ASIDE") return true;
  if (el.hasAttribute("data-kdj-callout") || el.hasAttribute("data-callout")) return true;
  if (el.getAttribute("role") === "note") return true;
  const cls = String(el.getAttribute("class") || "");
  if (/\b(callout|notion-callout-block|md-callout|kdj-callout)\b/i.test(cls)) return true;
  // 노션 DOM 복사 시 인라인 스타일만으로 콜아웃을 표현하는 경우 감지
  if (tag === "DIV") {
    const style = String(el.getAttribute("style") || "");
    const looksNotion = el.hasAttribute("data-block-id") || /notion-/i.test(cls);
    const hasBg = /background(-color)?\s*:\s*(?!transparent|none)/i.test(style);
    const hasBorder = /border\s*:\s*\d+px\s+solid/i.test(style);
    const hasRadius = /border-radius\s*:\s*\d+/i.test(style);
    const hasPad = /padding\s*:\s*\d+/i.test(style);
    if (looksNotion && hasRadius && hasPad && (hasBg || hasBorder)) return true;
  }
  return false;
}

function isNotionIconOnlyElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const cls = String(el.getAttribute("class") || "");
  if (/\b(notion-callout-icon|notion-record-icon|callout-icon|kdj-frame-bar)\b/i.test(cls)) return true;
  if (el.getAttribute("contenteditable") === "false" && !el.querySelector("p,ul,ol,h1,h2,h3,input[type='checkbox']")) {
    const txt = (el.textContent || "").trim();
    if (!txt || txt.length <= 2) return true;
  }
  return false;
}

function extractCalloutBg(el) {
  const kdjBg = safeHex(el.getAttribute("data-kdj-bg"));
  if (kdjBg) return kdjBg;
  const style = el.getAttribute("style") || "";
  const m = style.match(/background(?:-color)?\s*:\s*([^;]+)/i);
  return m ? rgbToHexIfTinted(m[1]) : "";
}

function detectCheckboxState(el) {
  if (!el || el.nodeType !== 1) return null;
  if (el.hasAttribute("data-checked")) {
    return el.getAttribute("data-checked") === "true";
  }
  if (el.hasAttribute("aria-checked")) {
    return el.getAttribute("aria-checked") === "true";
  }
  const input = el.querySelector(':scope > input[type="checkbox"], :scope > div > input[type="checkbox"], :scope > label > input[type="checkbox"]');
  if (input) {
    return input.checked || input.hasAttribute("checked");
  }
  const icon = el.querySelector(":scope > .checkbox, :scope > div > .checkbox, :scope > .checkbox-on, :scope > .checkbox-off");
  if (icon) {
    return icon.classList.contains("checkbox-on");
  }
  if (el.closest?.("ul.to-do-list, ul[data-type='taskList']") || el.getAttribute("data-type") === "taskItem") {
    return false;
  }
  return null;
}

function parseListItem(li, defaultType) {
  const checkedState = detectCheckboxState(li);
  const type = checkedState != null ? "checkListItem" : defaultType;
  const inlineHolder = document.createElement("div");
  const childBlocks = [];

  for (const ch of li.childNodes) {
    if (ch.nodeType === 1) {
      const t = ch.tagName.toUpperCase();
      if (t === "UL" || t === "OL" || isCalloutElement(ch) || t === "DETAILS" || t === "TABLE" || t === "PRE" || t === "BLOCKQUOTE") {
        childBlocks.push(...parseElementToBlocks(ch));
        continue;
      }
      if (t === "INPUT" || ch.classList?.contains("checkbox") || ch.classList?.contains("checkbox-on") || ch.classList?.contains("checkbox-off")) continue;
    }
    inlineHolder.appendChild(ch.cloneNode(true));
  }

  const content = parseInlineDom(inlineHolder);
  if (type === "checkListItem" && content[0]?.type === "text") {
    content[0].text = content[0].text.replace(/^\s+/, "");
    if (!content[0].text) content.shift();
  }
  return {
    id: nextBlockId(),
    type,
    props: type === "checkListItem" ? { checked: !!checkedState } : {},
    content,
    children: childBlocks,
  };
}

function parseNotionCalloutChildren(calloutEl) {
  // 노션 콜아웃 내부는 종종 [flex wrapper -> (icon div) + (content div)] 구조다.
  const queue = [...calloutEl.childNodes];
  const out = [];
  let inlineBuf = null;
  const flushInline = () => {
    if (!inlineBuf) return;
    const content = parseInlineDom(inlineBuf);
    inlineBuf = null;
    if (hasInlineText(content)) {
      out.push({ id: nextBlockId(), type: "paragraph", props: {}, content, children: [] });
    }
  };

  for (const node of queue) {
    if (node.nodeType === 3) {
      if ((node.nodeValue || "").trim()) {
        inlineBuf ??= document.createElement("div");
        inlineBuf.appendChild(node.cloneNode(true));
      }
      continue;
    }
    if (node.nodeType !== 1) continue;
    if (isNotionIconOnlyElement(node)) continue;
    const tag = node.tagName.toUpperCase();
    // 콜아웃 내부 단순 레이아웃 div(아이콘 옆 본문 컨테이너 등)는 한 겹 풀어서 안쪽 블록들을 그대로 보존
    if (tag === "DIV" && !isCalloutElement(node) && !/\bnotion-to_do-block\b/i.test(node.className || "")) {
      const style = String(node.getAttribute("style") || "");
      const hasBlockChildren = [...node.children].some((c) =>
        /^(DIV|P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR|DETAILS|ASIDE|FIGURE)$/i.test(c.tagName) || isCalloutElement(c));
      if (hasBlockChildren || /display\s*:\s*flex/i.test(style)) {
        flushInline();
        out.push(...parseNotionCalloutChildren(node));
        continue;
      }
    }
    if (/^(BR|B|STRONG|I|EM|S|DEL|U|CODE|A|SPAN|MARK)$/.test(tag)) {
      inlineBuf ??= document.createElement("div");
      inlineBuf.appendChild(node.cloneNode(true));
      continue;
    }
    flushInline();
    out.push(...parseElementToBlocks(node));
  }
  flushInline();
  return out;
}

function parseTableElement(tableEl) {
  const trs = [...tableEl.querySelectorAll("tr")];
  if (!trs.length) return [];
  const headerRows = tableEl.querySelector("thead") ? tableEl.querySelectorAll("thead tr").length : (trs[0].querySelector("th") ? 1 : 0);
  const rows = trs.map((tr) => ({
    cells: [...tr.querySelectorAll(":scope > th, :scope > td")].map((cell) => {
      const colspan = Number(cell.getAttribute("colspan")) || 1;
      const rowspan = Number(cell.getAttribute("rowspan")) || 1;
      const css = parseColorCss(cell.getAttribute("style") || "");
      return {
        type: "tableCell",
        props: {
          textAlignment: "left",
          backgroundColor: css.backgroundColor || "default",
          textColor: css.textColor || "default",
          ...(colspan > 1 ? { colspan } : {}),
          ...(rowspan > 1 ? { rowspan } : {}),
        },
        content: parseInlineDom(cell),
      };
    }),
  }));
  const maxCols = Math.max(1, ...rows.map((r) => r.cells.length));
  return [{
    id: nextBlockId(),
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      headerRows,
      headerCols: 0,
      columnWidths: Array.from({ length: maxCols }, () => undefined),
      rows,
    },
    children: [],
  }];
}

function parseElementToBlocks(el) {
  if (!el || el.nodeType !== 1) return [];
  const tag = el.tagName.toUpperCase();
  if (["STYLE", "SCRIPT", "META", "LINK", "NOSCRIPT"].includes(tag)) return [];
  if (isNotionIconOnlyElement(el)) return [];

  if (isCalloutElement(el)) {
    const bg = extractCalloutBg(el);
    const kids = ensureNonEmptyChildren(parseNotionCalloutChildren(el));
    return [{ id: nextBlockId(), type: "callout", props: { bg }, children: kids }];
  }

  if (tag === "DETAILS") {
    const summary = el.querySelector(":scope > summary");
    const hTag = summary?.querySelector("h1, h2, h3, h4, h5, h6");
    const hAttr = (el.getAttribute("data-heading") || "").match(/^h([1-6])$/i);
    const level = hAttr ? Number(hAttr[1]) : hTag ? Number(hTag.tagName[1]) : 0;
    const title = summary ? parseInlineDom(hTag || summary) : [{ type: "text", text: "토글", styles: {} }];
    const bodyKids = [];
    for (const ch of el.childNodes) {
      if (ch === summary) continue;
      if (ch.nodeType === 1) bodyKids.push(...parseElementToBlocks(ch));
      else if (ch.nodeType === 3 && (ch.nodeValue || "").trim()) {
        bodyKids.push({ id: nextBlockId(), type: "paragraph", props: {}, content: [{ type: "text", text: ch.nodeValue.trim(), styles: {} }], children: [] });
      }
    }
    if (level >= 1) {
      return [{ id: nextBlockId(), type: "heading", props: { level, isToggleable: true }, content: title, children: ensureNonEmptyChildren(bodyKids) }];
    }
    return [{ id: nextBlockId(), type: "toggleListItem", props: {}, content: title, children: bodyKids }];
  }

  if (/^H[1-6]$/.test(tag)) {
    return [{ id: nextBlockId(), type: "heading", props: { level: Number(tag[1]) }, content: parseInlineDom(el), children: [] }];
  }
  if (tag === "P") {
    const content = parseInlineDom(el);
    return [{ id: nextBlockId(), type: "paragraph", props: {}, content, children: [] }];
  }
  if (tag === "HR") {
    return [{ id: nextBlockId(), type: "divider", props: {}, children: [] }];
  }
  if (tag === "BLOCKQUOTE") {
    const content = parseInlineDom(el);
    return [{ id: nextBlockId(), type: "quote", props: {}, content, children: [] }];
  }
  if (tag === "PRE") {
    const codeEl = el.querySelector("code");
    const cls = codeEl?.getAttribute("class") || "";
    const lang = (cls.match(/language-([\w-]+)/) || [])[1] || "text";
    const text = (codeEl || el).textContent || "";
    if (el.hasAttribute("data-kdj-math")) {
      return [{ id: nextBlockId(), type: "math", props: { tex: text.trim() }, children: [] }];
    }
    if (lang.toLowerCase() === "mermaid") {
      return [{ id: nextBlockId(), type: "mermaid", props: { code: text }, children: [] }];
    }
    return [{ id: nextBlockId(), type: "codeBlock", props: { language: lang }, content: text ? [{ type: "text", text, styles: {} }] : [], children: [] }];
  }
  if (tag === "UL" || tag === "OL") {
    const defaultType = tag === "OL" ? "numberedListItem" : "bulletListItem";
    const out = [];
    for (const ch of el.children) {
      if (ch.tagName.toUpperCase() === "LI") out.push(parseListItem(ch, defaultType));
    }
    return out;
  }
  if (tag === "TABLE") return parseTableElement(el);
  if (tag === "IMG") {
    const src = el.getAttribute("src") || "";
    if (!VALID_IMG_RE.test(src)) return [];
    return [{ id: nextBlockId(), type: "image", props: { url: src, caption: el.getAttribute("alt") || "", textAlignment: "center" }, children: [] }];
  }
  if (tag === "FIGURE") {
    const img = el.querySelector("img");
    if (img && VALID_IMG_RE.test(img.getAttribute("src") || "")) {
      const cap = el.querySelector("figcaption")?.textContent?.trim() || img.getAttribute("alt") || "";
      return [{ id: nextBlockId(), type: "image", props: { url: img.getAttribute("src"), caption: cap, textAlignment: "center" }, children: [] }];
    }
  }
  // 노션 div 기반 투두 블록 대응
  if (tag === "DIV" && /\bnotion-to_do-block\b/i.test(el.getAttribute("class") || "")) {
    return [parseListItem(el, "checkListItem")];
  }
  // 일반 래퍼 요소는 자식 블록들을 풀어 올린다
  const hasBlockChild = [...el.children].some((c) =>
    /^(DIV|P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR|DETAILS|ASIDE|FIGURE|SECTION|ARTICLE|MAIN)$/i.test(c.tagName) || isCalloutElement(c));
  if (hasBlockChild) {
    return parseNotionCalloutChildren(el);
  }
  const content = parseInlineDom(el);
  return hasInlineText(content)
    ? [{ id: nextBlockId(), type: "paragraph", props: {}, content, children: [] }]
    : [];
}

function hasSpecialClipboardStructure(html) {
  return /<aside\b|<details\b|data-kdj-callout|data-kdj-toggle|data-callout|notion-callout-block|notion-to_do-block|role="note"|class="[^"]*\b(?:callout|to-do-list)\b|data-type="taskList"/i.test(html)
    || (/data-block-id|notion-/i.test(html) && /border-radius\s*:/i.test(html) && /padding\s*:/i.test(html));
}

export function parseClipboardHtmlToBlocks(html) {
  const raw = String(html || "");
  if (!raw || !hasSpecialClipboardStructure(raw)) return null;
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(raw, "text/html");
  const blocks = parseNotionCalloutChildren(doc.body);
  return blocks.length ? blocks : null;
}

export function parseClipboardDataToBlocks(clipboardData) {
  if (!clipboardData) return null;
  const html = clipboardData.getData?.("text/html") || "";
  if (html) {
    const fromHtml = parseClipboardHtmlToBlocks(html);
    if (fromHtml?.length) return fromHtml;
  }
  const plain = clipboardData.getData?.("text/plain") || "";
  if (plain && KDJ_BLOCK_TAG_RE.test(plain)) {
    const { blocks } = mdToBlocks(plain);
    if (blocks?.length) return blocks;
  }
  return null;
}

export function insertPastedBlocks(editor, blocks, targetBlockId = null) {
  if (!editor || !blocks?.length) return false;
  let refId = targetBlockId;
  let replaceEmpty = false;
  if (!refId) {
    try {
      const cur = editor.getTextCursorPosition()?.block;
      if (cur) {
        refId = cur.id;
        replaceEmpty = cur.type === "paragraph"
          && (!cur.content || cur.content.length === 0)
          && (!cur.children || cur.children.length === 0);
      }
    } catch { /* 커서 없음 → 문서 끝에 추가 */ }
  }
  if (!refId) {
    const doc = editor.document;
    refId = doc?.[doc.length - 1]?.id;
  }
  if (!refId) return false;

  let inserted = [];
  editor.transact(() => {
    if (replaceEmpty) {
      inserted = editor.replaceBlocks([refId], blocks)?.insertedBlocks || blocks;
    } else {
      inserted = editor.insertBlocks(blocks, refId, "after") || [];
    }
  });
  const last = inserted[inserted.length - 1];
  if (last?.id) {
    try {
      const focusTarget = last.type === "callout" && last.children?.length
        ? last.children[last.children.length - 1].id
        : last.id;
      editor.setTextCursorPosition(focusTarget, "end");
    } catch { /* 포커스 불가 블록 무시 */ }
  }
  return true;
}

export function createKdjPasteHandler() {
  return ({ event, editor, defaultPasteHandler }) => {
    try {
      const cur = editor.getTextCursorPosition()?.block;
      if (cur?.type === "codeBlock") return defaultPasteHandler();
    } catch { /* 커서 없을 시 계속 */ }
    const blocks = parseClipboardDataToBlocks(event.clipboardData);
    if (blocks?.length) {
      return insertPastedBlocks(editor, blocks);
    }
    return defaultPasteHandler();
  };
}
