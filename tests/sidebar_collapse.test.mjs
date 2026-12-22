// PC 사이드바 접기/펴기: 버튼·경계 드래그·상태 유지·모바일 무영향
// 실행: node tests/sidebar_collapse.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const html = readFileSync("public/index.html", "utf8");
const css = readFileSync("public/style.css", "utf8");
const app = readFileSync("public/app.js", "utf8");

check("접기 버튼 존재", html.includes('id="sidebar-toggle"'));
check("드래그 핸들 존재", html.includes('id="sidebar-resizer"'));
check("첫 페인트 전 접힌 상태 복원",
  html.includes('localStorage.getItem("kdj-sidebar-collapsed")') &&
  html.includes('classList.add("sidebar-collapsed")'));
check("접힌 너비 64px (아이콘만)",
  css.includes("html.sidebar-collapsed { --sidebar-w: 64px; }"));
check("접힘 스타일은 PC 미디어쿼리 안",
  css.indexOf("@media (min-width: 769px)") < css.indexOf("html.sidebar-collapsed { --sidebar-w:"));
check("접힘 시 라벨·번호 숨김",
  css.includes("html.sidebar-collapsed .nav-label") &&
  css.includes("html.sidebar-collapsed .nav-num") &&
  css.includes("html.sidebar-collapsed .brand-name"));
check("접힌 상태 아이콘 간격 8px·아이콘 20px",
  css.includes("html.sidebar-collapsed .nav { gap: var(--sp-2); }") &&
  css.includes("html.sidebar-collapsed .nav button svg") &&
  css.includes("width: 20px; height: 20px"));
check("핸들 기본 숨김 (모바일 무영향)",
  css.includes(".sidebar-resizer { display: none; }"));
check("버튼 토글 + 상태 저장",
  app.includes("initSidebarCollapse") &&
  app.includes('localStorage.setItem("kdj-sidebar-collapsed"'));
check("경계 드래그 자석 스냅 (32px 끌면 반대 상태로 확)",
  app.includes('resizer.addEventListener("pointerdown"') &&
  app.includes("setPointerCapture") &&
  app.includes("const SNAP_PX = 32") &&
  app.includes("dx <= -SNAP_PX") &&
  app.includes("dx >= SNAP_PX"));
check("중간 너비로 포인터를 따라오지 않음 (저항감 최대 14px)",
  !app.includes("Math.min(260, ev.clientX)") &&
  app.includes("Math.min(14, dx * 0.35)") &&
  app.includes("Math.max(-14, dx * 0.35)"));
check("모바일 너비에서 드래그 무시", app.includes("window.innerWidth <= 768"));
check("접힌 메뉴 aria-label 부여", app.includes('b.setAttribute("aria-label", label)'));

finish();
