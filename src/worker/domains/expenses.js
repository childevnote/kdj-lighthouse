import { DEFAULT_USER_ID, enc } from "../config.js";
import {
  HttpError,
  json,
  readTextLimited,
  parseJsonBody,
  parsePositiveInt,
  pageParams,
  numOrNull,
  b64u,
  timingSafeEq,
} from "../lib/http.js";
import {
  isValidDateTimeStr,
  nextMonthIso,
  addDaysIsoStr,
  nextMinuteIso,
  normalizeExpenseMemo,
  validateExpense,
} from "../lib/validate.js";
import {
  uidOf,
  withUserDb,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  fetchRowById,
  ensureVersionColumns,
  versionConflict,
  versionGuardSql,
} from "../lib/db.js";
import {
  recordHistory,
  rowChangeDesc,
  recordRowChange,
  atomicWrite,
} from "../lib/history.js";
import {
  sessionValid,
  authRateRetryAfter,
  recordAuthFailure,
  clearAuthFailures,
  tooManyAttempts,
} from "../lib/auth.js";
import {
  ensureShortcutTokens,
  ensureBenefitLedger,
  ensureExpenseSource,
  parseNameAliases,
  withNameAlias,
  expenseNameKey,
  expenseNamesMatch6,
  expenseRowNameMatches6,
  EXPENSE_LOCKABLE_FIELDS,
  isFieldLocked,
  withLockedFields,
  expenseFieldEq,
} from "../lib/schema.js";
import {
  parseExpenseSms,
  parsePhotoExpenseOcr,
  normalizeMerchant,
  parseTossPointOcr,
  parseBenefitOcr,
} from "../lib/expense_parsers.js";

// ---- Expenses ----


// ---- 아이폰 단축어 전용 지출 추가·혜택 반영 ----
// 폰 단축어가 승인 문자 원문/혜택 화면 OCR 텍스트를 직접 POST하면 서버가 파싱한다.
// 전용 토큰은 이 두 엔드포인트(POST /api/shortcut/expense·/benefit)만 열 수 있고,
// DB에는 SHA-256 해시만 저장한다 (원문은 발급 응답에서 한 번만 표시).
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}


async function verifyShortcutToken(request, db) {
  const retryAfter = await authRateRetryAfter(db, "shortcut", request);
  if (retryAfter) return { denied: tooManyAttempts(retryAfter), userId: null };
  await ensureShortcutTokens(db);
  const header = request.headers.get("authorization") || "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const hash = presented ? await sha256Hex(presented) : "";
  const row = hash
    ? await db.prepare("SELECT user_id, token_hash FROM shortcut_tokens WHERE token_hash = ?").bind(hash).first()
    : null;
  const ok = !!row && !!hash && timingSafeEq(hash, row.token_hash);
  if (!ok) {
    // 사유 코드만 남긴다 (토큰 값·헤더 원문은 기록 금지). detail은
    // api_errors 메시지에 붙어 관리 페이지에서 구분할 수 있다.
    const anyToken = (!header || !header.startsWith("Bearer ") || !presented || /\s/.test(presented))
      ? true
      : !!(await db.prepare("SELECT 1 AS ok FROM shortcut_tokens LIMIT 1").first());
    const reason = !header ? "no_header"
      : !header.startsWith("Bearer ") ? "bad_scheme"
      : !presented ? "empty_token"
      : /\s/.test(presented) ? "token_has_space"
      : !anyToken ? "no_token_issued"
      : "token_mismatch";
    await recordAuthFailure(db, "shortcut", request);
    return { denied: json({ error: "unauthorized", detail: `shortcut_auth:${reason}` }, 401), userId: null };
  }
  await clearAuthFailures(db, "shortcut", request);
  return { denied: null, userId: Number(row.user_id) || DEFAULT_USER_ID };
}

async function touchShortcutToken(db) {
  await db.prepare("UPDATE shortcut_tokens SET last_used_at = ? WHERE user_id = ?")
    .bind(new Date().toISOString(), uidOf(db)).run().catch(() => {});
}


// 진단 요약 문자열 (원문·값·이름 없음). 성공·실패 기록이 같은 형식을 쓴다.
const photoDiagSummary = (diag) => diag
  ? ` · 모드 ${diag.mode}${diag.uncertain ? ` · 불확실 ${diag.uncertain}` : ""}` +
    ` · 날짜 ${diag.dates} · 라벨 ${diag.labels} · 음수 ${diag.neg_amounts} · 양수 ${diag.pos_amounts}` +
    ` · 패턴 ${diag.pattern}` + (diag.segs ? ` · 구간 ${diag.segs}` : "")
  : "";
const tossPointZeroSummary = (tp) =>
  `혜택 반영 0건 · 제외 ${tp.skipped}건 ` +
  `(귀속불가 ${tp.skipped_reasons.unattributable} · 포인트결제 ${tp.skipped_reasons.point_payment} · ` +
  `금액없음 ${tp.skipped_reasons.no_amount} · 가맹점없음 ${tp.skipped_reasons.no_merchant} · 날짜없음 ${tp.skipped_reasons.no_date}) ` +
  `제목 ${tp.diag?.titles ?? "?"} · 금액토큰 ${tp.diag?.amounts ?? "?"} · 맨숫자 ${tp.diag?.bare_numbers ?? "?"} · 패턴 ${tp.diag?.pattern || ""}`;

