// 현재 환율 API + 환율 카드 토글 설정 기록 검증
// 실행: node tests/fx.test.mjs
import { createHmac } from "node:crypto";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;

const realFetch = globalThis.fetch;
let fetchCalls = [];
function mockFetch(handler) {
  fetchCalls = [];
  globalThis.fetch = async (url, opts) => {
    fetchCalls.push(String(url));
    return handler(String(url), opts);
  };
}
const jsonRes = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

async function freshWorker(tag) {
  const sqlite = createTestDb();
  const env = createEnv(sqlite);
  const worker = (await import(`../public/_worker.js?fx=${tag}`)).default;
  const call = async (method, path, body, { session = true } = {}) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(session ? { cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }), env, {});
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { sqlite, env, call };
}

// 1) Yahoo 성공: 현재가·전일대비·시리즈·캐시
{
  const { call } = await freshWorker("yahoo");
  const day = 86400;
  const t0 = Date.UTC(2026, 11, 15) / 1000;
  mockFetch((url) => {
    if (url.includes("yahoo")) {
      return jsonRes({
        chart: { result: [{
          meta: { regularMarketPrice: 1343.32, regularMarketTime: t0 + 3 * day + 3600 },
          timestamp: [t0, t0 + day, t0 + 2 * day, t0 + 3 * day],
          indicators: { quote: [{ close: [1330.1, 1335.5, null, 1340.0] }] },
        }] },
      });
    }
    throw new Error("unexpected " + url);
  });
  let r = await call("GET", "/api/fx");
  check("yahoo 현재 환율", r.status === 200 && r.data.rate === 1343.32 && r.data.source === "yahoo", JSON.stringify(r.data));
  check("전일대비 계산", r.data.prev_rate === 1335.5 && Math.abs(r.data.change_pct - 0.59) < 0.01,
    `prev=${r.data.prev_rate} pct=${r.data.change_pct}`);
  check("시리즈 null 제거+당일 갱신",
    r.data.series.length === 3 && r.data.series[2].rate === 1343.32);
  const callsAfterFirst = fetchCalls.length;
  r = await call("GET", "/api/fx");
  check("10분 캐시(재호출 없음)", r.status === 200 && fetchCalls.length === callsAfterFirst);
  r = await call("GET", "/api/fx", null, { session: false });
  check("비로그인 /api/fx 401", r.status === 401);
}

// 2) Yahoo 실패 → Frankfurter 폴백
{
  const { call } = await freshWorker("frank");
  mockFetch((url) => {
    if (url.includes("yahoo")) return jsonRes({}, 429);
    if (url.includes("frankfurter")) {
      return jsonRes({ rates: {
        "2026-12-16": { KRW: 1340.0 },
        "2026-12-17": { KRW: 1344.58 },
      } });
    }
    throw new Error("unexpected " + url);
  });
  const r = await call("GET", "/api/fx");
  check("frankfurter 폴백", r.status === 200 && r.data.source === "frankfurter" && r.data.rate === 1344.58);
  check("frankfurter 전일대비", r.data.prev_rate === 1340 && r.data.change_pct > 0);
}

// 3) 외부 전부 실패 → 리포트 fx_rate 폴백
{
  const { sqlite, call } = await freshWorker("reports");
  sqlite.exec(`INSERT INTO reports (user_id, date, kind, fx_rate) VALUES
    (1, '2026-12-17', '총수익률', 1345.8),
    (1, '2026-12-18', '총수익률', 1342.9)`);
  mockFetch(() => { throw new Error("network down"); });
  const r = await call("GET", "/api/fx");
  check("리포트 폴백", r.status === 200 && r.data.source === "reports" && r.data.rate === 1342.9);
  check("리포트 전일대비 하락", r.data.change_pct < 0 && r.data.prev_rate === 1345.8);
}

// 4) 데이터 없음 → 502
{
  const { call } = await freshWorker("empty");
  mockFetch(() => { throw new Error("network down"); });
  const r = await call("GET", "/api/fx");
  check("데이터 없음 502", r.status === 502);
}

