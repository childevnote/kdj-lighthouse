// 오버레이 배경 스크롤 잠금 회귀 체크
// 실행: node tests/scroll_lock.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const ui = read("../public/js/ui.js");
const css = read("../public/style.css");
const cal = read("../public/js/views/calendar.js");

// 잠금 대상: 모든 오버레이 종류
check("오버레이 셀렉터 (모달/피커/메뉴/검색)",
  [".modal-backdrop:not(.hidden)", ".csel-panel", ".slash-menu", ".search-results:not(.hidden)"]
    .every((s) => ui.includes(s)));
check("일정 모달도 같은 backdrop 클래스 사용", cal.includes('wrap.className = "modal-backdrop hidden"'));

// iOS 대응: position fixed + 위치 복원
check("position:fixed 잠금 + top 음수 오프셋",
  ui.includes('b.position = "fixed"') && ui.includes("b.top = `-${scrollLockY}px`"));
check("닫을 때 스크롤 위치 복원", ui.includes("window.scrollTo(0, y)"));
check("스크롤바 너비 패딩 보정 (PC 레이아웃 흔들림 방지)",
  ui.includes("innerWidth - document.documentElement.clientWidth") && ui.includes("paddingRight"));

// 중첩: 전부 닫힐 때만 해제 (열린 오버레이 존재 여부로 판정)
check("중첩 해제 조건 (오버레이 없을 때만)",
  ui.includes("else if (!open && scrollLockY !== null)"));
check("DOM 변화 감지 자동 동기화", ui.includes("new MutationObserver(syncScrollLock)"));
check("전역 초기화에서 시작", ui.includes("initScrollLock();"));

// CSS: 잠금 + 내부 오버스크롤 전파 차단
check("body.scroll-locked CSS", css.includes("body.scroll-locked { overflow: hidden;"));
check("오버레이 내부 overscroll contain",
  css.includes(".modal, .csel-panel, .slash-menu, .search-results, .detail-list") &&
  css.includes("overscroll-behavior: contain"));

finish();
