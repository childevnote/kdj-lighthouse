import { DEFAULT_USER_ID, EXTERNAL_FETCH_TIMEOUT_MS } from "../config.js";
import { uidOf } from "../lib/db.js";
import { recordApiErrorThrottled } from "../lib/telemetry.js";

// ---- 뉴스 (홈 카드: 내 종목 / 매크로 / 국내) ----
// 공개 RSS만 사용 (세이브티커는 공개 API·RSS 없음 + 403 차단이라 제외).
// 내 종목·매크로는 구글 뉴스 RSS 검색, 국내는 여러 언론사 RSS 혼합.
// 구글 뉴스 RSS는 쿼리당 100건·110KB를 주므로, 응답을 앞부분(기사 14건)까지만
// 읽고 끊어 워커 CPU 한도(무료 10ms)를 넘지 않게 한다. (내 종목 5쿼리 전부
// 파싱하던 이전 구조가 CPU 초과로 계속 실패했음)
// 캐시는 DB에 저장하지 않고 Cache API(전역) + isolate 메모리에만 둔다:
// 30분 신선, 이후 6시간까지 stale 즉시 반환 + 백그라운드 갱신(SWR).

const NEWS_FRESH_MS = 30 * 60 * 1000;
const NEWS_STALE_MS = 6 * 60 * 60 * 1000;
const NEWS_CACHE_MAX = 32;
const newsCache = new Map(); // tab -> { at, data } (isolate 메모리)
function setNewsCache(key, entry) {
  if (newsCache.size >= NEWS_CACHE_MAX && !newsCache.has(key)) {
    newsCache.delete(newsCache.keys().next().value);
  }
  newsCache.set(key, entry);
}
const NEWS_LIMIT = 7;
const NEWS_ITEMS_PER_SOURCE = 12;

const googleNewsUrl = (q, lang = "ko") => lang === "en"
  ? `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`
  : `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ko&gl=KR&ceid=KR:ko`;
// 종목 뉴스는 Bing 뉴스 한국어판이 주 소스다. 구글 뉴스 RSS는 엣지 IP에서
// 503(Sorry...)으로 막혀 Yahoo 영문 폴백만 보이던 문제 (2026-12-20 실측).
// interval 7=최근 1주, 8=최근 1달 (기사량이 적은 종목은 1달로 넓힌다).
const bingNewsUrl = (q, interval = 7) =>
  `https://www.bing.com/news/search?q=${encodeURIComponent(q)}`
  + `&format=rss&setlang=ko-KR&cc=KR&sortbydate=1&qft=interval%3d%22${interval}%22`;

