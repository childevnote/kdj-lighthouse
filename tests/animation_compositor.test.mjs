// 애니메이션은 transform·opacity만 (120Hz, UI_RULES) 검증
// 실행: node tests/animation_compositor.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const rules = readFileSync(new URL("../UI_RULES.md", import.meta.url), "utf8");

// transition에 레이아웃 속성이 없어야 한다
const layoutProps = ["width", "height", "top", "left", "right", "bottom",
  "margin", "padding", "font-size", "max-height", "min-height"];
const transitions = [...css.matchAll(/transition:\s*([^;}]+)/g)].map((m) => m[1]);
const bad = transitions.filter((t) =>
  t.split(",").some((part) => layoutProps.includes(part.trim().split(/\s+/)[0])));
check("transition에 레이아웃 속성 없음", bad.length === 0, bad.join(" | "));

// @keyframes 안에도 레이아웃 속성이 없어야 한다
const keyframes = [];
for (const m of css.matchAll(/@keyframes[^{]+\{/g)) {
  let depth = 1, i = m.index + m[0].length;
  const start = i;
  while (i < css.length && depth > 0) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") depth--;
    i++;
  }
  keyframes.push(css.slice(start, i - 1));
}
const badKf = keyframes.filter((k) =>
  layoutProps.some((p) => new RegExp(`(^|[\\s{;])${p}\\s*:`).test(k)));
check("@keyframes에 레이아웃 속성 없음", badKf.length === 0);

// 진행바는 scaleX로 그린다
for (const cls of [".budget-fill", ".quota-fill", ".weight-fill"]) {
  const rule = css.match(new RegExp(`\\${cls} \\{[^}]*transition: transform`));
  check(`${cls} transform 전환`, !!rule);
}
check("#write-progress scaleX", css.includes("#write-progress.on { transform: scaleX(.72)"));

// 인라인 진행바가 width%가 아니라 scaleX를 쓴다
for (const f of ["components.js", "views/expenses.js", "views/assets.js",
  "views/stocks.js", "views/admin.js"]) {
  const src = readFileSync(new URL(`../public/js/${f}`, import.meta.url), "utf8");
  check(`${f} 진행바 scaleX`, src.includes("transform:scaleX(") &&
    !/fill[^"]*" style="width:/.test(src));
}

// pill 크기 변화는 FLIP scale, will-change 남용 없음
const motion = readFileSync(new URL("../public/js/motion.js", import.meta.url), "utf8");
check("pill FLIP scale", motion.includes("scale(${prev.w / pos.w}"));
check("will-change 없음", !css.includes("will-change") && !motion.includes("will-change"));

// 규칙 문서
check("UI_RULES 애니메이션 규칙", rules.includes("애니메이션은 transform·opacity만"));

finish();
