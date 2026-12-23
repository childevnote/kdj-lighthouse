// 쿼리 최적화 · 구조 개선(nextRowId 제거·R2 듀얼·file_refs·텔레메트리·ResizeObserver) · 멀티유저 격리 검증
// 실행: node tests/query_scale_hardening.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { collectNews } from "../scripts/news-cron/worker.js";
import { reportClientError } from "../public/js/core.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();

function makeCookie(userId = 1, ver = 1) {
  const exp = Date.now() + 30 * 86400000;
  const payload = userId === 1 ? `v1.${exp}.${ver}` : `v1.${exp}.${ver}.${userId}`;
  const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
  return `kdj_session=${payload}.${sig}`;
}

function createMockR2() {
  const store = new Map();
  return {
    store,
    async put(key, body, opts = {}) {
      const bytes = body instanceof Uint8Array ? new Uint8Array(body) : new Uint8Array(await new Response(body).arrayBuffer());
      store.set(key, { bytes, size: bytes.length, httpMetadata: opts.httpMetadata || {} });
    },
    async head(key) {
      const it = store.get(key);
      return it ? { key, size: it.size, httpMetadata: it.httpMetadata } : null;
    },
    async get(key, opts = {}) {
      const it = store.get(key);
      if (!it) return null;
      let bytes = it.bytes;
      if (opts?.range) {
        const off = opts.range.offset || 0;
        const len = opts.range.length ?? (bytes.length - off);
        bytes = bytes.subarray(off, off + len);
      }
      return {
        key,
        size: bytes.length,
        body: bytes,
        httpMetadata: it.httpMetadata,
      };
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

// =========================================================================
// 1) EXPLAIN QUERY PLAN: 범위 조건 + 누락 인덱스 활용 검증
// =========================================================================
{
  const sqlite = createTestDb();
  const planOf = (sql, ...binds) => sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...binds)
    .map((r) => r.detail).join(" | ");

  const pExp = planOf(
    "SELECT * FROM expenses WHERE user_id = ? AND paid_at >= ? AND paid_at < ? ORDER BY paid_at, id",
    1, "2026-12", "2027-01");
  check("EXPLAIN expenses 월별 범위 인덱스", pExp.includes("idx_expenses_user_paid"), pExp);

  const pEvt = planOf(
    "SELECT * FROM events WHERE user_id = ? AND date < ? AND ((end_date IS NULL AND date >= ?) OR end_date >= ?)",
    1, "2027-01-01", "2026-12-01", "2026-12-01");
  check("EXPLAIN events 기간 범위 인덱스", pEvt.includes("idx_events_user_date"), pEvt);

  const pNotes = planOf(
    "SELECT * FROM notes WHERE user_id = ? AND kind = ? AND date >= ? AND date < ? ORDER BY date DESC, id DESC",
    1, "worklog", "2026-12", "2027-01");
  check("EXPLAIN notes 월별 범위 인덱스", pNotes.includes("idx_notes_user_kind"), pNotes);

  const pErr = planOf(
    "SELECT root, method, status, message, created_at FROM api_errors WHERE created_at >= datetime('now', '-30 days') ORDER BY created_at DESC LIMIT 1000");
  check("EXPLAIN api_errors 최근 30일 인덱스", pErr.includes("idx_api_errors_created"), pErr);

  const pHist = planOf(
    "SELECT MAX(created_at) FROM history WHERE user_id = ? AND actor = '스킬' AND entity = 'events'", 1);
  check("EXPLAIN history (user,actor,entity,created_at) 인덱스",
    pHist.includes("idx_history_user_actor_entity_created"), pHist);

  const pNews = planOf(
    "SELECT title FROM news_items WHERE tab = ? AND collected_at >= datetime('now', '-26 hours')", "domestic");
  check("EXPLAIN news_items (tab,collected_at) 인덱스", pNews.includes("idx_news_items_tab_collected"), pNews);

  const pNewsPop = planOf(
    "SELECT title FROM news_items WHERE tab = 'popular' AND batch = 1 ORDER BY rank ASC LIMIT 7");
  check("EXPLAIN news_items popular (tab,batch,rank) 인덱스", pNewsPop.includes("idx_news_items_tab_batch"), pNewsPop);

  const pToken = planOf(
    "SELECT user_id, token_hash FROM shortcut_tokens WHERE token_hash = ?", "abc");
  check("EXPLAIN shortcut_tokens token_hash 인덱스", pToken.includes("idx_shortcut_tokens_hash"), pToken);
}

// =========================================================================
// 2) 전역 검색 중복 스캔 제거 & 노트 패싯 3→1 병합
// =========================================================================
{
  const sqlite = createTestDb();
  const baseEnv = createEnv(sqlite);
  const queries = [];
  const spyDb = {
    prepare(sql) {
      queries.push(sql);
      return baseEnv.DB.prepare(sql);
    },
    batch: baseEnv.DB.batch,
  };
  const env = { ...baseEnv, DB: spyDb };
  const cookie = makeCookie(1, 1);
  const call = async (method, path, body) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: { "content-type": "application/json", cookie },
      body: body ? JSON.stringify(body) : undefined,
    }), env, {});
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  await call("POST", "/api/notes", { kind: "worklog", title: "검색 키워드 노트", date: "2026-12-10", body: "본문" });
  await call("POST", "/api/notes", { kind: "worklog", title: "날짜없는 노트", body: "본문" });
  await call("POST", "/api/expenses", { name: "검색 키워드 커피", paid_at: "2026-12-10T10:00", amount: 5000 });

  queries.length = 0;
  const sAll = await call("GET", "/api/search?q=검색%20키워드");
  const searchSqls = queries.filter((q) => /FROM notes|FROM expenses/i.test(q));
  check("전역 검색 전체 total/kind_counts 정확",
    sAll.status === 200 && sAll.data.total === 2 && sAll.data.results.length === 2
    && sAll.data.kind_counts.length === 2, JSON.stringify(sAll.data));
  check("전역 검색 countRes 제거 (쿼리 2회만)", searchSqls.length === 2, `sqls=${searchSqls.length}`);

  queries.length = 0;
  const sExp = await call("GET", "/api/search?q=검색%20키워드&kind=expense");
  const expRowSql = queries.find((q) => /ORDER BY title_match DESC/.test(q)) || "";
  check("전역 검색 kind=expense 시 notes UNION 생략",
    sExp.status === 200 && sExp.data.total === 1 && sExp.data.results[0].type === "expense"
    && !expRowSql.includes("UNION ALL") && !expRowSql.includes("FROM notes"), expRowSql);

  queries.length = 0;
  const nList = await call("GET", "/api/notes?kind=worklog");
  check("노트 패싯 3→1 병합 결과 일치",
    nList.status === 200 && nList.data.total_all === 2
    && nList.data.date_states?.has_date === 1 && nList.data.date_states?.no_date === 1
    && nList.data.months.length === 1 && nList.data.months[0].month === "2026-12",
    JSON.stringify({ total_all: nList.data.total_all, ds: nList.data.date_states, months: nList.data.months }));
  const nEmpty = await call("GET", "/api/notes?kind=qt");
  check("빈 노트 kind 패싯 호환",
    nEmpty.status === 200 && nEmpty.data.total_all === 0
    && nEmpty.data.date_states?.has_date === null && nEmpty.data.months.length === 0);
}

