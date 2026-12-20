// iOS 포커스 확대 방지 검증: 모바일 입력 요소 글자 16px 이상 (UI_RULES)
// 실행: node tests/ios_input_zoom.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const css = read("public/style.css");

// 마지막 모바일 블록(iOS 확대 방지)이 파일 끝에 있어 앞 규칙을 덮는지
const zoomBlock = css.slice(css.lastIndexOf("iOS 포커스 확대 방지"));
check("CSS: 모바일 입력 요소 일괄 16px 규칙",
  zoomBlock.includes('@media (max-width: 768px)') &&
  zoomBlock.includes('input:not([type="checkbox"]):not([type="radio"])') &&
  zoomBlock.includes('textarea, select, [contenteditable] { font-size: 16px; }'));
check("CSS: 구체 선택자(필드 textarea·코드/수식 블록·작은 제목·탭 제목)도 16px",
  zoomBlock.includes(".field textarea, .blk-code-langsel,") &&
  zoomBlock.includes(".md-code.blk-editable, .md-code code, .blk-math-src,") &&
  zoomBlock.includes("h5.md-h, h6.md-h, .md-tab-title.blk-editable { font-size: 16px; }"));
check("CSS: 편집기 본문(.md-body) 모바일 16px",
  zoomBlock.includes(".md-body { font-size: 16px; }"));
check("viewport 확대 금지 속성으로 막지 않음",
  !/maximum-scale|user-scalable/.test(read("public/index.html")));
check("UI_RULES에 iOS 확대 방지 규칙 명시",
  read("UI_RULES.md").includes("iOS Safari가 포커스 시 화면을 확대"));

// 입력 중 하단 네비바 숨김
const app = read("public/app.js");
check("app.js: 포커스+visualViewport로 kb-open 토글",
  app.includes('classList.toggle("kb-open"') &&
  app.includes("visualViewport") &&
  app.includes('[contenteditable="true"]'));
check("CSS: kb-open이면 모바일 하단 네비바 내림",
  css.includes("body.kb-open .sidebar { transform: translateY(110%); pointer-events: none; }"));
check("UI_RULES에 입력 중 네비 숨김 규칙 명시",
  read("UI_RULES.md").includes("하단 네비바를 숨긴다"));

finish();
