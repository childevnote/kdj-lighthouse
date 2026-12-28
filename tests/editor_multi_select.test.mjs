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
check("구 editor-src·vendor 번들 잔존 없음",
  !existsSync(new URL("../editor-src", import.meta.url))
  && !existsSync(new URL("../public/vendor/blocknote.js", import.meta.url))
  && !existsSync(new URL("../public/vendor/tiptap.js", import.meta.url)));

finish();
