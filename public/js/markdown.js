// 마크다운 렌더러 (노션 커스텀 태그 포함, 외부 라이브러리 없음)
import { esc } from "./core.js";
import { embedSrc } from "./rich.js";

const MD_BLOCK_TAGS = ["callout", "toggle", "columns", "column", "tabs", "tab", "quote", "sync-block", "template-button"];

// 텍스트 색상/배경색: <span style="color:#d44c47"> / background-color만 허용 (팔레트 hex)
export const TEXT_COLORS = [
  ["기본", ""], ["회색", "#787774"], ["갈색", "#9f6b53"], ["주황", "#d9730d"],
  ["노랑", "#cb912f"], ["초록", "#448361"], ["파랑", "#337ea9"], ["보라", "#9065b0"],
  ["분홍", "#c14c8a"], ["빨강", "#d44c47"],
];
export const BG_COLORS = [
  ["기본", ""], ["회색", "#f1f1ef"], ["갈색", "#f4eeee"], ["주황", "#fbecdd"],
  ["노랑", "#fbf3db"], ["초록", "#edf3ec"], ["파랑", "#e7f3f8"], ["보라", "#f6f3f9"],
  ["분홍", "#faf1f5"], ["빨강", "#fdebec"],
];

export function mdInline(s) {
  let raw = String(s);
  let mark = "\u0007";
  while (raw.includes(mark)) mark += "_";
  const tokens = [];
  const hold = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `${mark}T${idx}${mark}`;
  };
  const holdCode = (code) => hold(`<code>${esc(code)}</code>`);
  // 1) 인라인 코드(`...` 및 <code>...</code>)를 최우선 보호
  raw = raw.replace(/`([^`]+)`/g, (m, code) => holdCode(code));
  raw = raw.replace(/<code>([\s\S]*?)<\/code>/g, (m, inner) => holdCode(inner));
  // 2) 색상 span, 인라인 video/date/todo는 esc() 전에 구조 그대로 보호
  raw = raw.replace(/<span\s+style="([^"]*)">/g, (m, style) => {
    const color = (style.match(/(?:^|;)\s*color:\s*(#[0-9a-fA-F]{3,8})/) || [])[1];
    const bg = (style.match(/background(?:-color)?:\s*(#[0-9a-fA-F]{3,8})/) || [])[1];
    if (!color && !bg) return "";
    const css = [color && `color:${color}`, bg && `background-color:${bg};border-radius:3px;padding:0 2px`]
      .filter(Boolean).join(";");
    return hold(`<span style="${css}">`);
  }).replace(/<\/span>/g, () => hold("</span>")).replace(/\\~/g, "~");
  raw = raw.replace(/<video src="\/api\/files\/(\d+)" controls(?: preload="metadata")?><\/video>/g,
    (m, id) => hold(`<video src="/api/files/${id}" controls preload="metadata" style="max-width:100%;border-radius:8px"></video>`));
  raw = raw.replace(/<date\b[^>]*?start="([^"]+)"[^>]*?\/?>/g, (m, d) => {
    const safeD = esc(d);
    return hold(`<span class="md-date-mention" data-date="${safeD}">@${safeD}</span>`);
  });
  const todoPlaceholders = [];
  raw = raw.replace(/<todo\b([^>]*)>([\s\S]*?)<\/todo>/g, (m, attrs, inner) => {
    const idx = todoPlaceholders.length;
    todoPlaceholders.push(`${/checked="true"/.test(attrs) ? "☑" : "☐"} `);
    return `${mark}D${idx}${mark}${inner.trim()}`;
  });
  raw = raw.replace(/<\/?todo\b[^>]*?>/g, "");
  // 3) 나머지 문자열을 이스케이프한 뒤 링크/이미지를 먼저 플레이스홀더로 격리
  let t = esc(raw);
  t = t.replace(
    /!\[([^\]]*)\]\((https?:[^)\s]+|\/api\/files\/\d+)\)/g,
    (m, alt, url) => hold(`<img src="${url}" alt="${alt}" loading="lazy" style="max-width:100%;border-radius:8px">`)
  );
  t = t.replace(
    /\[([^\]]+)\]\(#note\/(\d+)\)/g,
    (m, label, id) => hold(`<a href="#note/${id}" data-note-link="${id}">${label}</a>`)
  );
  t = t.replace(
    /\[([^\]]+)\]\((https?:[^)\s]+|\/api\/files\/\d+)\)/g,
    (m, label, url) => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
  );
  // 3.5) 인라인 수식 $...$를 강조 치환보다 먼저 격리해 수식 안 *·_가 <em>/<strong>로 깨지지 않게 보호
  t = t.replace(/\$([^$\n]+)\$/g,
    (m, tex) => hold(`<span class="md-math-inline" data-tex="${tex.replace(/"/g, "&quot;")}">${tex}</span>`));
  // 4) 강조·취소선·서식 태그·미허용 태그 제거
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  t = t.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  t = t.replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/g, "<u>$1</u>");
  t = t.replace(/&lt;(?:b|strong)&gt;(.*?)&lt;\/(?:b|strong)&gt;/g, "<strong>$1</strong>");
  t = t.replace(/&lt;(?:i|em)&gt;(.*?)&lt;\/(?:i|em)&gt;/g, "<em>$1</em>");
  t = t.replace(/&lt;br\s*\/?&gt;/g, "<br>");
  t = t.replace(/&lt;\/?[a-zA-Z][^&]*?&gt;/g, "");
  // 5) 플레이스홀더 복원 (중첩 복원을 위해 역순 치환)
  const todoRe = new RegExp(`${mark}D(\\d+)${mark}`, "g");
  t = t.replace(todoRe, (m, i) => todoPlaceholders[Number(i)] || "");
  const tokRe = new RegExp(`${mark}T(\\d+)${mark}`, "g");
  while (tokRe.test(t)) {
    tokRe.lastIndex = 0;
    t = t.replace(tokRe, (m, i) => tokens[Number(i)] || "");
  }
  return t;
}



