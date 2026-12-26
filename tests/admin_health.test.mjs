// 관리 헬스체크·인프라 구성도·자동 스킬 실행 상태
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const admin = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8")
  + "\n" + readFileSync(new URL("../public/js/admin/infra.js", import.meta.url), "utf8");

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
check("스킬 6종 상태(vc·md 제거)", Array.isArray(d.skills) && d.skills.length === 6 && !d.skills.some((s) => s.id === "vc") && !d.skills.some((s) => s.id === "md")
  && d.skills.every((s) => ["ok", "late", "due", "unknown"].includes(s.status)));
check("조회 전용 wb 확인 불가",
  d.skills.find((s) => s.id === "wb")?.status === "unknown");
const nowKstStr = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ");
check("자동 스킬 예정 시각은 항상 미래(과거 시간 미표시)",
  d.skills.filter((s) => !s.event_driven).every((s) => s.next_expected_at && s.next_expected_at > nowKstStr && s.expected_at === s.next_expected_at),
  JSON.stringify(d.skills.map((s) => ({ id: s.id, next: s.next_expected_at, now: nowKstStr }))));
const csSkill = d.skills.find((s) => s.id === "cs");
check("cs 일정동기화는 즉시 훅 전용(월·목 14:00 정기 제거)",
  csSkill?.event_driven === true && csSkill.expected_at === null && csSkill.next_expected_at === null
  && csSkill.status !== "late" && !csSkill.schedule.includes("14:00"),
  JSON.stringify(csSkill));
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
check("요청 추이·경로별 요청 3:1 2열 + 경로 접힘",
  admin.includes('class="grid grid-3-1"') && admin.includes("${pathsHtml}")
  && admin.indexOf("요청 추이") < admin.indexOf("${pathsHtml}")
  && admin.indexOf("${pathsHtml}") < admin.indexOf("grid grid-summary")
  && admin.includes("paths-list") && admin.includes('data-fold="paths"'));
check("연결선은 둥근 직각 라우팅 (곡선 베지어 아님)",
  admin.includes("rounded orthogonal") && admin.includes(" Q${f(cur[0])}")
  && !admin.includes(" C${f(c1[0])}"));
check("노드 클릭 하이라이트·토글 해제",
  admin.includes("is-connected") && admin.includes("is-dim")
  && admin.includes("selected === g.dataset.infraNode ? null"));
check("노드 안 우측 상단 헬스 상태 점(크게) + 정상 펄스",
  admin.includes("const cx = x + w - 18, cy = y + 18") && admin.includes('infra-status-dot" cx="${cx}" cy="${cy}" r="8"') && admin.includes("infra-status-pulse") && admin.includes("infraStatuses")
  && admin.includes("bindInfra(el, infraStatuses,") && admin.includes("computeInfraStatuses")
  && readFileSync(new URL("../public/style.css", import.meta.url), "utf8").includes("@keyframes infra-pulse"));
check("긴 노드 이름 두 개만 글자 크기 축소 (압축 변환 없음)",
  !admin.includes("textLength") && !admin.includes("fitAttr")
  && admin.includes('n.id === "gcal" || n.id === "github"')
  && admin.includes("font-size:${mobile ? 24 : 16}px"));
check("정상 점 물결 파동 반복(링 2개·약하고 느리게 3.2초) + 확인 불가 점 없음",
  admin.includes("infra-status-pulse-late") && admin.includes('state === "unknown" ? ""')
  && !admin.includes("infra-dot-unknown")
  && (() => { const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
    return css.includes(".infra-status-pulse-late { animation-delay: 1.6s; }")
      && css.includes("animation: infra-pulse 3.2s ease-out infinite")
      && css.includes("animation: infra-dot-blink 3.2s ease-in-out infinite")
      && css.includes("@keyframes infra-pulse { 0% { transform: scale(.95); opacity: .4; } 100% { transform: scale(1.45); opacity: 0; } }")
      && css.includes("50% { opacity: .88; }")
      && !css.includes(".infra-status-unknown"); })());
