import { EXTERNAL_FETCH_TIMEOUT_MS } from "../config.js";
import { json } from "../lib/http.js";
import { uidOf } from "../lib/db.js";

// ---- 날씨 ----
// 애플 날씨(WeatherKit REST, 아이폰 날씨 앱과 같은 Apple Weather 데이터)가 1순위,
// 실패/미설정 시 Open-Meteo → wttr.in 폴백 → 마지막 캐시(stale).
// 한국에서 애플 날씨는 기상청 데이터가 아니다(자체 Apple Weather, 기상청은 특보만).
// WeatherKit은 Apple Developer Program 멤버십 + 키 4종(env secret)이 있어야 동작한다:
// WEATHERKIT_TEAM_ID / WEATHERKIT_SERVICE_ID / WEATHERKIT_KEY_ID / WEATHERKIT_PRIVATE_KEY(.p8 PEM).
// 미설정이면 조용히 Open-Meteo로 넘어간다.
// 외부 호출은 isolate 메모리 캐시 15분으로 제한. 프론트는 워커 경유라 CSP connect-src 'self' 유지.

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
// wttr.in 폴백은 3일치만 준다. 7일 미만 응답은 짧게 캐시해
// Open-Meteo가 복구되면 곧바로 7일 예보로 돌아오게 한다.
const WEATHER_SHORT_CACHE_TTL_MS = 2 * 60 * 1000;
const WEATHER_CACHE_MAX = 32;
const weatherCache = new Map();
// 기본 장소는 서울. 실제 장소는 DB settings.weather_places
// ([{id,name,lat,lon,wttr}])에 저장해 코드에 개인 생활권을 남기지 않는다.
const WEATHER_PLACES = [
  { id: "seoul", name: "서울", lat: 37.5665, lon: 126.978, wttr: "Seoul" },
];
async function weatherPlaces(db) {
  try {
    const row = db && await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'weather_places'")
      .bind(uidOf(db)).first();
    const places = row ? JSON.parse(row.value) : null;
    if (Array.isArray(places) && places.length &&
        places.every((p) => p && p.id && p.name &&
          Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)))) {
      return places.map((p) => ({ id: String(p.id), name: String(p.name),
        lat: Number(p.lat), lon: Number(p.lon), wttr: String(p.wttr || p.name) }));
    }
  } catch { /* 설정 조회 실패 시 기본 장소 */ }
  return WEATHER_PLACES;
}

// WMO weather_code → 표시용 상태 키·한글 라벨
function wmoCondition(code) {
  if (code === 0) return ["clear", "맑음"];
  if (code === 1 || code === 2) return ["partly", "구름 조금"];
  if (code === 3) return ["cloudy", "흐림"];
  if (code === 45 || code === 48) return ["fog", "안개"];
  if ([51, 53, 55, 56, 57].includes(code)) return ["drizzle", "이슬비"];
  if ([61, 63, 65, 66, 67].includes(code)) return ["rain", "비"];
  if ([71, 73, 75, 77, 85, 86].includes(code)) return ["snow", "눈"];
  if ([80, 81, 82].includes(code)) return ["shower", "소나기"];
  if ([95, 96, 99].includes(code)) return ["thunder", "천둥번개"];
  return ["cloudy", "흐림"];
}

// wttr.in(WWO) weatherCode → 같은 상태 키·라벨
function wttrCondition(code) {
  const c = Number(code);
  if (c === 113) return ["clear", "맑음"];
  if (c === 116) return ["partly", "구름 조금"];
  if (c === 119 || c === 122) return ["cloudy", "흐림"];
  if ([143, 248, 260].includes(c)) return ["fog", "안개"];
  if ([176, 263, 266, 281, 284, 293, 296].includes(c)) return ["drizzle", "이슬비"];
  if ([299, 302, 305, 308, 311, 314, 317, 350, 356, 359].includes(c)) return ["rain", "비"];
  if ([179, 182, 185, 227, 230, 320, 323, 326, 329, 332, 335, 338, 368, 371, 374, 377].includes(c)) return ["snow", "눈"];
  if ([353].includes(c)) return ["shower", "소나기"];
  if ([200, 386, 389, 392, 395].includes(c)) return ["thunder", "천둥번개"];
  return ["cloudy", "흐림"];
}

