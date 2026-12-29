// 홈 대시보드 뷰
import {
  $, $$, esc, won, wonShort, pct, api, showView, iso,
  loadReports, reportSeries, loadExpensesMonth, loadSettings, DOW, todayIso, expenseNet,
  cardPerfRows, cardPerfTotal, downloadCardPerfMarkdown,
} from "../core.js";
import { card, lineChart, mountLineCharts, skeletonRows, weatherIcon, moonPhaseName, openInfoModal } from "../ui.js";
import { statBlock, segTabs, pageHead, cardPerfExportButton } from "../components.js";
import { computeMonthBudgetStats, tierLabel } from "../domain/finance-math.js";
import { createCalendar, dayListHtml, upcomingHtml } from "./calendar.js";

// ---------- 날씨 (설정 장소 현재 + 주간, 1:3) ----------
const tempText = (v) => (v == null ? "-" : `${Math.round(v)}°`);

function weatherAsOfText(weather) {
  if (!weather?.as_of) return "";
  const d = new Date(weather.as_of);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  const base = `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} 기준`;
  const src = weather.source === "apple-weather" ? " · Apple Weather" : "";
  return weather.stale ? `${base}${src} · 갱신 실패로 마지막 값 표시` : `${base}${src}`;
}

const hhmm = (v) => {
  const m = String(v || "").match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
};

function weatherCurrentHtml(loc) {
  const c = loc.current || {};
  const today = loc.daily?.[0];
  const sunset = hhmm(today?.sunset);
  const sunrise = hhmm(today?.sunrise);
  let night = c.is_day === false || c.is_day === 0;
  if (c.is_day == null && sunset && sunrise) {
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    night = hm < sunrise || hm >= sunset;
  }
  return `
    <div class="weather-now-main">
      <span class="weather-now-icon">${weatherIcon(c.icon, 44, { night })}</span>
      <div>
        <div class="weather-now-temp">${tempText(c.temp)}</div>
        <div class="weather-now-label">${esc(c.label || "")}${night && (c.icon === "clear" || c.icon === "partly")
          ? ` <span class="weather-moon-name">${moonPhaseName()}</span>` : ""}</div>
      </div>
    </div>
    <div class="weather-now-sub">
      ${today ? `최저 ${tempText(today.min)} · 최고 ${tempText(today.max)}<br>` : ""}
      체감 ${tempText(c.feels)} · 습도 ${c.humidity == null ? "-" : Math.round(c.humidity) + "%"} · 바람 ${c.wind == null ? "-" : c.wind + "km/h"}${sunset ? `<br>일몰 ${sunset}` : ""}
    </div>`;
}

function weatherWeeklyHtml(loc) {
  const today = todayIso();
  const daily = [...(loc.daily || [])];
  // wttr.in 폴백은 3일치만 준다. 7열 그리드 나머지가 공란으로 보이지 않게
  // 예보 범위 밖 날짜는 날짜·요일 + "예보 없음" 자리로 채운다.
  const lastDate = daily.length ? new Date(daily[daily.length - 1].date + "T00:00:00") : null;
  if (lastDate && !Number.isNaN(lastDate.getTime())) {
    const p = (n) => String(n).padStart(2, "0");
    while (daily.length < 7) {
      lastDate.setDate(lastDate.getDate() + 1);
      daily.push({
        date: `${lastDate.getFullYear()}-${p(lastDate.getMonth() + 1)}-${p(lastDate.getDate())}`,
        missing: true,
      });
    }
  }
  return `<div class="weather-week">${daily.map((d) => {
    const date = new Date(d.date + "T00:00:00");
    const dow = Number.isNaN(date.getTime()) ? "" : DOW[date.getDay()];
    const md = Number.isNaN(date.getTime()) ? d.date : `${date.getMonth() + 1}/${date.getDate()}`;
    if (d.missing) {
      return `<div class="weather-day weather-day-missing">
      <div class="weather-day-dow">${esc(dow)}</div>
      <div class="weather-day-date">${esc(md)}</div>
      <span class="weather-day-icon" aria-hidden="true"></span>
      <div class="weather-day-label">예보 없음</div>
      <div class="weather-day-temp">-</div>
      <div class="weather-day-pop"></div>
    </div>`;
    }
    return `<div class="weather-day${d.date === today ? " today" : ""}">
      <div class="weather-day-dow">${d.date === today ? "오늘" : esc(dow)}</div>
      <div class="weather-day-date">${esc(md)}</div>
      <span class="weather-day-icon">${weatherIcon(d.icon, 26)}</span>
      <div class="weather-day-label">${esc(d.label || "")}</div>
      <div class="weather-day-temp"><b class="pos">${tempText(d.max)}</b> <span class="neg">${tempText(d.min)}</span></div>
      <div class="weather-day-pop">${d.pop == null ? "" : `강수 ${Math.round(d.pop)}%`}</div>
    </div>`;
  }).join("")}</div>`;
}

