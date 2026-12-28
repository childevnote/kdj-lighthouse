// 노트 내보내기 (.md / .txt) 순수 변환·다운로드 유틸 (전 노트 8종 공통)

export function sanitizeExportName(raw, fallback = "note") {
  const s = String(raw || "")
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80);
  return s || fallback;
}

export function exportFilename({ kind, id, title, date, ext }) {
  const safeExt = ext === "txt" ? "txt" : "md";
  const base = kind === "admindoc"
    ? `${date || "performance"}-성능기록`
    : (title || `${kind || "note"}-${date || id || ""}`);
  return `${sanitizeExportName(base, `note-${id || "export"}`)}.${safeExt}`;
}

function collectMetaLines({ kind, date, meta, columns = [] }) {
  const lines = [];
  const m = meta && typeof meta === "object" ? meta : {};
  if (date) lines.push(`날짜: ${date}`);
  if (kind === "qt" && m.passage) lines.push(`본문 범위: ${m.passage}`);
  if (kind === "sermon") {
    if (m.category) lines.push(`종류: ${m.category}`);
    if (m.preacher) lines.push(`설교자: ${m.preacher}`);
    if (Array.isArray(m.passage) && m.passage.length) lines.push(`본문: ${m.passage.join(", ")}`);
  }
  if (kind === "worklog") {
    let tags = m["종류"];
    if (typeof tags === "string") {
      try { tags = JSON.parse(tags); } catch { tags = [tags]; }
    }
    if (Array.isArray(tags) && tags.filter(Boolean).length) {
      lines.push(`종류: ${tags.filter(Boolean).join(", ")}`);
    }
  }
  if (kind === "mail") {
    const parts = ["신규", "읽음 처리", "검토 필요", "삭제 처리"]
      .filter((k) => m[k] != null && m[k] !== "")
      .map((k) => `${k} ${m[k]}`);
    if (parts.length) lines.push(`메일: ${parts.join(" · ")}`);
  }
  if (kind === "project" && m.root) lines.push(`그룹: ${m.root}`);
  const custom = m.custom_columns && typeof m.custom_columns === "object" ? m.custom_columns : {};
  for (const col of columns || []) {
    if (col.system) continue;
    const v = custom[col.id];
    if (v == null || v === "" || (Array.isArray(v) && !v.length)) continue;
    lines.push(`${col.label}: ${Array.isArray(v) ? v.join(", ") : v}`);
  }
  return lines;
}

function stripInlineToPlain(line) {
  return String(line || "")
    .replace(/<date\b[^>]*\bstart="([^"]+)"[^>]*\/?>/gi, "@$1")
    .replace(/<pdf\b([^>]*)\/>/gi, (_, a) => {
      const src = (a.match(/\bsrc="([^"]*)"/) || [])[1] || "";
      const title = (a.match(/\btitle="([^"]*)"/) || [])[1] || "PDF";
      return src ? `[PDF: ${title}] ${src}` : `[PDF: ${title}]`;
    })
    .replace(/<bookmark\b([^>]*)\/>/gi, (_, a) => {
      const url = (a.match(/\burl="([^"]*)"/) || [])[1] || "";
      const title = (a.match(/\btitle="([^"]*)"/) || [])[1] || url;
      return url ? (title === url ? url : `[북마크: ${title}] ${url}`) : title;
    })
    .replace(/<embed\b([^>]*)\/>/gi, (_, a) => {
      const url = (a.match(/\burl="([^"]*)"/) || [])[1] || "";
      return url ? `[임베드] ${url}` : "[임베드]";
    })
    .replace(/<image\b([^>]*)\/>/gi, (_, a) => {
      const src = (a.match(/\bsrc="([^"]*)"/) || [])[1] || "";
      const cap = (a.match(/\bcaption="([^"]*)"/) || [])[1] || "";
      return cap ? `[이미지: ${cap}] ${src}` : `[이미지] ${src}`;
    })
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, url) =>
      (alt ? `[이미지: ${alt}] ${url}` : `[이미지] ${url}`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, url) =>
      (label === url ? url : `${label} (${url})`))
    .replace(/<video\b[^>]*\bsrc="([^"]*)"[^>]*><\/video>/gi, "[동영상] $1")
    .replace(/<audio\b[^>]*\bsrc="([^"]*)"[^>]*>(?:<\/audio>)?/gi, "[오디오] $1")
    .replace(/<toc\s*\/>/gi, "[목차]")
    .replace(/<p\s*\/>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<span\b[^>]*>([\s\S]*?)<\/span>/gi, "$1")
    .replace(/<\/?(?:u|b|i|s|em|strong|del|code|br\s*\/?)>/gi, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/(?<!~)~([^~\n]+)~(?!~)/g, "$1")
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, "$1");
}

