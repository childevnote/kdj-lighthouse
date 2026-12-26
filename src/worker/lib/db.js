// ============================================================================
// Database Helpers: User Scoping, Schema Ensure, Tracked DB, Batch, Idempotency,
// Optimistic Locking, File Refs
// ============================================================================
import { DEFAULT_USER_ID } from "../config.js";

export function uidOf(dbOrCtx) {
  const n = Number(dbOrCtx?.__userId);
  return Number.isSafeInteger(n) && n >= 1 ? n : DEFAULT_USER_ID;
}

export function withUserDb(db, userId) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  if (!db) return db;
  if (db.__userId === uid) return db;
  if ("__historyKey" in db) return { ...db, __userId: uid };
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "__userId") return uid;
      if (prop === "__historyKey") return target;
      const val = Reflect.get(target, prop, target);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}

// Cloudflare Workers의 handle_cross_request_promise_resolution 호환:
// 진행 중인 Promise를 모듈 전역 WeakMap/변수에 캐시하면 생성 요청이 끝난 뒤
// 다른 요청이 await할 때 영구 오류("created by a request that has since ended")가 발생한다.
// 완료된 사실(WeakSet)만 기록하고, 실행 중 Promise는 항상 현재 요청 내부에서만 생성한다.
export async function ensureOnce(doneSet, db, fn) {
  const cacheKey = db.__historyKey || db;
  if (doneSet.has(cacheKey)) return;
  await fn();
  doneSet.add(cacheKey);
}

// 사용자별 1회성 마이그레이션·시드용 완료 플래그 (Promise가 아닌 완료된 user_id Set만 저장).
export async function ensureOnceForUser(doneMap, db, fn) {
  const cacheKey = db.__historyKey || db;
  const uid = uidOf(db);
  let users = doneMap.get(cacheKey);
  if (users?.has(uid)) return;
  await fn(uid);
  users = doneMap.get(cacheKey);
  if (!users) { users = new Set(); doneMap.set(cacheKey, users); }
  users.add(uid);
}

export const isDuplicateColErr = (e) => /duplicate column/i.test(String(e?.message || e));
export const isMissingSchemaErr = (e) => /no such (?:column|table)/i.test(String(e?.message || e));

// 읽기(GET) 경로는 이미 존재하는 스키마를 전제로 PRAGMA/DDL 왕복 없이 바로 조회한다.
// 구 스키마·빈 DB에서 컬럼/테이블 누락 오류가 난 경우에만 1회 ensure 후 재시도한다.
export async function readWithSchemaFallback(queryFn, ensureFn) {
  try {
    return await queryFn();
  } catch (e) {
    if (!isMissingSchemaErr(e)) throw e;
    await ensureFn();
    return queryFn();
  }
}

const txChains = new WeakMap();
function runSerializedTx(rawDb, fn) {
  const prev = txChains.get(rawDb) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  txChains.set(rawDb, next);
  return next;
}

