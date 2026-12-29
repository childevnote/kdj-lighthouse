// 블록 편집기 마크다운 파서·직렬화·슬래시 명령 (editor.js에서 SRP 분리)
import { TEXT_COLORS, BG_COLORS, LIST_MARKER_RE, parseTableMeta } from "../markdown.js";

export const MEDIA_LINE_RE = /^(!\[[^\]]*\]\((?:\/api\/files\/\d+|https?:[^)\s]+)(?:\s+"[^"]*")?\)|<image\b[^>]*\/>|<video src="\/api\/files\/\d+" controls(?: preload="metadata")?><\/video>|<pdf\b[^>]*\/>|<audio\b[^>]*>(?:<\/audio>)?)$/;

export const CUSTOM_TAGS = ["callout", "toggle", "columns", "column", "tabs", "tab", "quote", "sync-block", "template-button"];
export const isTableSep = (l) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes("-");
export const LIST_RE = LIST_MARKER_RE;
export const TODO_RE = /^(\s*)<todo\b([^>]*)>([\s\S]*?)<\/todo>\s*$/;
export const TODO_OPEN_RE = /^(\s*)<todo\b([^>]*)>(.*)$/;

// ---------- 파싱 ----------
let blockSeq = 0;
export function mkBlock(type, raw, extra = {}) {
  return { id: ++blockSeq, type, raw, dirty: false, ...extra };
}

function customBlockAt(s, start) {
  const m = s.slice(start).match(new RegExp(`^<(${CUSTOM_TAGS.join("|")})\\b([^>]*)>`));
  if (!m) return null;
  const tag = m[1];
  const innerStart = start + m[0].length;
  const tagRe = new RegExp(`</?${tag}\\b[^>]*>`, "g");
  tagRe.lastIndex = innerStart;
  let depth = 1, tm;
  while ((tm = tagRe.exec(s))) {
    if (tm[0].startsWith("</")) {
      depth--;
      if (depth === 0) {
        const inner = s.slice(innerStart, tm.index);
        return mkBlock("custom", s.slice(start, tm.index + tm[0].length), {
          tag, attrs: m[2], open: m[0], close: tm[0],
          children: parseBlocks(inner),
        });
      }
    } else if (!tm[0].endsWith("/>")) depth++;
  }
  return null;
}

