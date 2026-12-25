// 전수검사 1~5순위 수정 사항 회귀 검증
// 실행: node tests/audit_fixes.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../public/_worker.js";
import { parseRssItems, parseTrendsItems } from "../scripts/news-cron/worker.js";
import { renderMarkdown } from "../public/js/markdown.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const sqlite = createTestDb();
const env = createEnv(sqlite);
const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
function readWorkerSrc(dirUrl = new URL("../src/worker/", import.meta.url)) {
  let out = "";
  for (const ent of readdirSync(dirUrl, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (ent.isDirectory()) out += readWorkerSrc(new URL(ent.name + "/", dirUrl));
    else if (ent.name.endsWith(".js")) out += "\n" + readFileSync(new URL(ent.name, dirUrl), "utf8");
  }
  return out;
}

function makeCookie(ver) {
  const payload = ver === undefined
    ? `v1.${Date.now() + 86400000}`
    : `v1.${Date.now() + 86400000}.${ver}`;
  const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
  return { cookie: `kdj_session=${payload}.${sig}` };
}
const TOKEN = { authorization: "Bearer test-token" };

async function call(method, path, { body, raw, headers = {}, customEnv = env } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  }), customEnv, {});
  return {
    status: res.status,
    data: await res.clone().json().catch(() => null),
    text: await res.text(),
  };
}

// 1. handleReports?merged=1 — 100개 초과 날짜에서도 D1 바인드 한도 오류 없음
{
  const ins = sqlite.prepare(
    "INSERT INTO reports (user_id, date, kind, body, created_at) VALUES (1, ?, '총수익률', ?, ?)"
  );
  for (let i = 0; i < 120; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    ins.run(d, `본문 내용 ${i}`, "2026-01-01T00:00:00Z");
  }
  const r = await call("GET", "/api/reports?merged=1&per_page=110", { headers: makeCookie() });
  check("reports merged=1 110개 날짜 조회 200", r.status === 200 && r.data?.reports?.length === 110);
}

// 2. worklog 태그 110개 필터 + 손상된 legacy notes.meta JSON 방어
{
  sqlite.prepare(
    `INSERT INTO notes (user_id, kind, title, date, body, meta, created_at, updated_at)
     VALUES (1, 'worklog', '손상메타', '2026-12-01', '본문', '{bad-json', '2026-12-01', '2026-12-01')`
  ).run();
  sqlite.prepare(
    `INSERT INTO notes (user_id, kind, title, date, body, meta, created_at, updated_at)
     VALUES (1, 'worklog', '정상메타', '2026-12-02', '본문', '{"종류":"[\\"업무\\",\\"환경\\"]"}', '2026-12-02', '2026-12-02')`
  ).run();
  const manyTags = Array.from({ length: 110 }, (_, i) => `태그${i}`).concat("업무").join(",");
  const r = await call("GET", `/api/notes?kind=worklog&tags=${encodeURIComponent(manyTags)}`, { headers: makeCookie() });
  check("worklog 110개 이상 태그 필터·손상 meta 방어",
    r.status === 200 && r.data?.notes?.some((n) => n.title === "정상메타"));
  const rSort = await call("GET", "/api/notes?kind=worklog&sort=tag&dir=asc", { headers: makeCookie() });
  check("worklog 손상 meta 정렬 200", rSort.status === 200);
}

// 3. notes.meta 잘못된 JSON 거부 (POST/PUT)
{
  const rPost = await call("POST", "/api/notes", {
    body: { kind: "qt", title: "잘못된메타", meta: "{broken" },
    headers: makeCookie(),
  });
  check("POST /api/notes 손상 meta 400", rPost.status === 400);
  const ok = await call("POST", "/api/notes", {
    body: { kind: "qt", title: "정상노트", meta: JSON.stringify({ passage: "창1:1" }) },
    headers: makeCookie(),
  });
  check("POST /api/notes 정상 meta 200", ok.status === 200 && ok.data?.id > 0);
  const rPut = await call("PUT", `/api/notes/${ok.data.id}`, {
    body: { title: "수정", meta: "{broken" },
    headers: makeCookie(),
  });
  check("PUT /api/notes 손상 meta 400", rPut.status === 400);
}