// ---------- 번호 목록 마커 (1. / a. / i.) ----------
export const LIST_MARKER_RE = /^(\s*)([-*+]|\d+[.)]|[a-z][.)]|[ivxlcdm]+[.)])\s+(.*)$/;
export function markerKind(marker) {
  if (/^\d/.test(marker)) return "num";
  if (/^[ivxlcdm]+[.)]$/.test(marker) && marker.length > 2) return "roman";
  if (/^[a-z][.)]$/.test(marker)) return marker[0] === "i" ? "roman" : "alpha";
  return "bullet";
}
export function toRoman(n) {
  const table = [[1000,"m"],[900,"cm"],[500,"d"],[400,"cd"],[100,"c"],[90,"xc"],[50,"l"],[40,"xl"],[10,"x"],[9,"ix"],[5,"v"],[4,"iv"],[1,"i"]];
  let out = "";
  for (const [v, r] of table) while (n >= v) { out += r; n -= v; }
  return out || "i";
}
export function fromRoman(r) {
  const vals = { i:1, v:5, x:10, l:50, c:100, d:500, m:1000 };
  let n = 0;
  for (let i = 0; i < r.length; i++) {
    const cur = vals[r[i]] || 0, next = vals[r[i + 1]] || 0;
    n += cur < next ? -cur : cur;
  }
  return Math.max(1, n);
}
export const toAlpha = (n) => {
  let out = "";
  while (n > 0) { n--; out = String.fromCharCode(97 + (n % 26)) + out; n = Math.floor(n / 26); }
  return out || "a";
};
export function markerValue(marker) {
  const kind = markerKind(marker);
  const core = marker.replace(/[.)]$/, "");
  if (kind === "num") return parseInt(core, 10) || 1;
  if (kind === "roman") return fromRoman(core);
  if (kind === "alpha") return [...core].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 96, 0);
  return 1;
}
export function formatMarker(kind, value, punct = ".") {
  if (kind === "alpha") return toAlpha(value) + punct;
  if (kind === "roman") return toRoman(value) + punct;
  return value + punct;
}
export function nextMarker(marker) {
  const kind = markerKind(marker);
  if (kind === "bullet") return "-";
  return formatMarker(kind, markerValue(marker) + 1, marker.endsWith(")") ? ")" : ".");
}