export function parseBlocks(body) {
  const s = String(body || "").replace(/\r\n/g, "\n");
  const blocks = [];
  let pos = 0;
  const lines = s.split("\n");
  // 줄 단위 스캔 (커스텀 태그는 문자 단위로 균형 맞춤)
  let i = 0;
  const lineStart = [];
  { let acc = 0; for (const l of lines) { lineStart.push(acc); acc += l.length + 1; } }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    // 빈 줄 표기 아티팩트(<p />·<br>·<empty-block/>)는 블록으로 만들지 않는다 (노션 이관·dq 생성 잔재 노출 방지)
    if (!trimmed || /^<(p|br|empty-block)\s*\/?>$/.test(trimmed)) { i++; continue; }

    // 커스텀 블록 (줄 시작)
    const leadWs = line.length - line.trimStart().length;
    const custom = customBlockAt(s, lineStart[i] + leadWs);
    if (custom) {
      blocks.push(custom);
      const endPos = lineStart[i] + leadWs + custom.raw.length;
      while (i < lines.length && lineStart[i] < endPos) i++;
      continue;
    }
    // 수식 블록
    if (trimmed.startsWith("$$")) {
      const buf = [line]; i++;
      if (!trimmed.slice(2).includes("$$")) {
        while (i < lines.length && !lines[i].includes("$$")) buf.push(lines[i++]);
        if (i < lines.length) buf.push(lines[i++]);
      }
      blocks.push(mkBlock("math", buf.join("\n")));
      continue;
    }
    // 목차 / 북마크 단독 줄
    if (/^<toc\s*\/>$/.test(trimmed) || /^<bookmark\b[^>]*\/>$/.test(trimmed) || /^<embed\b[^>]*\/>$/.test(trimmed)) {
      blocks.push(mkBlock("raw", trimmed));
      i++;
      continue;
    }
    // 코드 펜스
    if (trimmed.startsWith("```")) {
      const buf = [line]; i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) buf.push(lines[i++]);
      if (i < lines.length) buf.push(lines[i++]);
      blocks.push(mkBlock("code", buf.join("\n")));
      continue;
    }
    // 제목
    const h = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (h) { blocks.push(mkBlock("heading", line, { level: h[1].length })); i++; continue; }
    // <h3>제목</h3> 형태 (여러 줄 포함)
    const ht = trimmed.match(/^<h([1-6])\b[^>]*>(.*)$/);
    if (ht) {
      const buf = [line]; i++;
      while (!buf[buf.length - 1].includes(`</h${ht[1]}>`) && i < lines.length) buf.push(lines[i++]);
      blocks.push(mkBlock("heading", buf.join("\n"), { level: Number(ht[1]), htmlTag: true }));
      continue;
    }
    // 구분선
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { blocks.push(mkBlock("hr", line)); i++; continue; }
    // 표 (앞줄 메타 주석 포함)
    const tableMeta = parseTableMeta(trimmed);
    const tableAt = tableMeta ? i + 1 : i;
    if (tableAt + 1 < lines.length && lines[tableAt].includes("|") && isTableSep(lines[tableAt + 1])) {
      const buf = tableMeta ? [line, lines[tableAt], lines[tableAt + 1]] : [line, lines[i + 1]];
      i = tableAt + 2;
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim()) buf.push(lines[i++]);
      blocks.push(mkBlock("table", buf.join("\n")));
      continue;
    }
    // 인용
    if (trimmed.startsWith(">")) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) buf.push(lines[i++]);
      blocks.push(mkBlock("quote", buf.join("\n")));
      continue;
    }
    // 목록 / todo (여러 줄 <todo>...</todo> 블록 포함)
    if (LIST_RE.test(line) || TODO_OPEN_RE.test(line)) {
      const buf = [];
      while (i < lines.length && lines[i].trim()
             && (LIST_RE.test(lines[i]) || TODO_OPEN_RE.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        if (TODO_OPEN_RE.test(lines[i]) && !lines[i].includes("</todo>")) {
          // 닫는 태그까지 통째로 (빈 줄 포함)
          buf.push(lines[i++]);
          while (i < lines.length && !lines[i].includes("</todo>")) buf.push(lines[i++]);
          if (i < lines.length) buf.push(lines[i++]);
          continue;
        }
        buf.push(lines[i++]);
      }
      blocks.push(mkBlock("list", buf.join("\n")));
      continue;
    }
    // URL 단독 줄 → 임베드/북마크 미리보기 블록
    if (/^https?:\/\/\S+$/.test(trimmed)) {
      blocks.push(mkBlock("raw", trimmed));
      i++;
      continue;
    }
    // 이미지/동영상 단독 줄 → 미디어 블록 (편집 불가, 핸들로 이동·삭제)
    if (MEDIA_LINE_RE.test(trimmed)) {
      blocks.push(mkBlock("media", trimmed));
      i++;
      continue;
    }
    // 문단 (HTML 태그 포함 시 잠금)
    const buf = [line]; i++;
    while (i < lines.length && lines[i].trim() && !/^<(p|br|empty-block)\s*\/?>$/.test(lines[i].trim())
           && !/^(#{1,6})\s/.test(lines[i].trim())
           && !LIST_RE.test(lines[i]) && !TODO_OPEN_RE.test(lines[i])
           && !lines[i].trim().startsWith(">") && !lines[i].trim().startsWith("```")
           && !(lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))
           && !parseTableMeta(lines[i].trim()) && !MEDIA_LINE_RE.test(lines[i].trim())
           && !customBlockAt(s, lineStart[i] + (lines[i].length - lines[i].trimStart().length))) {
      buf.push(lines[i++]);
    }
    const raw = buf.join("\n");
    const hasComplexHtml = /<(table|ul|ol|li|database|page|pdf|file|video|embed|bookmark|image|unknown|meeting-notes|parent-data-source-schema)\b/.test(raw);
    blocks.push(mkBlock(hasComplexHtml ? "raw" : "paragraph", raw));
  }
  return blocks;
}

