import { json, parseJsonBody, parsePositiveInt, numOrNull } from "../lib/http.js";
import { isValidDateStr, kstToday } from "../lib/validate.js";
import {
  uidOf,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  fetchRowById,
  ensureVersionColumns,
  versionConflict,
  versionGuardSql,
} from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";
import { ensureAssets } from "../lib/schema.js";

// ---- 자산관리 (assets) ----
// 계좌 잔액(assets) + 주식(holdings 자동 연동) +
// 가정값·목표·체크리스트·처방 메모(settings). 하드코딩 숫자는 시드 기본값뿐이고
// 화면 수치는 전부 DB 값에서 계산한다.

const ASSET_KINDS = new Set(["적금", "청약", "예금", "현금", "기타"]);
const ASSET_CASH_KINDS = new Set(["적금", "청약", "예금", "현금"]);

// 가정값 기본값 (settings에 저장되면 그 값이 정본, 화면에서 편집 가능)
const ASSET_SETTING_DEFAULTS = {
  asset_goal_name: "",
  asset_goal_amount: 0,
  asset_goal_date: "",
  asset_salary: 0,
  asset_fixed_cost: 0,
  asset_isa_sp500_monthly: 0,
  asset_isa_world_monthly: 0,
  asset_sim_months: 36,
  asset_sim_stock_return: 0.07,
  asset_future_maturity_amount: 0,
  asset_free_rate_after_tax: 0,
  asset_cheongyak_rate: 0,
};

const ASSET_PRESCRIPTION_DEFAULTS = {};

const ASSET_CHECKLIST_DEFAULTS = [];

// base_date → date 사이 만(滿) 개월 수 (음수면 음수)
function fullMonthsBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  return months;
}

// 예상 현재 잔액 = 기록 잔액 + 경과 개월 × 월납입 (만기 이후 가산 중단, 이자 제외)
function assetEstBalance(a, today) {
  const cap = a.maturity && a.maturity < today ? a.maturity : today;
  const months = Math.max(0, fullMonthsBetween(a.base_date, cap));
  return Math.round((a.balance || 0) + months * (a.monthly || 0));
}

// 부호 있는 만 개월 수 (to가 과거면 음수, 양방향 대칭)
function signedMonthsBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  return toIso >= fromIso
    ? fullMonthsBetween(fromIso, toIso)
    : -fullMonthsBetween(toIso, fromIso);
}

// 특정 날짜의 계좌 잔액 역산 = 기록 잔액 + (기준일→그날) 개월 × 월납입 (이자 제외, 0 하한)
function assetBalanceAt(a, date) {
  const months = signedMonthsBetween(a.base_date, date);
  return Math.max(0, Math.round((a.balance || 0) + months * (a.monthly || 0)));
}

// 만기 예상액 = 기록 잔액 + 만기까지 월납입 합계 (납입 원금 기준, 이자·기여금 제외)
function assetMaturityEst(a) {
  if (!a.maturity) return null;
  const months = Math.max(0, fullMonthsBetween(a.base_date, a.maturity));
  return Math.round((a.balance || 0) + months * (a.monthly || 0));
}

function validateAsset(b) {
  if (!b || !String(b.name || "").trim()) return "계좌명을 입력해주세요.";
  if (!ASSET_KINDS.has(b.kind)) return "종류가 올바르지 않습니다.";
  for (const f of ["balance", "monthly"]) {
    if (b[f] !== null && b[f] !== undefined && b[f] !== ""
        && (!Number.isFinite(Number(b[f])) || Number(b[f]) < 0)) {
      return `${f === "balance" ? "잔액" : "월 납입액"}은 0 이상의 숫자여야 합니다.`;
    }
  }
  for (const f of ["base_date", "maturity"]) {
    if (b[f] && !isValidDateStr(b[f])) return "날짜 형식이 올바르지 않습니다.";
  }
  return null;
}

async function assetSettings(db) {
  const rows = (await db.prepare(
    "SELECT key, value FROM settings WHERE user_id = ? AND key LIKE 'asset_%'")
    .bind(uidOf(db)).all()).results;
  const stored = {};
  for (const r of rows) {
    if (r.key.startsWith("asset_ref_")) continue; // 제거된 옛 키
    try { stored[r.key] = JSON.parse(r.value); } catch { stored[r.key] = r.value; }
  }
  return {
    ...ASSET_SETTING_DEFAULTS,
    ...stored,
    asset_prescriptions: stored.asset_prescriptions || ASSET_PRESCRIPTION_DEFAULTS,
    asset_checklist: Array.isArray(stored.asset_checklist)
      ? stored.asset_checklist : ASSET_CHECKLIST_DEFAULTS,
  };
}