// 4. 전 기기 로그아웃 후 history preview/restore 보호
{
  const out = await call("POST", "/api/admin/logout-all", { body: {}, headers: makeCookie() });
  check("전 기기 로그아웃 200", out.status === 200 && out.data?.session_version === 2);
  const c2 = makeCookie(2);
  const hist = await call("GET", "/api/admin/history", { headers: c2 });
  const logoutRow = (hist.data?.history || []).find((x) => x.entity === "settings" && String(x.summary || "").includes("전 기기 로그아웃"));
  check("logout-all 이력 존재", Boolean(logoutRow?.id));
  const prev = await call("GET", `/api/admin/history/${logoutRow.id}/preview`, { headers: c2 });
  check("logout-all 이력 preview 차단(400)", prev.status === 400);
  const rest = await call("POST", `/api/admin/history/${logoutRow.id}/restore`, { body: {}, headers: c2 });
  check("logout-all 이력 restore 차단(400)", rest.status === 400);
}

// 5. CSRF Origin / Sec-Fetch-Site 방어 (쿠키 세션 차단, Bearer 토큰 허용)
{
  const c2 = makeCookie(2);
  const rSfs = await call("POST", "/api/notes", {
    body: { kind: "qt", title: "csrf" },
    headers: { ...c2, "sec-fetch-site": "cross-site" },
  });
  check("CSRF Sec-Fetch-Site cross-site 403", rSfs.status === 403);
  const rOrigin = await call("POST", "/api/notes", {
    body: { kind: "qt", title: "csrf" },
    headers: { ...c2, origin: "https://evil.example" },
  });
  check("CSRF 교차 Origin 403", rOrigin.status === 403);
  const rBearer = await call("PUT", "/api/settings", {
    body: { theme: "light" },
    headers: { ...TOKEN, origin: "https://evil.example" },
  });
  check("CSRF Bearer 토큰 예외 허용", rBearer.status === 200);
}

// 6. 요청 본문 크기 제한 (client-error 16KB, 단축어 256KB)
{
  const c2 = makeCookie(2);
  const bigErr = JSON.stringify({ message: "x".repeat(20 * 1024) });
  const rErr = await call("POST", "/api/client-error", { raw: bigErr, headers: c2 });
  check("client-error 16KB 초과 413", rErr.status === 413);

  const tok = await call("POST", "/api/admin/shortcut-token", { body: {}, headers: c2 });
  const sHdr = { authorization: `Bearer ${tok.data.token}` };
  const bigShortcut = JSON.stringify({ text: "a".repeat(300 * 1024) });
  const rShort = await call("POST", "/api/shortcut/expense", { raw: bigShortcut, headers: sHdr });
  check("단축어 본문 256KB 초과 413", rShort.status === 413);

  // parseBenefitOcr 음수 취소 금액 제외 & lastTextLine 초기화 검증
  const negText = [
    "카드 캐시백",
    "가상취소상점",
    "2026.12.20 거래",
    "1% 결제 시 캐시백",
    "-500원",
  ].join("\n");
  const rNeg = await call("POST", "/api/shortcut/benefit", { body: { text: negText }, headers: sHdr });
  check("혜택 OCR 음수 취소 금액 제외(양수 오인 차단)", rNeg.status === 422, JSON.stringify(rNeg.data));
  const resetText = [
    "카드 캐시백",
    "가상상점A",
    "2026.12.20 거래 · 혜택",
    "1% 결제 시 캐시백",
    "+300원",
    "2026.12.21 거래 · 혜택",
    "1% 결제 시 캐시백",
    "+400원",
  ].join("\n");
  const rReset = await call("POST", "/api/shortcut/benefit", { body: { text: resetText }, headers: sHdr });
  check("혜택 OCR lastTextLine 초기화(가맹점 재사용 차단)",
    rReset.status === 200 && rReset.data?.unmatched === 1, JSON.stringify(rReset.data));
}

