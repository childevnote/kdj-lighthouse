import {
  SECURITY_HEADERS,
  SAFE_INLINE_MIMES,
  UPLOAD_IMAGE_MAX,
  UPLOAD_VIDEO_MAX,
  UPLOAD_IMAGE_MIMES,
  UPLOAD_VIDEO_MIMES,
  UPLOAD_FILE_MAX,
  UPLOAD_FILE_MIMES,
  D1_STORAGE_LIMIT_BYTES,
  STORAGE_WARN_PCT,
} from "../config.js";
import { HttpError, json, parseJsonBody, parsePositiveInt, b64ToBytes } from "../lib/http.js";
import {
  uidOf,
  ensureOnceForUser,
  readWithSchemaFallback,
  execBatch,
  ensureIdempotency,
  idempotencyKeyOf,
  findIdempotent,
  idempotencyDesc,
  ensureFileRefs,
  ensureFilesSchema,
  fileRefSyncDescs,
  ensureRegistry,
} from "../lib/db.js";
import {
  HISTORY_BYTES_EXPR,
  ensureHistory,
  historyInsertDesc,
  HISTORY_RETENTION_DAYS,
  historyCutoffIso,
  rowChangeDesc,
  atomicWrite,
} from "../lib/history.js";
import { ensureAuthAttempts } from "../lib/auth.js";
import {
  ensureWorkouts,
  ensureAssets,
  ensureShortcutTokens,
  ensureBenefitLedger,
} from "../lib/schema.js";
import { ADMIN_TABLES, fetchTableCounts, flushTelemetry } from "../lib/telemetry.js";

// ---- Files (노션 이관 파일 서빙 · 편집기 미디어 업로드) ----
// 업로드는 세션 전용 (files는 토큰 허용 목록에 없음). 원본 그대로 저장하되
// HEIC/TIFF는 클라이언트가 변환한 WebP 표시본만 받는다 (원본 미보관).
const ascii = (bytes, start, end) =>
  String.fromCharCode(...bytes.subarray(start, end));
const startsWithBytes = (bytes, sig) =>
  bytes.length >= sig.length && sig.every((v, i) => bytes[i] === v);

