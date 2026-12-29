// 쿼리 최적화 · 구조 개선(nextRowId 제거·R2 듀얼·file_refs·텔레메트리·ResizeObserver) · 멀티유저 격리 검증
// 실행: node tests/query_scale_hardening.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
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
    "SELECT title FROM news_items WHERE user_id = 0 AND tab = ? AND collected_at >= datetime('now', '-26 hours') ORDER BY published_at DESC, collected_at DESC LIMIT 7", "domestic");
  check("EXPLAIN news_items (user_id,tab,published_at,collected_at) 정렬 인덱스",
    pNews.includes("idx_news_items_user_tab_pub") && !pNews.includes("TEMP B-TREE"), pNews);

  const pNewsPop = planOf(
    "SELECT title FROM news_items WHERE user_id = 0 AND tab = 'popular' AND batch = 1 ORDER BY rank ASC LIMIT 7");
  check("EXPLAIN news_items popular (user_id,tab,batch,rank) 정렬 인덱스",
    pNewsPop.includes("idx_news_items_user_tab_batch") && !pNewsPop.includes("TEMP B-TREE"), pNewsPop);

  const pNewsDel = planOf("DELETE FROM news_items WHERE collected_at < datetime('now', '-7 days')");
  check("EXPLAIN news_items 7일 정리 collected_at 인덱스",
    pNewsDel.includes("idx_news_items_collected") && !/\bSCAN\b/.test(pNewsDel), pNewsDel);

  const pHoldPos = planOf("SELECT * FROM holdings WHERE user_id = 1 AND qty > 0 ORDER BY eval_krw DESC");
  check("EXPLAIN holdings qty>0 부분 인덱스 (TEMP B-TREE 제거)",
    pHoldPos.includes("idx_holdings_user_eval_pos") && !pHoldPos.includes("TEMP B-TREE"), pHoldPos);

  const pHistActor = planOf("SELECT MAX(created_at) FROM history WHERE user_id = 1 AND actor = '단축어'");
  check("EXPLAIN history (user_id,actor,created_at) 커버링 인덱스",
    pHistActor.includes("idx_history_user_actor_created"), pHistActor);

  const pHistMenu = planOf("SELECT DISTINCT menu FROM history WHERE user_id = 1 ORDER BY menu");
  check("EXPLAIN history DISTINCT menu 커버링 인덱스 (TEMP B-TREE 제거)",
    pHistMenu.includes("idx_history_user_menu") && !pHistMenu.includes("TEMP B-TREE"), pHistMenu);

  const pBen = planOf(
    "SELECT line_hash, amount, component FROM shortcut_benefit_lines WHERE user_id = 1 AND expense_id = 1 AND kind = 'discount' ORDER BY created_at, line_hash");
  check("EXPLAIN shortcut_benefit_lines 커버링 인덱스 (TEMP B-TREE 제거)",
    pBen.includes("COVERING INDEX idx_benefit_lines_user_exp_kind") && !pBen.includes("TEMP B-TREE"), pBen);

  const pAuthPrune = planOf("DELETE FROM auth_attempts WHERE updated_at < 1000");
  check("EXPLAIN auth_attempts updated_at 인덱스 (SCAN 제거)",
    pAuthPrune.includes("idx_auth_attempts_updated") && !/\bSCAN\b/.test(pAuthPrune), pAuthPrune);

  const pWeekly = planOf(
    "SELECT meta FROM notes WHERE user_id = 1 AND kind = 'admindoc' AND date < '2026-12-21' ORDER BY date DESC, id DESC LIMIT 1");
  check("EXPLAIN weeklyDoc date 인덱스 (TEMP B-TREE 제거)",
    pWeekly.includes("idx_notes_user_kind") && !pWeekly.includes("TEMP B-TREE"), pWeekly);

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

  await call("POST", "/api/notes", { kind: "worklog", title: "검색 키워드 노트", meta: { notion_created: "2026-12-10" }, body: "본문" });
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
    && nList.data.date_states?.has_date === 2 && nList.data.date_states?.no_date === 0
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
  const pngBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("ABCDEFGH"),
  ]);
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

  const getRange = await req("GET", `/api/files/${up.id}`, null, { range: "bytes=8-11" });
  const rangeBuf = Buffer.from(await getRange.arrayBuffer());
  check("R2 파일 Range 206 서빙",
    getRange.status === 206 && rangeBuf.toString() === "ABCD"
    && getRange.headers.get("content-range") === "bytes 8-11/16",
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

// =========================================================================
// 8) 2차 전수검사 수정 검증: 멀티유저 news_items·weeklyDoc·패스키 프라이버시·N+1/이중스캔 제거
// =========================================================================
{
  const sqlite = createTestDb();
  sqlite.prepare("INSERT INTO users (id, email, display_name) VALUES (3, 'user3@example.com', 'park')").run();
  const baseEnv = createEnv(sqlite);
  const sqlLog = [];
  const spyDb = {
    prepare(sql) {
      sqlLog.push(sql);
      return baseEnv.DB.prepare(sql);
    },
    batch: baseEnv.DB.batch,
  };
  const env = { ...baseEnv, DB: spyDb };
  const c1 = makeCookie(1, 1);
  const c3 = makeCookie(3, 1);
  const callAs = async (cookie, method, path, body) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), env, {});
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // 8-1) 멀티유저 news-cron 수집 & DB 기반 사용자별 stocks 서빙
  sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (1, 'news_stocks', ?)")
    .run(JSON.stringify([{ tag: "NVDA", query: "엔비디아", must: "엔비디아" }]));
  sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (3, 'news_stocks', ?)")
    .run(JSON.stringify([{ tag: "TSLA", query: "테슬라", must: "테슬라" }]));
  const rssOf = (items) => `<?xml version="1.0"?><rss><channel>${items.map((x) =>
    `<item><title>${x.t}</title><link>${x.u}</link><description>요약 설명 문장입니다.</description>` +
    `<pubDate>Tue, 22 Dec 2026 10:00:00 GMT</pubDate><News:Source>한국경제</News:Source></item>`
  ).join("")}</channel></rss>`;
  const multiNewsFetch = async (url) => {
    const u = decodeURIComponent(String(url));
    if (u.includes("엔비디아")) return new Response(rssOf([
      { t: "엔비디아 실적 상회 1", u: "https://example.com/nvda-1" },
      { t: "엔비디아 신칩 발표 2", u: "https://example.com/nvda-2" },
      { t: "엔비디아 가이던스 상향 3", u: "https://example.com/nvda-3" },
    ]), { status: 200 });
    if (u.includes("테슬라")) return new Response(rssOf([
      { t: "테슬라 자율주행 돌파 1", u: "https://example.com/tsla-1" },
      { t: "테슬라 인도량 발표 2", u: "https://example.com/tsla-2" },
      { t: "테슬라 에너지 사업 성장 3", u: "https://example.com/tsla-3" },
    ]), { status: 200 });
    if (u.includes("yna.co.kr")) return new Response(rssOf([
      { t: "코스피 반도체 강세 마감", u: "https://example.com/dom-1" },
      { t: "한국은행 기준금리 동결 시사", u: "https://example.com/dom-2" },
      { t: "원달러 환율 하락 전환", u: "https://example.com/dom-3" },
    ]), { status: 200 });
    return new Response("<rss><channel></channel></rss>", { status: 200 });
  };
  const cr = await collectNews({ DB: baseEnv.DB }, multiNewsFetch);
  const u1Stocks = sqlite.prepare("SELECT COUNT(*) AS c FROM news_items WHERE user_id = 1 AND tab = 'stocks'").get().c;
  const u3Stocks = sqlite.prepare("SELECT COUNT(*) AS c FROM news_items WHERE user_id = 3 AND tab = 'stocks'").get().c;
  const sharedDom = sqlite.prepare("SELECT COUNT(*) AS c FROM news_items WHERE user_id = 0 AND tab = 'domestic'").get().c;
  check("news-cron 멀티유저 stocks(user_id별) + 공용 domestic(user_id=0) 분리 저장",
    cr.stored >= 6 && u1Stocks === 3 && u3Stocks === 3 && sharedDom >= 2,
    JSON.stringify({ cr, u1Stocks, u3Stocks, sharedDom }));
  const nRes1 = await callAs(c1, "GET", "/api/news?tab=stocks");
  const nRes3 = await callAs(c3, "GET", "/api/news?tab=stocks");
  check("GET /api/news?tab=stocks DB 조회 시 유저1/유저3 완전 격리",
    nRes1.status === 200 && nRes3.status === 200
    && nRes1.data.items.every((i) => i.tag === "NVDA")
    && nRes3.data.items.every((i) => i.tag === "TSLA"),
    JSON.stringify({ u1: nRes1.data.items?.map((i) => i.tag), u3: nRes3.data.items?.map((i) => i.tag) }));

  // 8-2) 구 스키마(user_id 없는 news_items) 자동 이관 검증
  const legacyDb = createTestDb();
  legacyDb.exec("DROP TABLE news_items");
  legacyDb.exec(`CREATE TABLE news_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, tab TEXT NOT NULL, title TEXT NOT NULL,
    source TEXT, tag TEXT, link TEXT NOT NULL, summary TEXT, summary_kind TEXT,
    published_at TEXT, collected_at TEXT NOT NULL DEFAULT (datetime('now')),
    rank INTEGER, batch INTEGER, UNIQUE (tab, link)
  )`);
  legacyDb.prepare("INSERT INTO settings (user_id, key, value) VALUES (1, 'news_stocks', ?)")
    .run(JSON.stringify([{ tag: "NVDA", query: "엔비디아", must: "엔비디아" }]));
  legacyDb.exec(`INSERT INTO news_items (tab, title, link, summary) VALUES ('stocks', '기존종목', 'https://example.com/old-s', '요약')`);
  legacyDb.exec(`INSERT INTO news_items (tab, title, link, summary) VALUES ('domestic', '기존국내', 'https://example.com/old-d', '요약')`);
  const { ensureNewsSchema } = await import("../scripts/news-cron/worker.js");
  await ensureNewsSchema(createEnv(legacyDb).DB);
  const migS = legacyDb.prepare("SELECT user_id FROM news_items WHERE tab = 'stocks'").get();
  const migD = legacyDb.prepare("SELECT user_id FROM news_items WHERE tab = 'domestic'").get();
  check("구 news_items 스키마 자동 이관 (stocks→user_id=1, domestic→user_id=0)",
    migS?.user_id === 1 && migD?.user_id === 0, JSON.stringify({ migS, migD }));

  // 8-3) weekly-doc 생성 경로 제거: 어떤 사용자로도 admindoc이 새로 생기지 않음
  sqlite.prepare("INSERT INTO shortcut_tokens (user_id, token_hash, created_at) VALUES (1, 'h1', datetime('now'))").run();
  const wd3 = await callAs(c3, "POST", "/api/admin/weekly-doc", {});
  const wd3Note = sqlite.prepare("SELECT body FROM notes WHERE user_id = 3 AND kind = 'admindoc'").get();
  check("weekly-doc 제거(404) + admindoc 미생성",
    wd3.status === 404 && !wd3Note,
    JSON.stringify({ status: wd3.status, wd3Note }));

  // 8-4) authRoute /auth/login/options 멀티유저 패스키 프라이버시
  sqlite.prepare("INSERT INTO passkeys (user_id, credential_id, public_key, counter) VALUES (1, 'cred-u1', '{}', 0)").run();
  const optSingle = await callAs(null, "POST", "/auth/login/options", {});
  check("단일 사용자 시 /auth/login/options allowCredentials 유지",
    optSingle.status === 200 && optSingle.data.allowCredentials?.length === 1
    && optSingle.data.allowCredentials[0].id === "cred-u1");

  sqlite.prepare("INSERT INTO passkeys (user_id, credential_id, public_key, counter) VALUES (3, 'cred-u3', '{}', 0)").run();
  const optMultiAnon = await callAs(null, "POST", "/auth/login/options", {});
  check("멀티유저 시 익명 /auth/login/options는 credential_id 비노출(discoverable 빈 배열)",
    optMultiAnon.status === 200 && Array.isArray(optMultiAnon.data.allowCredentials)
    && optMultiAnon.data.allowCredentials.length === 0, JSON.stringify(optMultiAnon.data));

  const optMultiEmail = await callAs(null, "POST", "/auth/login/options", { email: "user3@example.com" });
  check("멀티유저 시 email 지정하면 해당 사용자 credential_id만 반환",
    optMultiEmail.status === 200 && optMultiEmail.data.allowCredentials?.length === 1
    && optMultiEmail.data.allowCredentials[0].id === "cred-u3");

  const optUnknown = await callAs(null, "POST", "/auth/login/options", { email: "nobody@example.com" });
  check("없는 email 지정 시에도 200 빈 배열로 존재 여부 비노출",
    optUnknown.status === 200 && optUnknown.data.allowCredentials?.length === 0);

  // 8-5) ensureWorkouts 사용자 격리 (유저1 실행 시 유저3 행 미삭제)
  sqlite.prepare(`INSERT INTO workout_logs (user_id, date, exercise, set_no, reps, created_at, updated_at)
    VALUES (3, '2026-12-20', '스쿼트', 1, 0, datetime('now'), datetime('now'))`).run();
  await callAs(c1, "GET", "/api/workouts/plan");
  const u3ZeroRow = sqlite.prepare("SELECT COUNT(*) AS c FROM workout_logs WHERE user_id = 3").get().c;
  check("ensureWorkouts 유저1 마이그레이션이 유저3 행을 건드리지 않음", u3ZeroRow === 1);

  // 8-6) N+1 및 이중 스캔 제거 확인 (settings 다중 PUT · admin/storage files · reports merged 검색)
  sqlLog.length = 0;
  const setRes = await callAs(c1, "PUT", "/api/settings", { theme: "dark", month_budget: 500000, fx_card_mode: "current" });
  const setSelects = sqlLog.filter((q) => /SELECT key, value FROM settings/i.test(q));
  check("settings 다중 PUT 선조회 1회(N+1 제거)", setRes.status === 200 && setSelects.length === 1, `status=${setRes.status} selects=${setSelects.length}`);

  await callAs(c1, "GET", "/api/admin/storage"); // 1회 백필 완료
  sqlLog.length = 0;
  await callAs(c1, "GET", "/api/admin/storage");
  const fileSelects = sqlLog.filter((q) => /FROM files WHERE user_id = \?/i.test(q));
  check("admin/storage files 스캔 1회(이중 스캔 제거)", fileSelects.length === 1, `selects=${fileSelects.length}`);

  sqlite.prepare("INSERT INTO reports (user_id, date, kind, body) VALUES (1, '2026-12-20', 'TradingSecretary', '특수리포트키워드 본문')").run();
  sqlLog.length = 0;
  const repSearch = await callAs(c1, "GET", "/api/reports?merged=1&q=특수리포트키워드");
  const repBodyLike = sqlLog.filter((q) => /FROM reports[\s\S]*body LIKE/i.test(q));
  check("reports merged=1 검색 시 body LIKE 스캔 1회(3회→1회)",
    repSearch.status === 200 && repSearch.data.total === 1 && repBodyLike.length === 1,
    `total=${repSearch.data.total} scans=${repBodyLike.length}`);
}

