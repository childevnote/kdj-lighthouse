import { SETTING_KEY_RE, PROTECTED_SETTING_KEYS } from "../config.js";
import { json, parseJsonBody } from "../lib/http.js";
import { isValidDateStr } from "../lib/validate.js";
import { uidOf } from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";

// ---- Settings ----


const isPlainObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const numIn = (v, lo, hi) => Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi;
const SETTING_VALIDATORS = {
  theme: (v) => ["system", "light", "dark"].includes(v) || "테마 값이 올바르지 않습니다.",
  layout: (v) => isPlainObj(v) || "카드 배치 값이 올바르지 않습니다.",
  fx_card_mode: (v) => ["current", "avg"].includes(v) || "환율 카드 표시 값이 올바르지 않습니다.",
  fx_callout: (v) => isPlainObj(v) || "환율 안내 값이 올바르지 않습니다.",
  cal_view: (v) => ["calendar", "kanban"].includes(v) || "일정 보기 값이 올바르지 않습니다.",
  month_budget: (v) => numIn(v, 0, 1e12) || "월 예산은 0 이상 숫자여야 합니다.",
  sync_blocks: (v) => isPlainObj(v) && Object.values(v).every((x) => typeof x === "string")
    || "동기화 블록 값이 올바르지 않습니다.",
  target_weights: (v) => isPlainObj(v) && Object.keys(v).length > 0
    && Object.values(v).every((x) => numIn(x, 0, 1))
    || "목표비중은 종목명→0~1 숫자 객체여야 합니다.",
  ts_notes: (v) => isPlainObj(v) && Object.values(v).every((x) => typeof x === "string")
    || "최근조언 값이 올바르지 않습니다.",
  pages_usage: (v) => isPlainObj(v) || "Pages 사용량 값이 올바르지 않습니다.",
  asset_goal_name: (v) => typeof v === "string" && v.length <= 100 || "자산 목표명이 올바르지 않습니다.",
  asset_goal_amount: (v) => numIn(v, 0, 1e14) || "자산 목표액이 올바르지 않습니다.",
  asset_goal_date: (v) => v === "" || isValidDateStr(v || "") || "자산 목표일 형식이 올바르지 않습니다.",
  asset_salary: (v) => numIn(v, 0, 1e12) || "월급 값이 올바르지 않습니다.",
  asset_fixed_cost: (v) => numIn(v, 0, 1e12) || "고정비 값이 올바르지 않습니다.",
  asset_isa_sp500_monthly: (v) => numIn(v, 0, 1e12) || "ISA 적립액이 올바르지 않습니다.",
  asset_isa_world_monthly: (v) => numIn(v, 0, 1e12) || "ISA 적립액이 올바르지 않습니다.",
  asset_sim_months: (v) => Number.isInteger(Number(v)) && numIn(v, 1, 600) || "시뮬레이션 개월이 올바르지 않습니다.",
  asset_sim_stock_return: (v) => numIn(v, -1, 2) || "주식 연수익률이 올바르지 않습니다.",
  asset_future_maturity_amount: (v) => numIn(v, 0, 1e14) || "만기 수령액이 올바르지 않습니다.",
  asset_free_rate_after_tax: (v) => numIn(v, -1, 2) || "금리 값이 올바르지 않습니다.",
  asset_cheongyak_rate: (v) => numIn(v, -1, 2) || "금리 값이 올바르지 않습니다.",
  asset_prescriptions: (v) => isPlainObj(v) || "처방 메모 값이 올바르지 않습니다.",
  asset_checklist: (v) => Array.isArray(v) && v.length <= 200 || "체크리스트 값이 올바르지 않습니다.",
};
function validateSetting(key, value) {
  if (PROTECTED_SETTING_KEYS.has(key)) return { status: 403, error: "전용 경로로만 변경할 수 있는 설정입니다." };
  const fn = SETTING_VALIDATORS[key];
  if (!fn) return { status: 400, error: `허용되지 않은 설정 키입니다: ${key}` };
  const r = fn(value);
  return r === true ? null : { status: 400, error: String(r) };
}

