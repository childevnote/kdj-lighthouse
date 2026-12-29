// 관리 성능 실측: 4카드(최신값·최근 3일 평균·3일 이동평균 추이) + 측정 기록 행
// 현황 탭은 저장값만 표시, 성능 탭 진입마다 자동 측정·적재(상한 없음)
// 실행: node tests/admin_perf.test.mjs
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import { skeletonHtml } from "../public/js/ui.js";
import { skillStatuses } from "../src/worker/lib/telemetry.js";
import {
  PERF_METRICS, perfMovingAverage3, perfRecent3Average, perfLatestValue,
  perfCardsHtml, perfRowsHtml,
} from "../public/js/admin/perf.js";

const { check, finish } = createChecker();
const admin = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
const perfJs = readFileSync(new URL("../public/js/admin/perf.js", import.meta.url), "utf8");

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
check("perf 현재 실측 포함 (기준선 제거)",
  typeof d.perf?.current?.db_ms === "number" &&
  typeof d.perf?.current?.stats_ms === "number" &&
  d.perf.current.stats_ms >= 0 && !("baseline" in (d.perf || {})));
check("perf 이력에 최근 샘플 행 목록 포함 (daily_limit 제거)",
  Array.isArray(d.perf?.history?.samples) && Array.isArray(d.perf?.history?.daily) &&
  !("daily_limit" in d.perf.history));

// ---- 4카드: 라벨·큰 값(최신)·보조 설명(최근 3일 평균·변화)·스파크라인 ----
check("현황 응답 지연 카드 없음 · API 핑 표시는 성능 카드/헬스체크/인프라 유지",
  !admin.includes("응답 지연") && !admin.includes("api-ping-value") &&
  admin.includes('data-role="api-ping-health"') &&
  admin.includes('class="grid grid-summary"'));
check("카드 항목 4개 고정 (폰트 제외)",
  PERF_METRICS.map((m) => m.label).join() === "문서 TTFB,API 핑,DB 응답,통계 집계" &&
  !perfJs.includes("폰트"));
const dailyFixture = [
  { day: "2026-12-23", api_ms: 90 }, { day: "2026-12-24", api_ms: 120 },
  { day: "2026-12-25", api_ms: 150 }, { day: "2026-12-26", api_ms: 180 },
];
check("그래프는 일별 중앙값의 직전 3일 이동평균",
  perfMovingAverage3(dailyFixture, "api_ms").map((x) => x.y).join() === "90,105,120,150" &&
  perfRecent3Average(dailyFixture, "api_ms") === 150);
check("최신값은 최신순 샘플에서 항목별 첫 측정값",
  perfLatestValue([{ api_ms: null }, { api_ms: 165 }, { api_ms: 100 }], "api_ms") === 165);
const cardsHtml = perfCardsHtml({
  daily: dailyFixture,
  samples: [{ created_at: "2026-12-26T00:00:00Z", ttfb_ms: 110, api_ms: 165, db_ms: 12, stats_ms: 40 }],
});
check("4카드 렌더: 큰 값 최신 · 최근 3일 평균과 변화 표시",
  (cardsHtml.match(/stat-card/g) || []).length === 4 &&
  cardsHtml.includes("perf-cards") && cardsHtml.includes("165ms") &&
  cardsHtml.includes("최근 3일 평균 150ms") && cardsHtml.includes("평균 대비") &&
  cardsHtml.includes("+10.0%") && cardsHtml.includes("fx-spark"));
const rowsHtml = perfRowsHtml({
  samples: [
    { created_at: "2026-12-26T01:00:00Z", ttfb_ms: 110, api_ms: 165, db_ms: 12, stats_ms: 40 },
    { created_at: "2026-12-26T00:00:00Z", ttfb_ms: 100, api_ms: null, db_ms: 10, stats_ms: 35 },
  ],
});
check("측정 기록 행 목록: 측정 시각 + 4개 값, 최신순",
  rowsHtml.includes("측정 시각") && rowsHtml.includes("문서 TTFB") &&
  rowsHtml.indexOf("165ms") < rowsHtml.indexOf("100ms") &&
  !rowsHtml.includes("onclick") && !rowsHtml.includes("<button"));
