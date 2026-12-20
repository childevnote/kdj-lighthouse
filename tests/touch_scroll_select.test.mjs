// 모바일 편집기 드래그 텍스트 선택 차단 회귀 체크
// iOS Safari는 contenteditable 안에서 user-select:none을 무시하므로,
// 모바일에서는 기본 읽기 전용(contenteditable=false)으로 렌더하고
// 짧은 탭으로 닿은 블록 하나만 true로 여는 구조가 정본이다.
// 실행: node tests/touch_scroll_select.test.mjs
import { readFileSync } from 'node:fs';
import { createChecker } from './helpers/test_env.mjs';

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const editor = read('../public/js/editor.js');
const css = read('../public/style.css');
const app = read('../public/app.js');
const sw = read('../public/sw.js');

// 구조: 모바일 렌더는 전부 contenteditable=false, PC만 true
check('editableAttr가 coarse에서 false',
  editor.includes('const editableAttr = () => (coarsePointer() ? "false" : "true");'));
check('모든 편집 템플릿이 editableAttr 사용',
  (editor.match(/contenteditable="\$\{editableAttr\(\)\}"/g) || []).length >= 9 &&
  !editor.includes('contenteditable="true"'));
// 탭한 블록 하나만 열고, 이전 블록은 닫는다
check('activateEditable 단일 활성',
  editor.includes('if (activeEditable && activeEditable !== ed) deactivateEditable(activeEditable);') &&
  editor.includes('ed.contentEditable = "true";'));
check('deactivateEditable 읽기 전용 복귀',
  editor.includes('ed.contentEditable = "false";'));
// 스크롤·길게 누름·포커스 이탈 시 닫힘
check('스크롤 이동 시 편집 닫기',
  editor.includes('Math.hypot(e.clientX - g.x, e.clientY - g.y) > 10') &&
  editor.includes('deactivateEditable(); // 스크롤은 스크롤만'));
check('길게 누름 시 편집 닫기 (400ms)',
  editor.includes('}, 400);') && editor.includes('performance.now() - g.t > 500'));
check('포커스 이탈 시 읽기 전용 복귀',
  editor.includes('container.addEventListener("focusout"'));
// 선택 시작 자체 차단 + 최후 가드
check('selectstart·contextmenu 차단',
  editor.includes('container.addEventListener("selectstart"') &&
  editor.includes('container.addEventListener("contextmenu"'));
check('selectionchange 범위 접기',
  editor.includes('sel.collapse(sel.anchorNode, sel.anchorOffset)') &&
  editor.includes('coarsePointer()'));
// 탭 커서 배치, 직접 focus는 activateEditable 경유 (원문 textarea 제외)
check('탭 지점 커서 배치', editor.includes('document.caretRangeFromPoint'));
check('편집 요소 직접 focus 없음',
  !/querySelector\("\[contenteditable\]"\)\?\.focus\(\)/.test(editor) &&
  (editor.match(/activateEditable\(/g) || []).length >= 6);
// CSS 보조: 터치 기기에서만 선택 끔 (PC 마우스 선택 유지)
check('coarse 포인터 전용 CSS', css.includes('@media (pointer: coarse)'));
check('편집기 user-select none',
  css.includes('.block-editor .blk-editable {') &&
  css.includes('-webkit-user-select: none;') &&
  css.includes('-webkit-touch-callout: none;'));
check('편집 영역 touch-action pan-y',
  css.includes('.block-editor .blk-editable { touch-action: pan-y; }'));
check('편집기 안 입력칸은 선택 유지',
  css.includes('.block-editor input, .block-editor textarea'));
// 배포 후 옛 JS 잔류 방지: SW 교체 시 새로고침
check('SW 업데이트 시 새로고침',
  app.includes('navigator.serviceWorker.addEventListener("controllerchange"') &&
  sw.includes('kdj-static-v3'));

check("표 툴바는 편집 중인 표에서만 (coarse CSS)",
  css.includes('.blk.blk-active:has(.blk-editing) .blk-table-tools'));
check('스크롤 시 활성 블록 해제', editor.includes('setActiveBlk(null); // 표 툴바'));
finish();

check("표 툴바는 편집 중인 표에서만 (coarse CSS)",
  css.includes(".blk.blk-active:has(.blk-editing) .blk-table-tools"));
check("스크롤·pointercancel 시 활성 블록 해제",
  editor.includes("setActiveBlk(null); // 표 툴바"));
