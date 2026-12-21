// 노트 편집기 이미지/동영상 업로드
// 이미지 원칙: 원본 그대로 저장 (리사이즈·재압축 없음).
// 브라우저가 못 그리는 형식(HEIC/HEIF/TIFF)만 최고 품질(WebP 0.95, 원본 해상도)로
// 변환해 표시본만 저장한다 (원본은 보관하지 않음 — 이중 저장 용량).
// 동영상은 저장 용량을 아끼기 위해 브라우저에서 720p·비트레이트 상한으로
// 재인코딩한 최적화본을 저장한다. 이미 작고 가벼운 영상은 원본 그대로 둔다.
// 재생 불가 동영상(MKV/AVI/HEVC 등)은 최적화할 수 없어 상한 안에서만
// 다운로드 링크로 저장한다. 변환 라이브러리는 필요할 때만 지연 로딩(자체 호스팅).
export const IMAGE_MAX_BYTES = 15 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 20 * 1024 * 1024; // 저장본 상한
export const VIDEO_SOURCE_MAX_BYTES = 200 * 1024 * 1024; // 최적화 전 원본 상한
export const FILE_MAX_BYTES = 20 * 1024 * 1024;
export const VIDEO_MAX_WIDTH = 1280;
export const VIDEO_MAX_HEIGHT = 720;
export const VIDEO_MAX_BITRATE = 2_800_000;
export const VIDEO_AUDIO_BITRATE = 128_000;
const AUDIO_MIMES = new Set(["audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav",
  "audio/x-wav", "audio/webm", "audio/flac", "audio/aac"]);
const AUDIO_EXT_MIME = { mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg",
  wav: "audio/wav", webm: "audio/webm", flac: "audio/flac", aac: "audio/aac" };
const FILE_MIMES = new Set(["application/pdf", "text/plain", "text/csv", "text/markdown",
  "application/zip", "application/json"]);
const FILE_EXT_MIME = { pdf: "application/pdf", txt: "text/plain", csv: "text/csv",
  md: "text/markdown", zip: "application/zip", json: "application/json" };

const IMAGE_MIMES = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
  "image/bmp", "image/svg+xml",
]);
const VIDEO_MIMES = new Set([
  "video/mp4", "video/webm", "video/quicktime", "video/x-matroska",
  "video/x-msvideo", "video/x-ms-wmv", "video/mpeg", "video/3gpp",
]);
const VIDEO_EXT_MIME = {
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  mkv: "video/x-matroska", avi: "video/x-msvideo", wmv: "video/x-ms-wmv",
  mpg: "video/mpeg", mpeg: "video/mpeg", "3gp": "video/3gpp",
};
const IMAGE_EXT_MIME = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  gif: "image/gif", avif: "image/avif", bmp: "image/bmp", svg: "image/svg+xml",
};

const extOf = (name) => (String(name || "").match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || "";
export const isHeicFile = (f) =>
  /image\/hei[cf]/i.test(f.type || "") || ["heic", "heif"].includes(extOf(f.name));
export const isTiffFile = (f) =>
  /image\/tiff/i.test(f.type || "") || ["tif", "tiff"].includes(extOf(f.name));
export const isMediaFile = (f) =>
  isHeicFile(f) || isTiffFile(f)
  || IMAGE_MIMES.has(f.type) || VIDEO_MIMES.has(f.type)
  || AUDIO_MIMES.has(f.type) || FILE_MIMES.has(f.type)
  || extOf(f.name) in IMAGE_EXT_MIME || extOf(f.name) in VIDEO_EXT_MIME
  || extOf(f.name) in AUDIO_EXT_MIME || extOf(f.name) in FILE_EXT_MIME;

const mb = (n) => (n / 1024 / 1024).toFixed(1) + "MB";

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(new Error("파일을 읽지 못했습니다"));
    r.readAsDataURL(blob);
  });
}

const libPromises = {};
function loadLib(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  libPromises[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => (window[globalName]
      ? resolve(window[globalName])
      : reject(new Error("변환 라이브러리를 불러오지 못했습니다")));
    s.onerror = () => reject(new Error("변환 라이브러리를 불러오지 못했습니다"));
    document.head.appendChild(s);
  });
  return libPromises[src];
}

