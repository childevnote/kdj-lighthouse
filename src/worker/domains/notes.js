import { NOTE_KINDS } from "../config.js";
import { json, parseJsonBody, parsePositiveInt, pageParams } from "../lib/http.js";
import { likePat, nextMonthIso, snippetSql, validateNote } from "../lib/validate.js";
import {
  uidOf,
  execBatch,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  fetchRowById,
  ensureVersionColumns,
  ensureNotePins,
  versionConflict,
  versionGuardSql,
  ensureFileRefs,
  extractFileIds,
  fileRefSyncDescs,
} from "../lib/db.js";
import { rowChangeDesc, atomicWrite } from "../lib/history.js";

// ---- Notes & Search ----

// 날짜 필드를 두지 않는 종류 (업무·보고·묵상·CV): 목록·상세·DB 모두 날짜 없음.
// 연월 필터·기본 정렬은 등록날짜(meta 생성 일시 우선, 없으면 created_at KST) 기준.
export const NOTE_NO_DATE_KINDS = new Set(["briefing", "qt", "sermon", "resume", "project", "worklog"]);
const NOTE_CREATED_EXPR = `COALESCE(
  CASE WHEN json_valid(meta) THEN json_extract(meta, '$.notion_created') END,
  CASE WHEN json_valid(meta) THEN json_extract(meta, '$."생성 일시"') END,
  datetime(created_at, '+9 hours'))`;