// =========================================================================
// 9) 백업 복원 검증 + storage LIKE + 교차 요청 Promise 캐시 금지·콜드 GET 0 DDL (audit_fixes 병합)
// =========================================================================
{
  function readWorkerSrc(dirUrl = new URL("../src/worker/", import.meta.url)) {
    let out = "";
    for (const ent of readdirSync(dirUrl, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.isDirectory()) out += readWorkerSrc(new URL(ent.name + "/", dirUrl));
      else if (ent.name.endsWith(".js")) out += "\n" + readFileSync(new URL(ent.name, dirUrl), "utf8");
    }
    return out;
  }
  const wSrc = readWorkerSrc();
  check("백업 복원 자식→부모 역순 DELETE", wSrc.includes("for (let i = plans.length - 1; i >= 0; i--)"));
  check("storage 파일 참조 SQL LIKE 필터링", wSrc.includes("body LIKE '%/api/files/%'"));
  check("전역 WeakMap Promise 캐시 없음 (WeakSet 완료 플래그만 사용)",
    !wSrc.includes("newsInflight")
    && wSrc.includes("reqStatsReadyByDb = new WeakSet()")
    && wSrc.includes("d1UsageReadyByDb = new WeakSet()"));
  check("ensureOnce 완료 후에만 WeakSet 기록·중복 컬럼 오류 허용",
    wSrc.includes("async function ensureOnce(doneSet, db, fn)")
    && wSrc.includes("isDuplicateColErr"));

  const bSqlite = createTestDb();
  const bEnv = createEnv(bSqlite);
  const c1 = makeCookie(1, 1);
  const badUid = {
    app: "kdj-lighthouse",
    tables: { notes: [{ id: 999, user_id: 2, kind: "qt", title: "침투", body: "", meta: "{}" }] },
  };
  const rUid = await worker.fetch(new Request(HOST + "/api/admin/backup/import", {
    method: "POST", headers: { "content-type": "application/json", cookie: c1 }, body: JSON.stringify(badUid),
  }), bEnv, {});
  check("백업 복원 타 user_id 거부 400", rUid.status === 400);
  const badMeta = {
    app: "kdj-lighthouse",
    tables: { notes: [{ id: 999, user_id: 1, kind: "qt", title: "손상", body: "", meta: "{bad" }] },
  };
  const rMeta = await worker.fetch(new Request(HOST + "/api/admin/backup/import", {
    method: "POST", headers: { "content-type": "application/json", cookie: c1 }, body: JSON.stringify(badMeta),
  }), bEnv, {});
  check("백업 복원 손상 notes.meta 거부 400", rMeta.status === 400);

  // 정상 스키마 콜드 isolate GET은 PRAGMA/DDL 0회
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
  const coldEnv = createEnv(coldSqlite, { DB: coldDb });
  const coldGets = await Promise.all([
    worker.fetch(new Request(HOST + "/api/expenses?month=2026-12", { headers: { cookie: c1 } }), coldEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/events?from=2026-12-01&to=2026-12-31", { headers: { cookie: c1 } }), coldEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/notes?kind=qt", { headers: { cookie: c1 } }), coldEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/holdings", { headers: { cookie: c1 } }), coldEnv, { waitUntil() {} }),
  ]);
  check("콜드 GET 4종 200 응답 + PRAGMA/DDL 0회",
    coldGets.every((r) => r.status === 200) && coldDdlCount === 0,
    `statuses=${coldGets.map((r) => r.status).join(",")}, ddl=${coldDdlCount}`);

  // 구 스키마(version 컬럼 누락) 첫 요청 실패가 동시 요청을 전염시키지 않고 자동 보정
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
  const flakyEnv = createEnv(isolatedSqlite, { DB: flakyDb });
  const [res1, res2] = await Promise.all([
    worker.fetch(new Request(HOST + "/api/events", { headers: { cookie: c1 } }), flakyEnv, { waitUntil() {} }),
    worker.fetch(new Request(HOST + "/api/holdings", { headers: { cookie: c1 } }), flakyEnv, { waitUntil() {} }),
  ]);
  check("첫 요청 스키마 점검 실패가 동시 요청을 전염시키지 않음",
    res1.status === 500 && res2.status === 200,
    `res1=${res1.status}, res2=${res2.status}`);
  const res3 = await worker.fetch(new Request(HOST + "/api/events", { headers: { cookie: c1 } }), flakyEnv, { waitUntil() {} });
  check("구 스키마 자동 보정 후 재요청 정상 복구", res3.status === 200, `res3=${res3.status}`);
}

