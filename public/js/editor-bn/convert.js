// 마크다운(+커스텀 태그) ↔ BlockNote 0.59 블록 변환기.
// 원칙: 안 건드린 최상위 블록은 원문(raw) 그대로 보존 → 왕복 무손실.
// 변환 시 각 최상위 블록의 id → { raw, fp } 를 기록하고, 저장 시 지문(fp)이
// 그대로면 원문을, 수정되었거나 새로 추가된 블록만 마크다운으로 직렬화한다.
import { parseBlocks, LIST_RE, TODO_RE, TODO_OPEN_RE } from "../editor/parse.js";
import { parseTableMeta, tableMetaLine, splitTableRow, parseImageBlock, imageBlockRaw, markerKind } from "../markdown.js";

let seq = 0;
export const nextBlockId = () => "kdj-" + (++seq).toString(36) + "-" + Math.random().toString(36).slice(2, 7);

// ---------- 인라인 마크다운 ↔ BlockNote InlineContent ----------
// 인라인 코드(`...`)와 <code>...</code>를 먼저 보호해 내부의 *, __, $, 태그가 깨지지 않게 한다.
const INLINE_TOKEN_RE = /(`[^`\n]+`|<code>[\s\S]*?<\/code>|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|(?<!~)~[^~\n]+~|\*[^*\n]+\*|_[^_\n]+_|<u>[\s\S]*?<\/u>|<span style="[^"]*">[\s\S]*?<\/span>|<date\b[^>]*\/?>|\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)|\$(?!\s)[^$\n]+?(?<!\s)\$)/g;

const attrOf = (attrs, name) => {
  const m = String(attrs || "").match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? m[1] : "";
};

function mergeText(out, text, styles = {}) {
  if (!text) return;
  const prev = out[out.length - 1];
  const stKey = JSON.stringify(styles);
  if (prev && prev.type === "text" && prev._stKey === stKey) prev.text += text;
  else out.push({ type: "text", text, styles: { ...styles }, _stKey: stKey });
}

function stripTempKeys(items) {
  return items.map((it) => {
    if (it.type === "text") return { type: "text", text: it.text, styles: it.styles || {} };
    return it;
  });
}

function parseColorStyle(styleStr) {
  const styles = {};
  const color = (styleStr.match(/(?:^|;)\s*color:\s*(#[0-9a-fA-F]{3,8}|[a-z]+)/i) || [])[1];
  const bg = (styleStr.match(/background(?:-color)?:\s*(#[0-9a-fA-F]{3,8}|[a-z]+)/i) || [])[1];
  if (color) styles.textColor = color.trim();
  if (bg) styles.backgroundColor = bg.trim();
  return styles;
}

export function parseInline(md, inherited = {}) {
  const s = String(md || "");
  if (!s) return [];
  const out = [];
  let last = 0;
  for (const m of s.matchAll(INLINE_TOKEN_RE)) {
    if (m.index > last) mergeText(out, s.slice(last, m.index), inherited);
    const t = m[0];
    if (t.startsWith("`")) {
      mergeText(out, t.slice(1, -1), { ...inherited, code: true });
    } else if (t.startsWith("<code>")) {
      mergeText(out, t.slice(6, -7), { ...inherited, code: true });
    } else if (t.startsWith("**") || t.startsWith("__")) {
      const nested = parseInline(t.slice(2, -2), { ...inherited, bold: true });
      for (const n of nested) {
        if (n.type === "text") mergeText(out, n.text, n.styles);
        else out.push(n);
      }
    } else if (t.startsWith("~~")) {
      const nested = parseInline(t.slice(2, -2), { ...inherited, strike: true });
      for (const n of nested) {
        if (n.type === "text") mergeText(out, n.text, n.styles);
        else out.push(n);
      }
    } else if (t.startsWith("~")) {
      const nested = parseInline(t.slice(1, -1), { ...inherited, strike: true });
      for (const n of nested) {
        if (n.type === "text") mergeText(out, n.text, n.styles);
        else out.push(n);
      }
    } else if (t.startsWith("*") || t.startsWith("_")) {
      const nested = parseInline(t.slice(1, -1), { ...inherited, italic: true });
      for (const n of nested) {
        if (n.type === "text") mergeText(out, n.text, n.styles);
        else out.push(n);
      }
    } else if (t.startsWith("<u>")) {
      const nested = parseInline(t.slice(3, -4), { ...inherited, underline: true });
      for (const n of nested) {
        if (n.type === "text") mergeText(out, n.text, n.styles);
        else out.push(n);
      }
    } else if (t.startsWith("<span")) {
      const sm = t.match(/^<span style="([^"]*)">([\s\S]*?)<\/span>$/);
      if (sm) {
        const extra = parseColorStyle(sm[1]);
        const nested = parseInline(sm[2], { ...inherited, ...extra });
        for (const n of nested) {
          if (n.type === "text") mergeText(out, n.text, n.styles);
          else out.push(n);
        }
      } else {
        mergeText(out, t, inherited);
      }
    } else if (t.startsWith("<date")) {
      const date = attrOf(t, "start");
      if (date) out.push({ type: "dateMention", props: { date } });
      else mergeText(out, t, inherited);
    } else if (t.startsWith("[")) {
      const lm = t.match(/^\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
      if (lm) {
        out.push({
          type: "link",
          href: lm[2],
          content: [{ type: "text", text: lm[1] || lm[2], styles: { ...inherited } }],
        });
      } else {
        mergeText(out, t, inherited);
      }
    } else if (t.startsWith("$") && t.endsWith("$") && t.length > 2) {
      out.push({ type: "inlineMath", props: { tex: t.slice(1, -1) } });
    } else {
      mergeText(out, t, inherited);
    }
    last = m.index + t.length;
  }
  if (last < s.length) mergeText(out, s.slice(last), inherited);
  return stripTempKeys(out);
}