// ---------- 표 메타(헤더/셀 색상/병합) ----------
// 저장 형식: 표 바로 앞 줄에 <!-- table:{...} --> (없으면 기존 표와 동일)
export function parseTableMeta(line) {
  const m = String(line || "").trim().match(/^<!--\s*table:(\{.*\})\s*-->$/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
export const tableMetaLine = (meta) => meta && Object.keys(meta).length
  ? `<!-- table:${JSON.stringify(meta)} -->` : "";
export function splitTableRow(l) {
  const cells = [];
  let cur = "";
  const body = String(l).trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") { cur += "|"; i++; }
    else if (body[i] === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += body[i];
  }
  cells.push(cur.trim());
  return cells;
}
export function renderTableHtml(head, rows, meta = {}) {
  const grid = [head, ...rows];
  const headerRow = meta.headerRow !== false;
  const headerCol = !!meta.headerCol;
  const cellsMeta = meta.cells || {};
  const renderRow = (row, r) => {
    const tds = [];
    for (let c = 0; c < head.length; c++) {
      const cm = cellsMeta[`${r},${c}`] || {};
      if (cm.hidden) continue;
      const isHead = (headerRow && r === 0) || (headerCol && c === 0);
      const tag = isHead ? "th" : "td";
      const styles = ["text-align:left", "white-space:normal"];
      if (/^#[0-9a-fA-F]{3,8}$/.test(cm.bg || "")) styles.push(`background-color:${cm.bg}`);
      if (/^#[0-9a-fA-F]{3,8}$/.test(cm.color || "")) styles.push(`color:${cm.color}`);
      const span = `${cm.colspan > 1 ? ` colspan="${Math.min(cm.colspan, head.length - c)}"` : ""}`
        + `${cm.rowspan > 1 ? ` rowspan="${Math.min(cm.rowspan, grid.length - r)}"` : ""}`;
      tds.push(`<${tag} data-r="${r}" data-c="${c}"${span} style="${styles.join(";")}">${mdInline(row[c] || "")}</${tag}>`);
    }
    return `<tr>${tds.join("")}</tr>`;
  };
  const headHtml = headerRow && grid.length ? `<thead>${renderRow(grid[0], 0)}</thead>` : "";
  const bodyRows = grid.slice(headerRow ? 1 : 0)
    .map((row, i) => renderRow(row, i + (headerRow ? 1 : 0))).join("");
  return `<div class="table-wrap md-table"><table>${headHtml}<tbody>${bodyRows}</tbody></table></div>`;
}

// ---------- 이미지/파일 블록 ----------
export function parseImageBlock(line) {
  const t = String(line || "").trim();
  let m = t.match(/^<image\b([^>]*)\/>$/);
  if (m) {
    const attr = (n) => (m[1].match(new RegExp(`${n}="([^"]*)"`)) || [])[1] || "";
    return { src: attr("src"), alt: attr("alt"), width: attr("width"),
      align: attr("align") || "center", caption: attr("caption") };
  }
  m = t.match(/^!\[([^\]]*)\]\((https?:[^)\s]+|\/api\/files\/\d+)(?:\s+"([^"]*)")?\)$/);
  if (m) return { src: m[2], alt: m[1], width: "", align: "center", caption: m[3] || "" };
  return null;
}
export function imageBlockRaw(img) {
  const a = (n, v) => v ? ` ${n}="${String(v).replace(/"/g, "&quot;")}"` : "";
  return `<image src="${img.src}"${a("alt", img.alt)}${a("width", img.width)}`
    + `${a("align", img.align && img.align !== "center" ? img.align : "")}${a("caption", img.caption)} />`;
}
export function renderImageHtml(img) {
  if (!img || !/^(https?:\/\/|\/api\/files\/\d+)/.test(img.src)) return "";
  const width = /^(\d{1,3}%|\d{2,4}px)$/.test(img.width || "") ? img.width : "";
  const align = ["left", "center", "right"].includes(img.align) ? img.align : "center";
  return `<figure class="md-figure md-align-${align}">`
    + `<img src="${esc(img.src)}" alt="${esc(img.alt || "")}" loading="lazy"`
    + `${width ? ` style="width:${width}"` : ""}>`
    + `${img.caption ? `<figcaption>${mdInline(img.caption)}</figcaption>` : ""}</figure>`;
}
export function renderPdfHtml(src, title = "PDF") {
  if (!/^(https:\/\/|\/api\/files\/\d+)/.test(src || "")) return "";
  return `<div class="md-pdf"><iframe src="${esc(src)}" title="${esc(title)}" loading="lazy"></iframe>`
    + `<a class="md-file-link" href="${esc(src)}" target="_blank" rel="noopener noreferrer">📄 ${esc(title)} 열기</a></div>`;
}
const attrOf = (attrs, name) =>
  (String(attrs || "").match(new RegExp(`${name}="([^"]*)"`)) || [])[1] || "";

function mdCustomBlock(tag, attrs, inner) {
  if (tag === "callout") {
    // 콜아웃은 아이콘 없이 표시한다 (icon 속성이 있어도 렌더링하지 않음)
    const bg = (attrs.match(/color="(#[0-9a-fA-F]{3,8})"/) || [])[1];
    return `<div class="md-callout" ${bg ? `style="background-color:${bg}"` : ""}><div class="md-callout-body">${mdBlocks(inner.trim())}</div></div>`;
  }
  if (tag === "toggle") {
    const lines = inner.trim().split("\n");
    const title = lines[0] || "";
    const rest = lines.slice(1).join("\n").trim();
    const heading = (attrs.match(/heading="h([1-3])"/) || [])[1];
    const cls = heading ? `md-toggle md-toggle-h${heading}` : "md-toggle";
    return `<details class="${cls}"><summary>${mdInline(title.replace(/^#{1,6}\s+/, ""))}</summary>${rest ? mdBlocks(rest) : ""}</details>`;
  }
  if (tag === "quote") return `<blockquote class="md-quote">${mdBlocks(inner.trim())}</blockquote>`;
  if (tag === "sync-block") {
    const id = attrOf(attrs, "id") || "sync";
    return `<div class="md-sync" data-sync-id="${esc(id)}"><div class="md-sync-label">↻ 동기화 블록</div>`
      + `<div class="md-sync-body">${mdBlocks(inner.trim())}</div></div>`;
  }
  if (tag === "template-button") {
    const label = attrOf(attrs, "label") || "템플릿";
    return `<div class="md-template" data-template-label="${esc(label)}" `
      + `data-template-content="${esc(inner.trim())}">`
      + `<button type="button" class="btn md-template-btn">${esc(label)}</button></div>`;
  }
  if (tag === "columns") return `<div class="md-columns">${mdBlocks(inner)}</div>`;
  if (tag === "tabs") return mdBlocks(inner);
  if (tag === "column") {
    const ratio = (attrs.match(/ratio="([\d.]+)"/) || [])[1];
    return `<div class="md-column" ${ratio ? `style="flex:${ratio} 1 0"` : ""}>${mdBlocks(inner.trim())}</div>`;
  }
  if (tag === "tab") {
    let title = (attrs.match(/title="([^"]+)"/) || [])[1] || "";
    let body = inner.trim();
    if (!title) {
      const lines = body.split("\n");
      const first = (lines[0] || "").trim();
      if (first && first.length <= 20 && !first.startsWith("<")) {
        title = first;
        body = lines.slice(1).join("\n").trim();
      }
    }
    return `<div class="md-tab">${title ? `<h4 class="md-tab-title">${esc(title)}</h4>` : ""}${mdBlocks(body)}</div>`;
  }
  return mdBlocks(inner);
}

function mdBlocks(s) {
  const re = new RegExp(`<(${MD_BLOCK_TAGS.join("|")})\\b([^>]*)>`);
  const m = s.match(re);
  if (m) {
    const tag = m[1];
    const start = m.index;
    const innerStart = start + m[0].length;
    const tagRe = new RegExp(`</?${tag}\\b[^>]*>`, "g");
    tagRe.lastIndex = innerStart;
    let depth = 1, tm, innerEnd = -1, afterEnd = -1;
    while ((tm = tagRe.exec(s))) {
      if (tm[0].startsWith("</")) {
        depth--;
        if (depth === 0) { innerEnd = tm.index; afterEnd = tm.index + tm[0].length; break; }
      } else if (!tm[0].endsWith("/>")) depth++;
    }
    if (innerEnd >= 0) {
      return mdBlocks(s.slice(0, start)) + mdCustomBlock(tag, m[2], s.slice(innerStart, innerEnd)) + mdBlocks(s.slice(afterEnd));
    }
  }
  return mdPlain(s);
}

function mdPlain(s) {
  const lines = s.split("\n");
  const out = [];
  let i = 0;
  const isTableSep = (l) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes("-");
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || /^<(p|br|empty-block)\s*\/?>$/.test(trimmed)) { i++; continue; }
    if (trimmed.startsWith("$$")) {
      const buf = [trimmed.replace(/^\$\$/, "")];
      i++;
      if (!buf[0].includes("$$")) {
        while (i < lines.length && !lines[i].includes("$$")) buf.push(lines[i++]);
        if (i < lines.length) { buf.push(lines[i].replace(/\$\$.*$/, "")); i++; }
      } else buf[0] = buf[0].replace(/\$\$.*$/, "");
      const tex = buf.join("\n").trim();
      out.push(`<div class="md-math" data-tex="${esc(tex)}">${esc(tex)}</div>`);
      continue;
    }
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().split(/\s+/)[0].toLowerCase();
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) buf.push(lines[i++]);
      i++;
      const code = buf.join("\n");
      if (lang === "mermaid") {
        out.push(`<div class="md-mermaid" data-source="${esc(code)}"><pre class="md-code"><code>${esc(code)}</code></pre></div>`);
      } else {
        out.push(`<div class="md-code-wrap">${lang ? `<div class="md-code-lang">${esc(lang)}</div>` : ""}<pre class="md-code"><code>${esc(code)}</code></pre></div>`);
      }
      continue;
    }
    // 이미지 / PDF / 오디오 단독 블록
    const imgBlock = parseImageBlock(trimmed);
    if (imgBlock) { out.push(renderImageHtml(imgBlock)); i++; continue; }
    const pdfM = trimmed.match(/^<pdf\b([^>]*)\/>$/)
      || trimmed.match(/^\[([^\]]*\.pdf)\]\((\/api\/files\/\d+|https?:[^)\s]+)\)$/i);
    if (pdfM) {
      const src = pdfM[2] || attrOf(pdfM[1], "src") || attrOf(pdfM[1], "url");
      const title = pdfM[2] ? pdfM[1] : (attrOf(pdfM[1], "title") || "PDF");
      out.push(renderPdfHtml(src, title)); i++; continue;
    }
    const audioM = trimmed.match(/^<audio\b([^>]*)>(?:<\/audio>)?$/);
    if (audioM) {
      const src = attrOf(audioM[1], "src");
      if (/^(https?:\/\/|\/api\/files\/\d+)/.test(src))
        out.push(`<audio class="md-audio" src="${esc(src)}" controls preload="metadata"></audio>`);
      i++; continue;
    }
    const h = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const lv = Math.min(h[1].length + 1, 6);
      out.push(`<h${lv} class="md-h">${mdInline(h[2])}</h${lv}>`);
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { out.push('<hr class="md-hr">'); i++; continue; }
    const tableMeta = parseTableMeta(trimmed);
    const tableAt = tableMeta ? i + 1 : i;
    if (tableAt + 1 < lines.length && lines[tableAt].includes("|") && isTableSep(lines[tableAt + 1])) {
      const head = splitTableRow(lines[tableAt]);
      i = tableAt + 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      out.push(renderTableHtml(head, rows, tableMeta || {}));
      continue;
    }
    if (trimmed.startsWith(">")) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        buf.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote class="md-quote">${mdBlocks(buf.join("\n"))}</blockquote>`);
      continue;
    }
    if (LIST_MARKER_RE.test(line)) {
      const items = [];
      let ordered = null;
      while (i < lines.length && LIST_MARKER_RE.test(lines[i])) {
        const lm = lines[i].match(LIST_MARKER_RE);
        if (ordered === null) ordered = markerKind(lm[2]) !== "bullet";
        items.push({ indent: lm[1].length, marker: lm[2], text: lm[3] });
        i++;
        while (i < lines.length && lines[i].trim() && /^\s{2,}/.test(lines[i])
               && !LIST_MARKER_RE.test(lines[i])) {
          items[items.length - 1].text += " " + lines[i].trim();
          i++;
        }
      }
      const renderItem = (it) => {
        const cb = it.text.match(/^\[([ xX])\]\s+(.*)$/);
        if (cb) {
          const done = cb[1].toLowerCase() === "x";
          return `<li class="md-check"><input type="checkbox" disabled ${done ? "checked" : ""}> <span class="${done ? "md-done" : ""}">${mdInline(cb[2])}</span></li>`;
        }
        const kind = markerKind(it.marker || "-");
        return kind === "bullet" ? `<li>${mdInline(it.text)}</li>`
          : `<li class="md-oli" data-marker="${esc(it.marker)}"><span class="md-oli-marker">${esc(it.marker)}</span>${mdInline(it.text)}</li>`;
      };
      const tag = ordered ? "ol" : "ul";
      let html = `<${tag} class="md-list">`;
      let nested = false;
      for (const it of items) {
        const deep = it.indent >= 2;
        if (deep && !nested) { html += `<${tag} class="md-list">`; nested = true; }
        if (!deep && nested) { html += `</${tag}>`; nested = false; }
        html += renderItem(it);
      }
      if (nested) html += `</${tag}>`;
      html += `</${tag}>`;
      out.push(html);
      continue;
    }
    const buf = [trimmed];
    i++;
    while (i < lines.length && lines[i].trim()
           && !/^(#{1,6})\s/.test(lines[i].trim())
           && !LIST_MARKER_RE.test(lines[i])
           && !lines[i].trim().startsWith(">")
           && !lines[i].trim().startsWith("```")
           // 빈 줄 없이 표가 이어지면 문단에서 끊어 표로 렌더링
           && !(lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))) {
      buf.push(lines[i].trim());
      i++;
    }
    out.push(`<p class="md-p">${buf.map(mdInline).join("<br>")}</p>`);
  }
  return out.join("\n");
}