const worklogShortcutHtml = `<button type="button" class="card worklog-shortcut" data-note-link="252"
    aria-label="일일 업무 일지 바로가기">
    <span class="stat-label">업무</span>
    <span class="worklog-shortcut-title">일일 업무 일지</span>
    <span class="worklog-shortcut-go">바로가기 <span aria-hidden="true">→</span></span>
  </button>`;

function weatherHtml(weather) {
  if (!weather?.locations?.length) {
    return `<div class="grid weather-grid">
      <div class="card stat-card weather-card weather-now-card">
        <div class="stat-label">현재 날씨</div>
        <div class="stat-value">-</div>
        <div class="stat-sub">날씨를 가져오지 못했습니다</div>
      </div>
      <div class="card weather-card weather-week-card">
        <div class="stat-label">주간 날씨</div>
        <div class="stat-sub" style="margin-top:12px">날씨를 가져오지 못했습니다</div>
      </div>
      ${worklogShortcutHtml}
    </div>`;
  }
  const first = weather.locations[0];
  return `<div class="grid weather-grid">
    <div class="card stat-card weather-card weather-now-card">
      <div class="fx-head">
        <div class="stat-label">현재 날씨</div>
        <div class="seg seg-mini" id="weather-toggle" role="tablist" aria-label="날씨 지역 전환">
          ${weather.locations.map((l, i) =>
            `<button type="button" data-weather-loc="${esc(l.id)}" class="${i === 0 ? "active" : ""}">${esc(l.name)}</button>`).join("")}
        </div>
      </div>
      <div id="weather-now">${weatherCurrentHtml(first)}</div>
      <div class="weather-asof">${esc(weatherAsOfText(weather))}</div>
    </div>
    <div class="card weather-card weather-week-card">
      <div class="stat-label">주간 날씨 · <span id="weather-week-loc">${esc(first.name)}</span></div>
      <div id="weather-week">${weatherWeeklyHtml(first)}</div>
    </div>
    ${worklogShortcutHtml}
  </div>`;
}

// ---------- 뉴스 (종목 / 경제 / 국내 / 인기 탭, 카드만 비동기) ----------
const NEWS_TABS = [
  { id: "stocks", label: "종목" },
  { id: "macro", label: "경제" },
  { id: "domestic", label: "국내" },
  { id: "popular", label: "인기" },
];
const newsTabCache = new Map(); // 탭 재전환 시 재호출 방지 (서버는 30분 캐시+SWR)