// 멀티라인 문단을 <br> 대신 \n 텍스트로 유지한다
function parseMultilineInline(raw) {
  const lines = String(raw || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  lines.forEach((line, idx) => {
    if (idx > 0) out.push({ type: "text", text: "\n", styles: {} });
    out.push(...parseInline(line));
  });
  return out;
}

const VALID_LINK_RE = /^(https?:\/\/|mailto:|\/|#)/i;

export function serializeInline(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => {
    if (!c) return "";
    if (c.type === "link") {
      const href = VALID_LINK_RE.test(c.href || "") ? c.href : "";
      const label = serializeInline(c.content);
      return href ? `[${label}](${href})` : label;
    }
    if (c.type === "dateMention") {
      return c.props?.date ? `<date start="${c.props.date}"/>` : "";
    }
    if (c.type === "inlineMath") {
      return c.props?.tex != null ? `$${c.props.tex}$` : "";
    }
    if (c.type !== "text") return c.props?.label || c.props?.date || "";
    const t = String(c.text ?? "");
    if (!t) return "";
    const st = c.styles || {};
    if (st.code) return "`" + t + "`";
    let out = t;
    if (st.bold) out = `**${out}**`;
    if (st.italic) out = `*${out}*`;
    if (st.strike) out = `~~${out}~~`;
    if (st.underline) out = `<u>${out}</u>`;
    const color = st.textColor && st.textColor !== "default" ? st.textColor : "";
    const bg = st.backgroundColor && st.backgroundColor !== "default" ? st.backgroundColor : "";
    if (color || bg) {
      const css = [color && `color:${color}`, bg && `background-color:${bg}`].filter(Boolean).join(";");
      out = `<span style="${css}">${out}</span>`;
    }
    return out;
  }).join("");
}

function inlinePlainText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => {
    if (!c) return "";
    if (c.type === "link") return inlinePlainText(c.content);
    if (c.type === "dateMention") return c.props?.date ? "@" + c.props.date : "";
    if (c.type === "inlineMath") return c.props?.tex || "";
    return c.text || "";
  }).join("");
}

