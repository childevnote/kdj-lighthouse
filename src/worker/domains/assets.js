import { json, parseJsonBody, parsePositiveInt, numOrNull } from "../lib/http.js";
import { isValidDateStr, kstToday } from "../lib/validate.js";
import {
  uidOf,
  ensureOnce,
  ensureRegistry,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  fetchRowById,
  ensureVersionColumns,
  versionConflict,
  versionGuardSql,
} from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";

// ---- 자산관리 (assets) ----
// 계좌 잔액(assets) + 주식(holdings 자동 연동) +
// 가정값·목표·체크리스트·처방 메모(settings). 하드코딩 숫자는 시드 기본값뿐이고
// 화면 수치는 전부 DB 값에서 계산한다.

const ASSETS_DDL = `CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '기타',
  balance REAL NOT NULL DEFAULT 0,
  monthly REAL NOT NULL DEFAULT 0,
  base_date TEXT,
  maturity TEXT,
  memo TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;
const ASSET_SNAPSHOTS_DDL = `CREATE TABLE IF NOT EXISTS asset_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  total_krw REAL NOT NULL,
  cash_krw REAL NOT NULL,
  stock_krw REAL NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, date)
)`;

const ASSET_KINDS = new Set(["적금", "청약", "예금", "현금", "기타"]);
const ASSET_CASH_KINDS = new Set(["적금", "청약", "예금", "현금"]);

// 계좌 시드: 개인 데이터 하드코딩 금지 — 빈 목록이 기본, 실제 계좌는 DB(assets)가 정본
const ASSET_SEEDS = [];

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

const assetsReadyByDb = new WeakSet();
export function ensureAssets(db) {
  return ensureOnce(assetsReadyByDb, db, async () => {
      await db.prepare(ASSETS_DDL).run();
      await db.prepare(ASSET_SNAPSHOTS_DDL).run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_assets_user_sort ON assets(user_id, sort, id)").run();
      const seeded = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'assets_seeded'")
        .bind(uidOf(db)).first();
      if (!seeded) {
        const today = kstToday();
        for (const a of ASSET_SEEDS) {
          await db.prepare(
            `INSERT INTO assets (user_id, name, kind, balance, monthly, base_date, maturity, memo, sort)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(uidOf(db), a.name, a.kind, a.balance, a.monthly, today, a.maturity, a.memo, a.sort).run();
        }
        await db.prepare(
          "INSERT OR IGNORE INTO settings (user_id, key, value) VALUES (?, 'assets_seeded', '1')")
          .bind(uidOf(db)).run();
      }
      // 레지스트리에 자산 항목 등록 (없을 때만, 옛 이름 자산관리도 승계)
      await ensureRegistry(db);
      const reg = await db.prepare(
        "SELECT id, name, menu FROM registry WHERE user_id = ? AND menu IN ('자산', '자산관리')").bind(uidOf(db)).first();
      if (reg && (reg.menu !== "자산" || /^자산관리/.test(String(reg.name || "")))) {
        await db.prepare("UPDATE registry SET menu = '자산', name = '자산' WHERE user_id = ? AND id = ?")
          .bind(uidOf(db), reg.id).run();
      }
      if (!reg) {
        const now = new Date().toISOString();
        await db.prepare(
          `INSERT INTO registry (user_id, menu, name, data_desc, add_method, skill, schedule, status, created_at, updated_at, applied_at)
           VALUES (?, '자산', '자산', 'assets·asset_snapshots + holdings 총평가 연동 + settings 가정값',
                   '수동 수정 + 주식 자동 연동', NULL, NULL, 'applied', ?, ?, ?)`
        ).bind(uidOf(db), now, now, now).run();
      }
  });
}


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
  const [assetRows, holdingsRes, latest, snapshotsRes, reportRows, settings] = await Promise.all([
    db.prepare("SELECT * FROM assets WHERE user_id = ? ORDER BY sort, id").bind(uidOf(db)).all()
      .then((r) => r.results),
    db.prepare("SELECT * FROM holdings WHERE user_id = ? AND qty > 0 ORDER BY eval_krw DESC")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare(
      "SELECT date, total_eval_krw FROM reports WHERE user_id = ? AND kind = '총수익률' ORDER BY date DESC LIMIT 1")
      .bind(uidOf(db)).first(),
    db.prepare(
      "SELECT date, total_krw, cash_krw, stock_krw FROM asset_snapshots WHERE user_id = ? ORDER BY date")
      .bind(uidOf(db)).all().then((r) => r.results),
    db.prepare(
      `SELECT date, total_eval_krw FROM reports
       WHERE user_id = ? AND kind = '총수익률' AND total_eval_krw IS NOT NULL ORDER BY date`)
      .bind(uidOf(db)).all().then((r) => r.results),
    assetSettings(db),
  ]);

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
    .sort((a, b) => (a.date < b.date ? -1 : 1));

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

// 오늘 날짜 스냅샷 upsert (잔액 변경·수동 기록 시)
async function recordAssetSnapshot(db) {
  const p = await assetPayload(db);
  await db.prepare(
    `INSERT INTO asset_snapshots (user_id, date, total_krw, cash_krw, stock_krw, detail_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET
       total_krw = excluded.total_krw, cash_krw = excluded.cash_krw,
       stock_krw = excluded.stock_krw, detail_json = excluded.detail_json`
  ).bind(
    uidOf(db), p.today, p.totals.net_worth, p.totals.cash, p.stock.total_eval_krw,
    JSON.stringify({ by_kind: p.totals.by_kind })
  ).run();
  return p;
}

export async function handleAssets(request, db, segs, actor) {
  // ensure(테이블 생성·레지스트리 등록) 실패가 조회까지 막지 않게 한다.
  // 운영 DB에는 테이블이 이미 있어 DDL 일시 오류 시에도 조회는 가능하다.
  if (request.method !== "GET") {
    await Promise.all([ensureVersionColumns(db), ensureAssets(db)]);
  } else {
    try { await ensureAssets(db); }
    catch (e) { console.error("[assets] ensure failed", e); }
  }

  if (request.method === "GET" && segs.length === 1) {
    try {
      return json(await assetPayload(db));
    } catch (e) {
      // D1 일시 오류 대비 1회 재시도
      console.error("[assets] payload failed, retrying", e);
      return json(await assetPayload(db));
    }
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
      const binds = [
        String(b.name).trim(), b.kind, numOrNull(b.balance) ?? 0, numOrNull(b.monthly) ?? 0,
        b.base_date || before.base_date || kstToday(), b.maturity || null,
        b.memo || null, numOrNull(b.sort) ?? before.sort ?? 99, uidOf(db), id,
      ];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const after = { ...before, name: String(b.name).trim(), kind: b.kind,
        balance: numOrNull(b.balance) ?? 0, monthly: numOrNull(b.monthly) ?? 0,
        base_date: b.base_date || before.base_date || kstToday(),
        maturity: b.maturity || null, memo: b.memo || null,
        sort: numOrNull(b.sort) ?? before.sort ?? 99,
        version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE assets SET name = ?, kind = ?, balance = ?, monthly = ?, base_date = ?,
           maturity = ?, memo = ?, sort = ?, version = version + 1, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "assets", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      await recordAssetSnapshot(db);
      return json({ ok: true, item: after, version: after.version });
    }
  }
  return null;
}