// =========================================================================
// 9) CRUD 전수 최적화 회귀 검증 (100-바인드 초과, 패스키 원자 삭제, 레지스트리 경량화, 노트 include_facets=0)
// =========================================================================
{
  const sqlite = createTestDb();
  const env = createEnv(sqlite);
  const c1 = makeCookie(1, 1);
  const call = (method, path, body) => worker.fetch(new Request(HOST + path, {
    method,
    headers: {
      cookie: c1,
      ...(body != null ? { "content-type": "application/json" } : {}),
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  }), env, { waitUntil() {} }).then(async (r) => ({ status: r.status, data: await r.json() }));

  // 9-1) GET /api/reports?merged=1&q=... 105개 날짜도 D1 100-바인드 한도 내에서 성공
  const insRep = sqlite.prepare(
    "INSERT INTO reports (user_id, date, kind, total_eval_krw, body) VALUES (1, ?, 'TradingSecretary', 1000000, '반도체 키워드 리포트')"
  );
  for (let i = 0; i < 105; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    insRep.run(d);
  }
  const repRes = await call("GET", "/api/reports?merged=1&per_page=100&q=" + encodeURIComponent("반도체"));
  check("merged 리포트 검색 105일 100-바인드 초과 없이 200",
    repRes.status === 200 && repRes.data.total === 105 && repRes.data.reports.length === 100,
    JSON.stringify({ status: repRes.status, total: repRes.data?.total, len: repRes.data?.reports?.length }));

  // 9-2) 레지스트리 목록은 content 생략, 단건 상세는 content 포함, 미변경 PUT은 unchanged
  const regCreate = await call("POST", "/api/registry", {
    menu: "주식", name: "테스트 스킬", content: "# SKILL\n본문내용",
  });
  const regId = regCreate.data?.item?.id;
  const regList = await call("GET", "/api/registry");
  const regOne = await call("GET", `/api/registry/${regId}`);
  const regNoop = await call("PUT", `/api/registry/${regId}`, {
    menu: "주식", name: "테스트 스킬", content: "# SKILL\n본문내용",
  });
  check("레지스트리 목록 content 생략 + 단건 상세 반환 + 미변경 PUT 스킵",
    regList.status === 200
    && !("content" in (regList.data.registry.find((x) => x.id === regId) || {}))
    && regOne.status === 200 && regOne.data.item?.content === "# SKILL\n본문내용"
    && regNoop.status === 200 && regNoop.data.unchanged === true,
    JSON.stringify({ listRow: regList.data.registry?.[0], regOne: regOne.status, noop: regNoop.data }));

  // 9-3) GET /api/notes?include_facets=0 은 불필요한 facet 생략
  await call("POST", "/api/notes", { kind: "qt", title: "묵상1", date: "2026-12-28", body: "본문" });
  const nf = await call("GET", "/api/notes?kind=qt&include_facets=0");
  check("GET /api/notes?include_facets=0 facet 생략 + columns 유지",
    nf.status === 200 && nf.data.notes.length === 1
    && Array.isArray(nf.data.columns) && !("pinned_notes" in nf.data) && !("months" in nf.data),
    JSON.stringify(Object.keys(nf.data || {})));

  // 9-4) 패스키 마지막 1개 원자 삭제 차단 + 2개일 때 1개만 삭제 성공
  sqlite.prepare("INSERT INTO passkeys (user_id, credential_id, public_key, counter) VALUES (1, 'cred-a', 'pk-a', 0)").run();
  sqlite.prepare("INSERT INTO passkeys (user_id, credential_id, public_key, counter) VALUES (1, 'cred-b', 'pk-b', 0)").run();
  const pks = sqlite.prepare("SELECT id FROM passkeys WHERE user_id = 1 ORDER BY id").all();
  const d1 = await call("DELETE", `/api/admin/passkeys/${pks[0].id}`);
  const d2 = await call("DELETE", `/api/admin/passkeys/${pks[1].id}`);
  check("패스키 2개 중 1개 삭제 성공, 마지막 1개는 400 차단",
    d1.status === 200 && d2.status === 400
    && sqlite.prepare("SELECT COUNT(*) AS c FROM passkeys WHERE user_id = 1").get().c === 1,
    JSON.stringify({ d1, d2 }));
}

finish();
