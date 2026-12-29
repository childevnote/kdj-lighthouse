// ============================================================================
// Layer 3.5: 변경 기록 (history) · 시점 복원
// 모든 쓰기(사용자 UI + 스킬 API 토큰)는 변경 전/후 스냅샷을 history에 남긴다.
// 복원은 역적용이며, 복원 자체도 새 history 행으로 기록돼 다시 되돌릴 수 있다.
// 대량 시드 적재(SQL 직접 적용)는 API를 거치지 않으므로 기록 대상이 아니다.
// ============================================================================
import { DEFAULT_USER_ID, PROTECTED_SETTING_KEYS } from "../config.js";
import { HttpError } from "./http.js";
import { uidOf, ensureOnce, execBatch, fetchRowById, fileRefSyncDescs } from "./db.js";

export const HISTORY_DDL = `CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  menu TEXT NOT NULL,
  title TEXT,
  action TEXT NOT NULL,
  summary TEXT,
  before_json TEXT,
  after_json TEXT,
  batch_id TEXT,
  restored_from INTEGER
)`;
export const HISTORY_IDX_DDL = `CREATE INDEX IF NOT EXISTS idx_history_user_id ON history(user_id, id DESC)`;

// history 행 추정 바이트 (스냅샷 JSON이 대부분)
export const HISTORY_BYTES_EXPR =
  "length(CAST(COALESCE(before_json, '') AS BLOB))" +
  " + length(CAST(COALESCE(after_json, '') AS BLOB))" +
  " + length(CAST(COALESCE(summary, '') AS BLOB))" +
  " + length(CAST(COALESCE(title, '') AS BLOB))";

const historyReadyByDb = new WeakSet();
export function ensureHistory(db) {
  return ensureOnce(historyReadyByDb, db, async () => {
    await db.prepare(HISTORY_DDL).run();
    await db.prepare(HISTORY_IDX_DDL).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_created ON history(user_id, created_at DESC)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_actor_created ON history(user_id, actor, created_at DESC)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_actor_entity_created ON history(user_id, actor, entity, created_at DESC)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_history_user_menu ON history(user_id, menu, id DESC)").run();
  });
}

export const NOTE_KIND_LABELS = {
  qt: "매일묵상", sermon: "설교노트", resume: "이력서", project: "프로젝트",
  worklog: "업무", briefing: "보고", mail: "메일",
};

// 복원 시 INSERT OR REPLACE에 쓸 컬럼 화이트리스트 (스냅샷 키 주입 방지)
export const ENTITY_COLUMNS = {
  notes: ["id", "user_id", "kind", "title", "date", "meta", "body", "notion_url", "pinned_at", "created_at", "updated_at", "version"],
  expenses: ["id", "user_id", "name", "paid_at", "amount", "actual", "card_discount", "prime",
    "total_spend_cum", "total_actual_cum", "month_perf_cum", "month_benefit_cum",
    "category", "method", "io", "month", "notion_url", "source", "name_locked", "name_aliases", "locked_fields", "memo", "created_at", "updated_at", "version"],
  events: ["id", "user_id", "title", "date", "end_date", "category", "priority", "focus", "done", "notion_url", "version"],
  holdings: ["id", "user_id", "name", "ticker", "market", "account", "qty", "avg_price",
    "currency", "purchase_fx", "target_weight", "current_price", "eval_krw", "return_rate", "updated_at", "version"],
  reports: ["id", "user_id", "date", "kind", "total_eval_krw", "principal_krw", "return_rate",
    "fx_rate", "fx_pnl_krw", "body", "created_at"],
  transactions: ["id", "user_id", "date", "section", "type", "name", "code", "fx", "qty",
    "amount_krw", "settle_krw", "price_krw", "fee_krw", "tax_krw",
    "amount_usd", "settle_usd", "price_usd", "fee_usd", "tax_usd",
    "balance_qty", "balance_krw", "balance_usd", "row_hash"],
  assets: ["id", "user_id", "name", "kind", "balance", "monthly", "base_date",
    "maturity", "memo", "sort", "created_at", "updated_at", "version"],
  workout_logs: ["id", "user_id", "date", "exercise", "exercise_id", "set_no", "weight", "reps",
    "to_failure", "done", "created_at", "updated_at"],
  registry: ["id", "user_id", "menu", "name", "data_desc", "add_method", "skill",
    "skill_path", "schedule", "cron_id", "content", "status", "created_at",
    "updated_at", "applied_at"],
};