export function markdownToPlainText(md) {
  const raw = String(md || "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return "";
  const lines = raw.split("\n");
  const out = [];
  let inCode = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(line);
      continue;
    }
    if (/^\$\$/.test(trimmed)) continue;
    // 커스텀 블록 여닫는 태그 제거 (내부 텍스트·들여쓰기 유지)
    if (/^<\/?(?:callout|toggle|columns|column|tabs|tab|quote|sync-block|template-button)\b[^>]*>$/i.test(trimmed)) {
      continue;
    }
    if (/^<!--.*-->$/.test(trimmed)) continue;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push("--------");
      continue;
    }
    const todoTag = line.match(/^(\s*)<todo\b([^>]*)>([\s\S]*?)<\/todo>\s*$/i);
    if (todoTag) {
      const checked = /checked="true"/.test(todoTag[2]);
      out.push(`${todoTag[1]}[${checked ? "x" : " "}] ${stripInlineToPlain(todoTag[3].trim())}`);
      continue;
    }
    const checkLine = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (checkLine) {
      const checked = checkLine[2].toLowerCase() === "x";
      out.push(`${checkLine[1]}[${checked ? "x" : " "}] ${stripInlineToPlain(checkLine[3])}`);
      continue;
    }
    const headingLine = trimmed.match(/^#{1,6}\s+(.*)$/);
    if (headingLine) {
      out.push(stripInlineToPlain(headingLine[1]));
      continue;
    }
    const htmlHeading = trimmed.match(/^<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>$/i);
    if (htmlHeading) {
      out.push(stripInlineToPlain(htmlHeading[1]));
      continue;
    }
    const quoteLine = line.match(/^\s*>\s?(.*)$/);
    if (quoteLine) {
      out.push(stripInlineToPlain(quoteLine[1]));
      continue;
    }
    // 마크다운 표 구분선 제거, 데이터 행은 탭 대신 " | "로 깔끔하게 정리
    if (/^\s*\|[\s:|-]+\|\s*$/.test(line) && line.includes("-")) continue;
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = trimmed.slice(1, -1).split("|").map((c) => stripInlineToPlain(c.trim()));
      out.push(cells.join(" | "));
      continue;
    }
    out.push(stripInlineToPlain(line));
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function buildExportContent({ kind, title, date, meta, body, columns = [], format = "md" }) {
  const cleanTitle = kind === "admindoc"
    ? (date ? `${date} 성능 기록` : "성능 기록")
    : String(title || "").trim();
  const metaLines = collectMetaLines({ kind, date, meta, columns });
  const rawBody = String(body || "").replace(/\r\n/g, "\n").trim();

  if (format === "txt") {
    const parts = [];
    if (cleanTitle) parts.push(cleanTitle);
    if (metaLines.length) parts.push(metaLines.join("\n"));
    const plainBody = markdownToPlainText(rawBody);
    if (plainBody) parts.push(plainBody);
    return parts.join("\n\n") + "\n";
  }

  const parts = [];
  if (cleanTitle) parts.push(`# ${cleanTitle}`);
  if (metaLines.length) parts.push(metaLines.map((l) => `- ${l}`).join("\n"));
  if (rawBody) parts.push(rawBody);
  return parts.join("\n\n") + "\n";
}

export function downloadTextFile(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}