// 4-1) 타임아웃 AbortSignal 전달 + 타임아웃·깨진 JSON 폴백
{
  const { sqlite, call } = await freshWorker("timeout-json");
  sqlite.exec(`INSERT INTO reports (user_id, date, kind, fx_rate) VALUES (1, '2026-12-18', '총수익률', 1351.2)`);
  const signals = [];
  mockFetch((url, opts) => {
    signals.push([url.includes("yahoo") ? "yahoo" : "frankfurter", opts?.signal instanceof AbortSignal]);
    if (url.includes("yahoo")) {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }
    return new Response("{broken json", { status: 200, headers: { "content-type": "application/json" } });
  });
  const r = await call("GET", "/api/fx");
  check("FX 외부 호출 모두 AbortSignal 타임아웃 전달",
    signals.length === 2 && signals.every(([, ok]) => ok), JSON.stringify(signals));
  check("FX Yahoo 타임아웃 + Frankfurter 깨진 JSON → 리포트 폴백",
    r.status === 200 && r.data.source === "reports" && r.data.rate === 1351.2, JSON.stringify(r.data));
}

// 4-2) FX 리포트 폴백 크로스유저 캐시 격리 (p0_fixes 병합)
{
  const { sqlite, env } = await freshWorker("isolation");
  sqlite.prepare("INSERT OR IGNORE INTO users (id, email, display_name) VALUES (2, 'user2@example.com', 'user2')").run();
  sqlite.prepare("INSERT OR REPLACE INTO reports (user_id, date, kind, fx_rate) VALUES (1, '2026-12-25', '총수익률', 1350)").run();
  sqlite.prepare("INSERT OR REPLACE INTO reports (user_id, date, kind, fx_rate) VALUES (2, '2026-12-25', '총수익률', 1420)").run();
  const { sessionCookie } = await import("../src/worker/lib/auth.js");
  const wMod = (await import("../public/_worker.js?fx=isolation")).default;
  const c1 = (await sessionCookie(env, 1)).split(";")[0];
  const c2 = (await sessionCookie(env, 2)).split(";")[0];
  mockFetch(() => { throw new Error("fx upstream down"); });
  const r1 = await wMod.fetch(new Request(HOST + "/api/fx", { headers: { cookie: c1 } }), env, {});
  const d1 = await r1.json();
  const r2 = await wMod.fetch(new Request(HOST + "/api/fx", { headers: { cookie: c2 } }), env, {});
  const d2 = await r2.json();
  check("FX 리포트 폴백 사용자 1은 1350 반환", r1.status === 200 && d1.rate === 1350 && d1.source === "reports", JSON.stringify(d1));
  check("FX 리포트 폴백 사용자 2는 1420 반환 (캐시 누출 없음)", r2.status === 200 && d2.rate === 1420 && d2.source === "reports", JSON.stringify(d2));
}

// 5) 토글 설정 저장 + 변경 기록
{
  const { sqlite, call } = await freshWorker("settings");
  let r = await call("PUT", "/api/settings/fx_card_mode", { value: "avg" });
  check("fx_card_mode 저장", r.status === 200);
  r = await call("GET", "/api/settings");
  check("fx_card_mode 조회", r.data.settings.fx_card_mode === "avg");
  const rows = sqlite.prepare(
    "SELECT * FROM history WHERE entity = 'settings' AND entity_id = 'fx_card_mode'").all();
  check("토글 변경 기록 1건", rows.length === 1 && rows[0].title === "환율 카드 표시" && rows[0].actor === "사용자",
    JSON.stringify(rows[0] || {}));
  await call("PUT", "/api/settings/fx_card_mode", { value: "avg" });
  const rows2 = sqlite.prepare(
    "SELECT * FROM history WHERE entity = 'settings' AND entity_id = 'fx_card_mode'").all();
  check("같은 값 재저장은 미기록", rows2.length === 1);
}


