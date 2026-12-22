// 관리 현황 성능 실측 카드: 기준선 + 현재 실측 (서버 perf 응답 + 화면 표시)
// 실행: node tests/admin_perf.test.mjs
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import { skeletonHtml } from "../public/js/ui.js";

const { check, finish } = createChecker();
const admin = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");

const sqlite = createTestDb();
const env = createEnv(sqlite, {
  ASSETS: { fetch: async () => new Response("ASSET", { status: 200 }) },
});
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };

const res = await worker.fetch(new Request(HOST + "/api/admin/stats", {
  headers: { cookie },
}), env, ctx);
await Promise.all(pending.splice(0));
const d = await res.json();
check("admin stats 200", res.status === 200);
check("perf 기준선 포함",
  d.perf?.baseline?.measured_at === "2026-12-21" &&
  d.perf.baseline.home_api_count === 7 &&
  d.perf.baseline.root_ttfb_ms === 280 &&
  d.perf.baseline.worker_bytes_before > d.perf.baseline.worker_bytes_after);
check("perf 현재 실측 포함",
  typeof d.perf?.current?.db_ms === "number" &&
  typeof d.perf?.current?.stats_ms === "number" &&
  d.perf.current.stats_ms >= 0);

check("성능 실측 카드 렌더",
  admin.includes('"성능 실측"') && admin.includes("${perfHtml}") &&
  admin.indexOf("${perfHtml}") < admin.indexOf('panel("data"'));
check("현재값은 실측 API 사용 (navigation·resource timing)",
  admin.includes('getEntriesByType?.("navigation")') &&
  admin.includes('getEntriesByType?.("resource")'));
check("측정 조건 차이 명시 (과장 방지)",
  admin.includes("조건이 달라 방향 확인용"));
check("KPI 타일 그리드 디자인 (큰 숫자·뱃지·기준선 바)",
  admin.includes("perf-grid") && admin.includes("perf-tile") &&
  admin.includes("perf-badge") && admin.includes("perf-fill"));
check("스켈레톤에 성능 카드 자리",
  skeletonHtml("admin").includes("perf-grid"));
check("스켈레톤 타일 안에 선 그래프 자리 (별도 막대 카드 없음)",
  skeletonHtml("admin").includes("perf-spark-skel") &&
  !skeletonHtml("admin").includes("perf-trend"));

// ---- 실측 적재: 관리 열 때마다 1건, KST 하루 최대 20건 ----
const postSample = async (body, headers = { cookie }) => {
  const r = await worker.fetch(new Request(HOST + "/api/admin/perf-samples", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }), env, ctx);
  await Promise.all(pending.splice(0));
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const noAuth = await postSample({ api_ms: 100 }, {});
check("적재는 세션 전용 (비인증 401)", noAuth.status === 401);
const empty = await postSample({});
check("값 없는 적재 거부", empty.status === 400);
const first = await postSample({ ttfb_ms: 120, api_ms: 180, db_ms: 12, stats_ms: 40, font_bytes: 0, viewport_w: 1400 });
check("첫 적재 기록", first.status === 200 && first.body.recorded === true &&
  first.body.history?.today_count === 1 && first.body.history?.daily_limit === 20 &&
  first.body.history?.total === 1);
check("일별 중앙값 집계", first.body.history?.daily?.length === 1 &&
  first.body.history.daily[0].api_ms === 180 && first.body.history.daily[0].count === 1);
let last = null;
for (let i = 0; i < 19; i++) last = await postSample({ api_ms: 100 + i, db_ms: 10 });
check("하루 20건까지 적재", last.body.recorded === true && last.body.history.today_count === 20);
const over = await postSample({ api_ms: 999, db_ms: 10 });
check("21건째는 상한으로 미기록", over.status === 200 && over.body.recorded === false &&
  over.body.history.today_count === 20 && over.body.history.total === 20);
const rows = sqlite.prepare("SELECT COUNT(*) AS c, MAX(api_ms) AS mx FROM perf_samples").get();
check("DB 행수 20 · 상한 초과 값 미저장", rows.c === 20 && rows.mx < 999);
const res2 = await worker.fetch(new Request(HOST + "/api/admin/stats", {
  headers: { cookie },
}), env, ctx);
await Promise.all(pending.splice(0));
const d2 = await res2.json();
check("통계 응답에 적재 추이 포함", d2.perf?.history?.today_count === 20 &&
  d2.perf.history.daily_limit === 20 && Array.isArray(d2.perf.history.daily));
check("테이블 행수에 perf_samples 포함",
  d2.tables.some((t) => t.name === "perf_samples" && t.rows === 20));
check("내부 타일 안 선 그래프 (막대그래프 카드 전부 삭제)",
  admin.includes("sparkline") && admin.includes("perfSpark") &&
  admin.includes('perfSpark("ttfb_ms"') && admin.includes('perfSpark("api_ms"') &&
  admin.includes('perfTrendFor("db_ms"') && admin.includes('perfTrendFor("stats_ms"') &&
  admin.includes('perfSpark("font_bytes"') &&
  !admin.includes("perf-trend") && !admin.includes("perfTrendPanel") &&
  admin.includes("고정값이라 추이에서 제외"));
check("일별 중앙값에 폰트 전송량 포함",
  first.body.history.daily[0].font_bytes === 0);
check("스켈레톤에 막대 추이 카드 없음",
  !skeletonHtml("admin").includes("perf-trend-grid"));
check("클라이언트가 열 때마다 적재 요청",
  admin.includes('"/api/admin/perf-samples"') && admin.includes("하루 최대 20건") &&
  admin.includes("perf-spark-wrap") && admin.includes("오늘 ${perfHist.today_count}/${perfHist.daily_limit}건"));

finish();
