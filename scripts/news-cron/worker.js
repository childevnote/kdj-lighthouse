// KDJ 뉴스 수집 크론 워커 (Cloudflare Cron Trigger, 매시 정각)
// Pages Functions는 Cron Trigger를 지원하지 않아 별도 워커로 분리했다.
// 종목/경제/국내/인기 뉴스를 수집해 본문을 가져오고 Workers AI로 한국어 정리본을
// 만들어 사이트와 같은 D1(news_items)에 저장한다. 사이트는 DB에서 읽어
// 모달 카드로 보여주고, DB가 비면 기존 RSS 캐시 방식으로 폴백한다.
// 배포: scripts/news-cron/deploy.py (바인딩 DB·AI·CRON_KEY, 크론 0 * * * *)

const NEWS_LIMIT = 7;
const CANDIDATES_PER_TAB = 10;
const MAX_SUMMARIZE_PER_RUN = 16; // Workers AI 무료 한도(일 10,000 뉴런) 보호 (인기 탭 포함)
const RETENTION_DAYS = 7;

const googleNewsUrl = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ko&gl=KR&ceid=KR:ko`;
const bingNewsUrl = (q, interval = 7) =>
  `https://www.bing.com/news/search?q=${encodeURIComponent(q)}`
  + `&format=rss&setlang=ko-KR&cc=KR&sortbydate=1&qft=interval%3d%22${interval}%22`;

// 사이트 워커(public/_worker.js) NEWS_SOURCES와 같은 소스 구성
const NEWS_SOURCES = {
  macro: [
    { tag: null, url: googleNewsUrl("연준 OR 기준금리 OR 환율 OR 국제유가 OR CPI OR FOMC") },
    { tag: "한국경제", url: "https://www.hankyung.com/feed/economy", source: "한국경제" },
    { tag: "매일경제", url: "https://www.mk.co.kr/rss/50200011/", source: "매일경제" },
  ],
  domestic: [
    { tag: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml", source: "연합뉴스" },
    { tag: "한겨레", url: "https://www.hani.co.kr/rss/", source: "한겨레" },
    { tag: "경향신문", url: "https://www.khan.co.kr/rss/rssdata/total_news.xml", source: "경향신문" },
    { tag: "조선일보", url: "https://www.chosun.com/arc/outboundfeeds/rss/?outputType=xml", source: "조선일보" },
    { tag: "SBS", url: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01&plink=RSSREADER", source: "SBS" },
  ],
  // 인기: 구글 트렌드 한국 일간 인기 검색어 RSS (검색어 순위 + 관련 기사).
  // 사이트 워커 NEWS_SOURCES.popular와 같은 소스. 순위 순서 그대로 수집·저장한다.
  popular: [
    { tag: null, url: "https://trends.google.com/trending/rss?geo=KR", kind: "trends" },
  ],
};

function safePublicHttpUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")
      || h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")
      || /^127\./.test(h) || /^10\./.test(h) || /^0\./.test(h)
      || /^192\.168\./.test(h) || /^169\.254\./.test(h)
      || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) {
      return null;
    }
    return u.href;
  } catch { return null; }
}
function compileMustRegex(pattern) {
  const s = String(pattern || "");
  if (!s || s.length > 200) return null;
  try { return new RegExp(s, "i"); } catch { return null; }
}
async function readResponseTextLimited(r, maxBytes) {
  const cl = Number(r.headers?.get?.("content-length") || "");
  if (Number.isFinite(cl) && cl > maxBytes) return "";
  if (!r.body || typeof r.body.getReader !== "function") {
    const text = await r.text();
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  }
  const reader = r.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = maxBytes - total;
      if (room <= 0) { try { await reader.cancel(); } catch {} break; }
      const slice = value.byteLength > room ? value.subarray(0, room) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (total >= maxBytes) { try { await reader.cancel(); } catch {} break; }
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(merged);
}

