// seg 인디케이터 위치 기록 분리 (모바일 겹침 회귀 방지)
// id 없는 seg 여러 개가 className을 공유하면 위치 기록이 섞여
// pill이 활성 버튼과 어긋난 채 서로의 자리로 미끄러지길 반복한다
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const motion = readFileSync(new URL("../public/js/motion.js", import.meta.url), "utf8");
const ui = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");

check("segTabs가 용도별 data-slide-key를 붙인다",
  ui.includes('data-slide-key="${esc(dataAttr)}"'));
check("인디케이터 키가 className 단독이 아니다",
  motion.includes("container.id || container.dataset.slideKey") &&
  !motion.includes("(container.id || container.className)"));
check("폰트 교체 후 인디케이터 재동기화",
  motion.includes("document.fonts?.ready"));
check("컨테이너 크기 변화 시 인디케이터 재동기화",
  motion.includes("new ResizeObserver(() => syncAllIndicators())"));

finish();
