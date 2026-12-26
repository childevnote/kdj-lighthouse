// 프론트엔드·백엔드 SRP 구조 가드레일 (모듈 분리·공유 산식·파일 크기 상한 검증)
// 실행: node tests/frontend_structure.test.mjs
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { createChecker } from "./helpers/test_env.mjs";
import { computeMonthBudgetStats, tierLabel } from "../public/js/domain/finance-math.js";

const { check, finish } = createChecker();
const ROOT = path.resolve(new URL("..", import.meta.url).pathname);

function walkJs(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "vendor" || e.name === "assets") continue;
      out.push(...walkJs(p));
    } else if (e.name.endsWith(".js") && e.name !== "_worker.js") {
      out.push(p);
    }
  }
  return out;
}

// 1. SRP 분리 모듈 존재 및 적정 크기 검증
const extractedModules = [
  ["public/js/route-state.js", 300],
  ["public/js/domain/finance-math.js", 200],
  ["public/js/admin/infra.js", 500],
  ["public/js/editor/parse.js", 450],
  ["public/js/workout/model.js", 800],
  ["public/js/workout/analytics.js", 1100],
  ["src/worker/lib/expense_match.js", 150],
  ["src/worker/lib/workout_validate.js", 350],
];
for (const [rel, maxLines] of extractedModules) {
  const full = path.join(ROOT, rel);
  const exists = existsSync(full);
  const lines = exists ? readFileSync(full, "utf8").split("\n").length : Infinity;
  check(`SRP 모듈 ${rel} 존재 및 ${maxLines}줄 이하`, exists && lines <= maxLines, `${lines}L`);
}

// 2. 전체 프론트엔드 소스 파일 상한선 (3,000줄 이하 — 거대 파일 재비대화 방지)
const feFiles = walkJs(path.join(ROOT, "public"));
const tooBig = feFiles
  .map((f) => [path.relative(ROOT, f), readFileSync(f, "utf8").split("\n").length])
  .filter(([, n]) => n > 3000);
check("프론트엔드 모든 JS 파일 3,000줄 이하", tooBig.length === 0, JSON.stringify(tooBig));

// 3. 백엔드 모든 모듈 1,100줄 이하
const beFiles = walkJs(path.join(ROOT, "src/worker"));
const beTooBig = beFiles
  .map((f) => [path.relative(ROOT, f), readFileSync(f, "utf8").split("\n").length])
  .filter(([, n]) => n > 1100);
check("백엔드 모든 JS 파일 1,100줄 이하", beTooBig.length === 0, JSON.stringify(beTooBig));

// 4. 공유 월 예산·카드실적 산식(computeMonthBudgetStats) 단위 검증
{
  const rows = [
    { paid_at: "2026-12-05T10:00", amount: 500000, actual: 500000, card_discount: 10000, prime: 5000, method: "신용카드", io: "지출" },
    { paid_at: "2026-12-10T10:00", amount: 100000, actual: 100000, card_discount: 0, prime: 0, method: "현금", io: "지출" },
  ];
  const st = computeMonthBudgetStats(rows, "2026-12", 1000000, new Date("2026-12-22T00:00:00"));
  check("공유 월 예산 산식: 총실지출·남은돈·하루한도·카드실적 구간",
    st.totalNet === 585000
    && st.remain === 415000
    && st.perf === 500000
    && tierLabel(st.curTier) === "40만"
    && tierLabel(st.nextTier) === "70만",
    JSON.stringify(st));
}

// 5. 홈/지출 공유 산식, rich/media-upload 공유 스크립트 로더, app.js 지연 로딩 확인
{
  const appSrc = readFileSync(path.join(ROOT, "public/app.js"), "utf8");
  check("app.js가 notes.js·records.js를 정적 import하지 않음",
    !/^import\s[\s\S]*?from\s+["']\.\/js\/views\/(?:notes|records)\.js["']/m.test(appSrc));
  check("app.js에서 dead code(mobileNavPin·rendered) 제거",
    !appSrc.includes("mobileNavPin") && !/\bconst rendered\b/.test(appSrc));
  const homeSrc = readFileSync(path.join(ROOT, "public/js/views/home.js"), "utf8");
  const expSrc = readFileSync(path.join(ROOT, "public/js/views/expenses.js"), "utf8");
  check("홈·지출 모두 computeMonthBudgetStats 공유",
    homeSrc.includes("computeMonthBudgetStats") && expSrc.includes("computeMonthBudgetStats"));
}

finish("frontend structure");
