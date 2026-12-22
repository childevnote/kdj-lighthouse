// 경로 라우팅(SPA fallback·next) + 요청 카운팅 + 관리 통계 로컬 검증
// 실행: node tests/routing_admin.test.mjs
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
sqlite.exec(`INSERT INTO notes (user_id, kind, title, date, body) VALUES
  (1, 'project', 'mate', '2026-12-01', '본문'),
  (1, 'qt', '2026-12-18-DailyQT', '2026-12-18', '묵상 본문'),
  (1, 'briefing', '2026-12-18-DailyBriefing', '2026-12-18', '브리핑 본문'),
  (1, 'mail', '2026-12-18-MailOptimizing', '2026-12-18', '메일 본문');
  INSERT INTO expenses (user_id, name, paid_at, amount) VALUES (1, '커피', '2026-12-18T09:00', 5000);`);
const env = createEnv(sqlite, {
  ASSETS: {
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      if (["/index.html", "/app.js", "/style.css"].includes(p))
        return new Response("ASSET:" + p, { status: 200 });
      if (p === "/") return new Response("ASSET:/index.html", { status: 200 });
      return new Response("not found", { status: 404 });
    },
  },
});
const { check, finish } = createChecker();

// 세션 쿠키 직접 발급 (워커와 같은 HMAC 형식)
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;

const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
async function call(method, path, { auth = false } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method, headers: auth ? { cookie } : {},
  }), env, ctx);
  await Promise.all(pending.splice(0));
  return res;
}

// 비로그인: 딥링크 → /login?next=, 루트 → /login, API 401
let r = await call("GET", "/stocks");
check("비로그인 /stocks → next 리다이렉트",
  r.status === 302 && r.headers.get("location") === "/login?next=%2Fstocks",
  r.headers.get("location"));
r = await call("GET", "/projects/123");
check("비로그인 노트 딥링크 next 유지",
  r.status === 302 && decodeURIComponent(r.headers.get("location")) === "/login?next=/projects/123");
for (const p of ["/briefing", "/briefing/123", "/mail", "/mail/456"]) {
  r = await call("GET", p);
  check(`비로그인 ${p} → next 리다이렉트`,
    r.status === 302 && decodeURIComponent(r.headers.get("location")) === "/login?next=" + p,
    r.headers.get("location"));
}
r = await call("GET", "/");
check("비로그인 / → /login", r.status === 302 && r.headers.get("location") === "/login");
r = await call("GET", "/api/admin/stats");
check("비로그인 admin stats 401", r.status === 401);
r = await call("GET", "/login?next=%2Fstocks");
check("로그인 페이지 200 + next 처리 코드", r.status === 200 && (await r.text()).includes("nextPath"));

// 로그인: SPA fallback + 정적 파일
for (const p of ["/stocks", "/schedule", "/expenses", "/transactions", "/reports",
                 "/qt", "/sermon", "/resume", "/worklog", "/projects", "/briefing", "/mail",
                 "/admin", "/projects/123", "/briefing/123", "/mail/456"]) {
  r = await call("GET", p, { auth: true });
  check(`로그인 ${p} → index.html`, r.status === 200 && (await r.text()) === "ASSET:/index.html");
}
r = await call("GET", "/app.js", { auth: true });
check("정적 app.js 그대로", r.status === 200 && (await r.text()) === "ASSET:/app.js");
r = await call("GET", "/nope.js", { auth: true });
check("없는 정적 파일은 404 유지", r.status === 404);

// 핑 + 관리 통계
r = await call("GET", "/api/ping", { auth: true });
const ping = await r.json();
check("ping ok", r.status === 200 && ping.ok === true);
r = await call("GET", "/api/admin/stats", { auth: true });
const d = await r.json();
check("admin stats 200", r.status === 200, JSON.stringify(d).slice(0, 200));
check("헬스체크 db 정상", d.health.db_ok === true && typeof d.health.db_ms === "number");
check("세션 만료 포함", d.health.session_exp > Date.now());
check("요청 카운팅 누적", d.requests.total >= 15 && d.requests.today >= 15,
  `total=${d.requests.total} today=${d.requests.today}`);
check("카운팅 시작일 기록", !!d.requests.counting_since);
const groups = Object.fromEntries(d.requests.by_group_7d.map((x) => [x.path_group, x.c]));
check("경로 그룹 집계 (딥링크는 메뉴 그룹으로 정규화)",
  groups["/projects"] >= 1 && groups["/stocks"] >= 1
  && groups["/briefing"] >= 1 && groups["/mail"] >= 1,
  JSON.stringify(groups));
check("상태코드 집계", d.requests.by_status_7d.some((x) => x.status_class === "2xx")
  && d.requests.by_status_7d.some((x) => x.status_class === "3xx"));
check("시간대별 집계", d.requests.hourly_today.reduce((s, x) => s + x.c, 0) === d.requests.today);
const qt = d.note_kinds.find((n) => n.kind === "qt");
check("노트 kind 집계", qt?.c === 1 && !!qt.fresh && qt.chars > 0);
check("브리핑/메일 kind 집계",
  d.note_kinds.find((n) => n.kind === "briefing")?.c === 1
  && d.note_kinds.find((n) => n.kind === "mail")?.c === 1);
const exp = d.menus.find((m) => m.label === "지출");
check("메뉴 최신화 시각", exp?.count === 1 && exp.fresh === "2026-12-18T09:00");
check("테이블 행수", d.tables.find((t) => t.name === "notes")?.rows === 4
  && d.tables.find((t) => t.name === "req_stats")?.rows > 0);