export const NEWS_SOURCES = {
  macro: [
    { tag: null, url: googleNewsUrl("연준 OR 기준금리 OR 환율 OR 국제유가 OR CPI OR FOMC") },
    { tag: "한국경제", url: "https://www.hankyung.com/feed/economy", source: "한국경제" },
    { tag: "매일경제", url: "https://www.mk.co.kr/rss/50200011/", source: "매일경제" },
  ],
  // 국내: 성향이 한쪽으로 쏠리지 않게 여러 언론사 혼합 (전부 curl 실동작 확인).
  // 동아일보는 응답 8초라 제외, 중앙·KBS·YTN은 RSS가 깨져 있어 제외.
  domestic: [
    { tag: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml", source: "연합뉴스" },
    { tag: "한겨레", url: "https://www.hani.co.kr/rss/", source: "한겨레" },
    { tag: "경향신문", url: "https://www.khan.co.kr/rss/rssdata/total_news.xml", source: "경향신문" },
    { tag: "조선일보", url: "https://www.chosun.com/arc/outboundfeeds/rss/?outputType=xml", source: "조선일보" },
    { tag: "SBS", url: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01&plink=RSSREADER", source: "SBS" },
  ],
  // 인기: 구글 트렌드 한국 일간 인기 검색어 RSS (검색어 순위 + 관련 기사).
  // 네이버 많이 본 뉴스는 페이지가 716KB·EUC-KR이라 워커 CPU/인코딩에 부적합해 제외.
  popular: [
    { tag: null, url: "https://trends.google.com/trending/rss?geo=KR", kind: "trends" },
  ],
};
// 주 소스가 전부 실패했을 때만 쓰는 폴백
const yahooNewsUrl = (ticker) =>
  `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${ticker}&region=US&lang=en-US`;
// 폴백은 단계 배열: 앞 단계가 전부 비면 다음 단계로 넘어간다

// 종목 뉴스 대상은 개인 포지션이라 코드에 두지 않는다.
// DB settings.news_stocks ([{tag,query,interval?,must?,ticker?,google_query?}])가 정본,
// 없으면 일반 증시 뉴스 1건으로 폴백한다.
const safeHttpUrl = (raw) => {
  try {
    const u = new URL(String(raw || "").trim());
    return (u.protocol === "https:" || u.protocol === "http:") ? u.href : null;
  } catch { return null; }
};
function compileMustRegex(pattern) {
  const s = String(pattern || "");
  if (!s || s.length > 200) return null;
  try { return new RegExp(s, "i"); } catch { return null; }
}
async function newsStockSources(db) {
  let list = null;
  try {
    const row = db && await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'news_stocks'")
      .bind(uidOf(db)).first();
    list = row ? JSON.parse(row.value) : null;
  } catch { /* 설정 조회 실패 시 일반 폴백 */ }
  if (!Array.isArray(list) || !list.length) {
    return [{ tag: null, url: bingNewsUrl("증시") }];
  }
  return list.filter((x) => x && x.query).map((x) => {
    const must = x.must ? compileMustRegex(x.must) : null;
    return {
      tag: x.tag || null,
      url: bingNewsUrl(String(x.query), Number(x.interval) || 7),
      ...(must ? { must } : {}),
      _googleQuery: x.google_query || x.query,
      _ticker: x.ticker || null,
    };
  });
}

const NEWS_FALLBACK = {
  domestic: [[{ tag: "매일경제", url: "https://www.mk.co.kr/rss/50200011/", source: "매일경제" }]],
};

function decodeXmlEntities(s) {
  const safeCodePoint = (n) =>
    (Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
  return String(s ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

function rssField(item, name) {
  const m = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decodeXmlEntities(m[1]) : "";
}


// 소스마다 날짜 태그/형식이 달라(pubDate·dc:date·updated·published·date) 전부 시도한다.
function parseNewsDate(raw) {
  const fields = ["pubDate", "dc:date", "updated", "published", "date", "lastBuildDate"];
  for (const f of fields) {
    const v = rssField(raw, f);
    if (!v) continue;
    let t = Date.parse(v);
    if (Number.isFinite(t)) return t;
    // "2026-12-19 21:13:15" / "2026.12.19 21:13" (시간대 없음 → KST로 해석)
    const m = v.match(/(\d{4})[-.](\d{1,2})[-.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      t = Date.parse(`${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}T`
        + `${(m[4] || "0").padStart(2, "0")}:${m[5] || "00"}:${m[6] || "00"}+09:00`);
      if (Number.isFinite(t)) return t;
    }
    if (/^\d{10,13}$/.test(v)) return v.length === 10 ? Number(v) * 1000 : Number(v);
  }
  return NaN;
}

// RSS 2.0 item 파싱 → { title, link, source, published_at, tag }
// CPU 절약: 앞 NEWS_ITEMS_PER_SOURCE건까지만 파싱한다 (피드 전체 파싱 금지).
function parseRssItems(xml, { source = null, tag = null, must = null } = {}) {
  let text = String(xml);
  let cut = -1, pos = 0;
  for (let i = 0; i <= NEWS_ITEMS_PER_SOURCE; i++) {
    cut = text.indexOf("<item", pos);
    if (cut < 0) break;
    pos = cut + 5;
  }
  if (cut >= 0) text = text.slice(0, cut);
  const items = [];
  for (const m of text.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)) {
    const raw = m[1];
    let title = rssField(raw, "title");
    let link = safeHttpUrl(rssField(raw, "link"));
    if (!title || !link) continue;
    // Bing 뉴스 링크는 apiclick 리다이렉트라 실제 기사 URL을 꺼낸 뒤 스킴을 재검증한다
    const apiclick = link.match(/bing\.com\/news\/apiclick\.aspx\?(?:[^#]*&)?url=([^&]+)/);
    if (apiclick) {
      try {
        const decoded = safeHttpUrl(decodeURIComponent(apiclick[1]));
        if (!decoded) continue;
        link = decoded;
      } catch { continue; }
    }
    if (must && !must.test(title)) continue;
    // 연합뉴스 저작권 고지 같은 비기사 항목 제외
    if (/^\[알림\]/.test(title) || /저작권 고지/.test(title)) continue;
    let src = source || rssField(raw, "source") || rssField(raw, "News:Source")
      || rssField(raw, "dc:creator") || null;
    // Bing 출처의 "○○ on MSN" 접미사는 언론사명만 남긴다
    if (src) src = src.replace(/\s+on MSN$/i, "");
    // 구글 뉴스 제목 끝의 " - 출처" 중복 제거 (source 태그가 없으면 제목에서 출처 추출)
    if (src && title.endsWith(` - ${src}`)) title = title.slice(0, -(src.length + 3)).trim();
    else if (!src) {
      const m = title.match(/^(.*\S)\s+-\s+([^-]{2,30})$/);
      if (m && /news\.google\./.test(link)) { title = m[1].trim(); src = m[2].trim(); }
    }
    if (!src) src = tag || null;
    const pub = parseNewsDate(raw);
    items.push({
      title,
      link,
      source: src,
      tag,
      published_at: Number.isFinite(pub) ? new Date(pub).toISOString() : null,
    });
  }
  return items;
}

// 구글 트렌드 RSS 파싱 → 순위 순서 그대로 { title: 관련 기사 제목, link, source, tag: "N위 검색어" }
// 관련 기사가 없으면 검색어 자체를 제목으로, 링크는 트렌드 페이지로.
function parseTrendsItems(xml) {
  const items = [];
  for (const m of String(xml).matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)) {
    if (items.length >= NEWS_LIMIT) break;
    const raw = m[1];
    const keyword = rssField(raw, "title");
    if (!keyword) continue;
    const rank = items.length + 1;
    const news = raw.match(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/)?.[1] || "";
    const artTitle = news ? rssField(news, "ht:news_item_title") : "";
    const artUrl = news ? rssField(news, "ht:news_item_url") : "";
    const artSource = news ? rssField(news, "ht:news_item_source") : "";
    const pub = parseNewsDate(raw);
    const safeLink = safeHttpUrl(artUrl) || safeHttpUrl(rssField(raw, "link"))
      || "https://trends.google.com/trending?geo=KR";
    items.push({
      title: artTitle || keyword,
      link: safeLink,
      source: artSource || "구글 트렌드",
      tag: `${rank}위 ${keyword}`,
      published_at: Number.isFinite(pub) ? new Date(pub).toISOString() : null,
    });
  }
  return items;
}

// 응답 본문을 기사 14건 분량까지만 읽고 연결을 끊는다 (110KB 전체 수신·파싱 방지).
async function readRssHead(r) {
  if (!r.body?.getReader) return r.text();
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length < 262144) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if ((text.match(/<\/item>/g) || []).length >= NEWS_ITEMS_PER_SOURCE + 2) break;
    }
  } finally {
    try { await reader.cancel(); } catch { /* 이미 종료 */ }
  }
  return text;
}

async function fetchRssSource(src) {
  const r = await fetch(src.url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; KDJ-Lighthouse/1.0)" },
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`rss ${r.status}`);
  const text = await readRssHead(r);
  return src.kind === "trends" ? parseTrendsItems(text) : parseRssItems(text, src);
}

const newsKey = (it) => it.title.toLowerCase().replace(/[\s\p{P}]/gu, "");

// 같은 사건을 여러 언론사가 보도한 경우 제목 유사도(문자 바이그램 Jaccard)로 중복 제거
function titleSimilar(a, b) {
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const grams = (t) => {
    const set = new Set();
    for (let i = 0; i + 1 < t.length; i++) set.add(t.slice(i, i + 2));
    return set;
  };
  const ga = grams(a), gb = grams(b);
  if (!ga.size || !gb.size) return false;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter) >= 0.55;
}

function mergeNews(lists, { perTagCap = Infinity, strictCap = false } = {}) {
  const keys = [];
  const all = [];
  for (const list of lists) {
    for (const it of list) {
      const k = newsKey(it);
      if (!k || keys.some((seen) => titleSimilar(seen, k))) continue;
      keys.push(k);
      all.push(it);
    }
  }
  all.sort((a, b) => String(b.published_at || "").localeCompare(String(a.published_at || "")));
  if (!Number.isFinite(perTagCap)) return all.slice(0, NEWS_LIMIT);
  // 한 종목(삼성전자 등)이 목록을 독점하지 않게 종목당 상한 후 부족분 backfill
  const picked = [];
  const counts = new Map();
  for (const it of all) {
    if (picked.length >= NEWS_LIMIT) break;
    const capKey = it.tag || it.source || "";
    const c = counts.get(capKey) || 0;
    if (c >= perTagCap) continue;
    counts.set(capKey, c + 1);
    picked.push(it);
  }
  if (!strictCap && picked.length < NEWS_LIMIT) {
    for (const it of all) {
      if (picked.length >= NEWS_LIMIT) break;
      if (!picked.includes(it)) picked.push(it);
    }
    picked.sort((a, b) => String(b.published_at || "").localeCompare(String(a.published_at || "")));
  }
  return picked;
}

// 탭별 출처당 상한: 내 종목은 종목당 2, 국내는 언론사당 2, 매크로는 출처당 3
const NEWS_PER_SOURCE_CAP = { stocks: 2, domestic: 2, macro: 3 };

// 같은 호스트 소스는 순차 조회, 다른 호스트끼리만 병렬.
// 구글 뉴스는 엣지에서 병렬 5건을 쏘면 503(Sorry...)/타임아웃으로 전부 막히고,
// 순차로 보내면 건당 0.3~0.8초에 정상 응답한다 (2026-12-20 프로브 실측).
async function fetchNewsSources(sources) {
  const settled = new Array(sources.length);
  const byHost = new Map();
  sources.forEach((src, i) => {
    let host = src.url;
    try { host = new URL(src.url).host; } catch { /* URL 파싱 실패 시 전체를 키로 */ }
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(i);
  });
  await Promise.all([...byHost.values()].map(async (idxs) => {
    for (const i of idxs) {
      try {
        settled[i] = { status: "fulfilled", value: await fetchRssSource(sources[i]) };
      } catch (reason) {
        settled[i] = { status: "rejected", reason };
      }
    }
  }));
  return settled;
}

async function fetchNewsTab(tab, db = null) {
  const stockSources = tab === "stocks" ? await newsStockSources(db) : null;
  const sources = stockSources || NEWS_SOURCES[tab];
  const settled = await fetchNewsSources(sources);
  // 종목 탭은 한국어 제목만: 영문 기사가 섞여 오면 버리고 다른 종목으로 채운다.
  // 마지막 폴백 단계(Yahoo)만 영문 허용 — 빈 화면보다는 낫다.
  const koreanOnly = (lists) => tab === "stocks"
    ? lists.map((l) => l.filter((it) => /[가-힣]/.test(it.title)))
    : lists;
  let lists = koreanOnly(
    settled.filter((s) => s.status === "fulfilled").map((s) => s.value));
  const tiers = tab === "stocks" ? [
    stockSources.map((x) => ({ tag: x.tag, url: googleNewsUrl(x._googleQuery) })),
    stockSources.filter((x) => x._ticker).map((x) => (
      { tag: x.tag, url: yahooNewsUrl(x._ticker), source: "Yahoo Finance" })),
  ].filter((t) => t.length) : (NEWS_FALLBACK[tab] || []);
  for (let i = 0; i < tiers.length && !lists.some((l) => l.length); i++) {
    const fb = await fetchNewsSources(tiers[i]);
    const fbLists = fb.filter((s) => s.status === "fulfilled").map((s) => s.value);
    lists = i === tiers.length - 1 ? fbLists : koreanOnly(fbLists);
  }
  if (!lists.some((l) => l.length)) {
    const reasons = settled
      .map((s, i) => s.status === "rejected"
        ? `${sources[i].tag || sources[i].source || i}: ${s.reason?.message || s.reason}` : null)
      .filter(Boolean).join("; ");
    throw new Error(`news ${tab} all sources failed (${reasons})`);
  }
  // 인기는 검색어 순위 순서가 곧 정렬이라 합병·시간순 정렬을 하지 않는다
  if (tab === "popular") {
    const items = lists.flat().slice(0, NEWS_LIMIT);
    return items.length ? { tab, as_of: new Date().toISOString(), items } : null;
  }
  // 국내·매크로는 출처 상한을 엄격히 지켜 한 곳이 독점하지 않게 한다
  const items = mergeNews(lists, {
    perTagCap: NEWS_PER_SOURCE_CAP[tab] ?? Infinity,
    strictCap: tab !== "stocks",
  });
  return items.length ? { tab, as_of: new Date().toISOString(), items } : null;
}

// Cache API(전역 캐시, DB 아님) — isolate가 바뀌어도 캐시가 살아남는다.
// stocks 탭은 사용자별 settings.news_stocks에 의존하므로 캐시 키를 사용자별로 분리한다.
const newsScopeKey = (tab, db) => (tab === "stocks" ? `u${uidOf(db)}:stocks` : tab);
const newsCacheKey = (origin, scopeKey) => new Request(`${origin}/__news_cache/v3/${scopeKey}`);

async function readNewsEdgeCache(origin, scopeKey) {
  try {
    if (typeof caches === "undefined" || !caches.default) return null;
    const hit = await caches.default.match(newsCacheKey(origin, scopeKey));
    if (!hit) return null;
    const entry = await hit.json();
    return entry?.data ? entry : null;
  } catch { return null; }
}

async function writeNewsEdgeCache(origin, scopeKey, entry) {
  try {
    if (typeof caches === "undefined" || !caches.default) return;
    await caches.default.put(newsCacheKey(origin, scopeKey), new Response(JSON.stringify(entry), {
      headers: {
        "content-type": "application/json",
        "cache-control": `public, max-age=${Math.floor(NEWS_STALE_MS / 1000)}`,
      },
    }));
  } catch { /* 캐시 실패는 응답을 막지 않음 */ }
}

async function refreshNews(tab, origin, db = null) {
  const scopeKey = newsScopeKey(tab, db);
  const data = await fetchNewsTab(tab, db);
  const entry = { at: Date.now(), data };
  setNewsCache(scopeKey, entry);
  await writeNewsEdgeCache(origin, scopeKey, entry);
  return entry;
}

async function recordNewsError(db, tab, e) {
  console.error("[news]", e);
  await recordApiErrorThrottled(db, {
    root: "news", status: 502,
    message: `news ${tab}: ${e?.message || e}`,
    stack: e?.stack || "",
  });
}

// SWR: 신선(30분)하면 그대로, 만료돼도 6시간까지는 stale을 즉시 주고 뒤에서 갱신.
// 캐시가 아예 없을 때만 동기 조회하고, 그마저 실패하면 null(502).
// 크론 워커(kdj-news-cron)가 수집·정리한 뉴스를 D1에서 읽는다.
// 최근 수집이 26시간 이내고 3건 이상일 때만 DB를 쓰고, 아니면 기존 RSS 방식으로 폴백.
async function getNewsFromDb(tab, db) {
  if (!db) return null;
  const uid = uidOf(db);
  const queryByUser = async (targetUid) => (await db.prepare(tab === "popular"
    ? `SELECT title, source, tag, link, summary, published_at, collected_at, rank
         FROM news_items
        WHERE user_id = ? AND tab = ?
          AND batch = (SELECT MAX(batch) FROM news_items WHERE user_id = ? AND tab = 'popular')
          AND collected_at >= datetime('now', '-26 hours')
        ORDER BY rank ASC LIMIT ?`
    : `SELECT title, source, tag, link, summary, published_at, collected_at
         FROM news_items
        WHERE user_id = ? AND tab = ? AND collected_at >= datetime('now', '-26 hours')
        ORDER BY published_at DESC, collected_at DESC LIMIT ?`
  ).bind(...(tab === "popular" ? [targetUid, tab, targetUid, NEWS_LIMIT] : [targetUid, tab, NEWS_LIMIT])).all()).results;
  try {
    let rows;
    try {
      // 공용 탭(popular/macro/domestic)은 user_id=0, 종목(stocks)은 사용자별 user_id로 격리 조회
      rows = await queryByUser(tab === "stocks" ? uid : 0);
      // 이관 직전/공용 폴백(user_id=0) stocks 행이 남아있으면 기본 사용자에 한해 폴백 허용
      if (tab === "stocks" && (!rows || rows.length < 3) && uid === DEFAULT_USER_ID) {
        const shared = await queryByUser(0);
        if (shared && shared.length >= 3) rows = shared;
      }
    } catch (e) {
      // 크론 스키마 이관 전 구 테이블(user_id 열 없음) 무중단 폴백
      if (!/no such column:\s*user_id/i.test(String(e?.message || e))) throw e;
      if (tab === "stocks" && uid !== DEFAULT_USER_ID) return null;
      rows = (await db.prepare(tab === "popular"
        ? `SELECT title, source, tag, link, summary, published_at, collected_at, rank
             FROM news_items
            WHERE tab = ? AND collected_at >= datetime('now', '-26 hours')
              AND batch = (SELECT MAX(batch) FROM news_items WHERE tab = 'popular')
            ORDER BY rank ASC LIMIT ?`
        : `SELECT title, source, tag, link, summary, published_at, collected_at
             FROM news_items
            WHERE tab = ? AND collected_at >= datetime('now', '-26 hours')
            ORDER BY published_at DESC, collected_at DESC LIMIT ?`
      ).bind(tab, NEWS_LIMIT).all()).results;
    }
    if (!rows || rows.length < 3) return null;
    if (tab === "popular")
      rows.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    return {
      tab,
      as_of: new Date().toISOString(),
      items: rows.map((r) => ({
        title: r.title, source: r.source, tag: r.tag, link: r.link,
        summary: r.summary || null, published_at: r.published_at,
      })),
    };
  } catch { return null; /* 테이블 없음·rank 열 없음 등 → RSS 폴백 */ }
}

const NEWS_DB_CACHE_MS = 5 * 60 * 1000;
const newsDbCacheByDb = new WeakMap();

export async function getNews(tab, { ctx = null, origin = "https://kdj-lighthouse.pages.dev", db = null } = {}) {
  const scopeKey = newsScopeKey(tab, db);
  const rawDb = db?.__historyKey || db;
  if (rawDb && typeof rawDb === "object") {
    const dbMap = newsDbCacheByDb.get(rawDb);
    const dbHit = dbMap?.get(scopeKey);
    if (dbHit && Date.now() - dbHit.at < NEWS_DB_CACHE_MS) return dbHit.data;
  }
  const fromDb = await getNewsFromDb(tab, db);
  if (fromDb) {
    if (rawDb && typeof rawDb === "object") {
      let dbMap = newsDbCacheByDb.get(rawDb);
      if (!dbMap) { dbMap = new Map(); newsDbCacheByDb.set(rawDb, dbMap); }
      if (dbMap.size >= NEWS_CACHE_MAX && !dbMap.has(scopeKey)) {
        dbMap.delete(dbMap.keys().next().value);
      }
      dbMap.set(scopeKey, { at: Date.now(), data: fromDb });
    }
    return fromDb;
  }
  let entry = newsCache.get(scopeKey) || await readNewsEdgeCache(origin, scopeKey);
  if (entry && !newsCache.has(scopeKey)) setNewsCache(scopeKey, entry);
  const age = entry ? Date.now() - entry.at : Infinity;
  if (entry && age < NEWS_FRESH_MS) return entry.data;
  if (entry && age < NEWS_STALE_MS) {
    const job = refreshNews(tab, origin, db).catch((e) => recordNewsError(db, tab, e));
    if (ctx?.waitUntil) ctx.waitUntil(job); else job.catch(() => {});
    return { ...entry.data, stale: true };
  }
  try {
    entry = await refreshNews(tab, origin, db);
    return entry.data;
  } catch (e) {
    await recordNewsError(db, tab, e);
    return entry ? { ...entry.data, stale: true } : null;
  }
}

