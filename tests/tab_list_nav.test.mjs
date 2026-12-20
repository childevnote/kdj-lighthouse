// 탭·상세 이동 규칙 회귀 검증 (2026-12-20)
// 탭 전환 = 항상 목록부터, 상세 「목록」 = 그 탭 목록으로 replace
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const app = read("public/app.js");
const core = read("public/js/core.js");
const notes = read("public/js/views/notes.js");
const records = read("public/js/views/records.js");
const ui = read("public/js/ui.js");
const assets = read("public/js/views/assets.js");
const rules = read("UI_RULES.md");

// 탭 전환 경로는 goToTabView 하나로, 상세 열기만 showView
check("goToTab 브릿지 등록", core.includes("goToTabView") && app.includes("goToTab: goToView"));
check("goToView가 대상 탭 상세를 목록으로 초기화",
  app.includes('st.mode = "list"; st.selectedId = null;')
  && app.includes('if (view === "stocks" || view === "reports")'));
check("묵상/CV seg 토글은 goToTabView", notes.includes("goToTabView(NOTE_CONFIG[b.dataset.kindSwitch].view)"));
check("주식 하위 탭은 goToTabView", ui.includes("goToTabView(b.dataset.stockTab)"));
check("자산 주식 링크는 goToTabView", assets.includes('goToTabView("stocks")'));
check("하단 네브·사이드바는 goToView",
  (app.match(/goToView\(/g) || []).length >= 5);
check("상세 열기는 상태 세팅 후 showView 유지",
  notes.includes("await showView(NOTE_CONFIG[kind].view)"));

// 상세 「목록」은 history.back이 아니라 그 탭 목록으로 replace
check("노트 목록 버튼 history.back 금지", !notes.includes("history.back()"));
check("리포트 목록 버튼 history.back 금지", !records.includes("history.back()"));
check("노트 목록 복귀는 자기 탭 경로 replace",
  notes.includes("navigateTo(ROUTES[cfg.view], { replace: true });"));
check("리포트 목록 복귀 replace",
  (records.match(/navigateTo\("\/reports", \{ replace: true \}\)/g) || []).length === 2);

// 규칙 문서 명시
check("UI_RULES 탭·상세 규칙", rules.includes("탭·상세 이동 규칙"));

finish();