check("민감정보 미노출", !JSON.stringify(d).includes("test-secret")
  && !JSON.stringify(d).includes("setup1234"));

// Cloudflare 무료 한도 사용량 (자체 집계)
check("한도값 포함", d.quota?.limits?.workers_requests_day === 100000
  && d.quota.limits.d1_rows_read_day === 5000000
  && d.quota.limits.d1_rows_written_day === 100000
  && d.quota.limits.pages_builds_month === 500);
check("Workers 오늘(UTC) 요청 집계", d.quota.workers_requests_today_utc > 0
  && d.quota.workers_requests_today_utc <= d.requests.total,
  `utc=${d.quota.workers_requests_today_utc} total=${d.requests.total}`);
check("D1 사용량 집계", d.quota.d1_rows_read_today_utc > 0
  && d.quota.d1_rows_written_today_utc > 0
  && d.quota.d1_queries_today_utc > 0
  && !!d.quota.d1_counting_since,
  JSON.stringify(d.quota));
check("D1 저장공간 추정", d.quota.d1_storage_est_bytes > 0);
check("리셋 시각 미래", new Date(d.quota.reset_at) > new Date());
check("Pages 사용량 필드 (동기화 전이면 null)",
  "pages_builds_used" in d.quota && "pages_files_used" in d.quota
  && "pages_usage_synced_at" in d.quota);
check("d1_usage 테이블 행수", d.tables.find((t) => t.name === "d1_usage")?.rows >= 1);

// 에러 기록 + 원인 그룹핑: 404 응답도 api_errors에 남고, 관리 통계가 종류별로 묶어 해석
r = await call("GET", "/api/nope", { auth: true });
check("없는 API 404", r.status === 404);
const errRows = sqlite.prepare(
  "SELECT root, status, message FROM api_errors WHERE root = 'nope'").all();
check("404 에러 api_errors 기록", errRows.length === 1 && errRows[0].status === 404,
  JSON.stringify(errRows));
sqlite.exec(`INSERT INTO api_errors (root, method, actor, status, message) VALUES
  ('news', 'GET', '사용자', 502, 'news stocks: news stocks all sources failed (NVDA: rss 503)'),
  ('news', 'GET', '사용자', 502, 'news stocks: news stocks all sources failed (SCHD: rss 503)'),
  ('fx', 'GET', '사용자', 502, '환율 데이터를 가져오지 못했습니다. (yahoo: timeout)'),
  ('notes', 'POST', '사용자', 400, '제목이 필요합니다')`);
r = await call("GET", "/api/admin/stats", { auth: true });
const d2 = await r.json();
const es = d2.error_summary;
check("에러 요약 총건수", es.total_30d >= 5 && es.total_7d >= 5, JSON.stringify(es).slice(0, 200));
const newsGroup = es.groups.find((g) => g.root === "news");
check("뉴스 에러 그룹핑+해석", newsGroup?.count === 2 &&
  newsGroup.kind === "외부 소스 차단·제한" && !!newsGroup.cause && !!newsGroup.last_at,
  JSON.stringify(newsGroup));
check("타임아웃·입력검증 분류",
  es.groups.some((g) => g.kind === "외부 응답 시간 초과") &&
  es.groups.some((g) => g.kind === "입력값 검증") &&
  es.groups.some((g) => g.kind === "없는 데이터 요청"),
  JSON.stringify(es.groups.map((g) => g.kind)));
check("에러 그룹 건수순 정렬",
  es.groups.every((g, i) => i === 0 || es.groups[i - 1].count >= g.count));

// 운동 경로·API 텔레메트리 + 메뉴·테이블 누락 방지
sqlite.exec(`INSERT INTO workout_logs (user_id, date, exercise, exercise_id, set_no, weight, reps, to_failure, done, created_at, updated_at)
  VALUES (1, '2026-12-22', '바벨 벤치프레스', 'db:1', 1, 60, 8, 0, 1, '2026-12-22T01:00:00Z', '2026-12-22T01:00:00Z')`);
r = await call("GET", "/workout", { auth: true });
check("로그인 /workout → index.html", r.status === 200 && (await r.text()) === "ASSET:/index.html");
r = await call("GET", "/api/workouts/plan", { auth: true });
check("로그인 /api/workouts/plan 200", r.status === 200);
await call("GET", "/api/workouts/plan", { auth: true });
r = await call("GET", "/api/admin/stats", { auth: true });
const d3 = await r.json();
const g3 = Object.fromEntries(d3.requests.by_group_7d.map((x) => [x.path_group, x.c]));
const woReq = sqlite.prepare("SELECT path_group, SUM(count) AS c FROM req_stats WHERE path_group IN ('/workout', '/api/workouts') GROUP BY path_group").all();
check("운동 경로/API 통계 그룹 집계(other 아님)",
  g3["/workout"] >= 1 && g3["/api/workouts"] >= 2 && woReq.length === 2,
  JSON.stringify({ g3, woReq }));
const woMenu = d3.menus.find((m) => m.label === "운동");
check("운동 메뉴 통계 집계", woMenu?.count === 1 && woMenu.fresh === "2026-12-22", JSON.stringify(woMenu));
const tableNames = new Set(d3.tables.map((t) => t.name));
for (const tbl of ["workout_logs", "exercise_muscle_targets", "exercise_target_aliases",
    "shortcut_tokens", "shortcut_benefit_lines", "api_errors", "news_items", "idempotency_keys"]) {
  check(`테이블 목록에 ${tbl} 포함`, tableNames.has(tbl) &&
    typeof d3.tables.find((t) => t.name === tbl)?.rows === "number");
}

finish();
