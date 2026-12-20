// 전체 테스트 러너 (npm test) — tests/*.test.mjs 자동 수집, 스위트별 타임아웃
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const suites = readdirSync("tests")
  .filter((f) => f.endsWith(".test.mjs"))
  .sort()
  .map((f) => `tests/${f}`);

let failed = 0;
for (const file of suites) {
  console.log(`\n=== ${file} ===`);
  const r = spawnSync(process.execPath, [file], { stdio: "inherit", timeout: 120_000 });
  if (r.error?.code === "ETIMEDOUT") console.error(`${file}: timeout`);
  if (r.status !== 0) failed++;
}

console.log(failed ? `\n${failed} suite(s) failed` : `\nAll ${suites.length} test suites passed!`);
process.exit(failed ? 1 : 0);
