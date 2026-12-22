// 규칙 충돌 정리(2026-12-22) 회귀 검증: 자체 편집기·달 이름·아이콘 워커 내장
import { readFileSync, existsSync } from "node:fs";
let fails = 0;
const check = (name, ok) => { console.log(`${ok ? "PASS" : "FAIL"} ${name}`); if (!ok) fails++; };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const rules = read("UI_RULES.md");
const audit = read("OPTIMIZATION_AUDIT.md");
const css = read("public/style.css");
const routes = JSON.parse(read("public/_routes.json"));

check("Tiptap 잔존 파일 없음",
  !existsSync(new URL("../public/vendor/tiptap.js", import.meta.url)) &&
  !existsSync(new URL("../public/js/tiptap-convert.js", import.meta.url)) &&
  !existsSync(new URL("../editor-src", import.meta.url)));
check("BlockNote CSS 잔존 없음", !css.includes("blocknote-host"));
check("UI_RULES 자체 편집기 현행", rules.includes("노트 편집기는 자체 편집기") && !rules.includes("노트 편집기는 BlockNote"));
check("달 위상 이름 표시 유지", rules.includes("위상 이름은 아이콘 옆에 작게 표시한다"));
check("아이콘 워커 내장 현행", rules.includes("워커에 base64로 내장해 직접 서빙") &&
  !(routes.exclude || []).some((p) => /favicon|apple-touch|icon-|logo/.test(p)));
check("최적화 보고서 아이콘 정적 서빙 폐기 표시", audit.includes("폐기됨 (2026-12-22 현행화)"));
check("최적화 보고서 P7 해결 표시", audit.includes("해결됨 (2026-12-22)"));
if (fails) process.exit(1);
console.log("rules_consistency: all passed");
