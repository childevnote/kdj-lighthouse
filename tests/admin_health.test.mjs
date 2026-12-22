// 관리 헬스체크·인프라 구성도·자동 스킬 실행 상태
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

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
check("health_extra 포함", d.health_extra && "news" in d.health_extra && "shortcut" in d.health_extra
  && typeof d.health_extra.errors_24h === "number");
check("스킬 6종 상태(vc 제거)", Array.isArray(d.skills) && d.skills.length === 6 && !d.skills.some((s) => s.id === "vc")
  && d.skills.every((s) => ["ok", "late", "due", "unknown"].includes(s.status)));
check("조회 전용 wb 확인 불가",
  d.skills.find((s) => s.id === "wb")?.status === "unknown");
check("구성도·헬스·스킬 카드 렌더",
  admin.includes('"인프라 구성도"') && admin.includes('"자동 스킬 실행 상태"')
  && admin.includes("${infraHtml}") && admin.includes("${skillsHtml}"));
check("옛 repo 표기 없음", !admin.includes("kdj-dashboard") && !admin.includes("옛 repo"));
check("구성도는 그림 이미지 그대로 (박스 재구성 없음)",
  admin.includes('src="/infra-diagram.webp"') && !admin.includes("infra-grid") && !admin.includes("infraZone"));
// 구성도 그림 서빙: 로그인 세션에서만, 비인증은 로그인으로 차단
const imgRes = await worker.fetch(new Request(HOST + "/infra-diagram.webp", {
  headers: { cookie },
}), env, ctx);
await Promise.all(pending.splice(0));
const imgBytes = new Uint8Array(await imgRes.arrayBuffer());
check("구성도 이미지 서빙 (webp)",
  imgRes.status === 200
  && (imgRes.headers.get("content-type") || "").includes("image/webp")
  && imgBytes.length > 50000
  && String.fromCharCode(...imgBytes.slice(0, 4)) === "RIFF"
  && String.fromCharCode(...imgBytes.slice(8, 12)) === "WEBP");
const anonRes = await worker.fetch(new Request(HOST + "/infra-diagram.webp"), env, ctx);
await Promise.all(pending.splice(0));
check("구성도 비인증 차단", anonRes.status === 302);
finish();
