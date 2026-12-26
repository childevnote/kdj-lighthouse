// 홈 뉴스 카드 API(/api/news) + 남은 돈 카드 + 캘린더 칩 가독성 검증
// 실행: node tests/news.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;

const realFetch = globalThis.fetch;
let fetchCalls = [];
function mockFetch(handler) {
  fetchCalls = [];
  globalThis.fetch = async (url, opts) => {
    fetchCalls.push(String(url));
    return handler(String(url), opts);
  };
}
const xmlRes = (xml, status = 200) =>
  new Response(xml, { status, headers: { "content-type": "application/xml" } });

async function freshWorker(tag) {
  const sqlite = createTestDb();
  sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (1, 'news_stocks', ?)")
    .run(JSON.stringify([
      { tag: "NVDA", query: "엔비디아", must: "엔비디아|NVIDIA", ticker: "NVDA" },
      { tag: "BRK.B", query: "버크셔", interval: 8, must: "버크셔|버핏", ticker: "BRK-B" },
      { tag: "COHR", query: "코히어런트", interval: 8, must: "코히어런트|COHR", ticker: "COHR" },
      { tag: "SCHD", query: "SCHD 배당", interval: 8, must: "SCHD", ticker: "SCHD" },
      { tag: "삼성전자", query: "삼성전자", must: "삼성전자", ticker: "005930.KS" },
    ]));
  const env = createEnv(sqlite);
  const worker = (await import(`../public/_worker.js?news=${tag}`)).default;
  const call = async (method, path, { session = true, token = false } = {}) => {
    const res = await worker.fetch(new Request(HOST + path, {
      method,
      headers: {
        ...(session ? { cookie } : {}),
        ...(token ? { authorization: "Bearer test-token" } : {}),
      },
    }), env, {});
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { call, sqlite };
}

const rss = (items) =>
  `<?xml version="1.0"?><rss version="2.0"><channel>${items.join("")}</channel></rss>`;
const gItem = (title, source, pub) =>
  `<item><title>${title} - ${source}</title><link>https://news.google.com/rss/articles/x${Math.random()}</link>` +
  `<pubDate>${pub}</pubDate><source url="https://example.com">${source}</source></item>`;

// 1) 내 종목: 5개 쿼리 합병·중복 제거·종목 태그·출처 접미사 제거·최신순·종목당 상한
{
  const { call } = await freshWorker("stocks");
  mockFetch((url) => {
    const q = decodeURIComponent(url);
    if (q.includes("엔비디아")) return xmlRes(rss([
      gItem("엔비디아 신제품 발표", "전자신문", "Sat, 19 Dec 2026 10:00:00 GMT"),
      gItem("엔비디아 삼성전자 공통 기사", "연합뉴스", "Sat, 19 Dec 2026 09:00:00 GMT"),
    ]));
    if (q.includes("삼성전자")) return xmlRes(rss([
      gItem("삼성전자 실적 전망", "한국경제", "Sat, 19 Dec 2026 11:00:00 GMT"),
      gItem("엔비디아 삼성전자 공통 기사", "연합뉴스", "Sat, 19 Dec 2026 09:00:00 GMT"),
      gItem("삼성전자 2", "매일경제", "Sat, 19 Dec 2026 08:00:00 GMT"),
      gItem("삼성전자 3", "매일경제", "Sat, 19 Dec 2026 07:00:00 GMT"),
      gItem("삼성전자 4", "매일경제", "Sat, 19 Dec 2026 06:00:00 GMT"),
    ]));
    if (q.includes("버크셔")) return xmlRes(rss([
      gItem("버크셔 현금 보유 사상 최대", "연합인포맥스", "Sat, 19 Dec 2026 05:00:00 GMT"),
    ]));
    if (q.includes("코히어런트")) return xmlRes(rss([
      gItem("코히어런트 주가 상승", "연합인포맥스", "Sat, 19 Dec 2026 04:00:00 GMT"),
    ]));
    if (q.includes("SCHD")) return xmlRes(rss([
      gItem("SCHD 배당 성장", "뉴스핌", "Sat, 19 Dec 2026 03:00:00 GMT"),
    ]));
    return xmlRes(rss([]), 404);
  });
  const r = await call("GET", "/api/news?tab=stocks");
  check("내 종목 200 + 7개", r.status === 200 && r.data.items?.length === 7, JSON.stringify(r.data).slice(0, 200));
  check("최신순 정렬", r.data.items[0].title === "삼성전자 실적 전망");
  check("출처 접미사 제거 + source 분리",
    r.data.items[0].source === "한국경제" && !r.data.items[0].title.includes("한국경제"));
  check("중복 기사 1건만", r.data.items.filter((i) => i.title === "엔비디아 삼성전자 공통 기사").length === 1);
  check("종목 태그", r.data.items.some((i) => i.tag === "NVDA") &&
    r.data.items.some((i) => i.tag === "COHR") && r.data.items.some((i) => i.tag === "SCHD"));
  check("삼성전자 상한 2건", r.data.items.filter((i) => i.tag === "삼성전자").length <= 2);
  check("링크 https", r.data.items.every((i) => /^https:\/\//.test(i.link)));
  const calls = fetchCalls.length;
  const r2 = await call("GET", "/api/news?tab=stocks");
  check("30분 캐시(재호출 없음)", r2.status === 200 && fetchCalls.length === calls);
  const unauth = await call("GET", "/api/news?tab=stocks", { session: false });
  check("비로그인 /api/news 401", unauth.status === 401);
  const tokenOnly = await call("GET", "/api/news?tab=stocks", { session: false, token: true });
  check("API 토큰 단독 차단(세션 전용)", tokenOnly.status === 403);
  const bad = await call("GET", "/api/news?tab=nope");
  check("잘못된 tab 400", bad.status === 400);
}

// 2) 매크로: 구글 뉴스 쿼리, 실패 시 한국경제 폴백
{
  const { call } = await freshWorker("macro");
  mockFetch((url) => {
    if (url.includes("news.google.com")) return xmlRes(rss([
      gItem("연준 금리 동결 시사", "연합뉴스", "Sat, 19 Dec 2026 10:00:00 GMT"),
    ]));
    return xmlRes(rss([]), 500);
  });
  const r = await call("GET", "/api/news?tab=macro");
  check("매크로 구글 뉴스", r.status === 200 && r.data.items[0].title.includes("연준"));
  check("매크로 쿼리 키워드", fetchCalls.some((u) => decodeURIComponent(u).includes("기준금리")));
}
{
  const { call } = await freshWorker("macro-fb");
  mockFetch((url) => {
    if (url.includes("hankyung.com")) return xmlRes(rss([
      `<item><title><![CDATA[환율 하락 마감]]></title><link><![CDATA[https://www.hankyung.com/article/1]]></link>` +
      `<pubDate>Sat, 19 Dec 2026 21:13:15 +0900</pubDate></item>`,
    ]));
    return xmlRes("blocked", 403);
  });
  const r = await call("GET", "/api/news?tab=macro");
  check("매크로 폴백 한국경제 CDATA 파싱",
    r.status === 200 && r.data.items[0].title === "환율 하락 마감" && r.data.items[0].source === "한국경제");
}

// 3) 국내: 연합뉴스, 저작권 고지 제외, 전부 실패 시 502
{
  const { call } = await freshWorker("domestic");
  mockFetch((url) => {
    if (url.includes("yna.co.kr")) return xmlRes(rss([
      `<item><title><![CDATA[[알림] 연합뉴스 콘텐츠 저작권 고지]]></title>` +
      `<link>https://www.yna.co.kr/view/AKR1</link><pubDate>Sun, 20 Dec 2026 00:00:01 +0900</pubDate></item>`,
      `<item><title><![CDATA[국내 헤드라인]]></title>` +
      `<link>https://www.yna.co.kr/view/AKR2</link><pubDate>Sat, 19 Dec 2026 23:51:16 +0900</pubDate></item>`,
    ]));
    return xmlRes(rss([]), 500);
  });
  const r = await call("GET", "/api/news?tab=domestic");
  check("국내 연합뉴스 + 고지 제외",
    r.status === 200 && r.data.items.length === 1 && r.data.items[0].source === "연합뉴스");
}
{
  const { call, sqlite } = await freshWorker("down");
  mockFetch(() => xmlRes("down", 503));
  const r = await call("GET", "/api/news?tab=domestic");
  check("소스 전부 실패 502", r.status === 502);
  const rows = sqlite.prepare(
    "SELECT root, message FROM api_errors WHERE root = 'news'").all();
  check("뉴스 실패 원인 api_errors 기록", rows.length === 1 &&
    rows[0].message.includes("news domestic") && rows[0].message.includes("rss 503"),
    JSON.stringify(rows));
  await call("GET", "/api/news?tab=domestic");
  const rows2 = sqlite.prepare(
    "SELECT COUNT(*) AS c FROM api_errors WHERE root = 'news'").get();
  check("뉴스 실패 기록 10분 스로틀", rows2.c === 1, JSON.stringify(rows2));
}
// 3-1) 국내 혼합: 여러 언론사 + 언론사당 상한 2 + 유사 제목 중복 제거 + 출처 태그
{
  const { call } = await freshWorker("domestic-mix");
  const dItem = (title, link, pub) =>
    `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${pub}</pubDate></item>`;
  mockFetch((url) => {
    if (url.includes("yna.co.kr")) return xmlRes(rss([
      dItem("정부, 내년도 예산안 국회 제출", "https://www.yna.co.kr/view/A1", "Sat, 19 Dec 2026 23:50:00 +0900"),
      dItem("연합뉴스 단독 기사 하나", "https://www.yna.co.kr/view/A2", "Sat, 19 Dec 2026 23:40:00 +0900"),
      dItem("연합뉴스 기사 셋", "https://www.yna.co.kr/view/A3", "Sat, 19 Dec 2026 23:30:00 +0900"),
    ]));
    if (url.includes("hani.co.kr")) return xmlRes(rss([
      dItem("정부 내년도 예산안 국회에 제출", "https://www.hani.co.kr/arti/1", "Sat, 19 Dec 2026 23:45:00 +0900"),
      dItem("한겨레 기획 기사", "https://www.hani.co.kr/arti/2", "Sat, 19 Dec 2026 23:20:00 +0900"),
    ]));
    if (url.includes("chosun.com")) return xmlRes(rss([
      dItem("조선일보 사설 주제", "https://www.chosun.com/national/1", "Sat, 19 Dec 2026 23:10:00 +0900"),
    ]));
    if (url.includes("khan.co.kr")) return xmlRes(rss([
      dItem("경향신문 현장 기사", "https://www.khan.co.kr/article/1", "Sat, 19 Dec 2026 23:00:00 +0900"),
    ]));
    if (url.includes("sbs.co.kr")) return xmlRes(rss([
      dItem("SBS 저녁 뉴스 헤드라인", "https://news.sbs.co.kr/news/1", "Sat, 19 Dec 2026 22:50:00 +0900"),
    ]));
    return xmlRes(rss([]), 404);
  });
  const r = await call("GET", "/api/news?tab=domestic");
  const tags = r.data.items?.map((i) => i.tag) || [];
  check("국내 혼합 200 + 여러 언론사", r.status === 200 &&
    new Set(tags).size >= 4, JSON.stringify(tags));
  check("국내 언론사당 상한 2건",
    tags.filter((t) => t === "연합뉴스").length <= 2);
  check("국내 유사 제목 중복 제거",
    r.data.items.filter((i) => i.title.includes("예산안")).length === 1);
  check("국내 출처 태그 = source",
    r.data.items.every((i) => i.tag && i.tag === i.source));
}

// 3-2) 파싱 상한: 피드 앞 12건까지만 읽음 (13번째 이후 기사는 안 나옴)
{
  const { call } = await freshWorker("parse-cap");
  const many = Array.from({ length: 30 }, (_, i) =>
    `<item><title>기사 번호 ${i}번 소식</title><link>https://www.yna.co.kr/view/B${i}</link>` +
    `<pubDate>Sat, 19 Dec 2026 23:${String(59 - i).padStart(2, "0")}:00 +0900</pubDate></item>`);
  mockFetch((url) => url.includes("yna.co.kr") ? xmlRes(rss(many)) : xmlRes(rss([]), 500));
  const r = await call("GET", "/api/news?tab=domestic");
  check("파싱 상한(뒤쪽 기사 제외)", r.status === 200 &&
    r.data.items.every((i) => Number(i.title.match(/번호 (\d+)번/)[1]) < 12),
    JSON.stringify(r.data.items?.map((i) => i.title)));
}


// 3-3) 매크로 출처·날짜 형식 통일 (dc:date / 시간대 없는 날짜 / source 없는 구글 제목)
{
  const { call } = await freshWorker("macro-unify");
  mockFetch((url) => {
    if (url.includes("news.google.com")) return xmlRes(rss([
      `<item><title>환율 급등 - 연합뉴스</title><link>https://news.google.com/rss/articles/y1</link>` +
      `<pubDate>Sat, 19 Dec 2026 23:00:00 GMT</pubDate></item>`,
    ]));
    if (url.includes("hankyung.com")) return xmlRes(rss([
      `<item><title>한경 기사</title><link>https://www.hankyung.com/article/9</link>` +
      `<dc:date>2026-12-19T22:30:00+09:00</dc:date></item>`,
    ]));
    if (url.includes("mk.co.kr")) return xmlRes(rss([
      `<item><title>매경 기사</title><link>https://www.mk.co.kr/news/9</link>` +
      `<pubDate>2026-12-19 21:13:15</pubDate></item>`,
    ]));
    return xmlRes(rss([]), 404);
  });
  const r = await call("GET", "/api/news?tab=macro");
  check("매크로 전부 source+published_at",
    r.status === 200 && r.data.items.length === 3
    && r.data.items.every((i) => i.source && i.published_at),
    JSON.stringify(r.data.items));
  check("구글 제목에서 출처 추출",
    r.data.items.some((i) => i.source === "연합뉴스" && i.title === "환율 급등"));
}

// 3-4) 인기: 구글 트렌드 검색어 순위 + 관련 기사, 순위 순서 유지
{
  const { call } = await freshWorker("popular");
  const tItem = (kw, art, src, pub) =>
    `<item><title>${kw}</title><ht:approx_traffic>200+</ht:approx_traffic>` +
    `<link>https://trends.google.com/trending/rss?geo=KR</link><pubDate>${pub}</pubDate>` +
    (art ? `<ht:news_item><ht:news_item_title>${art}</ht:news_item_title>` +
      `<ht:news_item_url>https://example.com/${encodeURIComponent(kw)}</ht:news_item_url>` +
      `<ht:news_item_source>${src}</ht:news_item_source></ht:news_item>` : "") +
    `</item>`;
  mockFetch((url) => {
    if (url.includes("trends.google.com")) return xmlRes(
      `<?xml version="1.0"?><rss xmlns:ht="https://trends.google.com/trending/rss" version="2.0"><channel>` +
      tItem("손흥민", "손흥민 멀티골 폭발", "스포츠서울", "Sat, 19 Dec 2026 10:00:00 -0800") +
      tItem("날씨", "", "", "Sat, 19 Dec 2026 12:00:00 -0800") +
      tItem("환율", "원달러 환율 급등", "연합뉴스", "Sat, 19 Dec 2026 09:00:00 -0800") +
      `</channel></rss>`);
    return xmlRes(rss([]), 404);
  });
  const r = await call("GET", "/api/news?tab=popular");
  check("인기 200 + 3건", r.status === 200 && r.data.items?.length === 3, JSON.stringify(r.data).slice(0, 200));
  check("인기 순위 순서 유지(시간순 아님)",
    r.data.items[0].tag === "1위 손흥민" && r.data.items[1].tag === "2위 날씨" &&
    r.data.items[2].tag === "3위 환율");
  check("인기 관련 기사 제목·출처·링크",
    r.data.items[0].title === "손흥민 멀티골 폭발" && r.data.items[0].source === "스포츠서울" &&
    /^https:\/\//.test(r.data.items[0].link));
  check("인기 관련 기사 없으면 검색어 제목",
    r.data.items[1].title === "날씨" && r.data.items[1].source === "구글 트렌드");
  check("인기 전부 published_at", r.data.items.every((i) => i.published_at));
}

// 3-5) 종목: 같은 호스트(구글 뉴스) 병렬 금지 — 병렬이면 엣지에서 503/타임아웃으로 전멸
{
  const { call } = await freshWorker("stocks-seq");
  let inFlight = 0, maxInFlight = 0;
  mockFetch(async (url) => {
    if (!url.includes("news.google.com")) return xmlRes(rss([]), 404);
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    return xmlRes(rss([gItem("종목 소식 " + decodeURIComponent(url).slice(-20), "연합뉴스", "Sat, 19 Dec 2026 10:00:00 GMT")]));
  });
  const r = await call("GET", "/api/news?tab=stocks");
  check("종목 구글 뉴스 순차 조회(동시 1건)", r.status === 200 && maxInFlight === 1,
    `maxInFlight=${maxInFlight}`);
}
// 3-6) 종목: 구글 전부 실패 시 Yahoo Finance 폴백
{
  const { call } = await freshWorker("stocks-yahoo");
  mockFetch((url) => {
    if (url.includes("feeds.finance.yahoo.com")) return xmlRes(rss([
      `<item><title>Yahoo 종목 기사</title><link>https://finance.yahoo.com/news/1</link>` +
      `<pubDate>Sat, 19 Dec 2026 10:00:00 +0000</pubDate></item>`,
    ]));
    return xmlRes("<html><title>Sorry...</title></html>", 503);
  });
  const r = await call("GET", "/api/news?tab=stocks");
  check("종목 Yahoo 폴백", r.status === 200 && r.data.items.length >= 1 &&
    r.data.items[0].source === "Yahoo Finance", JSON.stringify(r.data).slice(0, 200));
}

// 3-7) 종목: Bing 한국어판 주 소스 — apiclick 링크 해제·News:Source·영문/무관 기사 제외
{
  const { call } = await freshWorker("stocks-bing");
  const bItem = (title, src, pub, url) =>
    `<item><title>${title}</title>` +
    `<link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=${encodeURIComponent(url)}&amp;mkt=ko-kr</link>` +
    `<description>본문</description><pubDate>${pub}</pubDate>` +
    `<News:Source>${src}</News:Source></item>`;
  mockFetch((url) => {
    const q = decodeURIComponent(url);
    if (!url.includes("bing.com")) return xmlRes("<html>Sorry</html>", 503);
    if (q.includes("엔비디아")) return xmlRes(rss([
      bItem("엔비디아 AI칩 통제 강화", "세계일보", "Sat, 19 Dec 2026 12:00:00 GMT", "https://www.segye.com/newsView/1"),
      bItem("Nvidia stock rises after earnings", "Reuters", "Sat, 19 Dec 2026 13:00:00 GMT", "https://example.com/en"),
    ]));
    if (q.includes("버크셔")) return xmlRes(rss([
      bItem("버핏 유언장 공개", "한국경제 on MSN", "Sat, 19 Dec 2026 11:00:00 GMT", "https://www.hankyung.com/article/1"),
    ]));
    if (q.includes("SCHD")) return xmlRes(rss([
      bItem("[ETF 특징주] SCHD, 분배금 역대 최대", "뉴스핌", "Sat, 19 Dec 2026 10:00:00 GMT", "https://www.newspim.com/news/1"),
    ]));
    if (q.includes("코히어런트")) return xmlRes(rss([
      bItem("노키아, BT 통신망 협력 연장", "연합뉴스", "Sat, 19 Dec 2026 09:00:00 GMT", "https://example.com/nokia"),
    ]));
    if (q.includes("삼성전자")) return xmlRes(rss([
      bItem("삼성전자 CES 공개", "연합뉴스", "Sat, 19 Dec 2026 08:00:00 GMT", "https://www.yna.co.kr/view/1"),
    ]));
    return xmlRes(rss([]), 404);
  });
  const r = await call("GET", "/api/news?tab=stocks");
  check("종목 Bing 한국어 200", r.status === 200 && r.data.items.length === 4,
    JSON.stringify(r.data).slice(0, 300));
  check("종목 전부 한국어 제목", r.data.items.every((i) => /[가-힣]/.test(i.title)));
  check("Bing apiclick 링크 해제", r.data.items[0].link === "https://www.segye.com/newsView/1");
  check("Bing News:Source + on MSN 제거",
    r.data.items.some((i) => i.source === "세계일보") &&
    r.data.items.some((i) => i.source === "한국경제"));
  check("COHR 무관 기사 제외", !r.data.items.some((i) => i.tag === "COHR"));
  check("종목 태그 유지(NVDA·BRK.B·SCHD)",
    ["NVDA", "BRK.B", "SCHD"].every((t) => r.data.items.some((i) => i.tag === t)));
}

globalThis.fetch = realFetch;

// 4) 프론트: 홈 뉴스 탭·예산 카드·칩 가독성·완료 취소선 제거
{
  const home = readFileSync(new URL("../public/js/views/home.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  check("홈: 뉴스 탭 4개(종목/경제/국내/인기)", home.includes("종목") && home.includes("경제") &&
    home.includes("국내") && home.includes('"popular", label: "인기"') &&
    home.includes("/api/news?tab="));
  check("홈: 뉴스 비동기 + 실패 문구", home.includes("mountNews(el)") &&
    home.includes("뉴스를 불러오지 못했습니다"));
  check("홈: 뉴스 탭 프리페치 + 재시도", home.includes("requestIdleCallback") &&
    home.includes("fetchTab"));
  check("홈: 뉴스 제목 이스케이프", home.includes("esc(it.title)") && home.includes('rel="noopener noreferrer"'));
  check("홈: 출처 태그 앞·시간 오른쪽 통일",
    home.includes("esc(it.source || it.tag)") && home.includes("relTime(it.published_at)")
    && !home.includes("it.source !== it.tag"));
  check("홈: 남은 돈 카드 산식 재사용", home.includes("loadExpensesMonth(") &&
    home.includes("settings.month_budget") && home.includes("하루 한도"));
  const financeMath = readFileSync(new URL("../public/js/domain/finance-math.js", import.meta.url), "utf8");
  check("홈: 실적 구간 40/70/100만", financeMath.includes("[400000, 700000, 1000000]") &&
    home.includes("computeMonthBudgetStats(") && home.includes("다음 구간"));
  check("홈: 예산 카드 클릭 → 지출", home.includes('showView("expenses")'));
  check("CSS: 칩 글자 12.5px/700", /\.cal-chip \{[^}]*font-size: 12\.5px; font-weight: 700/.test(css));
  check("CSS: 칩 글자색 진하게", css.includes("color: #a8000f") && css.includes("color: #003fa3"));
  check("CSS: 완료 취소선 없음", !css.includes("line-through"));
  check("CSS: 완료 흐림 최소화", css.includes(".cal-chip.done { opacity: .8; }") &&
    css.includes(".kb-card.done { opacity: .75; }"));
  check("CSS: 모바일 칩 11px", css.includes(".cal-chip { font-size: 11px;"));
}

finish();
