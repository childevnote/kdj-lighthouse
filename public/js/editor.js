// 블록 단위 WYSIWYG 편집기
// 원칙: 안 건드린 블록은 원문(raw) 그대로 저장 → 왕복 무손실.
// 콜아웃/토글/탭/컬럼은 래퍼를 유지한 채 내부 블록만 편집.
// 복잡한 HTML 블록은 잠금 + 원문 편집 폴백.
import { $, $$, esc, friendlyErrorMessage } from "./core.js";
import { renderMarkdown, mdInline, bindToggleState, TEXT_COLORS, BG_COLORS,
  LIST_MARKER_RE, markerKind, nextMarker, parseTableMeta, tableMetaLine,
  splitTableRow, parseImageBlock, imageBlockRaw, renderImageHtml } from "./markdown.js";
import { hydrateRich, blockAnchorId, EMBED_PROVIDERS } from "./rich.js";
import { uploadMediaFile, pickMediaFiles, isMediaFile } from "./media-upload.js";
import { showPrompt } from "./ui.js";

const MEDIA_LINE_RE = /^(!\[[^\]]*\]\((?:\/api\/files\/\d+|https?:[^)\s]+)(?:\s+"[^"]*")?\)|<image\b[^>]*\/>|<video src="\/api\/files\/\d+" controls(?: preload="metadata")?><\/video>|<pdf\b[^>]*\/>|<audio\b[^>]*>(?:<\/audio>)?)$/;

const CUSTOM_TAGS = ["callout", "toggle", "columns", "column", "tabs", "tab", "quote", "sync-block", "template-button"];
const isTableSep = (l) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes("-");
const LIST_RE = LIST_MARKER_RE;
const TODO_RE = /^(\s*)<todo\b([^>]*)>([\s\S]*?)<\/todo>\s*$/;
const TODO_OPEN_RE = /^(\s*)<todo\b([^>]*)>(.*)$/;

