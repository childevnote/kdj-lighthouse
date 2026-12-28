// KDJ Lighthouse API (Cloudflare Pages _worker.js, advanced mode)
// 개인 단계: user_id=1 고정. 인증은 패스키(WebAuthn), 등록은 SETUP_CODE 필요.
// 자동화 쓰기 API(POST /reports, PUT /holdings/:id)는 Authorization: Bearer <API_TOKEN> 필요.

export const DEFAULT_USER_ID = 1;
export const SESSION_TTL_SEC = 30 * 24 * 3600;
export const CHALLENGE_TTL_SEC = 5 * 60;
export const KST_OFFSET_MS = 9 * 3600 * 1000;
export const EXTERNAL_FETCH_TIMEOUT_MS = 6000;

// CSP: 스크립트는 자기 출처 + 인라인 스크립트 2개(테마 초기화·로그인)의 해시만 허용.
// 인라인 스크립트를 수정하면 해시도 다시 계산해야 한다 (tests/security_hardening.test.mjs가 검증).
// 스타일은 인라인 style 속성이 많아 'unsafe-inline' 유지. 폰트는 Pretendard 공식 CDN(jsDelivr) 동적 서브셋.
// 폰트 CSS는 .min.css가 아니라 원본 .css를 쓴다 — jsDelivr 자동 압축본은 끝에
// sourceMappingURL=/sm/*.map을 붙여 개발자도구가 connect-src 'self'에 막혀 CSP 오류를 낸다.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'sha256-khPGEmeA4wLN/h5sBluAhWwqwp+v1sJKKyRhISDvTu8=' 'sha256-hW8KtFcamdKpNTyECOS0c+s9h35kU4d2O36vfmB6RZA='",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "font-src 'self' data: https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  // 임베드 허용 목록(rich.js embedSrc와 동일 범위) + 자기 출처 PDF iframe
  "frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com " +
    "https://player.vimeo.com https://platform.twitter.com https://www.instagram.com " +
    "https://www.google.com https://maps.google.com https://docs.google.com " +
    "https://drive.google.com https://www.figma.com https://codepen.io " +
    "https://open.spotify.com https://w.soundcloud.com https://www.loom.com " +
    "https://player.twitch.tv https://clips.twitch.tv https://www.tiktok.com " +
    "https://www.facebook.com https://codesandbox.io https://stackblitz.com " +
    "https://embed.music.apple.com https://widget.deezer.com https://www.mixcloud.com " +
    "https://airtable.com https://miro.com https://www.canva.com " +
    "https://www.redditmedia.com https://observablehq.com",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
].join("; ");

export const SECURITY_HEADERS = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), " +
    "publickey-credentials-get=(self), publickey-credentials-create=(self)",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

export const SAFE_INLINE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  // image/svg+xml은 스크립트 주입 방지로 inline 제외 (application/octet-stream +
  // attachment + nosniff로 다운로드 전용 서빙)
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "application/pdf",
  "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/x-wav",
  "audio/webm", "audio/flac", "audio/aac",
]);

// 편집기 미디어 업로드 상한 (원본 그대로 저장, DB 500MB 보호)
export const UPLOAD_IMAGE_MAX = 15 * 1024 * 1024;
export const UPLOAD_VIDEO_MAX = 20 * 1024 * 1024;
export const UPLOAD_IMAGE_MIMES = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
  "image/bmp", "image/svg+xml",
]);
// 재생 불가 형식(MKV/AVI 등)도 업로드는 받고 다운로드로 제공
export const UPLOAD_VIDEO_MIMES = new Set([
  "video/mp4", "video/webm", "video/quicktime", "video/x-matroska",
  "video/x-msvideo", "video/x-ms-wmv", "video/mpeg", "video/3gpp",
]);
export const UPLOAD_FILE_MAX = 20 * 1024 * 1024;
export const UPLOAD_FILE_MIMES = new Set([
  "application/pdf", "text/plain", "text/csv", "text/markdown",
  "application/zip", "application/json",
  "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/x-wav",
  "audio/webm", "audio/flac", "audio/aac",
]);

export const EVENT_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const EVENT_PRIORITIES = new Set(["중요도1", "중요도2", "기록"]);
export const EVENT_FOCUSES = new Set(["집중", "여유"]);
export const NOTE_KINDS = new Set(["qt", "sermon", "resume", "project", "worklog", "briefing", "mail", "memo", "admindoc"]);
export const SETTING_KEY_RE = /^[a-z0-9_.-]{1,64}$/i;

// 설정 키 정본 목록 (RULES.md). 범용 settings API는 아래 키만 쓴다.
// 전용 API·서버 내부 키는 범용 API로 조회·변경·삭제할 수 없다 (우회 차단).
export const PROTECTED_SETTING_KEYS = new Set([
  "session_version", "assets_seeded", "workout_plan", "weather_places", "news_stocks", "file_refs_backfilled", "workout_logs_migrated",
  "name_lock_backfilled", "name_alias_backfilled", "field_locks_backfilled", "note_columns", "condition_reset_at",
]);

export const D1_STORAGE_LIMIT_BYTES = 500 * 1024 ** 2; // 무료 플랜 DB당 한도
export const STORAGE_WARN_PCT = 50;

export const enc = new TextEncoder();
export const dec = new TextDecoder();
