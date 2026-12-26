// 모듈 import/export 정합성 전수검사
// 배경: 2026-12-23 월별 지출 조회 커밋 뒤 stale 푸시가 core.js·_worker.js만
// 되돌려 home.js/expenses.js가 없는 export(loadExpensesMonth)를 import했고,
// ES 모듈 링크 단계에서 SyntaxError가 나 앱 전체(사이드바 포함)가 죽었다.
// named import가 대상 모듈에 실제로 export돼 있는지 정적으로 전수 확인한다.
// 실행: node tests/module_imports.test.mjs
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const root = new URL("../public/", import.meta.url).pathname;

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
}

const files = walk(root).filter((f) =>
  !f.includes("/vendor/") && !f.includes("/assets/") && !f.endsWith("/_worker.js"));
const srcCache = new Map();
const srcOf = (f) => {
  if (!srcCache.has(f)) srcCache.set(f, readFileSync(f, "utf8"));
  return srcCache.get(f);
};

function exportsOf(file) {
  const src = srcOf(file);
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const t = part.trim();
      if (!t) continue;
      const as = t.split(/\s+as\s+/);
      names.add((as[1] || as[0]).trim());
    }
  }
  if (/export\s+default\b/.test(src)) names.add("default");
  return names;
}

let importCount = 0;
const problems = [];
for (const file of files) {
  const src = srcOf(file);
  // 정적 import와 동적 import("...") 모두 대상 파일 존재 확인
  for (const m of src.matchAll(/import\s+(?:([\s\S]*?)\s+from\s+)?["']([^"']+)["']/g)) {
    const clause = (m[1] || "").trim();
    const spec = m[2];
    if (!spec.startsWith(".")) continue;
    const target = normalize(join(dirname(file), spec));
    if (!existsSync(target)) {
      problems.push(`${file.replace(root, "")}: 없는 모듈 ${spec}`);
      continue;
    }
    const named = clause.match(/\{([\s\S]*)\}/);
    if (!named) continue;
    const exported = exportsOf(target);
    for (const part of named[1].split(",")) {
      const t = part.trim();
      if (!t) continue;
      const name = t.split(/\s+as\s+/)[0].trim();
      importCount++;
      if (!exported.has(name)) {
        problems.push(`${file.replace(root, "")}: '${name}' export 없음 (${spec})`);
      }
    }
  }
  for (const m of src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = m[1];
    if (!spec.startsWith(".")) continue;
    const target = normalize(join(dirname(file), spec));
    if (!existsSync(target)) {
      problems.push(`${file.replace(root, "")}: 동적 import 없는 모듈 ${spec}`);
    }
  }
}

check(`named import ${importCount}건 전부 대상 export 존재`,
  problems.length === 0, problems.join("\n"));
check("loadExpensesMonth export 복원 (홈·지출 월별 조회)",
  exportsOf(join(root, "js/core.js")).has("loadExpensesMonth"));

finish("module imports");