// 클라이언트 MIME 위조 방어: 전체 파일 대신 앞 256자(192바이트)만 디코드해 시그니처를 확인한다.
function matchesMagicBytes(mime, b64Data) {
  const head = b64ToBytes(b64Data.slice(0, 256));
  if (!head.length) return false;
  switch (mime) {
    case "image/png":
      return startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWithBytes(head, [0xff, 0xd8, 0xff]);
    case "image/gif":
      return head.length >= 6 && (ascii(head, 0, 6) === "GIF87a" || ascii(head, 0, 6) === "GIF89a");
    case "image/webp":
      return head.length >= 12 && ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP";
    case "image/bmp":
      return startsWithBytes(head, [0x42, 0x4d]);
    case "image/avif":
      return head.length >= 12 && ascii(head, 4, 8) === "ftyp"
        && /^(avif|avis|mif1|msf1)$/.test(ascii(head, 8, 12));
    case "image/svg+xml": {
      if (head.includes(0x00)) return false;
      let text = new TextDecoder().decode(head).replace(/^\uFEFF/, "").trimStart();
      while (text.startsWith("<?xml") || text.startsWith("<!--")) {
        const end = text.startsWith("<?xml") ? text.indexOf("?>") : text.indexOf("-->");
        if (end < 0) return false;
        text = text.slice(end + (text.startsWith("<?xml") ? 2 : 3)).trimStart();
      }
      return /^<svg[\s>/]/i.test(text);
    }
    case "video/mp4":
    case "video/quicktime":
    case "video/3gpp":
    case "audio/mp4":
      return head.length >= 8 && /^(ftyp|moov|mdat|wide|free)$/.test(ascii(head, 4, 8));
    case "video/webm":
    case "video/x-matroska":
    case "audio/webm":
      return startsWithBytes(head, [0x1a, 0x45, 0xdf, 0xa3]);
    case "video/x-msvideo":
      return head.length >= 12 && ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "AVI ";
    case "video/x-ms-wmv":
      return startsWithBytes(head, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11]);
    case "video/mpeg":
      return startsWithBytes(head, [0x00, 0x00, 0x01, 0xba])
        || startsWithBytes(head, [0x00, 0x00, 0x01, 0xb3])
        || (head.length >= 189 && head[0] === 0x47 && head[188] === 0x47);
    case "application/pdf":
      return head.length >= 5 && ascii(head, 0, 5) === "%PDF-";
    case "application/zip":
      return startsWithBytes(head, [0x50, 0x4b, 0x03, 0x04])
        || startsWithBytes(head, [0x50, 0x4b, 0x05, 0x06])
        || startsWithBytes(head, [0x50, 0x4b, 0x07, 0x08]);
    case "audio/mpeg":
      return (head.length >= 3 && ascii(head, 0, 3) === "ID3")
        || (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
    case "audio/ogg":
      return head.length >= 4 && ascii(head, 0, 4) === "OggS";
    case "audio/wav":
    case "audio/x-wav":
      return head.length >= 12 && ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WAVE";
    case "audio/flac":
      return head.length >= 4 && ascii(head, 0, 4) === "fLaC";
    case "audio/aac":
      return (head.length >= 2 && head[0] === 0xff && (head[1] & 0xf0) === 0xf0)
        || (head.length >= 8 && ascii(head, 4, 8) === "ftyp");
    case "text/plain":
    case "text/csv":
    case "text/markdown":
    case "application/json":
      if (head.includes(0x00)) return false;
      if (startsWithBytes(head, [0x7f, 0x45, 0x4c, 0x46])) return false; // ELF
      if (startsWithBytes(head, [0xca, 0xfe, 0xba, 0xbe])) return false; // Mach-O fat
      return true;
    default:
      return false;
  }
}

export async function handleFileUpload(request, db, actor, env) {
  await ensureFilesSchema(db);
  const body = await parseJsonBody(request, 30 * 1024 * 1024);
  const check = (f) => {
    if (!f || typeof f !== "object") throw new HttpError(400, "파일 정보가 필요합니다.");
    const name = String(f.name || "파일").slice(0, 200);
    const mime = String(f.mime || "").split(";")[0].trim().toLowerCase();
    const data = String(f.data || "");
    if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
      throw new HttpError(400, "파일 데이터가 올바르지 않습니다.");
    }
    const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
    const size = Math.floor((data.length * 3) / 4) - pad;
    const isVideo = UPLOAD_VIDEO_MIMES.has(mime);
    const isImage = UPLOAD_IMAGE_MIMES.has(mime);
    const isFile = UPLOAD_FILE_MIMES.has(mime);
    if (!(isImage || isVideo || isFile)) {
      throw new HttpError(400, `지원하지 않는 형식입니다: ${mime || "알 수 없음"}`);
    }
    const cap = isVideo ? UPLOAD_VIDEO_MAX : isFile ? UPLOAD_FILE_MAX : UPLOAD_IMAGE_MAX;
    if (size > cap) {
      throw new HttpError(413,
        `${name}: ${(size / 1048576).toFixed(1)}MB라 상한 ${(cap / 1048576).toFixed(0)}MB를 넘습니다.`);
    }
    if (!matchesMagicBytes(mime, data)) {
      throw new HttpError(400, `파일 내용이 선언된 형식(${mime})과 일치하지 않습니다.`);
    }
    return { name, mime, data, size };
  };
  const main = check(body);
  const idemKey = idempotencyKeyOf(request, body);
  const dup = await findIdempotent(db, idemKey);
  if (dup) return json({ ok: true, id: Number(dup.entity_id), duplicate: true });
  // R2 바인딩(FILES_BUCKET)이 있으면 오브젝트를 R2에 저장하고 D1에는 메타+r2_key만 기록한다.
  // 미바인딩 시 기존 D1 base64(data) 저장으로 자동 폴백한다.
  const bucket = env?.FILES_BUCKET || null;
  let r2Key = null;
  if (bucket) {
    r2Key = `u${uidOf(db)}/${Date.now()}-${crypto.randomUUID()}`;
    await bucket.put(r2Key, b64ToBytes(main.data), {
      httpMetadata: { contentType: main.mime },
    });
  }
  try {
    // 변경 기록에는 데이터(base64)를 남기지 않고 메타만 기록
    const results = await atomicWrite(db, [{
      sql: "INSERT INTO files (user_id, name, mime, size, data, r2_key) VALUES (?, ?, ?, ?, ?, ?)",
      binds: [uidOf(db), main.name, main.mime, main.size, r2Key ? null : main.data, r2Key],
    }], [
      rowChangeDesc(actor, "files", null,
        { id: null, user_id: uidOf(db), name: main.name, mime: main.mime, size: main.size }, null, false, true),
      idempotencyDesc(idemKey, "files", null, { fromHistoryLastId: true, userId: uidOf(db) }),
    ]);
    const id = Number(results[0]?.meta?.last_row_id);
    return json({ ok: true, id, ...(r2Key ? { storage: "r2" } : {}) });
  } catch (e) {
    if (bucket && r2Key) {
      try { await bucket.delete(r2Key); } catch { /* 보상 삭제 실패 무시 */ }
    }
    throw e;
  }
}

