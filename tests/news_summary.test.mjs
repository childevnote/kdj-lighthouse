// 뉴스 수집 크론 워커 + 사이트 DB 읽기 + 모달 카드 검증
// 실행: node tests/news_summary.test.mjs
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import {
  collectNews, extractArticleText, extractiveSummary, summaryPrompt,
  summaryQualityOk,
} from "../scripts/news-cron/worker.js";

const { check, finish } = createChecker();

// 본문 추출: 스크립트·내비 제거, 문단만
{
  const html = `<html><head><meta property="og:description" content="요약 설명"></head><body>
    <nav><p>메뉴 항목이 길게 나열된 내비게이션 문단입니다 여기는 제외돼야 합니다</p></nav>
    <script>var x = "<p>스크립트 안 문단</p>";</script>
    <p>엔비디아 주가가 실적 발표 이후 5% 올랐습니다. 매출은 570억 달러로 시장 예상치를 웃돌았습니다.</p>
    <p>짧음</p>
    <p>젠슨 황 CEO는 "수요가 공급을 앞지르고 있다"고 말했습니다. 다음 분기 가이던스도 상향됐습니다.</p>
    <p>ⓒ 연합뉴스 무단전재 및 재배포 금지</p></body></html>`;
  const text = extractArticleText(html);
  check("본문 추출: 문단만, 내비·스크립트·저작권 제외",
    text.includes("570억 달러") && text.includes("젠슨 황") &&
    !text.includes("내비게이션") && !text.includes("스크립트 안") && !text.includes("무단전재"));
}

// 프롬프트: 과한 요약 금지 + 한국어만 + 형식 + 종목 관련성
{
  const p = summaryPrompt({ title: "제목", source: "한국경제", tag: "NVDA" }, "본문");
  check("프롬프트: 알짜배기 정리 지시",
    p.includes("과하게 짧게 요약하지는 말되") && p.includes("핵심 수치") &&
    p.includes("한국어 문장으로만") && p.includes("2~4개 문단") &&
    p.includes("## 핵심") && p.includes("## 정리") && p.includes("NVDA 보유자 관점"));
  const pp = summaryPrompt(
    { title: "화제 기사", source: "예시신문", tag: "1위 화제검색어", tab: "popular" }, "본문");
  check("프롬프트: 인기는 보유자 관점이 아니라 화제 이유",
    pp.includes("왜 화제가 됐고") && !pp.includes("보유자 관점"));
}

// 품질 게이트: 외국어 혼입·형식 누락 거부
{
  const good = "## 핵심\n" + "엔비디아 실적이 예상치를 웃돌았습니다. ".repeat(10)
    + "\n\n## 정리\n" + "매출 570억 달러를 기록했습니다. ".repeat(10);
  check("품질 게이트: 정상 정리본 통과", summaryQualityOk(good));
  check("품질 게이트: 외국어 혼입 거부",
    !summaryQualityOk(good + " 这是一个中文句子用于测试外国语混入情况说明"));
  check("품질 게이트: 형식 누락 거부", !summaryQualityOk("그냥 긴 문장입니다. ".repeat(30)));
}

