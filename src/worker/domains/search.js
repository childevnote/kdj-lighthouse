import { NOTE_KINDS } from "../config.js";
import { json, pageParams } from "../lib/http.js";
import { likePat, snippetSql } from "../lib/validate.js";
import { uidOf } from "../lib/db.js";

export async function handleGlobalSearch(request, db, url) {
  if (request.method !== "GET") return null;
  const sq = (url.searchParams.get("q") || "").trim();
  if (!sq) return json({ results: [], total: 0, page: 1, per_page: 30 });
  const pat = likePat(sq);
  const pg = pageParams(url, 30, 100);
  // 전역 검색 종류 필터: 노트 kind 또는 expense (그 외 값은 전체)
  const rawKind = (url.searchParams.get("kind") || "").trim();
  const searchKind = NOTE_KINDS.has(rawKind) || rawKind === "expense" ? rawKind : "";
  // name_aliases 컬럼이 이미 존재한다고 가정하고 바로 검색한다 (누락 시 아래 폴백).
  // countRes 별도 쿼리를 제거하고 kindCounts에서 total을 산출, searchKind 지정 시 불필요한 UNION 분기를 생략한다.
  const rowsStmt = searchKind === "expense"
    ? db.prepare(
        `SELECT id, 'expense' AS kind, name AS title,
                substr(paid_at, 1, 10) AS date, NULL AS meta,
                NULL AS snippet, 'expense' AS type, amount, paid_at,
                category, method, name_aliases,
                (name LIKE ? ESCAPE '\\') AS title_match
         FROM expenses WHERE user_id = ?
           AND (name LIKE ? ESCAPE '\\' OR name_aliases LIKE ? ESCAPE '\\')
         ORDER BY title_match DESC, date DESC, id DESC
         LIMIT ? OFFSET ?`
      ).bind(pat, uidOf(db), pat, pat, pg.limit, pg.offset)
    : searchKind
      ? db.prepare(
          `SELECT id, kind, title, date, meta,
                  ${snippetSql("body")} AS snippet,
                  type, amount, paid_at, category, method, name_aliases, title_match
           FROM (
             SELECT id, kind, title, date, meta, body,
                    'note' AS type, NULL AS amount, NULL AS paid_at,
                    NULL AS category, NULL AS method, NULL AS name_aliases,
                    (title LIKE ? ESCAPE '\\') AS title_match
             FROM notes WHERE user_id = ? AND kind = ?
               AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                    OR meta LIKE ? ESCAPE '\\')
             ORDER BY title_match DESC, date DESC, id DESC
             LIMIT ? OFFSET ?
           )`
        ).bind(sq, sq, pat, uidOf(db), searchKind, pat, pat, pat, pg.limit, pg.offset)
      : db.prepare(
          `SELECT id, kind, title, date, meta,
                  CASE WHEN type = 'note' THEN ${snippetSql("body")} ELSE NULL END AS snippet,
                  type, amount, paid_at, category, method, name_aliases, title_match
           FROM (
             SELECT id, kind, title, date, meta, body,
                    'note' AS type, NULL AS amount, NULL AS paid_at,
                    NULL AS category, NULL AS method, NULL AS name_aliases,
                    (title LIKE ? ESCAPE '\\') AS title_match
             FROM notes WHERE user_id = ?
               AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                    OR meta LIKE ? ESCAPE '\\')
             UNION ALL
             SELECT id, 'expense' AS kind, name AS title,
                    substr(paid_at, 1, 10) AS date, NULL AS meta, NULL AS body,
                    'expense' AS type, amount, paid_at,
                    category, method, name_aliases,
                    (name LIKE ? ESCAPE '\\') AS title_match
             FROM expenses WHERE user_id = ?
               AND (name LIKE ? ESCAPE '\\' OR name_aliases LIKE ? ESCAPE '\\')
             ORDER BY title_match DESC, date DESC, id DESC
             LIMIT ? OFFSET ?
           )`
        ).bind(sq, sq, pat, uidOf(db), pat, pat, pat,
          pat, uidOf(db), pat, pat, pg.limit, pg.offset);
  const [rows, kindCounts] = await Promise.all([
    rowsStmt.all().then((r) => r.results),
    // 종류 칩 건수: 현재 종류 필터와 무관하게 검색어 전체 기준
    db.prepare(
      `SELECT kind, COUNT(*) AS c FROM (
         SELECT kind FROM notes WHERE user_id = ?
           AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'
                OR meta LIKE ? ESCAPE '\\')
         UNION ALL
         SELECT 'expense' AS kind FROM expenses WHERE user_id = ?
           AND (name LIKE ? ESCAPE '\\' OR name_aliases LIKE ? ESCAPE '\\')
       ) GROUP BY kind ORDER BY c DESC, kind`
    ).bind(uidOf(db), pat, pat, pat, uidOf(db), pat, pat).all().then((r) => r.results),
  ]);
  const total = searchKind
    ? (kindCounts.find((k) => k.kind === searchKind)?.c ?? 0)
    : kindCounts.reduce((sum, k) => sum + k.c, 0);
  const results = rows.map((r) => {
    const { name_aliases, title_match, ...rest } = r;
    if (r.type !== "expense") return rest;
    let aliases = [];
    try { aliases = JSON.parse(name_aliases || "[]"); } catch { /* 별칭 파싱 실패 무시 */ }
    const q = sq.toLowerCase();
    const aliasHit = !String(r.title || "").toLowerCase().includes(q)
      ? aliases.find((a) => String(a).toLowerCase().includes(q)) : null;
    const parts = [
      aliasHit ? `이전 이름: ${aliasHit}` : "",
      String(r.paid_at || "").slice(11, 16),
      r.category || "", r.method || "",
      r.amount != null ? `${Number(r.amount).toLocaleString("ko-KR")}원` : "",
    ].filter(Boolean);
    return { ...rest, snippet: parts.join(" · ") };
  });
  return json({ results, total, page: pg.page, per_page: pg.per_page,
    kind: searchKind, kind_counts: kindCounts });
}

