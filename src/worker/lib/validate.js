// ============================================================================
// Layer 3: Validation & SQL Search Helpers
// ============================================================================
import {
  KST_OFFSET_MS,
  EVENT_DATE_RE,
  ISO_DATE_RE,
  EVENT_PRIORITIES,
  EVENT_FOCUSES,
  NOTE_KINDS,
} from "../config.js";

export const kstNow = () => new Date(Date.now() + KST_OFFSET_MS);
export function kstToday() {
  return new Date(Date.now() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

// 자릿수만이 아니라 실제 달력 날짜인지 검증한다 (2026-13-40, 2026-02-30 차단).
export function isValidDateStr(v) {
  if (typeof v !== "string" || !ISO_DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidDateTimeStr(v) {
  if (typeof v !== "string" || !EVENT_DATE_RE.test(v)) return false;
  if (!isValidDateStr(v.slice(0, 10))) return false;
  if (v.length > 10) {
    const hh = Number(v.slice(11, 13)), mm = Number(v.slice(14, 16));
    const ss = v.length > 16 ? Number(v.slice(17, 19)) : 0;
    if (hh > 23 || mm > 59 || ss > 59) return false;
  }
  return true;
}

export const likePat = (q) => "%" + String(q).replace(/[\\%_]/g, (c) => "\\" + c) + "%";

// 인덱스 친화적 ISO 날짜 범위 경계 헬퍼 (substr/COALESCE 제거용)
export function nextMonthIso(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export function addDaysIsoStr(ymd, delta) {
  const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function nextMinuteIso(ymhm) {
  const str = String(ymhm).slice(0, 16);
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})([T ])(\d{2}):(\d{2})$/);
  if (!m) return str + "\uffff";
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[5], +m[6] + 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}${m[4]}${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
}

export const snippetSql = (col) => `CASE WHEN instr(lower(COALESCE(${col}, '')), lower(?)) > 0
  THEN substr(${col}, max(1, instr(lower(${col}), lower(?)) - 40), 140)
  ELSE substr(COALESCE(${col}, ''), 1, 140) END`;

export function validatePriorityFocus(b) {
  if (b.priority != null && b.priority !== "" && !EVENT_PRIORITIES.has(b.priority)) {
    return "중요도(priority) 값이 올바르지 않습니다.";
  }
  if (b.focus != null && b.focus !== "" && !EVENT_FOCUSES.has(b.focus)) {
    return "집중(focus) 값이 올바르지 않습니다.";
  }
  return null;
}

export function validateEvent(b) {
  if (!b || !b.title || !String(b.title).trim()) return "제목을 입력해주세요.";
  if (!isValidDateTimeStr(b.date || "")) return "시작 날짜 형식이 올바르지 않습니다.";
  if (b.end_date && !isValidDateTimeStr(b.end_date)) return "종료 날짜 형식이 올바르지 않습니다.";
  if (b.end_date && b.end_date.slice(0, 10) < b.date.slice(0, 10)) return "종료일이 시작일보다 빠릅니다.";
  return null;
}

export const normalizeExpenseMemo = (v) =>
  typeof v === "string" && v.trim() ? v.trim() : null;

export function validateExpense(b) {
  if (!b || !b.name || !String(b.name).trim()) return "이름을 입력해주세요.";
  if (b.paid_at && !isValidDateTimeStr(String(b.paid_at).slice(0, 16))) {
    return "결제일시 형식이 올바르지 않습니다.";
  }
  for (const f of ["amount", "actual", "card_discount", "prime"]) {
    if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
      return `${f} 값은 숫자여야 합니다.`;
    }
    if (b[f] !== null && b[f] !== undefined && b[f] !== "" && Number(b[f]) < 0) {
      return `${f} 값은 0 이상이어야 합니다.`;
    }
  }
  // 실지출 산식 보장: 할인+적립은 결제 금액(또는 혜택 차감 전 기준액)을
  // 넘을 수 없다. 택시처럼 기준액(actual)이 0인 건은 amount 기준으로 본다.
  if (b.memo !== null && b.memo !== undefined && b.memo !== "") {
    if (typeof b.memo !== "string") return "메모는 문자열이어야 합니다.";
    if ([...b.memo.trim()].length > 100) return "메모는 최대 100자까지 입력할 수 있습니다.";
  }
  const benefit = (Number(b.card_discount) || 0) + (Number(b.prime) || 0);
  const base = Math.max(Number(b.amount) || 0, Number(b.actual) || 0);
  if (benefit > 0 && base > 0 && benefit > base) {
    return "할인+적립 합계가 결제 금액을 넘을 수 없습니다.";
  }
  return null;
}

export function validateNote(b, isUpdate = false) {
  if (!b || !b.title || !String(b.title).trim()) return "제목을 입력해주세요.";
  if (!isUpdate && !NOTE_KINDS.has(b.kind)) return "문서 종류(kind)가 올바르지 않습니다.";
  if (b.date && !isValidDateStr(b.date)) return "날짜 형식이 올바르지 않습니다.";
  if (b.body !== undefined && b.body !== null && typeof b.body !== "string") {
    return "본문은 문자열이어야 합니다.";
  }
  if (typeof b.meta === "string" && b.meta.trim() !== "") {
    try { JSON.parse(b.meta); } catch { return "메타데이터(meta) JSON 형식이 올바르지 않습니다."; }
  }
  return null;
}
