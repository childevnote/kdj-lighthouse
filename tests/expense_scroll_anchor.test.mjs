// 지출 수정 후 스크롤 위치 유지 정적 검증
// 실행: node tests/expense_scroll_anchor.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const exp = readFileSync(new URL("../public/js/views/expenses.js", import.meta.url), "utf8");
const rules = readFileSync(new URL("../UI_RULES.md", import.meta.url), "utf8");

// 목록 행 클릭 시 그 행의 화면상 위치를 앵커로 잡는다.
check("행 클릭 시 앵커 행 전달", exp.includes("openExpenseEditor(item, row)"));
check("행 top·스크롤 위치 캡처",
  exp.includes("top: row ? row.getBoundingClientRect().top : null") &&
  exp.includes("scrollY: effectiveScrollY()"));
// 모달 스크롤 잠금 중에는 body top이 원래 위치다.
check("잠금 중 원래 위치 읽기", exp.includes("parseFloat(document.body.style.top)"));
check("잠금 중 복원 위치를 body top에 반영",
  exp.includes("document.body.style.top = `-${targetY}px`"));
check("잠금 해제 후 window 스크롤 복원", exp.includes("window.scrollTo(0, targetY)"));

// 스켈레톤 교체 중 문서 높이 유지로 스크롤 잘림 방지.
check("렌더 중 기존 높이 유지",
  exp.includes("el.style.minHeight = `${el.offsetHeight}px`"));
check("렌더 후 높이 유지 해제·앵커 복원",
  exp.includes('el.style.minHeight = "";\n    restoreExpenseScrollAnchor(scrollAnchor, el);'));

// 결제일시 변경으로 순서·페이지가 바뀌어도 수정 행 페이지로 따라간다.
check("수정 행 페이지 추적",
  exp.includes("expensePage = Math.floor(idx / PAGE_SIZE) + 1;"));

// 낙관적 렌더 뒤 서버 재조회 렌더까지 앵커를 유지하고, 끝나면 정리한다.
check("수정 저장 시 앵커 활성화",
  exp.includes("expenseScrollAnchor = isNew ? null : scrollAnchor;"));
check("서버 재조회 후 앵커 정리",
  exp.includes("await renderExpensesAndSettleAnchor(scrollAnchor); // 서버 값으로 목록·통계 즉시 재조회"));
check("삭제도 같은 앵커 사용",
  exp.includes("expenseScrollAnchor = scrollAnchor;\n      renderExpenses();"));
// 수동 탐색(검색·월·페이지)에서는 앵커가 화면을 끌어당기지 않는다.
check("수동 탐색 시 앵커 해제",
  (exp.match(/expenseScrollAnchor = null;/g) || []).length >= 4);

check("UI 규칙 문서화", rules.includes("수정하던 행의 화면상 위치(스크롤)를 그대로 유지"));

finish();
