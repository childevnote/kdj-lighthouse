// iOS 홈 화면 웹앱(standalone) 최적화 검증 (UI_RULES 모바일 절)
// 실행: node tests/pwa_standalone.test.mjs
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const html = read("public/index.html");
const css = read("public/style.css");
const app = read("public/app.js");
const sw = read("public/sw.js");
const manifest = JSON.parse(read("public/manifest.webmanifest"));

check("index: apple 웹앱 메타(standalone·상태바·이름)",
  html.includes('name="apple-mobile-web-app-capable" content="yes"') &&
  html.includes('name="apple-mobile-web-app-status-bar-style" content="black-translucent"') &&
  html.includes('name="apple-mobile-web-app-title" content="KDJ Lighthouse"') &&
  html.includes('name="mobile-web-app-capable" content="yes"'));
check("index: 테마별 theme-color + 폰트 CDN + 첫 페인트 배경",
  html.includes('media="(prefers-color-scheme: dark)" content="#111111"') &&
  html.includes('href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css"') &&
  !html.includes("/fonts/pretendard-variable.woff2") &&
  html.includes("html.dark{background:#111111}"));
check("index: viewport-fit=cover 유지, 확대 금지 속성 없음",
  html.includes("viewport-fit=cover") && !/maximum-scale|user-scalable/.test(html));
check("manifest: standalone·scope·id·아이콘",
  manifest.display === "standalone" && manifest.scope === "/" && manifest.id === "/" &&
  manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "any") &&
  manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable") &&
  manifest.icons.every((i) => ["any", "maskable"].includes(i.purpose)));

const pwa = css.slice(css.lastIndexOf("iOS 홈 화면 웹앱"));
check("CSS: 100dvh 높이", pwa.includes("min-height: 100dvh") && pwa.includes("height: 100dvh"));
check("CSS: 모바일 하단 네비 높이 auto (100dvh 덮기 방지)",
  pwa.includes(".sidebar { height: auto; }"));
check("CSS: 상단·좌우 safe-area (topbar/main/네비/모달)",
  pwa.includes("padding-top: calc(10px + env(safe-area-inset-top))") &&
  pwa.includes("max(16px, env(safe-area-inset-left))") &&
  pwa.includes("max(8px, env(safe-area-inset-left))"));
check("CSS: 탭 하이라이트·롱프레스 콜아웃·UI 선택 방지, 본문 선택 유지",
  pwa.includes("-webkit-tap-highlight-color: transparent") &&
  pwa.includes("-webkit-touch-callout: none") &&
  pwa.includes('[contenteditable="true"] { -webkit-user-select: text;'));
check("CSS: standalone 오버스크롤 바운스 방지",
  pwa.includes("@media (display-mode: standalone)") &&
  pwa.includes("overscroll-behavior-y: none"));

check("SW: API·인증·로그인 캐시 개입 금지",
  sw.includes('url.pathname.startsWith("/api/")') &&
  sw.includes('url.pathname.startsWith("/auth/")') &&
  sw.includes('url.pathname === "/login"'));
check("SW: 네트워크 우선 + 오프라인 안내 + 옛 캐시 정리",
  sw.includes("await fetch(req)") && sw.includes("오프라인입니다") &&
  sw.includes("caches.delete(k)") && sw.includes("skipWaiting"));
check("app.js: 서비스워커 등록 + 재방문 시 업데이트 확인",
  app.includes('navigator.serviceWorker.register("/sw.js")') &&
  app.includes("reg.update()"));
check("UI_RULES에 웹앱 규칙 명시",
  read("UI_RULES.md").includes("홈 화면 웹앱(standalone)"));

// /sw.js는 비인증으로도 200 + no-cache (세션 만료 시 업데이트 확인 가능)
const env = createEnv(createTestDb(), {
  ASSETS: {
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/sw.js") return new Response("SW", { status: 200 });
      return new Response("not found", { status: 404 });
    },
  },
});
const res = await worker.fetch(new Request(HOST + "/sw.js"), env, {});
check("worker: /sw.js 비인증 200 + no-cache",
  res.status === 200 && res.headers.get("cache-control") === "no-cache",
  `${res.status} ${res.headers.get("cache-control")}`);

finish();
