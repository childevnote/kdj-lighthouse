import { HttpError, json, parseJsonBody } from "../lib/http.js";
import { isValidDateStr, kstToday } from "../lib/validate.js";
import { uidOf, ensureOnce, execBatch } from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";
import { sessionValid } from "../lib/auth.js";

// ---- 운동 기록 (세트별 무게·횟수·실패지점·완료) ----
const WORKOUT_DDL = `CREATE TABLE IF NOT EXISTS workout_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  exercise TEXT NOT NULL,
  exercise_id TEXT,
  set_no INTEGER NOT NULL,
  weight REAL,
  reps INTEGER,
  to_failure INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, date, exercise, set_no)
)`;
// 종목별 근육 타깃 비율 정본 (scripts/seed_exercise_targets.py로 적재)
const EXERCISE_TARGETS_DDL = `CREATE TABLE IF NOT EXISTS exercise_muscle_targets (
  id INTEGER PRIMARY KEY,
  exercise TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  targets TEXT NOT NULL,
  source_version TEXT,
  updated_at TEXT NOT NULL
)`;
const EXERCISE_ALIASES_DDL = `CREATE TABLE IF NOT EXISTS exercise_target_aliases (
  alias TEXT PRIMARY KEY,
  exercise TEXT NOT NULL
)`;
const workoutReadyByDb = new WeakSet();
export function ensureWorkouts(db) {
  return ensureOnce(workoutReadyByDb, db, async () => {
      const baseDdls = [
        { sql: WORKOUT_DDL, binds: [] },
        { sql: EXERCISE_TARGETS_DDL, binds: [] },
        { sql: EXERCISE_ALIASES_DDL, binds: [] },
        { sql: "CREATE INDEX IF NOT EXISTS idx_workout_logs_user_date ON workout_logs(user_id, date)", binds: [] },
      ];
      const exIdIdxSql = `CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_logs_user_date_exid_set
         ON workout_logs(user_id, date, exercise_id, set_no) WHERE exercise_id IS NOT NULL`;
      // 최신 DB는 DDL·인덱스 5개를 1회 batch 왕복으로 끝내고, exercise_id 열이 없는 구 DB만 ALTER 후 인덱스를 만든다.
      try {
        await execBatch(db, [...baseDdls, { sql: exIdIdxSql, binds: [] }]);
      } catch {
        await execBatch(db, baseDdls);
        try {
          await db.prepare("ALTER TABLE workout_logs ADD COLUMN exercise_id TEXT").run();
        } catch { /* 이미 있음 */ }
        await db.prepare(exIdIdxSql).run();
      }
      const uid = uidOf(db);
      const migrated = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'workout_logs_migrated'"
      ).bind(uid).first().catch(() => null);
      if (migrated?.value !== "1") {
        // 횟수가 0이거나 비어 있는 세트는 기록이 아니다 — 사용자별 1회 정리
        await db.prepare(
          "DELETE FROM workout_logs WHERE user_id = ? AND (reps IS NULL OR reps <= 0)"
        ).bind(uid).run();
        const targetCount = (await db.prepare(
          "SELECT COUNT(*) AS c FROM exercise_muscle_targets").first())?.c || 0;
        if (targetCount > 0) {
          await execBatch(db, [
            {
              sql: `UPDATE workout_logs SET exercise_id = 'db:' || (
                      SELECT id FROM exercise_muscle_targets
                      WHERE exercise = workout_logs.exercise)
                    WHERE user_id = ? AND exercise_id IS NULL AND EXISTS (
                      SELECT 1 FROM exercise_muscle_targets
                      WHERE exercise = workout_logs.exercise)`,
              binds: [uid],
            },
            {
              sql: `UPDATE workout_logs SET exercise_id = 'db:' || (
                      SELECT t.id FROM exercise_target_aliases a
                      JOIN exercise_muscle_targets t ON t.exercise = a.exercise
                      WHERE a.alias = workout_logs.exercise)
                    WHERE user_id = ? AND exercise_id IS NULL AND EXISTS (
                      SELECT 1 FROM exercise_target_aliases a
                      JOIN exercise_muscle_targets t ON t.exercise = a.exercise
                      WHERE a.alias = workout_logs.exercise)`,
              binds: [uid],
            },
            {
              sql: "UPDATE workout_logs SET exercise_id = 'custom:' || exercise WHERE user_id = ? AND exercise_id IS NULL",
              binds: [uid],
            },
          ]);
        }
        await db.prepare(
          `INSERT INTO settings (user_id, key, value) VALUES (?, 'workout_logs_migrated', '1')
           ON CONFLICT(user_id, key) DO UPDATE SET value = '1'`
        ).bind(uid).run().catch(() => {});
      }
  });
}

