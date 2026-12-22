// 관리 헬스체크·인프라 구성도·자동 스킬 실행 상태
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const admin = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");

const sqlite = createTestDb();
sqlite.prepare("INSERT INTO news_items (tab, title, link) VALUES ('economy', '테스트 기사', 'https://example.com/a')").run();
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
check("health_extra 포함", d.health_extra && "news" in d.health_extra && "shortcut" in d.health_extra
  && typeof d.health_extra.errors_24h === "number");
check("뉴스 크론 수집 기록 (collected_at 기준)",
  d.health_extra.news.count === 1 && d.health_extra.news.recent_26h === 1
  && !!d.health_extra.news.fresh);
check("스킬 6종 상태(vc 제거)", Array.isArray(d.skills) && d.skills.length === 6 && !d.skills.some((s) => s.id === "vc")
  && d.skills.every((s) => ["ok", "late", "due", "unknown"].includes(s.status)));
check("조회 전용 wb 확인 불가",
  d.skills.find((s) => s.id === "wb")?.status === "unknown");
check("구성도·헬스·스킬 카드 렌더",
  admin.includes('"인프라 구성도"') && admin.includes('"자동 스킬 실행 상태"')
  && admin.includes("${infraHtml}") && admin.includes("${skillsHtml}"));
check("옛 repo 표기 없음", !admin.includes("kdj-dashboard") && !admin.includes("옛 repo"));
check("구성도는 실제 노드·연결선 (이미지 아님)",
  admin.includes("INFRA_NODES") && admin.includes("INFRA_EDGES")
  && admin.includes("data-infra-node") && admin.includes("bindInfra")
  && !admin.includes("infra-diagram.webp"));
check("구성도는 현황 탭 최상단",
  admin.indexOf('panel("status"') < admin.indexOf("${infraHtml}")
  && admin.indexOf("${infraHtml}") < admin.indexOf("요청 추이"));
check("연결선은 둥근 직각 라우팅 (곡선 베지어 아님)",
  admin.includes("rounded orthogonal") && admin.includes(" Q${f(cur[0])}")
  && !admin.includes(" C${f(c1[0])}"));
check("노드 클릭 하이라이트·토글 해제",
  admin.includes("is-connected") && admin.includes("is-dim")
  && admin.includes("selected === g.dataset.infraNode ? null"));
check("구성도 연결 정확성 (폰트 양쪽 기기·cs 정기·Worker 환율)",
  admin.includes('["iphone", "cdn"') && admin.includes('["pc", "cdn"')
  && admin.includes('["skills", "gcal"') && admin.includes('["worker", "yahoo"')
  && admin.includes('"iphone>cdn"') && admin.includes('"skills>gcal"') && admin.includes('"worker>yahoo"'));
finish();
