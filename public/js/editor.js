// 노트 편집기 진입점 (BlockNote 0.59 + React 19 어댑터)
// 노트 상세 진입 시 동적 import되며, 목록 진입 시 프리페치된다.
// BlockNote 전용 CSS는 최초 로드 시 1회만 동적으로 주입한다.
import { mountBlockNote } from "./editor-bn/mount.jsx";
import { mdToBlocks, blocksToMd, parseInline, serializeInline } from "./editor-bn/convert.js";
import {
  parseBlocks,
  joinBlocks,
  SLASH_COMMANDS,
  SLASH_ACTIONS,
  filterSlashCommands,
} from "./editor/parse.js";

export {
  parseBlocks,
  joinBlocks,
  SLASH_COMMANDS,
  SLASH_ACTIONS,
  filterSlashCommands,
  mdToBlocks,
  blocksToMd,
  parseInline,
  serializeInline,
};

let cssLoaded = false;
function ensureBlockNoteCss() {
  if (cssLoaded || typeof document === "undefined") return;
  const href = typeof __BLOCKNOTE_CSS__ === "string" ? __BLOCKNOTE_CSS__ : "";
  if (!href) return;
  if (document.querySelector(`link[data-kdj-bn-css]`)) {
    cssLoaded = true;
    return;
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.kdjBnCss = "1";
  document.head.appendChild(link);
  cssLoaded = true;
}

export function createBlockEditor(container, initialBody, opts = {}) {
  ensureBlockNoteCss();
  return mountBlockNote(container, initialBody, opts);
}