// 5-1) 지수 API: 나스닥·S&P 500 순차 조회 + 캐시 + 부분 실패 기록
{
  const { sqlite, call } = await freshWorker("indices");
  const day = 86400;
  const t0 = Date.UTC(2026, 11, 15) / 1000;
  const chart = (price, closes) => jsonRes({ chart: { result: [{
    meta: { regularMarketPrice: price, regularMarketTime: t0 + 3 * day + 3600 },
    timestamp: [t0, t0 + day, t0 + 2 * day, t0 + 3 * day],
    indicators: { quote: [{ close: closes }] },
  }] } });
  let inflight = 0, maxInflight = 0;
  mockFetch(async (url) => {
    inflight++; maxInflight = Math.max(maxInflight, inflight);
    await new Promise((r) => setTimeout(r, 5));
    inflight--;
    if (url.includes("%5EIXIC")) return chart(24850.5, [24500, 24600, 24700, 24800]);
    if (url.includes("%5EGSPC")) return chart(6820.25, [6750, 6780, 6800, 6810]);
    throw new Error("unexpected " + url);
  });
  let r = await call("GET", "/api/indices");
  check("나스닥 지수값·전일대비", r.status === 200 && r.data.nasdaq.rate === 24850.5 && r.data.nasdaq.prev_rate === 24700,
    JSON.stringify(r.data.nasdaq));
  check("S&P 500 지수값·시리즈", r.data.sp500.rate === 6820.25 && r.data.sp500.series.length === 4);
  check("같은 호스트 순차 조회", maxInflight === 1, `max=${maxInflight}`);
  const calls = fetchCalls.length;
  r = await call("GET", "/api/indices");
  check("지수 10분 캐시", r.status === 200 && fetchCalls.length === calls);
  r = await call("GET", "/api/indices", null, { session: false });
  check("비로그인 /api/indices 401", r.status === 401);
  check("성공 시 에러 기록 없음",
    sqlite.prepare("SELECT COUNT(*) AS n FROM api_errors").get().n === 0);
}
{
  const { sqlite, call } = await freshWorker("indices-partial");
  const day = 86400;
  const t0 = Date.UTC(2026, 11, 15) / 1000;
  mockFetch((url) => {
    if (url.includes("%5EIXIC")) return jsonRes({}, 503);
    return jsonRes({ chart: { result: [{
      meta: { regularMarketPrice: 6820.25, regularMarketTime: t0 + day },
      timestamp: [t0, t0 + day],
      indicators: { quote: [{ close: [6800, 6810] }] },
    }] } });
  });
  const r = await call("GET", "/api/indices");
  check("한쪽 실패해도 나머지 반환", r.status === 200 && !r.data.nasdaq && r.data.sp500.rate === 6820.25);
  const errs = sqlite.prepare("SELECT * FROM api_errors WHERE root='indices'").all();
  check("부분 실패 api_errors 기록", errs.length === 1 && errs[0].message.includes("nasdaq"),
    JSON.stringify(errs));
}
{
  const { sqlite, call } = await freshWorker("indices-empty");
  mockFetch(() => { throw new Error("network down"); });
  const r = await call("GET", "/api/indices");
  check("지수 전부 실패 502", r.status === 502);
  const errs = sqlite.prepare("SELECT * FROM api_errors WHERE root='indices'").all();
  check("전부 실패 원인 기록", errs.length >= 1 && errs[0].message.includes("nasdaq"),
    JSON.stringify(errs));
}

globalThis.fetch = realFetch;

// 6) 홈 요약 카드 스파크라인 (공용 컴포넌트)
{
  const { sparkline, fxSparkline } = await import("../public/js/ui.js");
  const pts = [
    { x: "2026-12-16", y: -0.05 },
    { x: "2026-12-17", y: -0.13 },
    { x: "2026-12-18", y: -0.1067 },
  ];
  const s = sparkline(pts, { color: "var(--down)", fmt: (v) => (v * 100).toFixed(2) + "%", zeroLine: true });
  check("스파크라인 툴팁 3점", (s.match(/data-tip/g) || []).length === 3 && s.includes("-10.67%"));
  check("스파크라인 0선", s.includes("stroke-dasharray"));
  check("스파크라인 데이터 부족 시 자리 유지", sparkline([{ x: "a", y: 1 }]).includes("spark-spacer"));
  const fx = fxSparkline(
    [{ date: "2026-12-17", rate: 1353.2 }, { date: "2026-12-18", rate: 1343.55 }], false);
  check("환율 스파크라인 툴팁 값", fx.includes("1,343.55원") && fx.includes("var(--down)"));
}

// 7) 환율 카드 보조줄 한 줄 고정 (토글 시 카드 높이 변동 방지)
{
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  const rule = css.match(/\.fx-card \.stat-sub \{([^}]*)\}/)?.[1] || "";
  check("환율 보조줄 폰트 축소+줄바꿈 방지",
    /font-size:\s*11px/.test(rule) && /white-space:\s*nowrap/.test(rule) && /min-height:/.test(rule),
    rule.trim());
}

  const { fxCurrentBody } = await import("../public/js/ui.js");
  const idx = fxCurrentBody(
    { rate: 24850.5, change: 150.5, change_pct: 0.61, as_of: "2026-12-19T21:00:00.000Z",
      series: [{ date: "2026-12-18", rate: 24700 }, { date: "2026-12-19", rate: 24850.5 }] },
    { unit: "", failText: "지수 데이터를 가져오지 못했습니다" });
  check("지수 카드 본문 값·추이", idx.includes("24,850.5") && !idx.includes("24,850.5원") && idx.includes("+0.61%"));
  check("지수 카드 실패 문구", fxCurrentBody(null, { unit: "", failText: "지수 데이터를 가져오지 못했습니다" })
    .includes("지수 데이터를 가져오지 못했습니다"));

finish();
