// 테마 시스템 추종 + 밤 달 위상·일몰 표시 검증
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const app = read("public/app.js");
const index = read("public/index.html");
const admin = read("public/js/views/admin.js");
const home = read("public/js/views/home.js");
const worker = read("public/_worker.js");
const ui = read("public/js/ui.js");

check("테마 기본 system + OS 변경 실시간 반영",
  app.includes('THEME_MODES = ["system", "light", "dark"]') &&
  app.includes('systemDarkMq.addEventListener') &&
  app.includes('kdj-theme-mode'));
check("첫 페인트 테마: system이면 prefers-color-scheme",
  index.includes("kdj-theme-mode") && index.includes("prefers-color-scheme: dark"));
check("관리 테마 카드 없음 + 검색창 왼쪽 토글 순환 유지", !admin.includes('id="theme-mode"') && app.includes("toggleTheme") && app.includes("#theme-toggle"));
check("워커 날씨 is_day·sunrise·sunset (Open-Meteo+wttr)",
  worker.includes("is_day") && worker.includes("sunrise,sunset") && worker.includes("wttrTime"));
check("홈 날씨 밤 달 + 일몰 + 위상 이름 작게 표시",
  home.includes("{ night }") && home.includes("일몰 ${sunset}") &&
  home.includes("moonPhaseName()") && home.includes("weather-moon-name"));
check("달 아이콘은 해·구름과 같은 선 스타일 (채움·금색 없음)",
  !ui.includes("#e8b93e") && ui.includes("밝은 부분의 윤곽만"));

// 달 위상 계산 단위 검증 (ui.js에서 함수만 추출해 평가)
const fnSrc = ui.slice(ui.indexOf("export function moonPhase"), ui.indexOf("// 위상 모양 SVG"))
  .replace("export function", "function");
const moonPhase = new Function(fnSrc + "; return moonPhase;")();
const knownNew = moonPhase(new Date(Date.UTC(2000, 0, 6, 18, 14)));
check("기준일 삭", knownNew.illum < 0.01 && !("name" in knownNew));
const full = moonPhase(new Date(Date.UTC(2000, 0, 21, 4, 40)));
check("보름", full.illum > 0.99);
const firstQ = moonPhase(new Date(Date.UTC(2000, 0, 14, 0, 0)));
check("상현 부근", firstQ.phase > 0.22 && firstQ.phase < 0.28);

const indexHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
check("테마 버튼 검색창 왼쪽·사이드바에 없음",
  indexHtml.indexOf('id="theme-toggle"') > indexHtml.indexOf('class="topbar"')
  && indexHtml.indexOf('id="theme-toggle"') < indexHtml.indexOf('class="search-wrap"')
  && !indexHtml.includes('id="theme-toggle-m"'));
finish();
