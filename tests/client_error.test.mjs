// 일정 페이지 스켈레톤 경합 + 에러 원문 비노출 + 클라이언트 에러 기록 검증
// 실행: node tests/client_error.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";
import { friendlyErrorMessage } from "../public/js/core.js";

const { check, finish } = createChecker();
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// 1) friendlyErrorMessage: 기술 메시지는 공통 안내, 한글 안내는 유지
check("JS 예외 원문 차단",
  !friendlyErrorMessage(new Error("null is not an object (evaluating '$(\"#cal-upcoming\", el).innerHTML = upcoming')"))
    .includes("cal-upcoming"));
check("한글 안내 유지",
  friendlyErrorMessage(new Error("0보다 큰 금액을 입력해주세요.")) === "0보다 큰 금액을 입력해주세요.");
check("영문 서버 메시지 차단",
  !friendlyErrorMessage(new Error("unauthorized")).includes("unauthorized"));

// 2) 진입 즉시 고정 셸 + 값 스켈레톤 (지연 타이머 없음)
const app = read("public/app.js");
check("고정 셸 즉시 표시", app.includes("viewShellHtml(view, { detail })") && !app.includes("skelTimer"));
check("옛 렌더 실패가 현재 화면을 덮지 않음", app.includes("if (seq !== showSeq) return;"));
check("에러 카드에 다시 시도 버튼", app.includes("data-view-retry"));
check("에러 카드 원문 비노출", !app.includes("불러오기 실패: ${"));
const cal = read("public/js/views/calendar.js");
check("cal-upcoming null 가드", cal.includes('if (u?.isConnected) u.innerHTML = upcoming;'));

// 3) 화면 표시 지점에 e.message 원문 잔재 없음
for (const p of ["public/js/ui.js", "public/js/editor.js", "public/js/views/admin.js",
  "public/js/views/assets.js", "public/js/views/calendar.js", "public/js/views/expenses.js",
  "public/js/views/notes.js", "public/js/views/records.js"]) {
  check(`${p} 원문 표시 없음`, !/\b(e|err)\.message\b/.test(read(p)));
}

// 4) POST /api/client-error: 세션 전용, api_errors 기록, 관리 그룹핑 분류
{
  const sqlite = createTestDb();
  const env = createEnv(sqlite);
  const worker = (await import("../public/_worker.js?client-error=1")).default;
  const post = (headers) => worker.fetch(new Request(HOST + "/api/client-error", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      message: "null is not an object (evaluating '$(\"#cal-upcoming\", el).innerHTML = upcoming')",
      stack: "TypeError: null is not an object\n    at renderCalendar",
      context: "view:calendar", path: "/schedule",
    }),
  }), env, {});
  const noAuth = await post({});
  check("비인증 401", noAuth.status === 401);
  const tokenOnly = await post({ authorization: "Bearer test-token" });
  check("API 토큰 단독 차단", tokenOnly.status === 401 || tokenOnly.status === 403);
  const ok = await post({ cookie });
  check("세션 기록 200", ok.status === 200);
  const rows = sqlite.prepare(
    "SELECT root, message, stack FROM api_errors WHERE root = 'client-error'").all();
  check("api_errors에 원문 기록", rows.length === 1 && rows[0].message.includes("cal-upcoming")
    && rows[0].message.includes("view:calendar"));
  const stats = await worker.fetch(new Request(HOST + "/api/admin/stats", {
    headers: { cookie },
  }), env, {});
  const data = await stats.json();
  const groups = data.error_summary?.groups || [];
  check("관리 그룹핑에 화면 오류 분류",
    JSON.stringify(groups).includes("화면(클라이언트) 오류"), JSON.stringify(groups).slice(0, 200));
}

finish();
