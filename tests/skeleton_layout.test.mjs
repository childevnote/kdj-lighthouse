// 스켈레톤이 메뉴별 실제 카드 배치와 동일한지 검증 (UI_RULES)
// 실행: node tests/skeleton_layout.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";
import { skeletonHtml } from "../public/js/ui.js";

const { check, finish } = createChecker();
const count = (html, needle) => html.split(needle).length - 1;

const home = skeletonHtml("home");
check("홈: pageHead+날씨 1:3+grid-main 2행+grid-2",
  home.includes("page-head") && home.includes("weather-grid") &&
  count(home, "grid-main") === 2 && home.includes("grid-2") &&
  count(home, "skel-day") === 7 && count(home, "skel-news-row") === 7);

const stocks = skeletonHtml("stocks");
check("주식: 요약 6카드+grid-2+grid-3 도넛 3개+표",
  count(stocks, "skel-stat-card") === 6 && stocks.includes("grid-summary") &&
  stocks.includes("grid-2") && stocks.includes("grid-3") &&
  count(stocks, "skel-donut\"") === 3 && stocks.includes("skel-trow"));

const calendar = skeletonHtml("calendar");
check("일정: 필터+grid-main 달력+통계 grid-4+도넛 2개",
  calendar.includes("filters") && calendar.includes("grid-main") &&
  calendar.includes("skel-cal") && count(calendar, "skel-stat-card") === 4 &&
  count(calendar, "skel-donut\"") === 2);

const assets = skeletonHtml("assets");
check("자산: 추이 카드+grid-3+grid-2+grid-4+표",
  assets.includes("grid-3") && count(assets, "grid-2") === 2 &&
  assets.includes("grid-4") && count(assets, "skel-stat-card") === 7 &&
  assets.includes("skel-trow"));

const expenses = skeletonHtml("expenses");
check("지출: 필터+남은 돈 카드+grid-4+도넛 2개+차트 grid-2",
  expenses.includes("filters") && expenses.includes("budget-head") &&
  count(expenses, "skel-stat-card") === 4 &&
  count(expenses, "skel-donut\"") === 2 && count(expenses, "grid-2") === 2);

const admin = skeletonHtml("admin");
check("관리: 섹션 seg+현황 탭(구성도+차트+grid-4+성능+grid-2 한도|헬스+상태코드(같은 열)·경로, 에러 카드는 보안 탭)",
  admin.includes("skel-seg") &&
  count(admin, "skel-stat-card") === 4 && count(admin, "grid-2") === 1 &&
  count(admin, "skel-card") >= 7);

const tx = skeletonHtml("tx");
const reports = skeletonHtml("reports");
check("거래내역/리포트: 탭+차트/표 배치 구분",
  tx.includes("stock-seg") && tx.includes("tx-chart-head") && !tx.includes("grid-2") &&
  reports.includes("stock-seg") && reports.includes("grid-2") && reports.includes("skel-trow"));

check("노트: 종류 seg·칩·목록/표 구분",
  skeletonHtml("qt").includes("skel-seg") && !skeletonHtml("qt").includes("skel-chips") &&
  skeletonHtml("sermon").includes("skel-chips") &&
  skeletonHtml("project").includes("skel-chips") &&
  skeletonHtml("worklog").includes("skel-chips") && skeletonHtml("worklog").includes("skel-trow") &&
  !skeletonHtml("briefing").includes("skel-seg") &&
  skeletonHtml("briefing").includes("skel-note-row") &&
  skeletonHtml("mail").includes("skel-note-row"));

const views = ["home", "stocks", "calendar", "assets", "expenses", "admin", "tx", "reports",
  "qt", "sermon", "resume", "project", "worklog", "briefing", "mail"];
check("전 메뉴 스켈레톤이 서로 다른 배치",
  new Set(views.map((v) => skeletonHtml(v))).size >= 12);
check("전 메뉴 pageHead 자리 포함",
  views.every((v) => skeletonHtml(v).includes("page-head")));

const rules = readFileSync(new URL("../UI_RULES.md", import.meta.url), "utf8");
check("UI_RULES: 스켈레톤 실제 배치 동일 규칙",
  rules.includes("스켈레톤은 실제 카드 배치와 동일하게") && rules.includes("140ms"));

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
check("140ms 지연·빈 화면에만 표시 유지",
  app.includes("140") && app.includes("skeletonHtml(view)"));

finish();
