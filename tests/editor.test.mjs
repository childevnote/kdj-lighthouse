// 블록 편집기 파싱/왕복 + 슬래시 명령 필터 검증
// 실행: node tests/editor.test.mjs
import { readFileSync } from "node:fs";
import { parseBlocks, joinBlocks, filterSlashCommands, SLASH_COMMANDS, createBlockEditor } from "../public/js/editor.js";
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

// 여러 줄 <todo> 블록 (업무 일지 실제 형태) — 편집기/읽기 모두 태그 노출 없어야 함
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

// 인라인 코드 스팬 보호: 태그·수식·마크다운 기호가 코드 안에서 손상되지 않아야 함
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

// 편집기 전역 리스너 누수 방지: createBlockEditor의 모든 document/window 리스너가 destroy()로 일괄 해제
{
  const activeGlobal = new Set();
  const makeTarget = (name) => ({
    addEventListener(type, fn, opts) {
      const entry = { name, type, fn };
      activeGlobal.add(entry);
      const sig = typeof opts === "object" ? opts?.signal : null;
      if (sig) {
        if (sig.aborted) activeGlobal.delete(entry);
        else sig.addEventListener("abort", () => activeGlobal.delete(entry), { once: true });
      }
    },
    removeEventListener(type, fn) {
      for (const e of activeGlobal) if (e.name === name && e.type === type && e.fn === fn) activeGlobal.delete(e);
    },
  });
  const makeEl = () => {
    const el = {
      dataset: {}, style: {}, isConnected: true, innerHTML: "", children: [],
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      addEventListener() {}, removeEventListener() {},
      querySelector(sel) { return sel.includes("blk-") ? makeEl() : null; },
      querySelectorAll() { return []; },
      appendChild() {}, remove() {}, setAttribute() {}, contains() { return false; },
    };
    return el;
  };
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  globalThis.window = {
    ...makeTarget("window"),
    matchMedia: () => ({ matches: false }),
    getSelection: () => null,
    requestAnimationFrame: () => 0,
  };
  globalThis.document = {
    ...makeTarget("document"),
    body: makeEl(),
    activeElement: null,
    createElement: () => makeEl(),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  try {
    const ed1 = createBlockEditor(makeEl(), "첫 번째 노트");
    const countAfter1 = activeGlobal.size;
    check("편집기 마운트 시 전역 리스너 등록", countAfter1 >= 15, `count=${countAfter1}`);
    check("destroy() 메서드 제공", typeof ed1.destroy === "function");
    ed1.destroy();
    check("destroy() 호출 후 전역 리스너 0개", activeGlobal.size === 0, `remain=${activeGlobal.size}`);
    const ed2 = createBlockEditor(makeEl(), "두 번째 노트");
    ed2.destroy();
    check("반복 마운트/해제 후에도 전역 리스너 0개", activeGlobal.size === 0, `remain=${activeGlobal.size}`);
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
  const notesSrc = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
  check("notes.js에서 이탈·전환 시 destroyActiveEditor 호출",
    notesSrc.includes("function destroyActiveEditor()") &&
    (notesSrc.match(/destroyActiveEditor\(\)/g) || []).length >= 7);
}

// mdInline 인라인 수식 보호 + URL 특수문자/태그 파싱 (p0_fixes·audit_fixes 병합)
{
  const mathHtml = mdInline("$a * b * c$ 그리고 $x__1__$ **굵게**");
  check("인라인 수식 안 * 가 <em>으로 깨지지 않음",
    mathHtml.includes('data-tex="a * b * c">a * b * c</span>') && !mathHtml.includes("<em>"), mathHtml);
  check("인라인 수식 안 __ 가 <strong>으로 깨지지 않고 밖의 **굵게**만 강조",
    mathHtml.includes('data-tex="x__1__">x__1__</span>') && mathHtml.includes("<strong>굵게</strong>"), mathHtml);

  const md = '[링크](https://example.com/a__b*c*$x$) <date start="2026-12-23"/> <todo checked="true">할일</todo> <video src="/api/files/1" controls></video>';
  const html = renderMarkdown(md);
  check("mdInline URL 특수문자 보존",
    html.includes('href="https://example.com/a__b*c*$x$"'), html);
  check("mdInline date/todo/video 태그 렌더링",
    html.includes("md-date-mention") && html.includes("☑ 할일") && html.includes('<video src="/api/files/1"'), html);
}

// 블록 편집 시 markDirty 누락(ReferenceError) 회귀 방지: input/blur 후 onChange·isDirty·getBody 반영 검증
{
  const makeNode = (tag = "div", attrs = {}) => {
    const listeners = new Map();
    let _html = "";
    const classSet = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      dataset: { ...attrs },
      style: {},
      isConnected: true,
      parentElement: null,
      children: [],
      childNodes: [],
      attributes: {},
      get className() { return [...classSet].join(" "); },
      set className(v) {
        classSet.clear();
        for (const c of String(v || "").split(/\s+/).filter(Boolean)) classSet.add(c);
      },
      classList: {
        add(...cs) { cs.forEach((c) => classSet.add(c)); },
        remove(...cs) { cs.forEach((c) => classSet.delete(c)); },
        toggle(c, f) { const on = f === undefined ? !classSet.has(c) : !!f; on ? classSet.add(c) : classSet.delete(c); },
        contains(c) { return classSet.has(c); },
      },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === "class") node.className = v;
      },
      getAttribute(k) { return this.attributes[k] ?? null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (arr) listeners.set(type, arr.filter((f) => f !== fn));
      },
      dispatch(type) {
        for (const fn of (listeners.get(type) || [])) fn({ target: node, preventDefault() {}, stopPropagation() {} });
      },
      appendChild(child) {
        child.parentElement = node;
        node.children.push(child);
        node.childNodes.push(child);
        return child;
      },
      remove() {},
      contains() { return false; },
      get innerHTML() { return _html; },
      set innerHTML(v) {
        _html = String(v || "");
        node.children = [];
        node.childNodes = [];
        // 테스트 대상 블록 구조만 최소 파싱 (blk-add, blk-handle, blk-main, blk-children, contenteditable)
        if (_html.includes('class="blk-main"')) {
          const addBtn = makeNode("button"); addBtn.classList.add("blk-add");
          const handle = makeNode("button"); handle.classList.add("blk-handle");
          const main = makeNode("div"); main.classList.add("blk-main");
          main.innerHTML = _html.slice(_html.indexOf('<div class="blk-main">') + '<div class="blk-main">'.length);
          node.appendChild(addBtn);
          node.appendChild(handle);
          node.appendChild(main);
        } else if (_html.includes('class="md-callout"')) {
          const box = makeNode("div");
          box.classList.add("blk-children");
          node.appendChild(box);
        } else if (_html.includes('class="md-p blk-editable"') || _html.includes('contenteditable="')) {
          const ed = makeNode("p");
          ed.classList.add("blk-editable");
          ed.attributes.contenteditable = "true";
          const m = _html.match(/>([^<]*)<\/(?:p|h[1-6]|blockquote)>/);
          const txt = m ? m[1] : "";
          ed.childNodes = txt ? [{ nodeType: 3, textContent: txt }] : [];
          node.appendChild(ed);
        }
      },
      get textContent() { return node.childNodes.map((c) => c.textContent ?? "").join(""); },
      set textContent(v) { node.childNodes = v ? [{ nodeType: 3, textContent: String(v) }] : []; },
      querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const match = (el) => {
          if (sel === ".blk") return el.classList.contains("blk");
          if (sel === ".blk-add") return el.classList.contains("blk-add");
          if (sel === ".blk-handle") return el.classList.contains("blk-handle");
          if (sel === ".blk-main") return el.classList.contains("blk-main");
          if (sel === ".blk-children") return el.classList.contains("blk-children");
          if (sel === "[contenteditable]") return el.attributes.contenteditable !== undefined;
          return false;
        };
        const walk = (el) => {
          for (const ch of el.children) {
            if (match(ch)) out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
    };
    return node;
  };
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  globalThis.window = {
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false }),
    getSelection: () => ({ rangeCount: 0 }),
    requestAnimationFrame: () => 0,
  };
  globalThis.document = {
    body: makeNode("body"),
    activeElement: null,
    addEventListener() {}, removeEventListener() {},
    createElement: (tag) => makeNode(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  try {
    // 1) 일반 문단 편집
    let changes = 0;
    const c1 = makeNode("div");
    const ed1 = createBlockEditor(c1, "원본 본문", { onChange: () => { changes++; } });
    const editEl1 = c1.querySelector("[contenteditable]");
    check("편집기 문단 editable 생성", !!editEl1);
    editEl1.textContent = "수정한 본문";
    let err1 = null;
    try { editEl1.dispatch("input"); editEl1.dispatch("blur"); } catch (e) { err1 = e; }
    check("문단 input/blur 예외 없음(markDirty 동작)", err1 === null, String(err1));
    check("문단 편집 시 onChange 호출·isDirty true", changes >= 1 && ed1.isDirty(), `changes=${changes},dirty=${ed1.isDirty()}`);
    check("문단 편집 후 getBody()가 수정 본문 반환", ed1.getBody() === "수정한 본문", JSON.stringify(ed1.getBody()));
    ed1.destroy();

    // 2) 콜아웃(커스텀 래퍼) 내부 문단 편집 — markDirty 미호출 시 래퍼가 옛 raw를 반환하는 회귀 방지
    let changes2 = 0;
    const c2 = makeNode("div");
    const ed2 = createBlockEditor(c2, "<callout>\n콜아웃 원본\n</callout>", { onChange: () => { changes2++; } });
    const editEl2 = c2.querySelector("[contenteditable]");
    check("콜아웃 내부 문단 editable 생성", !!editEl2);
    editEl2.textContent = "콜아웃 수정됨";
    let err2 = null;
    try { editEl2.dispatch("input"); editEl2.dispatch("blur"); } catch (e) { err2 = e; }
    check("콜아웃 내부 input/blur 예외 없음", err2 === null, String(err2));
    check("콜아웃 내부 편집 후 getBody() 반영",
      changes2 >= 1 && ed2.getBody().includes("콜아웃 수정됨") && !ed2.getBody().includes("콜아웃 원본"),
      JSON.stringify(ed2.getBody()));
    ed2.destroy();
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
}

finish();
