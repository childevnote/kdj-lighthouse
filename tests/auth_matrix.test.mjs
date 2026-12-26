// 전 엔드포인트 인증·권한 매트릭스 계약 테스트
// 모든 API 라우트를 [비인증 / Bearer 토큰 / 타인 세션 / 본인 세션] 4컨텍스트로 일괄 검증한다.
// src/worker/index.js에 새 root가 추가되면 COVERED_ROOTS 누락으로 즉시 실패한다.
// 실행: node tests/auth_matrix.test.mjs
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { sessionCookie, TOKEN_GET_ROOTS } from "../src/worker/lib/auth.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const sqlite = createTestDb();
sqlite.prepare("INSERT OR IGNORE INTO users (id, email, display_name) VALUES (2, 'user2@example.com', 'user2')").run();
const env = createEnv(sqlite, { API_TOKEN: "test-token" });

const cookie1 = (await sessionCookie(env, 1)).split(";")[0];
const cookie2 = (await sessionCookie(env, 2)).split(";")[0];
const realFetch = globalThis.fetch;
globalThis.fetch = async () => new Response("{}", { status: 503 });

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("AUTH"),
]);
const kstToday = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

async function req(method, path, { auth = "owner", body = undefined } = {}) {
  const headers = {};
  if (auth === "owner") headers.cookie = cookie1;
  else if (auth === "other") headers.cookie = cookie2;
  else if (auth === "bearer") headers.authorization = "Bearer test-token";
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
}

// 1) src/worker/index.js에 등록된 모든 API root가 이 매트릭스에 등록되어 있는지 정적 가드
const indexSrc = readFileSync(new URL("../src/worker/index.js", import.meta.url), "utf8");
const discoveredRoots = new Set(
  [...indexSrc.matchAll(/root === "([^"]+)"/g)].map((m) => m[1]),
);
const COVERED_ROOTS = new Set([
  "summary", "fx", "indices", "weather", "news", "holdings", "transactions",
  "reports", "events", "shortcut", "expenses", "notes", "search", "assets",
  "workouts", "registry", "settings", "files", "client-error", "ping", "admin",
]);
const uncovered = [...discoveredRoots].filter((r) => !COVERED_ROOTS.has(r));
check("index.js의 모든 API root가 권한 매트릭스에 등록됨",
  uncovered.length === 0, `누락 root: ${uncovered.join(", ")}`);

// 2) 유저1 소유 테스트 데이터 시드 (타인 세션 격리 확인용)
const noteId = (await req("POST", "/api/notes", {
  body: { kind: "worklog", title: "유저1 비밀 노트", date: kstToday, body: "secret" },
})).data.id;
const expId = (await req("POST", "/api/expenses", {
  body: { name: "유저1 지출", amount: 5000, category: "식비", method: "카드", paid_at: `${kstToday}T12:00` },
})).data.id;
const evId = (await req("POST", "/api/events", {
  body: { title: "유저1 일정", date: kstToday },
})).data.id;
const assetId = (await req("POST", "/api/assets", {
  body: { name: "유저1 계좌", kind: "현금", balance: 100000 },
})).data.id;
const fileId = (await req("POST", "/api/files", {
  body: { name: "owner.png", mime: "image/png", data: PNG_BYTES.toString("base64") },
})).data.id;
const holdId = (await req("POST", "/api/holdings", {
  body: { account: "일반", market: "KR", symbol: "005930", name: "삼성전자", qty: 1, avg_price: 70000 },
})).data.id;
check("테스트 시드 ID 생성 완료",
  noteId > 0 && expId > 0 && evId > 0 && assetId > 0 && fileId > 0 && holdId > 0,
  JSON.stringify({ noteId, expId, evId, assetId, fileId, holdId }));

