// BlockNote 0.59 통합 아키텍처·지연 로딩·빌드 구조 회귀 검증
// 실행: node tests/editor_multi_select.test.mjs
import { readFileSync, existsSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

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
check("편집기 입력 중 외곽 포커스 테두리 제외",
  layoutCss.includes(":not(.bn-editor, .ProseMirror, [contenteditable=\"true\"]):focus-visible")
  && editorCss.includes("outline: none !important")
  && editorCss.includes("box-shadow: none !important"));
check("콜아웃 세로 배치 및 좌측 거터 여백 확보",
  editorCss.includes(".kdj-bn-root .kdj-callout")
  && editorCss.includes("display: block")
  && editorCss.includes("padding-inline-start: 56px")
  && editorCss.includes(".kdj-callout > .kdj-frame-bar.is-open"));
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
check("구 editor-src·vendor 번들 잔존 없음",
  !existsSync(new URL("../editor-src", import.meta.url))
  && !existsSync(new URL("../public/vendor/blocknote.js", import.meta.url))
  && !existsSync(new URL("../public/vendor/tiptap.js", import.meta.url)));

finish();