// 종목 뉴스 대상은 DB settings.news_stocks가 정본 (사용자별 순회 수집, 개인 포지션 하드코딩 금지)
async function newsStockSourceGroups(db) {
  const groups = [];
  try {
    const rows = (await db.prepare(
      "SELECT user_id, value FROM settings WHERE key = 'news_stocks' ORDER BY user_id"
    ).all()).results || [];
    for (const row of rows) {
      const uid = Number(row.user_id);
      if (!Number.isSafeInteger(uid) || uid < 1) continue;
      let list = null;
      try { list = JSON.parse(row.value); } catch { continue; }
      if (!Array.isArray(list) || !list.length) continue;
      const sources = list.filter((x) => x && x.query).map((x) => {
        const must = x.must ? compileMustRegex(x.must) : null;
        return {
          tag: x.tag || null,
          url: bingNewsUrl(String(x.query), Number(x.interval) || 7),
          ...(must ? { must } : {}),
        };
      });
      if (sources.length) groups.push({ userId: uid, sources });
    }
  } catch { /* 설정 조회 실패 시 일반 폴백 */ }
  if (!groups.length) {
    return [{ userId: 0, sources: [{ tag: null, url: bingNewsUrl("증시") }] }];
  }
  return groups;
}

const PER_SOURCE_CAP = { stocks: 2, domestic: 2, macro: 3 };

export const NEWS_DDL = `CREATE TABLE IF NOT EXISTS news_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 0,
  tab TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT,
  tag TEXT,
  link TEXT NOT NULL,
  summary TEXT,
  summary_kind TEXT,
  published_at TEXT,
  collected_at TEXT NOT NULL DEFAULT (datetime('now')),
  rank INTEGER,
  batch INTEGER,
  UNIQUE (user_id, tab, link)
)`;

// 기존 테이블(link 단독 UNIQUE 또는 user_id 없는 (tab, link) UNIQUE)을
// (user_id, tab, link) UNIQUE 구조로 무중단 이관한다. 중단돼도 다음 실행에서 복구한다.
const newsSchemaReadyByDb = new WeakSet();
export async function ensureNewsSchema(db) {
  if (db && newsSchemaReadyByDb.has(db)) return;
  const ensureIndexes = async () => {
    await db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_news_items_collected ON news_items(collected_at)"
    ).run();
    await db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_news_items_user_tab_pub ON news_items(user_id, tab, published_at DESC, collected_at DESC)"
    ).run();
    await db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_news_items_user_tab_batch ON news_items(user_id, tab, batch DESC, rank ASC)"
    ).run();
  };
  const copyIntoNew = async (curSql) => {
    const hasUid = /\buser_id\b/.test(curSql || "");
    const uidExpr = hasUid
      ? "user_id"
      : "CASE WHEN tab = 'stocks' THEN COALESCE((SELECT MIN(user_id) FROM settings WHERE key = 'news_stocks'), 0) ELSE 0 END";
    await db.prepare(`INSERT OR IGNORE INTO news_items_new
      (id, user_id, tab, title, source, tag, link, summary, summary_kind, published_at, collected_at, rank, batch)
      SELECT id, ${uidExpr}, tab, title, source, tag, link, summary, summary_kind, published_at, collected_at,
        ${/\brank\b/.test(curSql || "") ? "rank" : "NULL"},
        ${/\bbatch\b/.test(curSql || "") ? "batch" : "NULL"} FROM news_items`).run();
    await db.prepare("DROP TABLE news_items").run();
    await db.prepare("ALTER TABLE news_items_new RENAME TO news_items").run();
  };
  const tables = (await db.prepare(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN ('news_items', 'news_items_new')"
  ).all()).results || [];
  const cur = tables.find((t) => t.name === "news_items");
  const staged = tables.find((t) => t.name === "news_items_new");
  if (staged && !cur) {
    await db.prepare("ALTER TABLE news_items_new RENAME TO news_items").run();
    await ensureIndexes();
    if (db) newsSchemaReadyByDb.add(db);
    return;
  }
  if (staged && cur) {
    await copyIntoNew(cur.sql);
    await ensureIndexes();
    if (db) newsSchemaReadyByDb.add(db);
    return;
  }
  if (!cur) { await db.prepare(NEWS_DDL).run(); await ensureIndexes(); if (db) newsSchemaReadyByDb.add(db); return; }
  if (/link TEXT NOT NULL UNIQUE/.test(cur.sql || "") || !/\buser_id\b/.test(cur.sql || "")) {
    await db.prepare(NEWS_DDL.replace("news_items", "news_items_new")).run();
    await copyIntoNew(cur.sql);
    await ensureIndexes();
    if (db) newsSchemaReadyByDb.add(db);
    return;
  }
  for (const col of ["rank", "batch"]) {
    try { await db.prepare(`ALTER TABLE news_items ADD COLUMN ${col} INTEGER`).run(); }
    catch { /* 이미 있음 */ }
  }
  await ensureIndexes();
  if (db) newsSchemaReadyByDb.add(db);
}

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
const rssField = (item, name) => {
  const m = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decodeXmlEntities(m[1]) : "";
};

