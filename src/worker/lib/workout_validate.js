// 운동 루틴/계획 입력 검증 헬퍼 (domains/workouts.js에서 순수 검증 로직 분리)
import { HttpError } from "./http.js";
import { isValidDateStr } from "./validate.js";

const DEFAULT_DAY_TITLES = ["푸시", "풀", "하체", "푸시", "풀", "하체·복근", "DAY 7"];

function parseMusclesList(raw) {
  if (raw == null) return undefined;
  if (!Array.isArray(raw) || raw.length > 12) {
    throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
  }
  const muscles = raw.map((m) => {
    const part = String(Array.isArray(m) ? m[0] : "").trim();
    const pct = Number(Array.isArray(m) ? m[1] : NaN);
    if (!part || part.length > 40 || !Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
    }
    return [part, pct];
  });
  // 빈 배열은 DB에 없는 종목(피로도 제외)을 뜻한다
  if (muscles.length && muscles.reduce((sum, [, pct]) => sum + pct, 0) !== 100) {
    throw new HttpError(400, "자극 비율 합계는 100%여야 합니다.");
  }
  return muscles;
}

function parseExerciseId(raw) {
  const exId = raw == null ? null : String(raw).trim();
  if (exId != null && !/^(db:\d+|custom:[^\s]{1,80})$/.test(exId)) {
    throw new HttpError(400, "종목 ID 형식이 올바르지 않습니다.");
  }
  return exId;
}

export function parseExtraItem(item, { defaultTarget = "10~12", allowInsertAt = false } = {}) {
  const name = String(item?.name || "").trim();
  const sets = Number(item?.sets);
  const target = item?.target == null ? defaultTarget : String(item.target).trim();
  if (!name || name.length > 80) throw new HttpError(400, "운동 이름이 올바르지 않습니다.");
  if (!Number.isInteger(sets) || sets < 0 || sets > 10) {
    throw new HttpError(400, "세트 수가 올바르지 않습니다.");
  }
  if (target.length > 20) throw new HttpError(400, "목표 횟수가 올바르지 않습니다.");
  const muscles = parseMusclesList(item?.muscles);
  const exId = parseExerciseId(item?.id);
  let insertAt;
  if (allowInsertAt && item?.insertAt != null) {
    const idx = Number(item.insertAt);
    if (!Number.isInteger(idx) || idx < 0 || idx > 40) {
      throw new HttpError(400, "오늘 추가 종목 위치가 올바르지 않습니다.");
    }
    insertAt = idx;
  }
  return {
    name, sets, target,
    ...(exId ? { id: exId } : {}),
    ...(muscles ? { muscles } : {}),
    ...(insertAt !== undefined ? { insertAt } : {}),
  };
}

