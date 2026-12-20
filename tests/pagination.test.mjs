// 전체 목록 30건 페이징: page/per_page + total, 기본값 호환, merged 날짜 단위
// 실행: node tests/pagination.test.mjs
import { createHmac } from "node:crypto";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const sqlite = createTestDb();
const day = (i) => `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;
let sql = "";
for (let i = 0; i < 65; i++) {
  sql += `INSERT INTO transactions (user_id, date, section, type, name, amount_krw, row_hash)
    VALUES (1, '${day(i)}', '원화', '구매', '종목${i}', ${1000 + i}, 'h${i}');\n`;
  sql += `INSERT INTO expenses (user_id, name, paid_at, amount, actual)
    VALUES (1, '지출${i}', '${day(i)}T12:00', ${100 + i}, ${100 + i});\n`;
  sql += `INSERT INTO notes (user_id, kind, title, date, meta, body)
    VALUES (1, 'qt', '묵상${i}', '${day(i)}', '{}', '본문 키워드 ${i}');\n`;
  sql += `INSERT INTO events (user_id, title, date, category)
    VALUES (1, '일정 키워드 ${i}', '${day(i)}', '일정');\n`;
  sql += `INSERT INTO reports (user_id, date, kind, total_eval_krw, body)
    VALUES (1, '${day(i)}', '총수익률', ${1000000 + i}, '요약 ${i}');\n`;
  sql += `INSERT INTO reports (user_id, date, kind, body)
    VALUES (1, '${day(i)}', 'TradingSecretary', '본문 ${i}');\n`;
}
for (let i = 0; i < 35; i++)
  sql += `INSERT INTO notes (user_id, kind, title, date, meta, body)
    VALUES (1, 'project', '문서${i}', '${day(i)}', '{"root":"mate"}', 'x');\n`;
// 업무 일지 종류(meta.종류 = JSON 배열 문자열): 회의 3 / 업무 2 / 환경 2 / 없음 1
const worklogMeta = [
  '{"종류":"[\\"회의\\",\\"환경\\"]"}', '{"종류":"[\\"회의\\"]"}', '{"종류":"[\\"회의\\",\\"업무\\"]"}',
  '{"종류":"[\\"업무\\",\\"환경\\"]"}', '{"parent":"일일 업무 일지"}',
];
worklogMeta.forEach((meta, i) => {
  sql += `INSERT INTO notes (user_id, kind, title, date, meta, body)
    VALUES (1, 'worklog', '일지${i}', '${day(i)}', '${meta}', 'x');\n`;
});
sqlite.exec(sql);

const env = createEnv(sqlite);
const { check, finish } = createChecker();
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
async function get(path) {
  const res = await worker.fetch(new Request(HOST + path, { headers: { cookie } }), env, ctx);
  await Promise.all(pending.splice(0));
  return { status: res.status, body: await res.json() };
}

// 거래내역: 30/30/5 + total, 차트 집계는 전체 기준
let r = await get("/api/transactions?per_page=30&page=1");
check("tx 1페이지 30건", r.body.transactions.length === 30 && r.body.total === 65, JSON.stringify(r.body.total));
check("tx 차트 전체 집계", r.body.chart.reduce((s, c) => s + c.c, 0) === 65);
r = await get("/api/transactions?per_page=30&page=3");
check("tx 3페이지 5건", r.body.transactions.length === 5 && r.body.page === 3);
r = await get("/api/transactions");
check("tx 기본값 호환(200)", r.body.transactions.length === 65 && r.body.total === 65);
r = await get("/api/transactions?limit=10&offset=10");
check("tx limit/offset 호환", r.body.transactions.length === 10 && r.body.page === 2);

// 리포트 merged: 날짜 단위 30/30/5, total=날짜 수
r = await get("/api/reports?merged=1&per_page=30&page=1");
check("reports merged 1페이지 30행", r.body.reports.length === 30 && r.body.total === 65);
r = await get("/api/reports?merged=1&per_page=30&page=3");
check("reports merged 3페이지 5행", r.body.reports.length === 5);
check("reports merged 본문 합침 유지", r.body.reports.every((x) => x.has_body === 1));
r = await get("/api/reports?limit=500");
check("reports 기본값 호환", r.body.reports.length === 130 && r.body.total === 130);

// 노트: 목록/검색 페이징 + 프로젝트 그룹 카운트·필터
r = await get("/api/notes?kind=qt&per_page=30&page=2");
check("notes 2페이지 30건", r.body.notes.length === 30 && r.body.total === 65);
r = await get("/api/notes?kind=qt&q=" + encodeURIComponent("키워드") + "&per_page=30&page=3");
check("notes 검색 3페이지 5건", r.body.notes.length === 5 && r.body.total === 65);
r = await get("/api/notes?kind=project&per_page=30&page=1");
check("project groups 카운트", r.body.groups?.find((g) => g.root === "mate")?.c === 35);
r = await get("/api/notes?kind=project&group=mate&per_page=30&page=2");
check("project 그룹 필터 2페이지 5건", r.body.notes.length === 5 && r.body.total === 35);
r = await get("/api/notes?kind=qt");
check("notes 기본값 호환(전체)", r.body.notes.length === 65);

// 업무 일지 종류 카운트·필터 (서버 기준, 페이징과 함께)
r = await get("/api/notes?kind=worklog&per_page=30&page=1");
check("worklog tags 카운트", r.body.tags?.find((t) => t.tag === "회의")?.c === 3
  && r.body.tags?.find((t) => t.tag === "업무")?.c === 2
  && r.body.tags?.find((t) => t.tag === "환경")?.c === 2, JSON.stringify(r.body.tags));
r = await get("/api/notes?kind=worklog&tag=" + encodeURIComponent("회의") + "&per_page=2&page=2");
check("worklog 종류 필터 2페이지 1건", r.body.notes.length === 1 && r.body.total === 3);
check("worklog 필터 중에도 total_all·tags 유지", r.body.total_all === 5
  && r.body.tags?.find((t) => t.tag === "업무")?.c === 2, JSON.stringify(r.body.total_all));
r = await get("/api/notes?kind=worklog&tag=" + encodeURIComponent("없는종류"));
check("worklog 없는 종류 0건", r.body.notes.length === 0 && r.body.total === 0 && r.body.total_all === 5);

// 지출: 기본 전체, page 지정 시 30건
r = await get("/api/expenses");
check("expenses 기본값 호환(전체)", r.body.expenses.length === 65 && r.body.total === 65);
r = await get("/api/expenses?per_page=30&page=3");
check("expenses 3페이지 5건", r.body.expenses.length === 5);

// 일정 검색 페이징
r = await get("/api/events?q=" + encodeURIComponent("키워드") + "&per_page=30&page=3");
check("events 검색 3페이지 5건", r.body.events.length === 5 && r.body.total === 65);

// 전역 검색: 기본 30 + total, 2페이지
r = await get("/api/search?q=" + encodeURIComponent("키워드"));
check("search 기본 30건+total", r.body.results.length === 30 && r.body.total === 65);
r = await get("/api/search?q=" + encodeURIComponent("키워드") + "&per_page=30&page=3");
check("search 3페이지 5건", r.body.results.length === 5);

// 비로그인 잠금
const res = await worker.fetch(new Request(HOST + "/api/transactions?per_page=30&page=1"), env, ctx);
check("비로그인 /api/transactions 401", res.status === 401, String(res.status));

finish();