// ---------- 파싱 ----------
let blockSeq = 0;
function mkBlock(type, raw, extra = {}) {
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
    if (!trimmed || trimmed === "<p />" || trimmed === "<p/>") { i++; continue; }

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
    while (i < lines.length && lines[i].trim() && lines[i].trim() !== "<p />"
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

function serializeBlock(b) {
  if (b.type === "custom") {
    if (!blockDirty(b)) return b.raw;
    const inner = joinBlocks(b.children);
    return b.open + "\n" + inner + "\n" + b.close;
  }
  return b.raw;
}

function markDirty(b) {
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
function inlineToMd(node) {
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

// ---------- 편집기 ----------
export function createBlockEditor(container, initialBody,
  { onChange, toggleScope, searchNotes, loadSyncBlocks, saveSyncBlock, onTemplateInsert,
    readOnly = false } = {}) {
  const original = String(initialBody || "");
  let blocks = parseBlocks(original);
  if (!blocks.length) blocks = [mkBlock("paragraph", "")];
  let dirty = false;
  let slashMenu = null;
  let slashState = null;
  // 전역(document/window) 리스너 수명 관리 — 노트 이탈/전환 시 destroy()로 일괄 해제
  const lifecycle = new AbortController();
  const { signal } = lifecycle;

  // 모바일 판정은 JS 하나로 정하고 클래스(blk-touch)로 CSS에 넘긴다.
  // `@media (pointer: coarse) and (not (pointer: fine))` 같은 MQ4 중첩
  // not 문법은 iOS Safari에서 미디어쿼리 전체가 무효가 될 수 있어,
  // 선택 차단 CSS가 통째로 죽는 경로를 만들지 않는다.
  // 터치스크린 PC는 pointer:coarse도 참이라 모바일로 오판해 드래그 선택이
  // 막힌다. 마우스(pointer:fine)가 있으면 PC로 본다.
  const coarsePointer = () => window.matchMedia?.("(pointer: coarse)").matches
    && !window.matchMedia?.("(pointer: fine)").matches;
  container.classList.add("block-editor", "md-body");
  container.classList.toggle("blk-touch", coarsePointer());
  container.classList.toggle("blk-readonly", readOnly);
  container.innerHTML = "";

  // 핸들(+/⠿)은 지금 작성 중인 블록에만 표시한다. :hover/:focus-within은
  // 조상 블록(컬럼·콜아웃 등)까지 전파돼 여러 개가 동시에 뜨므로,
  // 포커스/클릭 지점의 가장 안쪽 블록 하나에만 .blk-active를 붙인다.
  let activeBlk = null;
  function setActiveBlk(el) {
    if (readOnly) el = null; // 보기 전용: 핸들·표 툴바 등 편집 표시 없음
    if (activeBlk === el) return;
    activeBlk?.classList.remove("blk-active");
    activeBlk = el;
    el?.classList.add("blk-active");
  }
  const innermostBlk = (t) => {
    const el = t?.closest?.(".blk");
    return el && container.contains(el) ? el : null;
  };
  container.addEventListener("focusin", (e) => setActiveBlk(innermostBlk(e.target)));
  container.addEventListener("focusout", (e) => {
    if (!container.contains(e.relatedTarget)) setActiveBlk(null);
  });
  // 편집 불가 블록(구분선·원문 블록 등)은 포커스가 안 잡히므로 클릭으로 활성화
  container.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return; // 터치는 탭 확정(pointerup)·포커스 때만 활성화
    setActiveBlk(innermostBlk(e.target));
  });

  // 모바일(터치): 편집기는 기본 읽기 전용(contenteditable=false)이다.
  // iOS Safari는 contenteditable 내부에서 user-select:none을 무시하고
  // 스크롤 드래그를 텍스트 선택으로 바꿔버리므로, CSS만으로는 못 막는다.
  // 짧은 탭으로 닿은 블록 하나만 contenteditable=true로 열어 편집하고,
  // 스크롤·길게 누름·포커스 이탈 시 다시 false로 닫는다. 이렇게 하면
  // 선택이 시작될 수 있는 편집 영역 자체가 평소에는 존재하지 않는다.
  // PC(마우스)는 기존처럼 전부 편집 가능 + 드래그 선택 유지.
  // 보기 전용(readOnly)은 기기와 무관하게 전부 false다.
  const editableAttr = () => (readOnly || coarsePointer() ? "false" : "true");
  // 두꺼운 텍스트 커서: 브라우저 캐럿은 두께를 바꿀 수 없어(caret-color만 가능)
  // PC에서는 네이티브 캐럿을 숨기고 커스텀 막대를 그린다. 모바일은 iOS
  // 기본 캐럿·핸들을 그대로 둔다. 조합(IME) 중에는 조합 표시와 겹치지
  // 않게 네이티브로 되돌린다.
  let caretEl = null;
  let composing = false;
  function hideCustomCaret() { caretEl?.remove(); caretEl = null; }
  function paintCustomCaret() {
    if (coarsePointer() || composing || multiSelectMode) { hideCustomCaret(); return; }
    const sel = window.getSelection();
    const ed = document.activeElement;
    if (!sel?.rangeCount || !sel.isCollapsed || !ed?.classList?.contains("blk-editable")
        || !container.contains(ed) || !container.contains(sel.anchorNode)) {
      hideCustomCaret();
      return;
    }
    const range = sel.getRangeAt(0).cloneRange();
    let rect = range.getClientRects()[0];
    if (!rect) {
      // 빈 블록: 편집 영역 왼쪽 안쪽에 글자 높이로 그린다
      const er = ed.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(ed).lineHeight) || 24;
      rect = { left: er.left + 1, top: er.top + Math.max(0, (er.height - lh) / 2),
        height: lh };
    }
    const cRect = container.getBoundingClientRect();
    container.classList.add("blk-custom-caret"); // 네이티브 캐럿 숨김
    if (!caretEl || !caretEl.isConnected) {
      caretEl = document.createElement("div");
      caretEl.className = "blk-caret";
      caretEl.setAttribute("aria-hidden", "true");
      container.appendChild(caretEl);
    }
    // 위치가 바뀔 때마다 깜빡임을 처음부터 다시 시작해 입력 중에는 안 사라지게
    caretEl.style.animation = "none";
    void caretEl.offsetWidth;
    caretEl.style.animation = "";
    Object.assign(caretEl.style, {
      left: (rect.left - cRect.left - 1) + "px",
      top: (rect.top - cRect.top) + "px",
      height: rect.height + "px",
    });
  }
  let caretPaintQueued = false;
  function queuePaintCaret() {
    if (caretPaintQueued || signal.aborted || !container.isConnected) return;
    caretPaintQueued = true;
    requestAnimationFrame(() => {
      caretPaintQueued = false;
      if (!signal.aborted && container.isConnected) paintCustomCaret();
    });
  }
  document.addEventListener("selectionchange", () => {
    if (container.isConnected) queuePaintCaret();
  }, { signal });
  container.addEventListener("focusin", queuePaintCaret);
  container.addEventListener("focusout", () => setTimeout(queuePaintCaret, 0));
  container.addEventListener("input", queuePaintCaret);
  container.addEventListener("compositionstart", () => {
    composing = true;
    container.classList.add("blk-composing");
    hideCustomCaret();
  });
  container.addEventListener("compositionend", () => {
    composing = false;
    container.classList.remove("blk-composing");
    queuePaintCaret();
  });
  window.addEventListener("resize", queuePaintCaret, { signal });
  window.addEventListener("scroll", queuePaintCaret, { passive: true, capture: true, signal });
  let activeEditable = null;
  let programmaticSelectUntil = 0;
  function deactivateEditable(ed = activeEditable) {
    if (!coarsePointer() || !ed) return;
    if (document.activeElement === ed) ed.blur();
    ed.contentEditable = "false";
    ed.classList.remove("blk-editing");
    if (activeEditable === ed) activeEditable = null;
  }
  function activateEditable(ed) {
    if (!ed || readOnly) return null;
    if (!coarsePointer()) { ed.focus(); return ed; }
    if (activeEditable && activeEditable !== ed) deactivateEditable(activeEditable);
    activeEditable = ed;
    ed.contentEditable = "true";
    ed.classList.add("blk-editing");
    ed.focus();
    return ed;
  }
  // 포커스가 편집기 밖으로 나가면(키보드 내림·다른 화면 요소 탭) 읽기 전용으로 복귀.
  // 슬래시/서식 메뉴처럼 편집을 이어가는 오버레이로 옮겨갈 때는 유지한다.
  container.addEventListener("focusout", (e) => {
    if (!coarsePointer() || !activeEditable) return;
    const next = e.relatedTarget;
    if (next && (container.contains(next)
        || next.closest?.(".slash-menu, .inline-menu, .fmt-bar, .blk-menu, .modal-backdrop"))) return;
    const ed = activeEditable;
    setTimeout(() => { if (activeEditable === ed && document.activeElement !== ed) deactivateEditable(ed); }, 0);
  });
  let touchGuard = null;
  const clearTouchGuard = () => {
    if (touchGuard?.timer) clearTimeout(touchGuard.timer);
    touchGuard = null;
  };
  container.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    programmaticSelectUntil = 0;
    clearTouchGuard();
    const ed = e.target.closest?.(".blk-editable");
    touchGuard = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(),
      scrolling: false, ed: ed && container.contains(ed) ? ed : null, timer: null };
    // 이미 편집 중인 블록을 길게 누르면 iOS 선택 핸들/콜아웃이 뜨기 전에
    // 편집을 닫는다. 커서 이동은 탭으로만 한다 (사용자 지시).
    if (touchGuard.ed && touchGuard.ed === activeEditable) {
      touchGuard.timer = setTimeout(() => {
        if (!touchGuard || touchGuard.scrolling) return;
        window.getSelection()?.removeAllRanges();
        deactivateEditable();
      }, 400);
    }
  }, { passive: true });
  container.addEventListener("pointermove", (e) => {
    const g = touchGuard;
    if (!g || e.pointerId !== g.id || g.scrolling) return;
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6) {
      g.scrolling = true;
      if (g.timer) clearTimeout(g.timer);
      window.getSelection()?.removeAllRanges();
      deactivateEditable(); // 스크롤은 스크롤만: 편집 영역을 닫아 선택 원천 차단
      setActiveBlk(null); // 표 툴바 등 활성 블록 표시도 함께 닫는다
    }
  }, { passive: true });
  container.addEventListener("pointerup", (e) => {
    const g = touchGuard;
    clearTouchGuard();
    if (!g || e.pointerId !== g.id || g.scrolling) return;
    if (performance.now() - g.t > 500) return; // 길게 누름은 선택도 커서도 없음
    if (readOnly) return; // 보기 전용: 탭으로 블록 삽입·편집 열기 없음
    // 블록 사이 빈 공간 탭: click 합성에 의존하지 않고 여기서 바로 삽입
    if (!e.target.closest?.(".blk-editable, a, button, input, textarea, select")) {
      insertAtGap(e);
      return;
    }
    const ed = e.target.closest?.(".blk-editable");
    if (!ed || !container.contains(ed) || e.target.closest("a, button, input, textarea, select")) return;
    const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    setActiveBlk(innermostBlk(ed));
    activateEditable(ed);
    if (range && ed.contains(range.startContainer)) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      sel.collapseToStart();
    }
  }, { passive: true });
  container.addEventListener("pointercancel", (e) => {
    // iOS가 스크롤을 인수하면 pointermove 대신 pointercancel이 온다
    if (e.pointerType === "touch" && touchGuard) {
      window.getSelection()?.removeAllRanges();
      deactivateEditable();
      setActiveBlk(null);
    }
    clearTouchGuard();
  }, { passive: true });
  // 어떤 경로로든 실제 스크롤이 시작되면 편집·활성 표시·선택을 닫는다 (최후 방어선)
  window.addEventListener("scroll", () => {
    // 터치 제스처 중 스크롤만 닫는다 (키보드 열림·커서 스크롤 등 프로그램 스크롤 제외)
    if (!container.isConnected || !coarsePointer() || !touchGuard) return;
    if (activeEditable) { window.getSelection()?.removeAllRanges(); deactivateEditable(); }
    if (activeBlk) setActiveBlk(null);
  }, { passive: true, signal });
  // 선택 시작 자체를 막는다 (입력칸 제외). 탭 커서는 위 pointerup이 직접 놓는다.
  container.addEventListener("selectstart", (e) => {
    if (coarsePointer() && !e.target.closest?.("input, textarea")) e.preventDefault();
  });
  container.addEventListener("contextmenu", (e) => {
    if (coarsePointer() && !e.target.closest?.("input, textarea")) e.preventDefault();
  });
  // 어떤 경로로든 범위 선택이 잡히면 커서 하나로 접는다 (모바일만, 최후 방어선)
  document.addEventListener("selectionchange", () => {
    if (!container.isConnected || !coarsePointer()) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.anchorNode) return;
    if (Date.now() < programmaticSelectUntil) return;
    if (container.contains(sel.anchorNode)) sel.collapse(sel.anchorNode, sel.anchorOffset);
  }, { signal });

  // PC 다중 블록 텍스트 선택: 블록마다 contenteditable이 따로라 브라우저
  // 네이티브 선택은 시작한 블록(편집 호스트) 안에 갇힌다. 마우스 드래그가
  // 다른 블록으로 넘어가는 순간 모든 블록을 잠시 읽기 전용(false)으로
  // 바꾸면 선택이 서식 무관하게 블록 경계를 넘어 이어지고, 네이티브
  // 드래그 확장·자동 스크롤이 그대로 동작한다. 선택이 살아 있는 동안은
  // 읽기 전용을 유지하고(복사 가능), 다시 클릭하면 편집 가능으로 돌아온다.
  // 터치 경로는 위 모바일 가드가 전담하므로 여기서 건드리지 않는다.
  let multiSelectMode = false;
  let mouseDrag = null; // { ed, blk, x, y, flipped }
  // 선택 하이라이트는 네이티브 ::selection을 끄고 커스텀 오버레이로 그린다.
  // 네이티브 선택은 블록 사이 여백·콜아웃 패딩까지 직사각형으로 칠해
  // 둥근 콜아웃 모양과 어긋난다. 오버레이는 블록 단위로 그려서, 전체가
  // 선택된 콜아웃은 콜아웃 박스(둥근 모서리) 그대로, 일반 블록은 본문
  // 박스(여백 제외), 부분 선택은 텍스트 줄 단위로 칠한다.
  let selOverlay = null;
  let selPaintQueued = false;
  function clearSelOverlay() {
    selOverlay?.remove();
    selOverlay = null;
  }
  function paintSelOverlay() {
    if (!multiSelectMode) { clearSelOverlay(); return; }
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) { clearSelOverlay(); return; }
    const range = sel.getRangeAt(0);
    if (!range.intersectsNode(container)) { clearSelOverlay(); return; }
    const cRect = container.getBoundingClientRect();
    const rects = [];
    const covers = (node) => {
      // 요소 경계가 아니라 첫/마지막 글자 경계로 비교한다
      // (굵은 글씨 등 인라인 요소 안 첫 글자에서 시작해도 전체 선택으로 봄)
      const r = document.createRange();
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (walker.nextNode()) texts.push(walker.currentNode);
      if (texts.length) {
        r.setStart(texts[0], 0);
        const last = texts[texts.length - 1];
        r.setEnd(last, last.length);
      } else {
        r.selectNodeContents(node);
      }
      return range.compareBoundaryPoints(Range.START_TO_START, r) <= 0
        && range.compareBoundaryPoints(Range.END_TO_END, r) >= 0;
    };
    // 편집 영역이 전부 선택 범위 안이면 블록 전체 선택으로 본다
    // (드래그 시작점이 첫 글자여도 콜아웃 모양 그대로 칠하기 위해)
    const editablesCovered = (main) => {
      const eds = $$(".blk-editable", main);
      return eds.length > 0 && eds.every((ed) => covers(ed));
    };
    const pushRect = (r, radius) => {
      if (r.width > 0 && r.height > 0) {
        rects.push({ left: r.left - cRect.left, top: r.top - cRect.top,
          width: r.width, height: r.height, radius });
      }
    };
    // 블록 본문 박스: 자식 요소들의 합집합이라 아래 여백(margin)은 빠진다
    const visualBox = (main) => {
      const kids = [...main.children];
      if (!kids.length) return main.getBoundingClientRect();
      const rs = kids.map((k) => k.getBoundingClientRect()).filter((r) => r.height > 0);
      if (!rs.length) return main.getBoundingClientRect();
      const left = Math.min(...rs.map((r) => r.left));
      const top = Math.min(...rs.map((r) => r.top));
      const right = Math.max(...rs.map((r) => r.right));
      const bottom = Math.max(...rs.map((r) => r.bottom));
      return { left, top, width: right - left, height: bottom - top };
    };
    const pushTextRects = (main) => {
      const r = range.cloneRange();
      const mr = document.createRange();
      mr.selectNodeContents(main);
      if (r.compareBoundaryPoints(Range.START_TO_START, mr) < 0) {
        r.setStart(mr.startContainer, mr.startOffset);
      }
      if (r.compareBoundaryPoints(Range.END_TO_END, mr) > 0) {
        r.setEnd(mr.endContainer, mr.endOffset);
      }
      [...r.getClientRects()].forEach((cr) => pushRect(cr, 3));
    };
    const walk = (blk) => {
      const main = blk.querySelector(":scope > .blk-main");
      if (!main || !range.intersectsNode(main)) return;
      const callout = main.querySelector(":scope > .md-callout");
      if (callout && (covers(main) || editablesCovered(main))) {
        const radius = parseFloat(getComputedStyle(callout).borderTopLeftRadius) || 10;
        pushRect(callout.getBoundingClientRect(), radius);
        return;
      }
      const childBlks = $$(".blk", main)
        .filter((el) => el.parentElement?.closest(".blk") === blk);
      if (childBlks.length) {
        // 토글 제목처럼 자식 블록 밖에 있는 편집 영역은 따로 칠한다
        const title = main.querySelector(".blk-toggle-title");
        if (title && range.intersectsNode(title)) {
          if (covers(title)) pushRect(title.getBoundingClientRect(), 4);
          else pushTextRects(title);
        }
        childBlks.forEach(walk);
        return;
      }
      if (covers(main) || editablesCovered(main)) {
        pushRect(visualBox(main), 6);
        return;
      }
      pushTextRects(main);
    };
    [...container.children]
      .filter((el) => el.classList?.contains("blk"))
      .forEach(walk);
    if (!rects.length) { clearSelOverlay(); return; }
    if (!selOverlay || !selOverlay.isConnected) {
      selOverlay = document.createElement("div");
      selOverlay.className = "blk-sel-overlay";
      selOverlay.setAttribute("aria-hidden", "true");
      container.appendChild(selOverlay);
    }
    selOverlay.innerHTML = rects.map((r) =>
      `<div class="blk-sel-rect" style="left:${r.left}px;top:${r.top}px;`
      + `width:${r.width}px;height:${r.height}px;border-radius:${r.radius}px"></div>`
    ).join("");
  }
  function queuePaintSel() {
    if (selPaintQueued || signal.aborted || !container.isConnected) return;
    selPaintQueued = true;
    requestAnimationFrame(() => {
      selPaintQueued = false;
      if (!signal.aborted && container.isConnected) paintSelOverlay();
    });
  }
  window.addEventListener("resize", () => { if (multiSelectMode) queuePaintSel(); }, { signal });
  function enterMultiSelect() {
    if (multiSelectMode || coarsePointer()) return;
    multiSelectMode = true;
    container.classList.add("blk-multi-select");
    $$(".blk-editable", container).forEach((ed) => { ed.contentEditable = "false"; });
    queuePaintSel();
  }
  function exitMultiSelect() {
    if (!multiSelectMode) return;
    multiSelectMode = false;
    container.classList.remove("blk-multi-select");
    clearSelOverlay();
    if (!coarsePointer()) {
      $$(".blk-editable", container).forEach((ed) => { ed.contentEditable = "true"; });
    }
  }
  const caretEditableAt = (x, y) => {
    const range = document.caretRangeFromPoint?.(x, y);
    const node = range?.startContainer;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const ed = el?.closest?.(".blk-editable");
    return ed && container.contains(ed) ? ed : null;
  };
  container.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || coarsePointer()) return;
    if (multiSelectMode) {
      const sel = window.getSelection();
      if (e.shiftKey && sel?.anchorNode && container.contains(sel.anchorNode)) {
        // Shift+클릭: 기존 선택의 반대쪽 끝을 클릭 지점으로 확장
        const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
        if (range && container.contains(range.startContainer)) {
          e.preventDefault();
          sel.setBaseAndExtent(sel.anchorNode, sel.anchorOffset,
            range.startContainer, range.startOffset);
          mouseDrag = { ed: null, blk: null, x: e.clientX, y: e.clientY, flipped: true };
          return;
        }
      }
      // 새 클릭: 선택을 명시적으로 지우고 편집 가능으로 복귀한다.
      // 읽기 전용 상태에서 클릭만으로는 브라우저가 선택을 접지 않을 수 있고,
      // 모드만 해제하면 네이티브 하이라이트가 다시 보여 선택이 남은 것처럼 된다.
      // 커서 배치는 이어지는 mousedown 기본 동작이 클릭 지점에 놓는다.
      window.getSelection()?.removeAllRanges();
      exitMultiSelect();
    }
    const ed = e.target.closest?.(".blk-editable");
    if (!ed || !container.contains(ed)
        || e.target.closest("button, input, a, textarea, select")) {
      mouseDrag = null;
      return;
    }
    mouseDrag = { ed, blk: innermostBlk(ed), x: e.clientX, y: e.clientY, flipped: false };
  });
  document.addEventListener("pointermove", (e) => {
    const d = mouseDrag;
    if (!d || d.flipped || !(e.buttons & 1) || coarsePointer()) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    const caretEd = caretEditableAt(e.clientX, e.clientY);
    const overBlk = innermostBlk(document.elementFromPoint(e.clientX, e.clientY));
    const r = d.ed.getBoundingClientRect();
    const crossed = (caretEd && caretEd !== d.ed)
      || (!caretEd && overBlk && overBlk !== d.blk)
      || e.clientY < r.top - 2 || e.clientY > r.bottom + 2;
    if (crossed) {
      d.flipped = true;
      enterMultiSelect(); // 이후 확장은 네이티브 드래그가 이어간다
    }
  }, { passive: true, signal });
  const endMouseDrag = () => {
    const wasFlipped = mouseDrag?.flipped;
    mouseDrag = null;
    if (!wasFlipped || !multiSelectMode) return;
    // 드래그를 되돌려 선택이 접혔으면 편집 가능으로 복귀
    setTimeout(() => {
      const sel = window.getSelection();
      if (multiSelectMode && (!sel || sel.isCollapsed
          || !container.contains(sel.anchorNode))) exitMultiSelect();
    }, 0);
  };
  document.addEventListener("pointerup", endMouseDrag, { passive: true, signal });
  document.addEventListener("pointercancel", endMouseDrag, { passive: true, signal });
  // 편집기 밖 클릭 시 선택 해제 + 읽기 전용 해제. 빈 여백·버튼 클릭은
  // 브라우저가 선택을 접지 않을 수 있어 명시적으로 지운다.
  // (바깥 여백 드래그로 새 선택을 시작하는 경우에도 옛 선택은 먼저 지워진다)
  document.addEventListener("pointerdown", (e) => {
    if (multiSelectMode && e.pointerType === "mouse" && !container.contains(e.target)) {
      window.getSelection()?.removeAllRanges();
      exitMultiSelect();
    }
  }, { passive: true, signal });
  // 화살표 등으로 선택이 접히면 편집 가능으로 복귀
  document.addEventListener("selectionchange", () => {
    if (!multiSelectMode) return;
    queuePaintSel(); // 드래그 중에도 오버레이가 선택을 따라간다
    if (mouseDrag) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !container.contains(sel.anchorNode)) exitMultiSelect();
  }, { signal });
  // 편집기 바깥 여백(본문 카드 좌우·상하 등 main 안 빈 공간)에서 드래그를
  // 시작해 글들로 끌고 들어와도 선택이 시작되게 한다. 네이티브 선택은
  // 편집기 밖에서 시작하면 본문으로 이어지지 않으므로, 시작점을 편집기
  // 안 가장 가까운 캐럿으로 스냅하고 드래그 동안 끝점을 직접 갱신한다.
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || coarsePointer()) return;
    if (!container.isConnected || container.contains(e.target)) return;
    if (!container.getClientRects().length) return; // 숨은 편집기(원문 모드 등)
    const main = container.closest("main");
    if (!main || !main.contains(e.target)) return;
    if (e.target.closest("button, input, textarea, select, a, summary, [contenteditable],"
        + " .modal-backdrop, .slash-menu, .fmt-bar, .blk-menu, .csel-panel")) return;
    const startX = e.clientX, startY = e.clientY;
    let started = false;
    let anchor = null;
    let lastEv = null;
    let scrollTimer = null;
    const caretAt = (x, y) => {
      const r = container.getBoundingClientRect();
      const cx = Math.max(r.left + 1, Math.min(r.right - 1, x));
      const cy = Math.max(r.top + 1, Math.min(r.bottom - 1, y));
      const range = document.caretRangeFromPoint?.(cx, cy);
      const node = range?.startContainer;
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      if (range && el?.closest?.(".blk-editable") && container.contains(el)) {
        return { node: range.startContainer, offset: range.startOffset };
      }
      // 블록 사이·여백이면 세로로 가장 가까운 편집 영역의 시작/끝으로 스냅
      let best = null;
      $$(".blk-editable", container).forEach((ed) => {
        const er = ed.getBoundingClientRect();
        if (!er.height) return;
        const dy = cy < er.top ? er.top - cy : cy > er.bottom ? cy - er.bottom : 0;
        if (!best || dy < best.dy) best = { ed, er, dy };
      });
      if (!best) return null;
      const atEnd = x > best.er.left + best.er.width / 2;
      return { node: best.ed, offset: atEnd ? best.ed.childNodes.length : 0 };
    };
    const applyExtent = (x, y) => {
      const c = caretAt(x, y);
      if (!c || !anchor) return;
      window.getSelection()?.setBaseAndExtent(
        anchor.node, anchor.offset, c.node, c.offset);
      queuePaintSel();
    };
    const stopScroll = () => {
      if (scrollTimer) { clearInterval(scrollTimer); scrollTimer = null; }
    };
    const onMove = (ev) => {
      if (!(ev.buttons & 1)) return;
      if (!started) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
        anchor = caretAt(startX, startY);
        if (!anchor) return;
        started = true;
        enterMultiSelect();
        mouseDrag = { ed: null, blk: null, x: startX, y: startY, flipped: true };
        window.getSelection()?.removeAllRanges();
      }
      ev.preventDefault();
      lastEv = ev;
      applyExtent(ev.clientX, ev.clientY);
      // 화면 위/아래 끝에 닿으면 자동 스크롤하며 선택을 이어간다
      const dir = ev.clientY < 56 ? -1
        : ev.clientY > window.innerHeight - 56 ? 1 : 0;
      if (!dir) { stopScroll(); return; }
      if (!scrollTimer) {
        scrollTimer = setInterval(() => {
          if (!lastEv) return;
          const d = lastEv.clientY < 56 ? -1
            : lastEv.clientY > window.innerHeight - 56 ? 1 : 0;
          if (!d) { stopScroll(); return; }
          window.scrollBy(0, d * 14);
          applyExtent(lastEv.clientX, lastEv.clientY);
        }, 16);
      }
    };
    const onUp = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      stopScroll();
      if (started) endMouseDrag();
    };
    document.addEventListener("pointermove", onMove, { signal });
    document.addEventListener("pointerup", onUp, { signal });
    document.addEventListener("pointercancel", onUp, { signal });
    signal.addEventListener("abort", stopScroll, { once: true });
  }, { signal });
  // 다중 블록 선택 복사: 선택 범위 전체를 평문으로 보장한다.
  // 읽기 전용 전환으로 포커스가 body로 빠져 copy 이벤트가 컨테이너를
  // 거치지 않으므로 문서에서 받는다.
  document.addEventListener("copy", (e) => {
    if (!multiSelectMode) return;
    const sel = window.getSelection();
    if (!sel?.anchorNode || !container.contains(sel.anchorNode)) return;
    const text = sel.toString() || "";
    if (!text) return;
    e.clipboardData?.setData("text/plain", text);
    e.preventDefault();
  }, { signal });
  document.addEventListener("keydown", (e) => {
    if (!multiSelectMode || coarsePointer()) return;
    const sel = window.getSelection();
    if (!sel?.anchorNode || !container.contains(sel.anchorNode)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      const range = document.createRange();
      range.selectNodeContents(container);
      sel.removeAllRanges();
      sel.addRange(range);
    } else if (e.key === "Escape") {
      sel.removeAllRanges();
      exitMultiSelect();
    } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
        "Home", "End"].includes(e.key)) {
      // 방향키: 선택을 해당 방향 끝으로 접고 편집 가능으로 복귀.
      // 포커스가 body에 있어 네이티브 접힘이 보장되지 않으므로 직접 접는다.
      e.preventDefault();
      const range = sel.getRangeAt(0);
      const toStart = e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "Home";
      const node = toStart ? range.startContainer : range.endContainer;
      const offset = toStart ? range.startOffset : range.endOffset;
      exitMultiSelect();
      const el = node.nodeType === 1 ? node : node.parentElement;
      el?.closest?.(".blk-editable")?.focus();
      sel.setBaseAndExtent(node, offset, node, offset);
    } else if (!mod && (e.key === "Backspace" || e.key === "Delete"
        || e.key === "Enter" || e.key.length === 1)) {
      // 읽기 전용 선택 상태에서의 입력은 무시한다 (클릭하면 편집 재개)
      e.preventDefault();
    } else if (mod && ["b", "i", "u", "x", "v"].includes(e.key.toLowerCase())) {
      e.preventDefault(); // 서식·잘라내기·붙여넣기는 다중 블록 선택에서 불가
    }
  }, { signal });

  // 실행취소: 본문 스냅샷 스택 (입력은 디바운스)
  const history = [original];
  let historyIdx = 0, historyTimer = null, restoring = false;
  function pushHistory() {
    if (restoring) return;
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => {
      const body = getBody();
      if (history[historyIdx] === body) return;
      history.splice(historyIdx + 1);
      history.push(body);
      if (history.length > 100) history.shift();
      historyIdx = history.length - 1;
    }, 600);
  }
  function undoRedo(delta) {
    const next = historyIdx + delta;
    if (next < 0 || next >= history.length) return;
    clearTimeout(historyTimer);
    historyIdx = next;
    restoring = true;
    blocks = parseBlocks(history[historyIdx]);
    if (!blocks.length) blocks = [mkBlock("paragraph", "")];
    dirty = true;
    renderAll({ skipSync: true });
    restoring = false;
    onChange?.();
  }
  const notify = () => { if (readOnly) return; dirty = true; pushHistory(); onChange?.(); };

  function getBody() {
    if (!dirty) return original;
    // 편집 중인 블록들 원문 동기화
    $$(".blk", container).forEach((el) => syncBlockFromDom(el));
    return joinBlocks(blocks);
  }

  function setBody(body) {
    blocks = parseBlocks(body);
    if (!blocks.length) blocks = [mkBlock("paragraph", "")];
    dirty = true;
    renderAll({ skipSync: true });
  }

  // DOM → 블록 raw 동기화 (편집된 블록만)
  function syncBlockFromDom(el) {
    const b = findBlock(Number(el.dataset.blk));
    if (!b || !el.dataset.edited) return;
    if (b.type === "heading") {
      const text = inlineToMd(el.querySelector("[contenteditable]")).trim();
      b.raw = "#".repeat(b.level) + " " + text;
    } else if (b.type === "paragraph") {
      b.raw = inlineToMd(el.querySelector("[contenteditable]")).replace(/\n{3,}/g, "\n\n").trim();
    } else if (b.type === "quote") {
      const text = inlineToMd(el.querySelector("[contenteditable]")).trim();
      b.raw = text.split("\n").map((l) => "> " + l).join("\n");
    } else if (b.type === "math") {
      b.raw = "$$\n" + el.querySelector("[contenteditable]").textContent.trim() + "\n$$";
    } else if (b.type === "code") {
      const lang = (b.raw.match(/^```(\S*)/) || [])[1] || "";
      b.raw = "```" + lang + "\n" + el.querySelector("[contenteditable]").textContent.replace(/\n$/, "") + "\n```";
    } else if (b.type === "list") {
      const items = $$(".blk-li", el).map((li) => {
        const indent = " ".repeat(Number(li.dataset.indent || 0));
        const textEl = li.querySelector(".blk-li-text");
        const text = inlineToMd(textEl).trim();
        if (li.dataset.todoTag) {
          const checked = li.querySelector("input[type=checkbox]")?.checked;
          return `${indent}<todo checked="${checked ? "true" : "false"}">${text}</todo>`;
        }
        const cb = li.querySelector("input[type=checkbox]");
        if (cb) return `${indent}- [${cb.checked ? "x" : " "}] ${text}`;
        const marker = li.dataset.marker || "-";
        return `${indent}${marker} ${text}`;
      });
      b.raw = items.join("\n");
    } else if (b.type === "table") {
      const meta = parseTableMeta(b.raw.split("\n")[0]) || {};
      const cellMap = new Map();
      $$("th,td", el).forEach((c) => cellMap.set(`${c.dataset.r},${c.dataset.c}`,
        inlineToMd(c).trim().replace(/\|/g, "\\|")));
      const colCount = Number(el.querySelector("table")?.dataset.cols || 0)
        || Math.max(1, ...[...cellMap.keys()].map((k) => Number(k.split(",")[1]) + 1));
      const rowCount = Number(el.querySelector("table")?.dataset.rows || 0)
        || Math.max(1, ...[...cellMap.keys()].map((k) => Number(k.split(",")[0]) + 1));
      const grid = Array.from({ length: rowCount }, (_, r) =>
        Array.from({ length: colCount }, (_, c) => cellMap.get(`${r},${c}`) || ""));
      const metaLine = tableMetaLine(meta);
      b.raw = [metaLine, "| " + grid[0].join(" | ") + " |",
        "|" + grid[0].map(() => "---").join("|") + "|",
        ...grid.slice(1).map((r) => "| " + r.join(" | ") + " |")].filter(Boolean).join("\n");
    }
    markDirty(b);
    delete el.dataset.edited;
  }

  function findBlock(id, list = blocks) {
    for (const b of list) {
      if (b.id === id) return b;
      if (b.children) { const f = findBlock(id, b.children); if (f) return f; }
    }
    return null;
  }
  function findParentList(id, list = blocks) {
    if (list.some((b) => b.id === id)) return list;
    for (const b of list) if (b.children) {
      const f = findParentList(id, b.children);
      if (f) return f;
    }
    return null;
  }

  // ---------- 렌더링 ----------
  function renderAll({ skipSync = false } = {}) {
    if (!skipSync && !restoring && container.isConnected) {
      $$(".blk", container).forEach((el) => syncBlockFromDom(el));
    }
    activeBlk = null;
    multiSelectMode = false; // DOM 교체로 선택이 사라지므로 다중 선택 모드 해제
    mouseDrag = null;
    selOverlay = null; // innerHTML 교체로 함께 사라진다
    caretEl = null;
    container.classList.remove("blk-multi-select");
    activeEditable = null; // DOM 교체: 새 블록은 읽기 전용으로 다시 렌더된다 // DOM이 교체되므로 옛 활성 블록 참조 해제 (포커스 시 다시 지정됨)
    container.innerHTML = "";
    blocks.forEach((b) => container.appendChild(renderBlock(b)));
    bindToggleState(container, toggleScope);
    hydrateRich(container, { loadSyncBlocks, anchors: false,
      onTemplate: (content, label) => insertTemplateContent(content, label) });
  }

  function blockShell(b, innerHtml, { editable = true } = {}) {
    const el = document.createElement("div");
    el.className = "blk blk-" + b.type;
    el.dataset.blk = b.id;
    el.innerHTML = `
      <button type="button" class="blk-add" title="아래에 블록 추가" aria-label="블록 추가">+</button>
      <button type="button" class="blk-handle" title="드래그로 이동 · 클릭해 메뉴" aria-label="블록 메뉴">⠿</button>
      <div class="blk-main">${innerHtml}</div>`;
    if (!readOnly) $(".blk-add", el).addEventListener("click", () => {
      const nb = mkBlock("paragraph", "/");
      insertBlockAfter(b, nb, true);
      const nbEl = container.querySelector(`.blk[data-blk="${nb.id}"]`);
      const ed = nbEl?.querySelector("[contenteditable]");
      if (ed) { ed.textContent = "/"; openSlash(nbEl, nb, ""); }
    });
    if (!readOnly) bindBlockHandle($(".blk-handle", el), el, b);
    if (editable) bindEditable(el, b);
    return el;
  }

  // 업로드 placeholder: 파일별 대기/진행/완료/실패를 카드로 보여준다.
  // raw에는 상태 문장만 남아 자동 저장돼도 본문이 깨지지 않는다.
  function uploadIcon(st) {
    if (st.state === "done") return "✓";
    if (st.state === "error") return "!";
    if (st.kind === "video") return "🎬";
    if (st.kind === "image") return "🖼";
    return "📎";
  }
  function renderUploadBlock(b) {
    const st = b.uploadState;
    const pct = st.percent == null ? null : Math.max(0, Math.min(100, st.percent));
    const el = blockShell(b, `
      <div class="blk-upload is-${st.state}" role="status" aria-live="polite">
        <span class="blk-upload-icon" aria-hidden="true">${uploadIcon(st)}</span>
        <span class="blk-upload-main">
          <span class="blk-upload-name" title="${esc(st.name)}">${esc(st.name)}</span>
          <span class="blk-upload-status">${esc(st.message)}</span>
          <span class="blk-upload-bar ${pct == null && st.state === "active" ? "is-indeterminate" : ""}">
            <span class="blk-upload-fill" style="transform:scaleX(${(pct ?? (st.state === "done" ? 100 : 0)) / 100})"></span>
          </span>
        </span>
        ${st.state === "error"
          ? `<button type="button" class="btn btn-sm blk-upload-remove">지우기</button>` : ""}
      </div>`, { editable: false });
    $(".blk-upload-remove", el)?.addEventListener("click", () => deleteBlock(b));
    return el;
  }
  function paintUploadBlock(b) {
    const el = container.querySelector(`.blk[data-blk="${b.id}"] .blk-upload`);
    if (!el) { rerenderBlock(b); return; }
    const st = b.uploadState;
    el.className = `blk-upload is-${st.state}`;
    $(".blk-upload-icon", el).textContent = uploadIcon(st);
    $(".blk-upload-status", el).textContent = st.message;
    const bar = $(".blk-upload-bar", el);
    const pct = st.percent == null ? null : Math.max(0, Math.min(100, st.percent));
    bar.classList.toggle("is-indeterminate", pct == null && st.state === "active");
    $(".blk-upload-fill", el).style.transform =
      `scaleX(${(pct ?? (st.state === "done" ? 100 : 0)) / 100})`;
    if (st.state === "error" && !$(".blk-upload-remove", el)) rerenderBlock(b);
  }

  function renderBlock(b) {
    switch (b.type) {
      case "heading": {
        const text = b.raw.replace(/^#{1,6}\s+/, "");
        const lv = Math.min(b.level + 1, 6);
        return blockShell(b, `<h${lv} class="md-h blk-editable" contenteditable="${editableAttr()}" spellcheck="false">${mdInline(text)}</h${lv}>`);
      }
      case "paragraph": {
        if (b.uploadState) return renderUploadBlock(b);
        const html = b.raw.split("\n").map((l) => mdInline(l)).join("<br>");
        return blockShell(b, `<p class="md-p blk-editable" contenteditable="${editableAttr()}" spellcheck="false" data-placeholder="입력하세요. '/'로 서식 선택">${html}</p>`);
      }
      case "quote": {
        const text = b.raw.split("\n").map((l) => l.replace(/^\s*>\s?/, "")).join("\n");
        return blockShell(b, `<blockquote class="md-quote blk-editable" contenteditable="${editableAttr()}" spellcheck="false">${text.split("\n").map(mdInline).join("<br>")}</blockquote>`);
      }
      case "code": {
        const lang = (b.raw.match(/^```(\S*)/) || [])[1] || "";
        const code = b.raw.replace(/^```\S*\n?/, "").replace(/\n?```$/, "");
        const langs = ["", "javascript", "typescript", "python", "java", "html", "css", "json", "sql", "bash", "mermaid"];
        const el = blockShell(b, `<div class="blk-code-wrap">
          <div class="blk-code-bar"><select class="blk-code-langsel" aria-label="코드 언어">
            ${langs.map((l) => `<option value="${l}" ${l === lang ? "selected" : ""}>${l || "코드"}</option>`).join("")}
            ${lang && !langs.includes(lang) ? `<option value="${esc(lang)}" selected>${esc(lang)}</option>` : ""}
          </select>
          <button type="button" class="blk-code-copy">복사</button></div>
          <pre class="md-code blk-editable" contenteditable="${editableAttr()}" spellcheck="false"><code>${esc(code)}</code></pre>
          ${lang === "mermaid" ? `<div class="md-mermaid" data-source="${esc(code)}"></div>` : ""}</div>`);
        $(".blk-code-langsel", el).addEventListener("change", (e) => {
          syncBlockFromDom(el);
          b.raw = b.raw.replace(/^```\S*/, "```" + e.target.value);
          markDirty(b); rerenderBlock(b); notify();
        });
        $(".blk-code-copy", el).addEventListener("click", (e) => {
          const text = $(".blk-editable", el).textContent;
          navigator.clipboard?.writeText(text);
          e.target.textContent = "복사됨";
          setTimeout(() => { e.target.textContent = "복사"; }, 1200);
        });
        return el;
      }
      case "math": {
        const tex = b.raw.replace(/^\$\$/, "").replace(/\$\$$/, "").trim();
        const el = blockShell(b, `<div class="blk-math-wrap">
          <div class="md-math" data-tex="${esc(tex)}">${esc(tex)}</div>
          <div class="md-math blk-editable blk-math-src" contenteditable="${editableAttr()}" spellcheck="false" title="수식 원문">${esc(tex)}</div></div>`);
        return el;
      }
      case "hr":
        return blockShell(b, `<hr class="md-hr">`, { editable: false });
      case "media": {
        const img = parseImageBlock(b.raw.trim());
        if (img) {
          const el = blockShell(b, `<div class="blk-media blk-image-wrap">${renderImageHtml(img)}
            <div class="blk-image-tools" role="toolbar" aria-label="이미지 조절">
              ${["25%", "50%", "75%", "100%"].map((w) =>
                `<button type="button" data-imgw="${w}" class="${img.width === w ? "active" : ""}">${w}</button>`).join("")}
              <span class="blk-tool-sep"></span>
              ${[["left", "왼쪽"], ["center", "가운데"], ["right", "오른쪽"]].map(([a, label]) =>
                `<button type="button" data-imga="${a}" class="${(img.align || "center") === a ? "active" : ""}">${label}</button>`).join("")}
              <button type="button" data-imgcap>캡션</button>
            </div>
            <div class="blk-image-resize" title="드래그로 크기 조절"></div></div>`, { editable: false });
          const updateImg = (patch) => {
            if (readOnly) return;
            const cur = parseImageBlock(b.raw.trim()) || img;
            b.raw = imageBlockRaw({ ...cur, ...patch });
            markDirty(b); rerenderBlock(b); notify();
          };
          $$("[data-imgw]", el).forEach((btn) => btn.addEventListener("click", () =>
            updateImg({ width: btn.dataset.imgw })));
          $$("[data-imga]", el).forEach((btn) => btn.addEventListener("click", () =>
            updateImg({ align: btn.dataset.imga })));
          $("[data-imgcap]", el).addEventListener("click", async () => {
            const cur = parseImageBlock(b.raw.trim()) || img;
            const cap = await showPrompt("이미지 캡션", cur.caption || "");
            if (cap != null) updateImg({ caption: cap.trim() });
          });
          const grip = $(".blk-image-resize", el);
          grip.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            const figure = $(".md-figure", el);
            const image = figure?.querySelector("img");
            if (!figure || !image) return;
            const wrapW = $(".blk-media", el).getBoundingClientRect().width;
            const startX = e.clientX;
            const startW = image.getBoundingClientRect().width;
            const onMove = (ev) => {
              const pct = Math.max(10, Math.min(100,
                Math.round(((startW + ev.clientX - startX) / wrapW) * 100)));
              image.style.width = pct + "%";
              grip.dataset.pct = pct;
            };
            const onUp = () => {
              document.removeEventListener("pointermove", onMove);
              document.removeEventListener("pointerup", onUp);
              if (grip.dataset.pct) updateImg({ width: grip.dataset.pct + "%" });
            };
            document.addEventListener("pointermove", onMove, { signal });
            document.addEventListener("pointerup", onUp, { signal });
          });
          return el;
        }
        return blockShell(b, `<div class="blk-media">${renderMarkdown(b.raw)}</div>`, { editable: false });
      }
      case "list":
        return blockShell(b, renderListHtml(b));
      case "table": {
        const lines = b.raw.split("\n");
        const meta = parseTableMeta(lines[0]) || {};
        const bodyLines = parseTableMeta(lines[0]) ? lines.slice(1) : lines;
        const head = splitTableRow(bodyLines[0]);
        const rows = bodyLines.slice(2).map(splitRowSafe);
        function splitRowSafe(l) { return splitTableRow(l); }
        const grid = [head, ...rows];
        const headerRow = meta.headerRow !== false;
        const headerCol = !!meta.headerCol;
        const cellsMeta = meta.cells || {};
        const cellHtml = (r, c) => {
          const cm = cellsMeta[`${r},${c}`] || {};
          if (cm.hidden) return "";
          const isHead = (headerRow && r === 0) || (headerCol && c === 0);
          const tag = isHead ? "th" : "td";
          const styles = ["text-align:left", "white-space:normal"];
          if (/^#[0-9a-fA-F]{3,8}$/.test(cm.bg || "")) styles.push(`background-color:${cm.bg}`);
          if (/^#[0-9a-fA-F]{3,8}$/.test(cm.color || "")) styles.push(`color:${cm.color}`);
          const span = `${cm.colspan > 1 ? ` colspan="${Math.min(cm.colspan, head.length - c)}"` : ""}`
            + `${cm.rowspan > 1 ? ` rowspan="${Math.min(cm.rowspan, grid.length - r)}"` : ""}`;
          return `<${tag} class="blk-editable" contenteditable="${editableAttr()}" spellcheck="false" data-r="${r}" data-c="${c}"${span} style="${styles.join(";")}">${mdInline(grid[r][c] || "")}</${tag}>`;
        };
        const tableEl = blockShell(b, `<div class="blk-table-tools">
          <button type="button" data-tact="row-add">행 추가</button>
          <button type="button" data-tact="col-add">열 추가</button>
          <button type="button" data-tact="row-del">행 삭제</button>
          <button type="button" data-tact="col-del">열 삭제</button>
          <span class="blk-tool-sep"></span>
          <button type="button" data-tact="header-row" class="${headerRow ? "active" : ""}" aria-pressed="${headerRow}">헤더 행</button>
          <button type="button" data-tact="header-col" class="${headerCol ? "active" : ""}" aria-pressed="${headerCol}">헤더 열</button>
          <span class="blk-tool-sep"></span>
          <span class="blk-table-colors" title="셀 배경색">${BG_COLORS.map(([label, hex]) =>
            `<button type="button" class="blk-cell-color" data-cellbg="${hex}" title="셀 ${label} 배경" style="background:${hex || "transparent"}">A</button>`).join("")}</span>
          <span class="blk-tool-sep"></span>
          <button type="button" data-tact="merge-right">오른쪽 병합</button>
          <button type="button" data-tact="merge-down">아래 병합</button>
          <button type="button" data-tact="merge-clear">병합 해제</button>
        </div><div class="table-wrap md-table"><table data-rows="${grid.length}" data-cols="${head.length}">
          ${headerRow ? `<thead><tr>${head.map((_, c) => cellHtml(0, c)).join("")}</tr></thead>` : ""}
          <tbody>${grid.slice(headerRow ? 1 : 0).map((row, ri) => {
            const r = ri + (headerRow ? 1 : 0);
            return `<tr>${head.map((_, c) => cellHtml(r, c)).join("")}</tr>`;
          }).join("")}</tbody>
        </table></div>`);
        let focusCell = null;
        $$("th,td", tableEl).forEach((cell) => {
          cell.addEventListener("focus", () => {
            focusCell = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
            $$("th,td", tableEl).forEach((x) => x.classList.toggle("blk-cell-focus", x === cell));
          });
        });
        const remapMeta = (fn) => {
          const next = {};
          for (const [key, val] of Object.entries(meta.cells || {})) {
            const [r, c] = key.split(",").map(Number);
            const mapped = fn(r, c, val);
            if (mapped) next[`${mapped[0]},${mapped[1]}`] = val;
          }
          meta.cells = next;
        };
        const writeTable = (grid2) => {
          const metaLine = tableMetaLine(meta);
          b.raw = [metaLine, "| " + grid2[0].join(" | ") + " |",
            "|" + grid2[0].map(() => "---").join("|") + "|",
            ...grid2.slice(1).map((r) => "| " + r.join(" | ") + " |")].filter(Boolean).join("\n");
          markDirty(b);
          rerenderBlock(b);
          notify();
        };
        $$("[data-cellbg]", tableEl).forEach((btn) => btn.addEventListener("mousedown", (e) => e.preventDefault()));
        $$("[data-cellbg]", tableEl).forEach((btn) => btn.addEventListener("click", () => {
          if (readOnly) return;
          syncBlockFromDom(tableEl);
          const curMeta = parseTableMeta(b.raw.split("\n")[0]) || {};
          const at = focusCell || { r: 0, c: 0 };
          curMeta.cells = curMeta.cells || {};
          const key = `${at.r},${at.c}`;
          curMeta.cells[key] = { ...(curMeta.cells[key] || {}) };
          if (btn.dataset.cellbg) curMeta.cells[key].bg = btn.dataset.cellbg;
          else delete curMeta.cells[key].bg;
          if (!Object.keys(curMeta.cells[key]).length) delete curMeta.cells[key];
          const body = b.raw.split("\n").filter((l) => !parseTableMeta(l));
          b.raw = [tableMetaLine(curMeta), ...body].filter(Boolean).join("\n");
          markDirty(b); rerenderBlock(b); notify();
        }));
        $$("[data-tact]", tableEl).forEach((btn) => btn.addEventListener("mousedown", (e) => e.preventDefault()));
        $$("[data-tact]", tableEl).forEach((btn) => btn.addEventListener("click", () => {
          if (readOnly) return;
          syncBlockFromDom(tableEl);
          const curLines = b.raw.split("\n");
          const curMeta = parseTableMeta(curLines[0]) || {};
          const curBody = parseTableMeta(curLines[0]) ? curLines.slice(1) : curLines;
          const curHead = splitTableRow(curBody[0]);
          const curRows = curBody.slice(2).map(splitTableRow);
          const grid2 = [curHead, ...curRows];
          const at = focusCell || { r: grid2.length - 1, c: curHead.length - 1 };
          const act = btn.dataset.tact;
          // 메타를 현재 값으로 교체해 remap/write가 같은 객체를 보게 한다
          Object.keys(meta).forEach((k) => delete meta[k]);
          Object.assign(meta, curMeta);
          if (act === "header-row") meta.headerRow = meta.headerRow === false ? true : false;
          if (act === "header-col") meta.headerCol = !meta.headerCol;
          if (act === "row-add") {
            grid2.splice(at.r + 1, 0, curHead.map(() => ""));
            remapMeta((r, c) => [r > at.r ? r + 1 : r, c]);
          }
          if (act === "row-del" && grid2.length > 1) {
            grid2.splice(Math.max(0, at.r), 1);
            remapMeta((r, c) => r === at.r ? null : [r > at.r ? r - 1 : r, c]);
          }
          if (act === "col-add") {
            grid2.forEach((r) => r.splice(at.c + 1, 0, ""));
            remapMeta((r, c) => [r, c > at.c ? c + 1 : c]);
          }
          if (act === "col-del" && curHead.length > 1) {
            grid2.forEach((r) => r.splice(at.c, 1));
            remapMeta((r, c) => c === at.c ? null : [r, c > at.c ? c - 1 : c]);
          }
          if (act === "merge-right" || act === "merge-down" || act === "merge-clear") {
            meta.cells = meta.cells || {};
            const key = `${at.r},${at.c}`;
            const cur = { ...(meta.cells[key] || {}) };
            if (act === "merge-clear") {
              const cs = cur.colspan || 1, rs = cur.rowspan || 1;
              for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) {
                if (dr || dc) delete meta.cells[`${at.r + dr},${at.c + dc}`];
              }
              delete cur.colspan; delete cur.rowspan;
            } else if (act === "merge-right" && at.c + (cur.colspan || 1) < curHead.length) {
              const nextC = at.c + (cur.colspan || 1);
              cur.colspan = (cur.colspan || 1) + 1;
              meta.cells[`${at.r},${nextC}`] = { hidden: true };
            } else if (act === "merge-down" && at.r + (cur.rowspan || 1) < grid2.length) {
              const nextR = at.r + (cur.rowspan || 1);
              cur.rowspan = (cur.rowspan || 1) + 1;
              meta.cells[`${nextR},${at.c}`] = { hidden: true };
            }
            if (Object.keys(cur).length) meta.cells[key] = cur;
            else delete meta.cells[key];
          }
          writeTable(grid2);
        }));
        return tableEl;
      }
      case "custom":
        return renderCustomBlock(b);
      default: // raw 잠금
        return renderRawBlock(b);
    }
  }

  function renderListHtml(b) {
    const items = [];
    const rawLines = b.raw.split("\n");
    for (let li = 0; li < rawLines.length; li++) {
      const line = rawLines[li];
      const todo = line.match(TODO_RE);
      if (todo) {
        items.push({ indent: todo[1].length, todoTag: true,
          checked: /checked="true"/.test(todo[2]), text: todo[3].trim() });
        continue;
      }
      // 여러 줄 <todo> ... </todo>
      const open = line.match(TODO_OPEN_RE);
      if (open && !line.includes("</todo>")) {
        const parts = [open[3]];
        li++;
        while (li < rawLines.length && !rawLines[li].includes("</todo>")) parts.push(rawLines[li++]);
        if (li < rawLines.length) parts.push(rawLines[li].replace(/<\/todo>.*$/, ""));
        items.push({ indent: open[1].length, todoTag: true,
          checked: /checked="true"/.test(open[2]),
          text: parts.join(" ").replace(/\s+/g, " ").trim() });
        continue;
      }
      const m = line.match(LIST_RE);
      if (m) {
        const cb = m[3].match(/^\[([ xX])\]\s+(.*)$/);
        items.push({
          indent: m[1].length,
          marker: m[2],
          ordered: markerKind(m[2]) !== "bullet",
          checked: cb ? cb[1].toLowerCase() === "x" : null,
          text: cb ? cb[2] : m[3],
        });
      } else if (line.trim() && items.length) {
        // 문장 중간 인라인 <todo>는 체크 표시로 변환해 노출 방지
        const inline = line.trim().replace(/<todo\b([^>]*)>([\s\S]*?)<\/todo>/g,
          (mm, attrs, inner) => `${/checked="true"/.test(attrs) ? "☑" : "☐"} ${inner.trim()}`)
          .replace(/<\/?todo\b[^>]*>/g, "");
        items[items.length - 1].text += " " + inline;
      }
    }
    const ordered = items.some((it) => it.ordered);
    const tag = ordered ? "ol" : "ul";
    return `<${tag} class="md-list blk-list">${items.map((it) => `
      <li class="blk-li ${it.checked != null || it.todoTag ? "md-check" : ""}"
          data-indent="${it.indent}" data-marker="${esc(it.marker || "-")}" ${it.ordered ? 'data-ordered="1"' : ""}
          ${it.todoTag ? 'data-todo-tag="1"' : ""} style="margin-left:${it.indent * 12}px">
        ${it.checked != null || it.todoTag
          ? `<input type="checkbox" ${it.checked ? "checked" : ""} aria-label="완료">`
          : it.ordered ? `<span class="md-oli-marker">${esc(it.marker)}</span>` : ""}
        <span class="blk-li-text blk-editable ${it.checked ? "md-done" : ""}" contenteditable="${editableAttr()}" spellcheck="false">${mdInline(it.text.replace(/<todo\b([^>]*)>([\s\S]*?)<\/todo>/g, (mm, attrs, inner) => `${/checked="true"/.test(attrs) ? "☑" : "☐"} ${inner.trim()}`).replace(/<\/?todo\b[^>]*>/g, ""))}</span>
      </li>`).join("")}</${tag}>`;
  }

  function insertTemplateContent(content, label) {
    if (onTemplateInsert) { onTemplateInsert(content, label); return; }
    const parsed = parseBlocks(content);
    if (!parsed.length) return;
    const anchor = anchorBlock();
    if (anchor) {
      const list = findParentList(anchor.id);
      list.splice(list.indexOf(anchor) + 1, 0, ...parsed);
    } else blocks.push(...parsed);
    dirty = true;
    renderAll();
    notify();
  }

  const syncSaveTimers = new Map();
  function queueSyncSave(b) {
    if (!saveSyncBlock || b.tag !== "sync-block") return;
    const id = (b.attrs.match(/id="([^"]+)"/) || [])[1];
    if (!id) return;
    clearTimeout(syncSaveTimers.get(id));
    syncSaveTimers.set(id, setTimeout(() => {
      $$(".blk", container).forEach((el) => syncBlockFromDom(el));
      saveSyncBlock(id, joinBlocks(b.children)).catch(() => {});
    }, 800));
  }

  function renderCustomBlock(b) {
    const el = blockShell(b, "", { editable: false });
    const main = $(".blk-main", el);
    const renderChildren = (parent, children) =>
      children.forEach((c) => parent.appendChild(renderBlock(c)));

    if (b.tag === "callout") {
      // 콜아웃은 아이콘 없이 표시한다 (icon 속성이 있어도 렌더링하지 않음)
      const bg = (b.attrs.match(/color="(#[0-9a-fA-F]{3,8})"/) || [])[1];
      main.innerHTML = `<div class="md-callout" ${bg ? `style="background-color:${bg}"` : ""}>
        <div class="md-callout-body blk-children"></div></div>`;
      renderChildren($(".blk-children", main), b.children);
    } else if (b.tag === "toggle") {
      const [first, ...rest] = b.children;
      const titleText = first && first.type === "paragraph"
        ? first.raw.split("\n")[0].replace(/^#{1,6}\s+/, "") : "토글";
      const headingLv = (b.attrs.match(/heading="h([1-3])"/) || [])[1];
      main.innerHTML = `<details class="md-toggle ${headingLv ? `md-toggle-h${headingLv}` : ""}" open>
        <summary><span class="blk-toggle-title blk-editable" contenteditable="${editableAttr()}" spellcheck="false">${mdInline(titleText)}</span></summary>
        <div class="blk-children"></div></details>`;
      const titleEl = $(".blk-toggle-title", main);
      titleEl.addEventListener("click", (e) => e.preventDefault());
      titleEl.addEventListener("input", () => {
        if (first) { first.raw = titleEl.textContent.trim(); markDirty(first); markDirty(b); notify(); }
      });
      renderChildren($(".blk-children", main), first ? rest : b.children);
    } else if (b.tag === "quote") {
      main.innerHTML = `<blockquote class="md-quote"><div class="blk-children"></div></blockquote>`;
      renderChildren($(".blk-children", main), b.children);
    } else if (b.tag === "columns") {
      main.innerHTML = `<div class="blk-columns"></div>`;
      const colsEl = $(".blk-columns", main);
      renderChildren(colsEl, b.children);
      // 컬럼 사이 너비 조절 핸들 (노션 방식)
      [...colsEl.children].slice(0, -1).forEach((colEl, i) => {
        const grip = document.createElement("div");
        grip.className = "blk-col-grip";
        grip.title = "드래그로 너비 조절";
        colEl.after(grip);
        grip.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          const left = b.children[i], right = b.children[i + 1];
          const totalW = colsEl.getBoundingClientRect().width;
          const startX = e.clientX;
          const ratioOf = (c) => Number((c.attrs.match(/ratio="([\d.]+)"/) || [])[1] || 50);
          const startL = ratioOf(left), startR = ratioOf(right);
          const onMove = (ev) => {
            const delta = ((ev.clientX - startX) / totalW) * (startL + startR);
            const nl = Math.max(15, Math.min(startL + startR - 15, startL + delta));
            const nr = startL + startR - nl;
            const setRatio = (c, v) => {
              c.attrs = c.attrs.replace(/\s*ratio="[\d.]+"/, "") + ` ratio="${v.toFixed(1)}"`;
              c.open = `<column${c.attrs}>`;
            };
            setRatio(left, nl); setRatio(right, nr);
            const leftEl = colsEl.children[i * 2], rightEl = colsEl.children[i * 2 + 2];
            const applyFlex = (colBlkEl, v) => {
              const inner = colBlkEl?.querySelector(".md-column");
              if (inner) inner.style.flex = `${v} 1 0`;
              if (colBlkEl) colBlkEl.style.flex = `${v} 1 0`;
            };
            applyFlex(leftEl, nl); applyFlex(rightEl, nr);
          };
          const onUp = () => {
            document.removeEventListener("pointermove", onMove);
            document.removeEventListener("pointerup", onUp);
            markDirty(b); markDirty(left); markDirty(right);
            dirty = true;
            notify();
          };
          document.addEventListener("pointermove", onMove, { signal });
          document.addEventListener("pointerup", onUp, { signal });
        });
      });
    } else if (b.tag === "column") {
      const ratio = (b.attrs.match(/ratio="([\d.]+)"/) || [])[1];
      main.innerHTML = `<div class="md-column blk-children" ${ratio ? `style="flex:${ratio}"` : ""}></div>`;
      renderChildren($(".blk-children", main), b.children);
    } else if (b.tag === "tabs") {
      main.innerHTML = `<div class="blk-tabs"></div>`;
      renderChildren($(".blk-tabs", main), b.children);
    } else if (b.tag === "tab") {
      const [first, ...rest] = b.children;
      const titleText = first && first.type === "paragraph" && first.raw.trim().length <= 20
        ? first.raw.trim() : "";
      main.innerHTML = `<div class="md-tab">
        ${titleText ? `<h4 class="md-tab-title blk-editable" contenteditable="${editableAttr()}" spellcheck="false">${mdInline(titleText)}</h4>` : ""}
        <div class="blk-children"></div></div>`;
      if (titleText) {
        const t = $(".md-tab-title", main);
        t.addEventListener("input", () => {
          first.raw = t.textContent.trim(); markDirty(first); markDirty(b); notify();
        });
        renderChildren($(".blk-children", main), rest);
      } else {
        renderChildren($(".blk-children", main), b.children);
      }
    } else if (b.tag === "sync-block") {
      const id = (b.attrs.match(/id="([^"]+)"/) || [])[1] || "";
      main.innerHTML = `<div class="md-sync" data-sync-id="${esc(id)}">
        <div class="md-sync-label">↻ 동기화 블록 <span class="md-sync-id">${esc(id)}</span></div>
        <div class="md-sync-body blk-children"></div></div>`;
      renderChildren($(".blk-children", main), b.children);
      main.addEventListener("input", () => queueSyncSave(b));
    } else if (b.tag === "template-button") {
      const label = (b.attrs.match(/label="([^"]+)"/) || [])[1] || "템플릿";
      main.innerHTML = `<div class="md-template-edit">
        <div class="md-template-bar">
          <button type="button" class="btn md-template-btn">${esc(label)}</button>
          <button type="button" class="btn btn-sm blk-template-label">이름 변경</button>
          <span class="stat-sub">아래 내용이 템플릿으로 복사됩니다</span>
        </div>
        <div class="blk-children md-template-body"></div></div>`;
      $(".md-template-btn", main).addEventListener("click", () =>
        insertTemplateContent(joinBlocks(b.children), label));
      $(".blk-template-label", main).addEventListener("click", async () => {
        const next = await showPrompt("템플릿 버튼 이름", label);
        if (next == null || !next.trim()) return;
        b.attrs = b.attrs.replace(/\s*label="[^"]*"/, "") + ` label="${next.trim().replace(/"/g, "")}"`;
        b.open = `<template-button${b.attrs}>`;
        markDirty(b); rerenderBlock(b); notify();
      });
      renderChildren($(".blk-children", main), b.children);
    }
    return el;
  }

  function renderRawBlock(b) {
    // 북마크/목차는 편집기에서도 카드/목차로 표시 (핸들로 이동·삭제)
    if (/^<(bookmark|embed)\b/.test(b.raw.trim()) || /^https?:\/\/\S+$/.test(b.raw.trim())) {
      return blockShell(b, renderMarkdown(b.raw), { editable: false });
    }
    if (/^<toc\s*\/>$/.test(b.raw.trim())) {
      const heads = [];
      const collect = (list) => list.forEach((x) => {
        if (x.type === "heading" && x.level <= 3)
          heads.push(`<div class="md-toc-item md-toc-h${x.level}">${mdInline(x.raw.replace(/^#{1,6}\s+/, ""))}</div>`);
        if (x.children) collect(x.children);
      });
      collect(blocks);
      return blockShell(b, `<nav class="md-toc">${heads.join("") || '<div class="md-toc-item">제목이 없습니다</div>'}</nav>`, { editable: false });
    }
    const el = blockShell(b, `
      <div class="blk-raw">${renderMarkdown(b.raw)}</div>
      <div class="blk-raw-bar"><span class="badge tag-gray">복잡한 블록</span>
      <button type="button" class="btn btn-sm blk-raw-edit">원문 편집</button></div>`,
      { editable: false });
    $(".blk-raw-edit", el).addEventListener("click", () => {
      const main = $(".blk-main", el);
      main.innerHTML = `<textarea class="md-editor blk-raw-text" spellcheck="false">${esc(b.raw)}</textarea>
        <div class="blk-raw-bar"><button type="button" class="btn btn-sm btn-primary blk-raw-done">완료</button></div>`;
      const ta = $(".blk-raw-text", main);
      ta.focus();
      $(".blk-raw-done", main).addEventListener("click", () => {
        const parsed = parseBlocks(ta.value);
        replaceBlock(b, parsed.length ? parsed : [mkBlock("paragraph", "")]);
        notify();
      });
    });
    return el;
  }

  // ---------- 블록 조작 ----------
  function rerenderBlock(b, focusText) {
    const el = container.querySelector(`.blk[data-blk="${b.id}"]`);
    if (!el) { renderAll(); return; }
    const next = renderBlock(b);
    if (activeBlk === el) activeBlk = null;
    if (activeEditable && el.contains(activeEditable)) activeEditable = null;
    el.replaceWith(next);
    if (focusText !== undefined) focusBlock(b, focusText);
  }

  function replaceBlock(b, newBlocks, focusText) {
    const list = findParentList(b.id);
    const idx = list.indexOf(b);
    list.splice(idx, 1, ...newBlocks);
    markDirty(b);
    dirty = true;
    renderAll();
    if (newBlocks[0]) focusBlock(newBlocks[0], focusText);
  }

  function insertBlockAfter(b, nb, focus = false) {
    const list = findParentList(b.id);
    list.splice(list.indexOf(b) + 1, 0, nb);
    dirty = true;
    renderAll();
    if (focus) focusBlock(nb, "");
  }

  // ---------- 미디어 업로드 (이미지/동영상/HEIC) ----------
  const uploadKindOf = (file) =>
    /^video\//.test(file.type || "") || /\.(mp4|m4v|mov|webm|mkv|avi|wmv|mpg|mpeg|3gp)$/i.test(file.name || "")
      ? "video"
      : /^image\//.test(file.type || "") || /\.(png|jpe?g|webp|gif|avif|bmp|svg|heic|heif|tiff?)$/i.test(file.name || "")
        ? "image" : "file";

  // anchor 블록의 before/after 위치에 파일들을 순서대로 삽입한다.
  // placeholder를 전부 먼저 깔아 파일별 대기 상태가 한눈에 보이고,
  // 처리는 동영상 최적화 부하를 고려해 순차로 한다.
  async function insertMediaFiles(anchor, files, position = "after") {
    if (!files.length) return;
    const placeholders = files.map((file) => {
      const name = file.name || "파일";
      return mkBlock("paragraph", `⏳ ${name} 업로드 대기 중…`, {
        uploadState: {
          name, kind: uploadKindOf(file), state: "waiting",
          message: "업로드 대기 중…", percent: 0,
        },
      });
    });
    const anchorRaw = (anchor?.raw || "").trim();
    const replaceAnchor = position === "after" && anchor && anchor.type === "paragraph"
      && !anchor.uploadState && (!anchorRaw || /^\/\S*$/.test(anchorRaw));
    if (replaceAnchor) {
      const list = findParentList(anchor.id);
      list.splice(list.indexOf(anchor), 1, ...placeholders);
    } else if (anchor) {
      const list = findParentList(anchor.id);
      list.splice(list.indexOf(anchor) + (position === "before" ? 0 : 1), 0, ...placeholders);
    } else {
      blocks.push(...placeholders);
    }
    dirty = true;
    renderAll();
    notify();

    let last = null;
    for (let i = 0; i < files.length; i++) {
      if (lifecycle.signal.aborted) return;
      const file = files[i];
      const placeholder = placeholders[i];
      const st = placeholder.uploadState;
      st.state = "active";
      st.message = "준비 중…";
      st.percent = null;
      paintUploadBlock(placeholder);
      try {
        const lines = await uploadMediaFile(file, (msg, info = {}) => {
          if (lifecycle.signal.aborted) return;
          st.message = msg.replace(`${st.name} `, "");
          st.percent = info.percent ?? null;
          placeholder.raw = `⏳ ${msg}`;
          paintUploadBlock(placeholder);
        });
        if (lifecycle.signal.aborted) return;
        st.state = "done";
        st.message = "업로드 완료";
        st.percent = 100;
        paintUploadBlock(placeholder);
        const mediaBlocks = parseBlocks(lines.join("\n\n"));
        replaceBlock(placeholder, mediaBlocks);
        last = mediaBlocks[mediaBlocks.length - 1];
      } catch (e) {
        if (lifecycle.signal.aborted) return;
        st.state = "error";
        st.message = friendlyErrorMessage(e);
        st.percent = null;
        placeholder.raw = `⚠️ ${st.message}`;
        paintUploadBlock(placeholder);
        last = placeholder;
      }
      notify();
    }
    if (lifecycle.signal.aborted) return;
    // 미디어 뒤에 이어 쓸 빈 문단 보장
    if (last && last.type === "media") {
      const list = findParentList(last.id);
      const next = list[list.indexOf(last) + 1];
      if (!next) {
        const para = mkBlock("paragraph", "");
        list.push(para);
        dirty = true;
        renderAll();
        focusBlock(para, "");
        notify();
      }
    }
  }

  const anchorBlock = () => {
    const id = activeBlk?.dataset.blk;
    return (id && findBlock(Number(id))) || blocks[blocks.length - 1] || null;
  };
  container.addEventListener("paste", (e) => {
    if (readOnly) return;
    const files = [...(e.clipboardData?.files || [])].filter(isMediaFile);
    if (files.length) {
      e.preventDefault();
      insertMediaFiles(anchorBlock(), files);
      return;
    }
    const html = e.clipboardData?.getData("text/html") || "";
    const text = e.clipboardData?.getData("text/plain") || "";
    const md = html && /<(h[1-6]|ul|ol|table|blockquote|pre)\b/i.test(html)
      ? htmlToMarkdown(html) : text;
    // 여러 줄 마크다운이면 블록으로 변환해 삽입 (노션 방식)
    if (md && md.includes("\n") && /(^|\n)\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|\|)/.test(md)) {
      e.preventDefault();
      const anchor = anchorBlock();
      const parsed = parseBlocks(md.trim());
      if (!parsed.length) return;
      if (anchor && anchor.type === "paragraph" && !anchor.raw.trim()) {
        replaceBlock(anchor, parsed, "");
      } else if (anchor) {
        const list = findParentList(anchor.id);
        list.splice(list.indexOf(anchor) + 1, 0, ...parsed);
        dirty = true;
        renderAll();
      }
      notify();
    }
  });

  function htmlToMarkdown(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const walk = (node) => {
      let out = "";
      for (const child of node.childNodes) {
        if (child.nodeType === 3) { out += child.textContent; continue; }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName.toLowerCase();
        const inner = walk(child);
        if (/^h[1-6]$/.test(tag)) out += "\n\n" + "#".repeat(Number(tag[1])) + " " + inner.trim() + "\n\n";
        else if (tag === "p" || tag === "div") out += "\n\n" + inner.trim() + "\n\n";
        else if (tag === "li") out += "\n- " + inner.trim();
        else if (tag === "ul" || tag === "ol") out += "\n" + inner + "\n\n";
        else if (tag === "blockquote") out += "\n\n> " + inner.trim().replace(/\n/g, "\n> ") + "\n\n";
        else if (tag === "pre") out += "\n\n```\n" + child.textContent.trim() + "\n```\n\n";
        else if (tag === "br") out += "\n";
        else if (tag === "strong" || tag === "b") out += `**${inner}**`;
        else if (tag === "em" || tag === "i") out += `*${inner}*`;
        else if (tag === "code") out += `\`${inner}\``;
        else if (tag === "a") out += `[${inner}](${child.getAttribute("href") || ""})`;
        else if (tag === "img") out += `![${child.getAttribute("alt") || ""}](${child.getAttribute("src") || ""})`;
        else out += inner;
      }
      return out;
    };
    return walk(doc.body).replace(/\n{3,}/g, "\n\n").trim();
  }
  // ---------- 파일 드래그 앤 드롭 ----------
  // 파일탐색기에서 끌어오면 어느 블록 앞/뒤에 삽입될지 가로줄과
  // 안내 배지로 명확히 보여주고, 놓은 위치에 순서대로 삽입한다.
  let fileDragDepth = 0;
  let fileDropTarget = null; // { block, position: "before"|"after", el }
  function ensureDropUi() {
    let overlay = container.querySelector(":scope > .file-drop-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "file-drop-overlay";
      overlay.innerHTML = `<span class="file-drop-badge"></span>`;
      container.appendChild(overlay);
    }
    let line = container.querySelector(":scope > .file-drop-line");
    if (!line) {
      line = document.createElement("div");
      line.className = "file-drop-line";
      line.innerHTML = `<span class="file-drop-line-label"></span>`;
      container.appendChild(line);
    }
    return { overlay, line };
  }
  function clearFileDropUi() {
    fileDragDepth = 0;
    fileDropTarget = null;
    container.classList.remove("blk-dragover");
    container.querySelectorAll(".file-drop-target")
      .forEach((el) => el.classList.remove("file-drop-target"));
    container.querySelector(":scope > .file-drop-overlay")?.remove();
    container.querySelector(":scope > .file-drop-line")?.remove();
  }
  function dropFilesInfo(dt) {
    const items = [...(dt?.items || [])].filter((it) => it.kind === "file");
    const types = items.map((it) => it.type || "");
    const kinds = [];
    if (types.some((t) => t.startsWith("image/"))) kinds.push("이미지");
    if (types.some((t) => t.startsWith("video/"))) kinds.push("동영상");
    if (types.some((t) => t && !t.startsWith("image/") && !t.startsWith("video/"))) kinds.push("파일");
    return { count: items.length, label: kinds.join("·") || "파일" };
  }
  // 포인터 위치에서 가장 안쪽 블록과 앞/뒤를 정한다.
  // 블록 사이 빈틈·맨 아래 여백에서는 가장 가까운 블록 기준으로 잡는다.
  function fileDropTargetAt(e) {
    const els = $$(".blk", container);
    if (!els.length) return null;
    let el = innermostBlk(e.target);
    if (!el || el.classList.contains("blk-custom")) {
      // 커스텀 래퍼(콜아웃·컬럼 등) 위면 안쪽 자식 블록 중 가장 가까운 것
      let best = null, bestDist = Infinity;
      for (const cand of els) {
        if (cand.classList.contains("blk-custom")) continue;
        const r = cand.getBoundingClientRect();
        if (e.clientX < r.left - 24 || e.clientX > r.right + 24) continue;
        const dist = e.clientY < r.top ? r.top - e.clientY
          : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
        // 같은 거리면 더 안쪽(작은) 블록 우선
        if (dist < bestDist || (dist === bestDist && best
          && r.height < best.getBoundingClientRect().height)) {
          best = cand; bestDist = dist;
        }
      }
      el = best || els[els.length - 1];
    }
    const block = findBlock(Number(el.dataset.blk));
    if (!block) return null;
    const r = el.getBoundingClientRect();
    const position = e.clientY < r.top + r.height / 2 ? "before" : "after";
    return { block, position, el };
  }
  function paintFileDropUi(e) {
    const target = fileDropTargetAt(e);
    fileDropTarget = target;
    const { overlay, line } = ensureDropUi();
    const { count, label } = dropFilesInfo(e.dataTransfer);
    $(".file-drop-badge", overlay).textContent =
      `${label} ${count}개 — 표시된 위치에 삽입됩니다`;
    container.querySelectorAll(".file-drop-target")
      .forEach((el) => { if (el !== target?.el) el.classList.remove("file-drop-target"); });
    if (!target) { line.style.opacity = "0"; return; }
    target.el.classList.add("file-drop-target");
    const cRect = container.getBoundingClientRect();
    const r = target.el.getBoundingClientRect();
    const main = target.el.querySelector(":scope > .blk-main");
    const mRect = main ? main.getBoundingClientRect() : r;
    const y = (target.position === "before" ? r.top : r.bottom) - cRect.top + container.scrollTop;
    line.style.opacity = "1";
    line.style.transform = `translateY(${y}px)`;
    line.style.left = `${mRect.left - cRect.left}px`;
    line.style.width = `${mRect.width}px`;
    $(".file-drop-line-label", line).textContent =
      target.position === "before" ? "이 블록 앞에 삽입" : "이 블록 뒤에 삽입";
  }
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  container.addEventListener("dragenter", (e) => {
    if (readOnly || !hasFiles(e)) return;
    e.preventDefault();
    fileDragDepth++;
    container.classList.add("blk-dragover");
    paintFileDropUi(e);
  });
  container.addEventListener("dragover", (e) => {
    if (readOnly || !hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    container.classList.add("blk-dragover");
    paintFileDropUi(e);
  });
  container.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    fileDragDepth = Math.max(0, fileDragDepth - 1);
    if (fileDragDepth === 0 || !container.contains(e.relatedTarget)) clearFileDropUi();
  });
  container.addEventListener("drop", (e) => {
    if (readOnly || !hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const target = fileDropTargetAt(e) || fileDropTarget;
    const files = [...(e.dataTransfer?.files || [])];
    clearFileDropUi();
    if (!files.length) return;
    insertMediaFiles(target?.block || anchorBlock(), files, target?.position || "after");
  });

  function deleteBlock(b) {
    const list = findParentList(b.id);
    const idx = list.indexOf(b);
    list.splice(idx, 1);
    if (!blocks.length) blocks = [mkBlock("paragraph", "")];
    dirty = true;
    renderAll();
    notify();
    const prev = list[Math.max(0, idx - 1)];
    if (prev) focusBlock(prev, null, true);
  }

  function focusBlock(b, selectText, atEnd = false) {
    if (readOnly) return;
    const el = container.querySelector(`.blk[data-blk="${b.id}"]`);
    if (!el) return;
    const ed = el.querySelector("[contenteditable]");
    if (!ed) return;
    activateEditable(ed);
    const sel = window.getSelection();
    const range = document.createRange();
    if (selectText) {
      // placeholder 텍스트 선택
      const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const at = node.textContent.indexOf(selectText);
        if (at >= 0) {
          range.setStart(node, at);
          range.setEnd(node, at + selectText.length);
          programmaticSelectUntil = Date.now() + 1000;
          sel.removeAllRanges(); sel.addRange(range);
          return;
        }
      }
    }
    range.selectNodeContents(ed);
    range.collapse(!atEnd);
    sel.removeAllRanges(); sel.addRange(range);
  }

  // ---------- 블록 핸들: 드래그 이동 + 메뉴 ----------
  let blockMenu = null;
  function closeBlockMenu() { blockMenu?.remove(); blockMenu = null; }

  function bindBlockHandle(handle, el, b) {
    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const startY = e.clientY;
      let dragging = false, target = null, after = false, side = null;
      const siblings = () => [...container.querySelectorAll(".blk")]
        .filter((s) => s !== el && !el.contains(s));
      const clearMarks = () => siblings().forEach((s) => s.classList.remove("blk-drop-before", "blk-drop-after", "blk-drop-left", "blk-drop-right"));
      const onMove = (ev) => {
        if (!dragging && Math.abs(ev.clientY - startY) < 5) return;
        if (!dragging) { dragging = true; el.classList.add("blk-dragging"); closeBlockMenu(); }
        clearMarks(); target = null; side = null;
        for (const s of siblings()) {
          if (s === el) continue;
          const r = s.getBoundingClientRect();
          if (ev.clientY >= r.top && ev.clientY <= r.bottom
              && ev.clientX >= r.left - 24 && ev.clientX <= r.right + 24) {
            target = s;
            const relX = (ev.clientX - r.left) / Math.max(1, r.width);
            if (relX < 0.18) side = "left";
            else if (relX > 0.82) side = "right";
            if (side) s.classList.add(side === "left" ? "blk-drop-left" : "blk-drop-right");
            else {
              after = ev.clientY > r.top + r.height / 2;
              s.classList.add(after ? "blk-drop-after" : "blk-drop-before");
            }
            break;
          }
        }
      };
      const onUp = () => {
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        el.classList.remove("blk-dragging");
        clearMarks();
        if (!dragging) { openBlockMenu(handle, b); return; }
        if (!target) return;
        const list = findParentList(b.id);
        const targetBlock = findBlock(Number(target.dataset.blk));
        if (!list || !targetBlock || targetBlock === b) return;
        const targetList = findParentList(targetBlock.id);
        if (!targetList) return;
        if (side) {
          // 가장자리 드롭 → 컬럼 생성 (이미 컬럼 안이면 열 추가, 최대 5열)
          const parentOf = (id, list2 = blocks, parent = null) => {
            for (const x of list2) {
              if (x.id === id) return parent;
              if (x.children) { const f = parentOf(id, x.children, x); if (f) return f; }
            }
            return null;
          };
          const targetParent = parentOf(targetBlock.id);
          list.splice(list.indexOf(b), 1);
          if (targetParent?.tag === "column") {
            const columnsBlock = parentOf(targetParent.id);
            if (columnsBlock && columnsBlock.children.length < 5) {
              const col = parseBlocks("<column>\n</column>")[0];
              col.children = [b];
              const at = columnsBlock.children.indexOf(targetParent) + (side === "right" ? 1 : 0);
              columnsBlock.children.splice(at, 0, col);
              markDirty(columnsBlock);
            } else {
              targetList.splice(targetList.indexOf(targetBlock) + (side === "right" ? 1 : 0), 0, b);
            }
          } else {
            const cols = parseBlocks("<columns>\n<column>\n</column>\n<column>\n</column>\n</columns>")[0];
            cols.children[0].children = side === "left" ? [b] : [targetBlock];
            cols.children[1].children = side === "left" ? [targetBlock] : [b];
            const at = targetList.indexOf(targetBlock);
            targetList.splice(at, 1, cols);
            markDirty(cols);
          }
          markDirty(b);
          dirty = true;
          renderAll();
          notify();
          return;
        }
        list.splice(list.indexOf(b), 1);
        targetList.splice(targetList.indexOf(targetBlock) + (after ? 1 : 0), 0, b);
        markDirty(b);
        dirty = true;
        renderAll();
        notify();
      };
      document.addEventListener("pointermove", onMove, { signal });
      document.addEventListener("pointerup", onUp, { signal });
    });
  }

  function blockPlainText(b) {
    if (b.type === "custom") return (b.children || []).map(blockPlainText).filter(Boolean).join("\n");
    return b.raw.split("\n").map((l) => l
      .replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
      .replace(/<\/?(todo|callout|toggle|tab|tabs|column|columns|quote)\b[^>]*>/g, "")
      .trim()).filter(Boolean).join("\n");
  }

  const CONVERT_KINDS = [
    ["텍스트", (t) => t],
    ["제목 1", (t) => "# " + t], ["제목 2", (t) => "## " + t], ["제목 3", (t) => "### " + t],
    ["체크박스", (t) => "- [ ] " + t], ["목록", (t) => "- " + t], ["번호 목록", (t) => "1. " + t],
    ["인용", (t) => "> " + t],
    ["콜아웃", (t) => `<callout>\n${t}\n</callout>`],
    ["토글", (t) => `<toggle>\n${t}\n\n내용을 입력하세요\n</toggle>`],
    ["구분선", () => "---"],
  ];

  function openBlockMenu(handle, b) {
    closeBlockMenu();
    blockMenu = document.createElement("div");
    blockMenu.className = "slash-menu blk-menu";
    blockMenu.innerHTML = `
      <div class="blk-menu-label">전환</div>
      ${CONVERT_KINDS.map(([label], i) => `<button type="button" class="slash-item" data-convert="${i}"><span class="slash-label">${label}</span></button>`).join("")}
      <div class="blk-menu-sep"></div>
      <div class="blk-menu-label">색상</div>
      <div class="blk-menu-colors">${TEXT_COLORS.map(([label, hex]) =>
        `<button type="button" class="blk-color-dot" data-color="${hex}" title="텍스트 ${label}" style="color:${hex || "inherit"}">A</button>`).join("")}</div>
      <div class="blk-menu-colors">${BG_COLORS.map(([label, hex]) =>
        `<button type="button" class="blk-color-dot" data-bg="${hex}" title="배경 ${label}" style="background:${hex || "transparent"}">A</button>`).join("")}</div>
      <div class="blk-menu-sep"></div>
      <button type="button" class="slash-item" data-act="copy"><span class="slash-label">텍스트 복사</span></button>
      <button type="button" class="slash-item" data-act="copy-link"><span class="slash-label">블록 링크 복사</span></button>
      <button type="button" class="slash-item" data-act="duplicate"><span class="slash-label">복제</span></button>
      <button type="button" class="slash-item blk-menu-danger" data-act="delete"><span class="slash-label">삭제</span></button>`;
    document.body.appendChild(blockMenu);
    const rect = handle.getBoundingClientRect();
    blockMenu.style.left = Math.max(8, Math.min(rect.left, innerWidth - 280)) + "px";
    blockMenu.style.top = (rect.bottom + window.scrollY + 4) + "px";
    $$("[data-convert]", blockMenu).forEach((btn) => btn.addEventListener("click", () => {
      const [, make] = CONVERT_KINDS[Number(btn.dataset.convert)];
      const text = blockPlainText(b) || "내용을 입력하세요";
      const parsed = parseBlocks(make(text.split("\n")[0]));
      closeBlockMenu();
      if (parsed.length) { replaceBlock(b, parsed, ""); notify(); }
    }));
    $$("[data-color], [data-bg]", blockMenu).forEach((btn) => btn.addEventListener("click", () => {
      const hex = btn.dataset.color ?? btn.dataset.bg;
      const kind = btn.dataset.color !== undefined ? "color" : "background-color";
      closeBlockMenu();
      const text = blockPlainText(b);
      if (!text) return;
      const wrapped = hex ? `<span style="${kind}:${hex}">${text}</span>` : text;
      const prefix = b.type === "heading" ? "#".repeat(b.level) + " "
        : b.type === "quote" ? "> " : "";
      const parsed = parseBlocks(prefix + wrapped);
      if (parsed.length) { replaceBlock(b, parsed, ""); notify(); }
    }));
    $("[data-act=copy]", blockMenu).addEventListener("click", () => {
      closeBlockMenu();
      navigator.clipboard?.writeText(blockPlainText(b));
    });
    $("[data-act=copy-link]", blockMenu).addEventListener("click", () => {
      closeBlockMenu();
      const text = blockPlainText(b) || serializeBlock(b);
      const same = [];
      const collect = (list) => list.forEach((x) => {
        if (blockAnchorId(blockPlainText(x) || serializeBlock(x)) === blockAnchorId(text)) same.push(x);
        if (x.children) collect(x.children);
      });
      collect(blocks);
      const occurrence = Math.max(0, same.indexOf(b));
      const anchor = blockAnchorId(text, occurrence);
      const url = `${location.origin}${location.pathname}${location.search}#block=${anchor}`;
      navigator.clipboard?.writeText(url);
    });
    $("[data-act=duplicate]", blockMenu).addEventListener("click", () => {
      closeBlockMenu();
      const copies = parseBlocks(serializeBlock(b));
      const list = findParentList(b.id);
      list.splice(list.indexOf(b) + 1, 0, ...copies);
      dirty = true; renderAll(); notify();
    });
    $("[data-act=delete]", blockMenu).addEventListener("click", () => {
      closeBlockMenu();
      deleteBlock(b);
    });
    setTimeout(() => {
      if (signal.aborted) return;
      document.addEventListener("click", function off(e) {
        if (blockMenu && !blockMenu.contains(e.target)) { closeBlockMenu(); document.removeEventListener("click", off); }
      }, { signal });
    }, 0);
  }

  // ---------- 선택 서식 툴바 ----------
  let fmtBar = null;
  function ensureFmtBar() {
    if (fmtBar) return fmtBar;
    fmtBar = document.createElement("div");
    fmtBar.className = "fmt-bar hidden";
    fmtBar.innerHTML = [
      ["bold", "<b>B</b>", "굵게 (Ctrl+B)"], ["italic", "<i>I</i>", "기울임 (Ctrl+I)"],
      ["underline", "<u>U</u>", "밑줄 (Ctrl+U)"], ["strikeThrough", "<s>S</s>", "취소선 (Ctrl+Shift+S)"],
      ["code", "&lt;/&gt;", "코드 (Ctrl+E)"], ["link", "링크", "링크 (Ctrl+K)"],
      ["color", '<span class="fmt-color-a">A</span>', "텍스트 색상"],
    ].map(([cmd, label, title]) =>
      `<button type="button" data-fmt="${cmd}" title="${title}">${label}</button>`).join("")
      + '<div class="fmt-color-pop hidden"></div>';
    document.body.appendChild(fmtBar);
    $$("[data-fmt]", fmtBar).forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        if (btn.dataset.fmt === "color") toggleColorPop();
        else applyFormat(btn.dataset.fmt);
      });
    });
    return fmtBar;
  }
  function toggleColorPop() {
    const pop = $(".fmt-color-pop", ensureFmtBar());
    if (!pop.classList.contains("hidden")) { pop.classList.add("hidden"); return; }
    const swatches = (list, kind) => list.map(([label, hex]) =>
      `<button type="button" class="fmt-swatch" data-kind="${kind}" data-hex="${hex}" title="${label}">
        <span style="${kind === "color" ? `color:${hex || "inherit"}` : `background:${hex || "transparent"}`}">A</span>${label}</button>`).join("");
    pop.innerHTML = `<div class="fmt-color-label">텍스트 색상</div>${swatches(TEXT_COLORS, "color")}
      <div class="fmt-color-label">배경 색상</div>${swatches(BG_COLORS, "bg")}`;
    pop.classList.remove("hidden");
    $$(".fmt-swatch", pop).forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => applyColor(btn.dataset.kind, btn.dataset.hex));
    });
  }
  function applyColor(kind, hex) {
    if (multiSelectMode) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const span = document.createElement("span");
    if (hex) span.setAttribute("style", kind === "color" ? `color:${hex}` : `background-color:${hex}`);
    try { range.surroundContents(span); }
    catch { span.appendChild(range.extractContents()); range.insertNode(span); }
    if (!hex) span.replaceWith(...span.childNodes);
    const blkEl = sel.anchorNode?.parentElement?.closest?.(".blk");
    if (blkEl) {
      blkEl.dataset.edited = "1";
      const b = findBlock(Number(blkEl.dataset.blk));
      if (b) markDirty(b);
      syncBlockFromDom(blkEl);
      notify();
    }
    fmtBar?.classList.add("hidden");
    $(".fmt-color-pop", fmtBar)?.classList.add("hidden");
  }
  async function applyFormat(cmd) {
    if (multiSelectMode) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    if (cmd === "code" || cmd === "link") {
      const range = sel.getRangeAt(0).cloneRange();
      const text = sel.toString();
      let node;
      if (cmd === "code") { node = document.createElement("code"); node.textContent = text; }
      else {
        const url = await showPrompt("링크 URL", "https://");
        if (!url) return;
        node = document.createElement("a");
        node.href = url; node.textContent = text;
        node.target = "_blank"; node.rel = "noopener noreferrer";
      }
      range.deleteContents();
      range.insertNode(node);
      range.setStartAfter(node); range.collapse(true);
      sel.removeAllRanges(); sel.addRange(range);
    } else {
      document.execCommand(cmd);
    }
    const ed = sel.anchorNode?.parentElement?.closest?.("[contenteditable]");
    const blkEl = ed?.closest(".blk");
    if (blkEl) {
      blkEl.dataset.edited = "1";
      const b = findBlock(Number(blkEl.dataset.blk));
      if (b) markDirty(b);
      syncBlockFromDom(blkEl);
      notify();
    }
    fmtBar?.classList.add("hidden");
  }
  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    // 다중 블록 선택에서는 서식 툴바를 띄우지 않는다 (블록 경계 서식 불가)
    if (multiSelectMode || !sel.rangeCount || sel.isCollapsed || !container.contains(sel.anchorNode)
        || !sel.anchorNode.parentElement?.closest?.("[contenteditable]")) {
      fmtBar?.classList.add("hidden");
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const bar = ensureFmtBar();
    bar.classList.remove("hidden");
    bar.style.left = Math.max(8, rect.left + rect.width / 2 - 110) + "px";
    bar.style.top = (rect.top + window.scrollY - 44) + "px";
  }, { signal });

  // ---------- 인라인 팝업: @날짜 · [[페이지 · :이모지: ----------
  const EMOJI_DATA = [
    ["😀","웃음","smile"],["😂","눈물웃음","joy"],["😊","미소","blush"],["😍","하트눈","heart_eyes"],
    ["🤔","생각","thinking"],["😴","잠","sleep"],["😭","울음","cry"],["😡","화남","angry"],
    ["👍","좋아요","thumbsup"],["👎","싫어요","thumbsdown"],["👏","박수","clap"],["🙏","기도","pray"],
    ["💪","힘","muscle"],["🔥","불","fire"],["⭐","별","star"],["✨","반짝","sparkles"],
    ["❤️","하트","heart"],["💡","아이디어","idea"],["📌","핀","pin"],["📎","첨부","paperclip"],
    ["✅","완료","check"],["❌","취소","x"],["⚠️","주의","warning"],["❓","질문","question"],
    ["📅","달력","calendar"],["⏰","시계","clock"],["📝","메모","memo"],["📚","책","books"],
    ["💰","돈","money"],["📈","상승","chart_up"],["📉","하락","chart_down"],["🏃","러닝","running"],
    ["☕","커피","coffee"],["🍚","밥","rice"],["🍜","라면","noodles"],["🍺","맥주","beer"],
    ["🎉","축하","party"],["🎂","생일","birthday"],["🎵","음악","music"],["🎬","영화","movie"],
    ["🚗","자동차","car"],["✈️","비행기","plane"],["🏠","집","house"],["⛪","교회","church"],
    ["🌿","잎","leaf"],["🌸","꽃","flower"],["☀️","해","sun"],["🌙","달","moon"],
    ["☔","비","rain"],["❄️","눈","snow"],["💻","노트북","laptop"],["📱","휴대폰","phone"],
    ["🔍","검색","search"],["🔒","잠금","lock"],["🔑","열쇠","key"],["⚙️","설정","gear"],
    ["🚀","로켓","rocket"],["🎯","목표","target"],["🏆","트로피","trophy"],["🥇","금메달","gold"],
    ["👀","눈","eyes"],["🙌","만세","hands"],["🤝","악수","handshake"],["💬","말풍선","chat"],
    ["📢","공지","megaphone"],["🔔","알림","bell"],["💤","졸림","zzz"],["🤯","폭발","mind_blown"],
  ];
  let inlineMenu = null, inlineState = null, inlineTimer = null;
  function closeInline() {
    inlineState = null;
    inlineMenu?.remove();
    inlineMenu = null;
    clearTimeout(inlineTimer);
  }
  function caretPreText(ed) {
    const sel = window.getSelection();
    if (!sel.rangeCount || !ed.contains(sel.anchorNode)) return null;
    const range = document.createRange();
    range.selectNodeContents(ed);
    range.setEnd(sel.anchorNode, sel.anchorOffset);
    return range.toString();
  }
  function rangeBackwards(ed, length) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    const endNode = sel.anchorNode, endOffset = sel.anchorOffset;
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) nodes.push(node);
    let remaining = length;
    let startNode = endNode, startOffset = endOffset;
    for (let i = nodes.indexOf(endNode); i >= 0 && remaining > 0; i--) {
      const avail = i === nodes.indexOf(endNode) ? endOffset : nodes[i].textContent.length;
      if (avail >= remaining) {
        startNode = nodes[i];
        startOffset = avail - remaining;
        remaining = 0;
      } else remaining -= avail;
    }
    if (remaining > 0) return null;
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  }
  const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  function dateItems(query) {
    const today = new Date();
    const at = (days) => { const d = new Date(today); d.setDate(d.getDate() + days); return isoDate(d); };
    const all = [
      { label: "오늘", hint: at(0), date: at(0) },
      { label: "내일", hint: at(1), date: at(1) },
      { label: "어제", hint: at(-1), date: at(-1) },
      { label: "다음 주", hint: at(7), date: at(7) },
      { label: "날짜 선택…", hint: "YYYY-MM-DD 입력", date: null },
    ];
    const q = query.trim();
    return q ? all.filter((it) => it.label.includes(q) || (it.date || "").includes(q)) : all;
  }
  function paintInline() {
    if (!inlineState) return;
    if (!inlineMenu) {
      inlineMenu = document.createElement("div");
      inlineMenu.className = "slash-menu inline-menu";
      document.body.appendChild(inlineMenu);
    }
    const { items, index, ed } = inlineState;
    const rect = ed.getBoundingClientRect();
    inlineMenu.style.left = Math.max(8, Math.min(rect.left, innerWidth - 300)) + "px";
    inlineMenu.style.top = (rect.bottom + window.scrollY + 4) + "px";
    inlineMenu.innerHTML = items.length ? items.map((it, i) => `
      <button type="button" class="slash-item ${i === index ? "active" : ""}" data-i="${i}">
        <span class="slash-icon">${esc(it.icon || "@")}</span>
        <span class="slash-text"><span class="slash-label">${esc(it.label)}</span>
        <span class="slash-hint">${esc(it.hint || "")}</span></span>
      </button>`).join("")
      : '<div class="slash-empty">결과가 없습니다</div>';
    $$(".slash-item", inlineMenu).forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        inlineState.index = Number(btn.dataset.i);
        pickInline();
      });
    });
  }
  async function pickInline() {
    const st = inlineState;
    const item = st?.items[st.index];
    if (!st || !item) { closeInline(); return; }
    let node = null;
    let savedRange = null;
    if (st.kind === "date") {
      let date = item.date;
      if (!date) {
        savedRange = rangeBackwards(st.ed, st.triggerLength);
        closeInline();
        date = await showPrompt("날짜 (YYYY-MM-DD)", isoDate(new Date()));
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) return;
        date = date.trim();
      }
      node = document.createElement("span");
      node.className = "md-date-mention";
      node.dataset.date = date;
      node.contentEditable = "false";
      node.textContent = "@" + date;
    } else if (st.kind === "page") {
      node = document.createElement("a");
      node.href = `#note/${item.noteId}`;
      node.dataset.noteLink = item.noteId;
      node.textContent = item.label;
    } else {
      node = document.createTextNode(item.emoji);
    }
    const range = savedRange || rangeBackwards(st.ed, st.triggerLength);
    closeInline();
    if (!range) return;
    range.deleteContents();
    range.insertNode(node);
    const space = document.createTextNode(" ");
    node.after(space);
    const sel = window.getSelection();
    const after = document.createRange();
    after.setStartAfter(space);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    st.el.dataset.edited = "1";
    markDirty(st.b);
    syncBlockFromDom(st.el);
    notify();
  }
  function maybeInline(el, b, ed) {
    const pre = caretPreText(ed);
    if (pre == null) { closeInline(); return false; }
    let m = pre.match(/(?:^|\s)@([^\s@]{0,20})$/);
    if (m) {
      inlineState = { kind: "date", el, b, ed, query: m[1],
        triggerLength: m[1].length + 1, items: dateItems(m[1]), index: 0 };
      paintInline();
      return true;
    }
    m = pre.match(/\[\[([^\]\n]{0,40})$/);
    if (m && searchNotes) {
      const query = m[1];
      const prev = inlineState?.kind === "page" ? inlineState.items : [];
      inlineState = { kind: "page", el, b, ed, query,
        triggerLength: query.length + 2, items: prev, index: 0 };
      paintInline();
      clearTimeout(inlineTimer);
      inlineTimer = setTimeout(async () => {
        try {
          const found = await searchNotes(query);
          if (inlineState?.kind !== "page" || inlineState.query !== query) return;
          inlineState.items = (found || []).slice(0, 8).map((n) => ({
            label: n.title || "(제목 없음)", hint: n.hint || n.kind || "", noteId: n.id, icon: "↗",
          }));
          inlineState.index = 0;
          paintInline();
        } catch { /* 검색 실패 시 빈 결과 유지 */ }
      }, 180);
      return true;
    }
    m = pre.match(/(?:^|\s):([a-zA-Z가-힣0-9_+-]{1,30})$/);
    if (m) {
      const q = m[1].toLowerCase();
      const items = EMOJI_DATA
        .filter(([, ko, en]) => ko.includes(q) || en.includes(q))
        .slice(0, 8)
        .map(([emoji, ko, en]) => ({ label: `:${en}:`, hint: ko, emoji, icon: emoji }));
      if (items.length) {
        inlineState = { kind: "emoji", el, b, ed, query: m[1],
          triggerLength: m[1].length + 1, items, index: 0 };
        paintInline();
        return true;
      }
    }
    closeInline();
    return false;
  }

  // ---------- 편집 바인딩 ----------
  function bindEditable(el, b) {
    if (readOnly) {
      $$("input[type=checkbox]", el).forEach((cb) => { cb.disabled = true; });
      return;
    }
    $$("[contenteditable]", el).forEach((ed) => {
      ed.addEventListener("input", () => {
        el.dataset.edited = "1";
        markDirty(b);
        notify();
        if (maybeInline(el, b, ed)) return;
        if (b.type === "paragraph") {
          if (maybeSlash(el, b, ed)) return;
          maybeShortcut(el, b, ed);
        }
      });
      ed.addEventListener("keydown", (e) => onKeydown(e, el, b, ed));
      ed.addEventListener("blur", () => syncBlockFromDom(el));
    });
    $$("input[type=checkbox]", el).forEach((cb) =>
      cb.addEventListener("change", () => {
        el.dataset.edited = "1";
        const text = cb.closest(".blk-li")?.querySelector(".blk-li-text");
        text?.classList.toggle("md-done", cb.checked);
        markDirty(b);
        syncBlockFromDom(el);
        notify();
      }));
  }

  // 블록 선택 상태 (ESC 단일 선택 + 드래그 다중 선택)
  let selectedBlks = new Set();
  const selectedBlk = () => selectedBlks.size === 1 ? [...selectedBlks][0] : null;
  function paintSelection() {
    $$(".blk", container).forEach((el) => {
      const b = findBlock(Number(el.dataset.blk));
      el.classList.toggle("blk-selected", !!b && selectedBlks.has(b));
    });
  }
  function selectBlocks(list) {
    selectedBlks = new Set(list);
    paintSelection();
    if (list.length) {
      const el = container.querySelector(`.blk[data-blk="${list[0].id}"]`);
      el?.setAttribute("tabindex", "-1");
      el?.focus();
    }
  }
  function selectBlock(b) { selectBlocks(b ? [b] : []); }
  function deleteSelected() {
    const targets = [...selectedBlks];
    selectBlocks([]);
    // 부모 목록에서 직접 제거 (중첩 중복 방지)
    for (const b of targets) {
      const list = findParentList(b.id);
      if (list?.includes(b)) list.splice(list.indexOf(b), 1);
    }
    if (!blocks.length) blocks = [mkBlock("paragraph", "")];
    dirty = true;
    renderAll();
    notify();
  }
  container.addEventListener("keydown", (e) => {
    if (!selectedBlks.size) return;
    const single = selectedBlk();
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      deleteSelected();
    } else if (e.key === "Enter" && single) {
      e.preventDefault();
      selectBlock(null);
      focusBlock(single, null);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
      navigator.clipboard?.writeText([...selectedBlks].map(serializeBlock).join("\n\n"));
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      for (const b of [...selectedBlks]) {
        const copies = parseBlocks(serializeBlock(b));
        const list = findParentList(b.id);
        list.splice(list.indexOf(b) + 1, 0, ...copies);
      }
      dirty = true; renderAll(); notify();
    } else if (e.key === "Escape") {
      selectBlock(null);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && single) {
      e.preventDefault();
      const list = findParentList(single.id);
      const next = list[list.indexOf(single) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) selectBlock(next);
    }
  });

  // 다중 블록 드래그 선택: 블록 여백/컨테이너에서 드래그 시작.
  // 마우스 전용이다. 터치를 받으면 모바일 스크롤 시작점이 편집 요소 밖
  // (표 여백·블록 사이)일 때 선택 사각형·블록 선택이 그려진다.
  container.addEventListener("pointerdown", (e) => {
    if (readOnly || e.pointerType !== "mouse" || e.button !== 0 || coarsePointer()) return;
    if (e.target.closest("[contenteditable], button, input, a, summary, textarea, select, iframe, video, audio")) return;
    const startX = e.clientX, startY = e.clientY;
    let rectEl = null, dragging = false;
    const onMove = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      if (!dragging) {
        dragging = true;
        rectEl = document.createElement("div");
        rectEl.className = "blk-select-rect";
        document.body.appendChild(rectEl);
        window.getSelection()?.removeAllRanges();
      }
      const x1 = Math.min(startX, ev.clientX), x2 = Math.max(startX, ev.clientX);
      const y1 = Math.min(startY, ev.clientY), y2 = Math.max(startY, ev.clientY);
      Object.assign(rectEl.style, {
        left: x1 + "px", top: y1 + "px", width: (x2 - x1) + "px", height: (y2 - y1) + "px",
      });
      const hit = [];
      $$(".blk", container).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right >= x1 && r.left <= x2 && r.bottom >= y1 && r.top <= y2) {
          const b = findBlock(Number(el.dataset.blk));
          if (b) hit.push(b);
        }
      });
      // 조상·자손이 함께 잡히면 조상만 남긴다
      const top = hit.filter((b) => !hit.some((other) => other !== b
        && (function contains(list) {
          return (list || []).some((c) => c === b || contains(c.children));
        })(other.children)));
      selectedBlks = new Set(top);
      paintSelection();
    };
    const onUp = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      rectEl?.remove();
      if (dragging && selectedBlks.size) {
        const first = [...selectedBlks][0];
        const el = container.querySelector(`.blk[data-blk="${first.id}"]`);
        el?.setAttribute("tabindex", "-1");
        el?.focus();
      }
    };
    document.addEventListener("pointermove", onMove, { signal });
    document.addEventListener("pointerup", onUp, { signal });
    signal.addEventListener("abort", () => rectEl?.remove(), { once: true });
  });

  // 블록 사이 빈 공간 클릭: 그 자리에 빈 문단을 넣어 바로 입력할 수 있게 한다.
  // 콜아웃·표·이미지처럼 편집 영역이 블록 전체를 덮지 않는 블록 사이도 포함.
  let gapDownPos = null;
  container.addEventListener("pointerdown", (e) => {
    gapDownPos = [e.clientX, e.clientY];
  }, { passive: true });
  container.addEventListener("click", (e) => {
    if (e.pointerType === "touch") return; // 터치는 pointerup에서 처리 (중복 삽입 방지)
    if (gapDownPos && Math.hypot(e.clientX - gapDownPos[0], e.clientY - gapDownPos[1]) > 6) return;
    insertAtGap(e);
  });
  function insertAtGap(e) {
    if (readOnly) return;
    if (e.target.closest?.("[contenteditable], button, input, a, summary, textarea, select, iframe, video, audio")) return;
    const blkEl = innermostBlk(e.target);
    const listEl = blkEl ? blkEl.parentElement : container;
    if (!listEl) return;
    const siblings = [...listEl.children].filter((el) => el.classList?.contains("blk"));
    if (!siblings.length) return;
    const y = e.clientY;
    const rects = siblings.map((el) => el.getBoundingClientRect());
    let upperIdx = -1;
    rects.forEach((r, i) => { if (r.bottom <= y + 1) upperIdx = i; });
    // 블록 하단 마진 영역(타깃이 블록 껍데기 자체)은 블록 사이로 친다.
    // 블록 rect가 마진까지 포함해 인접 블록과 맞닿아 있기 때문.
    // 타깃이 아니라 좌표로 판정한다 (터치 타깃 보정으로 이웃 블록이 잡힐 수 있음).
    // 블록 하단 마진 영역은 블록 사이로 친다 (rect가 마진까지 포함해 맞닿음).
    const marginIdx = rects.findIndex((r) =>
      y > r.bottom - 15 && y <= r.bottom + 1 &&
      e.clientX >= r.left - 60 && e.clientX <= r.right + 20);
    if (marginIdx >= 0) {
      upperIdx = marginIdx;
    } else if (rects.some((r) => y > r.top + 1 && y < r.bottom - 1)) {
      return; // 블록 내부(패딩 등) 클릭은 삽입하지 않는다
    }
    const blockOf = (el) => el ? findBlock(Number(el.dataset.blk)) : null;
    const upper = blockOf(siblings[upperIdx]);
    const lower = blockOf(siblings[upperIdx + 1]);
    // 인접한 빈 문단이 있으면 새로 만들지 않고 거기에 포커스
    const emptyPara = [upper, lower].find((b) => b && b.type === "paragraph" && !b.raw.trim());
    if (emptyPara) { focusBlock(emptyPara, ""); return; }
    const nb = mkBlock("paragraph", "");
    if (upper) {
      insertBlockAfter(upper, nb, true);
    } else if (lower) {
      const list = findParentList(lower.id);
      list.splice(list.indexOf(lower), 0, nb);
      dirty = true;
      renderAll();
      focusBlock(nb, "");
    }
    notify();
  }

  function onKeydown(e, el, b, ed) {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.isComposing) {
      const k = e.key.toLowerCase();
      if (k === "b" || k === "i" || k === "u") {
        e.preventDefault();
        applyFormat(k === "b" ? "bold" : k === "i" ? "italic" : "underline");
        return;
      }
      if (k === "e") { e.preventDefault(); applyFormat("code"); return; }
      if (k === "k") { e.preventDefault(); applyFormat("link"); return; }
      if (e.shiftKey && k === "s") { e.preventDefault(); applyFormat("strikeThrough"); return; }
      if (k === "d") {
        e.preventDefault();
        const copies = parseBlocks(serializeBlock(b));
        const list = findParentList(b.id);
        list.splice(list.indexOf(b) + 1, 0, ...copies);
        dirty = true; renderAll(); notify();
        if (copies[0]) focusBlock(copies[0], null);
        return;
      }
      if (k === "enter") {
        e.preventDefault();
        const cb = el.querySelector("input[type=checkbox]");
        if (cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event("change")); }
        else {
          const det = el.querySelector("details.md-toggle");
          if (det) det.open = !det.open;
        }
        return;
      }
      if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const list = findParentList(b.id);
        const idx = list.indexOf(b);
        const swap = idx + (e.key === "ArrowDown" ? 1 : -1);
        if (swap < 0 || swap >= list.length) return;
        [list[idx], list[swap]] = [list[swap], list[idx]];
        dirty = true; renderAll(); notify();
        focusBlock(b, null);
        return;
      }
      if (k === "/") {
        e.preventDefault();
        const handle = el.querySelector(".blk-handle");
        if (handle) openBlockMenu(handle, b);
        return;
      }
      if ((e.altKey || e.shiftKey) && /^[0-9]$/.test(k)) {
        e.preventDefault();
        const kinds = { 0: "텍스트", 1: "제목 1", 2: "제목 2", 3: "제목 3", 4: "체크박스",
          5: "목록", 6: "번호 목록", 7: "토글", 8: "코드" };
        const label = kinds[k];
        if (label) {
          if (label === "코드") {
            replaceBlock(b, parseBlocks("```\n" + (blockPlainText(b) || "코드") + "\n```"), "");
          } else {
            const [, make] = CONVERT_KINDS.find(([l]) => l === label);
            replaceBlock(b, parseBlocks(make(blockPlainText(b).split("\n")[0] || "내용을 입력하세요")), "");
          }
          notify();
        }
        return;
      }
      if (k === "z" || k === "y") {
        e.preventDefault();
        undoRedo(k === "y" || e.shiftKey ? 1 : -1);
        return;
      }
    }
    if (e.key === "Escape" && !slashState && !inlineState) {
      e.preventDefault();
      ed.blur();
      selectBlock(b);
      container.querySelector(`.blk[data-blk="${b.id}"]`)?.setAttribute("tabindex", "-1");
      container.querySelector(`.blk[data-blk="${b.id}"]`)?.focus();
      return;
    }
    if (inlineState && inlineState.ed === ed) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (inlineState.items.length)
          inlineState.index = (inlineState.index + (e.key === "ArrowDown" ? 1 : -1)
            + inlineState.items.length) % inlineState.items.length;
        paintInline();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && inlineState.items.length) {
        e.preventDefault();
        pickInline();
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); closeInline(); return; }
    }
    if (slashState && slashState.blockId === b.id) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        moveSlashSelection(e.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickSlashCommand();
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); closeSlash(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      if (b.type === "list") { e.preventDefault(); listEnter(el, b, ed); return; }
      if (["heading", "paragraph", "quote"].includes(b.type)) {
        e.preventDefault();
        // 커서 위치에서 블록 분리 (뒤쪽 텍스트는 새 문단으로)
        const { before, after } = splitAtCaret(ed);
        el.dataset.edited = "1";
        if (b.type === "heading") b.raw = "#".repeat(b.level) + " " + before.trim();
        else if (b.type === "quote") b.raw = before.split("\n").map((l) => "> " + l).join("\n");
        else b.raw = before;
        markDirty(b);
        const para = mkBlock("paragraph", after);
        const list = findParentList(b.id);
        list.splice(list.indexOf(b) + 1, 0, para);
        dirty = true;
        renderAll();
        focusBlock(para, null);
        notify();
        return;
      }
    }
    if (e.key === "Tab" && b.type === "list") {
      e.preventDefault();
      const li = ed.closest(".blk-li");
      const idx = $$(".blk-li", el).indexOf(li);
      syncBlockFromDom(el);
      const items = b.raw.split("\n");
      if (items[idx] != null) {
        items[idx] = e.shiftKey ? items[idx].replace(/^ {1,2}/, "") : "  " + items[idx];
        b.raw = items.join("\n");
        markDirty(b);
        rerenderBlock(b);
        const newEl = container.querySelector(`.blk[data-blk="${b.id}"]`);
        activateEditable($$(".blk-li", newEl)[idx]?.querySelector("[contenteditable]"));
        notify();
      }
      return;
    }
    if (e.key === "Backspace" && !e.isComposing && caretAtStart(ed)) {
      if (ed.textContent.trim() === "" && b.type !== "list") {
        e.preventDefault();
        deleteBlock(b);
        return;
      }
      // 블록 맨 앞 백스페이스 → 이전 블록과 합치기
      if (["paragraph", "heading", "quote"].includes(b.type)) {
        const list = findParentList(b.id);
        const idx = list.indexOf(b);
        const prev = list[idx - 1];
        if (prev && ["paragraph", "heading", "quote", "list"].includes(prev.type)) {
          e.preventDefault();
          syncBlockFromDom(el);
          const text = blockPlainText(b);
          const joinAt = blockPlainText(prev).length;
          prev.raw = prev.raw.replace(/\s+$/, "") + text;
          markDirty(prev);
          list.splice(idx, 1);
          dirty = true;
          renderAll();
          focusBlockAtOffset(prev, joinAt);
          notify();
        }
      }
    }
  }

  function splitAtCaret(ed) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return { before: inlineToMd(ed), after: "" };
    const range = sel.getRangeAt(0);
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(ed);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const afterRange = document.createRange();
    afterRange.selectNodeContents(ed);
    afterRange.setStart(range.endContainer, range.endOffset);
    const wrap = (r) => {
      const div = document.createElement("div");
      div.appendChild(r.cloneContents());
      return inlineToMd(div);
    };
    return { before: wrap(beforeRange), after: wrap(afterRange) };
  }

  function caretAtStart(ed) {
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    const pre = document.createRange();
    pre.selectNodeContents(ed);
    pre.setEnd(range.startContainer, range.startOffset);
    return pre.toString().length === 0;
  }

  function focusBlockAtOffset(b, offset) {
    if (readOnly) return;
    const el = container.querySelector(`.blk[data-blk="${b.id}"]`);
    const eds = el ? $$("[contenteditable]", el) : [];
    const ed = eds[eds.length - 1];
    if (!ed) return;
    activateEditable(ed);
    const sel = window.getSelection();
    const range = document.createRange();
    let remaining = offset;
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    let node, placed = false;
    while ((node = walker.nextNode())) {
      if (remaining <= node.textContent.length) {
        range.setStart(node, remaining);
        placed = true;
        break;
      }
      remaining -= node.textContent.length;
    }
    if (!placed) { range.selectNodeContents(ed); range.collapse(false); }
    else range.collapse(true);
    sel.removeAllRanges(); sel.addRange(range);
  }

  function listEnter(el, b, ed) {
    const li = ed.closest(".blk-li");
    syncBlockFromDom(el);
    if (ed.textContent.trim() === "") {
      // 빈 항목에서 엔터 → 목록 종료, 문단으로
      const items = b.raw.split("\n").filter((l) => l.trim());
      const idx = $$(".blk-li", el).indexOf(li);
      const before = items.slice(0, idx);
      const after = items.slice(idx + 1);
      const newBlocks = [];
      if (before.length) newBlocks.push(mkBlock("list", before.join("\n")));
      const para = mkBlock("paragraph", "");
      newBlocks.push(para);
      if (after.length) newBlocks.push(mkBlock("list", after.join("\n")));
      replaceBlock(b, newBlocks, "");
      return;
    }
    const items = b.raw.split("\n");
    const idx = $$(".blk-li", el).indexOf(li);
    const indent = " ".repeat(Number(li.dataset.indent || 0));
    const marker = li.querySelector("input[type=checkbox]")
      ? "- [ ] " : nextMarker(li.dataset.marker || "-") + " ";
    items.splice(idx + 1, 0, indent + marker);
    b.raw = items.join("\n");
    markDirty(b);
    rerenderBlock(b);
    const newEl = container.querySelector(`.blk[data-blk="${b.id}"]`);
    const newLi = $$(".blk-li", newEl)[idx + 1];
    activateEditable(newLi?.querySelector("[contenteditable]"));
    notify();
  }

  // ---------- 마크다운 단축 입력 ----------
  function maybeShortcut(el, b, ed) {
    const text = ed.textContent;
    const rules = [
      [/^(#{1,4})\s(.*)$/, (m) => "#".repeat(m[1].length) + " " + m[2]],
      [/^- \[ \] (.*)$/, (m) => "- [ ] " + m[1]],
      [/^[-*] (.*)$/, (m) => "- " + m[1]],
      [/^1\. (.*)$/, (m) => "1. " + m[1]],
      [/^a\. (.*)$/, (m) => "a. " + m[1]],
      [/^i\. (.*)$/, (m) => "i. " + m[1]],
      [/^>> (.*)$/, (m) => `<toggle>\n${m[1]}\n\n내용을 입력하세요\n</toggle>`],
      [/^> (.*)$/, (m) => `<toggle>\n${m[1]}\n\n내용을 입력하세요\n</toggle>`],
      [/^" (.*)$/, (m) => "> " + m[1]],
    ];
    for (const [re, make] of rules) {
      const m = text.match(re);
      if (m) {
        const parsed = parseBlocks(make(m));
        if (parsed.length) { replaceBlock(b, parsed, m[m.length - 1] || ""); notify(); }
        return;
      }
    }
    if (text === "```") {
      replaceBlock(b, parseBlocks("```\n코드\n```"), "코드");
      notify();
      return;
    }
    if (text === "[]") {
      replaceBlock(b, parseBlocks("- [ ] 할 일"), "할 일");
      notify();
      return;
    }
    const inlineRules = [
      [/\*\*([^*]+)\*\*$/, (t) => `<strong>${esc(t)}</strong>`],
      [/(?<!\*)\*([^*]+)\*$/, (t) => `<em>${esc(t)}</em>`],
      [/`([^`]+)`$/, (t) => `<code>${esc(t)}</code>`],
      [/~~([^~]+)~~$/, (t) => `<del>${esc(t)}</del>`],
      [/(?<!~)~([^~]+)~$/, (t) => `<del>${esc(t)}</del>`],
    ];
    for (const [re, wrap] of inlineRules) {
      const m = text.match(re);
      if (m && m[1].trim()) {
        const before = text.slice(0, m.index);
        ed.innerHTML = esc(before) + wrap(m[1]) + " ";
        const range = document.createRange();
        range.selectNodeContents(ed);
        range.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges(); sel.addRange(range);
        el.dataset.edited = "1";
        markDirty(b);
        notify();
        return;
      }
    }
    if (text === "---") {
      const hr = mkBlock("hr", "---");
      const para = mkBlock("paragraph", "");
      replaceBlock(b, [hr, para], "");
      focusBlock(para, "");
      notify();
    }
  }

  // ---------- 슬래시 메뉴 ----------
  function maybeSlash(el, b, ed) {
    const text = ed.textContent;
    if (text.startsWith("/") && !text.includes(" ") && !text.includes("\n")) {
      openSlash(el, b, text.slice(1));
      return true;
    }
    if (slashState?.blockId === b.id) closeSlash();
    return false;
  }

  function openSlash(el, b, query) {
    let cmds = filterSlashCommands(query);
    if (!query) {
      // 최근 사용한 명령을 맨 위 그룹으로
      let recent = [];
      try { recent = JSON.parse(localStorage.getItem("kdj-slash-recent") || "[]"); } catch { /* 무시 */ }
      const recentCmds = recent.map((k) => SLASH_COMMANDS.find((c) => c.key === k)).filter(Boolean)
        .map((c) => ({ ...c, group: "최근 사용" }));
      if (recentCmds.length) cmds = [...recentCmds, ...cmds];
    }
    if (!slashMenu) {
      slashMenu = document.createElement("div");
      slashMenu.className = "slash-menu";
      document.body.appendChild(slashMenu);
    }
    slashState = { blockId: b.id, cmds, index: 0 };
    const rect = el.getBoundingClientRect();
    slashMenu.style.left = Math.min(rect.left, innerWidth - 280) + "px";
    slashMenu.style.top = (rect.bottom + window.scrollY + 4) + "px";
    paintSlash();
  }

  function paintSlash() {
    if (!slashMenu || !slashState) return;
    const { cmds, index } = slashState;
    let lastGroup = null;
    slashMenu.innerHTML = cmds.length
      ? cmds.map((c, i) => {
          const head = c.group !== lastGroup ? `<div class="slash-group">${esc(c.group || "")}</div>` : "";
          lastGroup = c.group;
          return head + `
        <button type="button" class="slash-item ${i === index ? "active" : ""}" data-i="${i}">
          <span class="slash-icon">${esc(c.icon || "T")}</span>
          <span class="slash-text"><span class="slash-label">${esc(c.label)}</span>
          <span class="slash-hint">${esc(c.hint)}</span></span>
        </button>`;
        }).join("")
      : '<div class="slash-empty">일치하는 서식이 없습니다</div>';
    slashMenu.querySelector(".slash-item.active")?.scrollIntoView({ block: "nearest" });
    $$(".slash-item", slashMenu).forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        slashState.index = Number(btn.dataset.i);
        pickSlashCommand();
      });
    });
  }

  function moveSlashSelection(delta) {
    if (!slashState?.cmds.length) return;
    slashState.index = (slashState.index + delta + slashState.cmds.length) % slashState.cmds.length;
    paintSlash();
  }

  async function pickSlashCommand() {
    const cmd = slashState?.cmds[slashState.index];
    const b = slashState && findBlock(slashState.blockId);
    closeSlash();
    if (!cmd || !b) return;
    try {
      const recent = JSON.parse(localStorage.getItem("kdj-slash-recent") || "[]")
        .filter((k) => k !== cmd.key);
      recent.unshift(cmd.key);
      localStorage.setItem("kdj-slash-recent", JSON.stringify(recent.slice(0, 5)));
    } catch { /* 무시 */ }
    if (cmd.action === "delete") { deleteBlock(b); return; }
    if (cmd.action === "duplicate") {
      const copies = parseBlocks(serializeBlock(b));
      const list = findParentList(b.id);
      list.splice(list.indexOf(b) + 1, 0, ...copies);
      dirty = true; renderAll(); notify();
      return;
    }
    if (cmd.action === "color" || cmd.action === "bg") {
      const text = blockPlainText(b);
      if (!text) return;
      const kind = cmd.action === "color" ? "color" : "background-color";
      replaceBlock(b, parseBlocks(`<span style="${kind}:${cmd.hex}">${text}</span>`), "");
      notify();
      return;
    }
    if (cmd.action === "sync-block") {
      const id = "sync-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const parsed = parseBlocks(`<sync-block id="${id}">\n동기화할 내용을 입력하세요\n</sync-block>`);
      replaceBlock(b, parsed, "동기화할 내용을 입력하세요");
      if (saveSyncBlock) saveSyncBlock(id, "동기화할 내용을 입력하세요").catch(() => {});
      notify();
      return;
    }
    if (cmd.action === "template-button") {
      const parsed = parseBlocks('<template-button label="템플릿">\n복사될 내용을 입력하세요\n</template-button>');
      replaceBlock(b, parsed, "복사될 내용을 입력하세요");
      notify();
      return;
    }
    if (cmd.action === "embed") {
      const url = await showPrompt(`임베드 URL (${EMBED_PROVIDERS.join("·")})`, "https://");
      if (!url || !/^https?:\/\//.test(url)) return;
      replaceBlock(b, parseBlocks(`<embed url="${url.replace(/"/g, "")}" />`), "");
      notify();
      return;
    }
    if (cmd.action === "audio") {
      pickMediaFiles("audio/*").then((files) => { if (files.length) insertMediaFiles(b, files); });
      return;
    }
    if (cmd.action === "bookmark") {
      const url = await showPrompt("북마크 URL", "https://");
      if (!url || !/^https?:\/\//.test(url)) return;
      const title = (await showPrompt("제목 (비우면 URL)", "")) || url;
      replaceBlock(b, parseBlocks(`<bookmark url="${url.replace(/"/g, "")}" title="${title.replace(/"/g, "")}" />`), "");
      notify();
      return;
    }
    if (cmd.action === "file") {
      pickMediaFiles("*/*").then((files) => { if (files.length) insertMediaFiles(b, files); });
      return;
    }
    if (cmd.action === "image" || cmd.action === "video") {
      const accept = cmd.action === "image"
        ? "image/*,.heic,.heif,.tif,.tiff,.bmp,.svg,.avif"
        : "video/*,.mkv,.avi,.wmv,.mov,.m4v,.3gp";
      pickMediaFiles(accept).then((files) => {
        if (files.length) insertMediaFiles(b, files);
      });
      return;
    }
    const parsed = parseBlocks(cmd.template);
    if (cmd.key === "hr") {
      const para = mkBlock("paragraph", "");
      replaceBlock(b, [...parsed, para], "");
      focusBlock(para, "");
    } else {
      replaceBlock(b, parsed, cmd.focusText || "");
    }
    notify();
  }

  function closeSlash() {
    slashState = null;
    slashMenu?.remove();
    slashMenu = null;
  }

  document.addEventListener("click", (e) => {
    if (slashMenu && !slashMenu.contains(e.target)) closeSlash();
    if (inlineMenu && !inlineMenu.contains(e.target)) closeInline();
  }, { signal });

  // ---------- 빈 영역 클릭 → 새 블록 (노션 방식) ----------
  container.addEventListener("click", (e) => {
    if (readOnly) return;
    // 드래그 선택 후의 click(공통 조상이 타깃)은 삽입·포커스로 선택을 접지 않는다
    if (multiSelectMode) return;
    if (gapDownPos && Math.hypot(e.clientX - gapDownPos[0], e.clientY - gapDownPos[1]) > 6) return;
    // 편집 요소·버튼·링크·체크박스·토글 제목 클릭은 기존 동작 유지
    if (e.target.closest("[contenteditable], button, input, a, summary, textarea, select")) return;
    const topEls = $$(":scope > .blk", container);
    if (!topEls.length) return;
    const blkEl = e.target.closest(".blk");
    if (blkEl && container.contains(blkEl)) {
      // 블록 내부 빈 공간(콜아웃 여백 등) → 그 블록의 마지막 편집 요소로 커서
      const eds = $$("[contenteditable]", blkEl);
      if (eds.length) { activateEditable(eds[eds.length - 1]); return; }
      // 편집 요소 없는 블록(구분선·잠금 등) → 아래에 새 블록
      const b = findBlock(Number(blkEl.dataset.blk));
      if (b) insertBlockAfter(b, mkBlock("paragraph", ""), true);
      return;
    }
    // 컨테이너 빈 영역: 클릭 위치 기준 가장 가까운 블록 사이에 삽입,
    // 마지막 블록 아래면 맨 끝에 추가
    let insertBefore = null;
    for (const el of topEls) {
      const r = el.getBoundingClientRect();
      if (e.clientY < r.top) { insertBefore = el; break; }
      if (e.clientY <= r.bottom) { insertBefore = el.nextElementSibling; break; }
    }
    const isEmptyPara = (b) => b && b.type === "paragraph" && !b.raw.trim();
    if (!insertBefore) {
      const last = blocks[blocks.length - 1];
      if (isEmptyPara(last)) { focusBlock(last, ""); return; }
      const para = mkBlock("paragraph", "");
      blocks.push(para);
      dirty = true;
      renderAll();
      focusBlock(para, "");
      notify();
      return;
    }
    const target = findBlock(Number(insertBefore.dataset.blk));
    if (!target) return;
    const list = findParentList(target.id);
    const idx = list.indexOf(target);
    if (isEmptyPara(list[idx - 1])) { focusBlock(list[idx - 1], ""); return; }
    if (isEmptyPara(target)) { focusBlock(target, ""); return; }
    const para = mkBlock("paragraph", "");
    list.splice(idx, 0, para);
    dirty = true;
    renderAll();
    focusBlock(para, "");
    notify();
  });

  function destroy() {
    lifecycle.abort();
    clearTimeout(historyTimer);
    clearTouchGuard();
    hideCustomCaret();
    clearSelOverlay();
    closeSlash();
    closeInline();
    closeBlockMenu();
    fmtBar?.remove();
    fmtBar = null;
  }

  renderAll();
  return { getBody, setBody, isDirty: () => dirty, destroy };
}
