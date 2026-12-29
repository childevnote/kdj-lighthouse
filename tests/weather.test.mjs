// 날씨 API (Open-Meteo → wttr.in → stale 캐시) + 홈/주식 상단 개편 검증
// 실행: node tests/weather.test.mjs
import { createHmac, generateKeyPairSync } from "node:crypto";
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
const jsonRes = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

async function freshWorker(tag, envOverrides = {}) {
  const sqlite = createTestDb();
  sqlite.prepare("INSERT INTO settings (user_id, key, value) VALUES (1, 'weather_places', ?)")
    .run(JSON.stringify([
      { id: "a", name: "지역A", lat: 37.5, lon: 127.0, wttr: "Seoul" },
      { id: "b", name: "지역B", lat: 35.1, lon: 129.0, wttr: "Busan" },
    ]));
  const env = createEnv(sqlite, envOverrides);
  const worker = (await import(`../public/_worker.js?weather=${tag}`)).default;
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
  return { sqlite, env, call };
}

const omPlace = (temp, code) => ({
  current: {
    time: "2026-12-19T20:45", temperature_2m: temp, relative_humidity_2m: 41,
    apparent_temperature: temp - 2.3, weather_code: code, wind_speed_10m: 8.6,
  },
  daily: {
    time: ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"],
    weather_code: [code, 61, 71, 0, 3, 80, 95],
    temperature_2m_max: [6.1, 4.2, 1.0, 5.5, 7.3, 8.0, 6.6],
    temperature_2m_min: [-3.2, -1.0, -6.4, -4.1, -2.0, 0.5, -0.8],
    precipitation_probability_max: [10, 80, 60, 0, 20, 70, 90],
  },
});

// 1) Open-Meteo 성공: 두 지역·현재·주간·캐시·잠금
{
  const { call } = await freshWorker("om");
  mockFetch((url) => {
    if (url.includes("api.open-meteo.com")) {
      check("설정 좌표 동시 조회",
        url.includes("latitude=37.5,35.1") && url.includes("longitude=127,129"), url);
      return jsonRes([omPlace(2.4, 2), omPlace(1.8, 0)]);
    }
    throw new Error("unexpected " + url);
  });
  let r = await call("GET", "/api/weather");
  check("open-meteo 두 지역", r.status === 200 && r.data.source === "open-meteo" &&
    r.data.locations.length === 2 &&
    r.data.locations[0].name === "지역A" && r.data.locations[1].name === "지역B",
    JSON.stringify(r.data).slice(0, 200));
  check("현재 날씨 값·라벨",
    r.data.locations[0].current.temp === 2.4 &&
    r.data.locations[0].current.label === "구름 조금" &&
    r.data.locations[0].current.icon === "partly" &&
    r.data.locations[1].current.label === "맑음");
  check("주간 7일·최저최고·강수확률",
    r.data.locations[0].daily.length === 7 &&
    r.data.locations[0].daily[1].label === "비" &&
    r.data.locations[0].daily[1].pop === 80 &&
    r.data.locations[0].daily[2].min === -6.4);
  const callsAfterFirst = fetchCalls.length;
  r = await call("GET", "/api/weather");
  check("15분 캐시(재호출 없음)", r.status === 200 && fetchCalls.length === callsAfterFirst);
  r = await call("GET", "/api/weather", { session: false });
  check("비로그인 /api/weather 401", r.status === 401);
  r = await call("GET", "/api/weather", { session: false, token: true });
  check("토큰 GET 허용", r.status === 200);
}

// 2) Open-Meteo 실패 → wttr.in 폴백
{
  const { call } = await freshWorker("wttr");
  const wttrDay = (date, max, min, code, rain) => ({
    date, maxtempC: String(max), mintempC: String(min),
    hourly: Array.from({ length: 8 }, () => ({ weatherCode: String(code), chanceofrain: String(rain) })),
  });
  mockFetch((url) => {
    if (url.includes("api.open-meteo.com")) return jsonRes({}, 503);
    if (url.includes("wttr.in")) {
      return jsonRes({
        current_condition: [{
          temp_C: "3", FeelsLikeC: "0", humidity: "45", windspeedKmph: "11",
          weatherCode: "116", localObsDateTime: "2026-12-19 08:50 PM",
        }],
        weather: [
          wttrDay("2026-12-19", 6, -3, 116, 10),
          wttrDay("2026-12-20", 4, -1, 302, 80),
        ],
      });
    }
    throw new Error("unexpected " + url);
  });
  const r = await call("GET", "/api/weather");
  check("wttr.in 폴백 두 지역", r.status === 200 && r.data.source === "wttr.in" &&
    r.data.locations.length === 2 && r.data.locations[0].current.temp === 3,
    JSON.stringify(r.data).slice(0, 200));
  check("wttr 코드 라벨 변환",
    r.data.locations[0].current.label === "구름 조금" &&
    r.data.locations[0].daily[1].label === "비" &&
    r.data.locations[0].daily[1].pop === 80);
  // 7일 미만(wttr 3일) 응답은 2분만 캐시: 3분 뒤 재호출하면 Open-Meteo부터 다시 시도
  const callsBefore = fetchCalls.length;
  const realNow = Date.now;
  Date.now = () => realNow() + 3 * 60 * 1000;
  try {
    await call("GET", "/api/weather");
  } finally {
    Date.now = realNow;
  }
  check("7일 미만 예보는 짧은 캐시 후 재조회",
    fetchCalls.length > callsBefore &&
    fetchCalls.slice(callsBefore).some((u) => u.includes("api.open-meteo.com")),
    JSON.stringify(fetchCalls.slice(callsBefore)));
}