// 3) 전 엔드포인트 4컨텍스트 매트릭스
// bearerAllow: global API_TOKEN으로 접근 시 401/403이 아니어야 하는지
// otherExpect: 타인 세션(user 2)에서 기대 동작 ("empty"|"404"|"401"|"changes0"|"ok_isolated")
const MATRIX = [
  // 조회 전용
  { method: "GET", path: "/api/ping", bearerAllow: true, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/summary", bearerAllow: true, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/fx", bearerAllow: true, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/indices", bearerAllow: true, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/weather", bearerAllow: true, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/news?tab=stocks", bearerAllow: false, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/search?q=유저1", bearerAllow: false, otherExpect: "empty" },
  { method: "GET", path: "/api/settings", bearerAllow: true, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/registry", bearerAllow: true, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/holdings", bearerAllow: true, otherExpect: "empty" },
  { method: "GET", path: "/api/transactions", bearerAllow: true, otherExpect: "empty" },
  { method: "GET", path: "/api/reports", bearerAllow: true, otherExpect: "empty" },
  { method: "GET", path: "/api/events", bearerAllow: true, otherExpect: "empty" },
  { method: "GET", path: "/api/expenses", bearerAllow: true, otherExpect: "empty" },
  { method: "GET", path: "/api/notes?kind=worklog", bearerAllow: true, otherExpect: "empty" },
  { method: "GET", path: "/api/assets", bearerAllow: true, otherExpect: "empty" },
  { method: "GET", path: "/api/workouts/plan", bearerAllow: false, otherExpect: "ok_isolated" },

  // 타인 소유 단건 읽기·수정·삭제 차단
  { method: "GET", path: `/api/notes/${noteId}`, bearerAllow: true, otherExpect: "404" },
  { method: "PUT", path: `/api/notes/${noteId}`, bearerAllow: true, otherExpect: "404", body: { title: "침범" } },
  { method: "DELETE", path: `/api/notes/${noteId}`, bearerAllow: false, otherExpect: "changes0" },
  { method: "PATCH", path: `/api/expenses/${expId}`, bearerAllow: true, otherExpect: "404", body: { name: "침범" } },
  { method: "DELETE", path: `/api/expenses/${expId}`, bearerAllow: false, otherExpect: "changes0" },
  { method: "PATCH", path: `/api/events/${evId}`, bearerAllow: true, otherExpect: "404", body: { title: "침범" } },
  { method: "DELETE", path: `/api/events/${evId}`, bearerAllow: false, otherExpect: "changes0" },
  { method: "PUT", path: `/api/assets/${assetId}`, bearerAllow: false, otherExpect: "404", body: { name: "침범" } },
  { method: "DELETE", path: `/api/assets/${assetId}`, bearerAllow: false, otherExpect: "404" },
  // PUT /api/holdings/:id는 스킬 자동화 전용(API_TOKEN 필수)
  { method: "PUT", path: `/api/holdings/${holdId}`, bearerAllow: true, bearerOnly: true, otherExpect: "401", body: { qty: 99 } },
  { method: "GET", path: `/api/files/${fileId}`, bearerAllow: false, otherExpect: "404" },
  { method: "DELETE", path: `/api/admin/files/${fileId}`, bearerAllow: false, otherExpect: "404" },

  // 쓰기·세션 전용·관리 엔드포인트
  { method: "POST", path: "/api/files", bearerAllow: false, otherExpect: "ok_isolated",
    body: { name: "u2.png", mime: "image/png", data: PNG_BYTES.toString("base64") } },
  { method: "POST", path: "/api/client-error", bearerAllow: false, otherExpect: "ok_isolated",
    body: { message: "matrix test" } },
  { method: "POST", path: "/api/assets", bearerAllow: false, otherExpect: "ok_isolated",
    body: { name: "u2계좌", kind: "현금", balance: 1 } },
  { method: "POST", path: "/api/registry/99999/applied", bearerAllow: true, otherExpect: "ok_isolated", body: {} },
  { method: "GET", path: "/api/admin/stats", bearerAllow: false, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/admin/storage", bearerAllow: false, otherExpect: "ok_isolated" },
  { method: "GET", path: "/api/admin/history", bearerAllow: false, otherExpect: "empty" },
  { method: "GET", path: "/api/admin/backup", bearerAllow: false, otherExpect: "ok_isolated" },
  { method: "POST", path: "/api/admin/backup/import", bearerAllow: false, otherExpect: "ok_isolated", body: {} },
  { method: "GET", path: "/api/admin/passkeys", bearerAllow: false, otherExpect: "empty" },
  { method: "GET", path: "/api/admin/shortcut-token", bearerAllow: false, otherExpect: "ok_isolated" },
  { method: "POST", path: "/api/admin/condition-reset", bearerAllow: false, otherExpect: "ok_isolated", body: {} },
  { method: "POST", path: "/api/admin/perf-samples", bearerAllow: false, otherExpect: "ok_isolated", body: { api_ms: 100 } },
  { method: "POST", path: "/api/admin/files/migrate-r2", bearerAllow: false, otherExpect: "ok_isolated", body: {} },

  // 단축어 전용 (글로벌 API_TOKEN도 거부 → 401)
  { method: "POST", path: "/api/shortcut/expense", bearerAllow: false, bearerStatus: 401, otherExpect: "401", body: { text: "x" } },
  { method: "POST", path: "/api/shortcut/benefit", bearerAllow: false, bearerStatus: 401, otherExpect: "401", body: { text: "x" } },
];

// (a) 비인증 · (b) 타인 세션 먼저 검증 (Bearer 토큰은 유저1 권한으로 동작하므로 이후 실행)
for (const row of MATRIX) {
  const tag = `${row.method} ${row.path}`;
  const u = await req(row.method, row.path, { auth: "none", body: row.body });
  check(`[비인증 401] ${tag}`, u.status === 401, `got ${u.status}`);

  const o = await req(row.method, row.path, { auth: "other", body: row.body });
  if (row.otherExpect === "404") {
    check(`[타인 차단 404] ${tag}`, o.status === 404, `got ${o.status}`);
  } else if (row.otherExpect === "401") {
    check(`[타인 차단 401] ${tag}`, o.status === 401, `got ${o.status}`);
  } else if (row.otherExpect === "changes0") {
    check(`[타인 삭제 0건] ${tag}`, o.status === 200 && o.data?.changes === 0,
      `status=${o.status} body=${JSON.stringify(o.data)}`);
  } else if (row.otherExpect === "empty") {
    const raw = JSON.stringify(o.data);
    check(`[타인 데이터 미노출] ${tag}`,
      o.status === 200 && !raw.includes("유저1") && !raw.includes("삼성전자"),
      `status=${o.status} body=${raw.slice(0, 120)}`);
  }
}

// 4) 타인 요청 전수 실행 후에도 유저1 데이터가 훼손·삭제되지 않았는지 검증
const ownerNote = await req("GET", `/api/notes/${noteId}`, { auth: "owner" });
check("타인 요청 후 유저1 노트 보존", ownerNote.status === 200 && ownerNote.data.title === "유저1 비밀 노트");
const ownerExp = await req("GET", `/api/expenses?month=${kstToday.slice(0, 7)}`, { auth: "owner" });
check("타인 요청 후 유저1 지출 보존", ownerExp.data.expenses?.some((e) => e.id === expId && e.name === "유저1 지출"));
const ownerEv = await req("GET", `/api/events`, { auth: "owner" });
check("타인 요청 후 유저1 일정 보존", ownerEv.data.events?.some((e) => e.id === evId && e.title === "유저1 일정"));
const ownerAsset = await req("GET", `/api/assets`, { auth: "owner" });
check("타인 요청 후 유저1 자산 보존", ownerAsset.data.assets?.some((a) => a.id === assetId && a.name === "유저1 계좌"));
const ownerFile = await req("GET", `/api/files/${fileId}`, { auth: "owner" });
check("타인 요청 후 유저1 파일 보존", ownerFile.status === 200);

// (c) Bearer 토큰 권한 · (d) 본인 세션 인가 검증
for (const row of MATRIX) {
  const tag = `${row.method} ${row.path}`;
  const b = await req(row.method, row.path, { auth: "bearer", body: row.body });
  if (row.bearerAllow) {
    check(`[토큰 허용] ${tag}`, b.status !== 401 && b.status !== 403, `got ${b.status}`);
  } else {
    const want = row.bearerStatus || 403;
    check(`[토큰 차단 ${want}] ${tag}`, b.status === want, `got ${b.status}`);
  }
  if (!row.path.startsWith("/api/shortcut/")) {
    const w = await req(row.method, row.path, { auth: "owner", body: row.body });
    if (row.bearerOnly) {
      check(`[토큰 전용 401] ${tag}`, w.status === 401, `got ${w.status}`);
    } else {
      check(`[본인 인가] ${tag}`, w.status !== 401 && w.status !== 403, `got ${w.status}`);
    }
  }
}

check("TOKEN_GET_ROOTS 전 항목 매트릭스 등록",
  [...TOKEN_GET_ROOTS].every((r) => COVERED_ROOTS.has(r)));

// 5) 공개/보호 비-API 경로 확인
const pubPaths = ["/login", "/sw.js", "/manifest.webmanifest", "/favicon.ico"];
for (const p of pubPaths) {
  const r = await req("GET", p, { auth: "none" });
  check(`[공개 200] ${p}`, r.status === 200, `got ${r.status}`);
}
for (const p of ["/", "/stocks", "/expenses", "/admin", "/notes/123"]) {
  const r = await req("GET", p, { auth: "none" });
  check(`[SPA 비인증 302] ${p}`, r.status === 302 && (r.headers.get("location") || "").startsWith("/login"),
    `got ${r.status} loc=${r.headers.get("location")}`);
}

globalThis.fetch = realFetch;
finish();