function relTime(isoStr) {
  const t = Date.parse(isoStr || "");
  if (!Number.isFinite(t)) return "";
  const diff = Date.now() - t;
  if (diff < 60 * 1000) return "방금 전";
  if (diff < 3600 * 1000) return `${Math.floor(diff / 60000)}분 전`;
  if (diff < 86400 * 1000) return `${Math.floor(diff / 3600000)}시간 전`;
  if (diff < 7 * 86400 * 1000) return `${Math.floor(diff / 86400000)}일 전`;
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

const safeNewsLink = (u) => /^https?:\/\//i.test(String(u || "")) ? u : "#";
function newsListHtml(items) {
  if (!items?.length) return `<div class="stat-sub">표시할 뉴스가 없습니다</div>`;
  return `<ul class="news-list">${items.map((it, i) => `
    <li><a class="news-item" href="${esc(safeNewsLink(it.link))}" target="_blank" rel="noopener noreferrer"
      ${it.summary ? `data-news-idx="${i}"` : ""}>
      ${(it.source || it.tag) ? `<span class="news-tag">${esc(it.source || it.tag)}</span>` : ""}
      ${it.tag && it.tag !== it.source ? `<span class="news-tag news-tag-sub">${esc(it.tag)}</span>` : ""}
      <span class="news-title">${esc(it.title)}</span>
      <span class="news-meta">${esc(relTime(it.published_at))}</span>
    </a></li>`).join("")}</ul>`;
}

// 정리본(## 제목 / 문단 / - 목록)을 모달 본문 HTML로. 전부 이스케이프.
function newsSummaryHtml(summary) {
  const out = [];
  let list = null;
  const flushList = () => {
    if (list) { out.push(`<ul class="news-summary-list">${list.join("")}</ul>`); list = null; }
  };
  for (const raw of String(summary || "").split(/\n/)) {
    const line = raw.trim();
    if (!line) { flushList(); continue; }
    if (line.startsWith("## ")) {
      flushList();
      out.push(`<h4 class="news-summary-head">${esc(line.slice(3))}</h4>`);
    } else if (line.startsWith("- ") || line.startsWith("• ")) {
      (list ||= []).push(`<li>${esc(line.slice(2))}</li>`);
    } else {
      flushList();
      out.push(`<p class="news-summary-p">${esc(line)}</p>`);
    }
  }
  flushList();
  return out.join("");
}

function openNewsModal(it) {
  const sub = [it.source, it.tag && it.tag !== it.source ? it.tag : null,
    relTime(it.published_at)].filter(Boolean).join(" · ");
  openInfoModal({
    title: it.title,
    sub,
    bodyHtml: `<div class="news-summary">${newsSummaryHtml(it.summary)}</div>
      <p class="news-origin"><a href="${esc(safeNewsLink(it.link))}" target="_blank" rel="noopener noreferrer">원문 보기 ↗</a></p>`,
  });
}

function bindNewsItems(body, items) {
  body.querySelectorAll("[data-news-idx]").forEach((a) =>
    a.addEventListener("click", (e) => {
      const it = items[Number(a.dataset.newsIdx)];
      if (!it?.summary) return;
      e.preventDefault();
      openNewsModal(it);
    }));
}

function mountNews(el) {
  const body = $("#home-news-body", el);
  if (!body) return;
  let current = "stocks";
  const inFlight = new Map();
  const fetchTab = (tab) => {
    if (newsTabCache.has(tab)) return Promise.resolve(newsTabCache.get(tab));
    if (inFlight.has(tab)) return inFlight.get(tab);
    const p = (async () => {
      try {
        const d = await api(`/api/news?tab=${tab}`);
        newsTabCache.set(tab, d.items || []);
      } catch {
        // 서버가 첫 조회에서 실패하면 한 번만 재시도 (캐시가 차면 이후는 즉시)
        await new Promise((r) => setTimeout(r, 2000));
        const d = await api(`/api/news?tab=${tab}`);
        newsTabCache.set(tab, d.items || []);
      }
      return newsTabCache.get(tab);
    })().finally(() => { inFlight.delete(tab); });
    inFlight.set(tab, p);
    return p;
  };
  const load = async (tab) => {
    current = tab;
    if (newsTabCache.has(tab)) {
      body.innerHTML = newsListHtml(newsTabCache.get(tab));
      bindNewsItems(body, newsTabCache.get(tab));
      return;
    }
    body.innerHTML = skeletonRows(5);
    try {
      const items = await fetchTab(tab);
      if (current === tab && body.isConnected) {
        body.innerHTML = newsListHtml(items);
        bindNewsItems(body, items);
      }
    } catch {
      if (current === tab && body.isConnected) {
        body.innerHTML = `<div class="stat-sub">뉴스를 불러오지 못했습니다</div>`;
      }
    }
  };
  $$("#home-news-tabs button", el).forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.newsTab === current) return;
      $$("#home-news-tabs button", el).forEach((b) => b.classList.toggle("active", b === btn));
      load(btn.dataset.newsTab);
    });
  });
  load("stocks").then(() => {
    // 나머지 탭은 유휴 시간에 미리 불러와 탭 전환 시 즉시 표시
    const prefetch = () => {
      for (const t of NEWS_TABS) {
        if (t.id !== "stocks") fetchTab(t.id).catch(() => {});
      }
    };
    if (window.requestIdleCallback) requestIdleCallback(prefetch, { timeout: 3000 });
    else setTimeout(prefetch, 1000);
  });
}

