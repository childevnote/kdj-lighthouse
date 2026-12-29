// 블록 편집기 마크다운 파싱/왕복 + 슬래시 명령 필터 + BlockNote 변환기/스키마 검증
// 실행: node tests/editor.test.mjs
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { parseBlocks, joinBlocks, filterSlashCommands, SLASH_COMMANDS } from "../public/js/editor/parse.js";
import { mdToBlocks, blocksToMd, parseInline, serializeInline } from "../public/js/editor-bn/convert.js";
import { renderMarkdown, mdInline, nextMarker, parseTableMeta } from "../public/js/markdown.js";
import { embedSrc, blockAnchorId } from "../public/js/rich.js";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const norm = (s) => s.replace(/<p \/>/g, "").replace(/\n{3,}/g, "\n\n").trim();

const SAMPLE = `<callout>
## 주요 일정

<toggle heading="h3">
완료된 일정

- [x] 회의 준비
- [ ] 휴가 신청
  - [x] 중첩 항목
</toggle>
</callout>

## 본문

<columns>
<column ratio="62.5">
<tabs>
<tab>
개역개정

<toggle heading="h3">
4장

1 본문 첫 절

2 둘째 절
</toggle>
</tab>
<tab>
새한글

본문 내용
</tab>
</tabs>
</column>
<column ratio="37.5">
<callout>
키워드 메모
</callout>
</column>
</columns>

| 계좌 | 이름 |
|---|---|
| ISA | S&P500 |

> 인용구

---

\`\`\`
코드 블록
\`\`\`

[업무 메모](#note/253) 링크와 **굵게**`;

const blocks = parseBlocks(SAMPLE);
check("블록 파싱", blocks.length === 8, blocks.map((b) => b.type).join(","));
check("왕복 정규화 동일", norm(joinBlocks(blocks)) === norm(SAMPLE));

// 한 블록만 수정하면 나머지는 원문 유지
const edited = parseBlocks(SAMPLE);
const table = edited.find((b) => b.type === "table");
table.raw = table.raw.replace("S&P500", "토탈월드");
table.dirty = true;
const out = joinBlocks(edited);
check("부분 수정 반영", out.includes("토탈월드") && !out.includes("S&P500"));
check("나머지 구조 유지",
  out.includes('<column ratio="62.5">') && out.includes("[업무 메모](#note/253)")
  && out.includes("- [x] 회의 준비") && out.includes('<toggle heading="h3">'));

// 문단에 붙은 표도 표로 렌더링
const html = renderMarkdown("매수환율 대비\n| 종목 | 괴리율 |\n|---|---|\n| 채권ETF | -1.3% |");
check("문단 뒤 표 렌더링", html.includes("<table>") && !html.includes("|---"));

// 슬래시 명령
check("슬래시 /콜아웃", filterSlashCommands("콜").some((c) => c.key === "callout"));
check("슬래시 /h3", filterSlashCommands("h3").some((c) => c.key === "h3"));
check("슬래시 /제목", filterSlashCommands("제목").length === 7);
check("슬래시 빈 쿼리 전체", filterSlashCommands("").length === SLASH_COMMANDS.length);
for (const c of SLASH_COMMANDS.filter((c) => !c.action)) {
  const parsed = parseBlocks(c.template);
  check(`템플릿 파싱 ${c.key}`, parsed.length >= 1 && norm(joinBlocks(parsed)) === norm(c.template));
}

// 여러 줄 <todo> 블록
const TODO_SAMPLE = `- [ ] 개발 배포 관련 담당자 피드백
  <todo checked="true">
  소스 주석 관련, 안쓰는 코드 정리하기,
  </todo>


  <todo checked="false">
  오류라는 말 빼고 돌리기, 페이징 빼기,
  </todo>

  - [x] 버튼 등 화면 조정

피드백 <todo checked="true">인라인 항목</todo> 뒤 문장

<todo checked="true">
닫는 태그 없는 항목`;
const todoBlocks = parseBlocks(TODO_SAMPLE);
check("todo 블록 왕복 정규화 동일", norm(joinBlocks(todoBlocks)) === norm(TODO_SAMPLE),
  todoBlocks.map((b) => b.type).join(","));
