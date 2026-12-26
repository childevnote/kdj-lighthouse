// P1 성능·인덱스·버퍼 텔레메트리·캐싱·esbuild FE/BE 번들 회귀 테스트
// 실행: node tests/p1_perf_and_build.test.mjs
import { readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import worker from "../public/_worker.js";
import { sessionCookie } from "../src/worker/lib/auth.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const ROOT = path.resolve(new URL("..", import.meta.url).pathname);

// 1. esbuild FE/BE 번들 산출물 및 index.html 해시 주입 검증
{
  const html = readFileSync(path.join(ROOT, "public/index.html"), "utf8");
  const cssMatch = html.match(/href="(\/assets\/style-[A-Z0-9]+\.css)"/);
  const jsMatch = html.match(/src="(\/assets\/app-[A-Z0-9]+\.js)"/);
  check("index.html 해시 CSS 번들 참조", !!cssMatch && existsSync(path.join(ROOT, "public", cssMatch[1])));
  check("index.html 해시 JS 번들 참조", !!jsMatch && existsSync(path.join(ROOT, "public", jsMatch[1])));
  const workerSize = statSync(path.join(ROOT, "public/_worker.js")).size;
  check("minified _worker.js 크기 400KB 미만", workerSize < 400 * 1024, `${(workerSize / 1024).toFixed(1)}KB`);
  const jsSize = jsMatch ? statSync(path.join(ROOT, "public", jsMatch[1])).size : Infinity;
  check("초기 엔트리 app 번들 100KB 미만 (notes/records 지연 분리)", jsSize < 100 * 1024, `${(jsSize / 1024).toFixed(1)}KB`);
  check("raw_scraped_exercises.json 제거 및 default_exercises.json 경량화",
    !existsSync(path.join(ROOT, "public/data/raw_scraped_exercises.json"))
    && statSync(path.join(ROOT, "public/data/default_exercises.json")).size < 80 * 1024);

  // 앱 번들이 (재귀적으로) import하는 청크가 전부 산출물에 있어야 한다.
  // 해시가 바뀌면 청크 파일명이 전부 바뀌므로, 푸시 목록에서 청크가 빠지면
  // SPA fallback HTML이 JS 자리에 반환돼 MIME 오류로 앱 부팅이 죽는다 (2026-12-27 사고).
  const seen = new Set();
  const missing = [];
  const queue = jsMatch ? [path.join(ROOT, "public", jsMatch[1])] : [];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!existsSync(file)) { missing.push(path.relative(ROOT, file)); continue; }
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/"(\.\.?\/[^"]+\.js)"/g)) {
      queue.push(path.resolve(path.dirname(file), m[1]));
    }
  }
  check("앱 번들이 참조하는 청크 파일 전부 존재", missing.length === 0,
    missing.length ? `누락: ${missing.join(", ")}` : `검사 ${seen.size}개 파일`);
}

// 2. /assets/* 불변 캐시 헤더 + /data/* 1일 캐시 헤더 검증
{
  const sqlite = createTestDb();
  const env = createEnv(sqlite, {
    ASSETS: {
      fetch: async (req) => {
        const p = new URL(req.url).pathname;
        return new Response("OK:" + p, { status: 200, headers: { "content-type": "application/javascript" } });
      },
    },
  });
  const cookie = (await sessionCookie(env, 1, 1)).split(";")[0];
  const resAsset = await worker.fetch(new Request(HOST + "/assets/app-TEST1234.js", { headers: { cookie } }), env, {});
  check("/assets/* immutable 1년 캐시 헤더",
    resAsset.status === 200 && resAsset.headers.get("cache-control") === "private, max-age=31536000, immutable",
    resAsset.headers.get("cache-control"));
  const resData = await worker.fetch(new Request(HOST + "/data/default_exercises.json", { headers: { cookie } }), env, {});
  check("/data/* 1일 private 캐시 헤더",
    resData.status === 200 && resData.headers.get("cache-control") === "private, max-age=86400, must-revalidate",
    resData.headers.get("cache-control"));
}

// 3. 텔레메트리 버퍼링 (ctx.waitUntil 환경에서 즉시 D1 쓰기 억제, /api/admin/stats 시 일괄 플러시)
{
  const sqlite = createTestDb();
  const env = createEnv(sqlite);
  const cookie = (await sessionCookie(env, 1, 1)).split(";")[0];
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  for (let i = 0; i < 3; i++) {
    await worker.fetch(new Request(HOST + "/api/events?limit=1", { headers: { cookie } }), env, ctx);
  }
  await Promise.all(pending.splice(0));
  const beforeFlush = sqlite.prepare("SELECT SUM(count) AS c FROM req_stats").get()?.c || 0;
  check("소량 요청(3건)은 버퍼링되어 즉시 D1 쓰기 생략", beforeFlush === 0, `beforeFlush=${beforeFlush}`);
  const rStats = await worker.fetch(new Request(HOST + "/api/admin/stats", { headers: { cookie } }), env, ctx);
  await Promise.all(pending.splice(0));
  check("/api/admin/stats 조회 시 버퍼 일괄 플러시 반영", rStats.status === 200);
  const afterFlush = sqlite.prepare("SELECT SUM(count) AS c FROM req_stats WHERE path_group = '/api/events'").get()?.c || 0;
  check("플러시 후 /api/events 3건 정확히 합산 기록", afterFlush === 3, `afterFlush=${afterFlush}`);
}

// 4. 신규 DB 인덱스 EXPLAIN QUERY PLAN 검증
{
  const sqlite = createTestDb();
  const plan = (sql) => sqlite.prepare("EXPLAIN QUERY PLAN " + sql).all().map((r) => r.detail).join(" | ");
  const pTx = plan("SELECT * FROM transactions WHERE user_id = 1 AND type = '매수' ORDER BY date DESC LIMIT 20");
  check("거래내역 type+date 필터 인덱스 활용", pTx.includes("idx_tx_user_type_date"), pTx);
  const pNotes = plan("SELECT * FROM notes WHERE user_id = 1 AND kind = 'qt' AND pinned_at IS NULL ORDER BY date DESC, id DESC LIMIT 20");
  const idxNames = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name));
  check("미고정 노트 목록 인덱스 정렬(TEMP B-TREE 없음) 및 partial 인덱스 존재",
    !pNotes.includes("TEMP B-TREE") && idxNames.has("idx_notes_user_kind_unpinned_date"), pNotes);
  const pHist = plan("SELECT * FROM history WHERE user_id = 1 AND entity = 'notes' AND entity_id = 10 ORDER BY id DESC");
  check("이력 엔티티별 역순 인덱스 활용", pHist.includes("idx_history_user_entity_eid_id"), pHist);
  check("중복 인덱스 idx_reports_user_date · idx_workout_logs_user_date 제거",
    !idxNames.has("idx_reports_user_date") && !idxNames.has("idx_workout_logs_user_date"));
}

// 5. 관리 메뉴 인프라 구성도 현행화 확인
{
  const adminSrc = readFileSync(path.join(ROOT, "public/js/admin/infra.js"), "utf8");
  check("인프라 구성도 esbuild 해시 번들·버퍼 텔레메트리 반영",
    adminSrc.includes("esbuild 해시 번들") && adminSrc.includes("버퍼 텔레메트리"));
}

finish("p1 perf and build");