// 수집: 새 기사만 AI 정리·저장, 중복 스킵, 7일 지난 것 삭제
{
  const sqlite = createTestDb();
  sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (1, 'news_stocks', ?)")
    .run(JSON.stringify([{ tag: "NVDA", query: "엔비디아", must: "엔비디아|NVIDIA" }]));
  const { default: _w, ...rest } = {};
  // D1 어댑터는 test_env의 env.DB 재사용
  const env = createEnv(sqlite);
  env.AI = {
    run: async (model, opts) => ({
      response: "## 핵심\n엔비디아 실적이 예상치를 웃돌았습니다.\n\n## 정리\n매출 570억 달러를 기록하며 시장 예상치를 크게 웃돌았습니다. 데이터센터 부문 매출이 전년 대비 60% 늘었고, 영업이익률도 55%를 넘겼습니다.\n\n젠슨 황 CEO는 수요가 공급을 앞지른다고 말했습니다.\n\n## 왜 중요한가\nNVDA 보유자에게 실적 모멘텀이 이어지는 신호입니다. 가이던스 상향은 다음 분기 기대를 높입니다.",
    }),
  };
  const rss = (items) => `<?xml version="1.0"?><rss><channel>${items}</channel></rss>`;
  const item = (title, link) =>
    `<item><title>${title}</title><link>${link}</link><description>설명 문장입니다. 자세한 내용은 본문에 있습니다.</description>` +
    `<pubDate>Sat, 19 Dec 2026 10:00:00 GMT</pubDate><News:Source>한국경제</News:Source></item>`;
  let trendOrder = ["가", "나"];
  const trendItem = (k) =>
    `<item><title>화제${k}</title><link>https://trends.google.com/trending?geo=KR</link>` +
    `<pubDate>Sat, 19 Dec 2026 10:00:00 GMT</pubDate>` +
    `<ht:news_item><ht:news_item_title>화제${k} 관련 기사</ht:news_item_title>` +
    `<ht:news_item_url>https://example.com/trend-${k === "가" ? "a" : "b"}</ht:news_item_url>` +
    `<ht:news_item_source>예시신문</ht:news_item_source>` +
    `<ht:news_item_snippet>화제${k} 설명 문장입니다.</ht:news_item_snippet></ht:news_item></item>`;
  const fetchFn = async (url) => {
    const u = decodeURIComponent(String(url));
    if (u.includes("trends.google.com"))
      return new Response(rss(trendOrder.map(trendItem).join("")), { status: 200 });
    if (u.includes("bing.com") && u.includes("엔비디아"))
      return new Response(rss(item("엔비디아 실적 서프라이즈", "https://example.com/a1")), { status: 200 });
    if (u.includes("bing.com") || u.includes("google.com") || u.includes("yna.co.kr")
        || u.includes("hani.co.kr") || u.includes("khan.co.kr") || u.includes("chosun.com")
        || u.includes("sbs.co.kr") || u.includes("hankyung.com") || u.includes("mk.co.kr"))
      return new Response(rss(""), { status: 200 });
    return new Response(
      `<html><body><p>엔비디아 매출은 570억 달러로 시장 예상치를 웃돌았습니다. 주가는 시간외 거래에서 5% 올랐습니다.</p>` +
      `<p>젠슨 황 CEO는 수요가 공급을 앞지르고 있다고 말했습니다.</p></body></html>`,
      { status: 200 });
  };
  // 8일 지난 옛 기사 미리 적재
  const { NEWS_DDL } = await import("../scripts/news-cron/worker.js");
  sqlite.exec(NEWS_DDL);
  sqlite.exec(`INSERT INTO news_items (tab,title,link,summary,collected_at)
    VALUES ('stocks','옛 기사','https://example.com/old','요약',datetime('now','-8 days'))`);

  const r1 = await collectNews(env, fetchFn);
  check("수집 1회: 새 기사 AI 정리 저장 (인기 2건 포함)",
    r1.stored === 3 && r1.ai === 3, JSON.stringify(r1));
  const rows = sqlite.prepare("SELECT * FROM news_items ORDER BY tab, rank").all();
  check("7일 지난 기사 삭제 + 정리본 저장",
    rows.length === 3 && rows.some((r) => r.title.includes("엔비디아")) &&
    rows.every((r) => r.summary.includes("## 핵심") && r.summary_kind.startsWith("ai:")));
  const pop = rows.filter((r) => r.tab === "popular");
  check("인기: 순위·태그·관련 기사로 저장",
    pop.length === 2 && pop[0].rank === 1 && pop[0].tag === "1위 화제가" &&
    pop[1].rank === 2 && pop[0].title === "화제가 관련 기사",
    JSON.stringify(pop));
  // 순위 뒤집어 재수집: 새 저장 없이 순위만 갱신
  trendOrder = ["나", "가"];
  const r2 = await collectNews(env, fetchFn);
  check("재수집: 중복 기사 스킵", r2.stored === 0 && r2.fresh === 0, JSON.stringify(r2));
  const pop2 = sqlite.prepare(
    "SELECT * FROM news_items WHERE tab = 'popular' ORDER BY rank").all();
  check("인기 재수집: 순위 갱신, 정리본 유지",
    pop2[0].title === "화제나 관련 기사" && pop2[0].tag === "1위 화제나" &&
    pop2[1].title === "화제가 관련 기사" &&
    pop2.every((r) => r.summary.includes("## 핵심")),
    JSON.stringify(pop2.map((r) => [r.rank, r.tag])));
}

// AI 실패 시 추출 폴백
{
  const out = extractiveSummary(
    { title: "제목", description: "핵심 설명 문장입니다." },
    "첫 문단 내용이 길게 이어집니다. 수치도 포함돼 있습니다.\n\n둘째 문단입니다.");
  check("추출 폴백 형식", out.kind === "extract" && out.summary.includes("## 핵심"));
}

