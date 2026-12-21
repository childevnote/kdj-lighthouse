// BlockNote 변환 왕복 검증: 안 건드린 블록은 원문 그대로, 수정 블록만 직렬화
import { mdToBlocks, blocksToMd } from "../public/js/blocknote-convert.js";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const norm = (s) => s.replace(/\n{3,}/g, "\n\n").trim();

const SAMPLE = `## 제목

문단 **굵게** [링크](https://example.com)

- [x] 완료
- [ ] 미완
  - 중첩

<callout>
콜아웃 내용
</callout>

| a | b |
| --- | --- |
| 1 | 2 |

\`\`\`js
code();
\`\`\`

---

> 인용

<columns>
<column ratio="50">
왼쪽
</column>
<column ratio="50">
오른쪽
</column>
</columns>

<toggle heading="h3">
### 토글 제목

- [x] 안쪽
</toggle>`;

const { blocks, rawMap } = mdToBlocks(SAMPLE);
check("블록 타입 변환", blocks.map((b) => b.type).join(",")
  === "heading,paragraph,checkListItem,checkListItem,callout,table,codeBlock,divider,quote,kdjRaw,heading");
check("왕복 무손실", norm(blocksToMd(blocks, rawMap)) === norm(SAMPLE));

// 한 블록만 수정하면 그 블록만 직렬화되고 나머지는 원문 유지
blocks[1].content = [{ type: "text", text: "수정됨", styles: { bold: true } }];
const edited = blocksToMd(blocks, rawMap);
check("수정 블록 직렬화", edited.includes("**수정됨**"));
check("미수정 블록 원문 유지", edited.includes('<column ratio="50">') && edited.includes("| --- | --- |"));

// 새 블록 직렬화
const fresh = blocksToMd([
  { id: "x1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "새 제목", styles: {} }], children: [] },
  { id: "x2", type: "checkListItem", props: { checked: true }, content: [{ type: "text", text: "할 일", styles: {} }], children: [] },
  { id: "x3", type: "callout", props: {}, content: [], children: [
    { id: "x4", type: "paragraph", props: {}, content: [{ type: "text", text: "안쪽", styles: {} }], children: [] }] },
], new Map());
check("새 블록 직렬화", fresh === "## 새 제목\n\n- [x] 할 일\n\n<callout>\n안쪽\n</callout>");

// 빈 본문
const empty = mdToBlocks("");
check("빈 본문 문단 1개", empty.blocks.length === 1 && empty.blocks[0].type === "paragraph");

finish();