// 사진 OCR 지출 일괄 기록. 중복 규칙 (사용자 지시 2026-12-21):
// 날짜/가격이 같으면 같은 건으로 친다 (이름은 비교하지 않음).
// - 일시까지 있는 건(신한·KB): 같은 분+금액 기존 행, 또는 시간 없이(00:00)
//   기록된 같은 날+금액 행(토스 사진분)과 매칭한다. 후자는 실제 시간으로 승격한다.
// - 날짜만 있는 건(토스): 같은 날+금액 기존 행과 매칭한다.
// - 같은 날짜·금액이 여러 건이면 이름이 맞는 기존 행을 먼저 매칭하고,
//   남은 사진 항목은 남은 기존 행과 등록순↔등장 순서로 1:1 매칭해
//   이름 교체하며, 그래도 남으면 새 행으로 기록한다. 이름이 맞는 행이
//   있는데 다른 항목이 먼저 차지해 신규 기록이 막히는 경우를 없앤다.
// - 이름 교체: 사진 속 이름으로 바꾸되, 페이 이름 같은 일반명으로 구체적인
//   가맹점명을 덮지 않는다 (KB 행의 상대 이름이 페이명인 경우 등).
// 이름·시간 교체 시 출처·혜택·유형 등 다른 필드는 유지하고 변경 기록에 남긴다.
// - 수동 수정으로 잠긴 이름(name_locked)은 사진 이름으로 교체하지 않는다.
// - 승인 문자 절단 이름(최대 6글자)은 사진 전체 이름과 앞 6글자가 맞으면
//   같은 건으로 본다. 수동 수정된 행은 수정 전 이름(별칭)의 앞 6글자와
//   사진 이름 앞 6글자가 맞을 때 같은 건으로 본다. 잠기지 않은 절단
//   이름은 사진 전체 이름으로 교체하고, 전체 이름이 절단 이름으로
//   되돌아가는 교체는 하지 않는다.
// 깨진 이름 판정: 퍼센트·@·한자·기호 덩어리가 섞인 OCR 이름은
// 기존의 멀쩡한 이름을 덮지 않는다.
const isBrokenExpenseName = (name) => {
  const n = String(name || "").trim();
  return !n || /%|@|[\u3400-\u9fff]/.test(n) ||
    /(?:^|\s)[^\p{L}\p{N}\s]{2,}(?:\s|$)/u.test(n) ||
    !/[가-힣A-Za-z]/.test(n);
};
const GENERIC_EXPENSE_NAMES = /^(송금|토스페이|카카오페이|네이버페이|페이코|페이스페이|비바리퍼블리카|신한카드|삼성카드|현대카드|롯데카드|우리카드|하나카드|국민카드|농협카드)$/;
export async function handlePhotoExpenses(db, items, format, skipped = 0, diag = null) {
  await ensureVersionColumns(db);
  let created = 0, duplicate = 0, renamed = 0;
  // 매칭은 배치 전체를 보고 먼저 배정한다 (순차 처리하면 이름이 맞는
  // 기존 행을 앞 항목이 차지해 뒤 항목의 신규 기록이 막힐 수 있음).
  const coreName = (s) => String(s || "").split(/[|ㅣ]/)[0].trim();
  const timeOk = (item, r) => item.dateOnly
    || r.paid_at.slice(0, 16) === item.paid_at.slice(0, 16)
    || r.paid_at.slice(11, 16) === "00:00"
    || r.paid_at.slice(0, 10) !== item.paid_at.slice(0, 10)
    || Number(r.amount) !== Number(item.amount)
    || isFieldLocked(r, "paid_at");
  // 배치 전체 날짜 범위를 1회 쿼리로 선조회해 N+1 제거
  let minDay = null, maxDay = null;
  for (const item of items) {
    const d = item.paid_at.slice(0, 10);
    if (!minDay || d < minDay) minDay = d;
    if (!maxDay || d > maxDay) maxDay = d;
  }
  const windowRows = minDay ? (await db.prepare(
    `SELECT * FROM expenses WHERE user_id = ?
       AND paid_at >= ? AND paid_at < ? ORDER BY id`
  ).bind(uidOf(db), addDaysIsoStr(minDay, -7), addDaysIsoStr(maxDay, 8)).all()).results : [];
  const candidates = [];
  for (const item of items) {
    // 금액/결제일시를 수동 수정한 행은 날짜+금액이 어긋나도 이름이 맞으면
    // 같은 건으로 본다 (새 행 중복 생성 방지, 잠긴 필드는 아래서 안 건드림).
    const itemDay = item.paid_at.slice(0, 10);
    const winStart = addDaysIsoStr(itemDay, -7);
    const winEnd = addDaysIsoStr(itemDay, 8);
    candidates.push(windowRows.filter((r) => {
      const rp = r.paid_at || "";
      if (rp < winStart || rp >= winEnd) return false;
      const sameDate = rp.slice(0, 10) === itemDay;
      const sameAmount = Number(r.amount) === Number(item.amount);
      if (!sameDate && !sameAmount) return false;
      if (sameDate && sameAmount) return true;
      const nameOk = expenseRowNameMatches6(r, item.name);
      return nameOk && ((sameDate && isFieldLocked(r, "amount")) ||
        (sameAmount && isFieldLocked(r, "paid_at")) ||
        (isFieldLocked(r, "amount") && isFieldLocked(r, "paid_at")));
    }));
  }
  const consumed = new Set();
  const matches = new Array(items.length).fill(null);
  // 1차: 이름이 맞는 기존 행 먼저 (같은 분 > 00:00 행 > 그 외 순).
  // 이름 일치는 현재 이름·별칭의 앞 6글자까지 본다 (승인 문자 절단 이름).
  // 정확히 같은 이름이 있으면 그 행을 절단 이름 행보다 먼저 쓴다.
  items.forEach((item, i) => {
    const named = candidates[i].filter((r) => !consumed.has(r.id) && timeOk(item, r)
      && expenseRowNameMatches6(r, item.name));
    const exact = named.filter((r) => coreName(r.name) === coreName(item.name));
    const rows = exact.length ? exact : named;
    const match = rows.find((r) => !item.dateOnly
        && r.paid_at.slice(0, 16) === item.paid_at.slice(0, 16))
      || rows.find((r) => r.paid_at.slice(11, 16) === "00:00")
      || rows[0] || null;
    if (match) { matches[i] = match; consumed.add(match.id); }
  });
  // 2차: 남은 항목은 남은 기존 행과 순서대로 매칭 (이름 교체), 없으면 신규
  items.forEach((item, i) => {
    if (matches[i]) return;
    const rows = candidates[i].filter((r) => !consumed.has(r.id));
    let match = null;
    if (!item.dateOnly) {
      match = rows.find((r) => r.paid_at.slice(0, 16) === item.paid_at.slice(0, 16))
        || rows.find((r) => r.paid_at.slice(11, 16) === "00:00")
        || rows.find((r) => r.paid_at.slice(0, 10) !== item.paid_at.slice(0, 10)
            || Number(r.amount) !== Number(item.amount)
            || (isFieldLocked(r, "paid_at") && expenseRowNameMatches6(r, item.name)))
        || null;
    } else {
      match = rows[0] || null;
    }
    if (match) { matches[i] = match; consumed.add(match.id); }
  });
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const match = matches[idx];
    if (match) {
      consumed.add(match.id);
      duplicate++;
      const sets = [], binds = [], vals = {};
      const genericNew = GENERIC_EXPENSE_NAMES.test(item.name.trim());
      const genericOld = GENERIC_EXPENSE_NAMES.test((match.name || "").trim());
      const brokenNew = isBrokenExpenseName(item.name);
      const brokenOld = isBrokenExpenseName(match.name);
      // 앞 6글자가 같은데 사진 이름이 더 짧으면 절단 이름으로 되돌리지 않는다.
      const truncatedNew = expenseNamesMatch6(match.name, item.name) &&
        [...expenseNameKey(match.name)].length > [...expenseNameKey(item.name)].length;
      if (!isFieldLocked(match, "name") && match.name !== item.name && !(genericNew && !genericOld) &&
          !(brokenNew && !brokenOld) && !truncatedNew) {
        sets.push("name = ?"); binds.push(item.name); vals.name = item.name; renamed++;
      }
      if (!item.dateOnly && !isFieldLocked(match, "paid_at") &&
          match.paid_at.slice(11, 16) === "00:00") {
        sets.push("paid_at = ?"); binds.push(item.paid_at); vals.paid_at = item.paid_at;
      }
      // 토스 상세 내역의 결제방법·캐시백은 그 건의 확정값이다. 종류는
      // 잠기지 않았으면 맞추고, 캐시백은 적립 칸에 한 번만 반영한다
      // (재전송해도 더하지 않고, 기존 적립이 더 크면 내리지 않는다).
      if (item.methodAuthoritative && !isFieldLocked(match, "method") &&
          match.method !== item.method) {
        sets.push("method = ?"); binds.push(item.method); vals.method = item.method;
      }
      // 토스 송금 상세의 카테고리는 그 건의 확정 유형이다. 잠기지 않았으면 맞춘다.
      if (item.categoryAuthoritative && !isFieldLocked(match, "category") &&
          match.category !== item.category) {
        sets.push("category = ?"); binds.push(item.category); vals.category = item.category;
      }
      if (Number(item.prime) > 0 && !isFieldLocked(match, "prime") &&
          Number(item.prime) > Number(match.prime || 0)) {
        sets.push("prime = ?"); binds.push(Number(item.prime));
        vals.prime = Number(item.prime);
      }
      if (sets.length) {
        // 단축어 수정도 version을 올려 옛 화면 저장이 충돌로 걸리게 한다.
        sets.push("version = version + 1", "updated_at = datetime('now')");
        const after = { ...match, ...vals, version: (match.version ?? 1) + 1 };
        await atomicWrite(db, [{
          sql: `UPDATE expenses SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`,
          binds: [...binds, uidOf(db), match.id],
        }], [rowChangeDesc("단축어", "expenses", match, after, null, true)]);
      }
      continue;
    }
    const row = { id: null, user_id: uidOf(db), name: item.name, paid_at: item.paid_at,
      amount: item.amount, actual: item.taxi ? 0 : item.amount,
      card_discount: 0, prime: Number(item.prime) || 0,
      category: item.category, method: item.method,
      io: "지출", month: item.paid_at.slice(0, 7), notion_url: null,
      source: "사진입력", name_locked: 0, name_aliases: null, locked_fields: null,
      version: 1 };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
        category, method, io, month, notion_url, source)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, '지출', ?, NULL, '사진입력')`,
      binds: [uidOf(db), item.name, item.paid_at, item.amount,
        item.taxi ? 0 : item.amount, Number(item.prime) || 0,
        item.category, item.method, item.paid_at.slice(0, 7)],
    }], [rowChangeDesc("단축어", "expenses", null, row, null, false, true)]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    consumed.add(rowId); // 같은 배치의 다음 동일 건이 방금 만든 행과 매칭되지 않게
    created++;
  }
  await touchShortcutToken(db);
  await recordHistory(db, {
    actor: "단축어", entity: "shortcut-expense", entityId: null,
    menu: "지출", title: "단축어 사진 지출 기록", action: "생성",
    summary: `사진 지출 기록 ${created}건 · 중복 ${duplicate}건 (이름 교체 ${renamed}건 · 제외 ${skipped}건)` +
      photoDiagSummary(diag),
    before: null, after: null,
  }).catch(() => {});
  return json({ ok: true, format: format || null, parsed: items.length, created, duplicate, renamed, skipped, diag });
}

// 단축어 본문은 JSON { "text": "..." } 한 가지 형식만 받는다.
async function parseShortcutText(request) {
  const raw = await readTextLimited(request, 256 * 1024).catch((e) => {
    if (e instanceof HttpError) throw e;
    return "";
  });
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      typeof parsed.text !== "string") return null;
  return parsed.text;
}

export async function handleShortcutExpense(request, env, db) {
  const auth = await verifyShortcutToken(request, db);
  if (auth.denied) return auth.denied;
  db = withUserDb(db, auth.userId);
  await ensureExpenseSource(db);

  const text = await parseShortcutText(request);
  if (text === null) {
    return json({ error: '본문은 JSON { "text": "..." } 형식이어야 합니다.' }, 422);
  }
  let item = null;
  // 토스 포인트 내역 폼이면 지출 기록이 아니라 프라임 적립 반영으로 보낸다.
  const tossPoint = parseTossPointOcr(text.slice(0, 20000));
  if (tossPoint.isForm) {
    await ensureBenefitLedger(db);
    if (!tossPoint.items.length) {
      await recordHistory(db, {
        actor: "단축어", entity: "shortcut-benefit", entityId: null,
        menu: "지출", title: "단축어 혜택 반영", action: "수정",
        summary: tossPointZeroSummary(tossPoint),
        before: null, after: null,
      }).catch(() => {});
    }
    await touchShortcutToken(db);
    const result = await applyBenefitItems(db, tossPoint.items);
    return json({ ok: true, format: "toss-point", parsed: tossPoint.items.length,
      ...result, skipped: result.skipped + tossPoint.skipped,
      skipped_reasons: tossPoint.skipped_reasons, diag: tossPoint.diag });
  }
  // 사진 OCR(카드이용내역/토스 내역 화면)이면 건별로 나눠 기록한다.
  const photo = parsePhotoExpenseOcr(text.slice(0, 20000));
  if (photo.items.length) {
    return handlePhotoExpenses(db, photo.items, photo.format, photo.skipped || 0, photo.diag || null);
  }
  if (photo.format) {
    // 사진 화면으로 인식됐지만 한 건도 못 나눈 경우: 문자 파서로 떨어져
    // 전체가 한 행으로 합쳐지는 사고를 막고 진단 정보를 돌려준다.
    // 안전 모드로 전부 제외된 경우도 토큰 패턴을 변경 기록에 남긴다.
    if (photo.diag) {
      await recordHistory(db, {
        actor: "단축어", entity: "shortcut-expense", entityId: null,
        menu: "지출", title: "단축어 사진 지출 기록", action: "생성",
        summary: `사진 지출 기록 0건 · 제외 ${photo.skipped || 0}건` +
          photoDiagSummary(photo.diag),
        before: null, after: null,
      }).catch(() => {});
    }
    return json({ ok: false, format: photo.format, parsed: 0, created: 0,
      duplicate: 0, renamed: 0, skipped: photo.skipped || 0, diag: photo.diag || null,
      error: "사진에서 지출 건을 나누지 못했습니다." }, 422);
  }
  const r = parseExpenseSms(text.slice(0, 2000));
  if (r.skip) return json({ ok: true, skipped: r.skip });
  if (r.fail) return json({ error: `문자 파싱 실패: ${r.fail}` }, 422);
  item = r.item;

  // 중복 방지: 같은 금액 + 분 단위 일시 + 이름 일치. 문자 이름은 최대
  // 6글자 절단본이라 기존 전체 이름·수동 수정 전 별칭과 앞 6글자가
  // 맞으면 같은 건으로 본다 (전방 일치도 그대로 인정).
  const paidMin = item.paid_at.slice(0, 16);
  const dupRows = (await db.prepare(
    "SELECT * FROM expenses WHERE user_id = ? AND paid_at >= ? AND paid_at < ?"
  ).bind(uidOf(db), paidMin, nextMinuteIso(paidMin)).all()).results;
  const isDup = dupRows.some((r) => {
    const rn = r.name || "";
    return (expenseRowNameMatches6(r, item.name) ||
      item.name.startsWith(rn) || rn.startsWith(item.name)) &&
      (Number(r.amount) === Number(item.amount) || isFieldLocked(r, "amount"));
  });
  if (isDup) return json({ ok: true, duplicate: true });

  await ensureVersionColumns(db);
  const created = { id: null, user_id: uidOf(db), name: item.name, paid_at: item.paid_at,
    amount: item.amount, actual: item.taxi ? 0 : item.amount,
    card_discount: 0, prime: 0, category: item.category, method: item.method,
    io: "지출", month: item.paid_at.slice(0, 7), notion_url: null,
    source: "자동입력", name_locked: 0, name_aliases: null, locked_fields: null,
    version: 1 };
  const results = await atomicWrite(db, [{
    sql: `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
      category, method, io, month, notion_url, source)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, '지출', ?, NULL, '자동입력')`,
    binds: [uidOf(db), item.name, item.paid_at, item.amount,
      item.taxi ? 0 : item.amount, item.category, item.method,
      item.paid_at.slice(0, 7)],
  }], [rowChangeDesc("단축어", "expenses", null, created, null, false, true)]);
  const rowId = Number(results[0]?.meta?.last_row_id);
  await touchShortcutToken(db);
  return json({
    ok: true, id: rowId,
    name: item.name, amount: item.amount, paid_at: item.paid_at,
  });
}

// ---- 혜택 화면 OCR 텍스트 반영 ----
// 단축어가 혜택 화면 스크린샷을 OCR 텍스트로 바꿔 POST하면 항목을 파싱해
// 기존 지출 행의 card_discount(할인)/prime(캐시백·적립)에 반영한다.
// 같은 라인 재전송은 원장(shortcut_benefit_lines)으로 멱등 처리하고,
// 필드 값은 원장 합계와 기존 값 중 큰 쪽으로만 움직인다 (작아지는 덮어쓰기 금지).

export async function handleShortcutBenefit(request, env, db) {
  const auth = await verifyShortcutToken(request, db);
  if (auth.denied) return auth.denied;
  db = withUserDb(db, auth.userId);
  await touchShortcutToken(db);
  await ensureExpenseSource(db); // 이름 별칭 컬럼·소급 보장 후 매칭
  await ensureBenefitLedger(db);
  const text = await parseShortcutText(request);
  if (text === null) {
    return json({ error: '본문은 JSON { "text": "..." } 형식이어야 합니다.' }, 422);
  }
  const tossPoint = parseTossPointOcr(text.slice(0, 20000));
  const items = tossPoint.isForm ? tossPoint.items : parseBenefitOcr(text.slice(0, 20000));
  if (tossPoint.isForm && !items.length) {
    // 반영 0건이어도 개수 진단을 기록해 다음 실패 지점을 구분할 수 있게 한다.
    await recordHistory(db, {
      actor: "단축어", entity: "shortcut-benefit", entityId: null,
      menu: "지출", title: "단축어 혜택 반영", action: "수정",
      summary: tossPointZeroSummary(tossPoint),
      before: null, after: null,
    }).catch(() => {});
    return json({ ok: true, format: "toss-point", parsed: 0, applied: 0,
      skipped: tossPoint.skipped, unmatched: 0,
      skipped_reasons: tossPoint.skipped_reasons, diag: tossPoint.diag });
  }
  if (!items.length) {
    // 값 없이 개수만 남겨 본문이 비었는지/형식이 다른지 구분한다.
    const diag = `len=${text.length} lines=${text.split(/\r?\n/).filter(Boolean).length}` +
      ` dates=${(text.match(/\d{4}\s*[.\-/]\s*\d{1,2}\s*[.\-/]\s*\d{1,2}/g) || []).length}` +
      ` amounts=${(text.match(/\d[\d,]*\s*원/g) || []).length}` +
      ` kinds=${(text.match(/할인|캐시백|적립/g) || []).length}`;
    return json({
      error: "혜택 항목을 찾지 못했습니다.",
      detail: `benefit_parse_empty ${diag}`,
    }, 422);
  }

  const result = await applyBenefitItems(db, items);
  if (tossPoint.isForm) {
    return json({ ok: true, format: "toss-point", parsed: items.length,
      ...result, skipped: result.skipped + tossPoint.skipped,
      skipped_reasons: tossPoint.skipped_reasons, diag: tossPoint.diag });
  }
  return json({ ok: true, ...result });
}

// 혜택 항목 적용 코어: 원장 멱등 + 구성요소 합산(필드는 원장 합계와 기존 값 중 큰 쪽)
async function applyBenefitItems(db, items) {
  await ensureVersionColumns(db);
  let applied = 0, skipped = 0, unmatched = 0, dateFallback = 0;
  const unmatchedReasons = { no_row_same_day: 0, merchant_mismatch: 0 };
  const seen = new Set();
  // 필드 재조정: 원장 합계와 기존 값 중 큰 쪽 (수동으로 올린 값은 내리지
  // 않고, 수동으로 0으로 되돌린 값은 원장 합계로 복원한다). 지출 금액 캡.
  // pendingDescs(원장 정리·추가)와 필드 재계산·history를 한 batch로 묶는다.
  // 정리만 되고 재계산이 실패해 부풀려진 값이 영구 고정되는 일을 막는다.
  // ledgerSum은 pendingDescs 적용 후의 원장 합계 (호출 쪽이 계산).
  const reconcile = async (row, kind, force = false, pendingDescs = [], ledgerSum = null) => {
    // 수동 수정으로 잠긴 혜택 필드는 재전송 복원·강제 재계산보다 잠금이 우선.
    if (isFieldLocked(row, kind === "discount" ? "card_discount" : "prime")) {
      if (pendingDescs.length) await atomicWrite(db, pendingDescs);
      return false;
    }
    let sum = ledgerSum;
    if (sum == null) {
      const sumRow = await db.prepare(
        "SELECT COALESCE(SUM(amount), 0) AS s FROM shortcut_benefit_lines WHERE user_id = ? AND expense_id = ? AND kind = ?"
      ).bind(uidOf(db), row.id, kind).first();
      sum = Number(sumRow?.s) || 0;
    }
    const field = kind === "discount" ? "card_discount" : "prime";
    const cap = Number(row.amount) > 0 ? Number(row.amount) : Infinity;
    // force: 이중 기록을 정리한 경우라 부풀려진 기존 값을 원장 합계로 되돌린다.
    const next = Math.min(cap, force
      ? sum
      : Math.max(Number(row[field]) || 0, sum));
    if (next === (Number(row[field]) || 0)) {
      if (pendingDescs.length) await atomicWrite(db, pendingDescs);
      return false;
    }
    // 혜택 반영도 version을 올려 옛 화면 저장이 충돌로 걸리게 한다.
    const after = { ...row, [field]: next, version: (row.version ?? 1) + 1 };
    await atomicWrite(db, [...pendingDescs, {
      sql: `UPDATE expenses SET ${field} = ?, version = version + 1,
              updated_at = datetime('now') WHERE user_id = ? AND id = ?`,
      binds: [next, uidOf(db), row.id],
    }], [rowChangeDesc("단축어", "expenses", row, after, null, true)]);
    return true;
  };
  // 구성요소 동등 판정: 같은 행·같은 종류·같은 금액에서 구성요소가 같거나
  // 한쪽이 미상(혜택 화면 폼·구 원장) 또는 일반명(캐시백/적립)이면 같은
  // 돈으로 본다. 해시만으로는 날짜 ±1일·가맹점 표기 차이·폼 차이로 같은
  // 구성요소가 다른 해시가 돼 이중 합산되므로, 행 기준 논리 중복을 막는다.
  const normComponent = (c) => String(c || "").replace(/\s+/g, "");
  const componentEquivalent = (a, b) => {
    const x = normComponent(a), y = normComponent(b);
    if (!x || !y || x === y) return true;
    // 일반명은 같은 계열(캐시백↔캐시백, 적립↔적립) 안에서만 동등으로 본다.
    if (x === "캐시백") return y.includes("캐시백");
    if (y === "캐시백") return x.includes("캐시백");
    if (x === "적립") return y.includes("적립");
    if (y === "적립") return x.includes("적립");
    return false;
  };
  // 같은 행·종류·금액 그룹의 이중 원장 기록 정리 (가장 먼저 기록된 것만 유지).
  // 정리 건수를 돌려주면 호출 쪽이 필드를 원장 합계로 강제 재계산한다.
  // 삭제 문장만 만들어 돌려준다. 실제 실행은 재계산과 같은 batch에서 한다.
  // 같은 행·종류의 원장 전체를 1회(커버링 인덱스)로 읽어 합계와 이중 기록 정리를 함께 계산한다.
  const inspectLedger = async (row, kind, amount) => {
    const allLines = (await db.prepare(
      `SELECT line_hash, amount, component FROM shortcut_benefit_lines
        WHERE user_id = ? AND expense_id = ? AND kind = ?
        ORDER BY created_at, line_hash`
    ).bind(uidOf(db), row.id, kind).all()).results;
    let totalSum = 0;
    const kept = [];
    const descs = [];
    for (const line of allLines) {
      totalSum += Number(line.amount) || 0;
      if (Number(line.amount) !== Number(amount)) continue;
      if (kept.some((k) => componentEquivalent(k.component, line.component))) {
        descs.push({
          sql: "DELETE FROM shortcut_benefit_lines WHERE user_id = ? AND line_hash = ?",
          binds: [uidOf(db), line.line_hash],
        });
      } else kept.push(line);
    }
    return { totalSum, removed: descs.length, kept, descs };
  };
  // 배치 전체의 해시·지출 후보(±1일)를 선조회해 항목별 N+1 왕복을 제거한다.
  const prepared = [];
  let minDate = null, maxDate = null;
  for (const item of items) {
    const hash = await sha256Hex(
      [item.date, normalizeMerchant(item.merchant), item.amount, item.kind,
       ...(item.component ? [item.component] : [])].join("|"));
    if (seen.has(hash)) { skipped++; continue; }
    seen.add(hash);
    prepared.push({ item, hash });
    if (!minDate || item.date < minDate) minDate = item.date;
    if (!maxDate || item.date > maxDate) maxDate = item.date;
  }
  const dupByHash = new Map();
  const expById = new Map();
  const expByDay = new Map();
  const dirtyExpIds = new Set();
  if (prepared.length) {
    const hashChunks = [];
    for (let i = 0; i < prepared.length; i += 80) {
      hashChunks.push(prepared.slice(i, i + 80).map((p) => p.hash));
    }
    const [hashResults, windowExpenses] = await Promise.all([
      Promise.all(hashChunks.map((chunk) => db.prepare(
        `SELECT line_hash, expense_id, kind FROM shortcut_benefit_lines
         WHERE user_id = ? AND line_hash IN (${chunk.map(() => "?").join(",")})`
      ).bind(uidOf(db), ...chunk).all().then((r) => r.results))),
      db.prepare(
        `SELECT * FROM expenses WHERE user_id = ?
           AND paid_at >= ? AND paid_at < ? ORDER BY id`
      ).bind(uidOf(db), addDaysIsoStr(minDate, -1), addDaysIsoStr(maxDate, 2)).all().then((r) => r.results),
    ]);
    for (const chunkRows of hashResults) {
      for (const r of chunkRows) dupByHash.set(r.line_hash, r);
    }
    for (const r of windowExpenses) {
      expById.set(r.id, r);
      const day = String(r.paid_at || "").slice(0, 10);
      if (!expByDay.has(day)) expByDay.set(day, []);
      expByDay.get(day).push(r);
    }
  }
  const coreOf = (s) => normalizeMerchant(String(s || "").split(/[|·•・]/)[0]);
  for (const { item, hash } of prepared) {
    const dup = dupByHash.get(hash) || null;
    // 해시가 같으면 그 원장 라인의 행을 그대로 쓴다. 행이 지워졌으면
    // 고아 원장 라인을 지우고 새로 매칭한다.
    let hashRow = null;
    if (dup) {
      hashRow = dirtyExpIds.has(dup.expense_id)
        ? await fetchRowById(db, "expenses", dup.expense_id)
        : (expById.get(dup.expense_id) ?? await fetchRowById(db, "expenses", dup.expense_id));
      if (!hashRow) {
        await db.prepare(
          "DELETE FROM shortcut_benefit_lines WHERE user_id = ? AND line_hash = ?"
        ).bind(uidOf(db), hash).run();
      } else {
        expById.set(hashRow.id, hashRow);
        dirtyExpIds.delete(hashRow.id);
      }
    }
    const target = normalizeMerchant(item.merchant);
    const targetCore = coreOf(item.merchant);
    const pickFrom = (rows, strict) => {
      const scored = rows.map((r) => {
        // 현재 이름 + 수동 수정 전 별칭(A)을 함께 본다
        let score = 0;
        for (const nm of [r.name, ...parseNameAliases(r)]) {
          const rn = normalizeMerchant(nm);
          const rc = coreOf(nm);
          if (rn && rn === target) score = Math.max(score, 3);
          else if (rc && targetCore && rc === targetCore) score = Math.max(score, 2);
          else if (!strict && rn && target && (rn.includes(target) || target.includes(rn))) {
            score = Math.max(score, 1);
          }
        }
        return { r, score };
      }).filter((x) => x.score > 0);
      if (!scored.length) return null;
      const best = Math.max(...scored.map((x) => x.score));
      const top = scored.filter((x) => x.score === best);
      if (strict && top.length !== 1) return null;
      return top[0].r;
    };
    const rows = expByDay.get(item.date) || [];
    let row = hashRow || pickFrom(rows, false);
    if (!row) {
      const near = [
        ...(expByDay.get(addDaysIsoStr(item.date, -1)) || []),
        ...rows,
        ...(expByDay.get(addDaysIsoStr(item.date, 1)) || []),
      ].sort((a, b) => a.id - b.id);
      row = pickFrom(near, true);
      if (row) dateFallback++;
    }
    if (!row) { unmatched++; unmatchedReasons[rows.length ? "merchant_mismatch" : "no_row_same_day"]++; continue; }
    // 같은 배치 앞 항목이 이미 갱신한 행이면 최신 스냅샷을 읽어 version·합계를 맞춘다
    if (dirtyExpIds.has(row.id)) {
      row = await fetchRowById(db, "expenses", row.id) || row;
      expById.set(row.id, row);
      dirtyExpIds.delete(row.id);
    }
    // 수동 수정으로 잠긴 혜택 필드는 원장 기록·정리·반영 모두 하지 않는다.
    if (isFieldLocked(row, item.kind === "discount" ? "card_discount" : "prime")) {
      skipped++; continue;
    }
    // 행 기준 논리 중복: 날짜·표기·폼이 달라 해시가 달라도 같은 행·같은
    // 종류·같은 금액·같은(또는 미상/일반명) 구성요소는 한 번만 합산한다.
    // 기존 이중 기록이 있으면 여기서 정리하고 필드를 강제 재계산한다.
    const { totalSum, removed, kept, descs: cleanupDescs } =
      await inspectLedger(row, item.kind, item.amount);
    // 정리(삭제) 적용 후 원장 합계
    const ledgerSum = totalSum - removed * item.amount;
    const existing = kept
      .find((l) => componentEquivalent(l.component, item.component));
    if (existing) {
      const pending = [...cleanupDescs];
      // 구성요소 미상이던 구 원장 라인은 이번 항목 구성요소로 채워 둔다.
      if (!normComponent(existing.component) && normComponent(item.component)) {
        pending.push({
          sql: "UPDATE shortcut_benefit_lines SET component = ? WHERE user_id = ? AND line_hash = ?",
          binds: [item.component, uidOf(db), existing.line_hash],
        });
      }
      // 중복이어도 재조정: 수동 0 복원, 이중 기록 정리 시 강제 재계산.
      const changed = await reconcile(row, item.kind, removed > 0, pending, ledgerSum);
      if (changed) { applied++; dirtyExpIds.add(row.id); }
      else skipped++;
      continue;
    }
    await reconcile(row, item.kind, removed > 0, [...cleanupDescs, {
      sql: `INSERT INTO shortcut_benefit_lines
         (user_id, line_hash, expense_id, kind, amount, component, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      binds: [uidOf(db), hash, row.id, item.kind, item.amount,
        item.component || null, new Date().toISOString()],
    }], ledgerSum + item.amount);
    dirtyExpIds.add(row.id);
    applied++;
  }
  // 요약 기록은 개수만 남긴다 (행 단위 기록은 위 recordRowChange)
  await recordHistory(db, {
    actor: "단축어", entity: "shortcut-benefit", entityId: null,
    menu: "지출", title: "단축어 혜택 반영", action: "수정",
    summary: `혜택 반영 ${applied}건 · 중복 스킵 ${skipped}건 · 미매칭 ${unmatched}건`,
    before: null, after: null,
  }).catch(() => {});
  return { applied, skipped, unmatched, unmatched_reasons: unmatchedReasons,
    date_fallback: dateFallback };
}