export const ENTITY_META = {
  notes: { menu: (r) => NOTE_KIND_LABELS[r?.kind] || "노트", title: (r) => r?.title },
  expenses: { menu: () => "지출", title: (r) => r?.name },
  events: { menu: () => "일정", title: (r) => r?.title },
  holdings: { menu: () => "주식", title: (r) => r?.name },
  reports: { menu: () => "리포트", title: (r) => (r ? `${r.date} ${r.kind}` : null) },
  transactions: {
    menu: () => "거래내역",
    title: (r) => (r ? `${r.date} ${r.type}${r.name ? " " + r.name : ""}` : null),
  },
  settings: {
    menu: (r) => (r?.key === "layout" ? "카드 배치" : "관리"),
    title: (r) => ({
      layout: "카드 배치", theme: "테마", fx_card_mode: "환율 카드 표시", month_budget: "월 예산",
      asset_goal_amount: "자산 목표액", asset_goal_date: "자산 목표일",
      asset_checklist: "자산 체크리스트", asset_prescriptions: "포트폴리오 처방 메모",
    }[r?.key] || r?.key),
  },
  passkeys: { menu: () => "인증", title: () => "패스키" },
  registry: { menu: () => "관리", title: (r) => (r ? `레지스트리 ${r.menu} · ${r.name}` : null) },
  workout_logs: { menu: () => "운동", title: (r) => (r ? `${r.date} ${r.exercise} ${r.set_no}세트` : null) },
  assets: { menu: () => "자산", title: (r) => r?.name },
  // 파일 삭제 기록: 데이터(base64)는 보관하지 않으므로 복원 불가 (용량 관리 목적)
  files: { menu: () => "관리", title: (r) => r?.name },
  history: { menu: () => "관리", title: () => "변경 기록 정리" },
};

export const HISTORY_FIELD_LABELS = {
  title: "제목", body: "본문", date: "날짜", end_date: "종료일", meta: "메타",
  name: "이름", paid_at: "결제일시", amount: "금액", actual: "실지출",
  card_discount: "할인", prime: "적립", category: "분류",
  method: "결제수단", io: "지출/수익", source: "기록 출처", name_locked: "이름 잠금", name_aliases: "이름 별칭", locked_fields: "수동 수정 잠금", done: "완료", priority: "중요도",
  focus: "집중", qty: "수량", avg_price: "평균매수가", current_price: "현재가",
  eval_krw: "평가금액", return_rate: "수익률", target_weight: "목표비중",
  total_eval_krw: "총평가", principal_krw: "원금", fx_rate: "환율",
  fx_pnl_krw: "환차손익", value: "값", notion_url: "노션 링크",
  schedule: "주기", content: "스킬 내용", status: "상태", skill: "담당 스킬",
  kind: "종류", balance: "잔액", monthly: "월 납입액", base_date: "잔액 기준일",
  maturity: "만기일", memo: "메모", pinned_at: "고정",
};