check("구성도 수동 헬스체크 새로고침·체크 중 표시",
  admin.includes("infra-refresh-btn") && admin.includes("헬스체크 진행 중")
  && admin.includes('checking: "체크 중"') && admin.includes("infra-dot-checking")
  && readFileSync(new URL("../public/style.css", import.meta.url), "utf8").includes(".infra-status-checking"));
check("구성도 연결 정확성 (폰트 양쪽 기기·cs 즉시 훅 전용·Worker 환율)",
  admin.includes('["iphone", "cdn"') && admin.includes('["pc", "cdn"')
  && !admin.includes('["skills", "gcal"') && admin.includes('["hook", "gcal"')
  && admin.includes('["worker", "yahoo"')
  && admin.includes('"iphone>cdn"') && !admin.includes('"skills>gcal"')
  && admin.includes('"hook>gcal"') && admin.includes('"worker>yahoo"'));

// 구성도 간격 통일: 노드-노드 40, 노드-영역 경계 24(상단 이름 자리 56), 영역-영역 64
const infraLayout = Function("return " + admin.match(/const INFRA_LAYOUT = (\{[\s\S]*?\n\});/)[1])();
const infraZoneOf = { iphone: "device", pc: "device", shortcut: "device", pages: "cf", worker: "cf", d1: "cf", newscron: "cf", workersai: "cf", weather: "ext", cdn: "ext", newssrc: "ext", gmail: "ext", yahoo: "ext", gcal: "ext", skills: "vm", hook: "vm", groot: "vm", github: "gh" };
for (const mode of ["desktop", "mobile"]) {
  const { zones, nodes } = infraLayout[mode];
  const ids = Object.keys(nodes);
  check(`구성도 ${mode} 노드 높이 통일`, new Set(ids.map((id) => nodes[id][3])).size === 1);
  check(`구성도 ${mode} 노드-영역 간격 통일(24/상단56)`, ids.every((id) => {
    const [x, y, w, h] = nodes[id], [zx, zy, zw, zh] = zones[infraZoneOf[id]];
    const l = x - zx, r = zx + zw - (x + w), t = y - zy, b = zy + zh - (y + h);
    return (l === 24 || r === 24 || l === r) && (t - 56) % (h + 40) === 0 && (b - 24) % (h + 40) === 0;
  }));
  let gapsOk = true;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    if (infraZoneOf[ids[i]] !== infraZoneOf[ids[j]]) continue;
    const a = nodes[ids[i]], b = nodes[ids[j]];
    const yOv = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
    const xOv = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
    if (yOv > 0) { const g = Math.max(b[0] - (a[0] + a[2]), a[0] - (b[0] + b[2])); if (g > 0 && g < 100 && g !== 40) gapsOk = false; }
    if (xOv > 0) { const g = Math.max(b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3])); if (g > 0 && g < 100 && g !== 40) gapsOk = false; }
  }
  check(`구성도 ${mode} 노드-노드 간격 40 통일`, gapsOk);
}
check("구성도 영역-영역 간격 64 통일",
  infraLayout.desktop.zones.cf[0] - (infraLayout.desktop.zones.device[0] + infraLayout.desktop.zones.device[2]) === 64
  && infraLayout.desktop.zones.ext[0] - (infraLayout.desktop.zones.cf[0] + infraLayout.desktop.zones.cf[2]) === 64
  && infraLayout.desktop.zones.vm[1] - (infraLayout.desktop.zones.device[1] + infraLayout.desktop.zones.device[3]) === 64
  && infraLayout.desktop.zones.gh[0] - (infraLayout.desktop.zones.vm[0] + infraLayout.desktop.zones.vm[2]) === 64
  && ["cf", "ext", "vm", "gh"].every((z, i, arr) => {
    const prev = infraLayout.mobile.zones[["device", "cf", "ext", "vm"][i]];
    return infraLayout.mobile.zones[z][1] - (prev[1] + prev[3]) === 64;
  }));
finish();