const wRound1 = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : null);
// wttr astronomy "07:42 AM" → "07:42"
const wttrTime = (v) => {
  const m = String(v || "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (/pm/i.test(m[3])) h += 12;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
};

// WeatherKit conditionCode → 같은 상태 키·한글 라벨
function weatherKitCondition(code) {
  const map = {
    Clear: ["clear", "맑음"], MostlyClear: ["clear", "맑음"],
    PartlyCloudy: ["partly", "구름 조금"],
    MostlyCloudy: ["cloudy", "흐림"], Cloudy: ["cloudy", "흐림"],
    Foggy: ["fog", "안개"], Haze: ["fog", "연무"], Smoky: ["fog", "연기"],
    Breezy: ["partly", "바람"], Windy: ["partly", "바람"],
    Drizzle: ["drizzle", "이슬비"], FreezingDrizzle: ["drizzle", "이슬비"],
    Rain: ["rain", "비"], HeavyRain: ["rain", "비"], FreezingRain: ["rain", "비"],
    Showers: ["shower", "소나기"],
    ScatteredThunderstorms: ["thunder", "천둥번개"], Thunderstorms: ["thunder", "천둥번개"],
    StrongStorms: ["thunder", "천둥번개"], Hurricane: ["thunder", "태풍"],
    TropicalStorm: ["rain", "비"],
    Snow: ["snow", "눈"], HeavySnow: ["snow", "눈"], Flurries: ["snow", "눈"],
    BlowingSnow: ["snow", "눈"], Blizzard: ["snow", "눈"],
    Sleet: ["snow", "진눈깨비"], WintryMix: ["snow", "진눈깨비"], Hail: ["snow", "우박"],
    Frigid: ["clear", "맑음"], Hot: ["clear", "맑음"],
  };
  return map[code] || ["cloudy", "흐림"];
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (t) => b64url(new TextEncoder().encode(t).buffer);

// WeatherKit JWT(ES256) — 토큰은 isolate 메모리에 50분 캐시
let weatherKitToken = { at: 0, token: null };
async function weatherKitJwt(env) {
  if (weatherKitToken.token && Date.now() - weatherKitToken.at < 50 * 60 * 1000) {
    return weatherKitToken.token;
  }
  const pem = String(env.WEATHERKIT_PRIVATE_KEY || "")
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: env.WEATHERKIT_KEY_ID,
    id: `${env.WEATHERKIT_TEAM_ID}.${env.WEATHERKIT_SERVICE_ID}`, typ: "JWT" };
  const payload = { iss: env.WEATHERKIT_TEAM_ID, iat: now, exp: now + 3600,
    sub: env.WEATHERKIT_SERVICE_ID };
  const unsigned = `${b64urlText(JSON.stringify(header))}.${b64urlText(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  const token = `${unsigned}.${b64url(sig)}`;
  weatherKitToken = { at: Date.now(), token };
  return token;
}

const kstParts = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return {
    date: `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())}`,
    hm: `${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`,
  };
};

async function fetchWeatherKit(env, places) {
  const token = await weatherKitJwt(env);
  const locations = [];
  for (const p of places) {
    const url = `https://weatherkit.apple.com/api/v1/weather/ko/${p.lat}/${p.lon}` +
      "?dataSets=currentWeather,forecastDaily&timezone=Asia%2FSeoul";
    const r = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`weatherkit ${r.status}`);
    const d = await r.json();
    const cur = d?.currentWeather || {};
    const [icon, label] = weatherKitCondition(cur.conditionCode);
    locations.push({
      id: p.id, name: p.name,
      current: {
        temp: wRound1(cur.temperature),
        feels: wRound1(cur.temperatureApparent),
        humidity: cur.humidity == null ? null : wRound1(cur.humidity * 100),
        wind: wRound1(cur.windSpeed),
        code: cur.conditionCode ?? null, icon, label,
        is_day: cur.daylight == null ? null : !!cur.daylight,
        time: cur.asOf || null,
      },
      daily: (d?.forecastDaily?.days || []).slice(0, 7).map((day) => {
        const [dIcon, dLabel] = weatherKitCondition(day.conditionCode);
        return {
          date: kstParts(day.forecastStart)?.date || null,
          code: day.conditionCode ?? null, icon: dIcon, label: dLabel,
          min: wRound1(day.temperatureMin),
          max: wRound1(day.temperatureMax),
          pop: day.precipitationChance == null ? null
            : wRound1(day.precipitationChance * 100),
          sunrise: kstParts(day.sunrise)?.hm || null,
          sunset: kstParts(day.sunset)?.hm || null,
        };
      }),
    });
  }
  if (locations.some((l) => l.current.temp == null || !l.daily.length)) {
    throw new Error("weatherkit incomplete");
  }
  return { source: "apple-weather", as_of: new Date().toISOString(), locations };
}

function weatherKitConfigured(env) {
  return !!(env?.WEATHERKIT_TEAM_ID && env?.WEATHERKIT_SERVICE_ID &&
    env?.WEATHERKIT_KEY_ID && env?.WEATHERKIT_PRIVATE_KEY);
}