// 7. handleBackupImport — foreign user_id / 손상 notes.meta 거부 + 자식→부모 역순 삭제
{
  const c2 = makeCookie(2);
  const badUid = {
    app: "kdj-lighthouse",
    tables: { notes: [{ id: 999, user_id: 2, kind: "qt", title: "침투", body: "", meta: "{}" }] },
  };
  const rUid = await call("POST", "/api/admin/backup/import", { body: badUid, headers: c2 });
  check("백업 복원 타 user_id 거부 400", rUid.status === 400);
  const badMeta = {
    app: "kdj-lighthouse",
    tables: { notes: [{ id: 999, user_id: 1, kind: "qt", title: "손상", body: "", meta: "{bad" }] },
  };
  const rMeta = await call("POST", "/api/admin/backup/import", { body: badMeta, headers: c2 });
  check("백업 복원 손상 notes.meta 거부 400", rMeta.status === 400);
  const wSrc = read("public/_worker.js");
  check("백업 복원 자식→부모 역순 DELETE", wSrc.includes("for (let i = plans.length - 1; i >= 0; i--)"));
}

// 8. workout_plan 동시성 충돌(409) & workout_logs 신규 INSERT 경쟁 방어
{
  const c2 = makeCookie(2);
  const basePlan = { rest: true, restDows: [0], offset: 0, extra: {}, sets: {}, name: "기본" };
  const init = await call("PUT", "/api/workouts/plan", { body: basePlan, headers: c2 });
  check("workout_plan 초기 저장 200", init.status === 200);
  const workerSrc = read("public/_worker.js");
  check("workout_plan WHERE value IS ? 낙관적 잠금 및 409",
    workerSrc.includes("WHERE user_id = ? AND key = 'workout_plan' AND value IS ?")
    && workerSrc.includes('code: "version_conflict"'));
  check("workout_logs 신규 INSERT에서 ON CONFLICT(id) DO UPDATE 제거",
    !workerSrc.slice(workerSrc.indexOf("for (let attempt = 0; attempt < 3"),
      workerSrc.indexOf("// ---- 메뉴·스킬 레지스트리")).includes("ON CONFLICT(id) DO UPDATE"));

  // 실제 동시 충돌 시뮬레이션: SELECT 직후 다른 요청이 값을 바꾼 상황을 에뮬레이트 (trackedDb.first는 stmt.all 호출)
  let mutatedOnce = false;
  const raceEnv = {
    ...env,
    DB: {
      prepare(sql) {
        const stmt = env.DB.prepare(sql);
        if (sql.includes("SELECT key, value FROM settings WHERE user_id = ? AND key = 'workout_plan'")) {
          const wrap = (s) => ({
            bind: (...args) => wrap(s.bind(...args)),
            async all() {
              const res = await s.all();
              if (!mutatedOnce) {
                mutatedOnce = true;
                sqlite.prepare("UPDATE settings SET value = ? WHERE user_id = 1 AND key = 'workout_plan'")
                  .run(JSON.stringify({ ...init.data.plan, name: "다른탭수정" }));
              }
              return res;
            },
            first: () => s.first(),
            run: () => s.run(),
          });
          return wrap(stmt);
        }
        return stmt;
      },
      batch: env.DB.batch ? (stmts) => env.DB.batch(stmts) : undefined,
    },
  };
  const rConflict = await call("PUT", "/api/workouts/plan", {
    body: { ...basePlan, name: "충돌시도" },
    headers: c2,
    customEnv: raceEnv,
  });
  check("workout_plan 실제 동시 수정 409 충돌",
    rConflict.status === 409 && rConflict.data?.code === "version_conflict",
    JSON.stringify({ status: rConflict.status, data: rConflict.data }));
}

