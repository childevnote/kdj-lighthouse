// DB 용량 관리 검증: history 2일 보관 정리 · 파일 큰 순/고아/삭제 · 용량 게이지
// 실행: node tests/storage.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { fileName } from "../public/js/components.js";
import { HOST, createTestDb, wrapDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();

const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;

async function call(method, path, body, { session = true, token = false } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(session ? { cookie } : {}),
      ...(token ? { authorization: "Bearer test-token" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const daysAgoIso = (n) => new Date(Date.now() - n * 86400000).toISOString();
const insertHistory = (createdAt, title) => sqlite.prepare(
  `INSERT INTO history (user_id, created_at, actor, entity, entity_id, menu, title, action, summary, before_json, after_json)
   VALUES (1, ?, '사용자', 'notes', '1', '업무 일지', ?, '수정', ?, '{"body":"이전"}', '{"body":"이후"}')`
).run(createdAt, title, title + " 수정");
const histCount = (where = "", ...binds) =>
  sqlite.prepare(`SELECT COUNT(*) AS c FROM history ${where}`).get(...binds).c;

// history 테이블은 워커가 지연 생성하므로 먼저 한 번 깨운다 (기록 없는 조회)
let r = await call("GET", "/api/admin/history");
check("history 조회로 테이블 생성", r.status === 200);

// --- 기회적 정리: 2일 지난 기록은 다음 쓰기 시점에 자동 삭제 ---
insertHistory(daysAgoIso(400), "오래된 기록");
insertHistory(daysAgoIso(1), "최근 기록");
check("정리 전 2건", histCount() === 2);
r = await call("POST", "/api/notes", {
  kind: "worklog", title: "정리 트리거", date: "2026-12-19", body: "본문",
});
check("노트 생성(쓰기)", r.status === 200);
check("2일 지난 기록 자동 정리", histCount("WHERE title = '오래된 기록'") === 0);
check("최근 기록 유지", histCount("WHERE title = '최근 기록'") === 1);

// --- 파일 시드: 참조 있는 파일 / 고아 파일 / 큰 파일 ---
const b64 = (n) => "A".repeat(n);
const insFile = sqlite.prepare(
  "INSERT INTO files (user_id, name, mime, size, data, source_ref) VALUES (1, ?, ?, ?, ?, ?)");
const bigId = Number(insFile.run("big.pdf", "application/pdf", 9000, b64(12000), "src-big").lastInsertRowid);
const refId = Number(insFile.run("photo.png", "image/png", 300, b64(400), "src-ref").lastInsertRowid);
const orphanId = Number(insFile.run("orphan.jpg", "image/jpeg", 150, b64(200), "src-orphan").lastInsertRowid);
sqlite.prepare("UPDATE notes SET body = ? WHERE title = '정리 트리거'")
  .run(`![사진](/api/files/${refId}) 본문`);

// --- 잠금: 비로그인 401, 토큰 단독 403 ---
r = await call("GET", "/api/admin/storage", null, { session: false });
check("비로그인 용량 조회 401", r.status === 401);
r = await call("GET", "/api/admin/storage", null, { session: false, token: true });
check("토큰 단독 용량 조회 403", r.status === 403);
r = await call("DELETE", `/api/admin/files/${orphanId}`, null, { session: false, token: true });
check("토큰 단독 파일 삭제 403", r.status === 403);
r = await call("POST", "/api/admin/history/prune", {}, { session: false, token: true });
check("토큰 단독 기록 정리 403", r.status === 403);

// --- 용량 조회 ---
r = await call("GET", "/api/admin/storage");
check("용량 조회 200", r.status === 200, JSON.stringify(r.data).slice(0, 200));
const s = r.data;
check("한도 500MB", s.limit_bytes === 500 * 1024 ** 2);
check("사용량·사용률 계산", s.used_bytes > 0 && s.used_pct > 0 && s.used_pct < 50);
check("50% 미만 경고 없음", s.warn === false && s.warn_pct === 50);
check("테이블별 용량 목록", Array.isArray(s.tables) && s.tables.length > 0 &&
  s.tables.some((t) => t.name === "files"));
check("history 보관 정보", s.history.retention_days === 2 && s.history.total >= 2);
check("파일 전체/고아 집계", s.files.total === 3 && s.files.orphan_count === 2,
  `total=${s.files.total} orphan=${s.files.orphan_count}`);
check("파일 큰 순 정렬", s.files.largest[0].id === bigId &&
  s.files.largest[0].stored_bytes === 12000);
const refFile = s.files.largest.find((f) => f.id === refId);
check("참조 파일 연결 노트 표시", refFile && refFile.orphan === false &&
  refFile.refs.length === 1 && refFile.refs[0].title === "정리 트리거");
const orphanFile = s.files.largest.find((f) => f.id === orphanId);
check("고아 파일 표시", orphanFile && orphanFile.orphan === true && orphanFile.refs.length === 0);

// --- 수동 정리: 오래된 기록을 다시 심고 버튼 경로로 삭제 ---
insertHistory(daysAgoIso(500), "수동 정리 대상 1");
insertHistory(daysAgoIso(3), "수동 정리 대상 2");
r = await call("GET", "/api/admin/storage");
check("정리 대상 2건 표시", r.data.history.prunable === 2 &&
  r.data.history.prunable_bytes > 0, `prunable=${r.data.history.prunable}`);
r = await call("POST", "/api/admin/history/prune", {});
check("수동 정리 실행", r.status === 200 && r.data.deleted === 2,
  JSON.stringify(r.data));
check("오래된 기록 삭제됨", histCount("WHERE created_at < ?", daysAgoIso(2)) === 0);
check("최근 기록 유지(수동)", histCount("WHERE title = '최근 기록'") === 1);
const pruneRow = sqlite.prepare(
  "SELECT * FROM history WHERE entity = 'history' ORDER BY id DESC").get();
check("정리 자체가 기록됨", !!pruneRow && pruneRow.summary.includes("2건"));
r = await call("POST", "/api/admin/history/prune", {});
check("정리 대상 없으면 0건", r.status === 200 && r.data.deleted === 0);
// 정리 기록은 복원 불가
r = await call("GET", `/api/admin/history/${pruneRow.id}/preview?mode=single`);
check("정리 기록 복원 불가 안내", r.status === 400);

// --- 파일 삭제: history 메타데이터만 기록, 복원 불가 ---
r = await call("DELETE", `/api/admin/files/${orphanId}`);
check("파일 삭제", r.status === 200 && r.data.deleted.id === orphanId);
check("파일 행 삭제됨",
  sqlite.prepare("SELECT COUNT(*) AS c FROM files WHERE id = ?").get(orphanId).c === 0);
const fileHist = sqlite.prepare(
  "SELECT * FROM history WHERE entity = 'files' ORDER BY id DESC").get();
check("파일 삭제 기록(메타데이터만)", !!fileHist &&
  JSON.parse(fileHist.before_json).name === "orphan.jpg" &&
  !("data" in JSON.parse(fileHist.before_json)));
r = await call("GET", `/api/admin/history/${fileHist.id}/preview?mode=single`);
check("파일 삭제 복원 불가 안내", r.status === 400);
r = await call("DELETE", `/api/admin/files/${orphanId}`);
check("없는 파일 삭제 404", r.status === 404);

// --- 관리 통계 quota에 저장공간 실측/경고 필드 ---
r = await call("GET", "/api/admin/stats");
check("admin stats 저장공간 필드", r.status === 200 &&
  "d1_storage_bytes" in r.data.quota && r.data.quota.d1_storage_warn === false &&
  r.data.quota.d1_storage_warn_pct === 50);

// --- 파일명 표시: 본문만 말줄임, 확장자 유지 · 크기/형식 뱃지 ---
const longName = fileName("B93A910F-C9E8-4C86-A709-F577699913DFA.webp");
check("파일명 확장자 분리", longName.includes(
  '<span class="file-name-ext">.webp</span>') &&
  longName.includes("B93A910F-C9E8-4C86-A709-F577699913DFA.webp\""));
check("확장자 없는 파일명", fileName("README").includes(
  '<span class="file-name-base">README</span>') &&
  !fileName("README").includes("file-name-ext"));
check("파일명 이스케이프", !fileName("<x>.png").includes("<x>"));
const adminSrc = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
const cssSrc = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
check("파일 목록 크기·형식 뱃지", adminSrc.includes("file-badges") &&
  adminSrc.includes("badge tag-blue\">DB ") && adminSrc.includes("badge tag-gray\">${esc(file.mime"));
check("파일명 말줄임 CSS", cssSrc.includes(".file-name-base { overflow: hidden; text-overflow: ellipsis;") &&
  cssSrc.includes(".file-name-ext { flex-shrink: 0;"));
check("세로 전환 빈 공간 방지", cssSrc.includes(".hist-item .event-main { flex: 1 1 auto; }"));

// dbstat 미지원(프로덕션 D1) 환경 폴백 + migrate-r2 숫자 JSON limit (p0_fixes 병합)
{
  const sDb = createTestDb();
  const baseDb = wrapDb(sDb);
  const noDbstatEnv = createEnv(sDb, {
    DB: {
      prepare(sql) {
        if (/\bdbstat\b/i.test(sql)) {
          return {
            bind() { return this; },
            async all() { throw new Error("no such table: dbstat"); },
            async first() { throw new Error("no such table: dbstat"); },
            async run() { throw new Error("no such table: dbstat"); },
          };
        }
        return baseDb.prepare(sql);
      },
    },
  });
  const res = await worker.fetch(new Request(HOST + "/api/admin/storage", {
    headers: { cookie },
  }), noDbstatEnv, {});
  const data = await res.json();
  check("dbstat 불가 시 /api/admin/storage가 200으로 응답", res.status === 200, `status=${res.status}`);
  check("dbstat 폴백 tables_source=estimate 및 tables 배열 반환",
    data.tables_source === "estimate" && Array.isArray(data.tables) && data.tables.length > 10,
    `source=${data.tables_source}, count=${data.tables?.length}`);

  const b64 = Buffer.from("hello").toString("base64");
  sDb.prepare("INSERT INTO files (user_id, name, mime, size, data) VALUES (1, 'a.txt', 'text/plain', 5, ?)").run(b64);
  sDb.prepare("INSERT INTO files (user_id, name, mime, size, data) VALUES (1, 'b.txt', 'text/plain', 5, ?)").run(b64);
  const putKeys = [];
  const r2Env = createEnv(sDb, {
    FILES_BUCKET: {
      async put(k) { putKeys.push(k); },
      async delete() {},
    },
  });
  const migRes = await worker.fetch(new Request(HOST + "/api/admin/files/migrate-r2", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ limit: 1 }),
  }), r2Env, {});
  const migData = await migRes.json();
  check("migrate-r2가 숫자 JSON limit:1을 반영해 1건만 이관",
    migRes.status === 200 && migData.migrated === 1 && migData.remaining === 1 && putKeys.length === 1,
    JSON.stringify(migData));
}

finish();