// 2.5) WeatherKit 설정 시 1순위 (애플 날씨) + 실패 시 Open-Meteo 폴백
{
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const wkEnv = {
    WEATHERKIT_TEAM_ID: "TEAM123456", WEATHERKIT_SERVICE_ID: "com.example.weather",
    WEATHERKIT_KEY_ID: "KEY1234567", WEATHERKIT_PRIVATE_KEY: pem,
  };
  const wkDay = (date, code, min, max, pop) => ({
    forecastStart: `${date}T15:00:00Z`, conditionCode: code,
    temperatureMin: min, temperatureMax: max, precipitationChance: pop,
    sunrise: `${date}T22:42:00Z`, sunset: `${date}T08:12:00Z`,
  });
  const { call } = await freshWorker("wk", wkEnv);
  let authHeader = "";
  mockFetch((url, opts) => {
    if (url.includes("weatherkit.apple.com")) {
      authHeader = opts?.headers?.authorization || "";
      check("weatherkit 좌표·데이터셋", (url.includes("/ko/37.5/127") || url.includes("/ko/35.1/129")) ||
        url.includes("/ko/37.61/126.93"), url);
      return jsonRes({
        currentWeather: {
          temperature: 1.24, temperatureApparent: -1.06, humidity: 0.41,
          windSpeed: 8.64, conditionCode: "PartlyCloudy", daylight: false,
          asOf: "2026-12-20T13:30:00Z",
        },
        forecastDaily: { days: [
          wkDay("2026-12-19", "Clear", -3.24, 6.14, 0.1),
          wkDay("2026-12-20", "Rain", -1.0, 4.2, 0.8),
        ] },
      });
    }
    throw new Error("unexpected " + url);
  });
  const r = await call("GET", "/api/weather");
  check("weatherkit 1순위 두 지역", r.status === 200 && r.data.source === "apple-weather" &&
    r.data.locations.length === 2, JSON.stringify(r.data).slice(0, 200));
  check("weatherkit 값 변환(습도·강수 %·밤·일몰 KST)",
    r.data.locations[0].current.temp === 1.2 &&
    r.data.locations[0].current.humidity === 41 &&
    r.data.locations[0].current.label === "구름 조금" &&
    r.data.locations[0].current.is_day === false &&
    r.data.locations[0].daily[0].date === "2026-12-20" &&
    r.data.locations[0].daily[0].sunset === "17:12" &&
    r.data.locations[0].daily[1].pop === 80 &&
    r.data.locations[0].daily[1].label === "비",
    JSON.stringify(r.data.locations?.[0]).slice(0, 300));
  const jwtParts = authHeader.replace("Bearer ", "").split(".");
  const jwtHeader = JSON.parse(Buffer.from(jwtParts[0], "base64url").toString());
  const jwtPayload = JSON.parse(Buffer.from(jwtParts[1], "base64url").toString());
  check("weatherkit JWT ES256 헤더·페이로드",
    jwtParts.length === 3 && jwtHeader.alg === "ES256" &&
    jwtHeader.kid === "KEY1234567" &&
    jwtHeader.id === "TEAM123456.com.example.weather" &&
    jwtPayload.iss === "TEAM123456" && jwtPayload.sub === "com.example.weather");
}
{
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { call } = await freshWorker("wk-fallback", {
    WEATHERKIT_TEAM_ID: "TEAM123456", WEATHERKIT_SERVICE_ID: "com.example.weather",
    WEATHERKIT_KEY_ID: "KEY1234567",
    WEATHERKIT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
  });
  mockFetch((url) => {
    if (url.includes("weatherkit.apple.com")) return jsonRes({}, 401);
    if (url.includes("api.open-meteo.com")) return jsonRes([omPlace(2.4, 2), omPlace(1.8, 0)]);
    throw new Error("unexpected " + url);
  });
  const r = await call("GET", "/api/weather");
  check("weatherkit 실패 → open-meteo 폴백",
    r.status === 200 && r.data.source === "open-meteo");
}