// 9. news-cron apiclick URL 검증 (javascript: / 사설 IP 차단)
{
  const rss = `<rss><channel>
    <item><title>JS</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent("javascript:alert(1)")}</link></item>
    <item><title>Priv</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent("http://127.0.0.1/secret")}</link></item>
    <item><title>Ok</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent("https://example.com/news/1")}</link></item>
  </channel></rss>`;
  const items = parseRssItems(rss, { source: "test" });
  check("news-cron apiclick 비공개·비http URL 차단",
    items.length === 1 && items[0].link === "https://example.com/news/1", JSON.stringify(items));

  const trends = `<rss><channel><item><title>T</title><link>javascript:alert(1)</link><ht:news_item><ht:news_item_url>http://169.254.169.254/latest</ht:news_item_url><ht:news_item_title>X</ht:news_item_title></ht:news_item></item></channel></rss>`;
  const tItems = parseTrendsItems(trends);
  check("news-cron trends 비공개·비http URL 안전 폴백",
    tItems.length === 1 && tItems[0].link === "https://trends.google.com/trending?geo=KR", JSON.stringify(tItems));
}

// 10. mdInline URL·태그 파싱 보존
{
  const md = '[링크](https://example.com/a__b*c*$x$) <date start="2026-12-23"/> <todo checked="true">할일</todo> <video src="/api/files/1" controls></video>';
  const html = renderMarkdown(md);
  check("mdInline URL 특수문자 보존",
    html.includes('href="https://example.com/a__b*c*$x$"'), html);
  check("mdInline date/todo/video 태그 렌더링",
    html.includes("md-date-mention") && html.includes("☑ 할일") && html.includes('<video src="/api/files/1"'), html);
}

// 11. admin.js parseDbTime 타임존 중복 방지 & sw.js 캐시 가드 & style.css 토큰 정리
{
  const adminSrc = read("public/js/views/admin.js");
  check("admin.js parseDbTime Z/오프셋 유지", adminSrc.includes("/(?:Z|[+-]\\d{2}:?\\d{2})$/i.test(v)"));
  const swSrc = read("public/sw.js");
  check("sw.js redirect/login/no-store 캐시 차단",
    swSrc.includes("!res.redirected") && swSrc.includes("no-store|private") && swSrc.includes('pathname === "/login"'));
  const css = read("public/style.css");
  check("style.css 미정의 토큰 및 오용 --accent 제거",
    !/--(?:destructive|danger|surface|surface-muted|text|accent-soft)\b/.test(css)
    && !css.includes("var(--accent, #1e40af)"));
}

// 12. 월별 지출 조회·요약·단건 조회 & storage SQL 필터링
{
  const c2 = makeCookie(2);
  sqlite.prepare(
    `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime, category, method, io, month)
     VALUES (1, '전월', '2026-11-10T10:00', 10000, 10000, 500, 200, '식비', '신용카드', '지출', '2026-11')`
  ).run();
  const idCur = Number(sqlite.prepare(
    `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime, category, method, io, month)
     VALUES (1, '당월', '2026-12-15T12:00', 8000, 8000, 300, 100, '카페', '토스페이', '지출', '2026-12')`
  ).run().lastInsertRowid);
  const rMonth = await call("GET", "/api/expenses?month=2026-12&include_summary=1", { headers: c2 });
  check("expenses 월별 조회·요약 합계 일치",
    rMonth.status === 200
    && rMonth.data?.expenses?.length === 1
    && rMonth.data.expenses[0].name === "당월"
    && rMonth.data?.months?.find((x) => x.m === "2026-11")?.net === 9300
    && rMonth.data?.months?.find((x) => x.m === "2026-12")?.net === 7600,
    JSON.stringify(rMonth.data));
  const rFallback = await call("GET", "/api/expenses?month=2027-01&include_summary=1", { headers: c2 });
  check("expenses 빈 월 요청 시 최신 월 폴백",
    rFallback.status === 200 && rFallback.data?.month === "2026-12" && rFallback.data?.expenses?.length === 1);
  const rId = await call("GET", `/api/expenses?id=${idCur}`, { headers: c2 });
  check("expenses id 단건 조회", rId.status === 200 && rId.data?.expenses?.[0]?.id === idCur);
  const wSrc = read("public/_worker.js");
  check("storage 파일 참조 SQL LIKE 필터링",
    wSrc.includes("body LIKE '%/api/files/%'"));
}

