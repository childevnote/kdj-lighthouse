// 2026-12-20 전수 점검 수정 회귀 테스트
import { readFileSync } from "node:fs";
let pass = 0, fail = 0;
const ok = (c, name) => { if (c) pass++; else { fail++; console.error("FAIL", name); } };
const read = (p) => readFileSync(p, "utf8");

const cal = read("public/js/views/calendar.js");
ok(cal.includes("const tempId = temp.id"), "calendar tempId 보관");
ok(!cal.includes('[data-check-id="${temp.id}"]'), "calendar 치환 후 temp.id 조회 없음");

const ui = read("public/js/ui.js");
ok(ui.includes("!e.isComposing"), "다이얼로그 IME Enter 가드");
ok(ui.includes("dialogResolve?.(null)"), "다이얼로그 겹침 마감");

const home = read("public/js/views/home.js");
ok(home.includes("safeNewsLink"), "뉴스 링크 스킴 검증");

const worker = read("public/_worker.js");
ok(worker.includes("PROTECTED_SETTING_KEYS"), "settings 내부 키 차단");
ok(worker.includes("failed_tables"), "백업 실패 명시");

const cron = read("scripts/news-cron/worker.js");
ok(cron.includes("keyOk") && !cron.includes('headers.get("x-cron-key") === env.CRON_KEY'),
  "news-cron 상수시간 키 비교");
ok(cron.includes("AI_MODELS.includes(model)"), "news-cron 모델 화이트리스트");

const schema = read("schema.sql");
for (const t of ["api_errors", "shortcut_tokens", "shortcut_benefit_lines", "news_items"]) {
  ok(schema.includes(`CREATE TABLE IF NOT EXISTS ${t}`), `schema.sql ${t}`);
}

const sync = read("scripts/sync_registry.py");
ok(sync.includes("ALLOWED_ROOTS") && sync.includes("safe_target"), "sync_registry 경로 화이트리스트");

const gitignore = read(".gitignore");
ok(gitignore.includes("wrangler.toml"), ".gitignore wrangler.toml");

console.log(`audit_fixes: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