// ---------- 리스트 블록 변환 (중첩·체크박스·<todo>·a./i. 보존) ----------
function parseListItems(raw) {
  const items = [];
  const rawLines = String(raw || "").split("\n");
  for (let li = 0; li < rawLines.length; li++) {
    const line = rawLines[li];
    const todo = line.match(TODO_RE);
    if (todo) {
      items.push({
        indent: todo[1].length, type: "checkListItem", checked: /checked="true"/.test(todo[2]),
        todoTag: true, text: todo[3].trim(),
      });
      continue;
    }
    const open = line.match(TODO_OPEN_RE);
    if (open && !line.includes("</todo>")) {
      const parts = [open[3]];
      li++;
      while (li < rawLines.length && !rawLines[li].includes("</todo>")) parts.push(rawLines[li++]);
      if (li < rawLines.length) parts.push(rawLines[li].replace(/<\/todo>.*$/, ""));
      items.push({
        indent: open[1].length, type: "checkListItem", checked: /checked="true"/.test(open[2]),
        todoTag: true, text: parts.join(" ").replace(/\s+/g, " ").trim(),
      });
      continue;
    }
    const m = line.match(LIST_RE);
    if (m) {
      const cb = m[3].match(/^\[([ xX])\]\s+(.*)$/);
      const isOrdered = !cb && markerKind(m[2]) !== "bullet";
      items.push({
        indent: m[1].length,
        type: cb ? "checkListItem" : isOrdered ? "numberedListItem" : "bulletListItem",
        checked: cb ? cb[1].toLowerCase() === "x" : undefined,
        marker: m[2],
        text: cb ? cb[2] : m[3],
      });
    } else if (line.trim() && items.length) {
      items[items.length - 1].text += " " + line.trim();
    }
  }
  return items;
}

function listItemsToBnBlocks(raw) {
  const items = parseListItems(raw);
  const roots = [];
  const stack = []; // [{ indent, block }]
  for (const it of items) {
    const props = {};
    if (it.type === "checkListItem") props.checked = !!it.checked;
    const block = {
      id: nextBlockId(),
      type: it.type,
      props,
      content: parseInline(it.text),
      children: [],
    };
    while (stack.length && stack[stack.length - 1].indent >= it.indent) stack.pop();
    if (stack.length) stack[stack.length - 1].block.children.push(block);
    else roots.push(block);
    stack.push({ indent: it.indent, block });
  }
  return roots;
}

// ---------- 표 변환 (headerRow/headerCol/colspan/rowspan/배경색/글자색) ----------
function tableBlockToBn(raw) {
  const lines = String(raw || "").split("\n");
  const firstMeta = parseTableMeta(lines[0]);
  const meta = firstMeta || {};
  const bodyLines = firstMeta ? lines.slice(1) : lines;
  if (bodyLines.length < 2) {
    return { id: nextBlockId(), type: "kdjRaw", props: { raw }, children: [] };
  }
  const head = splitTableRow(bodyLines[0]);
  const dataRows = bodyLines.slice(2).map(splitTableRow);
  const grid = [head, ...dataRows];
  const cellsMeta = meta.cells || {};
  const headerRows = meta.headerRow === false ? 0 : 1;
  const headerCols = meta.headerCol ? 1 : 0;

  const rows = grid.map((row, r) => ({
    cells: row.map((cellText, c) => {
      const cm = cellsMeta[`${r},${c}`] || {};
      if (cm.hidden) return null;
      return {
        type: "tableCell",
        props: {
          textAlignment: "left",
          backgroundColor: cm.bg || "default",
          textColor: cm.color || "default",
          ...(cm.colspan > 1 ? { colspan: cm.colspan } : {}),
          ...(cm.rowspan > 1 ? { rowspan: cm.rowspan } : {}),
        },
        content: parseInline(String(cellText ?? "").replace(/\\\|/g, "|")),
      };
    }).filter(Boolean),
  }));

  return {
    id: nextBlockId(),
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      headerRows,
      headerCols,
      columnWidths: head.map(() => undefined),
      rows,
    },
    children: [],
  };
}