export async function handleSettings(request, db, segs, actor) {
  if (segs[1] && PROTECTED_SETTING_KEYS.has(segs[1])) {
    return json({ error: "전용 경로로만 변경할 수 있는 설정입니다." }, 403);
  }
  if (request.method === "GET" && segs.length === 1) {
    const rows = (await db.prepare("SELECT key, value FROM settings WHERE user_id = ?")
      .bind(uidOf(db)).all()).results;
    const settings = {};
    for (const r of rows) {
      if (PROTECTED_SETTING_KEYS.has(r.key)) continue;
      try { settings[r.key] = JSON.parse(r.value); } catch { settings[r.key] = r.value; }
    }
    return json({ settings });
  }
  if (request.method === "PUT" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (!isPlainObj(b) || !Object.keys(b).length) {
      return json({ error: "설정 객체가 필요합니다." }, 400);
    }
    const entries = Object.entries(b);
    // 전부 검증한 뒤에만 쓴다 (일부만 반영되는 부분 실패 방지)
    for (const [k, v] of entries) {
      if (!SETTING_KEY_RE.test(k)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
      const bad = validateSetting(k, v);
      if (bad) return json({ error: bad.error }, bad.status);
    }
    const keys = entries.map(([k]) => k);
    const existingRows = (await db.prepare(
      `SELECT key, value FROM settings WHERE user_id = ? AND key IN (${keys.map(() => "?").join(",")})`
    ).bind(uidOf(db), ...keys).all()).results;
    const beforeByKey = new Map(existingRows.map((r) => [r.key, r]));
    const writeDescs = [];
    const historyDescs = [];
    for (const [k, v] of entries) {
      const before = beforeByKey.get(k) || null;
      writeDescs.push({
        sql: `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
         ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
        binds: [uidOf(db), k, JSON.stringify(v)],
      });
      historyDescs.push(rowChangeDesc(actor, "settings", before,
        { key: k, value: JSON.stringify(v) }, k === "layout" ? "배치" : null, false, false, uidOf(db)));
    }
    await atomicWrite(db, writeDescs, historyDescs);
    return json({ ok: true, keys: entries.map(([k]) => k) });
  }
  if (request.method === "PUT" && segs.length === 2) {
    const key = segs[1];
    if (!SETTING_KEY_RE.test(key)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
    const b = await parseJsonBody(request);
    if (b.value === undefined || b.value === null) return json({ error: "설정 값(value)이 필요합니다." }, 400);
    const bad = validateSetting(key, b.value);
    if (bad) return json({ error: bad.error }, bad.status);
    const before = await db.prepare(
      "SELECT key, value FROM settings WHERE user_id = ? AND key = ?").bind(uidOf(db), key).first();
    await atomicWrite(db, [{
      sql: `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
      binds: [uidOf(db), key, JSON.stringify(b.value)],
    }], [rowChangeDesc(actor, "settings", before,
      { key, value: JSON.stringify(b.value) }, key === "layout" ? "배치" : null, false, false, uidOf(db))]);
    return json({ ok: true });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const key = segs[1];
    if (!SETTING_KEY_RE.test(key)) return json({ error: "설정 키 형식이 올바르지 않습니다." }, 400);
    if (!SETTING_VALIDATORS[key]) return json({ error: `허용되지 않은 설정 키입니다: ${key}` }, 400);
    const before = await db.prepare(
      "SELECT key, value FROM settings WHERE user_id = ? AND key = ?").bind(uidOf(db), key).first();
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM settings WHERE user_id = ? AND key = ?",
      binds: [uidOf(db), key],
    }], [before ? rowChangeDesc(actor, "settings", before, null,
        key === "layout" ? "배치 초기화" : null, true, false, uidOf(db)) : null]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  return null;
}

