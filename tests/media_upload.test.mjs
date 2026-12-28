// 편집기 미디어 업로드 API + 파일 서빙 검증
// 실행: node tests/media_upload.test.mjs
import worker from "../public/_worker.js";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;
const sqlite = createTestDb();
const env = createEnv(sqlite, { API_TOKEN: "test-token" });
const { check, finish } = createChecker();

async function call(method, path, body, { auth = "session", headers = {} } = {}) {
  const h = { "content-type": "application/json", ...headers };
  if (auth === "session") h.cookie = SESSION_COOKIE;
  if (auth === "token") h.authorization = "Bearer test-token";
  const res = await worker.fetch(new Request(HOST + path, {
    method, headers: h, body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
}
const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("PNGDATA")]);
const WEBP_BYTES = Buffer.from("RIFF\x0c\x00\x00\x00WEBPVP8 ");
const MP4_BYTES = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from("ftypmp42"), Buffer.from("0123456789".repeat(9)).subarray(0, 88)]);
const MKV_BYTES = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("MKV")]);
const BMP_BYTES = Buffer.from("BM\x00\x00\x00\x00");
const b64 = (s) => (Buffer.isBuffer(s) ? s : Buffer.from(s)).toString("base64");

// 비로그인/토큰 업로드 차단 (세션 전용)
let r = await call("POST", "/api/files", { name: "a.png", mime: "image/png", data: b64(PNG_BYTES) }, { auth: "none" });
check("비로그인 업로드 401", r.status === 401, String(r.status));
r = await call("POST", "/api/files", { name: "a.png", mime: "image/png", data: b64(PNG_BYTES) }, { auth: "token" });
check("API 토큰 업로드 차단", r.status === 401 || r.status === 403, String(r.status));

