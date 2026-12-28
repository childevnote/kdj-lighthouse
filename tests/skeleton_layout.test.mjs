// 스켈레톤이 메뉴별 실제 카드 배치와 동일한지 검증 (UI_RULES)
// 실행: node tests/skeleton_layout.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";
import { skeletonHtml, viewShellHtml } from "../public/js/ui.js";

const { check, finish } = createChecker();
const count = (html, needle) => html.split(needle).length - 1;

const home = skeletonHtml("home");
check("홈: pageHead+날씨 1:3+grid-main 2행+grid-2",
  home.includes("page-head") && home.includes("weather-grid") &&
  count(home, "grid-main") === 2 && home.includes("grid-2") &&
  count(home, "skel-day") === 7 && count(home, "skel-news-row") === 7);

const stocks = skeletonHtml("stocks");
check("주식: 요약 6카드+grid-2+도넛 3개(stock-donuts 전폭 비중+시장·계좌 2열)+표",
  count(stocks, "skel-stat-card") === 6 && stocks.includes("grid-summary") &&
  stocks.includes("grid-2") && stocks.includes("stock-donuts") &&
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
check("관리: 섹션 seg+현황 탭(구성도+차트+요약 3카드+성능 4카드+grid-2 한도|헬스+상태코드(같은 열)·경로, 에러 카드는 보안 탭)",
  admin.includes("skel-seg") && admin.includes("perf-cards") &&
  count(admin, "skel-stat-card") === 7 && count(admin, "grid-2") === 1 &&
  count(admin, "skel-card") >= 7);

const tx = skeletonHtml("tx");
const reports = skeletonHtml("reports");
check("거래내역/리포트: 탭+차트/표 배치 구분",
  tx.includes("stock-seg") && tx.includes("tx-chart-head") && !tx.includes("grid-2") &&
  reports.includes("stock-seg") && reports.includes("grid-2") && reports.includes("skel-trow"));

check("노트: 종류 seg·상단 한 줄 폼·칩·목록/표 구분",
  skeletonHtml("qt").includes("skel-seg") && skeletonHtml("qt").includes("note-filter-toolbar") &&
  !skeletonHtml("qt").includes("skel-chips") &&
  skeletonHtml("sermon").includes("skel-chips") && skeletonHtml("sermon").includes("note-preacher-select") &&
  !skeletonHtml("project").includes("skel-chips") &&
  !skeletonHtml("worklog").includes("skel-chips") && skeletonHtml("worklog").includes("skel-trow") &&
  skeletonHtml("worklog").includes("note-pinned-skel") &&
  skeletonHtml("worklog").indexOf("note-pinned-skel") < skeletonHtml("worklog").indexOf("note-list-controls") &&
  !skeletonHtml("briefing").includes("skel-seg") && !skeletonHtml("briefing").includes("skel-chips") &&
  !skeletonHtml("briefing").includes("note-sort-select") &&
  !skeletonHtml("briefing").includes("note-date-select") &&
  skeletonHtml("briefing").includes("skel-note-row") &&
  !skeletonHtml("mail").includes("skel-chips") &&
  skeletonHtml("mail").includes("skel-note-row"));

const views = ["home", "stocks", "calendar", "assets", "expenses", "admin", "tx", "reports",
  "qt", "sermon", "resume", "project", "worklog", "briefing", "mail"];
check("전 메뉴 스켈레톤이 서로 다른 배치",
  new Set(views.map((v) => skeletonHtml(v))).size >= 12);
check("전 메뉴 pageHead 자리 포함",
  views.every((v) => skeletonHtml(v).includes("page-head")));

const rules = readFileSync(new URL("../UI_RULES.md", import.meta.url), "utf8");
check("UI_RULES: 전 페이지 고정 데이터 즉시·값만 스켈레톤·도착대로 채우기·규격 유지",
  rules.includes("전 페이지 로딩 규칙: 고정 데이터는 즉시, 불러오는 값만 스켈레톤, 도착하는 대로 채우기, 규격 유지") &&
  rules.includes("지연 없이 무조건 즉시 표시") && rules.includes("스피너 금지"));
check("UI_RULES: 인프라 변경 시 구성도·스킬 함께 현행화",
  rules.includes("인프라가 바뀌면") && rules.includes("인프라 구성도") && rules.includes("관련 스킬 문서"));

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
check("앱 진입 즉시 고정 셸 표시 (지연 타이머 없음)",
  app.includes("viewShellHtml(view, { detail })") &&
  !app.includes("skelTimer") && !app.includes("}, 140)"));

// 전 페이지 셸: 실제 제목·탭은 즉시, 본문은 스켈레톤, 제목 자리는 중복 없음
const SHELL_TITLES = {
  home: "홈", stocks: "주식", tx: "거래내역", reports: "리포트", assets: "자산",
  calendar: "일정", expenses: "지출", qt: "묵상", sermon: "묵상", resume: "CV",
  project: "CV", worklog: "업무", briefing: "보고", mail: "기타", memo: "기타",
  admin: "관리", workout: "운동",
};
for (const [view, title] of Object.entries(SHELL_TITLES)) {
  const shell = viewShellHtml(view);
  check(`셸 ${view}: 실제 제목(${title}) 즉시 + 본문 스켈레톤`,
    shell.includes(`<h1 class="page-heading">${title}</h1>`) &&
    shell.includes("view-shell-body") && shell.includes("skel"));
  check(`셸 ${view}: 본문 스켈레톤에 제목 자리 없음 (head:false)`,
    !skeletonHtml(view, { head: false }).includes("page-head"));
}
check("셸 탭: 주식·노트·관리·운동·일정 고정 탭 즉시 표시",
  viewShellHtml("stocks").includes("data-shell-stock") &&
  viewShellHtml("qt").includes("data-shell-note-kind") &&
  viewShellHtml("mail").includes("data-shell-note-kind") &&
  viewShellHtml("memo").includes("data-shell-note-kind") &&
  viewShellHtml("admin").includes("data-shell-admin-tab") &&
  viewShellHtml("workout").includes("data-shell-workout-tab") &&
  viewShellHtml("calendar").includes("data-shell-cal-mode"));
check("상세 셸: 목록 버튼 즉시 + 본문 스켈레톤",
  viewShellHtml("qt", { detail: true }).includes("← 목록") &&
  viewShellHtml("reports", { detail: true }).includes("data-shell-stock"));

// 도착하는 대로 채우기: 다중 API 화면은 자리별 슬롯으로 나눠 채운다
const homeJs = readFileSync(new URL("../public/js/views/home.js", import.meta.url), "utf8");
const stocksJs = readFileSync(new URL("../public/js/views/stocks.js", import.meta.url), "utf8");
const reportsJs = readFileSync(new URL("../public/js/views/records.js", import.meta.url), "utf8");
const workoutJs = readFileSync(new URL("../public/js/views/workout.js", import.meta.url), "utf8");
check("홈: 날씨·차트·달력·다가오는 일정 자리별 채우기",
  homeJs.includes("home-weather") && homeJs.includes("home-chart-eval") &&
  homeJs.includes("weatherDone") && homeJs.includes("reportsDone") &&
  !homeJs.includes("await Promise.all([\n      loadReports()"));
check("주식: 요약·환율·지수·차트·보유 자리별 채우기",
  stocksJs.includes("stock-card-fx") && stocksJs.includes("chartsDone") &&
  stocksJs.includes("holdingsDone") && stocksJs.includes("indicesDone"));
check("리포트: 차트와 목록 따로 채우기",
  reportsJs.includes("report-chart-rate") && reportsJs.includes("chartsDone") &&
  reportsJs.includes("tableDone"));
check("운동: 계획·기록 먼저, 타깃 비율 도착 시 다시 채우기",
  workoutJs.includes("targetsDone") && workoutJs.includes("도착하는 대로"));

finish();