export function parseWorkoutRoutine(src) {
  let restDows = null;
  if (src?.restDows != null) {
    if (!Array.isArray(src.restDows) || src.restDows.length > 4) {
      throw new HttpError(400, "휴식일은 최대 4일까지 지정할 수 있습니다.");
    }
    restDows = src.restDows.map((d) => Number(d));
    if (restDows.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
      || new Set(restDows).size !== restDows.length) {
      throw new HttpError(400, "휴식 요일 값이 올바르지 않습니다.");
    }
    if (src?.rest === false && restDows.length) {
      throw new HttpError(400, "휴식 요일 값이 올바르지 않습니다.");
    }
    restDows.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  } else if (src?.rest === false) {
    restDows = [];
  } else if (src?.restDow != null) {
    const restDow = Number(src.restDow);
    if (!Number.isInteger(restDow) || restDow < 0 || restDow > 6) {
      throw new HttpError(400, "휴식 요일 값이 올바르지 않습니다.");
    }
    restDows = [restDow];
  }
  const offset = Number(src?.offset);
  if (!Number.isInteger(offset) || offset < -366 || offset > 366) {
    throw new HttpError(400, "순서 이동 값이 올바르지 않습니다.");
  }
  const cycleDays = src?.cycleDays == null ? 6 : Number(src.cycleDays);
  if (!Number.isInteger(cycleDays) || cycleDays < 2 || cycleDays > 7) {
    throw new HttpError(400, "루틴 사이클 길이가 올바르지 않습니다.");
  }
  if (src?.dayTitles != null && (!Array.isArray(src.dayTitles) || src.dayTitles.length > 7
    || src.dayTitles.some((t) => typeof t !== "string" || t.trim().length > 20))) {
    throw new HttpError(400, "DAY 제목 형식이 올바르지 않습니다.");
  }
  const dayTitles = Array.from({ length: cycleDays }, (_, i) =>
    String(src?.dayTitles?.[i] ?? "").trim() || DEFAULT_DAY_TITLES[i] || `DAY ${i + 1}`);

  let shiftHistory = [];
  if (src?.shiftHistory != null) {
    if (!Array.isArray(src.shiftHistory) || src.shiftHistory.length > 200) {
      throw new HttpError(400, "순서 이동 이력 형식이 올바르지 않습니다.");
    }
    const byDate = new Map();
    for (const item of src.shiftHistory) {
      const from = String(item?.from || "").trim();
      const delta = Number(item?.delta);
      if (!isValidDateStr(from) || !Number.isInteger(delta) || delta < -366 || delta > 366) {
        throw new HttpError(400, "순서 이동 이력 값이 올바르지 않습니다.");
      }
      const sum = (byDate.get(from) || 0) + delta;
      if (sum < -366 || sum > 366) throw new HttpError(400, "순서 이동 이력 값이 올바르지 않습니다.");
      if (sum === 0) byDate.delete(from);
      else byDate.set(from, sum);
    }
    shiftHistory = [...byDate.entries()]
      .sort((a, c) => a[0].localeCompare(c[0]))
      .map(([from, delta]) => ({ from, delta }));
  }

  const extraIn = src?.extra && typeof src.extra === "object" && !Array.isArray(src.extra) ? src.extra : {};
  const extra = {};
  for (const [dayKey, list] of Object.entries(extraIn)) {
    if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !Array.isArray(list) || list.length > 20) {
      throw new HttpError(400, "추가 종목 형식이 올바르지 않습니다.");
    }
    extra[dayKey] = list.map((item) => parseExtraItem(item, { defaultTarget: "10~12" }));
  }

  const setsIn = src?.sets && typeof src.sets === "object" && !Array.isArray(src.sets) ? src.sets : {};
  const sets = {};
  for (const [dayKey, map] of Object.entries(setsIn)) {
    if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
      || Object.keys(map).length > 30) {
      throw new HttpError(400, "세트 수 조정 형식이 올바르지 않습니다.");
    }
    sets[dayKey] = {};
    for (const [name, value] of Object.entries(map)) {
      const count = Number(value);
      if (!name.trim() || name.length > 80 || !Number.isInteger(count) || count < 0 || count > 10) {
        throw new HttpError(400, "세트 수 조정 값이 올바르지 않습니다.");
      }
      sets[dayKey][name] = count;
    }
  }

  const replaceIn = src?.replace && typeof src.replace === "object" && !Array.isArray(src.replace) ? src.replace : {};
  const replace = {};
  for (const [dayKey, map] of Object.entries(replaceIn)) {
    if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
      || Object.keys(map).length > 20) {
      throw new HttpError(400, "종목 교체 형식이 올바르지 않습니다.");
    }
    replace[dayKey] = {};
    for (const [origName, item] of Object.entries(map)) {
      const name = String(item?.name || "").trim();
      const target = item?.target == null ? "10~12" : String(item.target).trim();
      if (!origName.trim() || origName.length > 80 || !name || name.length > 80) {
        throw new HttpError(400, "운동 이름이 올바르지 않습니다.");
      }
      if (target.length > 20) throw new HttpError(400, "목표 횟수가 올바르지 않습니다.");
      const muscles = parseMusclesList(item?.muscles);
      const exId = parseExerciseId(item?.id);
      replace[dayKey][origName] = {
        name, target,
        ...(exId ? { id: exId } : {}),
        ...(muscles ? { muscles } : {}),
      };
    }
  }

  const targetsIn = src?.targets && typeof src.targets === "object" && !Array.isArray(src.targets) ? src.targets : {};
  const targets = {};
  for (const [dayKey, map] of Object.entries(targetsIn)) {
    if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
      || Object.keys(map).length > 30) {
      throw new HttpError(400, "목표 횟수 형식이 올바르지 않습니다.");
    }
    targets[dayKey] = {};
    for (const [name, value] of Object.entries(map)) {
      const goal = value == null ? "" : String(value).trim();
      if (!name.trim() || name.length > 80 || goal.length > 20) {
        throw new HttpError(400, "목표 횟수 값이 올바르지 않습니다.");
      }
      targets[dayKey][name] = goal;
    }
  }

  const weightsIn = src?.weights && typeof src.weights === "object" && !Array.isArray(src.weights) ? src.weights : {};
  const weights = {};
  for (const [dayKey, map] of Object.entries(weightsIn)) {
    if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !map || typeof map !== "object" || Array.isArray(map)
      || Object.keys(map).length > 30) {
      throw new HttpError(400, "무게 설정 형식이 올바르지 않습니다.");
    }
    const dayWeights = {};
    for (const [name, raw] of Object.entries(map)) {
      if (!name.trim() || name.length > 80) {
        throw new HttpError(400, "무게 설정 값이 올바르지 않습니다.");
      }
      const list = Array.isArray(raw) ? raw : (raw == null || raw === "" ? [] : [raw]);
      if (list.length > 10) {
        throw new HttpError(400, "무게 설정 값이 올바르지 않습니다.");
      }
      const arr = list.map((v) => {
        if (v == null || v === "") return null;
        const num = Number(v);
        if (!Number.isFinite(num) || num < 0 || num > 1000) {
          throw new HttpError(400, "무게 설정 값이 올바르지 않습니다.");
        }
        return Math.round(num * 100) / 100;
      });
      while (arr.length && arr[arr.length - 1] == null) arr.pop();
      if (arr.length) dayWeights[name] = arr;
    }
    if (Object.keys(dayWeights).length) weights[dayKey] = dayWeights;
  }

  const orderIn = src?.order && typeof src.order === "object" && !Array.isArray(src.order) ? src.order : {};
  const order = {};
  for (const [dayKey, list] of Object.entries(orderIn)) {
    if (!/^[1-7]$/.test(dayKey) || Number(dayKey) > cycleDays || !Array.isArray(list) || list.length > 40) {
      throw new HttpError(400, "종목 순서 형식이 올바르지 않습니다.");
    }
    order[dayKey] = list.map((k) => String(k || "").trim());
    if (order[dayKey].some((k) => !k || k.length > 80)
      || new Set(order[dayKey]).size !== order[dayKey].length) {
      throw new HttpError(400, "종목 순서 값이 올바르지 않습니다.");
    }
  }

  const legacy = restDows == null;
  if (legacy) restDows = [((1 + offset) % 7 + 7) % 7];
  return {
    rest: restDows.length > 0,
    restDow: restDows[0] ?? null,
    restDows,
    offset: legacy ? 0 : offset,
    shiftHistory, extra, sets, replace, targets, weights, order,
    blank: !!src?.blank,
    cycleDays, dayTitles,
  };
}
