// PC 편집기 다중 블록 드래그 텍스트 선택 회귀 체크
// 블록마다 contenteditable이 따로라 네이티브 선택은 한 블록에 갇힌다.
// 마우스 드래그가 다른 블록으로 넘어가면 전 블록을 잠시 읽기 전용으로
// 바꿔 선택을 잇는 구조가 정본이다. 모바일(터치) 차단은 기존 가드 유지.
// 실행: node tests/editor_multi_select.test.mjs
import { readFileSync } from 'node:fs';
import { createChecker } from './helpers/test_env.mjs';

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const editor = read('../public/js/editor.js');
const css = read('../public/style.css');

// 진입: 드래그가 다른 블록으로 넘어갈 때만 전 블록 읽기 전용 전환
check('다중 선택 모드 진입 시 전 블록 false',
  editor.includes('function enterMultiSelect()') &&
  editor.includes('$$(".blk-editable", container).forEach((ed) => { ed.contentEditable = "false"; });'));
check('블록 경계 교차 판정',
  editor.includes('const crossed = (caretEd && caretEd !== d.ed)') &&
  editor.includes('enterMultiSelect(); // 이후 확장은 네이티브 드래그가 이어간다'));
// 마우스 전용: 터치 경로는 건드리지 않음 (모바일 스크롤 선택 차단 유지)
check('마우스 포인터에서만 시작',
  editor.includes('if (e.pointerType !== "mouse" || e.button !== 0 || coarsePointer()) return;'));
check('모바일 가드 유지',
  editor.includes('container.addEventListener("selectstart"') &&
  editor.includes('sel.collapse(sel.anchorNode, sel.anchorOffset)'));
// 복귀: 다시 클릭·편집기 밖 클릭·선택 접힘·렌더 교체 시 편집 가능
check('복귀 시 전 블록 true',
  editor.includes('function exitMultiSelect()') &&
  editor.includes('$$(".blk-editable", container).forEach((ed) => { ed.contentEditable = "true"; });'));
check('렌더 교체 시 모드 해제',
  editor.includes('multiSelectMode = false; // DOM 교체로 선택이 사라지므로 다중 선택 모드 해제'));
// 복사: 선택 범위 전체 평문 보장
check('다중 블록 복사 핸들러',
  editor.includes('document.addEventListener("copy"') &&
  editor.includes('e.clipboardData?.setData("text/plain", text);'));
// 서식 툴바·서식 적용은 다중 블록 선택에서 차단
check('서식 툴바 숨김',
  editor.includes('if (multiSelectMode || !sel.rangeCount || sel.isCollapsed'));
check('서식 적용 가드',
  (editor.match(/if \(multiSelectMode\) return;/g) || []).length >= 2);
check('드래그 후 click이 선택을 접지 않음',
  editor.includes('if (multiSelectMode) return;\n    if (gapDownPos'));
// Shift+클릭 확장, Ctrl+A 전체 선택
check('Shift+클릭 확장', editor.includes('sel.setBaseAndExtent(sel.anchorNode, sel.anchorOffset,'));
check('Ctrl+A 전체 선택', editor.includes('range.selectNodeContents(container);'));
// CSS: 선택 중 user-select text + 핸들 숨김
check('다중 선택 CSS',
  css.includes('.block-editor.blk-multi-select .blk-editable') &&
  css.includes('.block-editor.blk-multi-select .blk-handle'));
// 하이라이트: 네이티브 선택 끄고 블록 모양 오버레이 (콜아웃 둥근 박스, 여백 제외)
check('선택 오버레이',
  editor.includes('function paintSelOverlay()') &&
  editor.includes('main.querySelector(":scope > .md-callout")') &&
  editor.includes('editablesCovered(main)'));
check('네이티브 선택 하이라이트 끔',
  css.includes('.block-editor.blk-multi-select ::selection { background: transparent; }') &&
  css.includes('.blk-sel-overlay') && css.includes('.blk-sel-rect'));
// 편집기 바깥 여백에서 드래그 시작 → 본문 선택
check('바깥 여백 드래그 시작',
  editor.includes('const main = container.closest("main");') &&
  editor.includes('anchor = caretAt(startX, startY);') &&
  editor.includes('applyExtent(ev.clientX, ev.clientY);'));
// 선택 해제 전이: 안 클릭·밖 클릭·ESC·방향키 모두 명시적 해제 + 편집 복귀
check('편집기 안 클릭 시 선택 해제',
  editor.includes('window.getSelection()?.removeAllRanges();\n      exitMultiSelect();'));
check('편집기 밖 클릭 시 선택 해제',
  editor.includes('!container.contains(e.target)) {\n      window.getSelection()?.removeAllRanges();'));
// 두꺼운 커스텀 캐럿 + 활성 줄 배경 없음
check('커스텀 캐럿',
  editor.includes('function paintCustomCaret()') &&
  css.includes('.blk-caret {') && css.includes('width: 2.5px') &&
  css.includes('.block-editor.blk-custom-caret .blk-editable { caret-color: transparent; }'));
check('활성 줄 배경 없음',
  !css.includes('.blk-editable:focus { background:'));
check('ESC·방향키 선택 해제',
  editor.includes('sel.removeAllRanges();\n      exitMultiSelect();') &&
  editor.includes('"ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"'));
finish();