export function joinBlocks(blocks) {
  return blocks.map((b) => serializeBlock(b)).filter((r) => r !== "").join("\n\n");
}

function blockDirty(b) {
  return b.dirty || (b.children || []).some(blockDirty);
}

export function serializeBlock(b) {
  if (b.type === "custom") {
    if (!blockDirty(b)) return b.raw;
    const inner = joinBlocks(b.children);
    return b.open + "\n" + inner + "\n" + b.close;
  }
  return b.raw;
}

export function markDirty(b) {
  b.dirty = true;
}

// ---------- 슬래시 명령 ----------
export const SLASH_COMMANDS = [
  { key: "text", group: "기본", icon: "T", label: "텍스트", hint: "일반 텍스트", keywords: ["텍스트", "text", "문단"],
    template: "내용을 입력하세요", focusText: "내용을 입력하세요" },
  { key: "h1", group: "기본", icon: "H1", label: "제목 1", hint: "큰 제목", keywords: ["h1", "제목1", "제목 1", "heading1"],
    template: "# 제목", focusText: "제목" },
  { key: "h2", group: "기본", icon: "H2", label: "제목 2", hint: "중간 제목", keywords: ["h2", "제목2", "제목 2", "heading2"],
    template: "## 제목", focusText: "제목" },
  { key: "h3", group: "기본", icon: "H3", label: "제목 3", hint: "작은 제목", keywords: ["h3", "제목3", "제목 3", "heading3"],
    template: "### 제목", focusText: "제목" },
  { key: "list", group: "기본", icon: "•", label: "목록", hint: "글머리 목록", keywords: ["목록", "리스트", "list", "bullet"],
    template: "- 항목", focusText: "항목" },
  { key: "olist", group: "기본", icon: "1.", label: "번호 목록", hint: "순서 목록", keywords: ["번호목록", "번호 목록", "순서", "ordered"],
    template: "1. 항목", focusText: "항목" },
  { key: "todo", group: "기본", icon: "☑", label: "체크박스", hint: "할 일", keywords: ["체크박스", "할일", "할 일", "todo", "checkbox", "체크"],
    template: "- [ ] 할 일", focusText: "할 일" },
  { key: "toggle", group: "기본", icon: "▶", label: "토글", hint: "접었다 펼치기", keywords: ["토글", "toggle", "접기"],
    template: "<toggle>\n토글 제목\n\n내용을 입력하세요\n</toggle>", focusText: "토글 제목" },
  { key: "toggle-h1", group: "기본", icon: "▶H1", label: "토글 제목 1", hint: "접히는 큰 제목", keywords: ["토글제목1", "토글 제목 1", "toggle heading"],
    template: '<toggle heading="h1">\n제목\n\n내용을 입력하세요\n</toggle>', focusText: "제목" },
  { key: "toggle-h2", group: "기본", icon: "▶H2", label: "토글 제목 2", hint: "접히는 중간 제목", keywords: ["토글제목2", "토글 제목 2"],
    template: '<toggle heading="h2">\n제목\n\n내용을 입력하세요\n</toggle>', focusText: "제목" },
  { key: "toggle-h3", group: "기본", icon: "▶H3", label: "토글 제목 3", hint: "접히는 작은 제목", keywords: ["토글제목3", "토글 제목 3"],
    template: '<toggle heading="h3">\n제목\n\n내용을 입력하세요\n</toggle>', focusText: "제목" },
  { key: "h4", group: "기본", icon: "H4", label: "제목 4", hint: "가장 작은 제목", keywords: ["h4", "제목4", "제목 4", "heading4"],
    template: "#### 제목", focusText: "제목" },
  { key: "quote", group: "기본", icon: "❝", label: "인용", hint: "인용구", keywords: ["인용", "quote"],
    template: "> 인용 내용", focusText: "인용 내용" },
  { key: "callout", group: "기본", icon: "💡", label: "콜아웃", hint: "강조 상자", keywords: ["콜아웃", "callout", "강조"],
    template: '<callout>\n내용을 입력하세요\n</callout>', focusText: "내용을 입력하세요" },
  { key: "hr", group: "기본", icon: "—", label: "구분선", hint: "가로줄", keywords: ["구분선", "hr", "divider", "선"],
    template: "---", focusText: null },
  { key: "table", group: "고급", icon: "▦", label: "표", hint: "2열 표", keywords: ["표", "테이블", "table"],
    template: "| 열 1 | 열 2 |\n|---|---|\n|  |  |", focusText: "열 1" },
  { key: "columns2", group: "고급", icon: "◫", label: "2열", hint: "두 칸 나란히", keywords: ["2열", "컬럼", "columns", "단"],
    template: "<columns>\n<column>\n왼쪽 내용\n</column>\n<column>\n오른쪽 내용\n</column>\n</columns>", focusText: "왼쪽 내용" },
  { key: "columns3", group: "고급", icon: "◪", label: "3열", hint: "세 칸 나란히", keywords: ["3열", "컬럼", "columns"],
    template: "<columns>\n<column>\n첫째\n</column>\n<column>\n둘째\n</column>\n<column>\n셋째\n</column>\n</columns>", focusText: "첫째" },
  { key: "columns4", group: "고급", icon: "▦", label: "4열", hint: "네 칸 나란히", keywords: ["4열", "컬럼", "columns"],
    template: "<columns>\n<column>\n첫째\n</column>\n<column>\n둘째\n</column>\n<column>\n셋째\n</column>\n<column>\n넷째\n</column>\n</columns>", focusText: "첫째" },
  { key: "columns5", group: "고급", icon: "▦", label: "5열", hint: "다섯 칸 나란히", keywords: ["5열", "컬럼", "columns"],
    template: "<columns>\n<column>\n첫째\n</column>\n<column>\n둘째\n</column>\n<column>\n셋째\n</column>\n<column>\n넷째\n</column>\n<column>\n다섯째\n</column>\n</columns>", focusText: "첫째" },
  { key: "alpha-list", group: "기본", icon: "a.", label: "알파벳 목록", hint: "a. b. c. 목록", keywords: ["알파벳목록", "a목록", "alpha"],
    template: "a. 항목", focusText: "항목" },
  { key: "roman-list", group: "기본", icon: "i.", label: "로마 숫자 목록", hint: "i. ii. iii. 목록", keywords: ["로마목록", "로마숫자", "roman"],
    template: "i. 항목", focusText: "항목" },
  { key: "sync-block", group: "고급", icon: "↻", label: "동기화 블록", hint: "여러 노트에서 같은 내용 참조", keywords: ["동기화", "sync", "동기화블록"],
    action: "sync-block" },
  { key: "template-button", group: "고급", icon: "▣", label: "템플릿 버튼", hint: "클릭하면 내용 복사 삽입", keywords: ["템플릿", "template", "버튼"],
    action: "template-button" },
  { key: "mermaid", group: "고급", icon: "◇", label: "Mermaid", hint: "다이어그램", keywords: ["mermaid", "머메이드", "다이어그램", "순서도"],
    template: "```mermaid\nflowchart TD\n  A[시작] --> B[끝]\n```", focusText: null },
  { key: "code", group: "고급", icon: "</>", label: "코드", hint: "코드 블록", keywords: ["코드", "code"],
    template: "```\n코드\n```", focusText: "코드" },
  { key: "math", group: "고급", icon: "∑", label: "수식", hint: "수식 블록", keywords: ["수식", "math", "equation"],
    template: "$$\nE = mc^2\n$$", focusText: null },
  { key: "toc", group: "고급", icon: "☰", label: "목차", hint: "제목 자동 목차", keywords: ["목차", "toc", "차례"],
    template: "<toc />", focusText: null },
  { key: "tabs", group: "고급", icon: "▤", label: "탭", hint: "탭 2개", keywords: ["탭", "tabs", "tab"],
    template: "<tabs>\n<tab>\n탭 1\n\n내용을 입력하세요\n</tab>\n<tab>\n탭 2\n\n내용을 입력하세요\n</tab>\n</tabs>",
    focusText: "탭 1" },
  { key: "image", group: "미디어", icon: "🖼", label: "이미지", hint: "사진 추가 (HEIC 변환 포함)", keywords: ["이미지", "사진", "image", "photo", "heic"],
    action: "image" },
  { key: "video", group: "미디어", icon: "🎬", label: "동영상", hint: "동영상 추가 (720p로 최적화)", keywords: ["동영상", "영상", "비디오", "video"],
    action: "video" },
  { key: "file", group: "미디어", icon: "📎", label: "파일", hint: "파일 첨부", keywords: ["파일", "첨부", "file", "pdf"],
    action: "file" },
  { key: "bookmark", group: "미디어", icon: "🔖", label: "북마크", hint: "링크 카드", keywords: ["북마크", "bookmark", "링크"],
    action: "bookmark" },
  { key: "embed", group: "미디어", icon: "▶", label: "임베드", hint: "유튜브·X·인스타·지도·피그마 등", keywords: ["임베드", "embed", "유튜브", "youtube", "트위터", "인스타", "지도", "피그마", "스포티파이"],
    action: "embed" },
  { key: "audio", group: "미디어", icon: "🎵", label: "오디오", hint: "음성 파일 추가", keywords: ["오디오", "audio", "음성"],
    action: "audio" },
];