export function parseRssItems(xml, { source = null, tag = null, must = null } = {}) {
  const items = [];
  for (const m of String(xml).matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)) {
    if (items.length >= 12) break;
    const raw = m[1];
    let title = rssField(raw, "title");
    let link = safePublicHttpUrl(rssField(raw, "link"));
    if (!title || !link) continue;
    const apiclick = link.match(/bing\.com\/news\/apiclick\.aspx\?(?:[^#]*&)?url=([^&]+)/);
    if (apiclick) {
      try {
        const decoded = safePublicHttpUrl(decodeURIComponent(apiclick[1]));
        if (!decoded) continue;
        link = decoded;
      } catch { continue; }
    }
    if (must && !must.test(title)) continue;
    if (/^\[알림\]/.test(title) || /저작권 고지/.test(title)) continue;
    let src = source || rssField(raw, "source") || rssField(raw, "News:Source")
      || rssField(raw, "dc:creator") || null;
    if (src) src = src.replace(/\s+on MSN$/i, "");
    if (src && title.endsWith(` - ${src}`)) title = title.slice(0, -(src.length + 3)).trim();
    if (!src) src = tag || null;
    const pub = Date.parse(rssField(raw, "pubDate") || rssField(raw, "dc:date") || "");
    items.push({
      title, link, source: src, tag,
      description: rssField(raw, "description").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
      published_at: Number.isFinite(pub) ? new Date(pub).toISOString() : null,
    });
  }
  return items;
}

// 구글 트렌드 RSS 파싱 → 순위 순서 그대로. 사이트 워커 parseTrendsItems와 동일 규칙,
// 정리 입력용으로 관련 기사 요약(ht:news_item_snippet)을 description에 담는다.
export function parseTrendsItems(xml) {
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
    const snippet = news ? rssField(news, "ht:news_item_snippet") : "";
    const pub = Date.parse(rssField(raw, "pubDate") || rssField(raw, "dc:date") || "");
    const safeLink = safePublicHttpUrl(artUrl) || safePublicHttpUrl(rssField(raw, "link"))
      || "https://trends.google.com/trending?geo=KR";
    items.push({
      title: artTitle || keyword,
      link: safeLink,
      source: artSource || "구글 트렌드",
      tag: `${rank}위 ${keyword}`,
      rank,
      description: snippet.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
      published_at: Number.isFinite(pub) ? new Date(pub).toISOString() : null,
    });
  }
  return items;
}

const newsKey = (it) => it.title.toLowerCase().replace(/[\s\p{P}]/gu, "");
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

export function mergeNews(lists, perTagCap, limit = CANDIDATES_PER_TAB) {
  const keys = [], all = [];
  for (const list of lists) for (const it of list) {
    const k = newsKey(it);
    if (!k || keys.some((seen) => titleSimilar(seen, k))) continue;
    keys.push(k); all.push(it);
  }
  all.sort((a, b) => String(b.published_at || "").localeCompare(String(a.published_at || "")));
  const picked = [], counts = new Map();
  for (const it of all) {
    if (picked.length >= limit) break;
    const capKey = it.tag || it.source || "";
    if ((counts.get(capKey) || 0) >= perTagCap) continue;
    counts.set(capKey, (counts.get(capKey) || 0) + 1);
    picked.push(it);
  }
  for (const it of all) {
    if (picked.length >= limit) break;
    if (!picked.includes(it)) picked.push(it);
  }
  picked.sort((a, b) => String(b.published_at || "").localeCompare(String(a.published_at || "")));
  return picked;
}

async function fetchSources(sources, fetchFn) {
  // 같은 호스트는 순차 (구글/Bing 병렬 차단 방지), 다른 호스트만 병렬
  const settled = new Array(sources.length);
  const byHost = new Map();
  sources.forEach((src, i) => {
    let host = src.url;
    try { host = new URL(src.url).host; } catch { /* 그대로 */ }
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(i);
  });
  await Promise.all([...byHost.values()].map(async (idxs) => {
    for (const i of idxs) {
      try {
        const r = await fetchFn(sources[i].url, {
          headers: { "user-agent": "Mozilla/5.0 (compatible; KDJ-Lighthouse/1.0)" },
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) throw new Error(`rss ${r.status}`);
        const xml = await readResponseTextLimited(r, 2 * 1024 * 1024);
        settled[i] = sources[i].kind === "trends"
          ? parseTrendsItems(xml)
          : parseRssItems(xml, sources[i]);
      } catch { settled[i] = []; }
    }
  }));
  return settled;
}

// 기사 본문 추출: 스크립트·내비 제거 후 문단 텍스트만 모은다 (전문 저장 아님, 정리 입력용)
export function extractArticleText(html) {
  let text = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, " ");
  const og = text.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] || "";
  const paras = [...text.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi)]
    .map((m) => decodeXmlEntities(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 40 && !/저작권|무단전재|재배포 금지/.test(p));
  const body = paras.join("\n\n");
  return (body.length >= 300 ? body : [decodeXmlEntities(og), body].filter(Boolean).join("\n\n"))
    .slice(0, 7000);
}