export function changedFields(before, after) {
  if (!before || !after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete("updated_at");
  keys.delete("version");
  return [...keys].filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
}

export function historyInsertDesc({ userId = DEFAULT_USER_ID, actor, entity, entityId, menu, title, action, summary, before, after, batchId, restoredFrom, guardChanges = false, useLastInsertId = false }) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  const cols = `user_id, created_at, actor, entity, entity_id, menu, title,
            action, summary, before_json, after_json, batch_id, restored_from`;
  if (useLastInsertId) {
    const afterExpr = after == null ? "NULL" : "json_set(?, '$.id', last_insert_rowid())";
    const binds = [
      uid, new Date().toISOString(), actor, entity,
      menu, title || null, action, summary || null,
      before == null ? null : JSON.stringify(before),
      ...(after == null ? [] : [JSON.stringify(after)]),
      batchId || null, restoredFrom ?? null,
    ];
    const vals = `?, ?, ?, ?, CAST(last_insert_rowid() AS TEXT), ?, ?, ?, ?, ?, ${afterExpr}, ?, ?`;
    return {
      sql: guardChanges
        ? `INSERT INTO history (${cols}) SELECT ${vals} WHERE changes() > 0`
        : `INSERT INTO history (${cols}) VALUES (${vals})`,
      binds,
    };
  }
  return {
    // guardChanges: 직전 쓰기가 실제로 행을 바꿨을 때만 기록한다.
    // version 가드에 걸려 UPDATE가 0행이면 history도 남지 않는다.
    sql: guardChanges
      ? `INSERT INTO history (${cols}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0`
      : `INSERT INTO history (${cols}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    binds: [
      uid, new Date().toISOString(), actor, entity,
      entityId == null ? null : String(entityId), menu, title || null, action, summary || null,
      before == null ? null : JSON.stringify(before),
      after == null ? null : JSON.stringify(after),
      batchId || null, restoredFrom ?? null,
    ],
  };
}

export async function recordHistory(db, entry) {
  await ensureHistory(db);
  const d = historyInsertDesc({ userId: uidOf(db), ...entry });
  await db.prepare(d.sql).bind(...d.binds).run();
  await maybePruneHistory(db);
}

// 변경 기록 보관 정책: 최근 2일만 유지 (복원은 최근 2일 기록만 가능).
// 쓰기 시점에 기회적으로 소량 정리한다 (isolate당 6시간에 1회, 1회 최대 500건).
// 수동 전체 정리는 관리 페이지 버튼(POST /api/admin/history/prune).
export const HISTORY_RETENTION_DAYS = 2;
export const historyCutoffIso = () =>
  new Date(Date.now() - HISTORY_RETENTION_DAYS * 86400000).toISOString();
const HISTORY_PRUNE_CACHE_MAX = 256;
const lastHistoryPruneByUser = new Map();
export function markHistoryPruned(uid, at = Date.now()) {
  if (lastHistoryPruneByUser.size >= HISTORY_PRUNE_CACHE_MAX && !lastHistoryPruneByUser.has(uid)) {
    lastHistoryPruneByUser.delete(lastHistoryPruneByUser.keys().next().value);
  }
  lastHistoryPruneByUser.set(uid, at);
}
export async function maybePruneHistory(db) {
  const uid = uidOf(db);
  const now = Date.now();
  if (now - (lastHistoryPruneByUser.get(uid) || 0) < 6 * 3600000) return;
  markHistoryPruned(uid, now);
  try {
    const cutoff = historyCutoffIso();
    await db.prepare(
      `DELETE FROM history WHERE user_id = ? AND created_at < ?
         AND id IN (SELECT id FROM history
                    WHERE user_id = ? AND created_at < ? ORDER BY id LIMIT 500)`
    ).bind(uid, cutoff, uid, cutoff).run();
  } catch { /* 정리 실패는 본 쓰기에 영향 주지 않음 */ }
}

// 행 단위 변경 기록 문장 생성. 실질 변경이 없으면( updated_at만) null.
export function rowChangeDesc(actor, entity, before, after, actionOverride = null, guardChanges = false, useLastInsertId = false, userId = null) {
  if (!before && !after) return null;
  const fields = changedFields(before, after);
  if (before && after && !fields.length) return null;
  const meta = ENTITY_META[entity];
  const ref = after || before;
  const uid = userId ?? ref?.user_id ?? DEFAULT_USER_ID;
  const action = actionOverride || (!before ? "생성" : !after ? "삭제" : "수정");
  const fieldText = fields.length
    ? " · " + fields.map((f) => HISTORY_FIELD_LABELS[f] || f).join(", ") + " 변경"
    : "";
  return historyInsertDesc({
    userId: uid,
    actor, entity,
    entityId: entity === "settings" ? ref.key : ref.id,
    menu: meta.menu(ref), title: meta.title(ref),
    action,
    summary: action.startsWith("배치")
      ? `카드 ${action}`
      : `${meta.title(ref) || entity} ${action}${fieldText}`,
    before, after, guardChanges, useLastInsertId,
  });
}

export async function recordRowChange(db, actor, entity, before, after, actionOverride = null) {
  const desc = rowChangeDesc(actor, entity, before, after, actionOverride, false, false, uidOf(db));
  if (!desc) return;
  await ensureHistory(db);
  await db.prepare(desc.sql).bind(...desc.binds).run();
  await maybePruneHistory(db);
}

// 본문 쓰기와 history 기록을 한 batch(트랜잭션)로 묶는다.
// history 기록이 실패하면 본문 쓰기도 함께 롤백된다 (반쪽 커밋 방지).
// descs: 쓰기 문장 배열, historyDescs: rowChangeDesc 등 기록 문장 배열.
export async function atomicWrite(db, descs, historyDescs = []) {
  await ensureHistory(db);
  const all = [...descs.filter(Boolean), ...historyDescs.filter(Boolean)];
  const results = await execBatch(db, all);
  await maybePruneHistory(db);
  return results;
}

export const isUnrestorableSettingRow = (row) => {
  if (row?.entity !== "settings") return false;
  let before = null;
  if (row.before_json) { try { before = JSON.parse(row.before_json); } catch { return true; } }
  const key = before?.key ?? row.entity_id;
  if (!key || typeof key !== "string" || PROTECTED_SETTING_KEYS.has(key)) return true;
  return before != null && !("key" in before && "value" in before);
};

// history 행 1건의 역적용 문장 + 복원 기록 문장 생성
export function inverseDescs(row, current, batchId, userId = DEFAULT_USER_ID) {
  const uid = Number.isSafeInteger(Number(userId)) && Number(userId) >= 1
    ? Number(userId) : DEFAULT_USER_ID;
  const before = row.before_json ? JSON.parse(row.before_json) : null;
  const descs = [];
  if (row.entity === "passkeys") {
    throw new HttpError(400, "패스키 등록 기록은 복원할 수 없습니다.");
  }
  if (row.entity === "files") {
    throw new HttpError(400, "삭제된 파일은 데이터가 보관되지 않아 복원할 수 없습니다.");
  }
  if (row.entity === "history") {
    throw new HttpError(400, "변경 기록 정리 기록은 복원할 수 없습니다.");
  }
  if (row.entity === "settings") {
    if (isUnrestorableSettingRow(row)) {
      throw new HttpError(400, "보안·전용 설정 기록은 복원할 수 없습니다.");
    }
    if (!before) {
      descs.push({ sql: "DELETE FROM settings WHERE user_id = ? AND key = ?", binds: [uid, row.entity_id] });
    } else {
      descs.push({
        sql: `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
              ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
        binds: [uid, before.key, before.value],
      });
    }
  } else if (ENTITY_COLUMNS[row.entity]) {
    if (!before) {
      descs.push({
        sql: `DELETE FROM ${row.entity} WHERE user_id = ? AND id = ?`,
        binds: [uid, Number(row.entity_id)],
      });
    } else {
      const cols = ENTITY_COLUMNS[row.entity].filter((c) => c in before);
      const vals = { ...before };
      // 출처 도입 전 스냅샷 복원 시 현재 행의 기록 출처를 유지한다
      if (row.entity === "expenses" && !("source" in before) && current?.source) {
        cols.push("source"); vals.source = current.source;
      }
      // 이름 잠금 도입 전 스냅샷 복원 시 현재 행의 잠금을 유지한다
      if (row.entity === "expenses" && !("name_locked" in before) && current?.name_locked) {
        cols.push("name_locked"); vals.name_locked = current.name_locked;
      }
      if (row.entity === "expenses" && !("name_aliases" in before) && current?.name_aliases) {
        cols.push("name_aliases"); vals.name_aliases = current.name_aliases;
      }
      if (row.entity === "expenses" && !("locked_fields" in before) && current?.locked_fields) {
        cols.push("locked_fields"); vals.locked_fields = current.locked_fields;
      }
      // 메모 도입 전 스냅샷 복원 시 현재 행의 메모를 유지한다
      if (row.entity === "expenses" && !("memo" in before) && current?.memo) {
        cols.push("memo"); vals.memo = current.memo;
      }
      // 고정 도입 전 스냅샷 복원 시 현재 행의 고정 상태를 유지한다
      if (row.entity === "notes" && !("pinned_at" in before) && current?.pinned_at) {
        cols.push("pinned_at"); vals.pinned_at = current.pinned_at;
      }
      descs.push({
        sql: `INSERT OR REPLACE INTO ${row.entity} (${cols.join(", ")})
              VALUES (${cols.map(() => "?").join(", ")})`,
        binds: cols.map((c) => vals[c] ?? null),
      });
    }
  } else {
    throw new HttpError(400, `복원할 수 없는 기록입니다: ${row.entity}`);
  }
  descs.push(historyInsertDesc({
    userId: uid,
    actor: "복원", entity: row.entity, entityId: row.entity_id,
    menu: row.menu, title: row.title, action: "복원",
    summary: `${row.title || row.entity} 복원 (기록 #${row.id} 되돌림)`,
    before: current, after: before, batchId, restoredFrom: row.id,
  }));
  if (row.entity === "notes" || row.entity === "reports") {
    descs.push(...fileRefSyncDescs(uid, row.entity, Number(row.entity_id), before?.body || ""));
  }
  return descs;
}

export async function currentStateOf(db, row) {
  if (row.entity === "settings") {
    return db.prepare("SELECT key, value FROM settings WHERE user_id = ? AND key = ?")
      .bind(uidOf(db), row.entity_id).first();
  }
  if (ENTITY_COLUMNS[row.entity]) return fetchRowById(db, row.entity, Number(row.entity_id));
  return null;
}

export const RESTORE_POINT_LIMIT = 1000;