// 3) 외부 전부 실패 + 캐시 없음 → 502
{
  const { call } = await freshWorker("empty");
  mockFetch(() => { throw new Error("network down"); });
  const r = await call("GET", "/api/weather");
  check("데이터 없음 502", r.status === 502);
}

// 3-1) 타임아웃 AbortSignal 전달 + 타임아웃·깨진 JSON 폴백
{
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { call } = await freshWorker("timeout-json", {
    WEATHERKIT_TEAM_ID: "TEAM123456", WEATHERKIT_SERVICE_ID: "com.example.weather",
    WEATHERKIT_KEY_ID: "KEY1234567",
    WEATHERKIT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
  });
  const signals = [];
  mockFetch((url, opts) => {
    const tag = url.includes("weatherkit") ? "weatherkit" : url.includes("open-meteo") ? "open-meteo" : "wttr";
    signals.push([tag, opts?.signal instanceof AbortSignal]);
    if (tag === "weatherkit") throw new DOMException("The operation timed out.", "TimeoutError");
    if (tag === "open-meteo") return new Response("<html>503</html>", { status: 200 });
    return new Response("{invalid", { status: 200, headers: { "content-type": "application/json" } });
  });
  const r = await call("GET", "/api/weather");
  check("날씨 외부 호출 3종 모두 AbortSignal 타임아웃 전달",
    ["weatherkit", "open-meteo", "wttr"].every((t) => signals.some(([tag, ok]) => tag === t && ok)),
    JSON.stringify(signals));
  check("날씨 타임아웃 + 깨진 응답 전부 실패 → 502", r.status === 502, JSON.stringify(r.data));
}

// 3-2) 크로스유저 캐시 격리 (업스트림 실패 시 타 사용자 stale 장소 누출 방지, p0_fixes 병합)
{
  const { sqlite, env } = await freshWorker("isolation");
  sqlite.prepare("INSERT OR IGNORE INTO users (id, email, display_name) VALUES (2, 'user2@example.com', 'user2')").run();
  sqlite.prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (1, 'weather_places', ?)")
    .run(JSON.stringify([{ id: "busan", name: "부산", lat: 35.1796, lon: 129.0756, wttr: "Busan" }]));
  sqlite.prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (2, 'weather_places', ?)")
    .run(JSON.stringify([{ id: "jeju", name: "제주", lat: 33.4996, lon: 126.5312, wttr: "Jeju" }]));
  const { sessionCookie } = await import("../src/worker/lib/auth.js");
  const wMod = (await import("../public/_worker.js?weather=isolation")).default;
  const c1 = (await sessionCookie(env, 1)).split(";")[0];
  const c2 = (await sessionCookie(env, 2)).split(";")[0];
  mockFetch(() => jsonRes({
    current: { temperature_2m: 15, apparent_temperature: 14, relative_humidity_2m: 50, weather_code: 0, wind_speed_10m: 5, is_day: 1 },
    daily: { time: ["2026-12-26"], weather_code: [0], temperature_2m_max: [18], temperature_2m_min: [10], precipitation_probability_max: [10], sunrise: ["2026-12-26T07:30"], sunset: ["2026-12-26T17:20"] },
  }));
  const r1 = await wMod.fetch(new Request(HOST + "/api/weather", { headers: { cookie: c1 } }), env, {});
  const d1 = await r1.json();
  check("사용자 1 날씨 조회 성공(부산)", r1.status === 200 && d1.locations?.[0]?.id === "busan");
  mockFetch(() => { throw new Error("upstream down"); });
  const r2 = await wMod.fetch(new Request(HOST + "/api/weather", { headers: { cookie: c2 } }), env, {});
  check("업스트림 실패 시 사용자 2에게 사용자 1 캐시(부산) 미누출", r2.status === 502, `status=${r2.status}`);
}

globalThis.fetch = realFetch;