export function renderMarkdown(md) {
  if (!md) return '<p class="empty">본문이 없습니다</p>';
  let s = String(md).replace(/<p\s*\/>/g, "").replace(/\r\n/g, "\n");
  // 편집기 동영상 블록은 아래 일반 태그 처리에 뭉개지지 않게 자리표시로 보호
  s = s.replace(/<video src="\/api\/files\/(\d+)" controls(?: preload="metadata")?><\/video>/g,
    "\n\n@@VIDEO:$1@@\n\n");
  // 임베드 블록: 허용 목록(rich.js embedSrc)만 iframe, 그 외는 북마크 카드.
  // 임의 URL iframe은 보안상 허용하지 않는다.
  const embeds = [];
  s = s.replace(/<embed\b([^>]*?)\/>/g, (m, attrs) => {
    const url = (attrs.match(/url="([^"]+)"/) || [])[1];
    if (!url || !/^https?:\/\//.test(url)) return "";
    const src = embedSrc(url.replace(/&amp;/g, "&"),
      typeof location !== "undefined" ? location.hostname : "");
    if (src) { embeds.push(src); return `\n\n@@EMBED:${embeds.length - 1}@@\n\n`; }
    return `<bookmark url="${url}" />`;
  });
  // PDF 쌍 태그는 인라인 뷰어 블록으로
  s = s.replace(/<pdf\b([^>]*)>([\s\S]*?)<\/pdf>/g, (m, attrs, inner) => {
    const src = attrOf(attrs, "src") || attrOf(attrs, "url");
    const title = attrOf(attrs, "title") || inner.replace(/<[^>]+>/g, "").trim() || "PDF";
    return src ? `\n\n<pdf src="${src}" title="${title.replace(/"/g, "")}" />\n\n` : inner;
  });
  // 북마크 블록: 카드로 렌더링 (자리표시 보호)
  const bookmarks = [];
  s = s.replace(/<bookmark\b([^>]*?)(?:\/>|>([\s\S]*?)<\/bookmark>)/g, (m, attrs, inner) => {
    const url = (attrs.match(/(?:url|source|href)="([^"]+)"/) || [])[1];
    if (!url || !/^https?:\/\//.test(url)) return "";
    const title = (attrs.match(/title="([^"]+)"/) || [])[1]
      || (inner || "").replace(/<[^>]+>/g, "").trim() || url;
    let host = url;
    try { host = new URL(url).hostname; } catch { /* 그대로 */ }
    bookmarks.push(`<a class="md-bookmark" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><span class="md-bookmark-title">${esc(title)}</span><span class="md-bookmark-url">${esc(host)}</span></a>`);
    return `\n\n@@BOOKMARK:${bookmarks.length - 1}@@\n\n`;
  });
  // 목차 블록: 문서 제목들로 자동 생성
  if (/<toc\s*\/?>/.test(s)) {
    const heads = [...s.matchAll(/^(#{1,3})\s+(.+)$/gm)]
      .map((m) => `<div class="md-toc-item md-toc-h${m[1].length}">${mdInline(m[2].trim())}</div>`).join("");
    s = s.replace(/<toc\s*\/?>/g, `\n\n@@TOC@@\n\n`);
    var tocHtml = `<nav class="md-toc">${heads || '<div class="md-toc-item">제목이 없습니다</div>'}</nav>`;
  }
  s = s.replace(/<(database|page|file|video|embed|link-preview)\b([^>]*)>([\s\S]*?)<\/\1>/g,
    (m, tag, attrs, inner) => {
      const url = (attrs.match(/url="([^"]+)"/) || [])[1] || (attrs.match(/href="([^"]+)"/) || [])[1];
      const label = inner.replace(/<[^>]+>/g, "").trim() || tag;
      return url ? `[${label}](${url})` : label;
    });
  s = s.replace(/<(database|page|file|video|embed|bookmark)\b([^>]*)\/>/g, (m, tag, attrs) => {
    const url = (attrs.match(/url="([^"]+)"/) || [])[1] || (attrs.match(/src="([^"]+)"/) || [])[1];
    const label = (attrs.match(/title="([^"]+)"/) || [])[1] || tag;
    return url ? `[${label}](${url})` : "";
  });
  s = s.replace(/<(image|file)\b([^>]*)\/>/g, (m, tag, attrs) => {
    if (tag === "image" && /src="/.test(attrs)) return m;
    const name = (attrs.match(/name=([^"&]+)/) || [])[1] || tag;
    let label = name;
    try { label = decodeURIComponent(name); } catch {}
    return (tag === "image" ? "🖼 " : "📎 ") + label;
  });
  s = s.replace(/<bookmark\b([^>]*)\/>/g, (m, attrs) => {
    const url = (attrs.match(/source="([^"]+)"/) || [])[1];
    return url ? `[${url}](${url})` : "";
  });
  s = s.replace(/<unknown\b([^>]*)\/>/g, (m, attrs) => {
    const url = (attrs.match(/url="([^"]+)"/) || [])[1];
    return url ? `[링크](${url})` : "";
  });
  s = s.replace(/<date\b([^>]*)\/>/g, (m, attrs) => {
    const d = (attrs.match(/start="([^"]+)"/) || [])[1];
    return d ? `@@DATE:${d}@@` : "";
  });
  s = s.replace(/<\/?meeting-notes[^>]*>/g, "");
  s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/g, (m, inner) => {
    const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((r) =>
      [...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)]
        .map((c) => c[1].replace(/<br\s*\/>/g, " ").replace(/\s*\n\s*/g, " ").trim().replace(/\|/g, "\\|")));
    if (!rows.length) return "";
    const head = rows[0];
    const sep = head.map(() => "---");
    return "\n" + [head, sep, ...rows.slice(1)].map((r) => "| " + r.join(" | ") + " |").join("\n") + "\n";
  });
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/g,
    (m, inner) => "- " + inner.replace(/\s*\n\s*/g, " ").trim() + "\n");
  s = s.replace(/<\/?(ul|ol)\b[^>]*>/g, "\n");
  s = s.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/g, "\n$1\n");
  // 노션 fetch 아티팩트(부모 DB 스키마 덤프)는 표시하지 않음
  s = s.replace(/<parent-data-source-schema\b[^>]*>[\s\S]*?<\/parent-data-source-schema>/g, "");
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g,
    (m, lv, inner) => `\n${"#".repeat(Number(lv))} ${inner.replace(/\s*\n\s*/g, " ").trim()}\n`);
  // 줄 시작(들여쓰기 포함) todo 블록 → 체크박스 목록 항목
  s = s.replace(/^([ \t]*)<todo\b([^>]*)>([\s\S]*?)<\/todo>[ \t]*$/gm, (m, indent, attrs, inner) =>
    `${indent}- [${/checked="true"/.test(attrs) ? "x" : " "}] ${inner.replace(/\s*\n\s*/g, " ").trim()}`);
  // 문장 중간 인라인 todo → 체크 표시
  s = s.replace(/<todo\b([^>]*)>([\s\S]*?)<\/todo>/g, (m, attrs, inner) =>
    `${/checked="true"/.test(attrs) ? "☑" : "☐"} ${inner.replace(/\s*\n\s*/g, " ").trim()}`);
  // 닫는 태그 없는 todo: 태그만 있는 줄은 다음 줄을 내용으로, 그 외는 태그 제거
  s = s.replace(/^([ \t]*)<todo\b([^>]*)>[ \t]*\n[ \t]*([^\n]+)$/gm, (m, indent, attrs, text) =>
    `${indent}- [${/checked="true"/.test(attrs) ? "x" : " "}] ${text.trim()}`);
  s = s.replace(/<\/?todo\b[^>]*>/g, "");
  s = s.replace(/<mention\b[^>]*>([\s\S]*?)<\/mention>/g, "$1");
  s = s.replace(/<mention\b([^>]*)\/>/g, (m, attrs) => (attrs.match(/title="([^"]+)"/) || [])[1] || "");
  return mdBlocks(s).replace(/<p class="md-p">@@VIDEO:(\d+)@@<\/p>/g,
    '<video src="/api/files/$1" controls preload="metadata" style="max-width:100%;border-radius:8px"></video>')
    .replace(/<p class="md-p">@@BOOKMARK:(\d+)@@<\/p>/g, (m, i) => bookmarks[Number(i)] || "")
    .replace(/<p class="md-p">@@TOC@@<\/p>/g, () => tocHtml || "")
    .replace(/<p class="md-p">@@EMBED:(\d+)@@<\/p>/g,
      (m, i) => embeds[Number(i)] ? `<div class="md-embed"><iframe src="${esc(embeds[Number(i)])}" allowfullscreen loading="lazy" title="임베드" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"></iframe></div>` : "")
    .replace(/@@DATE:([0-9-]+)@@/g,
      (m, d) => `<span class="md-date-mention" data-date="${d}">@${d}</span>`)
    .replace(/<p class="md-p">(https?:\/\/[^<\s]+)<\/p>/g, (m, rawUrl) => {
      const url = rawUrl.replace(/&amp;/g, "&");
      const src = embedSrc(url, typeof location !== "undefined" ? location.hostname : "");
      if (src) return `<div class="md-embed"><iframe src="${esc(src)}" allowfullscreen loading="lazy" title="임베드" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"></iframe></div>`;
      let host = url;
      try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* 원문 유지 */ }
      return `<a class="md-bookmark" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><span class="md-bookmark-title">${esc(host)}</span><span class="md-bookmark-url">${esc(url)}</span></a>`;
    });
}

// 토글 접힘 상태 유지: scope(노트 id 등) + 토글 제목/순번 키로 localStorage 저장.
// 저장된 상태가 없으면 렌더링 기본값(읽기=접힘, 편집기=펼침)을 그대로 둔다.
export function bindToggleState(root, scope) {
  if (!root || !scope) return;
  const seen = new Map();
  root.querySelectorAll("details.md-toggle").forEach((d) => {
    const title = (d.querySelector("summary")?.textContent || "").trim();
    const nth = seen.get(title) || 0;
    seen.set(title, nth + 1);
    const key = `kdj-toggle:${scope}:${title}#${nth}`;
    try {
      const saved = localStorage.getItem(key);
      if (saved === "open") d.open = true;
      else if (saved === "closed") d.open = false;
    } catch { /* localStorage 불가 환경 무시 */ }
    const summary = d.querySelector("summary");
    summary?.addEventListener("click", () => {
      setTimeout(() => {
        try { localStorage.setItem(key, d.open ? "open" : "closed"); } catch { /* 무시 */ }
      }, 0);
    });
  });
}