// 모든 쿼리의 meta.rows_read/rows_written을 요청 단위로 집계한다.
// first()는 meta가 없어 all()로 실행해 meta를 확보한다.
export function trackedDb(db, usage) {
  const note = (meta, fallbackRead = 0, fallbackWritten = 0) => {
    usage.queries++;
    usage.rows_read += meta?.rows_read ?? fallbackRead;
    usage.rows_written += meta?.rows_written ?? fallbackWritten;
    if (meta?.size_after) usage.db_size = meta.size_after;
  };
  const wrapStmt = (stmt) => ({
    bind: (...a) => wrapStmt(stmt.bind(...a)),
    async all() {
      const r = await stmt.all();
      note(r.meta, r.results?.length ?? 0);
      return r;
    },
    async first() {
      const r = await stmt.all();
      note(r.meta, r.results?.length ?? 0);
      return r.results?.[0] ?? null;
    },
    async run() {
      const r = await stmt.run();
      note(r.meta, 0, r.meta?.changes ?? 0);
      return r;
    },
  });
  return {
    __historyKey: db,
    __isTrackedDb: true,
    prepare: (sql) => wrapStmt(db.prepare(sql)),
    // 복원 원자 적용: {sql, binds} 목록을 D1 batch(트랜잭션)로 실행
    async batch(descs) {
      if (typeof db.batch !== "function") {
        // batch 없는 환경(테스트 에뮬레이터)은 DB별 직렬화된 BEGIN/COMMIT으로 원자성을 맞춘다.
        return runSerializedTx(db, async () => {
          await db.prepare("BEGIN").run();
          const out = [];
          try {
            for (const d of descs) out.push(await wrapStmt(db.prepare(d.sql)).bind(...d.binds).run());
            await db.prepare("COMMIT").run();
          } catch (e) {
            try { await db.prepare("ROLLBACK").run(); } catch { /* 무시 */ }
            throw e;
          }
          return out;
        });
      }
      const stmts = descs.map((d) => db.prepare(d.sql).bind(...d.binds));
      const results = await db.batch(stmts);
      for (const r of results) note(r.meta, 0, r.meta?.changes ?? 0);
      return results;
    },
  };
}

// 복원 등 다중 문장을 원자적으로 실행. D1 batch(트랜잭션) 우선,
// batch 없는 환경(테스트 에뮬레이터)은 DB별 직렬화된 BEGIN/COMMIT으로 대체.
export async function execBatch(db, descs) {
  if (!descs.length) return [];
  if (typeof db.batch === "function") {
    // trackedDb 래퍼는 {sql, binds} 디스크립터를 받아 내부에서 prepare·bind한다.
    // 네이티브 D1Database에는 prepared statement 배열을 변환해 넘긴다.
    if (db.__isTrackedDb) return db.batch(descs);
    const stmts = descs.map((d) => db.prepare(d.sql).bind(...d.binds));
    return db.batch(stmts);
  }
  const rawDb = db.__historyKey || db;
  return runSerializedTx(rawDb, async () => {
    await db.prepare("BEGIN").run();
    const results = [];
    try {
      for (const d of descs) results.push(await db.prepare(d.sql).bind(...d.binds).run());
      await db.prepare("COMMIT").run();
    } catch (e) {
      try { await db.prepare("ROLLBACK").run(); } catch { /* 무시 */ }
      throw e;
    }
    return results;
  });
}

// 생성 API 멱등 키: 같은 키 재전송은 새 행을 만들지 않고 기존 행 id를 돌려준다.
// 키는 본문 쓰기와 같은 batch에 기록돼 원자적으로 확정된다.
export const IDEMPOTENCY_DDL = `CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
)`;
const idempotencyReadyByDb = new WeakSet();
export function ensureIdempotency(db) {
  return ensureOnce(idempotencyReadyByDb, db, () => db.prepare(IDEMPOTENCY_DDL).run());
}
export function idempotencyKeyOf(request, b) {
  const raw = request.headers.get("idempotency-key")
    || (b && typeof b.idempotency_key === "string" ? b.idempotency_key : "");
  const key = String(raw || "").trim();
  return key && key.length <= 128 ? key : null;
}
export async function findIdempotent(db, key) {
  if (!key) return null;
  await ensureIdempotency(db);
  return db.prepare(
    "SELECT entity, entity_id FROM idempotency_keys WHERE user_id = ? AND key = ?"
  ).bind(uidOf(db), key).first();
}
export function idempotencyDesc(key, entity, entityId, { fromHistoryLastId = false, userId = DEFAULT_USER_ID } = {}) {
  if (!key) return null;
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  if (fromHistoryLastId) {
    return {
      sql: `INSERT INTO idempotency_keys (user_id, key, entity, entity_id, created_at)
            VALUES (?, ?, ?, (SELECT entity_id FROM history WHERE id = last_insert_rowid()), ?)`,
      binds: [uid, key, entity, new Date().toISOString()],
    };
  }
  return {
    sql: `INSERT INTO idempotency_keys (user_id, key, entity, entity_id, created_at)
          VALUES (?, ?, ?, ?, ?)`,
    binds: [uid, key, entity, entityId == null ? null : String(entityId),
      new Date().toISOString()],
  };
}