// =========================================================================
// 3) news-cron N+1 제거 및 UPSERT 검증
// =========================================================================
{
  const sqlite = createTestDb();
  const baseEnv = createEnv(sqlite);
  let selectIdCalls = 0;
  const countedDb = {
    prepare(sql) {
      if (/SELECT id FROM news_items WHERE tab = \? AND link = \?/i.test(sql)) selectIdCalls++;
      return baseEnv.DB.prepare(sql);
    },
    batch: baseEnv.DB.batch,
  };
  const trendsXml = `<?xml version="1.0"?><rss xmlns:ht="https://trends.google.com/trending/rss" version="2.0"><channel>
    <item><title>인공지능</title><link>https://trends.google.com/trending?geo=KR</link>
      <pubDate>Tue, 22 Dec 2026 10:00:00 GMT</pubDate>
      <ht:news_item><ht:news_item_title>AI 반도체 신기록</ht:news_item_title>
        <ht:news_item_url>https://example.com/news/ai-1</ht:news_item_url>
        <ht:news_item_source>전자신문</ht:news_item_source>
        <ht:news_item_snippet>AI 반도체 수요가 급증하며 실적이 크게 늘었다.</ht:news_item_snippet>
      </ht:news_item></item>
  </channel></rss>`;
  const mockFetch = async (url) => {
    if (String(url).includes("trends.google.com")) {
      return new Response(trendsXml, { status: 200, headers: { "content-type": "application/xml" } });
    }
    if (String(url).includes("example.com/news/ai-1")) {
      return new Response("<html><body><p>인공지능 반도체 시장이 전년 대비 크게 성장했다는 보고서가 발표됐다.</p></body></html>",
        { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response("<rss><channel></channel></rss>", { status: 200 });
  };
  const r1 = await collectNews({ DB: countedDb }, mockFetch);
  const firstBatch = sqlite.prepare("SELECT batch, summary FROM news_items WHERE tab = 'popular'").get();
  await new Promise((r) => setTimeout(r, 5));
  const r2 = await collectNews({ DB: countedDb }, mockFetch);
  const rowsAfter = sqlite.prepare("SELECT batch, summary FROM news_items WHERE tab = 'popular'").all();
  check("news-cron N+1 SELECT id 호출 0회", selectIdCalls === 0, `selectIdCalls=${selectIdCalls}`);
  check("news-cron 재수집 시 중복 없이 인기 batch 갱신·기존 summary 유지",
    r1.stored === 1 && r2.fresh === 0 && rowsAfter.length === 1
    && rowsAfter[0].batch > firstBatch.batch && rowsAfter[0].summary === firstBatch.summary,
    JSON.stringify({ r1, r2, firstBatch, rowsAfter }));
}

// =========================================================================
// 4) nextRowId 완전 제거 + AUTOINCREMENT + history/idempotency 원자 정합성
// =========================================================================
{
  const wSrc = readFileSync(new URL("../public/_worker.js", import.meta.url), "utf8");
  check("_worker.js에 nextRowId 완전 제거", !wSrc.includes("nextRowId"));
  check("_worker.js에 하드코딩 USER_ID 상수 제거", !/\bUSER_ID\b/.test(wSrc));

  const sqlite = createTestDb();
  const env = createEnv(sqlite);
  const cookie = makeCookie(1, 1);
  const post = (path, body, idem) => worker.fetch(new Request(HOST + path, {
    method: "POST",
    headers: {
      "content-type": "application/json", cookie,
      ...(idem ? { "idempotency-key": idem } : {}),
    },
    body: JSON.stringify(body),
  }), env, {}).then(async (r) => ({ status: r.status, data: await r.json() }));

  const [e1, e2] = await Promise.all([
    post("/api/events", { title: "동시 일정 A", date: "2026-12-20" }, "evt-key-1"),
    post("/api/events", { title: "동시 일정 B", date: "2026-12-21" }, "evt-key-2"),
  ]);
  check("동시 생성 AUTOINCREMENT 충돌 없음",
    e1.status === 200 && e2.status === 200 && e1.data.id !== e2.data.id,
    JSON.stringify({ e1, e2 }));
  const dup = await post("/api/events", { title: "동시 일정 A", date: "2026-12-20" }, "evt-key-1");
  check("멱등 키 재전송 시 정확한 AUTOINCREMENT id 반환",
    dup.status === 200 && dup.data.duplicate === true && dup.data.id === e1.data.id, JSON.stringify(dup));
  const hRow = sqlite.prepare(
    "SELECT entity_id, after_json FROM history WHERE entity = 'events' AND entity_id = ?"
  ).get(String(e1.data.id));
  check("history.entity_id 및 after_json.id가 AUTOINCREMENT id와 일치",
    !!hRow && JSON.parse(hRow.after_json).id === e1.data.id, JSON.stringify(hRow));
}

// =========================================================================
// 5) files R2 듀얼 모드 + migrate-r2 + file_refs 참조 테이블(본문 스캔 제거)
// =========================================================================
{
  const sqlite = createTestDb();
  const baseEnv = createEnv(sqlite);
  const r2 = createMockR2();
  const sqlLog = [];
  const spyDb = {
    prepare(sql) {
      sqlLog.push(sql);
      return baseEnv.DB.prepare(sql);
    },
    batch: baseEnv.DB.batch,
  };
  const env = { ...baseEnv, DB: spyDb, FILES_BUCKET: r2 };
  const cookie = makeCookie(1, 1);
  const req = (method, path, body, extraHeaders = {}) => worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", cookie, ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});

  // 5-1) R2 업로드 → D1 data NULL + r2_key 저장 → GET 전체/Range 206 → 삭제 시 R2 정리
  const pngBytes = Buffer.from("0123456789ABCDEF");
  const upRes = await req("POST", "/api/files", {
    name: "sample.png", mime: "image/png", data: pngBytes.toString("base64"),
  });
  const up = await upRes.json();
  const fileRow = sqlite.prepare("SELECT data, r2_key, size FROM files WHERE id = ?").get(up.id);
  check("R2 바인딩 시 업로드가 R2에 저장되고 D1 data는 NULL",
    upRes.status === 200 && up.storage === "r2" && fileRow.data === null
    && !!fileRow.r2_key && r2.store.has(fileRow.r2_key), JSON.stringify({ up, fileRow }));

  const getFull = await req("GET", `/api/files/${up.id}`);
  const fullBuf = Buffer.from(await getFull.arrayBuffer());
  check("R2 파일 전체 서빙 200", getFull.status === 200 && fullBuf.equals(pngBytes));

  const getRange = await req("GET", `/api/files/${up.id}`, null, { range: "bytes=2-5" });
  const rangeBuf = Buffer.from(await getRange.arrayBuffer());
  check("R2 파일 Range 206 서빙",
    getRange.status === 206 && rangeBuf.toString() === "2345"
    && getRange.headers.get("content-range") === "bytes 2-5/16",
    `${getRange.status} ${rangeBuf.toString()} ${getRange.headers.get("content-range")}`);

  // 5-2) file_refs 자동 동기화 + storage 본문 스캔 제거
  const nCreate = await (await req("POST", "/api/notes", {
    kind: "worklog", title: "참조 테스트", date: "2026-12-20", body: `![a](/api/files/${up.id})`,
  })).json();
  check("노트 생성 시 file_refs 자동 등록",
    sqlite.prepare("SELECT COUNT(*) AS c FROM file_refs WHERE file_id = ? AND entity = 'notes' AND entity_id = ?")
      .get(up.id, nCreate.id).c === 1);

  // 첫 storage 호출(백필 플래그 설정) 후 두 번째 호출에서는 notes/reports body LIKE 스캔 0회
  const st1 = await (await req("GET", "/api/admin/storage")).json();
  check("storage R2 정보·참조 연결 표시",
    st1.files.r2_bound === true && st1.files.r2_count === 1 && st1.files.orphan_count === 0
    && st1.files.largest[0].refs[0].id === nCreate.id, JSON.stringify(st1.files));
  sqlLog.length = 0;
  const st2 = await (await req("GET", "/api/admin/storage")).json();
  const bodyLikeScans = sqlLog.filter((q) => /body LIKE '%\/api\/files\/%'/i.test(q));
  check("백필 이후 storage 조회는 본문 LIKE 스캔 0회",
    st2.files.orphan_count === 0 && bodyLikeScans.length === 0, `scans=${bodyLikeScans.length}`);

  // 노트 수정으로 파일 참조 제거 → file_refs 자동 삭제 → 고아 파일 판정
  await req("PUT", `/api/notes/${nCreate.id}`, { title: "참조 테스트", body: "링크 제거됨" });
  const st3 = await (await req("GET", "/api/admin/storage")).json();
  check("노트 수정 후 file_refs 갱신·고아 전환", st3.files.orphan_count === 1);

  // 파일 삭제 시 R2 오브젝트도 함께 삭제
  const delRes = await req("DELETE", `/api/admin/files/${up.id}`);
  check("파일 삭제 시 D1+R2 동시 삭제", delRes.status === 200 && !r2.store.has(fileRow.r2_key));

  // 5-3) 기존 D1 base64 파일 → R2 이관 API
  const d1Id = Number(sqlite.prepare(
    "INSERT INTO files (user_id, name, mime, size, data) VALUES (1, 'legacy.png', 'image/png', 16, ?)"
  ).run(pngBytes.toString("base64")).lastInsertRowid);
  const mig = await (await req("POST", "/api/admin/files/migrate-r2", { limit: 10 })).json();
  const migRow = sqlite.prepare("SELECT data, r2_key FROM files WHERE id = ?").get(d1Id);
  const migGet = await req("GET", `/api/files/${d1Id}`);
  check("D1→R2 이관 API 정상 동작 및 서빙 유지",
    mig.ok === true && mig.migrated === 1 && mig.remaining === 0
    && migRow.data === null && !!migRow.r2_key
    && migGet.status === 200 && Buffer.from(await migGet.arrayBuffer()).equals(pngBytes),
    JSON.stringify({ mig, migRow }));
}

// =========================================================================
// 6) ResizeObserver 무시 필터 + recordTelemetry 경량화 & Analytics Engine
// =========================================================================
{
  const sqlite = createTestDb();
  const env = createEnv(sqlite);
  const cookie = makeCookie(1, 1);

  // 클라이언트 reportClientError: ResizeObserver 무시
  const origFetch = globalThis.fetch;
  let clientFetches = 0;
  globalThis.fetch = async () => { clientFetches++; return new Response("{}"); };
  reportClientError("ResizeObserver loop completed with undelivered notifications.", "window");
  reportClientError(new Error("ResizeObserver loop limit exceeded"), "window");
  check("클라이언트 reportClientError ResizeObserver 무시", clientFetches === 0, `fetches=${clientFetches}`);
  reportClientError(new Error("Real client boom"), "window");
  check("클라이언트 reportClientError 실제 오류 전송", clientFetches === 1, `fetches=${clientFetches}`);
  globalThis.fetch = origFetch;

  // 서버 /api/client-error: ResizeObserver 무시
  const rIgn = await worker.fetch(new Request(HOST + "/api/client-error", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ message: "ResizeObserver loop completed with undelivered notifications.", context: "window", path: "/admin" }),
  }), env, {});
  const dIgn = await rIgn.json();
  const errCnt = sqlite.prepare("SELECT COUNT(*) AS c FROM api_errors WHERE root = 'client-error'").get().c;
  check("서버 /api/client-error ResizeObserver 무시", rIgn.status === 200 && dIgn.ignored === true && errCnt === 0);

  // /api/ping 200은 req_stats에 기록되지 않음 (노이즈 제거)
  await worker.fetch(new Request(HOST + "/api/ping", { headers: { cookie } }), env, {});
  const pingStats = sqlite.prepare("SELECT COUNT(*) AS c FROM req_stats WHERE path_group = '/api/ping'").get().c;
  check("텔레메트리 /api/ping 200 D1 쓰기 생략", pingStats === 0, `pingStats=${pingStats}`);

  // env.ANALYTICS 바인딩 시 D1 대신 Analytics Engine으로 전송 (D1 req_stats 쓰기 0)
  const points = [];
  const aeEnv = { ...env, ANALYTICS: { writeDataPoint: (p) => points.push(p) } };
  const beforeStats = sqlite.prepare("SELECT COALESCE(SUM(count), 0) AS c FROM req_stats").get().c;
  await worker.fetch(new Request(HOST + "/api/events", { headers: { cookie } }), aeEnv, {});
  const afterStats = sqlite.prepare("SELECT COALESCE(SUM(count), 0) AS c FROM req_stats").get().c;
  check("env.ANALYTICS 바인딩 시 Analytics Engine 전송·D1 쓰기 0",
    points.length === 1 && points[0].blobs[0] === "/api/events" && afterStats === beforeStats,
    JSON.stringify({ points, beforeStats, afterStats }));
}

