// 일정 분류 색상: 교회=주황(데이트 분홍과 구분), 여행=보라(회사 파랑과 구분)
// 구독(orange)·가족/마라톤/기록(purple)과 겹치지 않게 별도 명도 키 사용
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const cal = readFileSync(new URL("../public/js/views/calendar.js", import.meta.url), "utf8");
const core = readFileSync(new URL("../public/js/core.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");

check("데이트 분홍 유지", cal.includes('"데이트": "pink"'));
check("교회 주황(orange-deep)", cal.includes('"교회": "orange-deep"'));
check("회사 파랑 유지", cal.includes('"회사": "blue"'));
check("여행 보라(violet)", cal.includes('"여행": "violet"'));
check("구독 기존 orange 유지", cal.includes('"구독": "orange"'));
check("가족 purple 유지, 마라톤·기록은 구분 색상",
  cal.includes('"가족": "purple"') && cal.includes('"마라톤": "indigo"') && cal.includes('"기록": "lavender"'));
check("할일·약속 색상 구분", cal.includes('"약속": "yellow"') && cal.includes('"할일": "amber"'));
{
  const map = cal.match(/const CATEGORY_NOTION_COLOR = \{([\s\S]*?)\};/)[1];
  const pairs = [...map.matchAll(/"([^"]+)": "([a-z-]+)"/g)].map((m) => [m[1], m[2]]);
  const seen = new Map(); const dups = [];
  for (const [cat, color] of pairs) {
    if (seen.has(color)) dups.push(`${seen.get(color)}/${cat}:${color}`);
    seen.set(color, cat);
  }
  check("분류 색상 중복 없음 (" + pairs.length + "개)", dups.length === 0, dups.join(", "));
  for (const [, color] of pairs) {
    check(`tag-${color} 칩·뱃지·다크·FG 존재`,
      css.includes(`.cal-chip.tag-${color}`) && css.includes(`html.dark .cal-chip.tag-${color}`) &&
      core.includes(`${color}:`) || core.includes(`"${color}":`));
  }
}
check("도넛·바용 FG 색상 존재",
  core.includes('"orange-deep": "#e8590c"') && core.includes('violet: "#7c3aed"'));
for (const cls of ["tag-orange-deep", "tag-violet"]) {
  check(`${cls} 칩·뱃지·다크 스타일 존재`,
    css.includes(`.cal-chip.${cls}`) && css.includes(`.${cls} `) &&
    css.includes(`html.dark .cal-chip.${cls}`) && css.includes(`html.dark .${cls}`));
}
finish();