const todoHtml = renderMarkdown(TODO_SAMPLE);
check("todo 태그 노출 없음(읽기)", !todoHtml.includes("&lt;todo") && !todoHtml.includes("<todo"));
check("todo 체크박스 렌더링", (todoHtml.match(/type="checkbox"/g) || []).length >= 3, todoHtml);
check("인라인 todo 체크 표시", todoHtml.includes("☑ 인라인 항목"));

// quote / h3 태그 / 스키마 덤프 노출 방지
const tagHtml = renderMarkdown(`<quote>\n인용 내용\n</quote>\n\n<h3>\n해야되는거\n</h3>\n\n<parent-data-source-schema url="collection://x">\nCREATE TABLE secret\n</parent-data-source-schema>`);
check("quote 렌더링", tagHtml.includes("md-quote") && !tagHtml.includes("&lt;quote"));
check("h3 태그 렌더링", tagHtml.includes("해야되는거") && !tagHtml.includes("&lt;h3"));
check("스키마 덤프 숨김", !tagHtml.includes("CREATE TABLE"));
const quoteBlocks = parseBlocks("<quote>\n인용 내용\n</quote>");
check("quote 편집기 파싱", quoteBlocks.length === 1 && quoteBlocks[0].type === "custom" && quoteBlocks[0].tag === "quote");
check("quote 왕복", norm(joinBlocks(quoteBlocks)) === norm("<quote>\n인용 내용\n</quote>"));

// 노션 패리티: 색상 span / 토글 제목 / 콜아웃 아이콘 / 북마크 / 목차 / 수식 / 컬럼
const colorHtml = renderMarkdown('<span style="color:#d44c47">빨강</span> <span style="background-color:#fbf3db">노랑배경</span> <span style="position:fixed">차단</span>');
check("텍스트 색상 렌더링", colorHtml.includes("color:#d44c47"));
check("배경 색상 렌더링", colorHtml.includes("background-color:#fbf3db"));
check("위험 style 차단", !colorHtml.includes("position:fixed"));
check("토글 제목 크기", renderMarkdown('<toggle heading="h2">\n제목\n\n내용\n</toggle>').includes("md-toggle-h2"));
check("콜아웃 아이콘 없음(속성 있어도)", !renderMarkdown('<callout icon="⚠️">\n주의\n</callout>').includes("⚠️") &&
  !renderMarkdown('<callout icon="⚠️">\n주의\n</callout>').includes("md-callout-icon"));
check("콜아웃 기본 전구 없음", !renderMarkdown('<callout>\n주의\n</callout>').includes("💡"));
check("북마크 카드", renderMarkdown('<bookmark url="https://example.com/a" title="예시" />').includes("md-bookmark"));
check("목차 자동 생성", renderMarkdown("# 하나\n\n<toc />\n\n## 둘").includes("md-toc-item"));
check("수식 블록", renderMarkdown("$$\nE=mc^2\n$$").includes("md-math"));
check("컬럼 flex", renderMarkdown("<columns>\n<column ratio=\"62.5\">\n왼쪽\n</column>\n<column ratio=\"37.5\">\n오른쪽\n</column>\n</columns>").includes("md-columns"));
check("빈 줄 아티팩트(<br>·<empty-block/>) 노출 없음",
  !renderMarkdown("<callout>\n\t<br>\n</callout>\n\n<empty-block/>\n\n본문").includes("&lt;br&gt;")
  && !renderMarkdown("<empty-block/>\n\n본문").includes("empty-block")
  && parseBlocks("<callout>\n\t<br>\n</callout>\n\n<empty-block/>").every((b) => !(b.children || []).length));
check("컬럼 경계 드래그 핸들",
  readFileSync(new URL("../public/js/editor-bn/schema.jsx", import.meta.url), "utf8").includes("kdj-col-resizer")
  && readFileSync(new URL("../public/styles/editor.css", import.meta.url), "utf8").includes(".kdj-col-resizer"));
check("슬래시 신규 블록", ["columns2","bookmark","toc","math","toggle-h1"].every((k) => SLASH_COMMANDS.some((c) => c.key === k)));

check("유튜브 임베드", renderMarkdown('<embed url="https://www.youtube.com/watch?v=abcdefghijk" />').includes("youtube-nocookie.com/embed/abcdefghijk"));
check("슬래시 액션 삭제", filterSlashCommands("삭제").some((c) => c.action === "delete"));
check("슬래시 색상", filterSlashCommands("빨강").some((c) => c.action === "color"));