function parseByteRange(rangeHeader, totalSize) {
  const m = String(rangeHeader || "").match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(totalSize - Number(m[2]), 0);
  const end = m[1] && m[2] ? Math.min(Number(m[2]), totalSize - 1) : totalSize - 1;
  if (!totalSize || start > end || start >= totalSize) return { invalid: true, totalSize };
  return { start, end, len: end - start + 1, totalSize };
}

function rangeResponse(body, headers, spec) {
  if (spec.invalid) {
    return new Response(null, {
      status: 416,
      headers: { ...headers, "content-range": `bytes */${spec.totalSize}` },
    });
  }
  return new Response(body, {
    status: 206,
    headers: {
      ...headers,
      "content-range": `bytes ${spec.start}-${spec.end}/${spec.totalSize}`,
      "content-length": String(spec.len),
    },
  });
}

export async function handleFiles(request, db, segs, actor, env) {
  if (request.method === "POST" && segs.length === 1) {
    return handleFileUpload(request, db, actor, env);
  }
  if (request.method !== "GET" || segs.length !== 2) return null;
  const id = parsePositiveInt(segs[1]);
  if (!id) return json({ error: "bad id" }, 400);
  const row = await readWithSchemaFallback(
    () => db.prepare("SELECT name, mime, size, data, r2_key FROM files WHERE user_id = ? AND id = ?")
      .bind(uidOf(db), id).first(),
    () => ensureFilesSchema(db)
  );
  if (!row) return json({ error: "not found" }, 404);
  const mime = (row.mime || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const safeInline = SAFE_INLINE_MIMES.has(mime);
  const filename = encodeURIComponent(row.name || "file");
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": safeInline ? mime : "application/octet-stream",
    "content-disposition": `${safeInline ? "inline" : "attachment"}; filename*=UTF-8''${filename}`,
    "cache-control": "private, max-age=86400",
    "accept-ranges": "bytes",
  };
  // SVG는 img 표시만 허용하고 직접 열어도 스크립트가 못 돌게 샌드박스
  if (!safeInline || mime === "image/svg+xml") {
    headers["content-security-policy"] = "sandbox";
  }
  const range = request.headers.get("range") || "";
  // R2 저장본 우선 서빙 (Range 포함)
  if (row.r2_key && env?.FILES_BUCKET) {
    const bucket = env.FILES_BUCKET;
    if (range) {
      let totalSize = Number(row.size);
      if (!Number.isFinite(totalSize) || totalSize <= 0) {
        const head = typeof bucket.head === "function" ? await bucket.head(row.r2_key) : null;
        totalSize = Number(head?.size || 0);
      }
      const spec = parseByteRange(range, totalSize);
      if (spec) {
        if (spec.invalid) return rangeResponse(null, headers, spec);
        const obj = await bucket.get(row.r2_key, { range: { offset: spec.start, length: spec.len } });
        if (!obj) return json({ error: "not found" }, 404);
        return rangeResponse(obj.body, headers, spec);
      }
    }
    const obj = await bucket.get(row.r2_key);
    if (obj) {
      const sz = obj.size ?? row.size;
      if (Number.isFinite(Number(sz))) headers["content-length"] = String(sz);
      return new Response(obj.body, { headers });
    }
    if (!row.data) return json({ error: "not found" }, 404);
  }
  const bytes = b64ToBytes(row.data || "");
  // 동영상 탐색(seek)용 Range 응답
  const spec = parseByteRange(range, bytes.length);
  if (spec) {
    return rangeResponse(spec.invalid ? null : bytes.subarray(spec.start, spec.end + 1), headers, spec);
  }
  headers["content-length"] = String(bytes.length);
  return new Response(bytes, { headers });
}


