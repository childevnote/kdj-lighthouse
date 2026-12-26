// 정적 파일 캐시 정책 검증 (JS/CSS 재검증, HTML no-cache, 이미지 1일,
// API·로그인·인증 리다이렉트는 no-store 유지)
// 실행: node tests/static_cache.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;

const sqlite = createTestDb();
// Pages ASSETS 기본 응답 흉내: ETag + public, max-age=0, must-revalidate
const env = createEnv(sqlite, {
  ASSETS: {
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/assets/chunks/gone.js") return new Response("not found", { status: 404 });
      if (path === "/index.html" || /\.(js|css|png|ico|webmanifest)$/.test(path)) {
        return new Response("STATIC", {
          status: 200,
          headers: { etag: '"abc123"', "cache-control": "public, max-age=0, must-revalidate" },
        });
      }
      return new Response("not found", { status: 404 });
    },
  },
});
const { check, finish } = createChecker();

async function call(path, headers = { cookie: SESSION_COOKIE }) {
  const res = await worker.fetch(new Request(HOST + path, { headers }), env, {});
  return { status: res.status, cc: res.headers.get("cache-control"), etag: res.headers.get("etag"), ct: res.headers.get("content-type") };
}

{
  const js = await call("/app.js");
  check("JS private 재검증 + ETag 유지",
    js.cc === "private, max-age=0, must-revalidate" && js.etag === '"abc123"', js.cc);
  const css = await call("/style.css");
  check("CSS private 재검증", css.cc === "private, max-age=0, must-revalidate", css.cc);
  const mod = await call("/js/views/notes.js");
  check("모듈 JS도 재검증", mod.cc === "private, max-age=0, must-revalidate", mod.cc);
  const html = await call("/");
  check("HTML no-cache", html.cc === "no-cache", html.cc);
  const spa = await call("/stocks");
  check("SPA fallback HTML no-cache", spa.cc === "no-cache", spa.cc);
  const img = await call("/logo.png");
  check("이미지(로고 아이콘 경로) 1일", img.cc === "public, max-age=86400", img.cc);
  const manifest = await call("/manifest.webmanifest", {});
  check("manifest public 1시간 재검증",
    manifest.cc === "public, max-age=3600, must-revalidate", manifest.cc);
  const font = await call("/fonts/pretendard-variable.woff2", {});
  check("자체 폰트 경로 제거 (CDN 전환, immutable 폰트 응답 없음)",
    font.cc !== "public, max-age=31536000, immutable", font.cc);
  const icon = await call("/favicon.ico", {});
  check("아이콘 1일 유지", icon.cc === "public, max-age=86400", icon.cc);
  check("아이콘은 워커 내장 이미지로 서빙 (HTML fallback 아님)",
    icon.ct === "image/x-icon" && img.ct === "image/png", icon.ct + "/" + img.ct);
}

{
  const api = await call("/api/ping");
  check("API no-store 유지", api.cc === "no-store", api.cc);
  const login = await call("/login", {});
  check("로그인 페이지 no-store 유지", login.cc === "no-store", login.cc);
  const redir = await call("/app.js", {});
  check("비인증 리다이렉트 no-store", redir.status === 302 && redir.cc === "no-store", redir.cc);
}

// 누락된 해시 청크에 Cloudflare Pages가 200 text/html(index.html)이나 404를 돌려줘도
// 절대 immutable 장기 캐시로 오염되지 않아야 한다 (F5 MIME 에러 회귀 방지).
{
  const htmlFallbackEnv = createEnv(sqlite, {
    ASSETS: {
      fetch: async (req) => {
        const p = new URL(req.url).pathname;
        if (p === "/assets/chunks/missing.js") {
          return new Response("<!doctype html><html></html>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    },
  });
  const badChunk = await worker.fetch(new Request(HOST + "/assets/chunks/missing.js", {
    headers: { cookie: SESSION_COOKIE },
  }), htmlFallbackEnv, {});
  check("누락 청크에 Pages HTML fallback → 404 + no-store",
    badChunk.status === 404 && badChunk.headers.get("cache-control") === "no-store",
    `${badChunk.status} / ${badChunk.headers.get("cache-control")}`);

  const notFoundChunk = await call("/assets/chunks/gone.js");
  check("누락 청크 404 → no-store (immutable 아님)",
    notFoundChunk.status === 404 && notFoundChunk.cc === "no-store",
    `${notFoundChunk.status} / ${notFoundChunk.cc}`);

  const { readFileSync } = await import("node:fs");
  const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  check("sw.js /assets/* 미스 시 cache: 'reload'로 오염된 HTTP 캐시 복구",
    sw.includes('fetch(req, { cache: "reload" })') && sw.includes("await cache.delete(req)"));
}

finish();