// 관리 페이지 토큰 발급/재발급/폐기 (로그인 세션 전용)
export async function handleAdminShortcutToken(request, env, db) {
  if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
  await ensureShortcutTokens(db);
  if (request.method === "GET") {
    const row = await db.prepare(
      "SELECT created_at, last_used_at FROM shortcut_tokens WHERE user_id = ?")
      .bind(uidOf(db)).first();
    return json({
      exists: !!row,
      created_at: row?.created_at || null,
      last_used_at: row?.last_used_at || null,
    });
  }
  if (request.method === "POST") {
    const existed = await db.prepare(
      "SELECT user_id FROM shortcut_tokens WHERE user_id = ?").bind(uidOf(db)).first();
    const token = "kdj_sc_" + b64u(crypto.getRandomValues(new Uint8Array(32)));
    await db.prepare(
      `INSERT INTO shortcut_tokens (user_id, token_hash, created_at, last_used_at)
       VALUES (?, ?, ?, NULL)
       ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash,
         created_at = excluded.created_at, last_used_at = NULL`
    ).bind(uidOf(db), await sha256Hex(token), new Date().toISOString()).run();
    // 기록에는 토큰·해시를 남기지 않는다
    await recordHistory(db, {
      actor: "사용자", entity: "shortcut-token", entityId: null,
      menu: "관리", title: "단축어 토큰",
      action: existed ? "수정" : "생성",
      summary: existed ? "단축어 토큰 재발급 (이전 토큰 무효)" : "단축어 토큰 발급",
      before: null, after: null,
    });
    return json({ ok: true, token });
  }
  if (request.method === "DELETE") {
    const res = await db.prepare("DELETE FROM shortcut_tokens WHERE user_id = ?")
      .bind(uidOf(db)).run();
    if (res.meta?.changes) {
      await recordHistory(db, {
        actor: "사용자", entity: "shortcut-token", entityId: null,
        menu: "관리", title: "단축어 토큰", action: "삭제",
        summary: "단축어 토큰 폐기", before: null, after: null,
      });
    }
    return json({ ok: true, changes: res.meta?.changes ?? null });
  }
  return json({ error: "not found" }, 404);
}

