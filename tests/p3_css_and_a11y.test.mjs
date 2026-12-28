// P3 검증: CSS 모듈화·토큰·레이어 순서·접근성·로그인 페이지·관리 문서 스켈레톤
import { existsSync, readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// 1. 모듈 CSS 구조 + 조립 정합성
const expectedPartials = [
  "public/styles/index.css",
  "public/styles/tokens.css",
  "public/styles/layout.css",
  "public/styles/components.css",
  "public/styles/calendar-modal.css",
  "public/styles/editor.css",
  "public/styles/responsive.css",
  "public/styles/overlays-motion.css",
  "public/styles/views-extended.css",
];
for (const p of expectedPartials) {
  check(`CSS 모듈 존재: ${p}`, existsSync(new URL("../" + p, import.meta.url)));
}

const css = read("public/style.css");
check("style.css는 public/styles/index.css에서 자동 생성",
  css.startsWith("/* AUTO-GENERATED from public/styles/index.css"));
check("이중 세미콜론(;;) 오타 제거", !css.includes("antialiased;;"));
check("전역 *:hover 스크롤바 제거(컨테이너 타깃팅)",
  !css.includes("*:hover { scrollbar-color:") && !css.includes("*:hover::-webkit-scrollbar-thumb"));
check("prefers-reduced-motion 인프라 펄스 예외 제거(전면 차단)",
  !css.includes("*:not(.infra-status-pulse)")
  && css.includes("@media (prefers-reduced-motion: reduce) {\n  *, *::before, *::after {"));

// 2. z-index 레이어 토큰 및 순서 검증
const zVal = (name) => {
  const m = css.match(new RegExp(`--z-${name}:\\s*(\\d+)\\s*;`));
  return m ? Number(m[1]) : NaN;
};
const zSticky = zVal("sticky");
const zNav = zVal("nav");
const zSearch = zVal("search");
const zModal = zVal("modal");
const zPopover = zVal("popover");
const zDialog = zVal("dialog");
const zTooltip = zVal("tooltip");
const zEditor = zVal("editor-menu");
const zTop = zVal("overlay-top");
check("z-index 레이어 순서 보장(sticky < nav < search < modal < popover < dialog < tooltip < editor < top)",
  zSticky < zNav && zNav < zSearch && zSearch < zModal && zModal < zPopover
  && zPopover < zDialog && zDialog < zTooltip && zTooltip < zEditor && zEditor < zTop,
  JSON.stringify({ zSticky, zNav, zSearch, zModal, zPopover, zDialog, zTooltip, zEditor, zTop }));
check(".tooltip / .modal-backdrop / .csel-panel이 토큰 사용",
  css.includes("z-index: var(--z-tooltip)")
  && css.includes("z-index: var(--z-modal)")
  && css.includes("z-index: var(--z-popover)"));
check("다크모드 대비 토큰(--infra-auto, --target-line, --warn-fill)",
  css.includes("--infra-auto:") && css.includes("--target-line:") && css.includes("--warn-fill:"));

// 3. PAGER_CSS 이관 (core.js 런타임 주입 제거 + CSS 모바일 40px 터치 타깃)
const core = read("public/js/core.js");
check("core.js에서 런타임 PAGER_CSS 주입 제거",
  !core.includes("PAGER_CSS") && !core.includes("ensurePagerCss"));
check("style.css에 .pager 스타일 이관 및 --muted-foreground 대비 수정",
  css.includes(".pager button:hover:not(:disabled) { border-color: var(--muted-foreground); }")
  && css.includes(".pager .pager-gap { color: var(--muted-foreground);")
  && css.includes("@media (max-width: 640px) { .pager button { min-width: 40px; height: 40px;"));

// 4. 접근성 (단일 h1, 키보드 role=button, 포커스 링, 모달 트랩/복원/ARIA)
const html = read("public/index.html");
const appJs = read("public/app.js");
const uiJs = read("public/js/ui.js");
const calJs = read("public/js/views/calendar.js");
check("index.html 톱바 단일 h1 준수(page-title span 전환)",
  !html.includes("<h1 ") && !html.includes("<h1>")
  && html.includes('<span id="page-title" class="page-title">홈</span>'));
const roleButtons = html.match(/<[^>]+role="button"[^>]*>/g) || [];
check("index.html 모든 role=button에 tabindex=0 부여",
  roleButtons.length >= 4 && roleButtons.every((tag) => tag.includes('tabindex="0"')));
check("app.js 키보드 Enter/Space 위임([data-home], #crumb-mid)",
  appJs.includes("onActivateKey") && appJs.includes('e.key === "Enter" || e.key === " "'));
check("CSS 키보드 :focus-visible 포커스 링 규칙",
  css.includes(':is(button, a, [role="button"], [tabindex="0"]):not(.bn-editor, .ProseMirror, [contenteditable="true"]):focus-visible'));
check("모든 모달 aria-labelledby + Tab 포커스 트랩 + 닫힘 시 포커스 복원",
  uiJs.includes('aria-labelledby="gm-title"')
  && uiJs.includes('aria-labelledby="im-title"')
  && uiJs.includes('aria-labelledby="dlg-title"')
  && calJs.includes('aria-labelledby="ev-modal-title"')
  && uiJs.includes("saveModalFocus(")
  && uiJs.includes("restoreModalFocus(")
  && uiJs.includes('e.key === "Tab"')
  && uiJs.includes('$("#im-x")?.focus()'));

// 5. 로그인 페이지 규칙 준수 & 관리 docs 탭 스켈레톤 정합성
const staticAssets = read("src/worker/lib/static_assets.js");
check("LOGIN_PAGE 원색 빨강(#dc2626)·원문 err.message 제거 및 aria-label 추가",
  !staticAssets.includes("#dc2626")
  && !staticAssets.includes("msg.textContent=err.message")
  && staticAssets.includes('aria-label="설정 코드"')
  && staticAssets.includes("friendlyAuthError"));
check("관리 성능 탭 스켈레톤이 4카드+측정 기록 배치와 일치",
  uiJs.includes('if (adminTab === "docs")')
  && uiJs.includes('class="perf-cards"')
  && !uiJs.includes("admin-docs-head"));

finish();
