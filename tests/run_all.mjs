// 전체 테스트 러너 — tests/*.test.mjs 자동 수집, 계층 실행(--unit/--build), 스위트별 타임아웃
// 실행: npm test (빌드+전체) | npm run test:unit (빌드 생략, 로직·API 빠르게) | npm run test:build (빌드 산출물·구조·정적 검사)
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

// 빌드 산출물(public/_worker.js·public/assets/*·public/style.css) 정합성·구조·번들 검증 스위트
const BUILD_SUITES = new Set([
  "frontend_structure.test.mjs",
  "module_imports.test.mjs",
  "p1_perf_and_build.test.mjs",
  "p3_css_and_a11y.test.mjs",
  "static_cache.test.mjs",
  "worker_structure.test.mjs",
]);
const SUITE_TIMEOUT_MS = 25_000;

const args = new Set(process.argv.slice(2));
const mode = args.has("--build") ? "build" : args.has("--unit") ? "unit" : "all";
const suites = readdirSync("tests")
  .filter((f) => f.endsWith(".test.mjs"))
  .filter((f) => mode === "all" || (mode === "build" ? BUILD_SUITES.has(f) : !BUILD_SUITES.has(f)))
  .sort()
  .map((f) => `tests/${f}`);

const tAll = Date.now();
let failed = 0;
for (const file of suites) {
  console.log(`\n=== ${file} ===`);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [file], { stdio: "inherit", timeout: SUITE_TIMEOUT_MS });
  const ms = Date.now() - t0;
  if (r.error?.code === "ETIMEDOUT") console.error(`${file}: timeout (${SUITE_TIMEOUT_MS}ms)`);
  if (r.status !== 0) failed++;
  else if (ms >= 2000) console.log(`(${ms}ms)`);
}

const totalSec = ((Date.now() - tAll) / 1000).toFixed(2);
console.log(
  failed
    ? `\n${failed} suite(s) failed (${mode}, ${totalSec}s)`
    : `\nAll ${suites.length} test suites passed! (${mode}, ${totalSec}s)`,
);
process.exit(failed ? 1 : 0);