async function fetchArticleText(link, fetchFn) {
  try {
    let cur = safePublicHttpUrl(link);
    for (let hop = 0; cur && hop < 4; hop++) {
      const r = await fetchFn(cur, {
        headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36" },
        signal: AbortSignal.timeout(8000),
        redirect: "manual",
      });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers?.get?.("location");
        if (!loc) return "";
        cur = safePublicHttpUrl(new URL(loc, cur).href);
        continue;
      }
      if (!r.ok) return "";
      const ct = (r.headers?.get?.("content-type") || "").toLowerCase();
      if (ct && !ct.includes("html") && !ct.includes("text/plain") && !ct.includes("xml")) return "";
      return extractArticleText(await readResponseTextLimited(r, 1024 * 1024));
    }
    return "";
  } catch { return ""; }
}

// 2026-12-20 실측 비교: qwen3-30b는 2026-11-20 deprecated로 실패.
// llama-4-scout가 한국어 품질(외국어 혼입 없음·수치/인용 보존)과
// 뉴런 비용(건당 ~35, llama-3.3은 ~138) 모두 가장 좋아 1순위.
const AI_MODELS = [
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-3.1-8b-instruct-fp8",
];
let workingModel = null;

export function summaryPrompt(item, body) {
  return [
    "다음 뉴스 기사를 한국어로 정리해줘. 과하게 짧게 요약하지는 말되 군더더기 없이, 핵심 수치·맥락·주요 인용을 살려서 읽을 가치가 있게 정리해.",
    "반드시 한국어 문장으로만 써. 중국어·베트남어·일본어 등 외국어 단어를 섞지 마 (종목 티커·고유명사·단위는 예외).",
    "영어 기사면 한국어로 번역해서 정리해. 기사에 없는 내용·연도·수치를 지어내지 말고, 기사와 무관한 일반론을 덧붙이지 마. 전문을 그대로 복사하지 마.",
    "아래 형식 그대로 출력해:",
    "## 핵심",
    "(한두 문장으로 이 기사의 핵심)",
    "## 정리",
    "(2~4개 문단. 배경, 구체적 수치와 사실, 관계자 발언·인용, 전망이나 쟁점을 나눠서)",
    "## 왜 중요한가",
    item.tab === "popular"
      ? "(이 검색어가 왜 화제가 됐고 지금 어떤 상황인지 2~3문장)"
      : item.tag && (!item.tab || item.tab === "stocks")
        ? `(${item.tag} 보유자 관점에서 이 소식이 왜 중요한지 2~3문장)`
        : "(이 소식이 시장·생활에 왜 중요한지 2~3문장)",
    "",
    `제목: ${item.title}`,
    `출처: ${item.source || "-"}`,
    "본문:",
    body || item.description || "(본문을 가져오지 못함 — 제목과 설명만으로 정리)",
  ].join("\n");
}

