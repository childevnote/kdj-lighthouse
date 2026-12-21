// 마크다운 본문 ↔ BlockNote 블록 변환.
// 원칙: 안 건드린 블록은 원문(raw) 그대로 저장 → 왕복 무손실.
// 변환 시 블록마다 원문과 지문(fingerprint)을 기록하고, 저장 시 지문이
// 같은 블록은 원문을, 바뀐/새 블록만 마크다운으로 직렬화한다.
// BlockNote로 표현 못 하는 구조(컬럼·탭·동기화·수식·임베드 등)는
// kdjRaw 커스텀 블록으로 원문을 품고 렌더링만 한다.
import { parseBlocks } from "./editor.js";

let seq = 0;
const bid = () => "kdj-" + (++seq).toString(36) + "-" + Math.random().toString(36).slice(2, 8);

// ---------- 인라인 ----------
const INLINE_RE = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|~~[^~]+~~|~[^~\n]+~|`[^`\n]+`|\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)|<u>[\s\S]*?<\/u>|<span style="(?:color|background-color):[^"]*">[\s\S]*?<\/span>)/g;

export function parseInline(md) {
  const s = String(md || "");
  const out = [];
  let last = 0;
  const push = (text, styles = {}) => {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === "text" && JSON.stringify(prev.styles) === JSON.stringify(styles)) prev.text += text;
    else out.push({ type: "text", text, styles });
  };
  for (const m of s.matchAll(INLINE_RE)) {
    if (m.index > last) push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**") || t.startsWith("__")) push(t.slice(2, -2), { bold: true });
    else if (t.startsWith("~~")) push(t.slice(2, -2), { strike: true });
    else if (t.startsWith("~")) push(t.slice(1, -1), { strike: true });
    else if (t.startsWith("`")) push(t.slice(1, -1), { code: true });
    else if (t.startsWith("*") || t.startsWith("_")) push(t.slice(1, -1), { italic: true });
    else if (t.startsWith("<u>")) push(t.slice(3, -4), { underline: true });
    else if (t.startsWith("<span")) {
      const color = t.match(/style="(color|background-color):([^"]*)"/);
      const inner = t.replace(/<[^>]+>/g, "");
      const styles = {};
      if (color) styles[color[1] === "color" ? "textColor" : "backgroundColor"] = color[2].trim();
      push(inner, styles);
    } else if (t.startsWith("[")) {
      const lm = t.match(/^\[([^\]]*)\]\(([^)\s]+)/);
      if (lm) out.push({ type: "link", href: lm[2], content: [{ type: "text", text: lm[1] || lm[2], styles: {} }] });
      else push(t);
    }
    last = m.index + t.length;
  }
  if (last < s.length) push(s.slice(last));
  return out;
}

export function serializeInline(content) {
  if (!Array.isArray(content)) return "";
  return content.map((c) => {
    if (c.type === "link") return `[${serializeInline(c.content)}](${c.href})`;
    if (c.type !== "text") return c.props?.label || c.props?.date || "";
    let t = c.text || "";
    const st = c.styles || {};
    if (st.code) return "`" + t + "`";
    if (st.bold) t = `**${t}**`;
    if (st.italic) t = `*${t}*`;
    if (st.strike) t = `~~${t}~~`;
    if (st.underline) t = `<u>${t}</u>`;
    if (st.textColor && st.textColor !== "default") t = `<span style="color:${st.textColor}">${t}</span>`;
    if (st.backgroundColor && st.backgroundColor !== "default") t = `<span style="background-color:${st.backgroundColor}">${t}</span>`;
    return t;
  }).join("");
}

const plainText = (content) => (Array.isArray(content)
  ? content.map((c) => c.type === "link" ? plainText(c.content) : (c.text || "")).join("") : "");

// ---------- 마크다운 → 블록 ----------
function listBlocks(raw) {
  // 목록 블록(여러 줄)을 항목별 블록 + 들여쓰기 자식으로 변환
  const items = [];
  for (const line of raw.split("\n")) {
    const todo = line.match(/^(\s*)<todo\b([^>]*)>([\s\S]*?)<\/todo>\s*$/);
    const li = line.match(/^(\s*)([-*+]|\d+[.)]|[a-z][.)]|[ivxlcdm]+[.)])\s+(.*)$/);
    if (todo) {
      items.push({ indent: todo[1].length, type: "checkListItem",
        props: { checked: /checked|done/.test(todo[2]) }, text: todo[3].trim() });
    } else if (li) {
      const check = li[3].match(/^\[( |x|X)\]\s+(.*)$/);
      if (check) items.push({ indent: li[1].length, type: "checkListItem",
        props: { checked: check[1].toLowerCase() === "x" }, text: check[2] });
      else items.push({ indent: li[1].length,
        type: /^\d/.test(li[2]) ? "numberedListItem" : "bulletListItem", props: {}, text: li[3] });
    } else if (items.length && line.trim()) {
      items[items.length - 1].text += "\n" + line.trim();
    }
  }
  const root = [];
  const stack = [{ indent: -1, children: root }];
  for (const it of items) {
    const block = { id: bid(), type: it.type, props: it.props,
      content: parseInline(it.text), children: [] };
    while (stack.length > 1 && stack[stack.length - 1].indent >= it.indent) stack.pop();
    stack[stack.length - 1].children.push(block);
    stack.push({ indent: it.indent, children: block.children });
  }
  return root;
}