export async function fetchRowById(db, table, id) {
  return db.prepare(`SELECT * FROM ${table} WHERE user_id = ? AND id = ?`).bind(uidOf(db), id).first();
}

// 동시 수정 잠금(낙관적 잠금): 사용자 편집 대상 행은 version을 갖고,
// 클라이언트가 expected_version을 보내면 일치할 때만 수정된다 (불일치 409).
// expected_version을 보내지 않는 스킬·자동화 쓰기는 기존처럼 허용하되 version은 올린다.
export const VERSIONED_TABLES = ["notes", "expenses", "events", "assets", "holdings"];
const versionReadyByDb = new WeakSet();
export function ensureVersionColumns(db) {
  return ensureOnce(versionReadyByDb, db, async () => {
    const infos = await Promise.all(VERSIONED_TABLES.map((t) =>
      db.prepare(`PRAGMA table_info(${t})`).all().then((r) => [t, r.results])
    ));
    for (const [t, cols] of infos) {
      if (cols.length && !cols.some((c) => c.name === "version")) {
        try {
          await db.prepare(`ALTER TABLE ${t} ADD COLUMN version INTEGER NOT NULL DEFAULT 1`).run();
        } catch (e) { if (!isDuplicateColErr(e)) throw e; }
      }
    }
    await db.prepare("DROP INDEX IF EXISTS idx_holdings_user_qty").run().catch(() => {});
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_holdings_user_eval_pos ON holdings(user_id, eval_krw DESC) WHERE qty > 0").run().catch(() => {});
  });
}

// 노트 수동 고정: notes.pinned_at (NULL=고정 아님). 열을 새로 만들 때만
// 기존 자동 고정 문서(일일 업무 일지)를 고정 상태로 승계한다. 이후 해제는
// 수동 상태가 정본이라 다시 자동으로 고정하지 않는다.
const notePinReadyByDb = new WeakSet();
export function ensureNotePins(db) {
  return ensureOnce(notePinReadyByDb, db, async () => {
    const cols = (await db.prepare("PRAGMA table_info(notes)").all()).results;
    if (!cols.length) return;
    if (!cols.some((c) => c.name === "pinned_at")) {
      let added = true;
      try {
        await db.prepare("ALTER TABLE notes ADD COLUMN pinned_at TEXT").run();
      } catch (e) {
        if (isDuplicateColErr(e)) added = false;
        else throw e;
      }
      if (added) {
        await db.prepare(
          `UPDATE notes SET pinned_at = datetime('now')
           WHERE user_id = ? AND kind = 'worklog'
             AND replace(title, ' ', '') = '일일업무일지'`
        ).bind(uidOf(db)).run();
      }
    }
    await db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_notes_user_kind_pinned ON notes(user_id, kind, pinned_at)"
    ).run();
  });
}

export function versionConflict(before, b) {
  if (!before || b == null || !("expected_version" in b) || b.expected_version == null) return null;
  const expected = Number(b.expected_version);
  if (!Number.isInteger(expected) || expected < 1) return "expected_version 값이 올바르지 않습니다.";
  if (expected !== Number(before.version ?? 1)) {
    return "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.";
  }
  return null;
}

export const versionGuardSql = (b) =>
  b != null && "expected_version" in b && b.expected_version != null
    ? " AND version = ?" : "";

