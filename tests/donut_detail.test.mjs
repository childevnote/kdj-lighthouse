// 지출 도넛 클릭 상세 팝업 정적 검증
// 실행: node tests/donut_detail.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const ui = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
const exp = readFileSync(new URL("../public/js/views/expenses.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");

// 도넛 조각·범례 클릭 식별 속성
check("donutChart clickKey 옵션", ui.includes("clickKey"));
check("조각/범례 data-donut-click·label", ui.includes("data-donut-click") && ui.includes("data-donut-label"));
check("범례 키보드 접근(role/tabindex)", ui.includes('role="button" tabindex="0"'));

// 정보 팝업 모달: 딤 배경, 바깥 클릭/ESC, 닫기는 ✕ 하나만
check("openInfoModal 존재", ui.includes("export function openInfoModal"));
check("info-modal 딤 배경 재사용", ui.includes('wrap.className = "modal-backdrop hidden"'));
check("바깥 클릭 닫기", ui.includes("if (e.target === wrap) closeInfoModal()"));
check("ESC 닫기", ui.includes('e.key === "Escape"') && ui.includes("closeInfoModal"));
check("닫기는 ✕ 하나만 (하단 닫기 버튼 없음)", ui.includes('id="im-x"') && !ui.includes('id="im-close"'));

// 지출 화면 연결
check("유형별 도넛 clickKey=category", exp.includes('clickKey: "category"'));
check("결제수단별 도넛 clickKey=method", exp.includes('clickKey: "method"'));
check("결제수단 종류에 토스카드 포함", exp.includes('"토스카드": "pink"'));
check("금액 큰 순 정렬", exp.includes(".sort((a, b) => basis(b) - basis(a))"));
check("현재 달 rows 기준 필터", exp.includes("const list = rows"));
check("합계·비중·건수 헤더", exp.includes("비중 ${pct}%") && exp.includes("${list.length}건"));
check("행 클릭 시 수정 모달", exp.includes("closeInfoModal(); openExpenseEditor(item)"));

// 스타일
check("범례 클릭 hover", css.includes(".legend-row[data-donut-click]:hover"));
check("상세 목록 스크롤 상한", css.includes(".detail-list { max-height: 55dvh"));

// 저장 후 목록·통계 즉시 갱신: 낙관적 렌더 + 성공 후 캐시 무효화·재조회 렌더
check("추가 저장 후 재조회 렌더", exp.includes("invalidateExpenses();\n          renderExpenses(); // 서버 값으로 목록·통계 즉시 재조회"));
check("수정 대상은 현재 목록에서 재탐색(낡은 객체 방지)",
  exp.includes("const target = all.find((x) => x.id === e.id) || e"));
check("추가 시 첫 페이지로 이동", exp.includes("expensePage = 1; setPageUrl(1); // 새 행이 보이는 첫 페이지로"));

finish();
