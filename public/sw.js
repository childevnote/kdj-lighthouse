// KDJ Lighthouse 서비스워커 (iOS 홈 화면 웹앱 최적화)
// 원칙: API·인증·개인 데이터는 절대 캐시하지 않는다.
// 콘텐츠 해시가 붙은 /assets/* 정적 번들은 캐시 우선으로 즉시 응답하고,
// 나머지 정적 파일·HTML은 네트워크 우선으로 받아 배포 즉시 새 파일이 뜬다.
const CACHE = "kdj-static-v6";

const OFFLINE_HTML = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>오프라인 · KDJ Lighthouse</title>
<style>
body{font-family:-apple-system,"Segoe UI",sans-serif;display:flex;min-height:100dvh;align-items:center;justify-content:center;margin:0;background:#111;color:#f2f2f2;padding:24px;box-sizing:border-box;text-align:center}
h1{font-size:20px;margin:0 0 8px}p{color:#a8adb3;font-size:14px;margin:0 0 20px;line-height:1.6}
a.retry{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 24px;border-radius:8px;background:#f2f2f2;color:#111;font-size:15px;font-weight:700;text-decoration:none}
@media (prefers-color-scheme: light){body{background:#f7f8f9;color:#111}p{color:#555a60}a.retry{background:#111;color:#fff}}
</style>
</head><body><div><h1>오프라인입니다</h1><p>네트워크에 연결되면 다시 불러올 수 있습니다.</p>
<a class="retry" href="">다시 시도</a></div></body></html>`;

self.addEventListener("install", (e) => {
  e.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 데이터·인증 경로는 캐시 개입 없이 네트워크로만 (개인 데이터 캐시 금지)
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/") ||
      url.pathname === "/login" || url.pathname === "/sw.js") return;

  // 콘텐츠 해시 정적 번들(/assets/*): 불변 자산이므로 캐시 우선.
  // 미스 시 cache: "reload"로 브라우저 HTTP 캐시에 잘못 박힌 HTML(immutable) 오염까지 복구한다.
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) {
        if (!(hit.headers.get("content-type") || "").toLowerCase().includes("text/html")) return hit;
        await cache.delete(req);
      }
      try {
        const res = await fetch(req, { cache: "reload" });
        const isHtml = (res.headers.get("content-type") || "").toLowerCase().includes("text/html");
        const resUrl = (() => { try { return new URL(res.url); } catch { return null; } })();
        const isLoginTarget = resUrl && resUrl.pathname === "/login";
        if (res.ok && res.type === "basic" && !res.redirected && !isLoginTarget && !isHtml) {
          e.waitUntil(cache.put(req, res.clone()));
        }
        return res;
      } catch {
        return new Response("", { status: 504 });
      }
    })());
    return;
  }

  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      // 로그인 리다이렉트(302)·오류 응답은 캐시하지 않는다
      const isHtml = (res.headers.get("content-type") || "").includes("text/html");
      const resUrl = (() => { try { return new URL(res.url); } catch { return null; } })();
      const noStore = /no-store|private/i.test(res.headers.get("cache-control") || "");
      const isLoginTarget = resUrl && resUrl.pathname === "/login";
      if (res.ok && res.type === "basic" && !res.redirected && !noStore && !isLoginTarget
          && (req.mode === "navigate" || !isHtml)) {
        const cache = await caches.open(CACHE);
        e.waitUntil(cache.put(req, res.clone()));
      }
      return res;
    } catch {
      const hit = await caches.match(req, { ignoreSearch: req.mode === "navigate" });
      if (hit) return hit;
      if (req.mode === "navigate") {
        return new Response(OFFLINE_HTML, {
          status: 503,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      return new Response("", { status: 504 });
    }
  })());
});
