// ACID 무결성 검증: 원자 batch·멱등 키·날짜/실지출 검증·백업 왕복
// 실행: node tests/acid_integrity.test.mjs
import worker from "../public/_worker.js";
import { execBatch } from "../src/worker/lib/db.js";
import { createHmac } from "node:crypto";
const _payload = `v1.${Date.now() + 86400000}`;
const _sig = createHmac("sha256", "test-secret").update(_payload).digest("base64url");
const SESSION_COOKIE = `kdj_session=${_payload}.${_sig}`;

import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const env = createEnv(sqlite);
const { check, finish } = createChecker();

async function call(method, path, body, headers = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", cookie: SESSION_COOKIE, ...headers },
    body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const count = (sql) => sqlite.prepare(sql).get().c;

// 날짜 검증: 달력에 없는 날짜 거부
let r = await call("POST", "/api/expenses",
  { name: "검증", paid_at: "2026-02-30T10:00", amount: 1000 });
check("없는 날짜(2/30) 지출 400", r.status === 400, JSON.stringify(r.data));
r = await call("POST", "/api/events",
  { title: "검증", start_at: "2026-13-01", all_day: true });
check("없는 날짜(13월) 일정 400", r.status === 400, JSON.stringify(r.data));
r = await call("POST", "/api/events",
  { title: "검증", start_at: "2026-12-22T24:00" });
check("없는 시각(24시) 일정 400", r.status === 400, JSON.stringify(r.data));

// 실지출 산식: 할인+적립이 금액을 넘으면 거부
r = await call("POST", "/api/expenses",
  { name: "검증", paid_at: "2026-12-22T10:00", amount: 1000, card_discount: 800, prime: 300 });
check("할인+적립>금액 400", r.status === 400, JSON.stringify(r.data));
r = await call("POST", "/api/expenses",
  { name: "검증", paid_at: "2026-12-22T10:00", amount: 1000, actual: 0, card_discount: 100 });
check("택시(actual 0) 혜택 허용", r.status === 200, JSON.stringify(r.data));

// 멱등 키: 같은 키 재전송은 중복 행 없음
const body = { name: "멱등검증", paid_at: "2026-12-22T11:00", amount: 5000 };
r = await call("POST", "/api/expenses", body, { "idempotency-key": "test-key-1" });
const firstId = r.data.item?.id ?? r.data.id;
check("멱등 키 첫 생성", r.status === 200 && !!firstId, JSON.stringify(r.data));
r = await call("POST", "/api/expenses", body, { "idempotency-key": "test-key-1" });
check("멱등 키 재전송 duplicate", r.data.duplicate === true && (r.data.item?.id ?? r.data.id) === firstId,
  JSON.stringify(r.data));
check("멱등 행 1건만", count(
  "SELECT COUNT(*) AS c FROM expenses WHERE name = '멱등검증'") === 1);

// 원자성: history 기록이 실패하면 본문 수정도 롤백
r = await call("POST", "/api/notes", { kind: "qt", title: "원자검증", body: "원본" });
const noteId = r.data.item?.id ?? r.data.id;
check("노트 생성", r.status === 200 && !!noteId, JSON.stringify(r.data));
sqlite.exec("DROP TABLE history");
r = await call("PUT", `/api/notes/${noteId}`,
  { kind: "qt", title: "바뀐제목", body: "바뀐본문" });
check("history 실패 시 수정 오류", r.status >= 400, JSON.stringify(r.data));
const noteRow = sqlite.prepare("SELECT title FROM notes WHERE id = ?").get(noteId);
check("history 실패 시 본문 롤백", noteRow?.title === "원자검증", JSON.stringify(noteRow));

// 백업 왕복: export → 데이터 변경 → import 복원
sqlite.exec(`CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,        -- ISO8601 (UTC)
  actor TEXT NOT NULL,             -- 사용자/스킬/복원
  entity TEXT NOT NULL,            -- notes/expenses/events/holdings/reports/transactions/settings/passkeys
  entity_id TEXT,                  -- 행 id (settings는 key)
  menu TEXT NOT NULL,              -- 표시용 메뉴명
  title TEXT,                      -- 대상 제목
  action TEXT NOT NULL,            -- 생성/수정/삭제/배치/배치 초기화/복원
  summary TEXT,
  before_json TEXT,                -- 변경 전 스냅샷 (생성이면 NULL)
  after_json TEXT,                 -- 변경 후 스냅샷 (삭제면 NULL)
  batch_id TEXT,                   -- 시점 복원 묶음
  restored_from INTEGER            -- 복원이 되돌린 history id
);
`); // history 테이블 재생성
r = await call("GET", "/api/admin/backup");
check("백업 export", r.status === 200 && r.data.app === "kdj-lighthouse");
const backupText = JSON.stringify(r.data);
sqlite.exec("DELETE FROM expenses; DELETE FROM notes;");
check("삭제 후 지출 0건", count("SELECT COUNT(*) AS c FROM expenses") === 0);
r = await call("POST", "/api/admin/backup/import", backupText);
check("백업 import 복원", r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
check("복원 후 지출 행 복귀", count(
  "SELECT COUNT(*) AS c FROM expenses WHERE name = '멱등검증'") === 1);
check("복원 후 노트 복귀", count(
  "SELECT COUNT(*) AS c FROM notes WHERE title = '원자검증'") === 1);

// 잘못된 백업 거부 + 기존 데이터 유지
r = await call("POST", "/api/admin/backup/import", JSON.stringify({ app: "other", tables: {} }));
check("남의 백업 400", r.status === 400);
r = await call("POST", "/api/admin/backup/import",
  JSON.stringify({ app: "kdj-lighthouse", complete: false, tables: {} }));
check("불완전 백업 400", r.status === 400);
check("거부 후 데이터 유지", count(
  "SELECT COUNT(*) AS c FROM expenses WHERE name = '멱등검증'") === 1);

// 단축어 혜택 반영 시 version 증가 (옛 화면 저장 충돌 감지)
sqlite.prepare(
  `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
     category, method, io, month) VALUES (1, '가상편의점', '2026-12-18T19:06',
     6000, 6000, 0, 0, '기타', '신용카드', '지출', '2026-12')`).run();
r = await call("POST", "/api/admin/shortcut-token", {});
const token = r.data.token;
const benefitText = [
  "이번달 받은 혜택", "즉시 할인  결제일 할인", "2026.12.01~12.20",
  "총 받은 할인", "180원",
  "가상카드 요식/커피 토스페이 180원 >", "3% 할인",
  "2026.12.18거래 · 가상편의점 쌍문점",
].join("\n");
r = await call("POST", "/api/shortcut/benefit", { text: benefitText },
  { authorization: `Bearer ${token}` });
const brow = sqlite.prepare(
  "SELECT card_discount, version FROM expenses WHERE name = '가상편의점'").get();
check("혜택 반영 + version 증가", brow?.card_discount === 180 && brow?.version >= 2,
  JSON.stringify({ r: r.data, brow }));

// 백업 복원 시 session_version 유지 (전 기기 로그아웃 후 복원해도 옛 세션 부활·현재 세션 만료 방지)
r = await call("POST", "/api/admin/logout-all", {});
check("전 기기 로그아웃 session_version=2", r.status === 200 && r.data.session_version === 2, JSON.stringify(r.data));
const _v2Payload = `v1.${Date.now() + 86400000}.2`;
const _v2Sig = createHmac("sha256", "test-secret").update(_v2Payload).digest("base64url");
const V2_COOKIE = `kdj_session=${_v2Payload}.${_v2Sig}`;
r = await call("GET", "/api/ping", null, { cookie: SESSION_COOKIE });
check("로그아웃 후 옛 v1 세션 401", r.status === 401);
r = await call("POST", "/api/admin/backup/import", backupText, { cookie: V2_COOKIE });
check("v2 세션으로 백업 import 성공", r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
const svRow = sqlite.prepare("SELECT value FROM settings WHERE user_id = 1 AND key = 'session_version'").get();
check("백업 복원 후 session_version=2 유지", svRow && JSON.parse(svRow.value) === 2, JSON.stringify(svRow));
r = await call("GET", "/api/ping", null, { cookie: SESSION_COOKIE });
check("백업 복원 후에도 옛 v1 세션 부활 차단(401)", r.status === 401);
r = await call("GET", "/api/ping", null, { cookie: V2_COOKIE });
check("백업 복원 후 현재 v2 세션 유지(200)", r.status === 200);
// 백업 파일에 session_version=1을 끼워 넣어도 무시되고 2가 유지돼야 함
const tampered = JSON.parse(backupText);
tampered.tables.settings = [...(tampered.tables.settings || []), { user_id: 1, key: "session_version", value: "1" }];
r = await call("POST", "/api/admin/backup/import", JSON.stringify(tampered), { cookie: V2_COOKIE });
check("변조된 session_version 백업 복원 후에도 2 유지",
  r.status === 200 && JSON.parse(sqlite.prepare(
    "SELECT value FROM settings WHERE user_id = 1 AND key = 'session_version'").get()?.value || "0") === 2);

// execBatch 네이티브 D1 인터페이스 호환 + notes/:id/column 낙관적 잠금 409 (p0_fixes 병합)
{
  const received = [];
  const nativeD1 = {
    prepare(sql) {
      return { sql, binds: [], bind(...a) { this.binds = a; return this; } };
    },
    async batch(stmts) {
      for (const s of stmts) received.push(s);
      return stmts.map(() => ({ meta: { changes: 1 } }));
    },
  };
  await execBatch(nativeD1, [{ sql: "UPDATE t SET a = ?", binds: [42] }]);
  check("execBatch가 네이티브 D1 batch에 prepare/bind된 문장을 전달",
    received.length === 1 && received[0].sql === "UPDATE t SET a = ?" && received[0].binds[0] === 42);

  const colRes = await call("POST", "/api/notes/columns", { kind: "worklog", label: "상태", mode: "sort" }, { cookie: V2_COOKIE });
  const colId = colRes.data.column?.id;
  const nRes = await call("POST", "/api/notes", { kind: "worklog", title: "잠금 테스트", date: "2026-12-26", body: "본문" }, { cookie: V2_COOKIE });
  const badPatch = await call("PATCH", `/api/notes/${nRes.data.id}/column`, { column_id: colId, value: "진행중", expected_version: 99 }, { cookie: V2_COOKIE });
  check("PATCH /api/notes/:id/column 잘못된 expected_version 시 409 version_conflict",
    badPatch.status === 409 && badPatch.data.code === "version_conflict", `status=${badPatch.status}`);
  const okPatch = await call("PATCH", `/api/notes/${nRes.data.id}/column`, { column_id: colId, value: "진행중", expected_version: 1 }, { cookie: V2_COOKIE });
  check("PATCH /api/notes/:id/column 일치한 expected_version 시 200 및 version 증가",
    okPatch.status === 200 && okPatch.data.version === 2, JSON.stringify(okPatch.data));
}

finish();
