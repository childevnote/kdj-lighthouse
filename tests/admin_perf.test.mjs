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

finish();
