import { EXTERNAL_FETCH_TIMEOUT_MS } from "../config.js";
import { json, parseJsonBody, parsePositiveInt, pageParams, numOrNull } from "../lib/http.js";
import { isValidDateStr, likePat, snippetSql } from "../lib/validate.js";
import {
  uidOf,
  fetchRowById,
  ensureVersionColumns,
  versionConflict,
  versionGuardSql,
  ensureFileRefs,
  extractFileIds,
  fileRefSyncDescs,
} from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";
import { authorized } from "../lib/auth.js";
import { recordApiErrorThrottled } from "../lib/telemetry.js";

// 환전 평균 계산: 환전원화출금 중 취소 대응분 제외.
// 취소 행(환전원화출금취소)과 같은 날짜·금액의 출금 1건을 O(1) 버킷으로 대응 취소 처리.
export function fxAverages(txRows, holdingUsdPrincipal) {
  const buys = [];
  const cancelBuckets = new Map();
  let buyCount = 0;
  let cancelCount = 0;

  for (const r of txRows) {
    if (r.type === "환전원화출금") {
      buyCount++;
      if (r.fx > 0) {
        const item = { date: r.date, fx: r.fx, amount_krw: r.amount_krw, usd: r.amount_krw / r.fx, used: false };
        buys.push(item);
        const key = `${r.date}|${r.amount_krw}`;
        let bucket = cancelBuckets.get(key);
        if (!bucket) { bucket = []; cancelBuckets.set(key, bucket); }
        bucket.push(item);
      }
    }
  }

  for (const r of txRows) {
    if (r.type !== "환전원화출금취소") continue;
    cancelCount++;
    const key = `${r.date}|${r.amount_krw}`;
    const bucket = cancelBuckets.get(key);
    const match = bucket?.find((b) => !b.used);
    if (match) {
      match.used = true;
    } else if (r.fx > 0) {
      // 대응 출금이 내역에 없는 취소(2023-09-08 등)는 차감 항목으로 넣는다.
      buys.push({
        date: r.date,
        fx: r.fx,
        amount_krw: -r.amount_krw,
        usd: -r.amount_krw / r.fx,
        used: false,
        cancelOnly: true,
      });
    }
  }

  const valid = buys.filter((b) => !b.used);
  let totalKrw = 0;
  let totalUsd = 0;
  for (const b of valid) {
    totalKrw += b.amount_krw;
    totalUsd += b.usd;
  }
  const overallAvg = totalUsd > 0 ? totalKrw / totalUsd : null;

  // 보유분 LIFO 역산: 최근 환전부터 보유 달러원금을 채운다.
  let need = holdingUsdPrincipal;
  let lifoKrw = 0;
  let lifoUsd = 0;
  valid.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const b of valid) {
    if (need <= 0) break;
    const take = Math.min(b.usd, need);
    lifoKrw += take * b.fx;
    lifoUsd += take;
    need -= take;
  }
  const lifoAvg = lifoUsd > 0 ? lifoKrw / lifoUsd : null;

  return {
    valid_count: buyCount - cancelCount,
    total_krw: Math.round(totalKrw),
    total_usd: Math.round(totalUsd * 100) / 100,
    overall_avg: overallAvg ? Math.round(overallAvg * 100) / 100 : null,
    lifo_avg: lifoAvg ? Math.round(lifoAvg * 100) / 100 : null,
    lifo_krw: Math.round(lifoKrw),
    lifo_usd: Math.round(lifoUsd * 100) / 100,
  };
}