// ---- DB 용량 관리 (세션 전용) ----
// 실측: D1 쿼리 결과 meta.size_after (DB 전체 크기). 없으면 테이블별 바이트 합산 추정.
// 데이터 자동 삭제는 하지 않는다. history 2일 보관 정리와 파일 개별 삭제만 제공.

// 큰 텍스트 컬럼 기준 테이블별 추정 바이트 식 (dbstat 불가 시 폴백)
const TABLE_BYTES_EXPRS = {
  notes: "SUM(length(CAST(COALESCE(body, '') AS BLOB)) + length(CAST(COALESCE(title, '') AS BLOB)) + length(CAST(COALESCE(meta, '') AS BLOB)))",
  files: "SUM(length(COALESCE(data, '')))",
  history: `SUM(${HISTORY_BYTES_EXPR})`,
  reports: "SUM(length(CAST(COALESCE(body, '') AS BLOB)))",
  registry: "SUM(length(CAST(COALESCE(content, '') AS BLOB)) + length(CAST(COALESCE(data_desc, '') AS BLOB)))",
  settings: "SUM(length(CAST(COALESCE(value, '') AS BLOB)) + length(CAST(COALESCE(key, '') AS BLOB)))",
};

const fileRefsBackfilledByDb = new Map();
function backfillFileRefsIfNeeded(db) {
  return ensureOnceForUser(fileRefsBackfilledByDb, db, async (uid) => {
    const flag = await db.prepare(
      "SELECT value FROM settings WHERE user_id = ? AND key = 'file_refs_backfilled'"
    ).bind(uid).first();
    if (flag?.value === "1") return;
    const [noteBodies, reportBodies] = await Promise.all([
      db.prepare("SELECT id, body FROM notes WHERE user_id = ? AND body LIKE '%/api/files/%'")
        .bind(uid).all().then((r) => r.results),
      db.prepare("SELECT id, body FROM reports WHERE user_id = ? AND body LIKE '%/api/files/%'")
        .bind(uid).all().then((r) => r.results),
    ]);
    const descs = [];
    for (const n of noteBodies || []) {
      descs.push(...fileRefSyncDescs(uid, "notes", n.id, n.body, { deleteOld: false }));
    }
    for (const r of reportBodies || []) {
      descs.push(...fileRefSyncDescs(uid, "reports", r.id, r.body, { deleteOld: false }));
    }
    for (let i = 0; i < descs.length; i += 80) {
      await execBatch(db, descs.slice(i, i + 80));
    }
    await db.prepare(
      `INSERT INTO settings (user_id, key, value) VALUES (?, 'file_refs_backfilled', '1')
       ON CONFLICT(user_id, key) DO UPDATE SET value = '1'`
    ).bind(uid).run();
  });
}