// ---- 노트 사용자 컬럼 ----
// 목록마다 컬럼을 추가할 수 있고, 추가 시점에 정렬(sort)/필터(filter) 중
// 하나를 정하면 이후에는 바꿀 수 없다. 정의는 settings.note_columns
// ({ kind: [{id,label,mode}] }), 값은 각 노트 meta.custom_columns[id]에 둔다.
// 관리 문서(admindoc)는 성능 개선치 시스템 컬럼을 항상 앞에 둔다.
const NOTE_COLUMN_MODES = new Set(["sort", "filter"]);
const NOTE_COLUMN_MAX = 8;
const ADMIN_DOC_PERF_COLUMNS = [
  { id: "perf_ttfb", label: "TTFB 개선", mode: "sort", system: true, metaPath: "perf_values.ttfb_ms", pctPath: "perf_improvement.ttfb_ms", unit: "ms", format: "pct" },
  { id: "perf_api", label: "API 개선", mode: "sort", system: true, metaPath: "perf_values.api_ms", pctPath: "perf_improvement.api_ms", unit: "ms", format: "pct" },
  { id: "perf_db", label: "DB 개선", mode: "sort", system: true, metaPath: "perf_values.db_ms", pctPath: "perf_improvement.db_ms", unit: "ms", format: "pct" },
  { id: "perf_stats", label: "통계 개선", mode: "sort", system: true, metaPath: "perf_values.stats_ms", pctPath: "perf_improvement.stats_ms", unit: "ms", format: "pct" },
  { id: "condition", label: "컨디션", mode: "filter", system: true, metaPath: "condition" },
];
async function readNoteColumnsSetting(db) {
  try {
    const row = await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'note_columns'")
      .bind(uidOf(db)).first();
    const v = row?.value ? JSON.parse(row.value) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}
const sanitizeNoteColumns = (list) => (Array.isArray(list) ? list : [])
  .filter((c) => c && typeof c.id === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(c.id)
    && typeof c.label === "string" && c.label.trim() && NOTE_COLUMN_MODES.has(c.mode))
  .slice(0, NOTE_COLUMN_MAX)
  .map((c) => ({ id: c.id, label: c.label.trim().slice(0, 20), mode: c.mode }));
async function noteColumnsFor(db, kind) {
  const all = await readNoteColumnsSetting(db);
  const custom = sanitizeNoteColumns(all[kind]);
  return kind === "admindoc" ? [...ADMIN_DOC_PERF_COLUMNS, ...custom] : custom;
}
// 컬럼 값 SQL 식: 시스템 컬럼은 metaPath, 사용자 컬럼은 meta.custom_columns.<id>
function noteColumnExpr(col) {
  const path = col.system
    ? "$." + col.metaPath.split(".").map((x) => `"${x}"`).join(".")
    : `$.custom_columns."${col.id}"`;
  return `CASE WHEN json_valid(meta) THEN json_extract(meta, '${path}') END`;
}
// 필터 방식 사용자 컬럼은 다중 배지 배열(과거 단일 문자열·숫자 호환)로 다룬다
function noteFilterValuesSql(col) {
  const path = `$.custom_columns."${col.id}"`;
  return `CASE WHEN json_valid(meta) THEN
    CASE json_type(meta, '${path}')
      WHEN 'array' THEN json_extract(meta, '${path}')
      WHEN 'text' THEN CASE WHEN trim(json_extract(meta, '${path}')) <> ''
        THEN json_array(trim(json_extract(meta, '${path}'))) ELSE '[]' END
      WHEN 'integer' THEN json_array(CAST(json_extract(meta, '${path}') AS TEXT))
      WHEN 'real' THEN json_array(CAST(json_extract(meta, '${path}') AS TEXT))
      ELSE '[]' END
  ELSE '[]' END`;
}
const NOTE_FILTER_BADGE_MAX = 20;
const normalizeFilterBadges = (raw) => {
  const arr = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const t = String(item ?? "").trim().slice(0, 100);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= NOTE_FILTER_BADGE_MAX) break;
  }
  return out;
};
async function writeNoteColumnsSetting(db, actor, all) {
  const before = await db.prepare(
    "SELECT key, value FROM settings WHERE user_id = ? AND key = 'note_columns'")
    .bind(uidOf(db)).first();
  await atomicWrite(db, [{
    sql: `INSERT INTO settings (user_id, key, value) VALUES (?, 'note_columns', ?)
          ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
    binds: [uidOf(db), JSON.stringify(all)],
  }], [rowChangeDesc(actor, "settings", before,
    { key: "note_columns", value: JSON.stringify(all) }, null, true, false, uidOf(db))]);
}
const parseColumnValue = (v) => {
  if (v == null) return null;
  const t = String(v).trim().slice(0, 100);
  if (!t) return null;
  // 숫자 문자열은 숫자로 저장해 정렬이 숫자 기준으로 동작하게 한다
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
};


export async function handleNotes(request, db, url, segs, actor) {
  if (request.method !== "GET") {
    await Promise.all([ensureVersionColumns(db), ensureNotePins(db)]);
  }
  // 사용자 컬럼 추가/삭제: POST /api/notes/columns, DELETE /api/notes/columns/:kind/:id
  if (segs[1] === "columns") {
    if (request.method === "POST" && segs.length === 2) {
      const b = await parseJsonBody(request);
      const kind = String(b?.kind || "");
      const label = String(b?.label || "").trim();
      const mode = String(b?.mode || "");
      if (!NOTE_KINDS.has(kind)) return json({ error: "문서 종류(kind)가 올바르지 않습니다." }, 400);
      if (kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      if (!label || [...label].length > 20) return json({ error: "컬럼명은 1~20자로 입력해 주세요." }, 400);
      if (!NOTE_COLUMN_MODES.has(mode)) return json({ error: "컬럼 방식은 정렬 또는 필터 중 하나여야 합니다." }, 400);
      const all = await readNoteColumnsSetting(db);
      const list = sanitizeNoteColumns(all[kind]);
      const systemLabels = kind === "admindoc" ? ADMIN_DOC_PERF_COLUMNS.map((c) => c.label) : [];
      if (list.some((c) => c.label === label) || systemLabels.includes(label))
        return json({ error: "같은 이름의 컬럼이 이미 있습니다." }, 400);
      if (list.length >= NOTE_COLUMN_MAX)
        return json({ error: `컬럼은 목록당 최대 ${NOTE_COLUMN_MAX}개까지 추가할 수 있습니다.` }, 400);
      const col = { id: "c_" + Math.random().toString(36).slice(2, 10), label, mode };
      all[kind] = [...list, col];
      await writeNoteColumnsSetting(db, actor, all);
      return json({ ok: true, column: col, columns: await noteColumnsFor(db, kind) });
    }
    if (request.method === "DELETE" && segs.length === 4) {
      const kind = segs[2], id = segs[3];
      if (!NOTE_KINDS.has(kind)) return json({ error: "문서 종류(kind)가 올바르지 않습니다." }, 400);
      if (kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      const all = await readNoteColumnsSetting(db);
      const list = sanitizeNoteColumns(all[kind]);
      if (!list.some((c) => c.id === id)) return json({ error: "컬럼을 찾을 수 없습니다." }, 404);
      all[kind] = list.filter((c) => c.id !== id);
      await writeNoteColumnsSetting(db, actor, all);
      return json({ ok: true, columns: await noteColumnsFor(db, kind) });
    }
    return json({ error: "not found" }, 404);
  }
  // 컬럼 값 인라인 수정: PATCH /api/notes/:id/column { column_id, value }
  if (request.method === "PATCH" && segs.length === 3 && segs[2] === "column") {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const b = await parseJsonBody(request);
    const before = await fetchRowById(db, "notes", id);
    if (!before) return json({ error: "not found" }, 404);
    if (before.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
    const conflict = versionConflict(before, b);
    if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
    const cols = await noteColumnsFor(db, before.kind);
    const col = cols.find((c) => c.id === b?.column_id && !c.system);
    if (!col) return json({ error: "수정할 수 있는 컬럼이 아닙니다." }, 400);
    let meta = {};
    try { meta = before.meta ? JSON.parse(before.meta) : {}; } catch { meta = {}; }
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) meta = {};
    const custom = { ...(meta.custom_columns && typeof meta.custom_columns === "object"
      ? meta.custom_columns : {}) };
    let value;
    if (col.mode === "filter") {
      const current = normalizeFilterBadges(custom[col.id]);
      const action = b?.action;
      if (action === "add") {
        const badge = String(b?.value ?? "").trim().slice(0, 100);
        if (!badge) return json({ error: "추가할 배지 값을 입력해 주세요." }, 400);
        if (!current.includes(badge) && current.length >= NOTE_FILTER_BADGE_MAX)
          return json({ error: `배지는 최대 ${NOTE_FILTER_BADGE_MAX}개까지 추가할 수 있습니다.` }, 400);
        const next = current.includes(badge) ? current : [...current, badge];
        value = next.length ? next : null;
      } else if (action === "remove") {
        const badge = String(b?.value ?? "").trim().slice(0, 100);
        const next = current.filter((x) => x !== badge);
        value = next.length ? next : null;
      } else if (action !== undefined) {
        return json({ error: "필터 컬럼은 배지 추가 또는 삭제만 가능합니다." }, 400);
      } else {
        const next = normalizeFilterBadges(b?.values !== undefined ? b.values : b?.value);
        value = next.length ? next : null;
      }
    } else {
      if (b?.action !== undefined)
        return json({ error: "배지 추가·삭제는 필터 컬럼에서만 가능합니다." }, 400);
      value = parseColumnValue(b?.value);
    }
    if (value == null) delete custom[col.id]; else custom[col.id] = value;
    meta.custom_columns = custom;
    const after = { ...before, meta: JSON.stringify(meta), version: (before.version ?? 1) + 1 };
    const binds = [after.meta, uidOf(db), id];
    if (versionGuardSql(b)) binds.push(Number(b.expected_version));
    const results = await atomicWrite(db, [{
      sql: `UPDATE notes SET meta = ?, version = version + 1 WHERE user_id = ? AND id = ?${versionGuardSql(b)}`,
      binds,
    }], [rowChangeDesc(actor, "notes", before, after, null, true)]);
    if (versionGuardSql(b) && !(results[0]?.meta?.changes > 0)) {
      return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
    }
    return json({ ok: true, id, column_id: col.id, value, version: after.version });
  }
  if (request.method === "GET" && segs.length === 1) {
    const kind = url.searchParams.get("kind");
    if (!NOTE_KINDS.has(kind)) return json({ error: "문서 종류(kind)가 필요합니다." }, 400);
    const nq = (url.searchParams.get("q") || "").trim();
    let sql = `SELECT id, kind, title, date, meta, notion_url, pinned_at, created_at, updated_at, version,
                      length(COALESCE(body, '')) AS body_len
                      ${nq ? ", " + snippetSql("body") + " AS snippet" : ""}
               FROM notes WHERE user_id = ? AND kind = ?`;
    const binds = nq ? [nq, nq, uidOf(db), kind] : [uidOf(db), kind];
    if (nq) {
      sql += ` AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                    OR meta LIKE ? ESCAPE '\\' OR date LIKE ? ESCAPE '\\')`;
      binds.push(likePat(nq), likePat(nq), likePat(nq), likePat(nq));
    }
    const pg = pageParams(url, nq ? 200 : 1000, 1000);
    // 수동 고정 문서는 전 종류 공통으로 목록에서 빼고 pinned_notes로 따로 내려준다
    sql += " AND pinned_at IS NULL";
    const group = (url.searchParams.get("group") || "").trim();
    if (kind === "project" && group) {
      if (group === "기타") sql += " AND COALESCE(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.root') END, '기타') = '기타'";
      else { sql += " AND json_valid(meta) AND json_extract(meta, '$.root') = ?"; binds.push(group); }
    }
    // 설교노트 종류 필터: meta.category 단일 값
    const category = (url.searchParams.get("category") || "").trim();
    if (kind === "sermon" && category === "__none__") {
      sql += " AND (NOT json_valid(meta) OR json_extract(meta, '$.category') IS NULL)";
    } else if (kind === "sermon" && category) {
      sql += " AND json_valid(meta) AND json_extract(meta, '$.category') = ?";
      binds.push(category);
    }
    // 업무 일지 종류 필터: meta.종류는 JSON 배열 문자열('["업무","환경"]') 또는 배열.
    // tag 반복 파라미터·tags 쉼표 목록으로 다중선택(선택 중 하나라도 있으면 표시).
    const WORKLOG_TAGS_SQL = `CASE WHEN json_valid(meta) THEN
      CASE WHEN json_valid(json_extract(meta, '$.종류')) THEN
        CASE WHEN json_type(json_extract(meta, '$.종류')) = 'array'
             THEN json_extract(meta, '$.종류') ELSE '[]' END
      ELSE '[]' END
    ELSE '[]' END`;
    const selectedTags = [...new Set([
      ...url.searchParams.getAll("tag"),
      ...(url.searchParams.get("tags") || "").split(","),
    ].map((v) => v.trim()).filter(Boolean))];
    if (kind === "worklog" && selectedTags.length) {
      sql += ` AND json_valid(meta) AND EXISTS (
                 SELECT 1 FROM json_each(${WORKLOG_TAGS_SQL})
                 WHERE value IN (SELECT value FROM json_each(?)))`;
      binds.push(JSON.stringify(selectedTags));
    }
    // 공통 연월 필터: 날짜 없는 종류는 등록날짜 기준, 메일·메모는 날짜 기준
    const noDateKind = NOTE_NO_DATE_KINDS.has(kind);
    const month = (url.searchParams.get("month") || "").trim();
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      if (noDateKind) { sql += ` AND substr(${NOTE_CREATED_EXPR}, 1, 7) = ?`; binds.push(month); }
      else { sql += " AND date >= ? AND date < ?"; binds.push(month, nextMonthIso(month)); }
    }
    const dateState = (url.searchParams.get("date_state") || "").trim();
    if (!noDateKind && dateState === "has") sql += " AND date IS NOT NULL AND date <> ''";
    else if (!noDateKind && dateState === "none") sql += " AND (date IS NULL OR date = '')";
    // 설교자·본문 필터 (설교만, 본문은 배열. 묵상 본문 필터는 제거돼 옛 passage 파라미터를 무시한다)
    const preacher = (url.searchParams.get("preacher") || "").trim();
    if (kind === "sermon" && preacher === "__none__") {
      sql += " AND COALESCE(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.preacher') END, '') = ''";
    } else if (kind === "sermon" && preacher) {
      sql += " AND json_valid(meta) AND json_extract(meta, '$.preacher') = ?";
      binds.push(preacher);
    }
    const passage = (url.searchParams.get("passage") || "").trim();
    if (kind === "sermon" && passage) {
      sql += ` AND json_valid(meta) AND EXISTS (SELECT 1 FROM json_each(
                 CASE WHEN json_type(meta, '$.passage') = 'array'
                      THEN json_extract(meta, '$.passage') ELSE '[]' END)
                 WHERE value = ?)`;
      binds.push(passage);
    }
    // 메일 상태 필터: 건수가 0보다 큰 기록만
    const MAIL_STATE_KEYS = {
      review: "검토 필요", new: "신규", read: "읽음 처리", deleted: "삭제 처리",
    };
    const mailState = (url.searchParams.get("mail_state") || "").trim();
    if (kind === "mail" && Object.hasOwn(MAIL_STATE_KEYS, mailState)) {
      sql += ` AND json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."${MAIL_STATE_KEYS[mailState]}"'), 0) AS REAL) > 0`;
    }
    // 사용자/시스템 컬럼 필터: cf_<컬럼id>=값 (필터 방식 컬럼만)
    const noteColumns = await noteColumnsFor(db, kind);
    for (const col of noteColumns) {
      if (col.mode !== "filter") continue;
      const v = (url.searchParams.get("cf_" + col.id) || "").trim();
      if (!v) continue;
      if (col.system) {
        if (v === "__none__") {
          sql += ` AND COALESCE(CAST(${noteColumnExpr(col)} AS TEXT), '') = ''`;
        } else {
          sql += ` AND CAST(${noteColumnExpr(col)} AS TEXT) = ?`;
          binds.push(v);
        }
      } else {
        const arrSql = noteFilterValuesSql(col);
        if (v === "__none__") {
          sql += ` AND NOT EXISTS (SELECT 1 FROM json_each(${arrSql}) je WHERE trim(CAST(je.value AS TEXT)) <> '')`;
        } else {
          sql += ` AND EXISTS (SELECT 1 FROM json_each(${arrSql}) je WHERE trim(CAST(je.value AS TEXT)) = ?)`;
          binds.push(v);
        }
      }
    }
    const countSql = sql.replace(/^SELECT [\s\S]*? FROM notes/, "SELECT COUNT(*) AS c FROM notes");
    const countBinds = nq ? binds.slice(2) : [...binds]; // 스니펫 플레이스홀더 2개 제외
    // 목록 컬럼 정렬 (화이트리스트). 기본은 날짜 내림차순, 검색은 제목 일치 우선.
    const jv = (expr, fallback = "''") => `CASE WHEN json_valid(meta) THEN ${expr} ELSE ${fallback} END`;
    const SORT_EXPR = {
      title: "title",
      // 날짜 없는 종류의 옛 date 정렬은 등록날짜로 승계한다
      date: noDateKind ? NOTE_CREATED_EXPR : "date",
      // 등록날짜 표시는 meta 생성 일시 우선이라 정렬 기준도 표시값과 맞춘다
      created: NOTE_CREATED_EXPR,
      updated: "updated_at",
      body_len: "length(COALESCE(body, ''))",
      tag: `COALESCE(json_extract(${WORKLOG_TAGS_SQL}, '$[0]'), '')`,
      preacher: `COALESCE(${jv("json_extract(meta, '$.preacher')", "NULL")}, '')`,
      category: `COALESCE(${jv("json_extract(meta, '$.category')", "NULL")}, '')`,
      passage: `COALESCE(${jv("json_extract(meta, '$.passage[0]')", "NULL")}, ${jv("json_extract(meta, '$.passage')", "NULL")}, '')`,
      mail_new: jv('CAST(COALESCE(json_extract(meta, \'$."신규"\'), 0) AS REAL)', "0"),
      mail_read: jv('CAST(COALESCE(json_extract(meta, \'$."읽음 처리"\'), 0) AS REAL)', "0"),
      mail_review: jv('CAST(COALESCE(json_extract(meta, \'$."검토 필요"\'), 0) AS REAL)', "0"),
      mail_deleted: jv('CAST(COALESCE(json_extract(meta, \'$."삭제 처리"\'), 0) AS REAL)', "0"),
    };
    const sortKey = url.searchParams.get("sort");
    const sortDir = url.searchParams.get("dir") === "asc" ? "ASC" : "DESC";
    const sortCol = typeof sortKey === "string" && sortKey.startsWith("col:")
      ? noteColumns.find((c) => c.id === sortKey.slice(4) && c.mode === "sort") : null;
    if (sortCol) {
      const expr = noteColumnExpr(sortCol);
      sql += ` ORDER BY (${expr} IS NULL OR ${expr} = ''), ${expr} ${sortDir}, id DESC LIMIT ? OFFSET ?`;
    } else if (Object.hasOwn(SORT_EXPR, sortKey)) {
      const expr = SORT_EXPR[sortKey];
      sql += ` ORDER BY (${expr} IS NULL OR ${expr} = ''), ${expr} ${sortDir}, id DESC LIMIT ? OFFSET ?`;
    } else if (nq) {
      sql += ` ORDER BY (title LIKE ? ESCAPE '\\') DESC, ${noDateKind ? NOTE_CREATED_EXPR : "date"} DESC, id DESC LIMIT ? OFFSET ?`;
      binds.push(likePat(nq));
    } else {
      sql += ` ORDER BY ${noDateKind ? NOTE_CREATED_EXPR : "date"} DESC, id DESC LIMIT ? OFFSET ?`;
    }
    binds.push(pg.limit, pg.offset);
    const includeFacets = url.searchParams.get("include_facets") !== "0";
    const facetExcl = " AND pinned_at IS NULL";
    const facetQueries = {};
    if (includeFacets) {
      facetQueries.date_summary = db.prepare(
        `SELECT CASE WHEN ${noDateKind ? NOTE_CREATED_EXPR : "date"} IS NOT NULL AND ${noDateKind ? NOTE_CREATED_EXPR : "date"} <> '' THEN substr(${noDateKind ? NOTE_CREATED_EXPR : "date"}, 1, 7) ELSE '' END AS month,
                COUNT(*) AS c
         FROM notes WHERE user_id = ? AND kind = ?${facetExcl}
         GROUP BY month ORDER BY month DESC`)
        .bind(uidOf(db), kind).all().then((r) => r.results);
      facetQueries.pinned_notes = db.prepare(
        `SELECT id, kind, title, date, meta, notion_url, pinned_at, created_at, updated_at, version,
                length(COALESCE(body, '')) AS body_len
         FROM notes WHERE user_id = ? AND kind = ? AND pinned_at IS NOT NULL
         ORDER BY pinned_at DESC, id DESC`)
        .bind(uidOf(db), kind).all().then((r) => r.results);
      if (kind === "project")
        facetQueries.groups = db.prepare(
          `SELECT COALESCE(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.root') END, '기타') AS root, COUNT(*) AS c
           FROM notes WHERE user_id = ? AND kind = 'project'${facetExcl} GROUP BY root`)
          .bind(uidOf(db)).all().then((r) => r.results);
      if (kind === "sermon") {
        facetQueries.tags = db.prepare(
          `SELECT CASE WHEN json_valid(meta) THEN json_extract(meta, '$.category') END AS tag, COUNT(*) AS c
           FROM notes WHERE user_id = ? AND kind = 'sermon'${facetExcl}
           GROUP BY tag ORDER BY c DESC, tag`)
          .bind(uidOf(db)).all().then((r) => r.results);
        facetQueries.preachers = db.prepare(
          `SELECT COALESCE(NULLIF(CASE WHEN json_valid(meta) THEN json_extract(meta, '$.preacher') END, ''), '__none__') AS preacher,
                  COUNT(*) AS c FROM notes
           WHERE user_id = ? AND kind = 'sermon'${facetExcl}
           GROUP BY preacher ORDER BY c DESC, preacher`)
          .bind(uidOf(db)).all().then((r) => r.results);
        facetQueries.passages = db.prepare(
          `SELECT je.value AS passage, COUNT(*) AS c
           FROM notes, json_each(CASE WHEN json_valid(meta) AND json_type(meta, '$.passage') = 'array'
                THEN json_extract(meta, '$.passage') ELSE '[]' END) je
           WHERE user_id = ? AND kind = 'sermon'${facetExcl}
           GROUP BY je.value ORDER BY c DESC, passage`)
          .bind(uidOf(db)).all().then((r) => r.results);
      }
      if (kind === "mail")
        facetQueries.mail_states = db.prepare(
          `SELECT
             SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."검토 필요"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS review,
             SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."신규"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS new,
             SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."읽음 처리"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS read,
             SUM(CASE WHEN json_valid(meta) AND CAST(COALESCE(json_extract(meta, '$."삭제 처리"'), 0) AS REAL) > 0 THEN 1 ELSE 0 END) AS deleted
           FROM notes WHERE user_id = ? AND kind = 'mail'${facetExcl}`)
          .bind(uidOf(db)).first();
      if (kind === "worklog")
        facetQueries.tags = db.prepare(
          `SELECT je.value AS tag, COUNT(*) AS c
           FROM notes, json_each(${WORKLOG_TAGS_SQL}) je
           WHERE notes.user_id = ? AND kind = 'worklog' AND notes.pinned_at IS NULL
           GROUP BY je.value ORDER BY c DESC, tag`)
          .bind(uidOf(db)).all().then((r) => r.results);
      // 필터 방식 컬럼의 값별 건수 (고정 문서 제외)
      const filterCols = noteColumns.filter((c) => c.mode === "filter");
      if (filterCols.length) {
        facetQueries.column_facets = Promise.all(filterCols.map(async (col) => {
          if (col.system) {
            const expr = noteColumnExpr(col);
            const rows = (await db.prepare(
              `SELECT COALESCE(NULLIF(CAST(${expr} AS TEXT), ''), '__none__') AS value, COUNT(*) AS c
               FROM notes WHERE user_id = ? AND kind = ?${facetExcl}
               GROUP BY value ORDER BY c DESC, value`).bind(uidOf(db), kind).all()).results;
            return [col.id, rows];
          }
          const arrSql = noteFilterValuesSql(col);
          const rows = (await db.prepare(
            `SELECT value, COUNT(*) AS c FROM (
               SELECT DISTINCT notes.id AS nid, trim(CAST(je.value AS TEXT)) AS value
                 FROM notes, json_each(${arrSql}) je
                WHERE notes.user_id = ? AND notes.kind = ?${facetExcl}
                  AND trim(CAST(je.value AS TEXT)) <> ''
               UNION ALL
               SELECT notes.id AS nid, '__none__' AS value
                 FROM notes
                WHERE notes.user_id = ? AND notes.kind = ?${facetExcl}
                  AND NOT EXISTS (
                    SELECT 1 FROM json_each(${arrSql}) je
                     WHERE trim(CAST(je.value AS TEXT)) <> ''
                  )
             ) GROUP BY value ORDER BY c DESC, value`)
            .bind(uidOf(db), kind, uidOf(db), kind).all()).results;
          return [col.id, rows];
        })).then((entries) => Object.fromEntries(entries));
      }
    }
    const facetKeys = Object.keys(facetQueries);
    const [rows, countRes, ...facetVals] = await Promise.all([
      db.prepare(sql).bind(...binds).all().then((r) => r.results),
      db.prepare(countSql).bind(...countBinds).first(),
      ...facetKeys.map((k) => facetQueries[k]),
    ]);
    const facets = Object.fromEntries(facetKeys.map((k, i) => [k, facetVals[i]]));
    const dateSummary = facets.date_summary || [];
    const facetMonths = dateSummary.filter((r) => r.month !== "");
    const noDateCount = dateSummary.find((r) => r.month === "")?.c ?? 0;
    const hasDateCount = facetMonths.reduce((sum, r) => sum + r.c, 0);
    const totalAllCount = hasDateCount + noDateCount;
    const dateStates = totalAllCount > 0
      ? { has_date: hasDateCount, no_date: noDateCount }
      : { has_date: null, no_date: null };
    return json({
      notes: rows, total: countRes?.c ?? 0, page: pg.page, per_page: pg.per_page,
      ...(includeFacets ? {
        months: facetMonths, total_all: totalAllCount, date_states: dateStates,
        ...(facets.groups ? { groups: facets.groups } : {}),
        ...(facets.tags ? { tags: facets.tags } : {}),
        ...(facets.preachers ? { preachers: facets.preachers } : {}),
        ...(facets.passages ? { passages: facets.passages } : {}),
        ...(facets.mail_states ? { mail_states: facets.mail_states } : {}),
        column_facets: facets.column_facets || {},
        pinned_notes: facets.pinned_notes || [],
        // 구 클라이언트 호환: 첫 고정 문서 하나
        pinned: facets.pinned_notes?.[0] ?? null,
      } : {}),
      columns: noteColumns,
    });
  }
  if (request.method === "GET" && segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    const row = await db.prepare("SELECT * FROM notes WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), id).first();
    return row ? json(row) : json({ error: "not found" }, 404);
  }
  if (request.method === "POST" && segs.length === 1) {
    const b = await parseJsonBody(request);
    if (b?.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
    const bad = validateNote(b);
    if (bad) return json({ error: bad }, 400);
    if ("pinned" in b && typeof b.pinned !== "boolean")
      return json({ error: "고정 여부(pinned)는 true 또는 false여야 합니다." }, 400);
    const idemKey = idempotencyKeyOf(request, b);
    const dup = await findIdempotent(db, idemKey);
    if (dup) return json({ ok: true, id: Number(dup.entity_id), version: 1, duplicate: true });
    const metaVal = b.meta == null ? null
      : typeof b.meta === "string" ? b.meta : JSON.stringify(b.meta);
    const created = { id: null, user_id: uidOf(db), kind: b.kind, title: b.title.trim(),
      // 날짜 없는 종류는 입력이 와도 저장하지 않는다 (데이터 차원 제거)
      date: NOTE_NO_DATE_KINDS.has(b.kind) ? null : (b.date || null),
      meta: metaVal, body: b.body ?? "", notion_url: null,
      pinned_at: b.pinned ? new Date().toISOString() : null, version: 1 };
    await ensureFileRefs(db);
    const results = await atomicWrite(db, [{
      sql: `INSERT INTO notes (user_id, kind, title, date, meta, body, notion_url, pinned_at)
            VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      binds: [uidOf(db), created.kind, created.title, created.date, metaVal, created.body,
        created.pinned_at],
    }, ...fileRefSyncDescs(uidOf(db), "notes", null, created.body, { useLastInsertId: true, deleteOld: false })], [
      rowChangeDesc(actor, "notes", null, created, null, false, true),
      idempotencyDesc(idemKey, "notes", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const rowId = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id: rowId, version: 1, pinned_at: created.pinned_at });
  }
  if (segs.length === 2) {
    const id = parsePositiveInt(segs[1]);
    if (!id) return json({ error: "bad id" }, 400);
    if (request.method === "DELETE") {
      const before = await fetchRowById(db, "notes", id);
      if (before?.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      await ensureFileRefs(db);
      const results = await atomicWrite(db, [{
        sql: "DELETE FROM notes WHERE user_id = ? AND id = ?",
        binds: [uidOf(db), id],
      }], [
        before ? rowChangeDesc(actor, "notes", before, null, null, true) : null,
        { sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ? AND entity_id = ?", binds: [uidOf(db), "notes", id] },
      ]);
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null });
    }
    if (request.method === "PATCH") {
      // 수동 고정 토글·제목만 변경 전용. 표시 메타데이터라 version·updated_at은
      // 올리지 않는다 (편집 중 자동 저장 충돌·수정날짜 변경 방지). 변경 기록은 남긴다.
      const raw = await parseJsonBody(request);
      const extra = Object.keys(raw || {}).filter((k) => !["pinned", "title", "expected_version"].includes(k));
      const hasPinned = typeof raw?.pinned === "boolean";
      const hasTitle = typeof raw?.title === "string" && raw.title.trim().length > 0;
      if ((!hasPinned && !hasTitle) || (hasPinned && hasTitle) || extra.length)
        return json({ error: "고정 여부(pinned) 또는 제목(title)만 보내 주세요." }, 400);
      const before = await fetchRowById(db, "notes", id);
      if (!before) return json({ error: "not found" }, 404);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      if (hasTitle) {
        if (before.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
        const title = raw.title.trim();
        if (before.title === title)
          return json({ ok: true, title, version: before.version ?? 1, item: before });
        const after = { ...before, title };
        const binds = [title, uidOf(db), id];
        if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
        const results = await atomicWrite(db, [{
          sql: `UPDATE notes SET title = ? WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
          binds,
        }], [rowChangeDesc(actor, "notes", before, after, null, true)]);
        if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
          return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
        }
        return json({ ok: true, title, version: before.version ?? 1, item: after });
      }
      const pinnedAt = raw.pinned ? (before.pinned_at || new Date().toISOString()) : null;
      if ((before.pinned_at || null) === pinnedAt)
        return json({ ok: true, pinned: !!pinnedAt, pinned_at: pinnedAt,
          version: before.version ?? 1, item: before });
      const after = { ...before, pinned_at: pinnedAt };
      const binds = [pinnedAt, uidOf(db), id];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const results = await atomicWrite(db, [{
        sql: `UPDATE notes SET pinned_at = ? WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }], [rowChangeDesc(actor, "notes", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, pinned: !!pinnedAt, pinned_at: pinnedAt,
        version: before.version ?? 1, item: after });
    }
    if (request.method === "PUT") {
      const raw = await parseJsonBody(request);
      const before = await fetchRowById(db, "notes", id);
      if (!before) return json({ error: "not found" }, 404);
      if (before.kind === "admindoc") return json({ error: "관리 문서는 보기 전용이라 수정할 수 없습니다." }, 403);
      const conflict = versionConflict(before, raw);
      if (conflict) return json({ error: conflict, code: "version_conflict", version: before.version ?? 1 }, 409);
      // 생략 필드는 유지한다. meta는 객체면 교체, 문자열이면 그대로, 명시적 null이면 비운다.
      let beforeMeta = null;
      try { beforeMeta = before.meta ? JSON.parse(before.meta) : null; } catch { beforeMeta = before.meta; }
      const b = {
        title: "title" in raw ? raw.title : before.title,
        date: NOTE_NO_DATE_KINDS.has(before.kind) ? null
          : ("date" in raw ? raw.date : before.date),
        meta: "meta" in raw ? raw.meta : beforeMeta,
        body: "body" in raw ? raw.body : before.body,
      };
      const bad = validateNote(b, true);
      if (bad) return json({ error: bad }, 400);
      const metaVal = b.meta == null ? null
        : typeof b.meta === "string" ? b.meta : JSON.stringify(b.meta);
      const binds = [String(b.title).trim(), b.date || null, metaVal, b.body ?? null, uidOf(db), id];
      if (versionGuardSql(raw)) binds.push(Number(raw.expected_version));
      const after = { ...before, title: String(b.title).trim(), date: b.date || null,
        meta: metaVal, body: b.body ?? null, version: (before.version ?? 1) + 1 };
      const uid = uidOf(db);
      const prevFids = extractFileIds(before.body).sort((a, b) => a - b);
      const nextFids = extractFileIds(after.body).sort((a, b) => a - b);
      const refsChanged = prevFids.length !== nextFids.length
        || prevFids.some((fid, i) => fid !== nextFids[i]);
      if (refsChanged) await ensureFileRefs(db);
      const writeDescs = [{
        sql: `UPDATE notes SET title = ?, date = ?, meta = ?, body = ?,
          version = version + 1, updated_at = datetime('now')
         WHERE user_id = ? AND id = ?${versionGuardSql(raw)}`,
        binds,
      }];
      if (refsChanged) {
        if (versionGuardSql(raw)) {
          // 버전 가드 실패(0건 변경) 시 고아 참조가 남지 않도록 DELETE/INSERT를 현재 버전 확인 없이 실행하지 않기 위해
          // 업데이트 성공 후 동기화 대신 동일 batch 내 안전한 조건부 동기화 사용
          writeDescs.push({
            sql: "DELETE FROM file_refs WHERE user_id = ? AND entity = ? AND entity_id = ? AND EXISTS (SELECT 1 FROM notes WHERE user_id = ? AND id = ? AND version = ?)",
            binds: [uid, "notes", id, uid, id, after.version],
          });
          for (const fid of nextFids) {
            writeDescs.push({
              sql: "INSERT OR IGNORE INTO file_refs (user_id, file_id, entity, entity_id) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM notes WHERE user_id = ? AND id = ? AND version = ?)",
              binds: [uid, fid, "notes", id, uid, id, after.version],
            });
          }
        } else {
          writeDescs.push(...fileRefSyncDescs(uid, "notes", id, after.body));
        }
      }
      const results = await atomicWrite(db, writeDescs, [rowChangeDesc(actor, "notes", before, after, null, true)]);
      if (versionGuardSql(raw) && !(results[0]?.meta?.changes > 0)) {
        return json({ error: "다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도해 주세요.", code: "version_conflict" }, 409);
      }
      return json({ ok: true, changes: results[0]?.meta?.changes ?? null, version: after.version, item: after });
    }
  }
  return null;
}