async function assetPayload(db) {
  const today = kstToday();
  const [assetRows, holdingsRes, snapshotsRes, reportRows, settings] = await Promise.all([
    db.prepare("SELECT * FROM assets WHERE user_id = ? ORDER BY sort, id").bind(uidOf(db)).all()
      .then((r) => r.results),
    db.prepare("SELECT * FROM holdings WHERE user_id = ? AND qty > 0 ORDER BY eval_krw DESC")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare(
      "SELECT date, total_krw, cash_krw, stock_krw FROM asset_snapshots WHERE user_id = ? ORDER BY date")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare(
      `SELECT date, total_eval_krw FROM reports
       WHERE user_id = ? AND kind = '총수익률' AND total_eval_krw IS NOT NULL ORDER BY date`)
      .bind(uidOf(db)).all().then((r) => r.results),
    assetSettings(db),
  ]);
  const latest = reportRows.length ? reportRows[reportRows.length - 1] : null;

  const assets = assetRows.map((a) => ({
    ...a,
    est_balance: assetEstBalance(a, today),
    maturity_est: assetMaturityEst(a),
  }));
  const stockTotal = Math.round(holdingsRes.reduce((s, h) => s + (h.eval_krw || 0), 0));
  const sgov = holdingsRes.find((h) => h.ticker === "SGOV" || String(h.name).includes("SGOV"));
  const cashTotal = assets
    .filter((a) => ASSET_CASH_KINDS.has(a.kind))
    .reduce((s, a) => s + a.est_balance, 0);
  const otherTotal = assets
    .filter((a) => !ASSET_CASH_KINDS.has(a.kind))
    .reduce((s, a) => s + a.est_balance, 0);
  const byKind = { "주식": stockTotal };
  for (const a of assets) byKind[a.kind] = (byKind[a.kind] || 0) + a.est_balance;
  const netWorth = stockTotal + cashTotal + otherTotal;

  // 순자산 추이 재구성: 주식 리포트(총수익률) 날짜별 총평가
  // + 그날 기준 계좌 잔액 역산(월 납입 기준, 이자 제외).
  // 스냅샷 실측이 있는 날짜는 실측 우선, 마지막 점은 오늘 현재값.
  const historyByDate = new Map();
  for (const r of reportRows) {
    const stock = Math.round(r.total_eval_krw);
    const cash = assetRows.reduce((s, a) => s + assetBalanceAt(a, r.date), 0);
    historyByDate.set(r.date, {
      date: r.date, stock_krw: stock, cash_krw: cash, total_krw: stock + cash,
    });
  }
  for (const snap of snapshotsRes) {
    historyByDate.set(snap.date, {
      date: snap.date,
      stock_krw: Math.round(snap.stock_krw),
      cash_krw: Math.round(snap.total_krw - snap.stock_krw),
      total_krw: Math.round(snap.total_krw),
    });
  }
  historyByDate.set(today, {
    date: today, stock_krw: stockTotal,
    cash_krw: cashTotal + otherTotal, total_krw: netWorth,
  });
  const history = [...historyByDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return {
    today,
    assets,
    holdings: holdingsRes,
    stock: {
      total_eval_krw: stockTotal,
      holdings_count: holdingsRes.length,
      sgov_eval_krw: sgov ? Math.round(sgov.eval_krw || 0) : 0,
      latest_report_date: latest?.date ?? null,
    },
    totals: {
      net_worth: netWorth,
      cash: cashTotal,
      other: otherTotal,
      monthly_total: assets.reduce((s, a) => s + (a.monthly || 0), 0),
      by_kind: byKind,
    },
    settings,
    snapshots: snapshotsRes,
    history,
  };
}

// 오늘 날짜 스냅샷 upsert (잔액 변경·수동 기록 시 — assets+holdings 2쿼리만 실행)
async function recordAssetSnapshot(db) {
  const today = kstToday();
  const [assetRows, stockRow] = await Promise.all([
    db.prepare("SELECT kind, balance, monthly, base_date, maturity FROM assets WHERE user_id = ?")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare("SELECT COALESCE(SUM(eval_krw), 0) AS total FROM holdings WHERE user_id = ? AND qty > 0")
      .bind(uidOf(db)).first(),
  ]);
  const stockTotal = Math.round(stockRow?.total || 0);
  let cashTotal = 0;
  let otherTotal = 0;
  const byKind = { "주식": stockTotal };
  for (const a of assetRows) {
    const est = assetEstBalance(a, today);
    if (ASSET_CASH_KINDS.has(a.kind)) cashTotal += est;
    else otherTotal += est;
    byKind[a.kind] = (byKind[a.kind] || 0) + est;
  }
  const netWorth = stockTotal + cashTotal + otherTotal;
  await db.prepare(
    `INSERT INTO asset_snapshots (user_id, date, total_krw, cash_krw, stock_krw, detail_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET
       total_krw = excluded.total_krw, cash_krw = excluded.cash_krw,
       stock_krw = excluded.stock_krw, detail_json = excluded.detail_json`
  ).bind(
    uidOf(db), today, netWorth, cashTotal, stockTotal,
    JSON.stringify({ by_kind: byKind })
  ).run();
  return { today, totals: { net_worth: netWorth, cash: cashTotal, other: otherTotal, by_kind: byKind }, stock: { total_eval_krw: stockTotal } };
}

export async function handleAssets(request, db, segs, actor) {
  await ensureAssets(db);
  if (request.method !== "GET") {
    await ensureVersionColumns(db);
  }

  if (request.method === "GET" && segs.length === 1) {
    return json(await assetPayload(db));
  }
  if (request.method === "POST" && segs.length === 2 && segs[1] === "snapshot") {
    const p = await recordAssetSnapshot(db);
    return json({ ok: true, date: p.today, total_krw: p.totals.net_worth });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateAsset(b);
    if (bad) return json({ error: bad }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) {
      const item = await fetchRowById(db, "assets", Number(dup.entity_id));
      return json({ ok: true, id: Number(dup.entity_id), item, duplicate: true });
    }
    const created = { id: null, user_id: uidOf(db), name: String(b.name).trim(), kind: b.kind,
      balance: numOrNull(b.balance) ?? 0, monthly: numOrNull(b.monthly) ?? 0,
      base_date: b.base_date || kstToday(), maturity: b.maturity || null,
      memo: b.memo || null, sort: numOrNull(b.sort) ?? 99, version: 1 };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO assets (user_id, name, kind, balance, monthly, base_date, maturity, memo, sort)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      binds: [uidOf(db), created.name, created.kind, created.balance,
        created.monthly, created.base_date, created.maturity, created.memo, created.sort],
    }], [
      rowChangeDesc(actor, "assets", null, created, null, false, true),
      idempotencyDesc(idemKey, "assets", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    created.id = rowId;
    await recordAssetSnapshot(db);
    return json({ ok: true, id: rowId, item: created });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "assets", id);
      if (!before) return json({ error: "not found" }, 404);
      await atomicWrite(db, [{
        sql: "DELETE FROM assets WHERE user_id = ? AND id = ?", binds: [uidOf(db), id],
      }], [rowChangeDesc(actor, "assets", before, null, null, true)]);
      await recordAssetSnapshot(db);
      return json({ ok: true });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "assets", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      const b = {};
      for (const f of ["name", "kind", "balance", "monthly", "base_date", "maturity", "memo", "sort"]) {
        b[f] = f in raw ? raw[f] : before[f];
      }
      const bad = validateAsset(b);
      if (bad) return json({ error: bad }, 400);
      const nextName = String(b.name).trim();
      const nextBalance = numOrNull(b.balance) ?? 0;
      const nextMonthly = numOrNull(b.monthly) ?? 0;
      const nextBaseDate = b.base_date || before.base_date || kstToday();
      const nextMaturity = b.maturity || null;
      const nextMemo = b.memo || null;
      const nextSort = numOrNull(b.sort) ?? before.sort ?? 99;
      const snapshotAffecting = before.kind !== b.kind
        || Number(before.balance ?? 0) !== nextBalance
        || Number(before.monthly ?? 0) !== nextMonthly
        || (before.base_date || null) !== nextBaseDate
        || (before.maturity || null) !== nextMaturity;
      const anyChanged = snapshotAffecting
        || (before.name || "") !== nextName
        || (before.memo || null) !== nextMemo
        || Number(before.sort ?? 99) !== nextSort;
      if (!anyChanged) {
        return json({ ok: true, item: before, version: before.version ?? 1, unchanged: true });
      }
      const binds = [
        nextName, b.kind, nextBalance, nextMonthly,
        nextBaseDate, nextMaturity, nextMemo, nextSort, uidOf(db), id,
      ];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const after = { ...before, name: nextName, kind: b.kind,
        balance: nextBalance, monthly: nextMonthly,
        base_date: nextBaseDate, maturity: nextMaturity, memo: nextMemo,
        sort: nextSort, version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE assets SET name = ?, kind = ?, balance = ?, monthly = ?, base_date = ?,
           maturity = ?, memo = ?, sort = ?, version = version + 1, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "assets", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      if (snapshotAffecting) await recordAssetSnapshot(db);
      return json({ ok: true, item: after, version: after.version });
    }
  }
  return null;
}