function postFile(payload, onProgress) {
  const body = JSON.stringify(payload);
  if (typeof XMLHttpRequest === "undefined") {
    return fetch("/api/files", {
      method: "POST", headers: { "content-type": "application/json" }, body,
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `업로드 실패 (${res.status})`);
      onProgress?.(100);
      return data;
    });
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/files");
    xhr.setRequestHeader("content-type", "application/json");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || "{}"); } catch { /* 아래 상태로 처리 */ }
      if (xhr.status >= 200 && xhr.status < 300) { onProgress?.(100); resolve(data); }
      else reject(new Error(data.error || `업로드 실패 (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("네트워크 오류로 업로드하지 못했습니다"));
    xhr.onabort = () => reject(new Error("업로드가 중단되었습니다"));
    xhr.send(body);
  });
}

// 업로드 상태 콜백: (메시지, { phase, percent }) — percent는 0~100 또는 null(불확정)
function status(onStatus, message, phase, percent = null) {
  onStatus(message, { phase, percent });
}
function uploadStatus(onStatus, name) {
  return (pct) => status(onStatus, `${name} 업로드 중… ${pct}%`, "upload", pct);
}

function checkCap(file, cap, kindLabel) {
  if (file.size > cap) {
    throw new Error(
      `${file.name}: ${mb(file.size)}라 ${kindLabel} 상한 ${mb(cap)}를 넘어서 못 올려`
     );
  }
}

// HEIC/TIFF → WebP 변환본만 저장 (원본 미보관)
async function uploadConverted(file, onStatus, convert, origLabel) {
  checkCap(file, IMAGE_MAX_BYTES, "이미지");
  status(onStatus, `${file.name} ${origLabel} 변환 중…`, "convert");
  let blob;
  try {
    blob = await convert(file);
  } catch {
    throw new Error(`${file.name}: ${origLabel} 변환에 실패했습니다`);
  }
  if (blob.size > IMAGE_MAX_BYTES) {
    throw new Error(`${file.name}: 변환본이 ${mb(blob.size)}라 상한 ${mb(IMAGE_MAX_BYTES)}를 넘어서 못 올려`);
  }
  status(onStatus, `${file.name} 업로드 중…`, "upload", 0);
  const displayName = file.name.replace(/\.[^.]+$/, ".webp");
  const r = await postFile({
    name: displayName, mime: "image/webp", data: await blobToBase64(blob),
  }, uploadStatus(onStatus, file.name));
  return [`![${displayName}](/api/files/${r.id})`];
}

async function convertHeic(file) {
  const heic2any = await loadLib("/vendor/heic2any.min.js", "heic2any");
  const out = await heic2any({ blob: file, toType: "image/webp", quality: 0.95 });
  return Array.isArray(out) ? out[0] : out;
}

async function convertTiff(file) {
  const UTIF = await loadLib("/vendor/UTIF.js", "UTIF");
  const buf = await file.arrayBuffer();
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new Error("no ifd");
  UTIF.decodeImage(buf, ifds[0]);
  const rgba = UTIF.toRGBA8(ifds[0]);
  const canvas = document.createElement("canvas");
  canvas.width = ifds[0].width;
  canvas.height = ifds[0].height;
  const ctx = canvas.getContext("2d");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), canvas.width, canvas.height), 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/webp", 0.95));
}

// 브라우저가 실제로 재생할 수 있는지 + 해상도·길이를 메타데이터로 판정
// (HEVC 등 코덱 문제 포함)
function probeVideo(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    const done = (meta) => { URL.revokeObjectURL(url); resolve(meta); };
    const timer = setTimeout(() => done({ playable: false }), 6000);
    v.onloadedmetadata = () => {
      clearTimeout(timer);
      done({
        playable: v.videoWidth > 0,
        width: v.videoWidth || 0,
        height: v.videoHeight || 0,
        duration: Number.isFinite(v.duration) ? v.duration : 0,
      });
    };
    v.onerror = () => { clearTimeout(timer); done({ playable: false }); };
    v.preload = "metadata";
    v.src = url;
  });
}

// 720p 상한 안에 들어가도록 비율 유지 축소 (인코더 요구대로 짝수 치수)
export function videoTargetSize(width, height) {
  if (!width || !height) return { width: VIDEO_MAX_WIDTH, height: VIDEO_MAX_HEIGHT };
  const scale = Math.min(1, VIDEO_MAX_WIDTH / width, VIDEO_MAX_HEIGHT / height);
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(width * scale), height: even(height * scale) };
}

export function videoTargetBitrate(width, height, duration) {
  // 해상도 기준 기본 비트레이트 (720p ≈ 2.5Mbps), 상한 2.8Mbps
  let bps = Math.round(width * height * 30 * 0.09);
  bps = Math.max(600_000, Math.min(VIDEO_MAX_BITRATE, bps));
  // 길어서 저장 상한(20MB)을 넘길 것 같으면 상한 안에 맞게 더 낮춘다
  if (duration > 0) {
    const fit = Math.floor((VIDEO_MAX_BYTES * 0.92 * 8) / duration) - VIDEO_AUDIO_BITRATE;
    if (fit < bps) bps = Math.max(300_000, fit);
  }
  return bps;
}

// 이미 720p 이하이고 비트레이트도 낮으면 재인코딩이 손해라 원본을 쓴다.
// 재생 불가 형식은 브라우저에서 최적화할 수 없다.
export function shouldOptimizeVideo({ playable, width, height, duration, size }) {
  if (!playable) return false;
  if (size > VIDEO_MAX_BYTES) return true;
  if (width > VIDEO_MAX_WIDTH || height > VIDEO_MAX_HEIGHT) return true;
  if (duration > 0 && (size * 8) / duration > VIDEO_MAX_BITRATE + VIDEO_AUDIO_BITRATE) return true;
  return false;
}

const RECORDER_MIMES = [
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

// 캔버스 캡처 + MediaRecorder로 실시간 재인코딩한다.
// 오디오는 WebAudio로 캡처해 스피커로는 나가지 않게 한다.
async function optimizeVideo(file, meta, onStatus) {
  if (typeof MediaRecorder === "undefined") throw new Error("이 브라우저는 동영상 최적화를 지원하지 않습니다");
  const mimeType = RECORDER_MIMES.find((m) => MediaRecorder.isTypeSupported(m));
  if (!mimeType) throw new Error("이 브라우저는 동영상 최적화를 지원하지 않습니다");

  const { width, height } = videoTargetSize(meta.width, meta.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  if (typeof canvas.captureStream !== "function") throw new Error("이 브라우저는 동영상 최적화를 지원하지 않습니다");
  const ctx = canvas.getContext("2d");

  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = url;
  video.playsInline = true;
  video.preload = "auto";
  // 소리는 WebAudio 캡처로만 보내고 스피커 출력은 막는다
  let audioCtx = null;
  const tracks = [...canvas.captureStream(30).getVideoTracks()];
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      audioCtx = new AC();
      const src = audioCtx.createMediaElementSource(video);
      const dest = audioCtx.createMediaStreamDestination();
      src.connect(dest); // ctx.destination에는 연결하지 않음 (무음)
      tracks.push(...dest.stream.getAudioTracks());
    }
  } catch { audioCtx = null; }

  const stream = new MediaStream(tracks);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: videoTargetBitrate(width, height, meta.duration),
    audioBitsPerSecond: VIDEO_AUDIO_BITRATE,
  });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };

  try {
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error("동영상을 읽지 못했습니다"));
    });
    await audioCtx?.resume().catch(() => {});
    const done = new Promise((resolve, reject) => {
      recorder.onstop = resolve;
      recorder.onerror = () => reject(new Error("동영상 최적화에 실패했습니다"));
    });
    let raf = 0;
    let lastPct = -1;
    const draw = () => {
      ctx.drawImage(video, 0, 0, width, height);
      if (meta.duration > 0) {
        const pct = Math.min(99, Math.floor((video.currentTime / meta.duration) * 100));
        if (pct !== lastPct) {
          lastPct = pct;
          status(onStatus, `${file.name} 동영상 최적화 중… ${pct}% (${width}×${height})`, "optimize", pct);
        }
      }
      if (!video.ended) raf = requestAnimationFrame(draw);
    };
    status(onStatus, `${file.name} 동영상 최적화 중… 0% (${width}×${height})`, "optimize", 0);
    draw();
    try {
      await video.play();
    } catch {
      // 자동재생이 막히면 음소거로라도 영상 트랙은 최적화한다 (오디오 손실 가능)
      video.muted = true;
      await video.play();
    }
    recorder.start(1000);
    await Promise.race([
      new Promise((resolve) => { video.onended = resolve; }),
      new Promise((_, reject) => setTimeout(
        () => reject(new Error("동영상 최적화가 너무 오래 걸려 중단했습니다")),
        Math.max(30_000, (meta.duration || 60) * 1000 + 20_000))),
    ]);
    cancelAnimationFrame(raf);
    ctx.drawImage(video, 0, 0, width, height);
    if (recorder.state !== "inactive") recorder.stop();
    await done;
  } finally {
    URL.revokeObjectURL(url);
    tracks.forEach((t) => t.stop());
    audioCtx?.close().catch(() => {});
  }
  const type = mimeType.split(";")[0];
  const blob = new Blob(chunks, { type });
  if (!blob.size) throw new Error("동영상 최적화 결과가 비어 있습니다");
  status(onStatus, `${file.name} 동영상 최적화 완료 (${mb(file.size)} → ${mb(blob.size)})`, "optimize", 100);
  return { blob, mime: type, ext: type === "video/mp4" ? "mp4" : "webm" };
}

async function uploadVideo(file, name, videoMime, onStatus) {
  if (file.size > VIDEO_SOURCE_MAX_BYTES) {
    throw new Error(`${name}: ${mb(file.size)}라 원본 상한 ${mb(VIDEO_SOURCE_MAX_BYTES)}를 넘어서 못 올려`);
  }
  status(onStatus, `${name} 동영상 확인 중…`, "probe");
  const meta = await probeVideo(file);
  let blob = file, uploadName = name, uploadMime = videoMime;
  if (shouldOptimizeVideo({ ...meta, size: file.size })) {
    try {
      const opt = await optimizeVideo(file, meta, onStatus);
      // 최적화본이 더 크면(짧은 영상 등) 상한 안의 원본이 낫다
      if (opt.blob.size <= VIDEO_MAX_BYTES
        && (opt.blob.size < file.size || file.size > VIDEO_MAX_BYTES)) {
        blob = opt.blob;
        uploadMime = opt.mime;
        uploadName = name.replace(/\.[^.]+$/, "") + "." + opt.ext;
      }
    } catch (e) {
      if (file.size > VIDEO_MAX_BYTES) {
        throw new Error(`${name}: 최적화에 실패해서 못 올려 (${mb(file.size)}, 저장 상한 ${mb(VIDEO_MAX_BYTES)})`);
      }
      status(onStatus, `${name} 최적화 실패, 원본으로 업로드 중…`, "upload", 0);
    }
  }
  if (blob.size > VIDEO_MAX_BYTES) {
    throw new Error(`${name}: ${mb(blob.size)}라 동영상 저장 상한 ${mb(VIDEO_MAX_BYTES)}를 넘어서 못 올려`);
  }
  status(onStatus, `${uploadName} 업로드 중… 0%`, "upload", 0);
  const r = await postFile(
    { name: uploadName, mime: uploadMime, data: await blobToBase64(blob) },
    uploadStatus(onStatus, uploadName));
  const playable = blob !== file || meta.playable;
  return playable
    ? [`<video src="/api/files/${r.id}" controls preload="metadata"></video>`]
    : [`[🎬 ${name} 다운로드](/api/files/${r.id}) (브라우저에서 바로 재생이 안 되는 형식이라 다운로드해서 보셔야 합니다)`];
}

// 파일 1개를 업로드하고 본문에 넣을 마크다운 줄들을 반환한다.
export async function uploadMediaFile(file, onStatus = () => {}) {
  const name = file.name || "파일";
  if (isHeicFile(file)) return uploadConverted(file, onStatus, convertHeic, "HEIC");
  if (isTiffFile(file)) return uploadConverted(file, onStatus, convertTiff, "TIFF");

  const ext = extOf(name);
  const videoMime = VIDEO_MIMES.has(file.type) ? file.type : VIDEO_EXT_MIME[ext];
  const imageMime = IMAGE_MIMES.has(file.type) ? file.type : IMAGE_EXT_MIME[ext];

  if (videoMime) return uploadVideo(file, name, videoMime, onStatus);
  if (imageMime) {
    checkCap(file, IMAGE_MAX_BYTES, "이미지");
    status(onStatus, `${name} 업로드 중… 0%`, "upload", 0);
    const r = await postFile({ name, mime: imageMime, data: await blobToBase64(file) },
      uploadStatus(onStatus, name));
    return [`![${name}](/api/files/${r.id})`];
  }
  const audioMime = AUDIO_MIMES.has(file.type) ? file.type : AUDIO_EXT_MIME[ext];
  if (audioMime) {
    checkCap(file, FILE_MAX_BYTES, "파일");
    status(onStatus, `${name} 업로드 중… 0%`, "upload", 0);
    const r = await postFile({ name, mime: audioMime, data: await blobToBase64(file) },
      uploadStatus(onStatus, name));
    return [`<audio src="/api/files/${r.id}" controls preload="metadata"></audio>`];
  }
  const fileMime = FILE_MIMES.has(file.type) ? file.type : FILE_EXT_MIME[ext];
  if (fileMime) {
    checkCap(file, FILE_MAX_BYTES, "파일");
    status(onStatus, `${name} 업로드 중… 0%`, "upload", 0);
    const r = await postFile({ name, mime: fileMime, data: await blobToBase64(file) },
      uploadStatus(onStatus, name));
    if (fileMime === "application/pdf")
      return [`<pdf src="/api/files/${r.id}" title="${name.replace(/"/g, "")}" />`];
    return [`[📎 ${name}](/api/files/${r.id})`];
  }
  throw new Error(`${name}: 지원하지 않는 형식입니다 (${file.type || ext || "알 수 없음"})`);
}

export function pickMediaFiles(accept) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = accept;
    input.oncancel = () => resolve([]);
    input.onchange = () => resolve([...(input.files || [])]);
    input.click();
  });
}