export async function handleAdminStorage(db, env) {
  await flushTelemetry(env).catch(() => {});
  await Promise.all([ensureHistory(db), ensureRegistry(db), ensureAssets(db), ensureWorkouts(db),
    ensureShortcutTokens(db), ensureBenefitLedger(db), ensureIdempotency(db), ensureAuthAttempts(db),
    ensureFilesSchema(db), ensureFileRefs(db)]);
  await backfillFileRefsIfNeeded(db);
  const cutoff = historyCutoffIso();
  const uid = uidOf(db);
  let dbSize = null;
  const captureSize = (r) => {
    const n = r?.meta?.size_after;
    if (Number.isFinite(n) && n > 0) dbSize = n;
    return r;
  };
  const one = async (sql, ...binds) => {
    try { return captureSize(await db.prepare(sql).bind(...binds).all())?.results?.[0] ?? null; }
    catch { return null; }
  };
  const all = async (sql, ...binds) => {
    try { return captureSize(await db.prepare(sql).bind(...binds).all())?.results ?? null; }
    catch { return null; }
  };

  const [tableCountsRow, histStat, fileAgg, largestRows, dbstat] =
    await Promise.all([
      fetchTableCounts(db),
      one(`SELECT COUNT(*) AS total, MIN(created_at) AS oldest,
                  COALESCE(SUM(${HISTORY_BYTES_EXPR}), 0) AS total_bytes,
                  COALESCE(SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END), 0) AS prunable,
                  COALESCE(SUM(CASE WHEN created_at < ? THEN ${HISTORY_BYTES_EXPR} ELSE 0 END), 0) AS prunable_bytes,
                  MIN(CASE WHEN created_at < ? THEN created_at END) AS prunable_oldest,
                  MAX(CASE WHEN created_at < ? THEN created_at END) AS prunable_newest
           FROM history WHERE user_id = ?`, cutoff, cutoff, cutoff, cutoff, uid),
      one(`SELECT COUNT(*) AS total,
                  COALESCE(SUM(CASE WHEN f.r2_key IS NOT NULL AND f.r2_key <> '' THEN 1 ELSE 0 END), 0) AS r2_count,
                  COALESCE(SUM(length(COALESCE(f.data, ''))), 0) AS total_stored_bytes,
                  COALESCE(SUM(CASE WHEN NOT EXISTS (
                    SELECT 1 FROM file_refs fr WHERE fr.user_id = f.user_id AND fr.file_id = f.id
                  ) THEN 1 ELSE 0 END), 0) AS orphan_count,
                  COALESCE(SUM(CASE WHEN NOT EXISTS (
                    SELECT 1 FROM file_refs fr WHERE fr.user_id = f.user_id AND fr.file_id = f.id
                  ) THEN length(COALESCE(f.data, '')) ELSE 0 END), 0) AS orphan_stored_bytes
           FROM files f WHERE f.user_id = ?`, uid),
      all(`SELECT id, name, mime, size, r2_key, created_at,
                  length(COALESCE(data, '')) AS stored_bytes
           FROM files WHERE user_id = ?
           ORDER BY COALESCE(NULLIF(length(COALESCE(data, '')), 0), size, 0) DESC, id DESC
           LIMIT 30`, uid),
      all(`SELECT name, SUM(pgsize) AS bytes FROM dbstat
           WHERE name NOT LIKE 'sqlite_%' GROUP BY name ORDER BY bytes DESC`),
    ]);

  // 테이블별 용량: dbstat(페이지 실측) 우선, 불가하면 텍스트 바이트 합산 추정
  let tables = null;
  let tablesSource = "estimate";
  if (dbstat?.length) {
    tablesSource = "dbstat";
    tables = dbstat.map((t) => ({
      name: t.name, bytes: t.bytes ?? 0,
      rows: tableCountsRow?.[t.name] ?? null,
    }));
  } else {
    const estRows = await Promise.all(Object.entries(TABLE_BYTES_EXPRS).map(
      async ([name, expr]) => {
        const r = await one(`SELECT COALESCE(${expr}, 0) AS bytes FROM ${name}`);
        return { name, bytes: r?.bytes ?? 0, rows: tableCountsRow?.[name] ?? null };
      }));
    const covered = new Set(Object.keys(TABLE_BYTES_EXPRS));
    for (const name of ADMIN_TABLES) {
      if (covered.has(name)) continue;
      const rows = tableCountsRow?.[name] ?? 0;
      estRows.push({ name, bytes: rows * 160, rows }); // 소형 테이블 행당 근사
    }
    tables = estRows.sort((a, b) => b.bytes - a.bytes);
  }
  const estBytes = tables.reduce((s, t) => s + (t.bytes || 0), 0);
  const usedBytes = dbSize ?? estBytes;
  const usedPct = (usedBytes / D1_STORAGE_LIMIT_BYTES) * 100;

  // 상위 30개 파일 ID에 대해서만 참조 문서 제목을 조회한다
  const largest = largestRows || [];
  const refsByFile = new Map();
  if (largest.length) {
    const idsJson = JSON.stringify(largest.map((f) => f.id));
    const refRows = await all(
      `SELECT fr.file_id, 'note' AS type, n.id, n.kind, n.title
       FROM file_refs fr
       JOIN notes n ON n.user_id = fr.user_id AND n.id = fr.entity_id
       WHERE fr.user_id = ? AND fr.entity = 'notes'
         AND fr.file_id IN (SELECT value FROM json_each(?))
       UNION ALL
       SELECT fr.file_id, 'report' AS type, r.id, r.kind, (r.date || ' ' || r.kind) AS title
       FROM file_refs fr
       JOIN reports r ON r.user_id = fr.user_id AND r.id = fr.entity_id
       WHERE fr.user_id = ? AND fr.entity = 'reports'
         AND fr.file_id IN (SELECT value FROM json_each(?))`,
      uid, idsJson, uid, idsJson,
    );
    for (const row of refRows || []) {
      if (!refsByFile.has(row.file_id)) refsByFile.set(row.file_id, []);
      refsByFile.get(row.file_id).push({
        type: row.type, id: row.id, kind: row.kind, title: row.title,
      });
    }
  }
  const totalFiles = fileAgg?.total ?? 0;
  const r2Count = fileAgg?.r2_count ?? 0;

  return {
    limit_bytes: D1_STORAGE_LIMIT_BYTES,
    warn_pct: STORAGE_WARN_PCT,
    db_size_bytes: dbSize, // 실측 (null이면 추정 사용)
    est_bytes: estBytes,
    used_bytes: usedBytes,
    used_pct: Math.round(usedPct * 100) / 100,
    warn: usedPct >= STORAGE_WARN_PCT,
    tables_source: tablesSource,
    tables,
    history: {
      total: histStat?.total ?? 0,
      total_bytes: histStat?.total_bytes ?? 0,
      oldest: histStat?.oldest ?? null,
      retention_days: HISTORY_RETENTION_DAYS,
      cutoff,
      prunable: histStat?.prunable ?? 0,
      prunable_bytes: histStat?.prunable_bytes ?? 0,
      prunable_oldest: histStat?.prunable_oldest ?? null,
      prunable_newest: histStat?.prunable_newest ?? null,
    },
    files: {
      storage_backend: env?.FILES_BUCKET ? "r2" : "d1",
      r2_bound: !!env?.FILES_BUCKET,
      r2_count: r2Count,
      d1_count: totalFiles - r2Count,
      total: totalFiles,
      total_stored_bytes: fileAgg?.total_stored_bytes ?? 0,
      orphan_count: fileAgg?.orphan_count ?? 0,
      orphan_stored_bytes: fileAgg?.orphan_stored_bytes ?? 0,
      largest: largest.map((f) => ({
        id: f.id, name: f.name, mime: f.mime, size: f.size,
        stored_bytes: f.stored_bytes, storage: f.r2_key ? "r2" : "d1",
        created_at: f.created_at,
        refs: refsByFile.get(f.id) || [],
        orphan: !refsByFile.has(f.id),
      })),
    },
  };
}