// 4) 홈/주식 상단 개편 (정적 검증)
{
  const home = readFileSync(new URL("../public/js/views/home.js", import.meta.url), "utf8");
  const stocks = readFileSync(new URL("../public/js/views/stocks.js", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  check("홈: 날씨 1:3 + 지역 토글",
    home.includes("weather-grid") && home.includes("weather-toggle") &&
    home.includes("/api/weather") && home.includes("주간 날씨"));
  check("홈: 예보 범위 밖 날짜는 공란 대신 예보 없음 자리",
    home.includes("weather-day-missing") && home.includes("예보 없음") &&
    home.includes("while (daily.length < 7)") &&
    css.includes(".weather-day-missing"));
  check("홈: 요약 카드 4개 제거",
    !home.includes("총평가금\",") && !home.includes("fx-toggle") && !home.includes("loadSummary"));
  check("홈: 달력·일정·추이 유지",
    home.includes("home-cal") && home.includes("다가오는 일정") && home.includes("총평가금 추이"));
  check("주식: 요약 카드 6개(환율·나스닥·S&P 500) + 환율 토글 이동",
    stocks.includes("summaryMainCards") && stocks.includes("fx-toggle") &&
    stocks.includes("총수익금") && stocks.includes("fx_card_mode") &&
    stocks.includes("나스닥") && stocks.includes("S&P 500") && stocks.includes("/api/indices"));
  check("주식: 기존 환율 두 카드 제거",
    !stocks.includes("fxCards") && !stocks.includes("fxCurrentCard") &&
    !stocks.includes('<h2 class="section-title">환율</h2>'));
  check("주식: 평균 환전 환율 정보 작은 줄로 유지",
    stocks.includes("평균 환전 환율(보유분)") && stocks.includes("역산(LIFO)"));
  check("스켈레톤: 홈 날씨·주식 요약 카드",
    ui.includes("skel-weather") && ui.includes('skeletonStats(6, "grid-summary")'));
  check("홈: 날씨 우측 업무 바로가기 카드(id 252)",
    home.includes('data-note-link="252"') && home.includes("worklog-shortcut") &&
    home.includes("일일 업무 일지") && ui.includes("worklog-shortcut-skel"));
  const notesSrc = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
  const calSrc = readFileSync(new URL("../public/js/views/calendar.js", import.meta.url), "utf8");
  check("업무일지(id 252) 상세에만 일정 캘린더 (종류 칩 아래·편집기 위)",
    notesSrc.includes("WORKLOG_CAL_NOTE_ID = 252") &&
    notesSrc.includes("n?.id === WORKLOG_CAL_NOTE_ID") &&
    notesSrc.includes('e.category === "회사"') &&
    notesSrc.indexOf("nt-work-cal") < notesSrc.indexOf('data-role="nt-editor"') &&
    calSrc.includes('createCalendar(el, { onSelect, filter = null, categoryFilter = false, filterName = "cal-cat-filter" } = {})') &&
    calSrc.includes("state.events = events.filter(passes)") &&
    css.includes(".note-work-cal .cal-cell { min-height: 62px; }"));
  check("업무일지 달력 필터 라디오 (기본 회사·전체 토글, 홈 캘린더 무영향)",
    notesSrc.includes('name: "work-cal-filter"') &&
    notesSrc.includes('{ id: "company", label: "회사" }') &&
    notesSrc.includes('{ id: "all", label: "전체" }') &&
    notesSrc.includes("workCal?.setFilter(workCalFilter())") &&
    calSrc.includes("const setFilter = (fn) => {") &&
    calSrc.includes("get filter() { return currentFilter; }"));
  check("홈·일정 메인 캘린더 유형별 가로 스크롤 필터 (PC 6개·모바일 3개, 다가오는 일정 전체 유지)",
    home.includes('categoryFilter: true') &&
    home.includes('filterName: "home-cal-cat"') &&
    home.includes("sourceEvents: covered ? cal.state.rawEvents : null") &&
    calSrc.includes('filterName: "cal-main-cat"') &&
    calSrc.includes("buildCalendarCategoryItems") &&
    calSrc.includes("cal-cat-filter-wrap") &&
    css.includes("flex: 0 0 calc((100% - 30px) / 6);") &&
    css.includes("flex: 0 0 calc((100% - 12px) / 3);") &&
    css.includes(".cal-cat-filter-wrap.fade-r") &&
    css.includes(".cal-cat-filter-wrap.fade-l"));
  check("일정 유형 색: 할일 magenta로 교회 orange-deep와 구분",
    calSrc.includes('"할일": "magenta"') &&
    calSrc.includes('"교회": "orange-deep"') &&
    css.includes(".cal-chip.tag-magenta") &&
    css.includes("html.dark .tag-magenta"));
  check("CSS: 날씨 1:3 + 업무 바로가기 + 모바일 배치",
    css.includes("grid-template-columns: minmax(0, 1fr) minmax(0, 3fr) 132px;") &&
    css.includes('grid-template-areas: "now shortcut" "week week";') &&
    css.includes(".weather-grid { grid-template-columns: minmax(0, 1fr) 104px; }"));
}

finish();
