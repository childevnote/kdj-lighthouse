// 워커 모듈 구조·번들 회귀 검증
// 실행: node tests/worker_structure.test.mjs
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_SRC_DIR = path.join(ROOT, "src", "worker");
const BUNDLE_PATH = path.join(ROOT, "public", "_worker.js");
const MAX_LINES = 2000;

function walkJs(dir) {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkJs(full));
    else if (ent.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const files = walkJs(WORKER_SRC_DIR);
check("src/worker/ 아래 모듈 파일이 존재한다", files.length > 0, `count=${files.length}`);

// 1. 각 소스 파일 2,000줄 이하
const oversized = [];
const externalImports = [];
const graph = new Map();
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const content = readFileSync(file, "utf8");
  const lineCount = content.split("\n").length;
  if (lineCount > MAX_LINES) oversized.push(`${rel} (${lineCount}줄)`);

  const deps = [];
  for (const m of content.matchAll(/import\s+[\s\S]*?from\s+["']([^"']+)["']/g)) {
    const spec = m[1];
    if (!spec.startsWith(".")) {
      externalImports.push(`${rel}: ${spec}`);
    } else {
      deps.push(path.relative(ROOT, path.resolve(path.dirname(file), spec)).replace(/\\/g, "/"));
    }
  }
  graph.set(rel, deps);
}
check(`src/worker/ 아래 모든 파일이 ${MAX_LINES}줄 이하`, oversized.length === 0, oversized.join(", "));
check("src/worker/에 node: 내장·외부 패키지 import가 없다", externalImports.length === 0, externalImports.join(", "));

// 2. 의존 방향 (config -> lib -> domains -> index) 및 순환 import 금지
const layerOf = (rel) => {
  if (rel === "src/worker/config.js") return 0;
  if (rel.startsWith("src/worker/lib/")) return 1;
  if (rel.startsWith("src/worker/domains/")) return 2;
  if (rel === "src/worker/index.js") return 3;
  return 99;
};
const layerViolations = [];
for (const [rel, deps] of graph) {
  for (const dep of deps) {
    if (layerOf(dep) > layerOf(rel) || (layerOf(rel) === 2 && layerOf(dep) === 2)) {
      layerViolations.push(`${rel} -> ${dep}`);
    }
  }
}
check("의존 방향(config -> lib -> domains -> index) 위반 없음", layerViolations.length === 0, layerViolations.join(", "));

const visited = new Set();
const stack = new Set();
const cycles = [];
function dfs(node) {
  visited.add(node);
  stack.add(node);
  for (const dep of graph.get(node) || []) {
    if (stack.has(dep)) cycles.push(`${node} -> ${dep}`);
    else if (!visited.has(dep)) dfs(dep);
  }
  stack.delete(node);
}
for (const rel of graph.keys()) {
  if (!visited.has(rel)) dfs(rel);
}
check("순환 import 없음", cycles.length === 0, cycles.join(", "));

// 3. public/_worker.js AUTO-GENERATED 배너 및 외부 import 부재 확인
const bundle = readFileSync(BUNDLE_PATH, "utf8");
const firstLine = bundle.split("\n")[0];
check("public/_worker.js 맨 위 AUTO-GENERATED 배너 존재",
  firstLine === "// AUTO-GENERATED from src/worker — DO NOT EDIT", firstLine);
check("public/_worker.js에 외부 import 문이 없다", !/^import\s/m.test(bundle));

finish();