// ---- 패리티 2차 ----
const tableMetaSample = '<!-- table:{"headerRow":false,"headerCol":true,"cells":{"0,1":{"bg":"#ffe9e9","colspan":2},"0,2":{"hidden":true}}} -->\n| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 |';
const tmHtml = renderMarkdown(tableMetaSample);
check("표 헤더 행 끄기+헤더 열", !tmHtml.includes("<thead>") && tmHtml.includes('<th data-r="1" data-c="0"'));
check("표 셀 색상+병합", tmHtml.includes("background-color:#ffe9e9") && tmHtml.includes('colspan="2"'));
check("표 메타 왕복", norm(joinBlocks(parseBlocks(tableMetaSample))) === norm(tableMetaSample));
check("표 메타 파싱", parseTableMeta('<!-- table:{"headerCol":true} -->').headerCol === true);

const imgHtml = renderMarkdown('<image src="/api/files/1" width="50%" align="right" caption="설명" />');
check("이미지 크기·정렬·캡션", imgHtml.includes("width:50%") && imgHtml.includes("md-align-right") && imgHtml.includes("<figcaption>설명</figcaption>"));
check("이미지 블록 왕복", norm(joinBlocks(parseBlocks('<image src="/api/files/1" width="50%" />'))) === '<image src="/api/files/1" width="50%" />');
check("PDF 인라인 뷰어", renderMarkdown('<pdf src="/api/files/2" title="문서" />').includes('<iframe src="/api/files/2"'));
check("오디오 재생", renderMarkdown('<audio src="/api/files/3" controls></audio>').includes("<audio"));
check("날짜 멘션 칩", renderMarkdown("오늘은 <date start=\"2026-12-20\"/>").includes('md-date-mention" data-date="2026-12-20"'));
check("페이지 링크", renderMarkdown("[메모](#note/12)").includes('data-note-link="12"'));
check("수식 data-tex", renderMarkdown("$$\nx^2\n$$").includes('data-tex="x^2"'));
check("인라인 수식 data-tex", renderMarkdown("값 $a+b$ 끝").includes('md-math-inline" data-tex="a+b"'));
check("Mermaid 블록", renderMarkdown("```mermaid\nflowchart TD\n A-->B\n```").includes("md-mermaid"));
check("a. 목록", renderMarkdown("a. 하나\nb. 둘").includes('data-marker="b."'));
check("i. 목록", renderMarkdown("i. 하나\nii. 둘").includes('data-marker="ii."'));
check("마커 증가", nextMarker("b.") === "c." && nextMarker("ii.") === "iii." && nextMarker("9)") === "10)");
check("동기화 블록 렌더", renderMarkdown('<sync-block id="sync-1">\n공통 내용\n</sync-block>').includes('data-sync-id="sync-1"'));
check("동기화 블록 왕복", norm(joinBlocks(parseBlocks('<sync-block id="sync-1">\n공통 내용\n</sync-block>'))) === '<sync-block id="sync-1">\n공통 내용\n</sync-block>');
check("템플릿 버튼 렌더", renderMarkdown('<template-button label="양식">\n내용\n</template-button>').includes("md-template-btn"));
check("4·5열 슬래시", ["columns4", "columns5", "sync-block", "template-button", "mermaid", "alpha-list", "roman-list"]
  .every((k) => SLASH_COMMANDS.some((c) => c.key === k)));
check("블록 앵커 안정성", blockAnchorId("같은 제목") === blockAnchorId("같은 제목")
  && blockAnchorId("같은 제목", 1) !== blockAnchorId("같은 제목", 0));

// 임베드 허용 목록
check("임베드 X", embedSrc("https://x.com/a/status/123") === "https://platform.twitter.com/embed/Tweet.html?id=123");
check("임베드 인스타", embedSrc("https://www.instagram.com/p/ABC/") === "https://www.instagram.com/p/ABC/embed/");
check("임베드 지도", (embedSrc("https://www.google.com/maps?q=서울") || "").includes("output=embed"));
check("임베드 피그마", (embedSrc("https://www.figma.com/file/abc") || "").startsWith("https://www.figma.com/embed"));
check("임베드 코드펜", embedSrc("https://codepen.io/user/pen/AbC") === "https://codepen.io/user/embed/AbC?default-tab=result");
check("임베드 스포티파이", embedSrc("https://open.spotify.com/track/abc") === "https://open.spotify.com/embed/track/abc");
check("임의 URL 임베드 차단", embedSrc("https://evil.example/embed") === null
  && renderMarkdown("https://evil.example/embed").includes("md-bookmark"));