function tableBlock(raw) {
  const lines = raw.split("\n").filter((l) => l.trim() && !/^<!--/.test(l.trim()));
  const rows = lines.filter((l, i) => !(i === 1 && /^[\s:|-]+$/.test(l)))
    .map((l) => l.trim().replace(/^\||\|$/g, "").split("|")
      .map((c) => ({ type: "tableCell", content: parseInline(c.trim()), props: {} })));
  return { type: "table", props: {}, content: { type: "tableContent", rows: rows.map((cells) => ({ cells })) }, children: [] };
}

function mediaBlock(raw) {
  const img = raw.match(/^!\[([^\]]*)\]\(([^)\s]+)/);
  if (img) return { type: "image", props: { url: img[2], caption: img[1] || "" }, content: undefined, children: [] };
  const vid = raw.match(/^<video src="([^"]+)"/);
  if (vid) return { type: "video", props: { url: vid[1], caption: "" }, content: undefined, children: [] };
  const aud = raw.match(/^<audio src="([^"]+)"/);
  if (aud) return { type: "audio", props: { url: aud[1], caption: "" }, content: undefined, children: [] };
  const pdf = raw.match(/^<pdf src="([^"]+)"(?: title="([^"]*)")?/);
  if (pdf) return { type: "file", props: { url: pdf[1], name: pdf[2] || "PDF" }, content: undefined, children: [] };
  const im = raw.match(/^<image\b[^>]*src="([^"]+)"/);
  if (im) return { type: "image", props: { url: im[1], caption: "" }, content: undefined, children: [] };
  return null;
}

function convertParsed(parsed, rawMap) {
  const out = [];
  for (const b of parsed) {
    const made = convertOne(b, rawMap);
    for (const m of made) {
      // 목록처럼 여러 블록으로 쪼개진 경우 원문은 첫 블록에만 붙이지 않는다
      // (부분 수정 시 전체 원문이 되살아나는 사고 방지). 단일 블록일 때만 원문 보존.
      if (made.length === 1) rawMap.set(m.id, { raw: b.raw, fp: fingerprint(m) });
      out.push(m);
    }
  }
  return out;
}

function convertOne(b, rawMap) {
  const raw = b.raw;
  switch (b.type) {
    case "heading": {
      const text = b.htmlTag ? raw.replace(/<[^>]+>/g, "").trim()
        : raw.replace(/^#{1,6}\s+/, "").trim();
      return [{ id: bid(), type: "heading",
        props: { level: Math.min(3, b.level || 1) }, content: parseInline(text), children: [] }];
    }
    case "paragraph":
      return [{ id: bid(), type: "paragraph", props: {}, content: parseInline(raw.replace(/\n/g, " ")), children: [] }];
    case "quote":
      return [{ id: bid(), type: "quote", props: {},
        content: parseInline(raw.split("\n").map((l) => l.replace(/^\s*>\s?/, "")).join(" ")), children: [] }];
    case "code": {
      const m = raw.match(/^```(\S*)\n?([\s\S]*?)(?:```)?$/);
      return [{ id: bid(), type: "codeBlock", props: { language: m?.[1] || "text" },
        content: [{ type: "text", text: (m?.[2] || "").replace(/\n$/, ""), styles: {} }], children: [] }];
    }
    case "hr":
      return [{ id: bid(), type: "divider", props: {}, content: undefined, children: [] }];
    case "list":
      return listBlocks(raw);
    case "table":
      return [{ id: bid(), ...tableBlock(raw) }];
    case "media": {
      const m = mediaBlock(raw.trim());
      if (m) return [{ id: bid(), ...m }];
      return [rawBlock(raw)];
    }
    case "custom": {
      if (b.tag === "callout" || b.tag === "toggle") {
        const children = convertParsed(b.children || [], rawMap);
        const headingAttr = (b.attrs || "").match(/heading="(h[1-6])"/);
        if (b.tag === "toggle" && headingAttr && children.length) {
          // 토글 제목: 첫 자식이 제목이면 토글 제목으로, 아니면 toggle 블록
          const first = children[0];
          if (first.type === "heading") {
            first.props = { ...first.props, isToggleable: true };
            first.children = [...(first.children || []), ...children.slice(1)];
            rawMap.set(first.id, { raw, fp: fingerprint(first) });
            return [first];
          }
        }
        return [{ id: bid(), type: b.tag === "callout" ? "callout" : "toggleListItem",
          props: {}, content: [], children }];
      }
      if (b.tag === "quote") {
        const children = convertParsed(b.children || [], rawMap);
        return [{ id: bid(), type: "quote", props: {}, content: [], children }];
      }
      return [rawBlock(raw)];
    }
    default:
      return [rawBlock(raw)];
  }
}