const WORKOUT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export async function handleWorkouts(request, env, db, url, segs, actor) {
  // 운동 기록은 로그인 세션 전용 (API 토큰 화이트리스트에도 없음)
  if (!(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);
  await ensureWorkouts(db);
  // 종목 타깃 비율: 종목명과 별칭(루틴 표기) 모두 같은 비율로 내려준다 (2개 SELECT 병렬 실행)
  if (segs.length === 2 && segs[1] === "targets" && request.method === "GET") {
    const [targetRes, aliasRes] = await Promise.all([
      db.prepare("SELECT id, exercise, status, targets FROM exercise_muscle_targets ORDER BY id").all(),
      db.prepare("SELECT alias, exercise FROM exercise_target_aliases").all(),
    ]);
    const rows = targetRes.results || [];
    const aliases = aliasRes.results || [];
    const targets = {};
    const status = {};
    const ids = {};
    let mapped = 0;
    for (const row of rows) {
      status[row.exercise] = row.status;
      ids[row.exercise] = row.id;
      if (row.status === "mapped") mapped += 1;
      try {
        targets[row.exercise] = JSON.parse(row.targets)
          .map((t) => [t.muscle, t.percentage]);
      } catch { targets[row.exercise] = []; }
    }
    const aliasMap = {};
    for (const a of aliases) {
      aliasMap[a.alias] = a.exercise;
      if (targets[a.exercise]) targets[a.alias] = targets[a.exercise];
      if (ids[a.exercise] != null) ids[a.alias] = ids[a.exercise];
    }
    return json({
      count: rows.length,
      mapped,
      excluded: rows.length - mapped,
      targets, aliases: aliasMap, status, ids,
    });
  }
  // 루틴 설정: 휴식 여부·순서 이동(offset)·DAY별 추가 종목. settings.workout_plan이 정본.
  if (segs.length === 2 && segs[1] === "plan") {
    if (request.method === "GET") {
      const row = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'workout_plan'"
      ).bind(uidOf(db)).first();
      let plan = { rest: true, restDow: 1, restDows: [1], offset: 0, extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {},
        cycleDays: 6, dayTitles: ["푸시", "풀", "하체", "푸시", "풀", "하체·복근"],
        name: "푸시풀하체", activeRoutineId: "routine-1",
        routines: [{ id: "routine-1", name: "푸시풀하체", rest: true, restDow: 1, restDows: [1],
          offset: 0, extra: {}, sets: {}, replace: {}, targets: {}, weights: {}, order: {}, cycleDays: 6,
          dayTitles: ["푸시", "풀", "하체", "푸시", "풀", "하체·복근"] }],
        bodyWeightKg: null, skeletalMuscleKg: null,
        bodyWeightHistory: [], skeletalMuscleHistory: [], dailyExtra: {} };
      if (row) { try { plan = { ...plan, ...JSON.parse(row.value) }; } catch { /* 기본값 유지 */ } }
      return json({ plan });
    }
    if (request.method === "PUT") {
      const b = await parseJsonBody(request);
      const parseExtraItem = (item, { defaultTarget = "10~12", allowInsertAt = false } = {}) => {
        const name = String(item?.name || "").trim();
        const sets = Number(item?.sets);
        const target = item?.target == null ? defaultTarget : String(item.target).trim();
        if (!name || name.length > 80) throw new HttpError(400, "운동 이름이 올바르지 않습니다.");
        if (!Number.isInteger(sets) || sets < 0 || sets > 10) {
          throw new HttpError(400, "세트 수가 올바르지 않습니다.");
        }
        if (target.length > 20) throw new HttpError(400, "목표 횟수가 올바르지 않습니다.");
        let muscles;
        if (item?.muscles != null) {
          if (!Array.isArray(item.muscles) || item.muscles.length > 12) {
            throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
          }
          muscles = item.muscles.map((m) => {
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
        }
        const exId = item?.id == null ? null : String(item.id).trim();
        if (exId != null && !/^(db:\d+|custom:[^\s]{1,80})$/.test(exId)) {
          throw new HttpError(400, "종목 ID 형식이 올바르지 않습니다.");
        }
        let insertAt;
        if (allowInsertAt && item?.insertAt != null) {
          const idx = Number(item.insertAt);
          if (!Number.isInteger(idx) || idx < 0 || idx > 40) {
            throw new HttpError(400, "오늘 추가 종목 위치가 올바르지 않습니다.");
          }
          insertAt = idx;
        }
        return { name, sets, target, ...(exId ? { id: exId } : {}),
          ...(muscles ? { muscles } : {}),
          ...(insertAt !== undefined ? { insertAt } : {}) };
      };
      // 루틴 하나 = 일주일 사이클(휴식일·할당·DAY별 패턴). routines 목록 전체를
      // 검증해 저장하고, 최상위 필드는 현재 루틴 복사본으로 유지한다.
      const parseRoutine = (src) => {
      // 휴식 요일은 최대 4개(restDows)가 정본이고 restDow는 첫 휴식 요일만
      // 담은 구버전 호환 필드다. offset은 운동 할당 회전만 뜻한다.
      // 구버전 클라이언트(restDows·restDow 없음)는 offset이 휴식일까지
      // 밀던 값이라 휴식 요일로 환산하고 offset은 0으로 정규화한다.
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
        // 월~일 순서로 정렬해 저장한다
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
      // 루틴별 DAY 사이클 길이(2~7, 기존 6 유지·빈 루틴 기본 2)와 DAY 제목.
      const cycleDays = src?.cycleDays == null ? 6 : Number(src.cycleDays);
      if (!Number.isInteger(cycleDays) || cycleDays < 2 || cycleDays > 7) {
        throw new HttpError(400, "루틴 사이클 길이가 올바르지 않습니다.");
      }
      const DEFAULT_DAY_TITLES = ["푸시", "풀", "하체", "푸시", "풀", "하체·복근", "DAY 7"];
      if (src?.dayTitles != null && (!Array.isArray(src.dayTitles) || src.dayTitles.length > 7
        || src.dayTitles.some((t) => typeof t !== "string" || t.trim().length > 20))) {
        throw new HttpError(400, "DAY 제목 형식이 올바르지 않습니다.");
      }
      const dayTitles = Array.from({ length: cycleDays }, (_, i) =>
        String(src?.dayTitles?.[i] ?? "").trim() || DEFAULT_DAY_TITLES[i] || `DAY ${i + 1}`);
      // 순서 밀기·당기기 이력: [{ from: 'YYYY-MM-DD', delta: number }] (해당 날짜 이상에만 누적 적용)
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
      // 기본 종목 세트 수 조정: sets[DAY][종목명] = 0~10 (0이면 종목 삭제)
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
      // 종목 교체: replace[DAY][원래 종목명] = { name, target?, muscles? } (순서·세트 유지)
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
          let muscles;
          if (item?.muscles != null) {
            if (!Array.isArray(item.muscles) || item.muscles.length > 12) {
              throw new HttpError(400, "자극 비율 형식이 올바르지 않습니다.");
            }
            muscles = item.muscles.map((m) => {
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
          }
          const exId = item?.id == null ? null : String(item.id).trim();
          if (exId != null && !/^(db:\d+|custom:[^\s]{1,80})$/.test(exId)) {
            throw new HttpError(400, "종목 ID 형식이 올바르지 않습니다.");
          }
          replace[dayKey][origName] = { name, target, ...(exId ? { id: exId } : {}),
            ...(muscles ? { muscles } : {}) };
        }
      }
      // 목표 횟수 조정: targets[DAY][종목키] = 목표 횟수 (빈 문자열 = 목표 없음, 그대로 저장)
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
      // 목표 무게 조정: weights[DAY][종목키] = [number|null, ...] (세트별, 0~1000kg, 빈 배열/끝 null 정리)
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
      // 종목 순서: order[DAY] = 종목 키 배열 (카드 사이 추가 위치)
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
      return { rest: restDows.length > 0, restDow: restDows[0] ?? null, restDows,
        offset: legacy ? 0 : offset, shiftHistory, extra, sets, replace, targets, weights, order,
        blank: !!src?.blank, cycleDays, dayTitles };
      };
      const routineName = (v) => {
        const name = String(v || "").trim();
        if (!name || name.length > 40) throw new HttpError(400, "루틴 이름이 올바르지 않습니다.");
        return name;
      };
      let routines; let activeRoutineId; let name; let fields;
      if (b.routines != null) {
        if (!Array.isArray(b.routines) || b.routines.length > 20) {
          throw new HttpError(400, "루틴 목록 형식이 올바르지 않습니다.");
        }
        if (b.routines.length === 0) {
          // 마지막 루틴까지 삭제한 상태. 종목·횟수가 없어도 그대로 저장한다.
          if (b.activeRoutineId != null && b.activeRoutineId !== "") {
            throw new HttpError(400, "현재 루틴을 찾을 수 없습니다.");
          }
          routines = []; activeRoutineId = null; name = "";
          fields = parseRoutine({ rest: true, restDows: [1], offset: 0 });
        } else {
        routines = b.routines.map((r) => {
          const id = String(r?.id || "").trim();
          if (!/^[A-Za-z0-9-]{1,80}$/.test(id)) {
            throw new HttpError(400, "루틴 ID 형식이 올바르지 않습니다.");
          }
          return { id, name: routineName(r?.name), ...parseRoutine(r) };
        });
        if (new Set(routines.map((r) => r.id)).size !== routines.length) {
          throw new HttpError(400, "루틴 ID가 중복됩니다.");
        }
        const active = routines.find((r) => r.id === b.activeRoutineId);
        if (!active) throw new HttpError(400, "현재 루틴을 찾을 수 없습니다.");
        activeRoutineId = active.id; name = active.name;
        const { id: _id, name: _name, ...restFields } = active;
        fields = restFields;
        }
      } else {
        fields = parseRoutine(b);
        name = b.name == null ? "푸시풀하체" : routineName(b.name);
        activeRoutineId = "routine-1";
        routines = [{ id: activeRoutineId, name, ...fields }];
      }
      const before = await db.prepare(
        "SELECT key, value FROM settings WHERE user_id = ? AND key = 'workout_plan'"
      ).bind(uidOf(db)).first();
      let prevPlan = {};
      if (before?.value) {
        try { prevPlan = JSON.parse(before.value) || {}; } catch { prevPlan = {}; }
      }
      const sanitizeMetricHistory = (arr, min, max) => {
        if (!Array.isArray(arr)) return [];
        const byDate = new Map();
        for (const item of arr) {
          const date = String(item?.date || "").trim();
          const val = Number(item?.value);
          if (!isValidDateStr(date) || !Number.isFinite(val) || val < min || val > max) continue;
          byDate.set(date, Math.round(val * 10) / 10);
        }
        return [...byDate.entries()]
          .sort((a, c) => a[0].localeCompare(c[0]))
          .slice(-365)
          .map(([date, value]) => ({ date, value }));
      };
      const upsertMetricHistory = (hist, date, value) => {
        const byDate = new Map(hist.map((p) => [p.date, p.value]));
        byDate.set(date, Math.round(value * 10) / 10);
        return [...byDate.entries()]
          .sort((a, c) => a[0].localeCompare(c[0]))
          .slice(-365)
          .map(([d, v]) => ({ date: d, value: v }));
      };
      // 체중(kg)·골격근량(kg)은 루틴이 아니라 사용자 값이라 최상위에 둔다.
      // PUT이어도 필드를 생략하면 기존 값과 추이 기록을 유지한다 (명시적 null/""만 현재값 삭제).
      const resolveBodyMetric = (key, histKey, min, max, errMsg) => {
        const rawPrev = Number(prevPlan?.[key]);
        const prevVal = Number.isFinite(rawPrev) && rawPrev >= min && rawPrev <= max ? rawPrev : null;
        let val = prevVal;
        const provided = Object.prototype.hasOwnProperty.call(b, key) && b[key] !== undefined;
        if (provided) {
          if (b[key] === null || b[key] === "") {
            val = null;
          } else {
            val = Number(b[key]);
            if (!Number.isFinite(val) || val < min || val > max) throw new HttpError(400, errMsg);
            val = Math.round(val * 10) / 10;
          }
        }
        let hist = Array.isArray(b[histKey])
          ? sanitizeMetricHistory(b[histKey], min, max)
          : sanitizeMetricHistory(prevPlan?.[histKey], min, max);
        if (provided && val != null && (val !== prevVal || hist.length === 0)) {
          hist = upsertMetricHistory(hist, kstToday(), val);
        }
        return { val, hist };
      };
      const bw = resolveBodyMetric("bodyWeightKg", "bodyWeightHistory", 20, 300,
        "체중은 20~300kg 사이여야 합니다.");
      const sm = resolveBodyMetric("skeletalMuscleKg", "skeletalMuscleHistory", 5, 150,
        "골격근량은 5~150kg 사이여야 합니다.");
      // 운동 탭에서 오늘만 추가한 종목(날짜별): 루틴 자체(routines[])는 수정하지 않는다.
      // PUT이어도 필드를 생략하면 기존 값을 유지한다 (명시적 null은 전체 비우기).
      const sanitizeDailyExtra = (raw, { strict = true } = {}) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          if (strict) throw new HttpError(400, "오늘 추가 종목 형식이 올바르지 않습니다.");
          return {};
        }
        const entries = [];
        for (const [dateKey, list] of Object.entries(raw)) {
          if (!isValidDateStr(dateKey)) {
            if (strict) throw new HttpError(400, "오늘 추가 종목 날짜가 올바르지 않습니다.");
            continue;
          }
          if (!Array.isArray(list) || list.length > 20) {
            if (strict) throw new HttpError(400, "오늘 추가 종목 형식이 올바르지 않습니다.");
            continue;
          }
          const items = [];
          for (const item of list) {
            try {
              items.push(parseExtraItem(item, { defaultTarget: "", allowInsertAt: true }));
            } catch (e) {
              if (strict) throw e;
            }
          }
          if (new Set(items.map((x) => x.name)).size !== items.length) {
            if (strict) throw new HttpError(400, "오늘 추가 종목 이름이 중복됩니다.");
            continue;
          }
          if (items.length) entries.push([dateKey, items]);
        }
        entries.sort((a, c) => a[0].localeCompare(c[0]));
        const out = {};
        for (const [dateKey, items] of entries.slice(-60)) out[dateKey] = items;
        return out;
      };
      const hasDailyExtra = Object.prototype.hasOwnProperty.call(b, "dailyExtra") && b.dailyExtra !== undefined;
      const dailyExtra = hasDailyExtra
        ? (b.dailyExtra === null ? {} : sanitizeDailyExtra(b.dailyExtra, { strict: true }))
        : sanitizeDailyExtra(prevPlan?.dailyExtra, { strict: false });
      const plan = {
        ...fields, name, activeRoutineId, routines,
        bodyWeightKg: bw.val, skeletalMuscleKg: sm.val,
        bodyWeightHistory: bw.hist, skeletalMuscleHistory: sm.hist,
        dailyExtra,
      };
      // 종목 교체처럼 사용자가 화면에서 한 가벼운 변경은 변경 기록을 남기지 않는다.
      // 기록 생략은 세션 사용자 요청에서만 허용한다 (API 토큰·스킬은 항상 기록).
      const skipHistory = actor === "사용자" && b.skip_history === true;
      const nextValue = JSON.stringify(plan);
      const writeDesc = before
        ? {
            sql: "UPDATE settings SET value = ? WHERE user_id = ? AND key = 'workout_plan' AND value IS ?",
            binds: [nextValue, uidOf(db), before.value],
          }
        : {
            sql: `INSERT INTO settings (user_id, key, value) VALUES (?, 'workout_plan', ?)
                  ON CONFLICT(user_id, key) DO NOTHING`,
            binds: [uidOf(db), nextValue],
          };
      const results = await atomicWrite(db, [writeDesc],
        skipHistory ? [] : [rowChangeDesc(actor, "settings", before,
          { key: "workout_plan", value: nextValue }, null, true, false, uidOf(db))]);
      if (!(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, plan });
    }
    return json({ error: "not found" }, 404);
  }
  if (request.method === "GET" && segs.length === 1) {
    const from = url.searchParams.get("from") || "";
    const to = url.searchParams.get("to") || "";
    if (!isValidDateStr(from) || !isValidDateStr(to) || from > to) {
      throw new HttpError(400, "조회 기간이 올바르지 않습니다.");
    }
    const rows = (await db.prepare(
      `SELECT id, date, exercise, exercise_id, set_no, weight, reps, to_failure, done, updated_at
       FROM workout_logs WHERE user_id = ? AND date BETWEEN ? AND ? AND reps > 0
       ORDER BY date, exercise, set_no`
    ).bind(uidOf(db), from, to).all()).results;
    return json({ workouts: rows });
  }
  if (request.method === "PUT" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const date = String(b.date || "");
    const exercise = String(b.exercise || "").trim();
    const exerciseId = b.exercise_id == null ? null : String(b.exercise_id).trim();
    const setNo = Number(b.set_no);
    const weight = b.weight == null || b.weight === "" ? null : Number(b.weight);
    const reps = b.reps == null || b.reps === "" ? null : Number(b.reps);
    if (!isValidDateStr(date)) throw new HttpError(400, "날짜가 올바르지 않습니다.");
    if (date !== kstToday()) {
      throw new HttpError(400, "운동 기록은 오늘만 저장할 수 있습니다.");
    }
    if (!exercise || exercise.length > 80) throw new HttpError(400, "운동 이름이 올바르지 않습니다.");
    if (exerciseId != null && !/^(db:\d+|custom:[^\s]{1,80}|routine:[^\s]{1,80})$/.test(exerciseId)) {
      throw new HttpError(400, "종목 ID 형식이 올바르지 않습니다.");
    }
    if (!Number.isInteger(setNo) || setNo < 1 || setNo > 10) {
      throw new HttpError(400, "세트 번호가 올바르지 않습니다.");
    }
    if (weight != null && (!Number.isFinite(weight) || weight < 0 || weight > 1000)) {
      throw new HttpError(400, "무게가 올바르지 않습니다.");
    }
    if (reps != null && (!Number.isInteger(reps) || reps < 0 || reps > 200)) {
      throw new HttpError(400, "횟수가 올바르지 않습니다.");
    }
    const toFailure = b.to_failure ? 1 : 0;
    const done = b.done ? 1 : 0;
    const uid = uidOf(db);
    const findWorkoutBefore = () => exerciseId
      ? db.prepare(
        "SELECT * FROM workout_logs WHERE user_id = ? AND date = ? AND exercise_id = ? AND set_no = ?"
      ).bind(uid, date, exerciseId, setNo).first()
      : db.prepare(
        "SELECT * FROM workout_logs WHERE user_id = ? AND date = ? AND exercise = ? AND set_no = ?"
      ).bind(uid, date, exercise, setNo).first();
    // 기록 연결은 종목 고정 ID 기준 (구버전 클라이언트는 종목명 폴백)
    let before = await findWorkoutBefore();
    // 횟수가 0이거나 비어 있으면 기록하지 않는다. 기존 기록이 있으면 지운다.
    if (reps == null || reps === 0) {
      if (before) {
        await atomicWrite(db, [{
          sql: "DELETE FROM workout_logs WHERE id = ? AND user_id = ?",
          binds: [before.id, uid],
        }], [rowChangeDesc(actor, "workout_logs", before, null)]);
      }
      return json({ ok: true, deleted: !!before, item: null });
    }
    const now = new Date().toISOString();
    const updateExistingWorkout = async (existing) => {
      const nextExId = exerciseId ?? existing.exercise_id ?? null;
      // 동일 값 재전송은 불필요한 D1 쓰기와 변경 기록 중복을 건너뛴다.
      if (existing.exercise === exercise
        && (existing.exercise_id ?? null) === nextExId
        && (existing.weight ?? null) === weight
        && (existing.reps ?? null) === reps
        && Number(existing.to_failure || 0) === toFailure
        && Number(existing.done || 0) === done) {
        return json({ ok: true, item: existing, unchanged: true });
      }
      const after = {
        ...existing, user_id: uid, date, exercise, exercise_id: nextExId,
        set_no: setNo, weight, reps, to_failure: toFailure, done,
        created_at: existing.created_at || now, updated_at: now,
      };
      await atomicWrite(db, [{
        sql: `UPDATE workout_logs
              SET exercise = ?, exercise_id = ?, weight = ?, reps = ?,
                  to_failure = ?, done = ?, updated_at = ?
              WHERE id = ? AND user_id = ?`,
        binds: [exercise, after.exercise_id, weight, reps, toFailure, done, now, existing.id, uid],
      }], [rowChangeDesc(actor, "workout_logs", existing, after)]);
      return json({ ok: true, item: after });
    };
    if (before) return updateExistingWorkout(before);
    for (let attempt = 0; attempt < 2; attempt++) {
      const after = {
        id: null, user_id: uid, date, exercise, exercise_id: exerciseId ?? null,
        set_no: setNo, weight, reps, to_failure: toFailure, done,
        created_at: now, updated_at: now,
      };
      try {
        const results = await atomicWrite(db, [{
          sql: `INSERT INTO workout_logs
             (user_id, date, exercise, exercise_id, set_no, weight, reps, to_failure, done, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          binds: [uid, date, exercise, after.exercise_id, setNo, weight, reps,
            toFailure, done, now, now],
        }], [rowChangeDesc(actor, "workout_logs", null, after, null, false, true)]);
        after.id = Number(results[0]?.meta?.last_row_id);
        return json({ ok: true, item: after });
      } catch (e) {
        const msg = String(e?.message || e);
        if (!/UNIQUE constraint failed/i.test(msg)) throw e;
        before = await findWorkoutBefore();
        if (before) return updateExistingWorkout(before);
        if (attempt === 1) throw e;
      }
    }
  }
  return json({ error: "not found" }, 404);
}

