import { HttpError, json, parseJsonBody, parsePositiveInt } from "../lib/http.js";
import {
  uidOf,
  ensureRegistry,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  fetchRowById,
} from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";
import { sessionValid, authorized } from "../lib/auth.js";

// ---- 메뉴·스킬 레지스트리 ----
// 사이트 DB가 설정 정본. 사이트에서 수정하면 status=pending(반영 대기)이 되고,
// 동기화 에이전트(scripts/sync_registry.py + 크론 변경)가 실제 스킬 파일·크론에
// 반영한 뒤 applied로 표시한다.

const REGISTRY_FIELDS = ["menu", "name", "data_desc", "add_method", "skill",
  "skill_path", "schedule", "cron_id", "content"];
const REGISTRY_LIMITS = { menu: 60, name: 120, data_desc: 2000, add_method: 200,
  skill: 120, skill_path: 300, schedule: 200, cron_id: 120, content: 200000 };

function registryBody(b, { partial = false } = {}) {
  const out = {};
  for (const f of REGISTRY_FIELDS) {
    if (b[f] === undefined) {
      if (!partial && (f === "menu" || f === "name")) {
        throw new HttpError(400, `${f} 값이 필요합니다.`);
      }
      continue;
    }
    const v = b[f] == null ? null : String(b[f]);
    if ((f === "menu" || f === "name") && !v?.trim()) {
      throw new HttpError(400, `${f} 값이 필요합니다.`);
    }
    if (v && v.length > REGISTRY_LIMITS[f]) {
      throw new HttpError(400, `${f} 값이 너무 깁니다.`);
    }
    out[f] = v;
  }
  return out;
}

const REGISTRY_LIST_COLS = "id, user_id, menu, name, data_desc, add_method, skill, skill_path, schedule, cron_id, status, created_at, updated_at, applied_at, length(COALESCE(content, '')) AS content_len";

export async function handleRegistry(request, env, db, segs, actor) {
  await ensureRegistry(db);
  const now = new Date().toISOString();

  if (request.method === "GET" && segs.length === 1) {
    const includeContent = new URL(request.url).searchParams.get("include_content") === "1";
    const cols = includeContent ? "*" : REGISTRY_LIST_COLS;
    const rows = (await db.prepare(
      `SELECT ${cols} FROM registry WHERE user_id = ? ORDER BY menu, id`
    ).bind(uidOf(db)).all()).results;
    return json({ registry: rows });
  }
  if (request.method === "GET" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const row = await fetchRowById(db, "registry", id);
    return row ? json({ item: row }) : json({ error: "not found" }, 404);
  }
  // 적용 완료 표시는 동기화 에이전트(API 토큰)도 가능
  if (request.method === "POST" && segs.length === 3 && segs[2] === "applied") {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    if (before.status === "applied") return json({ ok: true, item: before, unchanged: true });
    const after = { ...before, status: "applied", applied_at: now, updated_at: now };
    await atomicWrite(db, [{
      sql: "UPDATE registry SET status = 'applied', applied_at = ?, updated_at = ? WHERE user_id = ? AND id = ?",
      binds: [now, now, uidOf(db), id],
    }], [rowChangeDesc(actor, "registry", before, after, "적용 완료", true)]);
    return json({ ok: true, item: after });
  }
  // 생성은 로그인 세션 전용. 수정·삭제는 스킬 레지스트리 현행화용으로 API 토큰도 허용
  const tokenWrite = authorized(request, env)
    && ((request.method === "PUT" && segs.length === 2)
      || (request.method === "DELETE" && segs.length === 2));
  if (!tokenWrite && !(await sessionValid(request, env))) return json({ error: "unauthorized" }, 401);

  if (request.method === "POST" && segs.length === 1) {
    const body = await parseJsonBody(request);
    const fields = registryBody(body);
    const idemKey = idempotencyKeyOf(request, body);
    const dup = await findIdempotent(db, idemKey);
    if (dup) {
      const item = await fetchRowById(db, "registry", Number(dup.entity_id));
      return json({ ok: true, item, duplicate: true });
    }
    const cols = REGISTRY_FIELDS.filter((f) => f in fields);
    const after = { id: null, user_id: uidOf(db), ...Object.fromEntries(
      REGISTRY_FIELDS.map((f) => [f, fields[f] ?? null])),
      status: "pending", created_at: now, updated_at: now, applied_at: null };
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO registry (user_id, ${cols.join(", ")}, status, created_at, updated_at)
       VALUES (?, ${cols.map(() => "?").join(", ")}, 'pending', ?, ?)`,
      binds: [uidOf(db), ...cols.map((c) => fields[c]), now, now],
    }], [
      rowChangeDesc(actor, "registry", null, after, null, false, true),
      idempotencyDesc(idemKey, "registry", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    after.id = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, item: after });
  }
  if (request.method === "PUT" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    const fields = registryBody(await parseJsonBody(request), { partial: true });
    const cols = REGISTRY_FIELDS.filter((f) => f in fields);
    if (!cols.length) return json({ error: "수정할 값이 없습니다." }, 400);
    // 변경된 필드가 없으면 불필요한 pending 전환·이력 복제를 건너뛴다
    const changedCols = cols.filter((c) => (before[c] ?? null) !== (fields[c] ?? null));
    if (!changedCols.length) {
      return json({ ok: true, item: before, unchanged: true });
    }
    // 수정하면 반영 대기로 전환 (동기화 후 applied)
    const after = { ...before, ...fields, status: "pending", applied_at: null, updated_at: now };
    await atomicWrite(db, [{
      sql: `UPDATE registry SET ${changedCols.map((c) => c + " = ?").join(", ")},
         status = 'pending', applied_at = NULL, updated_at = ?
       WHERE user_id = ? AND id = ?`,
      binds: [...changedCols.map((c) => fields[c]), now, uidOf(db), id],
    }], [rowChangeDesc(actor, "registry", before, after, null, true)]);
    return json({ ok: true, item: after });
  }
  if (request.method === "DELETE" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const before = await fetchRowById(db, "registry", id);
    if (!before) return json({ error: "not found" }, 404);
    await atomicWrite(db, [{
      sql: "DELETE FROM registry WHERE user_id = ? AND id = ?", binds: [uidOf(db), id],
    }], [rowChangeDesc(actor, "registry", before, null, null, true)]);
    return json({ ok: true });
  }
  return null;
}