export async function handleAdminFileDelete(db, id, env) {
  await Promise.all([ensureFilesSchema(db), ensureFileRefs(db)]);
  const before = await db.prepare(
    `SELECT id, name, mime, size, r2_key, source_ref, created_at,
            length(COALESCE(data, '')) AS stored_bytes
     FROM files WHERE user_id = ? AND id = ?`
  ).bind(uidOf(db), id).first();
  if (!before) return json({ error: "not found" }, 404);
  // 삭제 기록에는 메타데이터만 남긴다 (데이터 보관 시 용량이 줄지 않음, 복원 불가)
  await atomicWrite(db, [{
    sql: "DELETE FROM files WHERE user_id = ? AND id = ?", binds: [uidOf(db), id],
  }], [
    historyInsertDesc({
      userId: uidOf(db),
      actor: "사용자", entity: "files", entityId: id,
      menu: "관리", title: before.name, action: "삭제",
      summary: `파일 삭제: ${before.name} (DB 점유 ${before.stored_bytes}바이트, 복원 불가)`,
      before, after: null, guardChanges: true,
    }),
    { sql: "DELETE FROM file_refs WHERE user_id = ? AND file_id = ?", binds: [uidOf(db), id] },
  ]);
  if (before.r2_key && env?.FILES_BUCKET) {
    try { await env.FILES_BUCKET.delete(before.r2_key); } catch { /* R2 삭제 실패 무시 */ }
  }
  return json({ ok: true, deleted: before });
}