export async function getSummary(db) {
  const [holdingsRes, fxRes, latest] = await Promise.all([
    db.prepare("SELECT * FROM holdings WHERE user_id = ? AND qty > 0").bind(uidOf(db)).all(),
    db.prepare(
      "SELECT date, type, fx, amount_krw FROM transactions WHERE user_id = ? AND type IN ('환전원화출금','환전원화출금취소')"
    ).bind(uidOf(db)).all(),
    db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND kind = '총수익률' ORDER BY date DESC LIMIT 1"
    ).bind(uidOf(db)).first(),
  ]);

  const holdings = holdingsRes.results;
  let totalEval = 0;
  let usdPrincipal = 0;
  const byAccount = {};
  const byMarket = {};

  for (const h of holdings) {
    const ev = h.eval_krw || 0;
    totalEval += ev;
    const acc = h.account || "기타";
    const mkt = h.market || "기타";
    byAccount[acc] = (byAccount[acc] || 0) + ev;
    byMarket[mkt] = (byMarket[mkt] || 0) + ev;
    if (h.currency === "USD") usdPrincipal += h.qty * (h.avg_price || 0);
  }

  return {
    total_eval_krw: Math.round(totalEval),
    by_account: byAccount,
    by_market: byMarket,
    holdings_count: holdings.length,
    usd_principal: Math.round(usdPrincipal * 100) / 100,
    fx: fxAverages(fxRes.results, usdPrincipal),
    latest_report: latest || null,
  };
}

// ---- 현재 환율 (USD/KRW) ----
// Yahoo KRW=X 일봉(실시간가+최근 30거래일) → Frankfurter(ECB 일별) →
// 리포트 기록 fx_rate 순으로 폴백. 외부 호출은 isolate 메모리 캐시 10분으로 제한.

const FX_CACHE_TTL_MS = 10 * 60 * 1000;
let fxCache = { at: 0, data: null };

const fxRound2 = (v) => Math.round(v * 100) / 100;

function fxPayload(series, rate, asOf, source) {
  // 전일대비: 현재가 날짜보다 앞선 마지막 종가와 비교
  const rateDate = String(asOf).slice(0, 10);
  const prev = [...series].reverse().find((p) => p.date < rateDate) || series[series.length - 2] || null;
  const prevRate = prev ? prev.rate : null;
  return {
    rate: fxRound2(rate),
    prev_rate: prevRate ? fxRound2(prevRate) : null,
    change: prevRate ? fxRound2(rate - prevRate) : null,
    change_pct: prevRate ? Math.round((rate / prevRate - 1) * 10000) / 100 : null,
    series: series.slice(-30).map((p) => ({ date: p.date, rate: fxRound2(p.rate) })),
    source,
    as_of: asOf,
  };
}

