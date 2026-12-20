// 커스텀 셀렉트 전 화면 적용 + 월 예산 DB 관리 회귀 체크
// 실행: node tests/custom_select.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const ui = read("../public/js/ui.js");
const app = read("../public/app.js");
const css = read("../public/style.css");
const expenses = read("../public/js/views/expenses.js");
const core = read("../public/js/core.js");

// 커스텀 셀렉트: 전역 초기화 + 동적 추가 자동 적용
check("initCustomSelects export", ui.includes("export function initCustomSelects"));
check("app 초기화에서 호출", app.includes("initCustomSelects();"));
check("동적 select 자동 적용 (MutationObserver)",
  ui.includes("MutationObserver") && ui.includes('querySelectorAll?.("select")'));
check("원본 select 유지 (값/이벤트 호환)", ui.includes("csel-native") && ui.includes('dispatchEvent(new Event("change"'));
check("키보드 ↑↓/엔터/Esc", ["ArrowDown", "ArrowUp", "Enter", "Escape"].every((k) => ui.includes(k)));
check("프로그램 값 변경 라벨 동기화", ui.includes('["value", "selectedIndex"]'));
check("셀렉트 CSS (버튼/패널/선택 상태)",
  [".csel-btn", ".csel-panel", ".csel-item.selected", ".csel.open .csel-chev"].every((c) => css.includes(c)));

// 월 예산: 하드코딩 제거, DB settings 정본, 수정 UI
check("예산 하드코딩 없음", !expenses.includes("DEFAULT_MONTH_BUDGET"));
check("예산 settings에서 읽기", expenses.includes("settings.month_budget"));
check("예산 수정 UI", expenses.includes("exp-budget-edit") && expenses.includes("/api/settings/month_budget"));
check("예산 미설정 표시", expenses.includes("미설정"));

// 커스텀 날짜/시간 피커
check("시간/날짜 피커 교체", ui.includes("enhancePicker") &&
  ui.includes('input[type="time"]') && ui.includes('input[type="date"]') && ui.includes('input[type="datetime-local"]'));
check("피커 오전/오후·5분 단위·직접 입력", ui.includes("오전") && ui.includes("mi += 5") && ui.includes("cpick-direct"));
check("피커 CSS", [".cpick-panel", ".cpick-cell.selected", ".cpick-day.selected", ".cpick-seg"].every((c) => css.includes(c)));

// 쓰기 로딩 표시
check("apiWrite 로딩 표시 (진행 바+버튼+모달 dim)", core.includes("write-progress") && core.includes("btn-loading") && core.includes("modal-busy"));
check("로딩 CSS", ["#write-progress", ".btn-loading", ".modal-busy"].every((c) => css.includes(c)));

finish();