check("URL 문단 임베드", renderMarkdown("https://open.spotify.com/track/abc").includes("open.spotify.com/embed/track/abc"));

// 인라인 코드 스팬 보호
check("인라인 코드 안 HTML 태그 보존",
  mdInline("`<div>hello</div>`") === "<code>&lt;div&gt;hello&lt;/div&gt;</code>",
  mdInline("`<div>hello</div>`"));
check("인라인 코드 안 $ 변수 수식 오인 방지",
  mdInline("`echo $HOME and $USER`") === "<code>echo $HOME and $USER</code>",
  mdInline("`echo $HOME and $USER`"));
check("인라인 코드 안 강조·취소선·링크 보존",
  mdInline("`a * b * c` `**bold**` `__init__` `~~del~~` `[a](https://x.test)`")
    === "<code>a * b * c</code> <code>**bold**</code> <code>__init__</code> <code>~~del~~</code> <code>[a](https://x.test)</code>",
  mdInline("`a * b * c` `**bold**` `__init__` `~~del~~` `[a](https://x.test)`"));
check("인라인 코드 안 span 태그 리터럴 보존",
  mdInline('`<span style="color:#ff0000">hi</span>`')
    === "<code>&lt;span style=&quot;color:#ff0000&quot;&gt;hi&lt;/span&gt;</code>",
  mdInline('`<span style="color:#ff0000">hi</span>`'));
check("색상 span으로 감싼 인라인 코드 유지",
  mdInline('<span style="color:#d44c47">`foo`</span>')
    === '<span style="color:#d44c47"><code>foo</code></span>',
  mdInline('<span style="color:#d44c47">`foo`</span>'));
check("HTML <code> 태그 안 수식 오인 방지",
  mdInline("<code>$a+$b</code>") === "<code>$a+$b</code>",
  mdInline("<code>$a+$b</code>"));
check("코드 밖 마크다운·수식은 정상 동작",
  mdInline("`<div>` **굵게** $a+b$")
    === '<code>&lt;div&gt;</code> <strong>굵게</strong> <span class="md-math-inline" data-tex="a+b">a+b</span>',
  mdInline("`<div>` **굵게** $a+b$"));

// mdInline 인라인 수식 보호 + URL 특수문자/태그 파싱
{
  const mathHtml = mdInline("$a * b * c$ 그리고 $x__1__$ **굵게**");
  check("인라인 수식 안 * 가 <em>으로 깨지지 않음",
    mathHtml.includes('data-tex="a * b * c">a * b * c</span>') && !mathHtml.includes("<em>"), mathHtml);
  check("인라인 수식 안 __ 가 <strong>으로 깨지지 않고 밖의 **굵게**만 강조",
    mathHtml.includes('data-tex="x__1__">x__1__</span>') && mathHtml.includes("<strong>굵게</strong>"), mathHtml);

  const md = '[링크](https://example.com/a__b*c*$x$) <date start="2026-12-23"/> <todo checked="true">할일</todo> <video src="/api/files/1" controls></video>';
  const html2 = renderMarkdown(md);
  check("mdInline URL 특수문자 보존",
    html2.includes('href="https://example.com/a__b*c*$x$"'), html2);
  check("mdInline date/todo/video 태그 렌더링",
    html2.includes("md-date-mention") && html2.includes("☑ 할일") && html2.includes('<video src="/api/files/1"'), html2);
}

