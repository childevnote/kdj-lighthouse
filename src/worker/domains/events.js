import { json, parseJsonBody, parsePositiveInt, pageParams } from "../lib/http.js";
import {
  isValidDateTimeStr,
  likePat,
  addDaysIsoStr,
  validatePriorityFocus,
  validateEvent,
} from "../lib/validate.js";
import {
  uidOf,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  fetchRowById,
  ensureVersionColumns,
  versionConflict,
  versionGuardSql,
} from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";

// ---- Events ----

export async function handleEvents(request, db, url, segs, actor) {
  if (request.method !== "GET") await ensureVersionColumns(db);
  if (request.method === "GET" && segs.length === 1) {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const eq = (url.searchParams.get("q") || "").trim();
    const pg = pageParams(url, eq ? 100 : 1000, 2000);
    let sql = "SELECT id, title, date, end_date, category, priority, focus, done, notion_url, version FROM events WHERE user_id = ?";
    const binds = [uidOf(db)];
    if (to) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { sql += " AND date < ?"; binds.push(addDaysIsoStr(to, 1)); }
      else { sql += " AND date <= ?"; binds.push(to + "\uffff"); }
    }
    if (from) { sql += " AND ((end_date IS NULL AND date >= ?) OR end_date >= ?)"; binds.push(from, from); }
    if (eq) {
      sql += " AND (title LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')";
      binds.push(likePat(eq), likePat(eq));
    }
    const countSql = sql.replace(/^SELECT [\s\S]*? FROM events/, "SELECT COUNT(*) AS c FROM events");
    sql += eq ? " ORDER BY date DESC, id DESC LIMIT ? OFFSET ?" : " ORDER BY date, id LIMIT ? OFFSET ?";
    const [rows, countRes] = await Promise.all([
      db.prepare(sql).bind(...binds, pg.limit, pg.offset).all().then((r) => r.results),
      db.prepare(countSql).bind(...binds).first(),
    ]);
    return json({ events: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page });
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    const bad = validateEvent(b) || validatePriorityFocus(b);
    if (bad) return json({ error: bad }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) return json({ ok: true, id: Number(dup.entity_id), duplicate: true });
    const created = { id: null, user_id: uidOf(db), title: b.title.trim(), date: b.date,
      end_date: b.end_date || null, category: b.category || null,
      priority: b.priority || null, focus: b.focus || null, done: b.done ? 1 : 0,
      notion_url: b.notion_url || null, version: 1 };
    const results = await atomicWrite(db, [{
      sql: "INSERT INTO events (user_id, title, date, end_date, category, priority, focus, done, notion_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      binds: [uidOf(db), created.title, created.date, created.end_date,
        created.category, created.priority, created.focus, created.done, created.notion_url],
    }], [
      rowChangeDesc(actor, "events", null, created, null, false, true),
      idempotencyDesc(idemKey, "events", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id: rowId });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "events", id);
      const results = await atomicWrite(db, [{
        sql: "DELETE FROM events WHERE user_id = ? AND id = ?",
        binds: [uidOf(db), id],
      }], [before ? rowChangeDesc(actor, "events", before, null, null, true) : null]);
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      const b = await parseJsonBody(request);
      const bad = validatePriorityFocus(b);
      if (bad) return json({ error: bad }, 400);
      const sets = [];
      const binds = [];
      const vals = {};
      if ("done" in b) {
        if (typeof b.done !== "boolean") return json({ error: "완료(done) 값은 불리언이어야 합니다." }, 400);
        sets.push("done = ?");
        binds.push(b.done ? 1 : 0); vals.done = b.done ? 1 : 0;
      }
      if ("priority" in b) { sets.push("priority = ?"); binds.push(b.priority || null); vals.priority = b.priority || null; }
      if ("focus" in b) { sets.push("focus = ?"); binds.push(b.focus || null); vals.focus = b.focus || null; }
      if ("date" in b) {
        if (!isValidDateTimeStr(b.date || "")) return json({ error: "시작 날짜 형식이 올바르지 않습니다." }, 400);
        sets.push("date = ?");
        binds.push(b.date); vals.date = b.date;
      }
      if ("end_date" in b) {
        if (b.end_date && !isValidDateTimeStr(b.end_date)) {
          return json({ error: "종료 날짜 형식이 올바르지 않습니다." }, 400);
        }
        sets.push("end_date = ?");
        binds.push(b.end_date || null); vals.end_date = b.end_date || null;
      }
      if ("title" in b && b.title) {
        const trimmed = String(b.title).trim();
        if (!trimmed) return json({ error: "제목을 입력해주세요." }, 400);
        sets.push("title = ?");
        binds.push(trimmed); vals.title = trimmed;
      }
      if ("category" in b) { sets.push("category = ?"); binds.push(b.category || null); vals.category = b.category || null; }
      if ("notion_url" in b) { sets.push("notion_url = ?"); binds.push(b.notion_url || null); vals.notion_url = b.notion_url || null; }
      if (!sets.length) return json({ error: "수정할 항목이 없습니다." }, 400);
      // 부분 수정에서도 시작/종료 날짜 역전 방지
      if ("date" in b || "end_date" in b) {
        let startDate = "date" in b ? b.date : null;
        let endDate = "end_date" in b ? (b.end_date || null) : undefined;
        if (startDate === null || endDate === undefined) {
          const cur = await db.prepare("SELECT date, end_date FROM events WHERE user_id = ? AND id = ?")
            .bind(uidOf(db), id).first();
          if (cur) {
            if (startDate === null) startDate = cur.date;
            if (endDate === undefined) endDate = cur.end_date;
          }
        }
        if (startDate && endDate && endDate.slice(0, 10) < startDate.slice(0, 10)) {
          return json({ error: "종료일이 시작일보다 빠릅니다." }, 400);
        }
      }
      const before = await fetchRowById(db, "events", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, b);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      sets.push("version = version + 1");
      binds.push(uidOf(db), id);
      if (versionGuardSql(b)) binds.push(Number(b.expected_version));
      const after = { ...before, ...vals, version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE events SET ${sets.join(", ")} WHERE user_id = ? AND id = ?${versionGuardSql(b)}`,
        binds,
      }], [rowChangeDesc(actor, "events", before, after, null, true)]);
      if (versionGuardSql(b) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "events", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      // PUT이어도 생략한 필드는 기존 값을 유지한다 (명시적 null만 비운다)
      const b = {
        title: "title" in raw ? raw.title : before.title,
        date: "date" in raw ? raw.date : before.date,
        end_date: "end_date" in raw ? raw.end_date : before.end_date,
        category: "category" in raw ? raw.category : before.category,
        priority: "priority" in raw ? raw.priority : before.priority,
        focus: "focus" in raw ? raw.focus : before.focus,
        done: "done" in raw ? raw.done : !!before.done,
      };
      const bad = validateEvent(b) || validatePriorityFocus(b);
      if (bad) return json({ error: bad }, 400);
      const binds = [
        String(b.title).trim(), b.date, b.end_date || null, b.category || null,
        b.priority || null, b.focus || null, b.done ? 1 : 0, uidOf(db), id,
      ];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const after = { ...before, title: String(b.title).trim(), date: b.date,
        end_date: b.end_date || null, category: b.category || null,
        priority: b.priority || null, focus: b.focus || null, done: b.done ? 1 : 0,
        version: (before.version ?? 1) + 1 };
      const results = await atomicWrite(db, [{
        sql: `UPDATE events SET title = ?, date = ?, end_date = ?, category = ?, priority = ?, focus = ?, done = ?, version = version + 1 WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "events", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
  }
  return null;
}