function rawBlock(raw) {
  return { id: bid(), type: "kdjRaw", props: { raw }, content: undefined, children: [] };
}

const PROP_DEFAULTS = { textColor: "default", backgroundColor: "default",
  textAlignment: "left", checked: false, caption: "", name: "", level: 1,
  isToggleable: false, language: "text", url: "" };
function normProps(props) {
  const out = {};
  for (const [k, v] of Object.entries(props || {})) {
    if (PROP_DEFAULTS[k] === v) continue;
    out[k] = v;
  }
  return out;
}
function normContent(content) {
  if (!Array.isArray(content)) return content ?? null;
  return content.map((c) => c.type === "link"
    ? { type: "link", href: c.href, content: normContent(c.content) }
    : { type: c.type, text: c.text || "", styles: c.styles || {} });
}
export function fingerprint(block) {
  return JSON.stringify({
    t: block.type, p: normProps(block.props), c: normContent(block.content),
    ch: (block.children || []).map(fingerprint),
  });
}

export function mdToBlocks(body) {
  const rawMap = new Map();
  const blocks = convertParsed(parseBlocks(String(body || "")), rawMap);
  return { blocks: blocks.length ? blocks : [{ id: bid(), type: "paragraph", props: {}, content: [], children: [] }], rawMap };
}

// ---------- 블록 → 마크다운 ----------
function serializeBlock(block, rawMap, depth = 0) {
  const saved = rawMap?.get(block.id);
  if (saved && saved.fp === fingerprint(block)) return saved.raw;
  const indent = "  ".repeat(depth);
  const text = serializeInline(block.content);
  const kids = (block.children || []).map((c) => serializeBlock(c, rawMap, depth + 1)).filter(Boolean);
  switch (block.type) {
    case "heading": {
      const level = Math.min(6, block.props?.level || 1);
      const head = "#".repeat(level) + " " + text;
      if (block.props?.isToggleable) {
        return `<toggle heading="h${level}">\n${head}\n\n${kids.join("\n\n")}\n</toggle>`;
      }
      return [head, ...kids].join("\n\n");
    }
    case "paragraph":
      return [text, ...kids].filter(Boolean).join("\n\n");
    case "quote":
      return ["> " + text, ...kids].filter((x) => x.trim() !== ">").join("\n\n");
    case "bulletListItem":
      return [`${indent}- ${text}`, ...kids].join("\n");
    case "numberedListItem":
      return [`${indent}1. ${text}`, ...kids].join("\n");
    case "checkListItem":
      return [`${indent}- [${block.props?.checked ? "x" : " "}] ${text}`, ...kids].join("\n");
    case "toggleListItem":
      return `<toggle>\n${text}\n\n${kids.join("\n\n")}\n</toggle>`;
    case "callout":
      return `<callout>\n${[text, ...kids].filter(Boolean).join("\n\n")}\n</callout>`;
    case "codeBlock":
      return "```" + (block.props?.language || "") + "\n" + plainText(block.content) + "\n```";
    case "divider":
      return "---";
    case "image":
      return `![${block.props?.caption || ""}](${block.props?.url || ""})`;
    case "video":
      return `<video src="${block.props?.url || ""}" controls></video>`;
    case "audio":
      return `<audio src="${block.props?.url || ""}" controls preload="metadata"></audio>`;
    case "file":
      return /\.pdf($|\?)/i.test(block.props?.name || "") || /pdf/i.test(block.props?.name || "")
        ? `<pdf src="${block.props?.url || ""}" title="${(block.props?.name || "").replace(/"/g, "")}" />`
        : `[📎 ${block.props?.name || "파일"}](${block.props?.url || ""})`;
    case "table": {
      const rows = block.content?.rows || [];
      if (!rows.length) return "";
      const line = (cells) => "| " + cells.map((c) =>
        serializeInline(Array.isArray(c) ? c : c.content)).join(" | ") + " |";
      const head = line(rows[0].cells);
      const sep = "| " + rows[0].cells.map(() => "---").join(" | ") + " |";
      return [head, sep, ...rows.slice(1).map((r) => line(r.cells))].join("\n");
    }
    case "kdjRaw":
      return block.props?.raw || "";
    default:
      return [text, ...kids].filter(Boolean).join("\n\n");
  }
}

const LIST_TYPES = new Set(["bulletListItem", "numberedListItem", "checkListItem"]);
export function blocksToMd(blocks, rawMap) {
  const parts = (blocks || []).map((b) => ({ type: b.type, md: serializeBlock(b, rawMap) }))
    .filter((p) => p.md !== "");
  let out = "";
  parts.forEach((p, i) => {
    if (i > 0) out += (LIST_TYPES.has(p.type) && LIST_TYPES.has(parts[i - 1].type)) ? "\n" : "\n\n";
    out += p.md;
  });
  return out;
}