export async function handleAdminMigrateR2(request, db, env) {
  if (!env?.FILES_BUCKET) {
    return json({ error: "R2 버킷(FILES_BUCKET)이 바인딩되지 않았습니다." }, 400);
  }
  await ensureFilesSchema(db);
  const body = await parseJsonBody(request).catch(() => ({}));
  const limit = Math.min(Math.max(parsePositiveInt(String(body?.limit ?? "")) || 20, 1), 50);
  const uid = uidOf(db);
  // 전체 base64 blob을 한꺼번에 읽지 않도록 ID만 먼저 조회하고 소량 동시 처리한다
  const ids = (await db.prepare(
    `SELECT id FROM files
     WHERE user_id = ? AND data IS NOT NULL AND data <> '' AND r2_key IS NULL
     LIMIT ?`
  ).bind(uid, limit).all()).results || [];
  let migrated = 0;
  const CONCURRENCY = 2;
  for (let i = 0; i < ids.length; i += CONCURRENCY) {
    const chunk = ids.slice(i, i + CONCURRENCY);
    const done = await Promise.all(chunk.map(async ({ id }) => {
      const r = await db.prepare(
        `SELECT id, mime, data FROM files
         WHERE user_id = ? AND id = ? AND data IS NOT NULL AND data <> '' AND r2_key IS NULL`
      ).bind(uid, id).first();
      if (!r?.data) return false;
      const r2Key = `u${uid}/f${r.id}-${crypto.randomUUID()}`;
      await env.FILES_BUCKET.put(r2Key, b64ToBytes(r.data), {
        httpMetadata: { contentType: (r.mime || "application/octet-stream").split(";")[0].trim() },
      });
      try {
        const res = await db.prepare(
          "UPDATE files SET r2_key = ?, data = NULL WHERE user_id = ? AND id = ? AND r2_key IS NULL"
        ).bind(r2Key, uid, r.id).run();
        if (!res?.meta?.changes) {
          await env.FILES_BUCKET.delete(r2Key).catch(() => {});
          return false;
        }
        return true;
      } catch (e) {
        await env.FILES_BUCKET.delete(r2Key).catch(() => {});
        throw e;
      }
    }));
    migrated += done.filter(Boolean).length;
  }
  const rem = await db.prepare(
    "SELECT COUNT(*) AS c FROM files WHERE user_id = ? AND data IS NOT NULL AND data <> '' AND r2_key IS NULL"
  ).bind(uid).first();
  return json({ ok: true, migrated, remaining: rem?.c ?? 0 });
}

