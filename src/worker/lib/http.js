// ============================================================================
// Layer 1: HTTP · Error · Encoding Utilities
// ============================================================================
import { SECURITY_HEADERS, enc } from "../config.js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, status = 200, extraHeaders = null) {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...SECURITY_HEADERS,
  });
  if (extraHeaders) {
    for (const [k, v] of extraHeaders) headers.append(k, v);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

// 정적 파일 캐시 정책 (데이터 API·인증 응답은 no-store 유지)
// 해시 빌드 산출물(/assets/*)은 immutable(1년), 벤더는 7일, 데이터 JSON은 1일 캐시한다.
// 비-해시 JS/CSS는 max-age=0 + must-revalidate로 ETag 재검증(304), HTML은 no-cache.
export function staticCacheControl(pathname) {
  if (pathname.startsWith("/assets/")) return "private, max-age=31536000, immutable";
  if (pathname.startsWith("/vendor/")) return "private, max-age=604800";
  if (pathname.startsWith("/data/")) return "private, max-age=86400, must-revalidate";
  if (/\.(?:js|css)$/i.test(pathname)) return "private, max-age=0, must-revalidate";
  if (["/favicon.ico", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/logo.png"].includes(pathname))
    return "public, max-age=86400";
  if (/\.(?:png|ico|svg|jpe?g|webp|gif)$/i.test(pathname)) return "private, max-age=86400";
  if (pathname.endsWith(".webmanifest")) return "public, max-age=3600, must-revalidate";
  return "no-cache";
}

export function withStaticHeaders(res, pathname) {
  const out = withSecurityHeaders(res);
  const headers = new Headers(out.headers);
  const ct = (headers.get("content-type") || "").toLowerCase();
  const isAssetFile = /\.(?:js|mjs|css|json|webmanifest|png|ico|svg|jpe?g|webp|gif|woff2?|ttf|map|wasm)$/i.test(pathname);
  // 오류 응답(4xx/5xx)이나 정적 파일 경로에 HTML(SPA fallback)이 내려오면 절대 장기/immutable 캐시하지 않는다.
  if (out.status >= 400 || (isAssetFile && ct.includes("text/html"))) {
    headers.set("cache-control", "no-store");
  } else {
    headers.set("cache-control", staticCacheControl(pathname));
  }
  return new Response(out.body, {
    status: out.status,
    statusText: out.statusText,
    headers,
  });
}

export function withSecurityHeaders(res) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  const body = res.status === 204 || res.status === 304 ? null : res.body;
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export async function readTextLimited(request, maxBytes) {
  const cl = Number(request.headers.get("content-length") || "");
  if (Number.isFinite(cl) && cl > maxBytes) {
    throw new HttpError(413, "요청 본문이 너무 큽니다.");
  }
  if (!request.body || typeof request.body.getReader !== "function") {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new HttpError(413, "요청 본문이 너무 큽니다.");
    }
    return text;
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new HttpError(413, "요청 본문이 너무 큽니다.");
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
  return new TextDecoder().decode(merged);
}

export async function parseJsonBody(request, maxBytes = 4 * 1024 * 1024) {
  try {
    const raw = await readTextLimited(request, maxBytes);
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new HttpError(400, "JSON 객체가 필요합니다.");
    }
    return data;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "JSON 형식이 올바르지 않습니다.");
  }
}

export function parsePositiveInt(raw) {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function clampInt(raw, fallback, min, max) {
  const n = parseInt(raw || "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(n, max));
}

// 페이징 파라미터: page(1부터)+per_page 우선, 없으면 limit/offset. 기본값은 기존 동작 유지.
export function pageParams(url, defLimit, maxLimit = 1000) {
  const per = clampInt(url.searchParams.get("per_page") || url.searchParams.get("limit"), defLimit, 1, maxLimit);
  const pageRaw = url.searchParams.get("page");
  if (pageRaw != null) {
    const page = clampInt(pageRaw, 1, 1, 100000);
    return { limit: per, offset: (page - 1) * per, page, per_page: per };
  }
  const offset = clampInt(url.searchParams.get("offset"), 0, 0, 1000000);
  return { limit: per, offset, page: Math.floor(offset / per) + 1, per_page: per };
}

export function numOrNull(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function b64u(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(chunks.join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function b64ToBytes(b64) {
  const bin = atob(b64 || "");
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64uDecode(str) {
  let s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return b64ToBytes(s);
}

// 상수시간 비교: 길이 불일치 시에도 전체를 순회해 내용 기반 타이밍 누출 방지
// (API 토큰·설정 코드·세션 서명 비교에 사용)
export function timingSafeEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ba.length ^ bb.length;
  const len = Math.max(ba.length, bb.length);
  for (let i = 0; i < len; i++) {
    diff |= (ba[i % Math.max(ba.length, 1)] || 0) ^ (bb[i % Math.max(bb.length, 1)] || 0);
  }
  return diff === 0;
}