function bnTableToMd(block) {
  const tc = block.content;
  if (!tc || !Array.isArray(tc.rows) || !tc.rows.length) return "";
  const headerRows = tc.headerRows ?? 1;
  const headerCols = tc.headerCols ?? 0;
  // grid 전개 (colspan/rowspan 포함)
  const colCounts = tc.rows.map((row) =>
    (row.cells || []).reduce((sum, cell) => sum + ((typeof cell === "object" && cell?.props?.colspan) || 1), 0));
  const cols = Math.max(1, ...colCounts);
  const rowCount = tc.rows.length;
  const grid = Array.from({ length: rowCount }, () => Array.from({ length: cols }, () => ""));
  const occupied = Array.from({ length: rowCount }, () => Array.from({ length: cols }, () => false));
  const cellsMeta = {};
  let hasMeta = headerRows === 0 || headerCols > 0;

  for (let r = 0; r < rowCount; r++) {
    let c = 0;
    for (const rawCell of tc.rows[r].cells || []) {
      while (c < cols && occupied[r][c]) c++;
      if (c >= cols) break;
      const isObj = rawCell && typeof rawCell === "object" && !Array.isArray(rawCell) && rawCell.type === "tableCell";
      const content = isObj ? rawCell.content : rawCell;
      const props = isObj ? (rawCell.props || {}) : {};
      const cs = Math.max(1, Number(props.colspan) || 1);
      const rs = Math.max(1, Number(props.rowspan) || 1);
      const txt = serializeInline(content).replace(/\n/g, " ").replace(/\|/g, "\\|").trim();
      grid[r][c] = txt;
      const cm = {};
      if (props.backgroundColor && props.backgroundColor !== "default") cm.bg = props.backgroundColor;
      if (props.textColor && props.textColor !== "default") cm.color = props.textColor;
      if (cs > 1) cm.colspan = cs;
      if (rs > 1) cm.rowspan = rs;
      if (Object.keys(cm).length) {
        cellsMeta[`${r},${c}`] = cm;
        hasMeta = true;
      }
      for (let dr = 0; dr < rs; dr++) {
        for (let dc = 0; dc < cs; dc++) {
          if (r + dr < rowCount && c + dc < cols) {
            occupied[r + dr][c + dc] = true;
            if (dr || dc) cellsMeta[`${r + dr},${c + dc}`] = { hidden: true };
          }
        }
      }
      c += cs;
    }
  }

  const lines = [];
  if (hasMeta) {
    const meta = {};
    if (headerRows === 0) meta.headerRow = false;
    if (headerCols > 0) meta.headerCol = true;
    if (Object.keys(cellsMeta).length) meta.cells = cellsMeta;
    const ml = tableMetaLine(meta);
    if (ml) lines.push(ml);
  }
  lines.push("| " + grid[0].join(" | ") + " |");
  lines.push("|" + grid[0].map(() => "---").join("|") + "|");
  for (let r = 1; r < rowCount; r++) {
    lines.push("| " + grid[r].join(" | ") + " |");
  }
  return lines.join("\n");
}

// ---------- parseBlocks AST → BlockNote 블록 ----------
function ensureNonEmptyChildren(children) {
  return children && children.length ? children : [{ id: nextBlockId(), type: "paragraph", props: {}, content: [], children: [] }];
}

