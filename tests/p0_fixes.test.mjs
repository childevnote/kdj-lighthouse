// P0 전수검사 수정 항목 회귀 검증 테스트
// 실행: node tests/p0_fixes.test.mjs
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { execBatch } from "../src/worker/lib/db.js";
import { sessionCookie } from "../src/worker/lib/auth.js";
import { mdInline } from "../public/js/markdown.js";
import { donutChart } from "../public/js/ui.js";
import { api, loadExpensesMonth, invalidateExpenses } from "../public/js/core.js";
import { HOST, createTestDb, wrapDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();

const sqlite = createTestDb();
// 사용자 2 추가 (크로스유저 캐시 격리 테스트용)
sqlite.prepare("INSERT OR IGNORE INTO users (id, email, display_name) VALUES (2, 'user2@example.com', 'user2')").run();

const env = createEnv(sqlite);
const cookie1 = (await sessionCookie(env, 1)).split(";")[0];
const cookie2 = (await sessionCookie(env, 2)).split(";")[0];

const req = (path, { method = "GET", body, cookie = cookie1 } = {}) =>
  new Request(HOST + path, {
    method,
    headers: {
      cookie,
      origin: HOST,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

// 1. GET /api/admin/storage: dbstat 미지원(프로덕션 D1) 환경에서 ADMIN_TABLES ReferenceError 없이 동작
{
  const baseDb = wrapDb(sqlite);
  const noDbstatEnv = createEnv(sqlite, {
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
  const res = await worker.fetch(req("/api/admin/storage"), noDbstatEnv, {});
  const data = await res.json();
  check("dbstat 불가 시 /api/admin/storage가 200으로 응답", res.status === 200, `status=${res.status}`);
  check("dbstat 폴백 tables_source=estimate 및 tables 배열 반환",
    data.tables_source === "estimate" && Array.isArray(data.tables) && data.tables.length > 10,
    `source=${data.tables_source}, count=${data.tables?.length}`);
}

// 2. POST /api/admin/files/migrate-r2: JSON 숫자 limit 반영
{
  const b64 = Buffer.from("hello").toString("base64");
  sqlite.prepare("INSERT INTO files (user_id, name, mime, size, data) VALUES (1, 'a.txt', 'text/plain', 5, ?)").run(b64);
  sqlite.prepare("INSERT INTO files (user_id, name, mime, size, data) VALUES (1, 'b.txt', 'text/plain', 5, ?)").run(b64);
  const putKeys = [];
  const r2Env = createEnv(sqlite, {
    FILES_BUCKET: {
      async put(k) { putKeys.push(k); },
      async delete() {},
    },
  });
  const res = await worker.fetch(req("/api/admin/files/migrate-r2", { method: "POST", body: { limit: 1 } }), r2Env, {});
  const data = await res.json();
  check("migrate-r2가 숫자 JSON limit:1을 반영해 1건만 이관",
    res.status === 200 && data.migrated === 1 && data.remaining === 1 && putKeys.length === 1,
    JSON.stringify(data));
}

// 3. execBatch: 네이티브 D1Database 인터페이스(batch(PreparedStatement[])) 호환
{
  const received = [];
  const nativeD1 = {
    prepare(sql) {
      return {
        sql,
        binds: [],
        bind(...a) { this.binds = a; return this; },
      };
    },
    async batch(stmts) {
      for (const s of stmts) received.push(s);
      return stmts.map(() => ({ meta: { changes: 1 } }));
    },
  };
  await execBatch(nativeD1, [{ sql: "UPDATE t SET a = ?", binds: [42] }]);
  check("execBatch가 네이티브 D1 batch에 prepare/bind된 문장을 전달",
    received.length === 1 && received[0].sql === "UPDATE t SET a = ?" && received[0].binds[0] === 42);
}

// 4. getWeather 크로스유저 캐시 격리 (업스트림 실패 시 타 사용자 stale 장소 누출 방지)
{
  sqlite.prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (1, 'weather_places', ?)")
    .run(JSON.stringify([{ id: "busan", name: "부산", lat: 35.1796, lon: 129.0756, wttr: "Busan" }]));
  sqlite.prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (2, 'weather_places', ?)")
    .run(JSON.stringify([{ id: "jeju", name: "제주", lat: 33.4996, lon: 126.5312, wttr: "Jeju" }]));
  const origFetch = globalThis.fetch;
  try {
    // 사용자 1 성공 (Open-Meteo 모킹)
    globalThis.fetch = async () => new Response(JSON.stringify({
      current: { temperature_2m: 15, apparent_temperature: 14, relative_humidity_2m: 50, weather_code: 0, wind_speed_10m: 5, is_day: 1 },
      daily: { time: ["2026-12-26"], weather_code: [0], temperature_2m_max: [18], temperature_2m_min: [10], precipitation_probability_max: [10], sunrise: ["2026-12-26T07:30"], sunset: ["2026-12-26T17:20"] },
    }), { status: 200, headers: { "content-type": "application/json" } });
    const r1 = await worker.fetch(req("/api/weather", { cookie: cookie1 }), env, {});
    const d1 = await r1.json();
    check("사용자 1 날씨 조회 성공(부산)", r1.status === 200 && d1.locations?.[0]?.id === "busan");

    // 업스트림 전면 실패
    globalThis.fetch = async () => { throw new Error("upstream down"); };
    const r2 = await worker.fetch(req("/api/weather", { cookie: cookie2 }), env, {});
    check("업스트림 실패 시 사용자 2에게 사용자 1 캐시(부산)를 누출하지 않음", r2.status === 502, `status=${r2.status}`);
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 5. getFx 리포트 폴백 크로스유저 캐시 격리
{
  sqlite.prepare("INSERT OR REPLACE INTO reports (user_id, date, kind, fx_rate) VALUES (1, '2026-12-25', '총수익률', 1350)").run();
  sqlite.prepare("INSERT OR REPLACE INTO reports (user_id, date, kind, fx_rate) VALUES (2, '2026-12-25', '총수익률', 1420)").run();
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error("fx upstream down"); };
    const r1 = await worker.fetch(req("/api/fx", { cookie: cookie1 }), env, {});
    const d1 = await r1.json();
    const r2 = await worker.fetch(req("/api/fx", { cookie: cookie2 }), env, {});
    const d2 = await r2.json();
    check("FX 리포트 폴백 사용자 1은 1350 반환", r1.status === 200 && d1.rate === 1350 && d1.source === "reports", JSON.stringify(d1));
    check("FX 리포트 폴백 사용자 2는 1420 반환 (사용자 1 캐시 누출 없음)", r2.status === 200 && d2.rate === 1420 && d2.source === "reports", JSON.stringify(d2));
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 6. PATCH /api/notes/:id/column 낙관적 잠금(expected_version) 검증
{
  const colRes = await worker.fetch(req("/api/notes/columns", {
    method: "POST", body: { kind: "worklog", label: "상태", mode: "sort" },
  }), env, {});
  const colData = await colRes.json();
  const colId = colData.column?.id;
  const nRes = await worker.fetch(req("/api/notes", {
    method: "POST", body: { kind: "worklog", title: "잠금 테스트", date: "2026-12-26", body: "본문" },
  }), env, {});
  const nData = await nRes.json();
  const badPatch = await worker.fetch(req(`/api/notes/${nData.id}/column`, {
    method: "PATCH", body: { column_id: colId, value: "진행중", expected_version: 99 },
  }), env, {});
  const badJson = await badPatch.json();
  check("PATCH /api/notes/:id/column 잘못된 expected_version 시 409 version_conflict",
    badPatch.status === 409 && badJson.code === "version_conflict", `status=${badPatch.status}`);
  const okPatch = await worker.fetch(req(`/api/notes/${nData.id}/column`, {
    method: "PATCH", body: { column_id: colId, value: "진행중", expected_version: 1 },
  }), env, {});
  const okJson = await okPatch.json();
  check("PATCH /api/notes/:id/column 일치한 expected_version 시 200 및 version 증가",
    okPatch.status === 200 && okJson.version === 2, JSON.stringify(okJson));
}

// 7. PUT /api/workouts: exercise_id IS NULL 기존 행에 exercise_id 포함 재전송 시 UNIQUE 500 없이 갱신
{
  // 운동 기록은 오늘(KST)만 저장 가능하므로 날짜를 고정하지 않는다.
  const kstToday = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  sqlite.prepare(
    `INSERT INTO workout_logs (user_id, date, exercise, exercise_id, set_no, weight, reps, to_failure, done, created_at, updated_at)
     VALUES (1, ?, '벤치프레스', NULL, 1, 60, 10, 0, 1, ?, ?)`
  ).run(kstToday, kstToday + "T00:00:00Z", kstToday + "T00:00:00Z");
  const res = await worker.fetch(req("/api/workouts", {
    method: "PUT",
    body: { date: kstToday, exercise: "벤치프레스", exercise_id: "db:10", set_no: 1, weight: 65, reps: 10, done: true },
  }), env, {});
  const data = await res.json();
  check("PUT /api/workouts 기존 NULL exercise_id 행을 200으로 갱신",
    res.status === 200 && data.item?.weight === 65 && data.item?.exercise_id === "db:10",
    JSON.stringify(data));
}

// 8. 프론트엔드: 마크다운 인라인 수식 내 * / _ 보호
{
  const html = mdInline("$a * b * c$ 그리고 $x__1__$ **굵게**");
  check("인라인 수식 안 * 가 <em>으로 깨지지 않음",
    html.includes('data-tex="a * b * c">a * b * c</span>') && !html.includes("<em>"), html);
  check("인라인 수식 안 __ 가 <strong>으로 깨지지 않고 밖의 **굵게**만 강조",
    html.includes('data-tex="x__1__">x__1__</span>') && html.includes("<strong>굵게</strong>"), html);
}

// 9. 프론트엔드: donutChart 커스텀 단위 포맷터
{
  const defaultHtml = donutChart([{ label: "식비", value: 15000 }]);
  check("donutChart 기본값은 원화 표기 유지", defaultHtml.includes("15,000원") && defaultHtml.includes("2만원"));
  const countHtml = donutChart([{ label: "회사", value: 12 }], {
    fmt: (v) => `${v}건`, shortFmt: (v) => `${v}건`,
  });
  check("donutChart 커스텀 단위(건) 지정 시 '원' 미표기",
    countHtml.includes("12건") && !countHtml.includes("원"), countHtml);
}

// 10. 프론트엔드: loadExpensesMonth 캐시 통합 및 throwFriendly 409 메타데이터 보존
{
  invalidateExpenses();
  const origFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (url) => {
      calls++;
      if (String(url).includes("/api/conflict-test")) {
        return new Response(JSON.stringify({ error: "다른 곳에서 먼저 수정되었습니다.", code: "version_conflict", version: 3 }), {
          status: 409, headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        month: "2026-12",
        months: [{ m: "2026-12", net: 10000 }],
        expenses: [{ id: 1, name: "커피", amount: 5000 }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const summaryData = await loadExpensesMonth("2026-12", { includeSummary: true });
    const rowsData = await loadExpensesMonth("2026-12");
    check("loadExpensesMonth summary 후 rows 조회는 추가 요청 없이 동일 배열 참조 공유",
      calls === 1 && summaryData.expenses === rowsData, `calls=${calls}`);
    rowsData.push({ id: 2, name: "점심", amount: 10000 });
    const summaryAgain = await loadExpensesMonth("2026-12", { includeSummary: true });
    check("rows 변이가 summary 캐시에 즉시 반영(낙관적 업데이트)",
      summaryAgain.expenses.length === 2, `len=${summaryAgain.expenses.length}`);

    let caught = null;
    try { await api("/api/conflict-test"); } catch (e) { caught = e; }
    check("throwFriendly가 status=409, code='version_conflict', version=3 보존",
      caught?.status === 409 && caught?.code === "version_conflict" && caught?.version === 3,
      JSON.stringify({ status: caught?.status, code: caught?.code, version: caught?.version }));
  } finally {
    globalThis.fetch = origFetch;
    invalidateExpenses();
  }
}

// 11. 프론트엔드 XSS·미바인딩 버튼·칸반 버전·admindoc 링크 정적 회귀 확인
{
  const notesSrc = readFileSync(new URL("../public/js/views/notes.js", import.meta.url), "utf8");
  const workoutSrc = readFileSync(new URL("../public/js/views/workout.js", import.meta.url), "utf8");
  const editorSrc = readFileSync(new URL("../public/js/editor.js", import.meta.url), "utf8");
  const calSrc = readFileSync(new URL("../public/js/views/calendar.js", import.meta.url), "utf8");
  const adminSrc = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");

  check("notes.js sortHeadHtml이 col.key/col.label을 esc()로 이스케이프",
    notesSrc.includes('data-sort="${esc(col.key)}"') && notesSrc.includes('>${esc(col.label)}${arrow}</button>'));
  check("workout.js 요약 카드가 routine.title을 esc()로 이스케이프",
    workoutSrc.includes("DAY ${routine.day} ${esc(routine.title)}"));
  check("workout.js bind()가 data-routine-day-add와 data-routine-day-delete 클릭을 바인딩",
    workoutSrc.includes('querySelector("[data-routine-day-add]")?.addEventListener("click"') &&
    workoutSrc.includes('querySelector("[data-routine-day-delete]")?.addEventListener("click"'));
  check("editor.js 링크 삽입이 안전 프로토콜만 허용",
    editorSrc.includes("/^(https?:\\/\\/|mailto:|\\/|#)/i.test(url)"));
  check("calendar.js 칸반 드롭이 PATCH 응답 version을 반영하고 도넛에 건 단위 전달",
    calSrc.includes("if (r?.version != null)") && calSrc.includes("fmt: (v) => `${v}건`"));
  check("admin.js admindoc 파일 참조 링크가 /admin?tab=docs/${id} 형태를 만들지 않음",
    adminSrc.includes('r.kind === "admindoc" ? NOTE_KIND_ROUTE[r.kind] : `${NOTE_KIND_ROUTE[r.kind]}/${r.id}`'));
}

finish();