export const SLASH_ACTIONS = [
  { key: "act-delete", group: "액션", icon: "🗑", label: "삭제", hint: "이 블록 삭제", keywords: ["삭제", "delete"], action: "delete" },
  { key: "act-duplicate", group: "액션", icon: "⧉", label: "복제", hint: "이 블록 복제", keywords: ["복제", "duplicate", "복사"], action: "duplicate" },
  ...TEXT_COLORS.slice(1).map(([label, hex]) => ({
    key: "act-color-" + hex, group: "색상", icon: "A", label, hint: "텍스트 색상",
    keywords: [label], action: "color", hex,
  })),
  ...BG_COLORS.slice(1).map(([label, hex]) => ({
    key: "act-bg-" + hex, group: "색상", icon: "A", label: label + " 배경", hint: "배경 색상",
    keywords: [label + "배경", label + " 배경"], action: "bg", hex,
  })),
];

export function filterSlashCommands(query) {
  const q = String(query || "").trim().toLowerCase().replace(/^\//, "");
  if (!q) return SLASH_COMMANDS;
  return [...SLASH_COMMANDS, ...SLASH_ACTIONS].filter((c) =>
    c.keywords.some((k) => k.toLowerCase().includes(q)) || c.label.includes(q));
}

// ---------- 인라인 HTML → 마크다운 ----------
export function inlineToMd(node) {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === 3) { out += child.textContent; continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toLowerCase();
    const inner = inlineToMd(child);
    if (tag === "br") out += "\n";
    else if (tag === "strong" || tag === "b") out += inner ? `**${inner}**` : "";
    else if (tag === "em" || tag === "i") out += inner ? `*${inner}*` : "";
    else if (tag === "del" || tag === "s") out += inner ? `~~${inner}~~` : "";
    else if (tag === "code") out += inner ? `\`${inner}\`` : "";
    else if (tag === "u") out += inner ? `<u>${inner}</u>` : "";
    else if (tag === "span" && child.dataset?.date) {
      out += `<date start="${child.dataset.date}"/>`;
    } else if (tag === "span") {
      const st = child.getAttribute("style") || "";
      const color = (st.match(/(?:^|;)\s*color:\s*(#[0-9a-fA-F]{3,8})/) || [])[1];
      const bg = (st.match(/background(?:-color)?:\s*(#[0-9a-fA-F]{3,8})/) || [])[1];
      if (inner && (color || bg)) {
        const css = [color && `color:${color}`, bg && `background-color:${bg}`].filter(Boolean).join(";");
        out += `<span style="${css}">${inner}</span>`;
      } else out += inner;
    }
    else if (tag === "a") {
      const noteId = child.dataset?.noteLink;
      const href = noteId ? `#note/${noteId}` : child.getAttribute("href") || "";
      out += href ? `[${inner}](${href})` : inner;
    } else if (tag === "img") {
      out += `![${child.getAttribute("alt") || ""}](${child.getAttribute("src") || ""})`;
    } else if (tag === "input") { /* 체크박스는 목록 직렬화에서 처리 */ }
    else out += inner;
  }
  return out;
}