// 이미지 업로드 + 서빙
r = await call("POST", "/api/files", { name: "사진.png", mime: "image/png", data: b64(PNG_BYTES) });
check("이미지 업로드", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const imgId = r.data.id;
r = await call("GET", `/api/files/${imgId}`);
check("이미지 inline 서빙", r.status === 200
  && (r.headers.get("content-type") || "").includes("image/png")
  && (r.headers.get("content-disposition") || "").startsWith("inline"));

// HEIC 변환본만 저장 — 구 클라이언트가 original을 보내도 버린다
r = await call("POST", "/api/files", {
  name: "IMG.webp", mime: "image/webp", data: b64(WEBP_BYTES),
  original: { name: "IMG.heic", mime: "image/heic", data: b64("HEIC") },
});
check("HEIC 변환본만 업로드 (원본 미보관)",
  r.status === 200 && r.data.id > 0 && !r.data.originalId, JSON.stringify(r.data));

// 표시본 없는 HEIC 단독 업로드는 거부
r = await call("POST", "/api/files", { name: "x.heic", mime: "image/heic", data: b64("HEIC") });
check("HEIC 단독 업로드 거부", r.status === 400, String(r.status));

// 동영상 업로드 + Range 재생
r = await call("POST", "/api/files", { name: "v.mp4", mime: "video/mp4", data: b64(MP4_BYTES) });
check("동영상 업로드", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
const vidId = r.data.id;
r = await call("GET", `/api/files/${vidId}`, null, { headers: { range: "bytes=10-19" } });
check("동영상 Range 206", r.status === 206
  && r.headers.get("content-range") === `bytes 10-19/${MP4_BYTES.length}`, String(r.status));
r = await call("GET", `/api/files/${vidId}`);
check("동영상 inline + accept-ranges", (r.headers.get("content-type") || "").includes("video/mp4")
  && r.headers.get("accept-ranges") === "bytes");

// MKV는 업로드 허용 + 다운로드 서빙
r = await call("POST", "/api/files", { name: "v.mkv", mime: "video/x-matroska", data: b64(MKV_BYTES) });
check("MKV 업로드 허용", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
r = await call("GET", `/api/files/${r.data.id}`);
check("MKV 다운로드 서빙", (r.headers.get("content-disposition") || "").startsWith("attachment"));

// SVG 업로드 + 샌드박스 CSP (유효한 SVG XML 주석·프롤로그 허용)
r = await call("POST", "/api/files", { name: "a.svg", mime: "image/svg+xml", data: b64('<?xml version="1.0"?><!--c--><svg xmlns="http://www.w3.org/2000/svg"/>') });
check("SVG 업로드", r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
r = await call("GET", `/api/files/${r.data.id}`);
check("SVG attachment + sandbox CSP (img 표시는 가능)", (r.headers.get("content-disposition") || "").startsWith("attachment")
  && r.headers.get("content-security-policy") === "sandbox"
  && r.headers.get("content-type") === "application/octet-stream");

// BMP 허용, 실행 파일 등 거부
r = await call("POST", "/api/files", { name: "a.bmp", mime: "image/bmp", data: b64(BMP_BYTES) });
check("BMP 업로드", r.status === 200);
r = await call("POST", "/api/files", { name: "a.exe", mime: "application/x-msdownload", data: b64("MZ") });
check("실행 파일 거부", r.status === 400, String(r.status));

// 매직 바이트 위조 거부 (확장자·MIME만 이미지/동영상/문서로 속임)
for (const [label, name, mime, content] of [
  ["PNG 위장 실행파일", "evil.png", "image/png", "MZ\x90\x00fake"],
  ["PNG 위장 스크립트", "evil.png", "image/png", "<script>alert(1)</script>"],
  ["JPEG 위장 텍스트", "evil.jpg", "image/jpeg", "hello world"],
  ["MP4 위장 텍스트", "evil.mp4", "video/mp4", "NOT_A_MP4_FILE_HEADER"],
  ["PDF 위장 HTML", "evil.pdf", "application/pdf", "<html><body>x</body></html>"],
  ["SVG 위장 HTML", "evil.svg", "image/svg+xml", "<html><svg/></html>"],
  ["텍스트 위장 바이너리(NUL)", "evil.txt", "text/plain", "abc\x00def"],
  ["텍스트 위장 ELF", "evil.txt", "text/plain", "\x7fELF\x02\x01\x01"],
]) {
  r = await call("POST", "/api/files", { name, mime, data: b64(content) });
  check(`매직 바이트 거부: ${label}`, r.status === 400, `status=${r.status}`);
}
// 일반 텍스트(한글 MZ세대 포함)·유효 PDF는 정상 통과
r = await call("POST", "/api/files", { name: "note.txt", mime: "text/plain", data: b64("MZ세대 메모") });
check("일반 텍스트(MZ 시작 한글) 허용", r.status === 200, String(r.status));
r = await call("POST", "/api/files", { name: "doc.pdf", mime: "application/pdf", data: b64("%PDF-1.7\n") });
check("유효 PDF 헤더 허용", r.status === 200, String(r.status));

// 크기 상한 (이미지 15MB 초과 → 413)
const big = Buffer.alloc(15 * 1024 * 1024 + 1024).toString("base64");
r = await call("POST", "/api/files", { name: "big.png", mime: "image/png", data: big });
check("이미지 상한 초과 413", r.status === 413, String(r.status));

// R2 업로드 후 DB atomicWrite 실패 시 R2 보상 삭제(고아 오브젝트 방지)
{
  const r2Store = new Map();
  const deletedKeys = [];
  const failR2 = {
    async put(key, val) { r2Store.set(key, val); },
    async get(key) { return r2Store.has(key) ? { body: r2Store.get(key), size: r2Store.get(key).byteLength } : null; },
    async delete(key) { deletedKeys.push(key); r2Store.delete(key); },
  };
  const failDb = {
    prepare(sql) {
      if (/INSERT INTO files\b/i.test(sql)) {
        return {
          bind() { return this; },
          async first() { throw new Error("simulated d1 failure"); },
          async all() { throw new Error("simulated d1 failure"); },
          async run() { throw new Error("simulated d1 failure"); },
        };
      }
      return env.DB.prepare(sql);
    },
    async batch(stmts) {
      for (const s of stmts) {
        if (s && s.__fail) throw new Error("simulated d1 batch failure");
      }
      return env.DB.batch(stmts);
    },
  };
  const origPrepare = env.DB.prepare.bind(env.DB);
  const failDb2 = {
    prepare(sql) {
      if (/INSERT INTO files\b/i.test(sql)) {
        return { bind() { return { __fail: true }; } };
      }
      return origPrepare(sql);
    },
    batch: failDb.batch,
  };
  const r2Env = createEnv(sqlite, { API_TOKEN: "test-token", DB: failDb2, FILES_BUCKET: failR2 });
  const failRes = await worker.fetch(new Request(HOST + "/api/files", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: SESSION_COOKIE },
    body: JSON.stringify({ name: "rollback.png", mime: "image/png", data: b64(PNG_BYTES) }),
  }), r2Env, {});
  check("R2 업로드 후 DB 실패 시 500 + R2 보상 삭제 완료",
    failRes.status === 500 && deletedKeys.length === 1 && r2Store.size === 0,
    JSON.stringify({ status: failRes.status, deleted: deletedKeys.length, remain: r2Store.size }));
}

// 클라이언트 정적 검증: 변환 라이브러리 지연 로딩, 원본 유지, 붙여넣기/드롭
const media = readFileSync(new URL("../public/js/media-upload.js", import.meta.url), "utf8");
const editor = readFileSync(new URL("../public/js/editor.js", import.meta.url), "utf8")
  + "\n" + readFileSync(new URL("../public/js/editor/parse.js", import.meta.url), "utf8")
  + "\n" + readFileSync(new URL("../public/js/editor-bn/menus.jsx", import.meta.url), "utf8")
  + "\n" + readFileSync(new URL("../public/js/editor-bn/mount.jsx", import.meta.url), "utf8");
const md = readFileSync(new URL("../public/js/markdown.js", import.meta.url), "utf8");
check("heic2any 지연 로딩(자체 호스팅)", media.includes("/vendor/heic2any.min.js"));
check("UTIF 지연 로딩(자체 호스팅)", media.includes("/vendor/UTIF.js"));
check("HEIC WebP 품질 0.95", media.includes('toType: "image/webp", quality: 0.95'));
check("재생 가능 여부 프로브", media.includes("probeVideo"));
check("동영상 최적화(MediaRecorder+캔버스 캡처)",
  media.includes("MediaRecorder") && media.includes("captureStream"));
check("동영상 720p·비트레이트 상한",
  media.includes("VIDEO_MAX_HEIGHT = 720") && media.includes("VIDEO_MAX_BITRATE"));
check("업로드 진행률(XHR)", media.includes("xhr.upload.onprogress"));
const { videoTargetSize, videoTargetBitrate, shouldOptimizeVideo,
  VIDEO_MAX_BYTES } = await import("../public/js/media-upload.js");
check("4K→720p 축소", JSON.stringify(videoTargetSize(3840, 2160)) === '{"width":1280,"height":720}',
  JSON.stringify(videoTargetSize(3840, 2160)));
check("세로 영상 비율 유지", JSON.stringify(videoTargetSize(1080, 1920)) === '{"width":406,"height":720}',
  JSON.stringify(videoTargetSize(1080, 1920)));
check("작은 영상은 그대로", JSON.stringify(videoTargetSize(640, 360)) === '{"width":640,"height":360}');
check("긴 영상 비트레이트는 저장 상한에 맞춤",
  videoTargetBitrate(1280, 720, 3600) <= 300_000,
  String(videoTargetBitrate(1280, 720, 3600)));
check("큰 파일은 최적화", shouldOptimizeVideo(
  { playable: true, width: 640, height: 360, duration: 60, size: VIDEO_MAX_BYTES + 1 }));
check("고해상도는 최적화", shouldOptimizeVideo(
  { playable: true, width: 1920, height: 1080, duration: 60, size: 5 * 1024 * 1024 }));
check("작고 가벼운 영상은 원본 유지", !shouldOptimizeVideo(
  { playable: true, width: 640, height: 360, duration: 60, size: 5 * 1024 * 1024 }));
check("재생 불가 형식은 최적화 안 함", !shouldOptimizeVideo(
  { playable: false, width: 3840, height: 2160, duration: 60, size: 50 * 1024 * 1024 }));
check("BlockNote 업로드 어댑터(HEIC·720p·PDF 연결)",
  editor.includes("createMediaUploader")
  && editor.includes("uploadMediaFile")
  && editor.includes("uploadFile,")
  && editor.includes("uploadAndInsert"));
check("BlockNote 업로드 상태 배너",
  editor.includes("kdj-bn-upload-status") && editor.includes("onUploadStatus"));
const appJs = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
check("편집기 밖 파일 드롭 기본 동작 방지",
  appJs.includes('"dragover", "drop"') && appJs.includes('includes("Files")'));
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
check("드롭·업로드 카드 스타일", css.includes(".kdj-bn-upload-status") && css.includes(".blk-upload-bar"));
check("슬래시 이미지/동영상/PDF", editor.includes('action: "image"') && editor.includes('action: "video"') && editor.includes('key: "pdf"'));
check("동영상 마크다운 렌더링", md.includes("<video src="));
const { renderMarkdown } = await import("../public/js/markdown.js");
const vidHtml = renderMarkdown('앞\n\n<video src="/api/files/230" controls preload="metadata"></video>\n\n뒤');
check("읽기 화면 동영상 태그 유지", vidHtml.includes('<video src="/api/files/230" controls'), vidHtml);
const imgHtml = renderMarkdown("![사진](/api/files/229)");
check("읽기 화면 이미지 렌더링", imgHtml.includes('<img src="/api/files/229"'), imgHtml);

finish();