// ---------- 남은 돈 · 카드 실적 (지출 화면과 같은 산식) ----------
async function mountBudget(el) {
  const body = $("#home-budget-body", el);
  if (!body) return;
  try {
    const curMonth = todayIso().slice(0, 7);
    const [monthData, settings] = await Promise.all([
      loadExpensesMonth(curMonth, { includeSummary: true }),
      loadSettings(),
    ]);
    const all = monthData?.expenses || [];
    if (!body.isConnected) return;
    const budgetSetting = Number(settings.month_budget);
    const monthBudget = Number.isFinite(budgetSetting) && budgetSetting > 0 ? budgetSetting : null;
    const {
      totalNet, perf, remain, dayLeft, dailyLimit, usedRatio, nextTier, curTier, perfRatio,
    } = computeMonthBudgetStats(all, curMonth, monthBudget);
    body.innerHTML = `
      ${statBlock({
        label: `남은 돈 · 월 예산 ${monthBudget == null ? "미설정" : won(monthBudget)}`,
        value: remain == null ? "—" : won(remain),
        valueCls: remain != null && remain < 0 ? "pos" : "",
        sub: `총실지출 ${won(totalNet)}${dailyLimit != null ? ` · 하루 한도 ${won(dailyLimit)} (남은 ${dayLeft}일)` : ""}`,
        bar: { ratio: usedRatio, fillCls: remain != null && remain < 0 ? "over" : "", trackCls: "home-budget-track" },
      })}
      <div class="home-perf">
        ${statBlock({
          label: `카드 실적${curTier ? ` · ${tierLabel(curTier)} 구간` : ""}`,
          value: won(perf),
          sub: nextTier ? `다음 구간(${tierLabel(nextTier)})까지 ${won(nextTier - perf)}` : "최고 구간(100만) 달성",
          bar: { ratio: perfRatio, fillCls: "home-perf-fill", trackCls: "home-budget-track" },
          actionHtml: cardPerfExportButton(),
        })}
      </div>`;
    $("[data-card-perf-export]", body)?.addEventListener("click", (e) => {
      e.stopPropagation();
      downloadCardPerfMarkdown(all, curMonth);
    });
  } catch {
    if (body.isConnected) body.innerHTML = `<div class="stat-sub">지출 데이터를 불러오지 못했습니다</div>`;
  }
}