// 정리본 품질 게이트: 외국어 문자(가나·키릴·한자·베트남어) 혼입이나
// 형식 누락·과도한 길이면 다음 모델로 넘긴다
export function summaryQualityOk(text) {
  if (!text || text.length < 200 || text.length > 1800) return false;
  if (!text.includes("핵심") || !text.includes("정리")) return false;
  const foreign = (text.match(/[぀-ヿЀ-ӿ一-鿿ăâđêôơưĂÂĐÊÔƠƯ]/g) || []).length;
  return foreign <= 3;
}

async function summarizeWithAi(env, item, body) {
  if (!env.AI?.run) return null;
  const models = workingModel
    ? [workingModel, ...AI_MODELS.filter((m) => m !== workingModel)]
    : AI_MODELS;
  for (const model of models) {
    try {
      const out = await env.AI.run(model, {
        messages: [
          { role: "system", content: "너는 한국어 뉴스 편집자다. 정확하고 풍부하게 정리하되 과장하지 않는다." },
          { role: "user", content: summaryPrompt(item, body) },
        ],
        max_tokens: 850,
        temperature: 0.3,
      });
      const text = String(out?.response || "")
        .replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      if (summaryQualityOk(text)) {
        workingModel = model;
        return { summary: text, kind: `ai:${model.split("/").pop()}` };
      }
    } catch { /* 다음 모델 시도 */ }
  }
  return null;
}

// AI 실패 시 폴백: 설명·본문 앞부분을 그대로 정리본으로 (번역은 못 함)
export function extractiveSummary(item, body) {
  const paras = (body || item.description || "")
    .split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const core = (item.description || paras[0] || item.title).slice(0, 300);
  const rest = paras.filter((p) => p !== core).slice(0, 4).join("\n\n").slice(0, 1600);
  return {
    summary: `## 핵심\n${core}${rest ? `\n\n## 정리\n${rest}` : ""}`,
    kind: "extract",
  };
}

