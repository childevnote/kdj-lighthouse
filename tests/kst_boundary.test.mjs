// KST(UTC+9) ↔ UTC 날짜·월·연말·윤년 경계 테스트
// Cloudflare Workers는 UTC로 실행되지만 집계·운동 기록·만료·SMS 연도 추론은 KST 기준이다.
// 실행: node tests/kst_boundary.test.mjs
import worker from "../public/_worker.js";
import { sessionCookie } from "../src/worker/lib/auth.js";
import { parseExpenseSms } from "../src/worker/lib/expense_parsers.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const realDateNow = Date.now;

// 테스트 세션 쿠키가 과거/미래 시각 모킹에 영향받지 않도록 2030년 만료 기준으로 발급
Date.now = () => Date.parse("2030-01-01T00:00:00Z");
const sqlite = createTestDb();
const env = createEnv(sqlite);
const cookie = (await sessionCookie(env, 1)).split(";")[0];
Date.now = realDateNow;

async function withFrozenTime(isoUtc, fn) {
  const fixed = Date.parse(isoUtc);
  Date.now = () => fixed;
  try {
    return await fn();
  } finally {
    Date.now = realDateNow;
  }
}

async function call(method, path, body) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: {
      cookie,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// 1) KST 00:30 (UTC 전날 15:30): 2026-12-26T15:30:00Z == KST 2026-12-27 00:30
await withFrozenTime("2026-12-26T15:30:00Z", async () => {
  const utcDay = await call("PUT", "/api/workouts", {
    date: "2026-12-26", exercise: "스쿼트", set_no: 1, weight: 100, reps: 5, done: true,
  });
  check("KST 00:30에 UTC 전날(12-26) 운동 기록 거부(400)", utcDay.status === 400, String(utcDay.status));

  const kstDay = await call("PUT", "/api/workouts", {
    date: "2026-12-27", exercise: "스쿼트", set_no: 1, weight: 100, reps: 5, done: true,
  });
  check("KST 00:30에 KST 오늘(12-27) 운동 기록 허용(200)", kstDay.status === 200, JSON.stringify(kstDay.data));

  const perf = await call("POST", "/api/admin/perf-samples", { api_ms: 120 });
  const perfRow = sqlite.prepare("SELECT day FROM perf_samples ORDER BY id DESC LIMIT 1").get();
  check("KST 00:30 perf_samples 날짜가 KST(12-27)", perf.status === 200 && perfRow?.day === "2026-12-27",
    JSON.stringify({ perf, perfRow }));

  const asset = await call("POST", "/api/assets", { name: "경계 계좌", kind: "현금", balance: 10000 });
  check("KST 00:30 자산 기본 base_date가 KST(12-27)",
    asset.status === 200 && asset.data.item?.base_date === "2026-12-27",
    JSON.stringify(asset.data));

  await call("GET", "/api/summary");
  const reqRow = sqlite.prepare(
    "SELECT day, hour FROM req_stats WHERE path_group = '/api/summary' ORDER BY day DESC, hour DESC LIMIT 1"
  ).get();
  check("KST 00:30 req_stats 버킷이 KST(12-27 0시)",
    reqRow?.day === "2026-12-27" && Number(reqRow?.hour) === 0, JSON.stringify(reqRow));
});

// 2) 월말 23:55 ↔ 익월 1일 00:05 (2026-11-30 → 2026-12-01)
await withFrozenTime("2026-11-30T14:55:00Z", async () => {
  const r = await call("PUT", "/api/workouts", {
    date: "2026-11-30", exercise: "벤치프레스", set_no: 1, weight: 80, reps: 5, done: true,
  });
  check("월말 KST 23:55에 11-30 기록 허용", r.status === 200, String(r.status));
});
await withFrozenTime("2026-11-30T15:05:00Z", async () => {
  const old = await call("PUT", "/api/workouts", {
    date: "2026-11-30", exercise: "벤치프레스", set_no: 2, weight: 80, reps: 5, done: true,
  });
  const next = await call("PUT", "/api/workouts", {
    date: "2026-12-01", exercise: "벤치프레스", set_no: 1, weight: 80, reps: 5, done: true,
  });
  check("익월 KST 00:05에 11-30 거부·12-01 허용",
    old.status === 400 && next.status === 200, `${old.status}/${next.status}`);
});

// 지출 월별 경계 분리 (2026-11-30T23:59 vs 2026-12-01T00:01)
await call("POST", "/api/expenses", {
  name: "월말결제", amount: 1000, category: "식비", method: "카드", paid_at: "2026-11-30T23:59",
});
await call("POST", "/api/expenses", {
  name: "월초결제", amount: 2000, category: "식비", method: "카드", paid_at: "2026-12-01T00:01",
});
const novExp = await call("GET", "/api/expenses?month=2026-11");
const decExp = await call("GET", "/api/expenses?month=2026-12");
check("지출 11-30 23:59는 11월, 12-01 00:01은 12월에만 집계",
  novExp.data.expenses?.some((e) => e.name === "월말결제")
  && !novExp.data.expenses?.some((e) => e.name === "월초결제")
  && decExp.data.expenses?.some((e) => e.name === "월초결제")
  && !decExp.data.expenses?.some((e) => e.name === "월말결제"),
  JSON.stringify({ nov: novExp.data.expenses?.map((e) => e.name), dec: decExp.data.expenses?.map((e) => e.name) }));

// 3) 연말연시 경계: 2026-12-31T15:30:00Z == KST 2027-01-01 00:30
await withFrozenTime("2026-12-31T15:30:00Z", async () => {
  const old = await call("PUT", "/api/workouts", {
    date: "2026-12-31", exercise: "데드리프트", set_no: 1, weight: 120, reps: 5, done: true,
  });
  const next = await call("PUT", "/api/workouts", {
    date: "2027-01-01", exercise: "데드리프트", set_no: 1, weight: 120, reps: 5, done: true,
  });
  check("연말 KST 2027-01-01 00:30에 2026-12-31 거부·2027-01-01 허용",
    old.status === 400 && next.status === 200, `${old.status}/${next.status}`);

  const sms = parseExpenseSms("[Web발신] 신한카드 승인 01/01 00:10 12,000원 스타벅스");
  check("연말 KST 2027-01-01 00:30 SMS 연도 추론이 2027년",
    sms.item?.paid_at?.startsWith("2027-01-01T00:10"), JSON.stringify(sms));
});

// 4) 윤년 경계: 2024-02-29 (유효) ↔ 2024-03-01, 비윤년 2025-02-29 (무효)
await withFrozenTime("2024-02-28T15:10:00Z", async () => {
  const leap = await call("PUT", "/api/workouts", {
    date: "2024-02-29", exercise: "풀업", set_no: 1, weight: 0, reps: 10, done: true,
  });
  check("윤년 KST 2024-02-29 00:10 운동 기록 허용", leap.status === 200, String(leap.status));
});
await withFrozenTime("2024-02-29T15:10:00Z", async () => {
  const prev = await call("PUT", "/api/workouts", {
    date: "2024-02-29", exercise: "풀업", set_no: 2, weight: 0, reps: 10, done: true,
  });
  const mar = await call("PUT", "/api/workouts", {
    date: "2024-03-01", exercise: "풀업", set_no: 1, weight: 0, reps: 10, done: true,
  });
  check("윤년 다음날 KST 2024-03-01 00:10에 02-29 거부·03-01 허용",
    prev.status === 400 && mar.status === 200, `${prev.status}/${mar.status}`);
});
const badLeap = await call("PUT", "/api/workouts", {
  date: "2025-02-29", exercise: "풀업", set_no: 1, weight: 0, reps: 10, done: true,
});
check("비윤년 2025-02-29 달력 검증 거부(400)", badLeap.status === 400, String(badLeap.status));

finish();