function parsedBlockToBn(b) {
  switch (b.type) {
    case "heading": {
      const text = b.htmlTag
        ? b.raw.replace(/^<h[1-6]\b[^>]*>/, "").replace(/<\/h[1-6]>\s*$/, "").trim()
        : b.raw.replace(/^#{1,6}\s+/, "");
      return [{
        id: nextBlockId(),
        type: "heading",
        props: { level: Math.min(6, Math.max(1, b.level || 1)) },
        content: parseInline(text),
        children: [],
      }];
    }
    case "paragraph":
      return [{
        id: nextBlockId(),
        type: "paragraph",
        props: {},
        content: parseMultilineInline(b.raw),
        children: [],
      }];
    case "quote": {
      const text = b.raw.split("\n").map((l) => l.replace(/^\s*>\s?/, "")).join("\n");
      return [{
        id: nextBlockId(),
        type: "quote",
        props: {},
        content: parseMultilineInline(text),
        children: [],
      }];
    }
    case "hr":
      return [{ id: nextBlockId(), type: "divider", props: {}, children: [] }];
    case "code": {
      const lang = (b.raw.match(/^```(\S*)/) || [])[1] || "";
      const code = b.raw.replace(/^```\S*\n?/, "").replace(/\n?```$/, "");
      if (lang.toLowerCase() === "mermaid") {
        return [{ id: nextBlockId(), type: "mermaid", props: { code }, children: [] }];
      }
      return [{
        id: nextBlockId(),
        type: "codeBlock",
        props: { language: lang || "text" },
        content: code ? [{ type: "text", text: code, styles: {} }] : [],
        children: [],
      }];
    }
    case "math": {
      const tex = b.raw.replace(/^\$\$\s*\n?/, "").replace(/\n?\s*\$\$$/, "").trim();
      return [{ id: nextBlockId(), type: "math", props: { tex }, children: [] }];
    }
    case "list":
      return listItemsToBnBlocks(b.raw);
    case "table":
      return [tableBlockToBn(b.raw)];
    case "media": {
      const trimmed = b.raw.trim();
      const img = parseImageBlock(trimmed);
      if (img) {
        const wNum = typeof img.width === "string" && /^\d+(\.\d+)?px$/.test(img.width)
          ? Number(img.width.replace("px", "")) : undefined;
        return [{
          id: nextBlockId(),
          type: "image",
          props: {
            url: img.src,
            caption: img.caption || "",
            textAlignment: img.align || "center",
            ...(wNum ? { previewWidth: wNum } : {}),
            ...(img.width && !wNum ? { name: `width:${img.width}` } : {}),
          },
          children: [],
        }];
      }
      const vid = trimmed.match(/^<video\b[^>]*src="([^"]+)"/);
      if (vid) {
        return [{ id: nextBlockId(), type: "video", props: { url: vid[1], caption: "", name: "" }, children: [] }];
      }
      const aud = trimmed.match(/^<audio\b[^>]*src="([^"]+)"/);
      if (aud) {
        return [{ id: nextBlockId(), type: "audio", props: { url: aud[1], caption: "", name: "" }, children: [] }];
      }
      const pdf = trimmed.match(/^<pdf\b([^>]*)\/>$/);
      if (pdf) {
        return [{
          id: nextBlockId(),
          type: "pdf",
          props: { src: attrOf(pdf[1], "src"), title: attrOf(pdf[1], "title") || "PDF 문서" },
          children: [],
        }];
      }
      return [{ id: nextBlockId(), type: "kdjRaw", props: { raw: b.raw }, children: [] }];
    }
    case "custom": {
      const kids = ensureNonEmptyChildren((b.children || []).flatMap(parsedBlockToBn));
      if (b.tag === "callout") {
        const color = attrOf(b.attrs, "color") || "";
        return [{
          id: nextBlockId(),
          type: "callout",
          props: { bg: color },
          children: kids,
        }];
      }
      if (b.tag === "toggle") {
        const hMatch = (b.attrs || "").match(/heading="h([1-6])"/);
        const [first, ...rest] = b.children || [];
        const titleText = first && first.type === "paragraph"
          ? first.raw.split("\n")[0].replace(/^#{1,6}\s+/, "")
          : first && first.type === "heading"
            ? first.raw.replace(/^#{1,6}\s+/, "")
            : "토글";
        const bodyKids = (first ? rest : (b.children || [])).flatMap(parsedBlockToBn);
        if (hMatch) {
          return [{
            id: nextBlockId(),
            type: "heading",
            props: { level: Number(hMatch[1]), isToggleable: true },
            content: parseInline(titleText),
            children: ensureNonEmptyChildren(bodyKids),
          }];
        }
        return [{
          id: nextBlockId(),
          type: "toggleListItem",
          props: {},
          content: parseInline(titleText),
          children: bodyKids,
        }];
      }
      if (b.tag === "quote") {
        const text = (b.children || []).map((c) => c.raw).join("\n");
        return [{
          id: nextBlockId(),
          type: "quote",
          props: {},
          content: parseMultilineInline(text),
          children: [],
        }];
      }
      if (b.tag === "columns") {
        const cols = (b.children || []).filter((c) => c.type === "custom" && c.tag === "column");
        if (cols.length >= 2) {
          return [{
            id: nextBlockId(),
            type: "columns",
            props: {},
            children: cols.map((col) => ({
              id: nextBlockId(),
              type: "column",
              props: { ratio: attrOf(col.attrs, "ratio") || String((100 / cols.length).toFixed(1)) },
              children: ensureNonEmptyChildren((col.children || []).flatMap(parsedBlockToBn)),
            })),
          }];
        }
        return [{ id: nextBlockId(), type: "kdjRaw", props: { raw: b.raw }, children: [] }];
      }
      if (b.tag === "column") {
        return [{
          id: nextBlockId(),
          type: "column",
          props: { ratio: attrOf(b.attrs, "ratio") || "50" },
          children: kids,
        }];
      }
      if (b.tag === "tabs") {
        const tabNodes = (b.children || []).filter((c) => c.type === "custom" && c.tag === "tab");
        if (tabNodes.length >= 1) {
          return [{
            id: nextBlockId(),
            type: "tabs",
            props: {},
            children: tabNodes.map((tab, i) => {
              const [first, ...rest] = tab.children || [];
              const hasLabel = first && first.type === "paragraph" && first.raw.trim().length <= 24;
              const label = hasLabel ? first.raw.trim() : `탭 ${i + 1}`;
              const innerKids = (hasLabel ? rest : (tab.children || [])).flatMap(parsedBlockToBn);
              return {
                id: nextBlockId(),
                type: "tab",
                props: { label },
                children: ensureNonEmptyChildren(innerKids),
              };
            }),
          }];
        }
        return [{ id: nextBlockId(), type: "kdjRaw", props: { raw: b.raw }, children: [] }];
      }
      if (b.tag === "sync-block") {
        return [{
          id: nextBlockId(),
          type: "syncBlock",
          props: { syncId: attrOf(b.attrs, "id") || "" },
          children: kids,
        }];
      }
      if (b.tag === "template-button") {
        return [{
          id: nextBlockId(),
          type: "templateButton",
          props: { label: attrOf(b.attrs, "label") || "템플릿" },
          children: kids,
        }];
      }
      return [{ id: nextBlockId(), type: "kdjRaw", props: { raw: b.raw }, children: [] }];
    }
    case "raw": {
      const trimmed = b.raw.trim();
      if (/^<toc\s*\/>$/.test(trimmed)) {
        return [{ id: nextBlockId(), type: "toc", props: {}, children: [] }];
      }
      const bm = trimmed.match(/^<bookmark\b([^>]*)\/>$/);
      if (bm) {
        return [{
          id: nextBlockId(),
          type: "bookmark",
          props: { url: attrOf(bm[1], "url"), title: attrOf(bm[1], "title") || attrOf(bm[1], "url") },
          children: [],
        }];
      }
      const em = trimmed.match(/^<embed\b([^>]*)\/>$/);
      if (em) {
        return [{
          id: nextBlockId(),
          type: "embed",
          props: { url: attrOf(em[1], "url") },
          children: [],
        }];
      }
      if (/^https?:\/\/\S+$/.test(trimmed)) {
        return [{ id: nextBlockId(), type: "embed", props: { url: trimmed }, children: [] }];
      }
      return [{ id: nextBlockId(), type: "kdjRaw", props: { raw: b.raw }, children: [] }];
    }
    default:
      return [{ id: nextBlockId(), type: "kdjRaw", props: { raw: b.raw }, children: [] }];
  }
}

// ---------- 지문 (변경 감지용) ----------
export function fingerprintBlock(block) {
  if (!block) return "";
  return JSON.stringify({
    type: block.type,
    props: block.props || {},
    content: block.content ?? null,
    children: (block.children || []).map(fingerprintBlock),
  });
}

// ---------- 공개: 마크다운 → BlockNote 블록 + 원문 맵 ----------
export function mdToBlocks(md) {
  const raw = String(md || "").replace(/\r\n/g, "\n");
  const parsed = parseBlocks(raw);
  const rawMap = new Map();
  const blocks = [];
  for (const pb of parsed) {
    const converted = parsedBlockToBn(pb);
    // 단일 BlockNote 블록으로 1:1 매핑된 경우에만 원문 무손실 지문 저장
    if (converted.length === 1) {
      rawMap.set(converted[0].id, { raw: pb.raw, fp: fingerprintBlock(converted[0]) });
    }
    blocks.push(...converted);
  }
  if (!blocks.length) {
    blocks.push({ id: nextBlockId(), type: "paragraph", props: {}, content: [], children: [] });
  }
  return { blocks, rawMap };
}

// ---------- BlockNote 블록 → 마크다운 직렬화 ----------
function serializeListChildren(children, indent = 2) {
  const pad = " ".repeat(indent);
  const out = [];
  let numIdx = 0;
  for (const c of children || []) {
    if (c.type === "bulletListItem") {
      numIdx = 0;
      out.push(`${pad}- ${serializeInline(c.content)}`);
      if (c.children?.length) out.push(serializeListChildren(c.children, indent + 2));
    } else if (c.type === "numberedListItem") {
      numIdx++;
      out.push(`${pad}${numIdx}. ${serializeInline(c.content)}`);
      if (c.children?.length) out.push(serializeListChildren(c.children, indent + 2));
    } else if (c.type === "checkListItem") {
      numIdx = 0;
      out.push(`${pad}- [${c.props?.checked ? "x" : " "}] ${serializeInline(c.content)}`);
      if (c.children?.length) out.push(serializeListChildren(c.children, indent + 2));
    } else {
      numIdx = 0;
      out.push(serializeSingleBlock(c));
    }
  }
  return out.filter(Boolean).join("\n");
}

function serializeChildList(children) {
  const out = [];
  for (let i = 0; i < (children || []).length; i++) {
    const b = children[i];
    if (["bulletListItem", "numberedListItem", "checkListItem"].includes(b.type)) {
      const group = [];
      let numIdx = 0;
      while (i < children.length && ["bulletListItem", "numberedListItem", "checkListItem"].includes(children[i].type)) {
        const it = children[i];
        if (it.type === "bulletListItem") {
          numIdx = 0;
          group.push(`- ${serializeInline(it.content)}`);
        } else if (it.type === "numberedListItem") {
          numIdx++;
          group.push(`${numIdx}. ${serializeInline(it.content)}`);
        } else {
          numIdx = 0;
          group.push(`- [${it.props?.checked ? "x" : " "}] ${serializeInline(it.content)}`);
        }
        if (it.children?.length) group.push(serializeListChildren(it.children, 2));
        i++;
      }
      i--;
      out.push(group.join("\n"));
    } else {
      const s = serializeSingleBlock(b);
      if (s !== "") out.push(s);
    }
  }
  return out.join("\n\n");
}

export function serializeSingleBlock(block) {
  if (!block) return "";
  const p = block.props || {};
  switch (block.type) {
    case "paragraph": {
      const text = serializeInline(block.content);
      const kids = block.children?.length ? "\n\n" + serializeChildList(block.children) : "";
      return text + kids;
    }
    case "heading": {
      const lv = Math.min(6, Math.max(1, Number(p.level) || 1));
      const text = serializeInline(block.content);
      if (p.isToggleable) {
        const inner = serializeChildList(block.children);
        return `<toggle heading="h${Math.min(3, lv)}">\n${text}${inner ? "\n\n" + inner : ""}\n</toggle>`;
      }
      const kids = block.children?.length ? "\n\n" + serializeChildList(block.children) : "";
      return `${"#".repeat(lv)} ${text}${kids}`;
    }
    case "quote": {
      const text = serializeInline(block.content);
      const lines = text.split("\n").map((l) => `> ${l}`).join("\n");
      const kids = block.children?.length ? "\n\n" + serializeChildList(block.children) : "";
      return lines + kids;
    }
    case "divider":
      return "---";
    case "codeBlock": {
      const lang = p.language && p.language !== "text" ? p.language : "";
      const code = inlinePlainText(block.content).replace(/\n$/, "");
      return "```" + lang + "\n" + code + "\n```";
    }
    case "mermaid":
      return "```mermaid\n" + String(p.code || "").replace(/\n$/, "") + "\n```";
    case "math":
      return "$$\n" + String(p.tex || "").trim() + "\n$$";
    case "table":
      return bnTableToMd(block);
    case "toggleListItem": {
      const title = serializeInline(block.content);
      const inner = serializeChildList(block.children);
      return `<toggle>\n${title}${inner ? "\n\n" + inner : ""}\n</toggle>`;
    }
    case "bulletListItem":
      return `- ${serializeInline(block.content)}` + (block.children?.length ? "\n" + serializeListChildren(block.children, 2) : "");
    case "numberedListItem":
      return `1. ${serializeInline(block.content)}` + (block.children?.length ? "\n" + serializeListChildren(block.children, 2) : "");
    case "checkListItem":
      return `- [${p.checked ? "x" : " "}] ${serializeInline(block.content)}` + (block.children?.length ? "\n" + serializeListChildren(block.children, 2) : "");
    case "image": {
      const src = p.url || "";
      if (!src) return "";
      const widthMatch = String(p.name || "").match(/^width:(\d+%|\d+px)$/);
      const width = widthMatch ? widthMatch[1] : (p.previewWidth ? `${Math.round(p.previewWidth)}px` : "");
      const align = p.textAlignment && p.textAlignment !== "left" ? p.textAlignment : "";
      const caption = p.caption || "";
      if (width || caption || (align && align !== "center")) {
        return imageBlockRaw({ src, width, align: p.textAlignment || "center", caption });
      }
      return `![](${src})`;
    }
    case "video":
      return p.url ? `<video src="${p.url}" controls></video>` : "";
    case "audio":
      return p.url ? `<audio src="${p.url}" controls></audio>` : "";
    case "file":
      return p.url ? `[${p.name || "첨부파일"}](${p.url})` : "";
    case "pdf":
      return p.src ? `<pdf src="${p.src}" title="${String(p.title || "").replace(/"/g, "")}" />` : "";
    case "bookmark": {
      const url = String(p.url || "").replace(/"/g, "");
      const title = String(p.title || url).replace(/"/g, "");
      return url ? `<bookmark url="${url}" title="${title}" />` : "";
    }
    case "embed": {
      const url = String(p.url || "").replace(/"/g, "");
      return url ? `<embed url="${url}" />` : "";
    }
    case "toc":
      return "<toc />";
    case "callout": {
      const attr = p.bg ? ` color="${String(p.bg).replace(/"/g, "")}"` : "";
      const inner = serializeChildList(block.children);
      return `<callout${attr}>\n${inner}\n</callout>`;
    }
    case "columns": {
      const cols = (block.children || []).map((col) => {
        const ratio = col.props?.ratio ? ` ratio="${col.props.ratio}"` : "";
        const inner = serializeChildList(col.children);
        return `<column${ratio}>\n${inner}\n</column>`;
      }).join("\n");
      return `<columns>\n${cols}\n</columns>`;
    }
    case "column": {
      const ratio = p.ratio ? ` ratio="${p.ratio}"` : "";
      return `<column${ratio}>\n${serializeChildList(block.children)}\n</column>`;
    }
    case "tabs": {
      const tabs = (block.children || []).map((tab) => {
        const label = String(tab.props?.label || "탭").trim();
        const inner = serializeChildList(tab.children);
        return `<tab>\n${label}${inner ? "\n\n" + inner : ""}\n</tab>`;
      }).join("\n");
      return `<tabs>\n${tabs}\n</tabs>`;
    }
    case "tab": {
      const label = String(p.label || "탭").trim();
      const inner = serializeChildList(block.children);
      return `<tab>\n${label}${inner ? "\n\n" + inner : ""}\n</tab>`;
    }
    case "syncBlock": {
      const id = String(p.syncId || "").replace(/"/g, "");
      return `<sync-block id="${id}">\n${serializeChildList(block.children)}\n</sync-block>`;
    }
    case "templateButton": {
      const label = String(p.label || "템플릿").replace(/"/g, "");
      return `<template-button label="${label}">\n${serializeChildList(block.children)}\n</template-button>`;
    }
    case "kdjRaw":
      return String(p.raw || "");
    default:
      return serializeInline(block.content);
  }
}

// ---------- 공개: BlockNote 블록 배열 → 마크다운 ----------
export function blocksToMd(blocks, rawMap = null) {
  const out = [];
  for (let i = 0; i < (blocks || []).length; i++) {
    const b = blocks[i];
    const saved = rawMap?.get?.(b.id);
    if (saved && fingerprintBlock(b) === saved.fp) {
      out.push(saved.raw);
      continue;
    }
    if (["bulletListItem", "numberedListItem", "checkListItem"].includes(b.type)) {
      const group = [];
      let numIdx = 0;
      while (i < blocks.length && ["bulletListItem", "numberedListItem", "checkListItem"].includes(blocks[i].type)) {
        const it = blocks[i];
        const itSaved = rawMap?.get?.(it.id);
        if (itSaved && fingerprintBlock(it) === itSaved.fp && group.length === 0) {
          // 리스트 첫 항목이 원문 그대로면 연속 미변경 체크는 일반 직렬화로 통일
        }
        if (it.type === "bulletListItem") {
          numIdx = 0;
          group.push(`- ${serializeInline(it.content)}`);
        } else if (it.type === "numberedListItem") {
          numIdx++;
          group.push(`${numIdx}. ${serializeInline(it.content)}`);
        } else {
          numIdx = 0;
          group.push(`- [${it.props?.checked ? "x" : " "}] ${serializeInline(it.content)}`);
        }
        if (it.children?.length) group.push(serializeListChildren(it.children, 2));
        i++;
      }
      i--;
      out.push(group.join("\n"));
      continue;
    }
    const s = serializeSingleBlock(b);
    if (s !== "") out.push(s);
  }
  return out.join("\n\n");
}