// 13. 교차 요청 Promise 캐시 금지 (handle_cross_request_promise_resolution 재발 방지)
{
  const wSrc = readWorkerSrc();
  check("전역 WeakMap Promise 캐시 없음 (WeakSet 완료 플래그만 사용)",
    !/new WeakMap\s*\(/.test(wSrc)
    && !wSrc.includes("newsInflight")
    && wSrc.includes("let reqStatsReady = false;")
    && wSrc.includes("let d1UsageReady = false;"));
  check("ensureOnce 완료 후에만 WeakSet 기록·중복 컬럼 오류 허용",
    wSrc.includes("async function ensureOnce(doneSet, db, fn)")
    && wSrc.includes("isDuplicateColErr"));

  // 1) 정상 스키마의 콜드 isolate에서 GET 조회는 PRAGMA/ALTER TABLE을 0회 실행해야 한다.
  const coldSqlite = createTestDb();
  let coldDdlCount = 0;
  const coldDb = {
    prepare(sql) {
      const base = coldSqlite.prepare(sql);
      let binds = [];
      const stmt = {
        bind(...a) { binds = a; return stmt; },
        async all() {
          if (/^\s*(PRAGMA|ALTER TABLE|CREATE TABLE|CREATE INDEX)/i.test(sql)) coldDdlCount++;
          return { results: base.all(...binds), meta: { rows_read: 1, rows_written: 0 } };
        },
        async first() { return (await stmt.all()).results[0] ?? null; },
        async run() {
          if (/^\s*(PRAGMA|ALTER TABLE|CREATE TABLE|CREATE INDEX)/i.test(sql)) coldDdlCount++;
          const r = base.run(...binds);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid), rows_written: Number(r.changes) } };
        },
      };
      return stmt;
    },
  };
  const coldEnv = { ...env, DB: coldDb };
  const c2 = makeCookie(2);
  const coldGets = await Promise.all([
    worker.fetch(new Request(HOST + "/api/expenses?month=2026-12", { headers: c2 }), coldEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/events?from=2026-12-01&to=2026-12-31", { headers: c2 }), coldEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/notes?kind=qt", { headers: c2 }), coldEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/holdings", { headers: c2 }), coldEnv, { waitUntil() {} }),
  ]);
  check("콜드 GET 4종 200 응답 + PRAGMA/DDL 0회",
    coldGets.every((r) => r.status === 200) && coldDdlCount === 0,
    `statuses=${coldGets.map((r) => r.status).join(",")}, ddl=${coldDdlCount}`);

  // 2) 구 스키마(version 컬럼 누락)에서도 첫 요청 실패가 동시 요청을 전염시키지 않고 자동 보정한다.
  const isolatedSqlite = createTestDb();
  isolatedSqlite.exec("ALTER TABLE events DROP COLUMN version");
  let firstPragma = true;
  const flakyDb = {
    prepare(sql) {
      const base = isolatedSqlite.prepare(sql);
      let binds = [];
      const stmt = {
        bind(...a) { binds = a; return stmt; },
        async all() {
          if (/PRAGMA table_info\(notes\)/i.test(sql) && firstPragma) {
            firstPragma = false;
            throw new Error("simulated canceled request");
          }
          return { results: base.all(...binds), meta: { rows_read: 1, rows_written: 0 } };
        },
        async first() { return (await stmt.all()).results[0] ?? null; },
        async run() {
          const r = base.run(...binds);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid), rows_written: Number(r.changes) } };
        },
      };
      return stmt;
    },
  };
  const flakyEnv = { ...env, DB: flakyDb };
  const [res1, res2] = await Promise.all([
    worker.fetch(new Request(HOST + "/api/events", { headers: c2 }), flakyEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/holdings", { headers: c2 }), flakyEnv, { waitUntil() {} }),
  ]);
  check("첫 요청 스키마 점검 실패가 동시 요청을 전염시키지 않음",
    res1.status === 500 && res2.status === 200,
    `res1=${res1.status}, res2=${res2.status}`);
  const res3 = await worker.fetch(new Request(HOST + "/api/events", { headers: c2 }), flakyEnv, { waitUntil() {} });
  check("구 스키마 자동 보정 후 재요청 정상 복구", res3.status === 200, `res3=${res3.status}`);
}

finish("audit fixes");