async function fetchWeatherOpenMeteo(places) {
  const lat = places.map((p) => p.lat).join(",");
  const lon = places.map((p) => p.lon).join(",");
  const url = "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${lat}&longitude=${lon}` +
    "&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset" +
    "&timezone=Asia%2FSeoul&forecast_days=7";
  const r = await fetch(url, { signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`open-meteo ${r.status}`);
  const d = await r.json();
  const list = Array.isArray(d) ? d : [d];
  if (list.length < places.length) throw new Error("open-meteo empty");
  const locations = places.map((p, i) => {
    const cur = list[i]?.current || {};
    const daily = list[i]?.daily || {};
    const [icon, label] = wmoCondition(cur.weather_code);
    return {
      id: p.id, name: p.name,
      current: {
        temp: wRound1(cur.temperature_2m),
        feels: wRound1(cur.apparent_temperature),
        humidity: wRound1(cur.relative_humidity_2m),
        wind: wRound1(cur.wind_speed_10m),
        code: cur.weather_code ?? null, icon, label,
        is_day: cur.is_day == null ? null : !!cur.is_day,
        time: cur.time || null,
      },
      daily: (daily.time || []).map((date, j) => {
        const [dIcon, dLabel] = wmoCondition(daily.weather_code?.[j]);
        return {
          date, code: daily.weather_code?.[j] ?? null, icon: dIcon, label: dLabel,
          min: wRound1(daily.temperature_2m_min?.[j]),
          max: wRound1(daily.temperature_2m_max?.[j]),
          pop: wRound1(daily.precipitation_probability_max?.[j]),
          sunrise: daily.sunrise?.[j] || null,
          sunset: daily.sunset?.[j] || null,
        };
      }),
    };
  });
  if (locations.some((l) => l.current.temp == null || !l.daily.length)) {
    throw new Error("open-meteo incomplete");
  }
  return { source: "open-meteo", as_of: new Date().toISOString(), locations };
}

async function fetchWeatherWttr(places) {
  const locations = [];
  for (const p of places) {
    const r = await fetch(`https://wttr.in/${encodeURIComponent(p.wttr)}?format=j1`,
      { headers: { "user-agent": "curl/8" }, signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) });
    if (!r.ok) throw new Error(`wttr ${r.status}`);
    const d = await r.json();
    const cur = d?.current_condition?.[0] || {};
    const [icon, label] = wttrCondition(cur.weatherCode);
    const astro = d?.weather?.[0]?.astronomy?.[0] || {};
    const sunrise = wttrTime(astro.sunrise), sunset = wttrTime(astro.sunset);
    const nowHm = String(cur.localObsDateTime || "").match(/(\d{2}):(\d{2})/);
    const isDay = sunrise && sunset && nowHm
      ? (`${nowHm[1]}:${nowHm[2]}` >= sunrise && `${nowHm[1]}:${nowHm[2]}` < sunset)
      : null;
    locations.push({
      id: p.id, name: p.name,
      current: {
        temp: wRound1(cur.temp_C),
        feels: wRound1(cur.FeelsLikeC),
        humidity: wRound1(cur.humidity),
        wind: wRound1(cur.windspeedKmph),
        code: Number(cur.weatherCode) || null, icon, label,
        is_day: isDay,
        time: cur.localObsDateTime || null,
      },
      daily: (d?.weather || []).slice(0, 7).map((w) => {
        const mid = w.hourly?.[4] || w.hourly?.[0] || {};
        const [dIcon, dLabel] = wttrCondition(mid.weatherCode);
        const pop = Math.max(0, ...(w.hourly || []).map((h) => Number(h.chanceofrain) || 0));
        return {
          date: w.date, code: Number(mid.weatherCode) || null, icon: dIcon, label: dLabel,
          min: wRound1(w.mintempC), max: wRound1(w.maxtempC), pop,
          sunrise: wttrTime(w.astronomy?.[0]?.sunrise),
          sunset: wttrTime(w.astronomy?.[0]?.sunset),
        };
      }),
    });
  }
  if (locations.some((l) => l.current.temp == null || !l.daily.length)) {
    throw new Error("wttr incomplete");
  }
  return { source: "wttr.in", as_of: new Date().toISOString(), locations };
}

let weatherLastError = "";
export function getWeatherLastError() { return weatherLastError; }
export async function getWeather(env, db) {
  const places = await weatherPlaces(db);
  const cacheKey = places.map((p) => `${p.id}:${p.lat},${p.lon}`).join("|");
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.at < (cached.ttl ?? WEATHER_CACHE_TTL_MS)) {
    return cached.data;
  }
  let data = null;
  const reasons = [];
  if (weatherKitConfigured(env)) {
    try { data = await fetchWeatherKit(env, places); }
    catch (e) { reasons.push(`weatherkit: ${e?.message || e}`); }
  }
  if (!data) {
    try { data = await fetchWeatherOpenMeteo(places); } catch (e) { reasons.push(`open-meteo: ${e?.message || e}`); }
  }
  if (!data) { try { data = await fetchWeatherWttr(places); } catch (e) { reasons.push(`wttr: ${e?.message || e}`); } }
  weatherLastError = reasons.join("; ");
  if (!data) {
    // 외부 소스 전부 실패: 같은 장소 키의 마지막 캐시가 있을 때만 stale로 반환 (타 사용자 장소 누출 방지)
    return cached ? { ...cached.data, stale: true } : null;
  }
  if (weatherCache.size >= WEATHER_CACHE_MAX && !weatherCache.has(cacheKey)) {
    weatherCache.delete(weatherCache.keys().next().value);
  }
  const incomplete = data.locations.some((l) => (l.daily || []).length < 7);
  weatherCache.set(cacheKey, {
    at: Date.now(), data,
    ttl: incomplete ? WEATHER_SHORT_CACHE_TTL_MS : WEATHER_CACHE_TTL_MS,
  });
  return data;
}