// ---- Files & file_refs (R2 듀얼 모드 + 참조 테이블) ----
export const FILE_REFS_DDL = `CREATE TABLE IF NOT EXISTS file_refs (
  user_id INTEGER NOT NULL,
  file_id INTEGER NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, file_id, entity, entity_id)
) WITHOUT ROWID`;
const fileRefsReadyByDb = new WeakSet();
export function ensureFileRefs(db) {
  return ensureOnce(fileRefsReadyByDb, db, async () => {
    await db.prepare(FILE_REFS_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_file_refs_entity ON file_refs(user_id, entity, entity_id)").run();
  });
}

const filesSchemaReadyByDb = new WeakSet();
export function ensureFilesSchema(db) {
  return ensureOnce(filesSchemaReadyByDb, db, async () => {
    const cols = new Set((await db.prepare("PRAGMA table_info(files)").all()).results.map((c) => c.name));
    if (!cols.has("r2_key")) {
      try { await db.prepare("ALTER TABLE files ADD COLUMN r2_key TEXT").run(); }
      catch { /* 이미 있음 */ }
    }
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_files_user_created ON files(user_id, created_at DESC)").run();
  });
}

export function extractFileIds(body) {
  if (!body) return [];
  const seen = new Set();
  for (const m of String(body).matchAll(/\/api\/files\/(\d+)/g)) {
    const fid = Number(m[1]);
    if (Number.isSafeInteger(fid) && fid > 0) seen.add(fid);
  }
  return [...seen];
}

export function fileRefSyncDescs(userId, entity, entityId, body, { useLastInsertId = false, deleteOld = true } = {}) {
  const fids = extractFileIds(body);
  const descs = [];
  if (deleteOld && !useLastInsertId && entityId != null) {
    descs.push({
      sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ? AND entity_id = ?",
      binds: [userId, entity, Number(entityId)],
    });
  }
  for (const fid of fids) {
    if (useLastInsertId) {
      descs.push({
        sql: "INSERT OR IGNORE INTO file_refs (user_id, file_id, entity, entity_id) VALUES (?, ?, ?, last_insert_rowid())",
        binds: [userId, fid, entity],
      });
    } else if (entityId != null) {
      descs.push({
        sql: "INSERT OR IGNORE INTO file_refs (user_id, file_id, entity, entity_id) VALUES (?, ?, ?, ?)",
        binds: [userId, fid, entity, Number(entityId)],
      });
    }
  }
  return descs;
}

// ---- 메뉴·스킬 레지스트리 스키마 (assets, registry, admin 공용) ----
export const REGISTRY_DDL = `CREATE TABLE IF NOT EXISTS registry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  menu TEXT NOT NULL,
  name TEXT NOT NULL,
  data_desc TEXT,
  add_method TEXT,
  skill TEXT,
  skill_path TEXT,
  schedule TEXT,
  cron_id TEXT,
  content TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  applied_at TEXT
)`;

const registryReadyByDb = new WeakSet();
export function ensureRegistry(db) {
  return ensureOnce(registryReadyByDb, db, async () => {
    await db.prepare(REGISTRY_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_registry_user_menu ON registry(user_id, menu, id)").run();
    // md 스킬 등록 행 시드 (없을 때만; 삭제해도 다음 콜드 스타트에 복원됨)
    await db.prepare(
      `INSERT INTO registry (user_id, menu, name, data_desc, add_method, skill, skill_path, schedule, cron_id, status, created_at, updated_at, applied_at)
       SELECT ?, '관리', '문서 md (주간 점검)', '전체 컨디션·인프라 구성도 상태·성능 실측 개선치를 주간 점검 문서로 쌓음',
              '스킬 자동', 'md', '~/workspace/custom-skills/local-admin-doc-md/SKILL.md', '월 08:24', 'skill-md',
              'applied', datetime('now'), datetime('now'), datetime('now')
       WHERE NOT EXISTS (SELECT 1 FROM registry WHERE user_id = ? AND skill = 'md')`
    ).bind(uidOf(db), uidOf(db)).run();
  });
}