const manySamples = Array.from({ length: 100 }, (_, i) => ({
  created_at: `2026-12-26T${String(23 - Math.floor(i / 60)).padStart(2, "0")}:${String(59 - (i % 60)).padStart(2, "0")}:00Z`,
  ttfb_ms: 100 + i, api_ms: 10, db_ms: 10, stats_ms: 10,
}));
const foldedRows = perfRowsHtml({ samples: manySamples });
const expandedRows = perfRowsHtml({ samples: manySamples }, true);
check("측정 기록 기본 30건 + 펼치기 버튼, 펼치면 전체 100건",
  (foldedRows.match(/<tr>/g) || []).length === 31 &&
  foldedRows.includes("펼치기 · 전체 100건 보기") &&
  foldedRows.includes('aria-expanded="false"') &&
  (expandedRows.match(/<tr>/g) || []).length === 101 &&
  expandedRows.includes("접기") && expandedRows.includes('aria-expanded="true"'));

check("현황·성능 탭 모두 같은 4카드 자리",
  (admin.match(/\$\{perfCardsWrapHtml\}/g) || []).length === 2 &&
  admin.indexOf('panel("status"') < admin.indexOf("${perfCardsWrapHtml}") &&
  admin.includes('panel("docs"') && admin.includes("data-perf-rows") &&
  admin.includes("측정 기록"));
check("수동 생성·기준 시각 초기화 버튼과 admindoc 목록 진입 제거",
  !admin.includes("수동 생성") && !admin.includes("기준 시각 초기화") &&
  !admin.includes("renderAdminDoc") && !admin.includes("weekly-doc") &&
  !admin.includes('id="view-admindoc"'));
check("스켈레톤 현황·성능 탭 모두 4카드 배치",
  skeletonHtml("admin").includes("perf-cards") &&
  skeletonHtml("admin", { adminTab: "docs" }).includes("perf-cards"));

// ---- 실측 적재: 성능 탭 진입마다 1건, 하루 상한 없음 ----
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
const first = await postSample({ ttfb_ms: 120, api_ms: 180, api_def: 2, db_ms: 12, stats_ms: 40, viewport_w: 1400 });
check("첫 적재 기록 + 샘플 행 최신순 반환 (daily_limit 없음)",
  first.status === 200 && first.body.recorded === true &&
  first.body.history?.today_count === 1 && !("daily_limit" in first.body.history) &&
  first.body.history?.total === 1 &&
  first.body.history.samples[0].api_ms === 180 &&
  first.body.history.samples[0].ttfb_ms === 120 &&
  !!first.body.history.samples[0].created_at);
check("일별 중앙값 집계", first.body.history?.daily?.length === 1 &&
  first.body.history.daily[0].api_ms === 180 && first.body.history.daily[0].count === 1);
const legacy = await postSample({ api_ms: 752, db_ms: 10 });
check("구 정의 샘플은 현행 API 중앙값·행 목록에서 제외",
  legacy.body.recorded === true && legacy.body.history.daily[0].api_ms === 180
  && legacy.body.history.recent7_api.median === 180
  && legacy.body.history.recent7_api.count === 1
  && legacy.body.history.samples[0].api_ms === null,
  JSON.stringify(legacy.body.history));
const defRows = sqlite.prepare("SELECT api_def, COUNT(*) AS c FROM perf_samples GROUP BY api_def ORDER BY api_def").all();
check("샘플 정의 버전 기록(구 클라이언트=1·현행=2)",
  defRows.length === 2 && defRows[0].api_def === 1 && defRows[1].api_def === 2,
  JSON.stringify(defRows));