async function fetchYahooChart(symbol) {
  const r = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`,
    { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) }
  );
  if (!r.ok) throw new Error(`yahoo ${r.status}`);
  const d = await r.json();
  const res = d?.chart?.result?.[0];
  const meta = res?.meta;
  const ts = res?.timestamp || [];
  const closes = res?.indicators?.quote?.[0]?.close || [];
  const series = [];
  for (let i = 0; i < ts.length; i++) {
    if (closes[i] == null || !Number.isFinite(closes[i])) continue;
    series.push({ date: new Date(ts[i] * 1000).toISOString().slice(0, 10), rate: closes[i] });
  }
  const rate = meta?.regularMarketPrice;
  if (!series.length || !Number.isFinite(rate)) throw new Error("yahoo empty");
  const asOf = meta.regularMarketTime
    ? new Date(meta.regularMarketTime * 1000).toISOString()
    : series[series.length - 1].date;
  // 당일 종가 포인트를 현재가로 갱신(없으면 추가)
  const today = asOf.slice(0, 10);
  if (series[series.length - 1].date === today) series[series.length - 1].rate = rate;
  else if (series[series.length - 1].date < today) series.push({ date: today, rate });
  return fxPayload(series, rate, asOf, "yahoo");
}

const fetchFxYahoo = () => fetchYahooChart("KRW=X");

// ---- 미국 지수 (나스닥 · S&P 500) ----
// 환율과 같은 Yahoo 차트 소스·같은 payload 형태(rate=지수값, series=최근 30거래일).
// 같은 호스트 병렬 요청은 차단될 수 있어 순차 조회한다.
const INDEX_SYMBOLS = [
  { id: "nasdaq", symbol: "^IXIC" },
  { id: "sp500", symbol: "^GSPC" },
];
let indicesCache = { at: 0, data: null };
let indicesLastError = "";
export function getIndicesLastError() { return indicesLastError; }
export async function getIndices(db) {
  if (indicesCache.data && Date.now() - indicesCache.at < FX_CACHE_TTL_MS) return indicesCache.data;
  const data = {};
  const reasons = [];
  for (const { id, symbol } of INDEX_SYMBOLS) {
    try { data[id] = await fetchYahooChart(symbol); }
    catch (e) { reasons.push(`${id}: ${e?.message || e}`); }
  }
  indicesLastError = reasons.join("; ");
  if (!Object.keys(data).length) return null;
  if (reasons.length) {
    // 일부만 실패해도 원인을 남긴다 (전부 실패는 502 detail로 공통 기록)
    await recordApiErrorThrottled(db, {
      root: "indices", method: "GET", status: 502,
      message: `지수 일부 조회 실패 (${indicesLastError})`,
    });
  }
  indicesCache = { at: Date.now(), data };
  return data;
}

async function fetchFxFrankfurter() {
  const end = new Date();
  const start = new Date(end.getTime() - 45 * 86400000);
  const iso = (d) => d.toISOString().slice(0, 10);
  const r = await fetch(
    `https://api.frankfurter.dev/v1/${iso(start)}..${iso(end)}?base=USD&symbols=KRW`,
    { signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) }
  );
  if (!r.ok) throw new Error(`frankfurter ${r.status}`);
  const d = await r.json();
  const series = Object.entries(d?.rates || {})
    .filter(([, v]) => Number.isFinite(v?.KRW))
    .map(([date, v]) => ({ date, rate: v.KRW }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (series.length < 2) throw new Error("frankfurter empty");
  const last = series[series.length - 1];
  return fxPayload(series, last.rate, last.date, "frankfurter");
}

async function fxFromReports(db) {
  const rows = (await db.prepare(
    `SELECT date, fx_rate FROM reports
     WHERE user_id = ? AND kind = '총수익률' AND fx_rate IS NOT NULL
     ORDER BY date DESC LIMIT 60`
  ).bind(uidOf(db)).all()).results;
  const byDate = new Map();
  for (const r of rows) if (!byDate.has(r.date)) byDate.set(r.date, r.fx_rate);
  const series = [...byDate.entries()]
    .map(([date, rate]) => ({ date, rate }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!series.length) return null;
  const last = series[series.length - 1];
  return fxPayload(series, last.rate, last.date, "reports");
}

const FX_REPORT_CACHE_TTL_MS = 60 * 1000;
const FX_REPORT_CACHE_MAX = 64;
const fxReportCache = new Map();
let fxLastError = "";
export function getFxLastError() { return fxLastError; }
export async function getFx(db) {
  const now = Date.now();
  if (fxCache.data && now - fxCache.at < FX_CACHE_TTL_MS) return fxCache.data;
  const uid = uidOf(db);
  const reportHit = fxReportCache.get(uid);
  if (reportHit && now - reportHit.at < FX_REPORT_CACHE_TTL_MS) return reportHit.data;
  let data = null;
  const reasons = [];
  try { data = await fetchFxYahoo(); } catch (e) { reasons.push(`yahoo: ${e?.message || e}`); }
  if (!data) { try { data = await fetchFxFrankfurter(); } catch (e) { reasons.push(`frankfurter: ${e?.message || e}`); } }
  fxLastError = reasons.join("; ");
  if (data) {
    fxCache = { at: Date.now(), data };
    return data;
  }
  data = await fxFromReports(db);
  if (!data) return null;
  // 리포트 폴백은 사용자별 데이터라 전역 캐시에 넣지 않고 사용자 키로 1분만 보관
  if (fxReportCache.size >= FX_REPORT_CACHE_MAX) {
    fxReportCache.delete(fxReportCache.keys().next().value);
  }
  fxReportCache.set(uid, { at: Date.now(), data });
  return data;
}

// ---- Portfolio / Transactions / Reports ----

export async function handleHoldings(request, env, db, segs, actor) {
  if (request.method !== "GET") await ensureVersionColumns(db);
  if (request.method === "GET" && segs.length === 1) {
    const rows = (await db.prepare(
      "SELECT * FROM holdings WHERE user_id = ? ORDER BY eval_krw DESC"
    ).bind(uidOf(db)).all()).results;
    return json({ holdings: rows });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (!b.name || !String(b.name).trim() || !b.account || !String(b.account).trim()) {
      return json({ error: "종목명(name)과 계좌(account)가 필요합니다." }, 400);
    }
    const numFields = ["qty", "avg_price", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate"];
    for (const f of numFields) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
    }
    for (const f of ["qty", "avg_price", "purchase_fx", "current_price", "eval_krw"]) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && Number(b[f]) < 0) {
        return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
      }
    }
    if (b.target_weight !== null && b.target_weight !== undefined && b.target_weight !== ""
        && (Number(b.target_weight) < 0 || Number(b.target_weight) > 1)) {
      return json({ error: "target_weight 값은 0~1 사이여야 합니다." }, 400);
    }
    const before = await db.prepare(
      "SELECT * FROM holdings WHERE user_id = ? AND account = ? AND name = ?")
      .bind(uidOf(db), String(b.account).trim(), String(b.name).trim()).first();
    const vals = {
      name: String(b.name).trim(),
      ticker: "ticker" in b ? (b.ticker || null) : (before?.ticker ?? null),
      market: "market" in b ? (b.market || null) : (before?.market ?? null),
      account: String(b.account).trim(),
      qty: "qty" in b ? (numOrNull(b.qty) ?? 0) : (before?.qty ?? 0),
      avg_price: "avg_price" in b ? numOrNull(b.avg_price) : (before?.avg_price ?? null),
      currency: "currency" in b ? (b.currency || "KRW") : (before?.currency || "KRW"),
      purchase_fx: "purchase_fx" in b ? numOrNull(b.purchase_fx) : (before?.purchase_fx ?? null),
      target_weight: "target_weight" in b ? numOrNull(b.target_weight) : (before?.target_weight ?? null),
      current_price: "current_price" in b ? numOrNull(b.current_price) : (before?.current_price ?? null),
      eval_krw: "eval_krw" in b ? numOrNull(b.eval_krw) : (before?.eval_krw ?? null),
      return_rate: "return_rate" in b ? numOrNull(b.return_rate) : (before?.return_rate ?? null),
    };
    const isNew = !before;
    const after = { ...before, id: before?.id ?? null, user_id: uidOf(db), ...vals,
      version: (before?.version ?? 0) + 1 };
    const change = rowChangeDesc(actor, "holdings", before, after, null, false, isNew);
    if (!isNew && !change) {
      return json({ ok: true, changes: 0, id: before.id, unchanged: true });
    }
    const updateCols = isNew
      ? ["ticker", "market", "qty", "avg_price", "currency", "purchase_fx",
         "target_weight", "current_price", "eval_krw", "return_rate"]
      : ["ticker", "market", "qty", "avg_price", "currency", "purchase_fx",
         "target_weight", "current_price", "eval_krw", "return_rate"].filter((c) => c in b);
    const updateSet = [
      ...updateCols.map((c) => `${c}=excluded.${c}`),
      "version=holdings.version + 1",
      "updated_at=datetime('now')",
    ].join(", ");
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO holdings (user_id, name, ticker, market, account, qty, avg_price,
         currency, purchase_fx, target_weight, current_price, eval_krw, return_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, account, name) DO UPDATE SET ${updateSet}`,
      binds: [uidOf(db), vals.name, vals.ticker, vals.market, vals.account,
        vals.qty, vals.avg_price, vals.currency, vals.purchase_fx, vals.target_weight,
        vals.current_price, vals.eval_krw, vals.return_rate],
    }], [change]);
    let rowId = before?.id ?? (Number(results[0]?.meta?.last_row_id) || null);
    if (!rowId) {
      const saved = await db.prepare("SELECT id FROM holdings WHERE user_id = ? AND account = ? AND name = ?")
        .bind(uidOf(db), vals.account, vals.name).first();
      rowId = saved?.id ?? null;
    }
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null, id: rowId });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "holdings", id);
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM holdings WHERE user_id = ? AND id = ?",
      binds: [uidOf(db), id],
    }], [before ? rowChangeDesc(actor, "holdings", before, null, null, true) : null]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  if (request.method === "PUT" && segs.length === 2) {
    if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const b = await parseJsonBody(request);
    const fields = ["qty", "avg_price", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate"];
    const sets = [];
    const binds = [];
    const vals = {};
    for (const f of fields) {
      if (!(f in b)) continue;
      if (b[f] !== null && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
      if (f !== "return_rate" && b[f] !== null && b[f] !== "" && Number(b[f]) < 0) {
        return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
      }
      if (f === "target_weight" && b[f] !== null && b[f] !== "" && Number(b[f]) > 1) {
        return json({ error: "target_weight 값은 0~1 사이여야 합니다." }, 400);
      }
      sets.push(`${f} = ?`);
      binds.push(numOrNull(b[f]));
      vals[f] = numOrNull(b[f]);
    }
    if (!sets.length) return json({ error: "no fields" }, 400);
    const before = await fetchRowById(db, "holdings", id);
    if (!before) return json({ error: "not found" }, 404);
    const conflict = versionConflict(before, b);
    if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
    sets.push("version = version + 1", "updated_at = datetime('now')");
    binds.push(uidOf(db), id);
    if (versionGuardSql(b)) binds.push(Number(b.expected_version));
    const after = { ...before, ...vals, version: (before.version ?? 1) + 1 };
    const results = await atomicWrite(db, [{
      sql: `UPDATE holdings SET ${sets.join(", ")} WHERE user_id = ? AND id = ?${versionGuardSql(b)}`,
      binds,
    }], [rowChangeDesc(actor, "holdings", before, after, null, true)]);
    if (versionGuardSql(b) && !(results[0]?.meta?.changes > 0)) {
      return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
    }
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version });
  }
  return null;
}

const TX_NUM_FIELDS = ["fx", "qty", "amount_krw", "settle_krw", "price_krw", "fee_krw",
  "tax_krw", "amount_usd", "settle_usd", "price_usd", "fee_usd", "tax_usd",
  "balance_qty", "balance_krw", "balance_usd"];

export async function handleTransactions(request, db, url, segs, actor) {
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (!isValidDateStr(b.date || "") || !b.section || !b.type || !b.row_hash) {
      return json({ error: "date, section, type, row_hash가 필요합니다." }, 400);
    }
    for (const f of TX_NUM_FIELDS) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
    }
    const before = await db.prepare(
      "SELECT * FROM transactions WHERE user_id = ? AND row_hash = ?")
      .bind(uidOf(db), String(b.row_hash)).first();
    const cols = ["date", "section", "type", "name", "code", ...TX_NUM_FIELDS, "row_hash"];
    const vals = {
      date: b.date, section: String(b.section), type: String(b.type),
      name: "name" in b ? (b.name || null) : (before?.name ?? null),
      code: "code" in b ? (b.code || null) : (before?.code ?? null),
      row_hash: String(b.row_hash),
    };
    for (const f of TX_NUM_FIELDS) vals[f] = f in b ? numOrNull(b[f]) : (before?.[f] ?? null);
    const isNew = !before;
    const after = { ...before, id: before?.id ?? null, user_id: uidOf(db), ...vals };
    const change = rowChangeDesc(actor, "transactions", before, after, null, false, isNew);
    if (!isNew && !change) {
      return json({ ok: true, id: before.id, unchanged: true });
    }
    const updateCols = isNew
      ? cols.filter((c) => c !== "row_hash")
      : cols.filter((c) => c !== "row_hash" && (c === "date" || c === "section" || c === "type" || c in b));
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO transactions (user_id, ${cols.join(", ")})
       VALUES (?, ${cols.map(() => "?").join(", ")})
       ON CONFLICT(user_id, row_hash) DO UPDATE SET
         ${updateCols.map((c) => `${c} = excluded.${c}`).join(", ")}`,
      binds: [uidOf(db), ...cols.map((c) => vals[c])],
    }], [change]);
    let rowId = before?.id ?? (Number(results[0]?.meta?.last_row_id) || null);
    if (!rowId) {
      const saved = await db.prepare("SELECT id FROM transactions WHERE user_id = ? AND row_hash = ?")
        .bind(uidOf(db), vals.row_hash).first();
      rowId = saved?.id ?? null;
    }
    return json({ ok: true, id: rowId });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "transactions", id);
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM transactions WHERE user_id = ? AND id = ?",
      binds: [uidOf(db), id],
    }], [before ? rowChangeDesc(actor, "transactions", before, null, null, true) : null]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  if (request.method !== "GET") return null;
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const type = url.searchParams.get("type");
  const tq = (url.searchParams.get("q") || "").trim();
  const pg = pageParams(url, 200, 1000);

  let where = "user_id = ?";
  const binds = [uidOf(db)];
  if (from) { where += " AND date >= ?"; binds.push(from); }
  if (to) { where += " AND date <= ?"; binds.push(to); }
  if (type) { where += " AND type = ?"; binds.push(type); }
  if (tq) {
    where += " AND (name LIKE ? ESCAPE '\\' OR type LIKE ? ESCAPE '\\')";
    binds.push(likePat(tq), likePat(tq));
  }
  const hasFilter = !!(from || to || type || tq);

  // chartRes의 SUM(c)가 전체 건수(total)와 정확히 같으므로 별도 COUNT(*) 스캔을 제거한다.
  // 필터가 없으면 DISTINCT type 목록도 chartRes에서 바로 도출한다.
  const queries = [
    db.prepare(`SELECT * FROM transactions WHERE ${where} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(...binds, pg.limit, pg.offset).all(),
    // 차트용 월×거래구분 집계 (필터 전체 적용, 표 limit과 무관).
    // 금액은 amount_krw 합계 — 달러 거래도 거래 시점 환율로 환산된 원화값이 들어 있음.
    db.prepare(`SELECT substr(date, 1, 7) AS ym, type, COUNT(*) AS c,
        SUM(ABS(COALESCE(amount_krw, 0))) AS amt
      FROM transactions WHERE ${where} GROUP BY ym, type ORDER BY ym`)
      .bind(...binds).all(),
  ];
  if (hasFilter) {
    queries.push(
      db.prepare("SELECT DISTINCT type FROM transactions WHERE user_id = ? ORDER BY type")
        .bind(uidOf(db)).all()
    );
  }
  const [rowsRes, chartRes, typesRes] = await Promise.all(queries);
  const chartRows = chartRes.results || [];
  const total = chartRows.reduce((s, r) => s + Number(r.c || 0), 0);
  const types = hasFilter
    ? (typesRes?.results || []).map((r) => r.type)
    : [...new Set(chartRows.map((r) => r.type))].sort();
  return json({
    transactions: rowsRes.results,
    types,
    chart: chartRows,
    total, page: pg.page, per_page: pg.per_page,
  });
}

// 같은 날짜의 총수익률 행(수치)과 TradingSecretary 행(본문)을 한 행으로 합침
function mergeReportRows(rows) {
  const byDate = new Map();
  for (const r of rows) {
    let m = byDate.get(r.date);
    if (!m) {
      m = {
        id: r.id, date: r.date,
        total_eval_krw: null, principal_krw: null, return_rate: null,
        fx_rate: null, fx_pnl_krw: null,
        has_body: 0, body_len: 0, snippet: null,
      };
      byDate.set(r.date, m);
    }
    if (r.kind === "총수익률") m.id = r.id;
    for (const f of ["total_eval_krw", "principal_krw", "return_rate", "fx_rate", "fx_pnl_krw"])
      if (m[f] == null && r[f] != null) m[f] = r[f];
    const bl = r.body_len ?? (r.body ? r.body.length : 0);
    if (bl > 0) { m.has_body = 1; m.body_len += bl; }
    if (!m.snippet && r.snippet) m.snippet = r.snippet;
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

export async function handleReports(request, env, db, url, segs, actor) {
  if (request.method === "GET" && segs.length === 1) {
    const pg = pageParams(url, 100, 500);
    const limit = pg.limit;
    const rq = (url.searchParams.get("q") || "").trim();
    const merged = url.searchParams.get("merged") === "1";
    let sql = `SELECT id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw,
               length(COALESCE(body, '')) AS body_len
               ${rq ? ", " + snippetSql("body") + " AS snippet" : ""}
               FROM reports WHERE user_id = ?`;
    const binds = rq ? [rq, rq, uidOf(db)] : [uidOf(db)];
    if (rq) {
      sql += " AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')";
      binds.push(likePat(rq), likePat(rq), likePat(rq));
    }
    // merged는 날짜 단위 페이징: 해당 페이지의 날짜들을 먼저 고르고 그 날짜 행만 조회
    let total;
    if (merged) {
      if (rq) {
        // 검색어가 있을 때 body LIKE 스캔을 3회(count·subquery·outer)→1회로 축소
        const pat = likePat(rq);
        const allDates = (await db.prepare(
          `SELECT DISTINCT date FROM reports
           WHERE user_id = ? AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')
           ORDER BY date DESC`
        ).bind(uidOf(db), pat, pat, pat).all()).results.map((r) => r.date);
        total = allDates.length;
        const pageDates = allDates.slice(pg.offset, pg.offset + limit);
        if (!pageDates.length) return json({ reports: [], total, page: pg.page, per_page: pg.per_page });
        const rows = (await db.prepare(
          `SELECT id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw,
                  length(COALESCE(body, '')) AS body_len,
                  ${snippetSql("body")} AS snippet
           FROM reports WHERE user_id = ? AND date IN (SELECT value FROM json_each(?))
           ORDER BY date DESC, id DESC`
        ).bind(rq, rq, uidOf(db), JSON.stringify(pageDates)).all()).results;
        return json({ reports: mergeReportRows(rows), total, page: pg.page, per_page: pg.per_page });
      }
      const [countRes, rows] = await Promise.all([
        db.prepare("SELECT COUNT(DISTINCT date) AS c FROM reports WHERE user_id = ?").bind(uidOf(db)).first(),
        db.prepare(
          `${sql} AND date IN (SELECT DISTINCT date FROM reports WHERE user_id = ? ORDER BY date DESC LIMIT ? OFFSET ?)
           ORDER BY date DESC, id DESC`
        ).bind(...binds, uidOf(db), limit, pg.offset).all().then((r) => r.results),
      ]);
      total = countRes?.c ?? 0;
      return json({ reports: mergeReportRows(rows), total, page: pg.page, per_page: pg.per_page });
    }
    sql += " ORDER BY date DESC LIMIT ? OFFSET ?";
    binds.push(limit, pg.offset);
    const countWhere = rq
      ? "user_id = ? AND (date LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')"
      : "user_id = ?";
    const countBinds = rq ? [uidOf(db), likePat(rq), likePat(rq), likePat(rq)] : [uidOf(db)];
    const [rows, countRes] = await Promise.all([
      db.prepare(sql).bind(...binds).all().then((r) => r.results),
      db.prepare(`SELECT COUNT(*) AS c FROM reports WHERE ${countWhere}`).bind(...countBinds).first(),
    ]);
    return json({ reports: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
  }
  if (request.method === "GET" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const row = await db.prepare("SELECT * FROM reports WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), id).first();
    if (!row) return json({ error: "not found" }, 404);
    // 같은 날짜의 다른 종류 행까지 합쳐서 상세로 내려줌
    const siblings = (await db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND date = ? ORDER BY id")
      .bind(uidOf(db), row.date).all()).results;
    const metric = siblings.find((r) => r.kind === "총수익률") || row;
    const summary = siblings.find((r) => r.kind === "총수익률")?.body || null;
    const reportBody = siblings
      .filter((r) => r.kind !== "총수익률" && r.body)
      .map((r) => r.body).join("\n\n") || null;
    return json({
      id: metric.id,
      date: row.date,
      kinds: siblings.map((r) => r.kind),
      total_eval_krw: metric.total_eval_krw,
      principal_krw: metric.principal_krw,
      return_rate: metric.return_rate,
      fx_rate: metric.fx_rate,
      fx_pnl_krw: metric.fx_pnl_krw,
      summary_body: summary,
      report_body: reportBody,
      body: reportBody || summary,
    });
  }
  if (request.method === "POST" && segs.length === 1) {
    if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
    const b = await parseJsonBody(request);
    if (!isValidDateStr(b.date || "") || !b.kind) return json({ error: "date, kind required" }, 400);
    for (const f of ["total_eval_krw", "principal_krw", "return_rate", "fx_rate", "fx_pnl_krw"]) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && !Number.isFinite(Number(b[f]))) {
        return json({ error: `${f} 값은 숫자여야 합니다.` }, 400);
      }
    }
    for (const f of ["total_eval_krw", "principal_krw", "fx_rate"]) {
      if (b[f] !== null && b[f] !== undefined && b[f] !== "" && Number(b[f]) < 0) {
        return json({ error: `${f} 값은 0 이상이어야 합니다.` }, 400);
      }
    }
    const uid = uidOf(db);
    const before = await db.prepare(
      "SELECT * FROM reports WHERE user_id = ? AND date = ? AND kind = ?")
      .bind(uid, b.date, b.kind).first();
    const vals = {
      date: b.date, kind: b.kind,
      total_eval_krw: "total_eval_krw" in b ? numOrNull(b.total_eval_krw) : (before?.total_eval_krw ?? null),
      principal_krw: "principal_krw" in b ? numOrNull(b.principal_krw) : (before?.principal_krw ?? null),
      return_rate: "return_rate" in b ? numOrNull(b.return_rate) : (before?.return_rate ?? null),
      fx_rate: "fx_rate" in b ? numOrNull(b.fx_rate) : (before?.fx_rate ?? null),
      fx_pnl_krw: "fx_pnl_krw" in b ? numOrNull(b.fx_pnl_krw) : (before?.fx_pnl_krw ?? null),
      body: "body" in b ? (b.body ?? null) : (before?.body ?? null),
    };
    const isNew = !before;
    const after = { ...before, id: before?.id ?? null, user_id: uid, ...vals };
    const change = rowChangeDesc(actor, "reports", before, after, null, false, isNew);
    if (!isNew && !change) {
      return json({ ok: true, id: before.id, unchanged: true });
    }
    const prevFids = isNew ? [] : extractFileIds(before.body).sort((x, y) => x - y);
    const nextFids = extractFileIds(vals.body).sort((x, y) => x - y);
    const refsChanged = prevFids.length !== nextFids.length
      || prevFids.some((fid, idx) => fid !== nextFids[idx]);
    if (refsChanged) await ensureFileRefs(db);
    const allCols = ["total_eval_krw", "principal_krw", "return_rate", "fx_rate", "fx_pnl_krw", "body"];
    const updateCols = isNew ? allCols : allCols.filter((c) => c in b);
    const writeDescs = [{
      sql: `INSERT INTO reports (user_id, date, kind, total_eval_krw, principal_krw, return_rate, fx_rate, fx_pnl_krw, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, date, kind) DO UPDATE SET
         ${updateCols.map((c) => `${c}=excluded.${c}`).join(", ")}`,
      binds: [uid, vals.date, vals.kind, vals.total_eval_krw,
        vals.principal_krw, vals.return_rate, vals.fx_rate, vals.fx_pnl_krw, vals.body],
    }];
    if (refsChanged) {
      writeDescs.push(
        ...fileRefSyncDescs(uid, "reports", before?.id ?? null, vals.body, {
          useLastInsertId: isNew,
          deleteOld: !isNew,
        })
      );
    }
    const results = await atomicWrite(db, writeDescs, [change]);
    let rowId = before?.id ?? (Number(results[0]?.meta?.last_row_id) || null);
    if (!rowId) {
      const saved = await db.prepare("SELECT id FROM reports WHERE user_id = ? AND date = ? AND kind = ?")
        .bind(uid, vals.date, vals.kind).first();
      rowId = saved?.id ?? null;
    }
    return json({ ok: true, id: rowId });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "reports", id);
    await ensureFileRefs(db);
    const results = await atomicWrite(db, [{
      sql: "DELETE FROM reports WHERE user_id = ? AND id = ?",
      binds: [uidOf(db), id],
    }], [
      before ? rowChangeDesc(actor, "reports", before, null, null, true) : null,
      { sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ? AND entity_id = ?", binds: [uidOf(db), "reports", id] },
    ]);
    return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
  }
  return null;
}

