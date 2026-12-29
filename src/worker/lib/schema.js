// ============================================================================
// Shared Domain Schema Ensure Helpers (workouts, assets, expenses/shortcuts)
// ============================================================================
import { kstToday } from "./validate.js";
import {
  uidOf,
  ensureOnce,
  ensureOnceForUser,
  isDuplicateColErr,
  execBatch,
  fetchRowById,
  ensureRegistry,
} from "./db.js";
import { ensureHistory } from "./history.js";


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
const workoutMigratedByDbUser = new WeakMap();
export async function ensureWorkouts(db) {
  await ensureOnce(workoutReadyByDb, db, async () => {
    const baseDdls = [
      { sql: WORKOUT_DDL, binds: [] },
      { sql: EXERCISE_TARGETS_DDL, binds: [] },
      { sql: EXERCISE_ALIASES_DDL, binds: [] },
    ];
    const exIdIdxSql = `CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_logs_user_date_exid_set
       ON workout_logs(user_id, date, exercise_id, set_no) WHERE exercise_id IS NOT NULL`;
    // 최신 DB는 DDL·인덱스를 1회 batch 왕복으로 끝내고, exercise_id 열이 없는 구 DB만 ALTER 후 인덱스를 만든다.
    try {
      await execBatch(db, [...baseDdls, { sql: exIdIdxSql, binds: [] }]);
    } catch {
      await execBatch(db, baseDdls);
      try {
        await db.prepare("ALTER TABLE workout_logs ADD COLUMN exercise_id TEXT").run();
      } catch { /* 이미 있음 */ }
      await db.prepare(exIdIdxSql).run();
    }
  });
  await ensureOnceForUser(workoutMigratedByDbUser, db, async (uid) => {
      const migrated = await db.prepare(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'workout_logs_migrated'"
      ).bind(uid).first().catch(() => null);
      if (migrated?.value !== "1") {
        // 횟수가 0이거나 비어 있는 세트는 기록이 아니다 — 사용자별 1회 정리
        await db.prepare(
          "DELETE FROM workout_logs WHERE user_id = ? AND (reps IS NULL OR reps <= 0)"
        ).bind(uid).run();
        const [targetCountRow, unmappedRow] = await Promise.all([
          db.prepare("SELECT COUNT(*) AS c FROM exercise_muscle_targets").first(),
          db.prepare("SELECT COUNT(*) AS c FROM workout_logs WHERE user_id = ? AND exercise_id IS NULL").bind(uid).first(),
        ]);
        const targetCount = targetCountRow?.c || 0;
        const unmappedCount = unmappedRow?.c || 0;
        if (targetCount > 0 && unmappedCount > 0) {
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
        // 타깃 DB가 비어 있고 미매핑 행이 남아 있으면 플래그를 영구 잠그지 않는다.
        if (targetCount > 0 || unmappedCount === 0) {
          await db.prepare(
            `INSERT INTO settings (user_id, key, value) VALUES (?, 'workout_logs_migrated', '1')
             ON CONFLICT(user_id, key) DO UPDATE SET value = '1'`
          ).bind(uid).run().catch(() => {});
        }
      }
  });
}


const ASSETS_DDL = `CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '기타',
  balance REAL NOT NULL DEFAULT 0,
  monthly REAL NOT NULL DEFAULT 0,
  base_date TEXT,
  maturity TEXT,
  memo TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  version INTEGER NOT NULL DEFAULT 1
)`;
const ASSET_SNAPSHOTS_DDL = `CREATE TABLE IF NOT EXISTS asset_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,
  total_krw REAL NOT NULL,
  cash_krw REAL NOT NULL,
  stock_krw REAL NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, date)
)`;


const assetsReadyByDb = new WeakSet();
const assetsRegByDbUser = new WeakMap();
export async function ensureAssets(db) {
  await ensureOnce(assetsReadyByDb, db, async () => {
    await execBatch(db, [
      { sql: ASSETS_DDL, binds: [] },
      { sql: ASSET_SNAPSHOTS_DDL, binds: [] },
      { sql: "CREATE INDEX IF NOT EXISTS idx_assets_user_sort ON assets(user_id, sort, id)", binds: [] },
    ]);
  });
  await ensureOnceForUser(assetsRegByDbUser, db, async (uid) => {
    // 레지스트리에 자산 항목 등록 (없을 때만, 옛 이름 자산관리도 승계)
    await ensureRegistry(db);
    const reg = await db.prepare(
      "SELECT id, name, menu FROM registry WHERE user_id = ? AND menu IN ('자산', '자산관리')").bind(uid).first();
    if (reg && (reg.menu !== "자산" || /^자산관리/.test(String(reg.name || "")))) {
      await db.prepare("UPDATE registry SET menu = '자산', name = '자산' WHERE user_id = ? AND id = ?")
        .bind(uid, reg.id).run();
    }
    if (!reg) {
      const now = new Date().toISOString();
      await db.prepare(
        `INSERT INTO registry (user_id, menu, name, data_desc, add_method, skill, schedule, status, created_at, updated_at, applied_at)
         VALUES (?, '자산', '자산', 'assets·asset_snapshots + holdings 총평가 연동 + settings 가정값',
                 '수동 수정 + 주식 자동 연동', NULL, NULL, 'applied', ?, ?, ?)`
      ).bind(uid, now, now, now).run();
    }
  });
}



const SHORTCUT_TOKEN_DDL = `CREATE TABLE IF NOT EXISTS shortcut_tokens (
  user_id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
)`;

const shortcutTokenReadyByDb = new WeakSet();
export function ensureShortcutTokens(db) {
  return ensureOnce(shortcutTokenReadyByDb, db, async () => {
    await db.prepare(SHORTCUT_TOKEN_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_shortcut_tokens_hash ON shortcut_tokens(token_hash)").run();
  });
}


// 지출 가맹점명 별칭 매칭 + 수동 수정 필드 잠금 (도메인 로직은 ./expense_match.js로 분리)
import {
  EXPENSE_LOCKABLE_FIELDS,
  withNameAlias,
  withLockedFields,
  expenseFieldEq,
} from "./expense_match.js";
export {
  parseNameAliases,
  withNameAlias,
  expenseNameKey,
  expenseNamesMatch6,
  expenseRowNameMatches6,
  EXPENSE_LOCKABLE_FIELDS,
  parseLockedFields,
  isFieldLocked,
  withLockedFields,
  expenseFieldEq,
} from "./expense_match.js";
const expenseSourceReadyByDb = new WeakSet();
const expenseSourceUserReadyByDb = new Map();
const EXPENSE_EXTRA_COLS = [
  ["source", "TEXT"],
  ["name_locked", "INTEGER NOT NULL DEFAULT 0"],
  ["name_aliases", "TEXT"],
  ["locked_fields", "TEXT"],
  ["memo", "TEXT"],
];
export async function ensureExpenseSource(db) {
  await ensureOnce(expenseSourceReadyByDb, db, async () => {
    const infoRes = await db.prepare("PRAGMA table_info(expenses)").all();
    const colNames = new Set((infoRes.results || []).map((c) => c.name));
    if (!colNames.size) return;
    for (const [col, def] of EXPENSE_EXTRA_COLS) {
      if (!colNames.has(col)) {
        try { await db.prepare(`ALTER TABLE expenses ADD COLUMN ${col} ${def}`).run(); }
        catch (e) { if (!isDuplicateColErr(e)) throw e; }
      }
    }
  });
  await ensureOnceForUser(expenseSourceUserReadyByDb, db, async (uid) => {
    const flagRes = await db.prepare(
      `SELECT key FROM settings WHERE user_id = ?
         AND key IN ('name_lock_backfilled', 'name_alias_backfilled', 'field_locks_backfilled')`
    ).bind(uid).all().catch(() => ({ results: [] }));
    const doneFlags = new Set((flagRes.results || []).map((r) => r.key));
    const needLock = !doneFlags.has("name_lock_backfilled");
    const needAlias = !doneFlags.has("name_alias_backfilled");
    const needFieldLock = !doneFlags.has("field_locks_backfilled");
    if (!needLock && !needAlias && !needFieldLock) return;

    await ensureHistory(db);
    // 소급 잠금 (1회)
    if (needLock) {
      try {
        await db.prepare(
          `UPDATE expenses SET name_locked = 1
            WHERE user_id = ? AND COALESCE(name_locked, 0) = 0 AND EXISTS (
              SELECT 1 FROM history h
               WHERE h.user_id = expenses.user_id AND h.entity = 'expenses'
                 AND h.entity_id = CAST(expenses.id AS TEXT)
                 AND h.actor = '사용자' AND h.action = '수정'
                 AND json_extract(h.before_json, '$.name') IS NOT NULL
                 AND json_extract(h.before_json, '$.name') <> json_extract(h.after_json, '$.name')
                 AND json_extract(h.after_json, '$.name') = expenses.name
                 AND h.id = (SELECT MAX(h2.id) FROM history h2
                              WHERE h2.user_id = h.user_id AND h2.entity = 'expenses'
                                AND h2.entity_id = h.entity_id AND h2.actor = '사용자'
                                AND h2.action = '수정'
                                AND json_extract(h2.before_json, '$.name') IS NOT NULL
                                AND json_extract(h2.before_json, '$.name') <> json_extract(h2.after_json, '$.name'))
            )`
        ).bind(uid).run();
        await db.prepare(
          "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'name_lock_backfilled', '1')"
        ).bind(uid).run();
      } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
    }
    if (!needAlias && !needFieldLock) return;

    // 별칭·필드 잠금 소급: history 1회 스캔 + 후보 expenses 일괄 조회 + 단일 execBatch
    try {
      const hist = (await db.prepare(
        `SELECT entity_id, before_json, after_json FROM history
          WHERE user_id = ? AND entity = 'expenses' AND actor = '사용자'
            AND action = '수정' ORDER BY id`
      ).bind(uid).all()).results || [];
      const aliasByRow = new Map();
      const fieldByRow = new Map();
      for (const h of hist) {
        let before, after;
        try { before = JSON.parse(h.before_json || "null"); after = JSON.parse(h.after_json || "null"); }
        catch { continue; }
        if (!before || !after) continue;
        const id = Number(h.entity_id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        if (needAlias && before.name && after.name && before.name !== after.name) {
          if (!aliasByRow.has(id)) aliasByRow.set(id, { olds: [], latest: null });
          const rec = aliasByRow.get(id);
          if (!rec.olds.includes(before.name)) rec.olds.push(before.name);
          rec.latest = after.name;
        }
        if (needFieldLock) {
          for (const f of EXPENSE_LOCKABLE_FIELDS) {
            if (!(f in before) || !(f in after)) continue;
            if (expenseFieldEq(f, before[f], after[f])) continue;
            if (!fieldByRow.has(id)) fieldByRow.set(id, {});
            fieldByRow.get(id)[f] = after[f];
          }
        }
      }
      if (needFieldLock) {
        const nameLockedRows = (await db.prepare(
          "SELECT id FROM expenses WHERE user_id = ? AND COALESCE(name_locked, 0) = 1"
        ).bind(uid).all()).results || [];
        for (const r of nameLockedRows) {
          if (!fieldByRow.has(r.id)) fieldByRow.set(r.id, {});
        }
      }
      const targetIds = [...new Set([...aliasByRow.keys(), ...fieldByRow.keys()])];
      const rowById = new Map();
      for (let i = 0; i < targetIds.length; i += 200) {
        const chunk = targetIds.slice(i, i + 200);
        const rows = (await db.prepare(
          "SELECT * FROM expenses WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))"
        ).bind(uid, JSON.stringify(chunk)).all()).results || [];
        for (const r of rows) rowById.set(r.id, r);
      }
      const descs = [];
      for (const id of targetIds) {
        const row = rowById.get(id);
        if (!row) continue;
        const sets = [];
        const binds = [];
        if (needAlias && aliasByRow.has(id)) {
          const rec = aliasByRow.get(id);
          if (row.name === rec.latest) {
            let aliases = row.name_aliases;
            for (const old of rec.olds) {
              aliases = withNameAlias({ name_aliases: aliases }, old, row.name);
            }
            if (aliases !== row.name_aliases) {
              sets.push("name_aliases = ?");
              binds.push(aliases);
            }
          }
        }
        if (needFieldLock && fieldByRow.has(id)) {
          const latest = fieldByRow.get(id);
          const fields = Object.keys(latest)
            .filter((f) => expenseFieldEq(f, row[f], latest[f]));
          if (row.name_locked) fields.push("name");
          if (fields.length) {
            const locked = withLockedFields(row, fields);
            if (locked !== row.locked_fields) {
              sets.push("locked_fields = ?");
              binds.push(locked);
            }
          }
        }
        if (sets.length) {
          binds.push(uid, id);
          descs.push({
            sql: `UPDATE expenses SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`,
            binds,
          });
        }
      }
      if (needAlias) {
        descs.push({
          sql: "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'name_alias_backfilled', '1')",
          binds: [uid],
        });
      }
      if (needFieldLock) {
        descs.push({
          sql: "INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'field_locks_backfilled', '1')",
          binds: [uid],
        });
      }
      for (let i = 0; i < descs.length; i += 80) {
        await execBatch(db, descs.slice(i, i + 80));
      }
    } catch { /* 소급 실패는 본 기능에 영향 주지 않음 */ }
  });
}


const BENEFIT_LEDGER_DDL = `CREATE TABLE IF NOT EXISTS shortcut_benefit_lines (
  user_id INTEGER NOT NULL,
  line_hash TEXT NOT NULL,
  expense_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  component TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, line_hash)
)`;
const benefitLedgerReadyByDb = new WeakSet();
export function ensureBenefitLedger(db) {
  return ensureOnce(benefitLedgerReadyByDb, db, async () => {
    await db.prepare(BENEFIT_LEDGER_DDL).run();
    // 기존 운영 테이블에는 component 열이 없을 수 있다 (이미 있으면 무시).
    await db.prepare(
      "ALTER TABLE shortcut_benefit_lines ADD COLUMN component TEXT"
    ).run().catch(() => {});
    await db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_benefit_lines_user_exp_kind
       ON shortcut_benefit_lines(user_id, expense_id, kind, created_at, line_hash, amount, component)`
    ).run();
  });
}