// =========================================================================
// 7) 멀티유저 격리 (user_id=1 vs user_id=2): 세션·캐시·단축어·백업/복원
// =========================================================================
{
  const sqlite = createTestDb();
  sqlite.prepare("INSERT INTO users (id, email, display_name) VALUES (2, 'user2@example.com', 'lee')").run();
  const env = createEnv(sqlite);
  const c1 = makeCookie(1, 1);
  const c2 = makeCookie(2, 1);
  const callAs = async (cookie, method, path, body, extraHeaders = {}) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
        ...extraHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
    }), env, {});
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // 7-1) 데이터 격리 (notes, expenses)
  const n1 = await callAs(c1, "POST", "/api/notes", { kind: "worklog", title: "유저1 노트", date: "2026-12-20", body: "u1" });
  const n2 = await callAs(c2, "POST", "/api/notes", { kind: "worklog", title: "유저2 노트", date: "2026-12-20", body: "u2" });
  const list1 = await callAs(c1, "GET", "/api/notes?kind=worklog");
  const list2 = await callAs(c2, "GET", "/api/notes?kind=worklog");
  check("멀티유저 노트 완전 격리",
    n1.status === 200 && n2.status === 200
    && list1.data.notes.length === 1 && list1.data.notes[0].title === "유저1 노트"
    && list2.data.notes.length === 1 && list2.data.notes[0].title === "유저2 노트");

  // 7-2) 단축어 토큰 사용자별 역조회 격리
  const tok2 = await callAs(c2, "POST", "/api/admin/shortcut-token", {});
  check("유저2 단축어 토큰 발급", tok2.status === 200 && !!tok2.data.token);
  const smsRes = await callAs(null, "POST", "/api/shortcut/expense", {
    text: "[Web발신]\nKB국민카드 12/20 14:30\n스타벅스\n4,500원 일시불",
  }, { authorization: `Bearer ${tok2.data.token}` });
  check("유저2 단축어 지출은 user_id=2로 기록",
    smsRes.status === 200
    && sqlite.prepare("SELECT COUNT(*) AS c FROM expenses WHERE user_id = 2").get().c === 1
    && sqlite.prepare("SELECT COUNT(*) AS c FROM expenses WHERE user_id = 1").get().c === 0,
    JSON.stringify(smsRes));

  // 7-3) 사용자별 news_stocks 캐시 격리
  sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (?, 'news_stocks', ?)")
    .run(1, JSON.stringify([{ tag: "U1STK", query: "유저원종목", must: "유저원" }]));
  sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (?, 'news_stocks', ?)")
    .run(2, JSON.stringify([{ tag: "U2STK", query: "유저투종목", must: "유저투" }]));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const q = decodeURIComponent(String(url));
    if (q.includes("유저원종목")) {
      return new Response(`<rss><channel><item><title>유저원 단독 기사</title><link>https://example.com/u1</link><pubDate>Tue, 22 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`, { status: 200 });
    }
    if (q.includes("유저투종목")) {
      return new Response(`<rss><channel><item><title>유저투 단독 기사</title><link>https://example.com/u2</link><pubDate>Tue, 22 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`, { status: 200 });
    }
    return new Response("<rss><channel></channel></rss>", { status: 200 });
  };
  const news1 = await callAs(c1, "GET", "/api/news?tab=stocks");
  const news2 = await callAs(c2, "GET", "/api/news?tab=stocks");
  globalThis.fetch = origFetch;
  check("멀티유저 news_stocks 캐시 독립 격리",
    news1.status === 200 && news2.status === 200
    && news1.data.items[0]?.tag === "U1STK" && news2.data.items[0]?.tag === "U2STK",
    JSON.stringify({ n1: news1.data.items, n2: news2.data.items }));

  // 7-4) 백업/복원 사용자별 격리 (유저2 백업에 유저1 미포함, 유저2 복원이 유저1 미삭제)
  const b2 = await callAs(c2, "GET", "/api/admin/backup");
  check("유저2 백업은 유저2 데이터만 포함",
    b2.status === 200 && b2.data.user_id === 2
    && b2.data.tables.notes.every((r) => r.user_id === 2)
    && b2.data.tables.expenses.every((r) => r.user_id === 2)
    && b2.data.tables.users.length === 1 && b2.data.tables.users[0].id === 2);

  await callAs(c2, "DELETE", `/api/notes/${n2.data.id}`);
  const imp2 = await callAs(c2, "POST", "/api/admin/backup/import", b2.data);
  check("유저2 백업 복원 성공 + 유저1 데이터 무손실",
    imp2.status === 200
    && sqlite.prepare("SELECT COUNT(*) AS c FROM notes WHERE user_id = 2").get().c === 1
    && sqlite.prepare("SELECT COUNT(*) AS c FROM notes WHERE user_id = 1 AND title = '유저1 노트'").get().c === 1,
    JSON.stringify(imp2));

  // 7-5) sessionVerCache 사용자별 격리 (유저2 logout-all이 유저1 세션에 영향 없음)
  const lo2 = await callAs(c2, "POST", "/api/admin/logout-all", {});
  const u2Old = await callAs(c2, "GET", "/api/notes?kind=worklog");
  const u1Still = await callAs(c1, "GET", "/api/notes?kind=worklog");
  const u2New = await callAs(makeCookie(2, 2), "GET", "/api/notes?kind=worklog");
  check("유저2 전 기기 로그아웃이 유저1 세션에 영향 없음",
    lo2.status === 200 && lo2.data.session_version === 2
    && u2Old.status === 401 && u1Still.status === 200 && u2New.status === 200,
    JSON.stringify({ lo2: lo2.data, u2Old: u2Old.status, u1Still: u1Still.status, u2New: u2New.status }));
}

finish();