let homeRenderSeq = 0;
export async function renderHome() {
  const el = $("#view-home");
  const seq = ++homeRenderSeq;
  const alive = () => seq === homeRenderSeq && el.isConnected;
  // 고정 제목·카드 제목·탭은 즉시, 불러오는 값만 자리별 스켈레톤으로 둔다.
  // 각 데이터는 도착하는 대로 자기 자리만 채운다 (다른 자리를 기다리지 않는다).
  el.innerHTML = `
    ${pageHead("홈", "오늘 일정·날씨·뉴스와 자산 요약")}
    <div id="home-weather"><div class="grid weather-grid">
      <div class="card stat-card weather-card weather-now-card">
        <div class="stat-label">현재 날씨</div>
        <div class="skel skel-line" style="width:45%;height:40px;margin-top:16px"></div>
        <div class="skel skel-line" style="width:80%;height:12px;margin-top:14px"></div>
        <div class="skel skel-line" style="width:65%;height:12px;margin-top:8px"></div>
      </div>
      <div class="card weather-card weather-week-card">
        <div class="stat-label">주간 날씨</div>
        <div class="skel skel-chart" style="height:120px;margin-top:12px"></div>
      </div>
      <div class="card worklog-shortcut-skel" aria-hidden="true">
        <div class="skel skel-line" style="width:36px;height:12px"></div>
        <div class="skel skel-line" style="width:80%;height:16px;margin-top:12px"></div>
      </div>
    </div></div>
    <div class="grid grid-main stack">
      <div class="card">
        <div class="fx-head home-news-head">
          <h3 class="card-title">뉴스</h3>
          ${segTabs(NEWS_TABS, NEWS_TABS[0].id, { dataAttr: "news-tab", id: "home-news-tabs", label: "뉴스 탭" })}
        </div>
        <div id="home-news-body">${skeletonRows(5)}</div>
      </div>
      <div class="card home-budget-card" id="home-budget-card" role="link" tabindex="0" title="지출 화면으로 이동">
        <div id="home-budget-body">${skeletonRows(4)}</div>
      </div>
    </div>
    <div class="grid grid-main stack">
      <div class="card"><div id="home-cal">${skeletonRows(6)}</div></div>
      <div style="display:flex;flex-direction:column;gap:16px">
        <div class="card" id="home-day">${skeletonRows(3)}</div>
        ${card("다가오는 일정", "앞으로 2주", '<div id="home-upcoming">' + skeletonRows(4) + '</div>')}
      </div>
    </div>
    <div class="grid grid-2 stack">
      ${card("총평가금 추이", "총수익률 리포트 기준", '<div id="home-chart-eval"><div class="skel skel-chart" style="height:220px"></div></div>')}
      ${card("총수익률 추이", "환율 고려", '<div id="home-chart-rate"><div class="skel skel-chart" style="height:220px"></div></div>')}
    </div>`;
  mountNews(el);
  mountBudget(el);
  const budgetCard = $("#home-budget-card", el);
  budgetCard?.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-card-perf-export]")) return;
    showView("expenses");
  });
  budgetCard?.addEventListener("keydown", (e) => {
    if (e.target.closest?.("[data-card-perf-export]")) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showView("expenses"); }
  });
  const weatherDone = api("/api/weather").catch(() => null).then((weather) => {
    if (!alive()) return;
    const box = $("#home-weather", el);
    if (!box) return;
    box.innerHTML = weatherHtml(weather);
    if (weather?.locations?.length) {
      $$("#weather-toggle button", el).forEach((btn) => {
        btn.addEventListener("click", () => {
          const loc = weather.locations.find((l) => l.id === btn.dataset.weatherLoc);
          if (!loc || btn.classList.contains("active")) return;
          $$("#weather-toggle button", el).forEach((b) => b.classList.toggle("active", b === btn));
          $("#weather-now", el).innerHTML = weatherCurrentHtml(loc);
          $("#weather-week", el).innerHTML = weatherWeeklyHtml(loc);
          $("#weather-week-loc", el).textContent = loc.name;
        });
      });
    }
  });
  const reportsDone = loadReports().then((reports) => {
    if (!alive()) return;
    const evalBox = $("#home-chart-eval", el);
    const rateBox = $("#home-chart-rate", el);
    if (evalBox) evalBox.innerHTML =
      lineChart(reportSeries(reports, "total_eval_krw"), { fmt: (v) => wonShort(v) + "원" });
    if (rateBox) rateBox.innerHTML =
      lineChart(reportSeries(reports, "return_rate"), { fmt: (v) => pct(v, 1), color: "#1e40af", zeroLine: true });
    mountLineCharts(el);
  }).catch(() => {
    if (!alive()) return;
    for (const id of ["#home-chart-eval", "#home-chart-rate"]) {
      const box = $(id, el);
      if (box) box.innerHTML = `<div class="stat-sub">리포트 데이터를 불러오지 못했습니다</div>`;
    }
  });
  const dayEl = $("#home-day", el);
  const cal = createCalendar($("#home-cal", el), {
    categoryFilter: true,
    filterName: "home-cal-cat",
    onSelect: (day, evs) => { dayEl.innerHTML = dayListHtml(day, evs); },
  });
  cal.render(); // 날짜 격자(고정 데이터)는 즉시, 일정 칩은 도착하는 대로 채운다
  const calDone = cal.load().then(async () => {
    if (alive() && dayEl?.isConnected) {
      dayEl.innerHTML = dayListHtml(cal.state.selected, cal.eventsOn(cal.state.selected));
    }
    if (!alive()) return;
    const upEl = $("#home-upcoming", el);
    if (!upEl) return;
    const today = todayIso();
    const end14 = iso(new Date(Date.now() + 14 * 864e5));
    const covered = cal.state.range && cal.state.range.from <= today && cal.state.range.to >= end14;
    try {
      const upcoming = await upcomingHtml(14, {
        foldable: true,
        sourceEvents: covered ? cal.state.rawEvents : null,
      });
      if (alive() && upEl.isConnected) upEl.innerHTML = upcoming;
    } catch {
      if (alive() && upEl.isConnected) {
        upEl.innerHTML = `<div class="stat-sub">일정을 불러오지 못했습니다</div>`;
      }
    }
  }).catch(() => {
    if (alive() && dayEl?.isConnected) {
      dayEl.innerHTML = `<div class="stat-sub">일정을 불러오지 못했습니다</div>`;
    }
  });
  await Promise.all([weatherDone, reportsDone, calDone]);
}