// BlockNote 0.59 변환기 무손실 왕복 + 직렬화 재왕복 검증 (전 커스텀 블록)
{
  const BN_SAMPLES = [
    ["callout+toggle+nested", `<callout>\n## 주요 일정\n\n<toggle heading="h3">\n완료된 일정\n\n- [x] 회의 준비\n- [ ] 휴가 신청\n  - [x] 중첩 항목\n</toggle>\n</callout>`],
    ["columns+tabs", `<columns>\n<column ratio="62.5">\n<tabs>\n<tab>\n개역개정\n\n본문 내용\n</tab>\n<tab>\n새한글\n\n새 본문\n</tab>\n</tabs>\n</column>\n<column ratio="37.5">\n<callout>\n키워드 메모\n</callout>\n</column>\n</columns>`],
    ["table meta+merge+color", tableMetaSample],
    ["math+mermaid", `$$\nE = mc^2\n$$\n\n\`\`\`mermaid\nflowchart TD\n  A-->B\n\`\`\``],
    ["sync+template", `<sync-block id="s1">\n공통 내용\n</sync-block>\n\n<template-button label="양식">\n내용\n</template-button>`],
    ["media+bookmark+embed+toc", `<image src="/api/files/1" width="50%" align="right" caption="설명" />\n\n<video src="/api/files/2" controls></video>\n\n<audio src="/api/files/3" controls></audio>\n\n<pdf src="/api/files/4" title="문서" />\n\n<bookmark url="https://example.com" title="예시" />\n\n<embed url="https://www.youtube.com/watch?v=abcdefghijk" />\n\n<toc />`],
    ["inline+code protect", `일반 \`echo $HOME *a* __b__\` **굵게** *기울임* ~~취소~~ <u>밑줄</u> <span style="color:#d44c47">빨강</span> <date start="2026-12-27"/> $x^2+1$ [메모](#note/12)`],
  ];
  for (const [name, sample] of BN_SAMPLES) {
    const { blocks: bnBlocks, rawMap } = mdToBlocks(sample);
    check(`BlockNote 무손실 왕복(${name})`, norm(blocksToMd(bnBlocks, rawMap)) === norm(sample));
    const dirty1 = blocksToMd(bnBlocks, null);
    const { blocks: bn2 } = mdToBlocks(dirty1);
    const dirty2 = blocksToMd(bn2, null);
    check(`BlockNote 수정 재직렬화 일관성(${name})`, norm(dirty1) === norm(dirty2), dirty1);
  }

  // 부분 수정: 1블록만 바꾸고 나머지는 원문 그대로
  const { blocks: partBlocks, rawMap: partMap } = mdToBlocks(SAMPLE);
  partBlocks[0] = { ...partBlocks[0], props: { bg: "#fbf3db" } };
  const partOut = blocksToMd(partBlocks, partMap);
  check("BlockNote 부분 수정 반영·타 블록 원문 보존",
    partOut.includes('<callout color="#fbf3db">') && partOut.includes('<column ratio="62.5">'));

  // 안전하지 않은 링크 직렬화 차단
  check("BlockNote 위험 프로토콜 링크 차단",
    !serializeInline([{ type: "link", href: "javascript:alert(1)", content: [{ type: "text", text: "클릭", styles: {} }] }]).includes("javascript:"));
  check("BlockNote 인라인 parseInline 코드·날짜·수식 보존",
    parseInline("`a*b` <date start=\"2026-12-27\"/> $x+1$").map((x) => x.type).join(",") === "text,text,dateMention,text,inlineMath");
}

// BlockNote 0.59 스키마 실제 런타임 생성 검증 (전 28종 블록 + 4종 인라인)
{
  const res = await build({
    stdin: {
      contents: `
        import { buildKdjSchema, createEditorCallbacks } from "./public/js/editor-bn/schema.jsx";
        const s = buildKdjSchema(createEditorCallbacks());
        export const blockNames = Object.keys(s.blockSpecs);
        export const inlineNames = Object.keys(s.inlineContentSpecs);
      `,
      resolveDir: new URL("..", import.meta.url).pathname,
      loader: "jsx",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    write: false,
    external: ["node:*"],
  });
  const mod = await import("data:text/javascript;base64," + Buffer.from(res.outputFiles[0].text).toString("base64"));
  const requiredBlocks = ["callout", "columns", "column", "tabs", "tab", "syncBlock", "templateButton",
    "math", "mermaid", "bookmark", "embed", "pdf", "toc", "kdjRaw", "table", "heading", "image", "video", "audio", "file"];
  check("BlockNote 스키마 전 커스텀 블록 등록",
    requiredBlocks.every((k) => mod.blockNames.includes(k)), mod.blockNames.join(","));
  check("BlockNote 스키마 인라인 멘션·수식 등록",
    mod.inlineNames.includes("dateMention") && mod.inlineNames.includes("inlineMath"), mod.inlineNames.join(","));
}

// notes.js 수명 관리 확인
const notesSrc = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
check("notes.js에서 이탈·전환 시 destroyActiveEditor 호출",
  notesSrc.includes("function destroyActiveEditor()") &&
  (notesSrc.match(/destroyActiveEditor\(\)/g) || []).length >= 7);

finish();