// 사이트: DB 정리본 우선, 없으면 RSS 폴백 / 인기 탭도 DB 정리본(순위순)
{
  const payload = `v1.${Date.now() + 30 * 86400000}`;
  const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
  const cookie = `kdj_session=${payload}.${sig}`;
  const sqlite = createTestDb();
  const { NEWS_DDL } = await import("../scripts/news-cron/worker.js");
  sqlite.exec(NEWS_DDL);
  for (let i = 0; i < 4; i++) {
    sqlite.exec(`INSERT INTO news_items (tab,title,source,tag,link,summary,summary_kind,published_at)
      VALUES ('stocks','엔비디아 소식 ${i}','한국경제','NVDA','https://example.com/s${i}',
        '## 핵심\n정리본 ${i}','ai:test','2026-12-19T1${i}:00:00.000Z')`);
  }
  const env = createEnv(sqlite);
  const worker = (await import("../public/_worker.js?newsdb=1")).default;
  const res = await worker.fetch(new Request(HOST + "/api/news?tab=stocks", {
    headers: { cookie },
  }), env, {});
  const d = await res.json();
  check("사이트 DB 정리본 반환",
    res.status === 200 && d.items.length === 4 &&
    d.items[0].summary.includes("정리본") && d.items[0].tag === "NVDA",
    JSON.stringify(d).slice(0, 200));
  // 인기: 오래된 배치(2시간 전, 순위 다름)보다 최신 배치를 순위순으로
  for (let i = 0; i < 3; i++) {
    sqlite.exec(`INSERT INTO news_items (tab,title,source,tag,link,summary,summary_kind,published_at,collected_at,rank,batch)
      VALUES ('popular','옛 인기 ${i}','예시신문','${i + 1}위 옛검색어${i}','https://example.com/oldpop${i}',
        '## 핵심\n옛 정리본','ai:test','2026-12-19T10:00:00.000Z',datetime('now','-2 hours'),${i + 1},1)`);
    sqlite.exec(`INSERT INTO news_items (tab,title,source,tag,link,summary,summary_kind,published_at,rank,batch)
      VALUES ('popular','인기 기사 ${2 - i}','예시신문','${3 - i}위 검색어${2 - i}','https://example.com/pop${i}',
        '## 핵심\n인기 정리본 ${2 - i}','ai:test','2026-12-19T10:00:00.000Z',${3 - i},2)`);
  }
  const pres = await worker.fetch(new Request(HOST + "/api/news?tab=popular", {
    headers: { cookie },
  }), env, {});
  const pd = await pres.json();
  check("사이트 인기 DB 정리본 순위순 반환 (모달용 summary 포함)",
    pres.status === 200 && pd.items.length === 3 &&
    pd.items.map((i) => i.title).join(",") === "인기 기사 0,인기 기사 1,인기 기사 2" &&
    pd.items.every((i) => i.summary && i.summary.includes("인기 정리본")),
    JSON.stringify(pd).slice(0, 300));
}

// 프론트: 모달 카드 + 원문 보기, 정리본 없으면 기존 링크
{
  const home = readFileSync(new URL("../public/js/views/home.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  check("홈: 정리본 클릭 시 모달(openInfoModal 재사용)",
    home.includes("openInfoModal") && home.includes("data-news-idx") &&
    home.includes("원문 보기") && home.includes("newsSummaryHtml"));
  check("홈: 정리본 이스케이프", home.includes("esc(line)"));
  check("CSS: 정리본 본문 스타일", css.includes(".news-summary-p") && css.includes(".news-origin"));
  const cron = readFileSync(new URL("../scripts/news-cron/worker.js", import.meta.url), "utf8");
  check("크론: scheduled 핸들러 + 7일 보관 + 수집 상한",
    cron.includes("async scheduled") && cron.includes("RETENTION_DAYS = 7") &&
    cron.includes("MAX_SUMMARIZE_PER_RUN"));
}

// news-cron apiclick / trends URL 검증 (javascript: / 사설 IP 차단, audit_fixes 병합)
{
  const { parseRssItems, parseTrendsItems } = await import("../scripts/news-cron/worker.js");
  const rss = `<rss><channel>
    <item><title>JS</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent("javascript:alert(1)")}</link></item>
    <item><title>Priv</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent("http://127.0.0.1/secret")}</link></item>
    <item><title>Ok</title><link>https://www.bing.com/news/apiclick.aspx?url=${encodeURIComponent("https://example.com/news/1")}</link></item>
  </channel></rss>`;
  const items = parseRssItems(rss, { source: "test" });
  check("news-cron apiclick 비공개·비http URL 차단",
    items.length === 1 && items[0].link === "https://example.com/news/1", JSON.stringify(items));

  const trends = `<rss><channel><item><title>T</title><link>javascript:alert(1)</link><ht:news_item><ht:news_item_url>http://169.254.169.254/latest</ht:news_item_url><ht:news_item_title>X</ht:news_item_title></ht:news_item></item></channel></rss>`;
  const tItems = parseTrendsItems(trends);
  check("news-cron trends 비공개·비http URL 안전 폴백",
    tItems.length === 1 && tItems[0].link === "https://trends.google.com/trending?geo=KR", JSON.stringify(tItems));
}

finish();