export async function handleExpenses(request, db, url, segs, actor) {
  if (request.method !== "GET") {
    await Promise.all([ensureVersionColumns(db), ensureExpenseSource(db)]);
  }
  if (request.method === "GET" && segs.length === 1) {
    // 단건 조회 (전역 검색에서 지출 행으로 이동할 때)
    const idParam = url.searchParams.get("id");
    if (idParam != null) {
      const id = parsePositiveInt(idParam);
      if (!id) return json({ error: "bad id" }, 400);
      const row = await db.prepare("SELECT * FROM expenses WHERE user_id = ? AND id = ?")
        .bind(uidOf(db), id).first();
      return json({ expenses: row ? [row] : [], total: row ? 1 : 0 });
    }
    // 월별 조회 (홈·지출 화면): 해당 월 행만 내려주고, include_summary면
    // 월별 순지출 요약(months)도 함께 준다. 요약 모드에서 빈 월을 요청하면
    // 최신 월로 폴백한다 (월 목록에 없는 달을 고른 경우 화면이 비지 않게).
    const monthParam = url.searchParams.get("month");
    if (monthParam != null) {
      if (!/^\d{4}-\d{2}$/.test(monthParam)) return json({ error: "bad month" }, 400);
      const includeSummary = url.searchParams.get("include_summary") === "1";
      let month = monthParam;
      let months = null;
      let rows;
      const fetchMonthRows = (m) => db.prepare(
        "SELECT * FROM expenses WHERE user_id = ? AND paid_at >= ? AND paid_at < ? ORDER BY paid_at, id"
      ).bind(uidOf(db), m, nextMonthIso(m)).all().then((r) => r.results);
      if (includeSummary) {
        // 월 요약과 요청 월 행을 병렬 조회하고, 요청 월에 데이터가 없을 때만 최신 월로 1회 폴백한다.
        [months, rows] = await Promise.all([
          db.prepare(
            `SELECT substr(paid_at, 1, 7) AS m,
                    SUM(COALESCE(actual, amount, 0) - COALESCE(card_discount, 0) - COALESCE(prime, 0)) AS net
             FROM expenses WHERE user_id = ? AND paid_at IS NOT NULL
             GROUP BY m ORDER BY m`).bind(uidOf(db)).all().then((r) => r.results),
          fetchMonthRows(month),
        ]);
        if (months.length && !months.some((x) => x.m === month)) {
          month = months[months.length - 1].m;
          rows = await fetchMonthRows(month);
        }
      } else {
        rows = await fetchMonthRows(month);
      }
      return json({ expenses: rows, month, ...(months ? { months } : {}) });
    }
    const pg = pageParams(url, 5000, 5000);
    const [rows, countRes] = await Promise.all([
      db.prepare("SELECT * FROM expenses WHERE user_id = ? ORDER BY paid_at, id LIMIT ? OFFSET ?")
        .bind(uidOf(db), pg.limit, pg.offset).all().then((r) => r.results),
      db.prepare("SELECT COUNT(*) AS c FROM expenses WHERE user_id = ?").bind(uidOf(db)).first(),
    ]);
    return json({ expenses: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateExpense(b);
    if (bad) return json({ error: bad }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) return json({ ok: true, id: Number(dup.entity_id), duplicate: true });
    const created = { id: null, user_id: uidOf(db), name: b.name.trim(),
      paid_at: b.paid_at || null, amount: numOrNull(b.amount), actual: numOrNull(b.actual),
      card_discount: numOrNull(b.card_discount), prime: numOrNull(b.prime),
      category: b.category || null, method: b.method || null, io: b.io || "지출",
      month: b.paid_at ? b.paid_at.slice(0, 7) : null, notion_url: null,
      source: "수동입력", name_locked: 0, name_aliases: null, locked_fields: null,
      memo: normalizeExpenseMemo(b.memo), version: 1 };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
        category, method, io, month, notion_url, source, memo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '수동입력', ?)`,
      binds: [uidOf(db), created.name, created.paid_at, created.amount,
        created.actual, created.card_discount, created.prime, created.category,
        created.method, created.io, created.month, created.memo],
    }], [
      rowChangeDesc(actor, "expenses", null, created, null, false, true),
      idempotencyDesc(idemKey, "expenses", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id: rowId });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "expenses", id);
      const results = await atomicWrite(db, [{
        sql: "DELETE FROM expenses WHERE user_id = ? AND id = ?",
        binds: [uidOf(db), id],
      }], [before ? rowChangeDesc(actor, "expenses", before, null, null, true) : null]);
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      const b = await parseJsonBody(request);
      const numFields = new Set(["amount", "actual", "card_discount", "prime"]);
      const fields = ["name", "paid_at", "amount", "actual", "card_discount", "prime", "category", "method", "io", "memo"];
      const sets = [];
      const binds = [];
      for (const f of fields) {
        if (!(f in b)) continue;
        if (f === "name") {
          const trimmed = String(b.name || "").trim();
          if (!trimmed) return json({ error: "이름을 입력해주세요." }, 400);
          sets.push("name = ?");
          binds.push(trimmed);
        } else if (f === "paid_at") {
          if (b.paid_at && !isValidDateTimeStr(String(b.paid_at).slice(0, 16))) {
            return json({ error: "결제일시 형식이 올바르지 않습니다." }, 400);
          }
          sets.push("paid_at = ?");
          binds.push(b.paid_at || null);
        } else if (numFields.has(f)) {
          if (b[f] !== null && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
            return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
          }
          if (b[f] !== null && b[f] !== "" && Number(b[f]) < 0) {
            return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
          }
          sets.push(`${f} = ?`);
          binds.push(numOrNull(b[f]));
        } else {
          sets.push(`${f} = ?`);
          binds.push(f === "memo" ? normalizeExpenseMemo(b[f]) : (b[f] || null));
        }
      }
      if ("paid_at" in b) {
        sets.push("month = ?");
        binds.push(b.paid_at ? String(b.paid_at).slice(0, 7) : null);
      }
      if (!sets.length) return json({ error: "수정할 항목이 없습니다." }, 400);
      const before = await fetchRowById(db, "expenses", id);
      const stored = (f) => f === "name" ? String(b.name || "").trim()
        : f === "paid_at" ? (b.paid_at || null)
        : f === "memo" ? normalizeExpenseMemo(b[f])
        : numFields.has(f) ? numOrNull(b[f]) : (b[f] || null);
      const vals = {};
      for (const f of fields) if (f in b) vals[f] = stored(f);
      if ("paid_at" in b) vals.month = b.paid_at ? String(b.paid_at).slice(0, 7) : null;
      // 부분 수정도 합쳐진 최종 행으로 산식·날짜를 검증한다
      if (before) {
        const mergedBad = validateExpense({ ...before, ...vals });
        if (mergedBad) return json({ error: mergedBad }, 400);
      }
      // 사용자가 직접 바꾼 필드는 전부 잠가서 사진/혜택 호출이 덮지 않게 한다
      if (actor === "사용자" && before) {
        const changed = fields.filter((f) => f in b &&
          !expenseFieldEq(f, before[f], stored(f)));
        if (changed.length) {
          sets.push("locked_fields = ?");
          vals.locked_fields = withLockedFields(before, changed);
          binds.push(vals.locked_fields);
        }
      }
      // 사용자가 이름을 직접 바꾸면 잠가서 사진 입력이 덮지 않게 한다
      if (actor === "사용자" && before && "name" in b &&
          String(b.name || "").trim() !== before.name) {
        sets.push("name_locked = 1");
        vals.name_locked = 1;
        sets.push("name_aliases = ?");
        vals.name_aliases = withNameAlias(before, before.name, String(b.name || "").trim());
        binds.push(vals.name_aliases);
      }
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, b);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      sets.push("version = version + 1", "updated_at = datetime('now')");
      binds.push(uidOf(db), id);
      if (versionGuardSql(b)) binds.push(Number(b.expected_version));
      const after = { ...before, ...vals, version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE expenses SET ${sets.join(", ")} WHERE user_id = ? AND id = ?${versionGuardSql(b)}`,
        binds,
      }], [rowChangeDesc(actor, "expenses", before, after, null, true)]);
      if (versionGuardSql(b) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "expenses", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      // 생략 필드는 유지, 명시적 null/빈 값만 비운다
      const b = {};
      for (const f of ["name", "paid_at", "amount", "actual", "card_discount", "prime", "category", "method", "io", "memo"]) {
        b[f] = f in raw ? raw[f] : before[f];
      }
      const bad = validateExpense(b);
      if (bad) return json({ error: bad }, 400);
      const lockName = actor === "사용자" && before && b.name.trim() !== before.name;
      // 사용자가 직접 바꾼 필드는 전부 잠근다 (PUT은 전체 필드를 보내므로
      // 실제로 값이 달라진 필드만 잠금 대상).
      const putVals = {
        name: b.name.trim(), paid_at: b.paid_at || null,
        amount: numOrNull(b.amount), actual: numOrNull(b.actual),
        card_discount: numOrNull(b.card_discount), prime: numOrNull(b.prime),
        category: b.category || null, method: b.method || null, io: b.io || "지출",
        memo: normalizeExpenseMemo(b.memo),
      };
      const changedFields = actor === "사용자" && before
        ? EXPENSE_LOCKABLE_FIELDS.filter((f) => !expenseFieldEq(f, before[f], putVals[f]))
        : [];
      const binds = [
        b.name.trim(), b.paid_at || null, numOrNull(b.amount), numOrNull(b.actual),
        numOrNull(b.card_discount), numOrNull(b.prime), b.category || null,
        b.method || null, b.io || "지출", b.paid_at ? String(b.paid_at).slice(0, 7) : null,
        putVals.memo,
        ...(lockName ? [withNameAlias(before, before.name, b.name.trim())] : []),
        ...(changedFields.length ? [withLockedFields(before, changedFields)] : []),
        uidOf(db), id,
        ...(versionGuardSql(raw) ? [Number(raw.expected_version)] : []),
      ];
      const after = { ...before, ...putVals,
        month: b.paid_at ? String(b.paid_at).slice(0, 7) : null,
        ...(lockName ? { name_locked: 1,
          name_aliases: withNameAlias(before, before.name, b.name.trim()) } : {}),
        ...(changedFields.length
          ? { locked_fields: withLockedFields(before, changedFields) } : {}),
        version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE expenses SET name = ?, paid_at = ?, amount = ?, actual = ?,
          card_discount = ?, prime = ?, category = ?, method = ?, io = ?, month = ?, memo = ?,
          ${lockName ? "name_locked = 1, name_aliases = ?," : ""}
          ${changedFields.length ? "locked_fields = ?," : ""}
          version = version + 1, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "expenses", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
  }
  return null;
}