export async function collectNews(env, fetchFn = fetch) {
  const db = env.DB;
  await ensureNewsSchema(db);
  await db.prepare(
    `DELETE FROM news_items WHERE collected_at < datetime('now', '-${RETENTION_DAYS} days')`
  ).run();

  const candidates = [];
  // 인기를 먼저 처리해 정리 상한에 걸려도 순위 건이 모달로 열리게 한다.
  // 공용 탭(popular/macro/domestic)은 user_id=0, 종목(stocks)은 사용자별 user_id로 분리 저장한다.
  for (const tab of ["popular", "stocks", "macro", "domestic"]) {
    if (tab === "stocks") {
      const groups = await newsStockSourceGroups(db);
      for (const { userId, sources } of groups) {
        const lists = await fetchSources(sources, fetchFn);
        const filtered = lists.map((l) => l.filter((it) => /[가-힣]/.test(it.title)));
        for (const it of mergeNews(filtered, PER_SOURCE_CAP.stocks))
          candidates.push({ user_id: userId, tab, ...it });
      }
      continue;
    }
    const lists = await fetchSources(NEWS_SOURCES[tab], fetchFn);
    if (tab === "popular") {
      // 순위가 곧 정렬이라 합병·시간순 정렬 없이 상위 7건 그대로
      for (const it of lists.flat().slice(0, NEWS_LIMIT))
        candidates.push({ user_id: 0, tab, ...it });
      continue;
    }
    for (const it of mergeNews(lists, PER_SOURCE_CAP[tab]))
      candidates.push({ user_id: 0, tab, ...it });
  }

  // 이미 저장된 (user_id, tab, link)는 1회 조회로 일괄 판별 (N+1 제거).
  // 인기는 이미 저장된 건도 순위·태그·수집 시각을 배치 갱신해 최신 순위 배치를 유지한다
  // (기존 정리본은 유지하고 다시 만들지 않는다).
  const existingRows = (await db.prepare("SELECT user_id, tab, link FROM news_items").all()).results || [];
  const seenKeys = new Set(existingRows.map((r) => `${r.user_id}\0${r.tab}\0${r.link}`));
  const fresh = [];
  const seenPopular = [];
  const batch = Date.now(); // 이번 수집 배치 (인기 최신 순위 묶음 식별)
  for (const it of candidates) {
    const key = `${it.user_id}\0${it.tab}\0${it.link}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      fresh.push(it);
      continue;
    }
    if (it.tab === "popular") seenPopular.push(it);
  }

  if (seenPopular.length) {
    const popularStmts = seenPopular.map((it) => db.prepare(
      `INSERT INTO news_items (user_id, tab, title, source, tag, link, published_at, rank, batch, collected_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id, tab, link) DO UPDATE SET
         title = excluded.title,
         source = excluded.source,
         tag = excluded.tag,
         rank = excluded.rank,
         batch = excluded.batch,
         published_at = excluded.published_at,
         collected_at = datetime('now')`
    ).bind(it.user_id, it.tab, it.title, it.source, it.tag, it.link, it.published_at, it.rank ?? null, batch));
    if (typeof db.batch === "function") await db.batch(popularStmts);
    else for (const s of popularStmts) await s.run();
  }

  let stored = 0, aiCount = 0;
  for (const it of fresh.slice(0, MAX_SUMMARIZE_PER_RUN)) {
    const body = await fetchArticleText(it.link, fetchFn);
    const result = await summarizeWithAi(env, it, body)
      || extractiveSummary(it, body);
    if (result.kind.startsWith("ai:")) aiCount++;
    await db.prepare(
      `INSERT INTO news_items
         (user_id, tab, title, source, tag, link, summary, summary_kind, published_at, rank, batch)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, tab, link) DO UPDATE SET
         title = excluded.title,
         source = excluded.source,
         tag = excluded.tag,
         published_at = excluded.published_at,
         rank = COALESCE(excluded.rank, news_items.rank),
         batch = COALESCE(excluded.batch, news_items.batch),
         collected_at = datetime('now')`
    ).bind(it.user_id, it.tab, it.title, it.source, it.tag, it.link,
      result.summary, result.kind, it.published_at, it.rank ?? null,
      it.tab === "popular" ? batch : null).run();
    stored++;
  }
  return {
    candidates: candidates.length,
    fresh: fresh.length,
    stored,
    ai: aiCount,
    model: workingModel,
    skipped_over_cap: Math.max(0, fresh.length - MAX_SUMMARIZE_PER_RUN),
  };
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(collectNews(env).catch((e) => console.error("[news-cron]", e)));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const keyOk = (() => {
      const given = request.headers.get("x-cron-key") || "";
      const want = env.CRON_KEY || "";
      if (!want || given.length !== want.length) return false;
      let diff = 0;
      for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
      return diff === 0;
    })();
    // 모델 진단용 (CRON_KEY 필요): 후보 모델을 고정 샘플 기사로 테스트
    if (url.pathname === "/test-model" && request.method === "POST" && keyOk) {
      try {
        const { model, max_tokens } = await request.json();
        if (!AI_MODELS.includes(model)) {
          return Response.json({ ok: false, error: "model not allowed" }, { status: 400 });
        }
        const item = { title: "가상 기업 분기 매출 시장 예상 상회", source: "예시신문", tag: "TEST" };
        const body = "가상 기업은 분기 매출이 시장 예상치를 웃돌았다고 발표했다. 주요 부문 매출이 전년 동기 대비 늘었고 영업이익률도 개선됐다. 경영진은 수요가 공급을 앞지르고 있다며 다음 분기 가이던스를 상향한다고 말했다.";
        const started = Date.now();
        const out = await env.AI.run(model, {
          messages: [
            { role: "system", content: "너는 한국어 뉴스 편집자다. 정확하고 풍부하게 정리하되 과장하지 않는다." },
            { role: "user", content: summaryPrompt(item, body) },
          ],
          max_tokens: Math.min(Math.max(Number(max_tokens) || 1100, 1), 1500),
          temperature: 0.3,
        });
        const text = String(out?.response || "");
        return Response.json({ ok: true, model, ms: Date.now() - started,
          raw_len: text.length,
          stripped_len: text.replace(/<think>[\s\S]*?<\/think>/g, "").trim().length,
          usage: out?.usage || null, text: text.slice(0, 3000) });
      } catch (e) {
        return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
      }
    }
    if (url.pathname === "/run" && request.method === "POST" && keyOk) {
      try {
        const result = await collectNews(env);
        return Response.json({ ok: true, ...result });
      } catch (e) {
        return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
      }
    }
    return Response.json({ ok: true, service: "kdj-news-cron" });
  },
};