let last = null;
for (let i = 0; i < 25; i++) last = await postSample({ api_ms: 100 + i, api_def: 2, db_ms: 10 });
check("하루 20건을 넘어도 상한 없이 적재",
  last.body.recorded === true && last.body.history.today_count === 27 &&
  last.body.history.total === 27 && last.body.history.samples.length === 27 &&
  last.body.history.samples[0].api_ms === 124);
const rows = sqlite.prepare("SELECT COUNT(*) AS c FROM perf_samples").get();
check("DB 행수 27 (상한 미적용)", rows.c === 27);
const res2 = await worker.fetch(new Request(HOST + "/api/admin/stats", {
  headers: { cookie },
}), env, ctx);
await Promise.all(pending.splice(0));
const d2 = await res2.json();
check("통계 응답에 적재 이력·샘플 행 포함",
  d2.perf?.history?.today_count === 27 && !("daily_limit" in d2.perf.history) &&
  Array.isArray(d2.perf.history.daily) && d2.perf.history.samples[0].api_ms === 124);
check("테이블 행수에 perf_samples 포함",
  d2.tables.some((t) => t.name === "perf_samples" && t.rows === 27));

check("성능 탭 클릭 진입마다 자동 측정·적재 (현황은 저장값만)",
  admin.includes('if (id === "docs") {') &&
  admin.includes("function queuePerfMeasure(reuseStats = null)") &&
  admin.includes('"/api/admin/perf-samples"') &&
  !admin.includes("perfSampleSent") && !admin.includes("하루 최대 20건"));
check("API 핑은 통계와 분리해 3회 순차 중앙값 + 신선한 통계 조회값 적재",
  admin.includes("async function measureApiPingMedian()")
  && admin.includes("for (let i = 0; i < 3; i++)")
  && admin.includes("api_def: API_PING_DEF")
  && admin.includes('const fresh = reuseStats || await api("/api/admin/stats")')
  && admin.includes("fresh.perf?.current?.db_ms")
  && admin.includes("fresh.perf?.current?.stats_ms")
  && admin.includes("ttfb_ms: navTtfb")
  && !admin.includes("통계 + 핑 합산"));
check("측정 후 카드·행 목록 부분 갱신 (최신 행 맨 위)",
  admin.includes('querySelectorAll("[data-perf-cards-wrap]")') &&
  admin.includes("rowsEl.innerHTML = perfRowsHtml(rec.history, foldState.perfRows)") &&
  admin.includes("bindPerfRowsFold"));

// ts 주말 오탐: 금요일 근거가 오래됐어도 월요일 11:00(리포트 생성) 전까지 정상,
// 월요일 유예(2시간)가 지나면 지연 판정 재개. k는 KST 벽시계 Date(UTC 필드).
const tsAt = (y, mo, d, h, mi = 0, evidence = "2026-12-24") =>
  skillStatuses({ report_date: evidence }, new Date(Date.UTC(y, mo, d, h, mi)))
    .find((x) => x.id === "ts");
check("ts 토요일 지연 아님", tsAt(2026, 11, 26, 23, 24).status === "ok",
  JSON.stringify(tsAt(2026, 11, 26, 23, 24)));
check("ts 일요일 지연 아님", tsAt(2026, 11, 27, 12).status === "ok");
check("ts 월요일 11:00 전 정상", tsAt(2026, 11, 28, 10, 59).status === "ok");
check("ts 월요일 유예 중 실행 대기", tsAt(2026, 11, 28, 12).status === "due");
check("ts 월요일 유예 후 지연 재개", tsAt(2026, 11, 28, 13, 1).status === "late");
check("ts 금요일 근거 있으면 주말 정상",
  tsAt(2026, 11, 26, 23, 24, "2026-12-25").status === "ok");
check("ts 평일 미실행은 기존대로 지연",
  tsAt(2026, 11, 29, 13, 1, "2026-12-24").status === "late");

finish();
