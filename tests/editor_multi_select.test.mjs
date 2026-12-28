// BlockNote 0.59 통합 아키텍처·지연 로딩·빌드 구조 회귀 검증
// 실행: node tests/editor_multi_select.test.mjs
import { readFileSync, existsSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";
import {
  sanitizeExportName,
  exportFilename,
  markdownToPlainText,
  buildExportContent,
} from "../public/js/note-export.js";
import {
  blocksToClipboardHtml,
  blocksToClipboardText,
} from "../public/js/editor-bn/clipboard.js";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const facade = read("../public/js/editor.js");
const mount = read("../public/js/editor-bn/mount.jsx");
const schema = read("../public/js/editor-bn/schema.jsx");
const menus = read("../public/js/editor-bn/menus.jsx");
const buildScript = read("../scripts/build.mjs");
const layoutCss = read("../public/styles/layout.css");
const editorCss = read("../public/styles/editor.css");
const lasso = read("../public/js/editor-bn/lasso.js");
const clipboardSrc = read("../public/js/editor-bn/clipboard.js");
const notesView = read("../public/js/views/notes.js");
const css = read("../public/style.css");

check("BlockNote 파사드 export 유지",
  facade.includes("export function createBlockEditor")
  && facade.includes("mdToBlocks")
  && facade.includes("blocksToMd")
  && facade.includes("ensureBlockNoteCss"));
check("BlockNote React 19 마운트·다크모드·한글 로케일",
  mount.includes("BlockNoteView")
  && mount.includes("dictionary: ko")
  && mount.includes("MutationObserver")
  && mount.includes("splitCells: true")
  && mount.includes("cellBackgroundColor: true")
  && mount.includes("headers: true"));
check("BlockNote 4종 제안 메뉴(/ · @ · [[ · :)",
  mount.includes('triggerCharacter="/"')
  && mount.includes('triggerCharacter="@"')
  && mount.includes('triggerCharacter="["')
  && mount.includes('triggerCharacter=":"')
  && mount.includes("hasDoubleBracketTrigger"));
check("커스텀 블록 전부 편집 가능 구현",
  ["CalloutSpec", "ColumnsSpec", "TabsSpec", "createSyncBlockSpec", "createTemplateButtonSpec",
    "MathBlockSpec", "MermaidBlockSpec", "BookmarkBlockSpec", "EmbedBlockSpec", "PdfBlockSpec", "TocBlockSpec", "KdjRawBlockSpec"]
    .every((s) => schema.includes(s)));
check("안전 링크 프로토콜 가드",
  menus.includes("VALID_LINK_URL_RE") && mount.includes("!VALID_LINK_URL_RE.test(href)"));
check("빌드 스크립트 lazy BlockNote CSS + JSX 설정",
  buildScript.includes("buildBlockNoteCss") && buildScript.includes("__BLOCKNOTE_CSS__") && buildScript.includes('jsx: "automatic"'));
check("KDJ BlockNote 테마 및 커스텀 블록 CSS",
  css.includes(".kdj-bn-root") && css.includes(".kdj-callout") && css.includes(".kdj-columns-slot")
  && css.includes(".kdj-tabs-slot") && css.includes(".kdj-math-preview"));
check("체크리스트 완료 시 취소선 없음 (BlockNote 기본값 덮기)",
  editorCss.includes('.kdj-bn-root .bn-block-content[data-content-type="checkListItem"][data-checked="true"] .bn-inline-content')
  && editorCss.includes("text-decoration: none")
  && !editorCss.includes("line-through"));
check("편집기 입력 중 외곽 포커스 테두리 제외",
  layoutCss.includes(":not(.bn-editor, .ProseMirror, [contenteditable=\"true\"]):focus-visible")
  && editorCss.includes("outline: none !important")
  && editorCss.includes("box-shadow: none !important"));
check("콜아웃 세로 배치 및 편집기 좌우 대칭 여백",
  editorCss.includes(".kdj-bn-root .kdj-callout")
  && editorCss.includes("display: block")
  && editorCss.includes("padding-inline: 12px") && !editorCss.includes("padding-inline-start: 56px")
  && editorCss.includes(".kdj-callout > .kdj-frame-bar.is-open"));
check("노트 상세 메타 필드 간격 (제목·본문 사이 넉넉히)",
  notesView.includes('class="note-meta-fields"')
  && css.includes(".note-meta-fields { display: flex; flex-direction: column; gap: var(--sp-4); margin-bottom: var(--sp-5); }"));
check("노션 방식 올가미 드래그 다중 블록 선택(layoutOnly 지원)",
  mount.includes("attachLassoSelection")
  && lasso.includes("getBlockBoxEl")
  && lasso.includes("getTopBlockEls")
  && lasso.includes(":scope > [data-node-view-wrapper] > [data-id]")
  && lasso.includes("kdj-bn-lasso-rect")
  && lasso.includes("kdj-bn-selected")
  && editorCss.includes(".kdj-bn-lasso-rect")
  && editorCss.includes(".kdj-bn-selected::after")
  && editorCss.includes(".kdj-bn-root.kdj-bn-has-selection .bn-side-menu")
  && editorCss.includes(".kdj-bn-root.kdj-bn-has-selection .kdj-callout:hover > .kdj-frame-bar:not(.is-open)"));
check("콜아웃 테두리 클릭 선택 및 드래그 위치 이동",
  lasso.includes("findCalloutBorderTarget")
  && lasso.includes("isInCalloutBorderBand")
  && lasso.includes("buildDragGhost")
  && lasso.includes("updateDropTarget")
  && lasso.includes("commitMove")
  && lasso.includes("editor.transact")
  && lasso.includes("kdj-bn-drag-ghost")
  && lasso.includes("kdj-bn-drop-indicator")
  && lasso.includes("is-border-hover")
  && editorCss.includes(".kdj-bn-drag-ghost")
  && editorCss.includes(".kdj-bn-drop-indicator")
  && editorCss.includes(".kdj-callout.is-border-hover")
  && editorCss.includes(".kdj-bn-dragging"));
check("콜아웃 중첩(콜아웃 내부·토글제목/일반토글 하위) 드롭 및 원본 보존",
  lasso.includes("resolveCalloutDrop")
  && lasso.includes("resolveChildrenDrop")
  && lasso.includes("getToggleParts")
  && lasso.includes("expandToggleId")
  && lasso.includes("shouldRestoreSrcEmpty")
  && lasso.includes("콜아웃 안에 넣기")
  && lasso.includes("토글 안에 넣기")
  && lasso.includes("const freshClones = blocks.map((b) => cloneBlockForInsert(b, false))")
  && editorCss.includes(".kdj-bn-drop-box")
  && editorCss.includes(".kdj-bn-drop-label")
  && editorCss.includes(".kdj-bn-drop-parent-ring")
  && editorCss.includes(".kdj-bn-root .kdj-callout .kdj-callout"));

// 노트 .md / .txt 내보내기 검증 (전 노트 8종 공통)
check("내보내기 파일명 정규화 및 admindoc 이름 생성",
  sanitizeExportName('업무/일지:2026*12?"28') === "업무_일지_2026_12_28"
  && exportFilename({ kind: "worklog", id: 1, title: "일일 업무", date: "2026-12-28", ext: "md" }) === "일일 업무.md"
  && exportFilename({ kind: "admindoc", id: 2, title: "", date: "2026-12-28", ext: "txt" }) === "2026-12-28-성능기록.txt");
const mdExportSample = buildExportContent({
  kind: "worklog",
  title: "일일 업무 일지",
  date: "2026-12-28",
  meta: { "종류": '["업무"]', custom_columns: { c1: "우선" } },
  columns: [{ id: "c1", label: "중요도" }],
  body: "<callout>\n## 261228(월)\n\n- [x] **일일점검**\n- [ ] [문서](https://example.com) 확인 <date start=\"2026-12-29\"/>\n</callout>",
  format: "md",
});
const txtExportSample = buildExportContent({
  kind: "worklog",
  title: "일일 업무 일지",
  date: "2026-12-28",
  meta: { "종류": '["업무"]', custom_columns: { c1: "우선" } },
  columns: [{ id: "c1", label: "중요도" }],
  body: "<callout>\n## 261228(월)\n\n- [x] **일일점검**\n- [ ] [문서](https://example.com) 확인 <date start=\"2026-12-29\"/>\n</callout>",
  format: "txt",
});
check("MD 내보내기는 원문 커스텀 태그와 메타를 보존",
  mdExportSample.startsWith("# 일일 업무 일지\n\n- 날짜: 2026-12-28\n- 종류: 업무\n- 중요도: 우선\n\n<callout>")
  && mdExportSample.includes("</callout>"));
check("TXT 내보내기는 커스텀 태그·마크다운 기호를 제거하고 본문을 유지",
  !txtExportSample.includes("<callout>")
  && !txtExportSample.includes("</callout>")
  && !txtExportSample.includes("**")
  && txtExportSample.includes("261228(월)")
  && txtExportSample.includes("[x] 일일점검")
  && txtExportSample.includes("문서 (https://example.com)")
  && txtExportSample.includes("@2026-12-29")
  && markdownToPlainText("```js\nconst a = 1;\n```") === "const a = 1;");
check("노트 상세 헤더 내보내기 드롭다운이 admindoc 포함 전 종류에 노출",
  notesView.includes('data-role="nt-export"')
  && notesView.includes('data-role="nt-export-md"')
  && notesView.includes('data-role="nt-export-txt"')
  && notesView.includes("buildExportContent")
  && notesView.includes("NON_META_ROLES"));

// 노션 ↔ KDJ 양방향 클립보드 검증
const sampleBlocks = [{
  id: "c1",
  type: "callout",
  props: { bg: "#dbeafe" },
  children: [
    { id: "p1", type: "paragraph", props: {}, content: [{ type: "text", text: "261228(월)", styles: { bold: true } }], children: [] },
    { id: "t1", type: "checkListItem", props: { checked: true }, content: [{ type: "link", href: "javascript:alert(1)", content: [{ type: "text", text: "악성링크", styles: {} }] }], children: [] },
    { id: "t2", type: "checkListItem", props: { checked: false }, content: [{ type: "text", text: "정상 항목", styles: {} }], children: [] },
    { id: "tg1", type: "heading", props: { level: 2, isToggleable: true }, content: [{ type: "text", text: "토글", styles: {} }], children: [
      { id: "p2", type: "paragraph", props: {}, content: [{ type: "text", text: "내부", styles: {} }], children: [] },
    ] },
  ],
}];
const clipHtml = blocksToClipboardHtml(sampleBlocks);
const clipPlain = blocksToClipboardText(sampleBlocks);
check("복사 HTML은 aside/to-do-list/details 형태 유지 및 위험 URL 차단",
  clipHtml.includes('<aside class="callout" data-kdj-callout="1" data-kdj-bg="#dbeafe"')
  && clipHtml.includes('<ul class="to-do-list">')
  && clipHtml.includes('<input type="checkbox" checked>')
  && clipHtml.includes('<details data-kdj-toggle="1" data-heading="h2" open>')
  && !clipHtml.includes("javascript:")
  && !clipHtml.includes("<callout>"));
check("복사 plain text에서 커스텀 태그(<callout>/<toggle>) 제거",
  !clipPlain.includes("<callout")
  && !clipPlain.includes("</callout>")
  && !clipPlain.includes("<toggle")
  && clipPlain.includes("261228(월)")
  && clipPlain.includes("- [ ] 정상 항목"));
check("pasteHandler 및 copy/cut/paste 리스너 연동",
  mount.includes("pasteHandler")
  && mount.includes("createKdjPasteHandler")
  && lasso.includes("writeBlocksToClipboard")
  && lasso.includes('addEventListener("copy", onCopy)')
  && lasso.includes('addEventListener("paste", onPaste, true)')
  && clipboardSrc.includes("notion-callout-block")
  && clipboardSrc.includes("parseClipboardHtmlToBlocks")
  && clipboardSrc.includes("isNotionIconOnlyElement"));

check("구 editor-src·vendor 번들 잔존 없음",
  !existsSync(new URL("../editor-src", import.meta.url))
  && !existsSync(new URL("../public/vendor/blocknote.js", import.meta.url))
  && !existsSync(new URL("../public/vendor/tiptap.js", import.meta.url)));

finish();
