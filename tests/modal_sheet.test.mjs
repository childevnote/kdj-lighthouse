// 모달 기존 디자인 유지 + 모바일만 중앙 그랩 바·헤더 아래 블러 페이드 검증
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const ui = read("public/js/ui.js");
const cal = read("public/js/views/calendar.js");
const css = read("public/style.css");

check("시트 드래그 닫기 없음", !ui.includes("attachSheetDrag") && !cal.includes("attachSheetDrag"));
check("범용·정보·다이얼로그·일정 모달 헤더 구조 유지",
  (ui.match(/modalHeadHtml\(/g) || []).length >= 3 && cal.includes("modal-grab"));
check("기존 모달 디자인 (모서리 12px·패딩 24·제목 왼쪽)",
  css.includes("border-radius: 12px") && css.includes("width: min(440px, 100%); padding: 24px") &&
  css.includes(".modal-title { font-size: 17px") && !css.includes("border-radius: 20px"));
check("그랩 바는 모바일에서만",
  css.includes(".modal-grab { display: none; }") &&
  css.indexOf(".modal-grab {\n    display: block") > css.indexOf("@media (max-width: 768px)"));
check("모바일 헤더 블러·페이드",
  css.includes(".modal-head::after") && css.includes("backdrop-filter: blur(16px)"));
check("배경 스크롤 잠금 유지", ui.includes("initScrollLock"));

finish();
