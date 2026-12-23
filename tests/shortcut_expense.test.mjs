// 아이폰 단축어 전용 지출 추가: 제한 토큰 발급/폐기 + 문자 파싱 + 격리 검증
// 실행: node tests/shortcut_expense.test.mjs
import { createHmac, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../public/_worker.js";
import { HOST, createTestDb, createEnv, createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const sqlite = createTestDb();
const env = createEnv(sqlite);
const payload = `v1.${Date.now() + 30 * 86400000}`;
const sig = createHmac("sha256", "test-secret").update(payload).digest("base64url");
const cookie = `kdj_session=${payload}.${sig}`;

async function call(method, path, { body, headers = {}, raw } = {}) {
  const res = await worker.fetch(new Request(HOST + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined,
  }), env, {});
  let data = null;
  try { data = await res.clone().json(); } catch {}
  return { status: res.status, data };
}
const session = { cookie };
const apiToken = { authorization: "Bearer test-token" };

// 토큰 관리: 세션 전용
let r = await call("GET", "/api/admin/shortcut-token");
check("비로그인 토큰 조회 401", r.status === 401);
r = await call("POST", "/api/admin/shortcut-token", { body: {}, headers: apiToken });
check("API 토큰으로 발급 불가 403", r.status === 403, String(r.status));
r = await call("GET", "/api/admin/shortcut-token", { headers: session });
check("미발급 상태", r.status === 200 && r.data.exists === false);
r = await call("POST", "/api/admin/shortcut-token", { body: {}, headers: session });
check("발급 200 + 토큰 형식", r.status === 200 && /^kdj_sc_[A-Za-z0-9_-]{40,}$/.test(r.data.token || ""));
const token = r.data.token;
const auth = { authorization: `Bearer ${token}` };

// DB에는 해시만, 원문 없음
const row = sqlite.prepare("SELECT token_hash FROM shortcut_tokens WHERE user_id = 1").get();
check("해시만 저장", row.token_hash === createHash("sha256").update(token).digest("hex"));
check("원문 미저장", !JSON.stringify(row).includes(token));
r = await call("GET", "/api/admin/shortcut-token", { headers: session });
check("발급 상태 조회에 토큰 없음", r.data.exists === true && !JSON.stringify(r.data).includes(token));

// 단축어 엔드포인트 인증
const sms = "신한카드(5831)승인 김*진 6,150원(일시불)12/18 19:06 지에스(GS)25 누적495,639원";
r = await call("POST", "/api/shortcut/expense", { body: { text: sms } });
check("토큰 없으면 401", r.status === 401);
r = await call("POST", "/api/shortcut/expense", {
  body: { text: sms }, headers: { authorization: "Bearer wrong-token" },
});
check("틀린 토큰 401", r.status === 401);
r = await call("POST", "/api/shortcut/expense", { body: { text: sms }, headers: apiToken });
check("기존 API 토큰으로는 불가 401", r.status === 401);

// 문자 원문 파싱 → 지출 생성
r = await call("POST", "/api/shortcut/expense", { body: { text: sms }, headers: auth });
check("문자 파싱 생성", r.status === 200 && r.data.ok && r.data.amount === 6150, JSON.stringify(r.data));
let exp = sqlite.prepare("SELECT * FROM expenses ORDER BY id DESC LIMIT 1").get();
check("문자 기록 출처 자동입력", exp.source === "자동입력", exp.source);
check("행 내용", exp.name === "지에스(GS)25" && exp.amount === 6150 && exp.actual === 6150 &&
  exp.method === "신용카드" && exp.category === "기타" &&
  exp.paid_at.endsWith("-12-18T19:06") && exp.card_discount === 0 && exp.prime === 0,
  JSON.stringify(exp));

// 중복 방지
r = await call("POST", "/api/shortcut/expense", { body: { text: sms }, headers: auth });
check("같은 문자 재전송 중복 스킵", r.status === 200 && r.data.duplicate === true);
check("행 수 유지", sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c === 1);

// 체크카드 문자 → 계좌이체
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "체크승인 3,000원 12/19 08:30 스타벅스 누적10,000원" },
  headers: auth,
});
exp = sqlite.prepare("SELECT * FROM expenses ORDER BY id DESC LIMIT 1").get();
check("체크카드 계좌이체", r.status === 200 && exp.method === "계좌이체" &&
  exp.category === "커피전문점", JSON.stringify(exp));

// text/plain 원문은 받지 않는다 (JSON {text}만)
r = await call("POST", "/api/shortcut/expense", {
  raw: "체크승인 3,500원 12/19 08:40 스타벅스 누적13,500원",
  headers: { ...auth, "content-type": "text/plain" },
});
check("text/plain 거부 422", r.status === 422, JSON.stringify(r.data));

// 가승인·취소 스킵
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "신한카드 승인 5,600원 12/19 09:00 카카오T 택시 가승인" }, headers: auth,
});
check("가승인 스킵", r.status === 200 && r.data.skipped === "가승인");
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "신한카드 승인취소 5,600원 12/19 09:05 카카오T" }, headers: auth,
});
check("취소 스킵", r.status === 200 && r.data.skipped === "취소");

// 택시 실결제 actual 0
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "신한카드 승인 7,200원 12/19 09:10 카카오T 택시 누적20,000원" }, headers: auth,
});
exp = sqlite.prepare("SELECT * FROM expenses ORDER BY id DESC LIMIT 1").get();
check("택시 실결제 실지출 0", r.status === 200 && exp.actual === 0 && exp.category === "교통");

// 구조화 필드·text 없는 본문은 받지 않는다 (다른 필드 수집 폴백 없음)
const countBefore = sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c;
r = await call("POST", "/api/shortcut/expense", {
  body: { name: "동네빵집", amount: 4500, paid_at: "2026-12-19T12:00", method: "현금" },
  headers: auth,
});
check("구조화 필드 거부 422", r.status === 422, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "", other: sms }, headers: auth,
});
check("text 비면 다른 필드 수집 안 함 422", r.status === 422 &&
  sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c === countBefore,
  JSON.stringify(r.data));

// 파싱 실패 422, 원문 미포함
r = await call("POST", "/api/shortcut/expense", { body: { text: "그냥 잡담" }, headers: auth });
check("파싱 실패 422", r.status === 422 && !JSON.stringify(r.data).includes("잡담"));

// 격리: 단축어 토큰으로 다른 API 접근 불가
r = await call("GET", "/api/expenses", { headers: auth });
check("단축어 토큰으로 지출 조회 불가 401", r.status === 401);
r = await call("POST", "/api/expenses", { body: { name: "x", amount: 1 }, headers: auth });
check("단축어 토큰으로 일반 지출 API 불가 401", r.status === 401);
r = await call("GET", "/api/admin/shortcut-token", { headers: auth });
check("단축어 토큰으로 관리 API 불가 401", r.status === 401);
r = await call("GET", "/api/shortcut/expense", { headers: auth });
check("GET 단축어 엔드포인트 불가", r.status === 401 || r.status === 404);

// last_used_at 기록
r = await call("GET", "/api/admin/shortcut-token", { headers: session });
check("마지막 사용 기록", !!r.data.last_used_at);

// 재발급하면 이전 토큰 무효
r = await call("POST", "/api/admin/shortcut-token", { body: {}, headers: session });
const token2 = r.data.token;
check("재발급 새 토큰", token2 && token2 !== token);
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "신한카드 승인 1,000원 12/19 10:00 편의점" }, headers: auth,
});
check("이전 토큰 무효 401", r.status === 401);

// 폐기하면 새 토큰도 무효
r = await call("DELETE", "/api/admin/shortcut-token", { headers: session });
check("폐기 200", r.status === 200 && r.data.changes === 1);
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "신한카드 승인 1,000원 12/19 10:00 편의점" },
  headers: { authorization: `Bearer ${token2}` },
});
check("폐기 후 401", r.status === 401);

// 변경 기록에 토큰·해시 없음
const hist = sqlite.prepare("SELECT summary, before_json, after_json FROM history").all();
check("기록에 토큰 없음", !JSON.stringify(hist).includes(token) &&
  !JSON.stringify(hist).includes(createHash("sha256").update(token).digest("hex")));

// 관리 화면 카드 + 복사 버튼 정적 확인
const admin = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
check("관리 카드·복사 버튼", admin.includes("단축어 토큰") &&
  admin.includes("shortcut-copy") && admin.includes("한 번만 표시"));


// ---- 사진 OCR 지출 (합성 텍스트) ----
// 토큰 재발급 후 진행
r = await call("POST", "/api/admin/shortcut-token", { body: {}, headers: session });
const auth3 = { authorization: `Bearer ${r.data.token}` };
const before = sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c;

// 신한카드 카드이용내역 형식: 합계 금액은 제외, 일시까지 기록
const shinhan = [
  "카드이용내역(매출전표)", "999,999원", "총 2건",
  "가짜카페", "4,500원", "2026.12.19 09:10 · 본인 123* · 일시불 · 신용",
  "가짜편의점", "2,000원", "2026.12.19 21:00 · 본인 123* · 일시불 · 신용",
].join("\n");
r = await call("POST", "/api/shortcut/expense", { body: { text: shinhan }, headers: auth3 });
check("신한 사진 2건 기록", r.status === 200 && r.data.created === 2 && r.data.duplicate === 0,
  JSON.stringify(r.data));
let rows = sqlite.prepare("SELECT * FROM expenses WHERE name LIKE '가짜%' ORDER BY paid_at").all();
check("사진 기록 출처 사진입력", rows.every((x) => x.source === "사진입력"), JSON.stringify(rows.map((x) => x.source)));
check("신한 행 내용", rows.length === 2 && rows[0].paid_at === "2026-12-19T09:10" &&
  rows[0].method === "신용카드" && rows[1].amount === 2000, JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: shinhan }, headers: auth3 });
check("신한 사진 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 2,
  JSON.stringify(r.data));

// 토스 전체 내역 형식: 음수만 지출, 입금·취소선 원금액·자기계좌 이체 제외
const toss = [
  "12월", "전체", "카드", "입·출금", "투자", "페이·기타",
  "20일 일요일",
  "가짜식당", "Toss One", "-9,000원",
  "가짜송금", "내 가짜 계좌", "-3,000원",
  "19일 토요일",
  "가짜카페", "Toss One", "-4,500원",
  "가짜마트 | 내 포인트 사용", "가짜은행", "-7,000원", "10,000원",
  "내 계좌 이체", "가짜은행", "-100,000원",
].join("\n");
r = await call("POST", "/api/shortcut/expense", { body: { text: toss }, headers: auth3 });
check("토스 사진 기록(가짜카페는 기존 행과 중복)", r.status === 200 &&
  r.data.created === 3 && r.data.duplicate === 1, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE name IN ('가짜식당','가짜마트') ORDER BY name").all();
check("토스 행 내용", rows.length === 2 &&
  rows.find((x) => x.name === "가짜식당").paid_at.startsWith("2026-12-20") &&
  rows.find((x) => x.name === "가짜마트").method === "계좌결제", JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: toss }, headers: auth3 });
check("토스 사진 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 4,
  JSON.stringify(r.data));
check("총 행 수", sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c === before + 5);


// 실제 iOS OCR 순서: 가맹점→일시→라벨→금액, 한 줄로 합쳐지고 원 누락/분리 포함
const shinhanReal = "카드이용내역(매출전표) 2026.12.01 ~ 12.21 888,888원 분할납부 즉시결제 " +
  "일부결제금액 이월약정(리볼빙) 총 3건 " +
  "가짜베이커리 2026.12.20 10:05 · 본인 123* · 일시불 · 신용 3,300원 " +
  "가짜서점 2026.12.20 11:20 본인 123*· 일시불· 신용 · 자동납부 12,000 " +
  "가짜약국 2026.12.19 08:15 · 본인 123* · 일시불 · 체크 5,500 원 000000";
r = await call("POST", "/api/shortcut/expense", { body: { text: shinhanReal }, headers: auth3 });
check("신한 실제 OCR 순서 3건 건별 기록", r.status === 200 && r.data.format === "shinhan" &&
  r.data.parsed === 3 && r.data.created === 3 && r.data.duplicate === 0, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE name LIKE '가짜베이커리' OR name LIKE '가짜서점' OR name LIKE '가짜약국' ORDER BY paid_at").all();
check("신한 실제 OCR 행 내용(합계 제외·체크 계좌이체)", rows.length === 3 &&
  rows[0].name === "가짜약국" && rows[0].method === "계좌이체" && rows[0].amount === 5500 &&
  rows[2].name === "가짜서점" && rows[2].amount === 12000, JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: shinhanReal }, headers: auth3 });
check("신한 실제 OCR 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 3,
  JSON.stringify(r.data));

// 신한 이름 정리: 상태바 잔재·한자 단독 접두 제거, diag 패턴 포함
const shinhanDirty = "15:05 ....@ 80% 카드이용내역(매출전표) 총 2건 " +
  "日 ....@ 80% < 가짜상태바상점 2026.12.22 09:00 · 본인 123* · 일시불 · 신용 4,400원 " +
  "是 가짜한자상점 2026.12.22 10:00 · 본인 123* · 일시불 · 신용 5,500원";
r = await call("POST", "/api/shortcut/expense", { body: { text: shinhanDirty }, headers: auth3 });
check("신한 이름 쓰레기 제거", r.status === 200 && r.data.created === 2 &&
  !!r.data.diag?.pattern, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name FROM expenses WHERE substr(paid_at,1,10)='2026-12-22' ORDER BY paid_at").all();
check("신한 정리된 이름", rows.map((x) => x.name).join(",") === "가짜상태바상점,가짜한자상점",
  JSON.stringify(rows));

// 깨진 이름은 기존의 멀쩡한 이름을 덮지 않음
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '좋은이름상점', '2026-12-23T12:00', 6600, 6600, '기타', '신용카드', '지출', '2026-12', '수동입력')`).run();
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 깨진@이름상점 2026.12.23 12:00 · 본인 123* · 일시불 · 신용 6,600원" } });
check("깨진 이름 교체 안 함", r.data.created === 0 && r.data.duplicate === 1 && r.data.renamed === 0,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name FROM expenses WHERE paid_at='2026-12-23T12:00'").all();
check("좋은 이름 유지", rows.length === 1 && rows[0].name === "좋은이름상점", JSON.stringify(rows));

// 수동 수정 이름 잠금: 사진 입력이 이름을 덮지 않되 시간 승격은 유지
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '사진원본이름', '2026-12-24T00:00', 7700, 7700, '기타', '신용카드', '지출', '2026-12', '사진입력')`).run();
const lockRowId = sqlite.prepare("SELECT id FROM expenses WHERE paid_at='2026-12-24T00:00'").get().id;
r = await call("PATCH", `/api/expenses/${lockRowId}`, { headers: session, body: { name: "수동수정이름" } });
check("수동 이름 수정", r.status === 200, JSON.stringify(r.data));
check("이름 잠금 표시", sqlite.prepare("SELECT name_locked FROM expenses WHERE id=?").get(lockRowId).name_locked === 1);
check("수정 전 이름 별칭 보관", JSON.parse(sqlite.prepare(
  "SELECT name_aliases FROM expenses WHERE id=?").get(lockRowId).name_aliases || "[]").includes("사진원본이름"));
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 사진원본이름 2026.12.24 12:30 · 본인 123* · 일시불 · 신용 7,700원" } });
check("잠긴 이름 사진 교체 안 함", r.data.created === 0 && r.data.duplicate === 1 && r.data.renamed === 0,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, paid_at FROM expenses WHERE id=?").all(lockRowId);
check("수동 이름 유지+시간 승격", rows[0].name === "수동수정이름" && rows[0].paid_at === "2026-12-24T12:30",
  JSON.stringify(rows));

// 수동 수정 필드 잠금: 결제일시 잠그면 시간 승격 안 함
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '시간잠금상점', '2026-12-25T00:00', 8800, 8800, '기타', '신용카드', '지출', '2026-12', '사진입력')`).run();
const timeLockId = sqlite.prepare("SELECT id FROM expenses WHERE name='시간잠금상점'").get().id;
r = await call("PATCH", `/api/expenses/${timeLockId}`, { headers: session, body: { paid_at: "2026-12-25T09:00" } });
check("결제일시 수동 수정", r.status === 200, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 시간잠금상점 2026.12.25 12:30 · 본인 123* · 일시불 · 신용 8,800원" } });
rows = sqlite.prepare("SELECT paid_at FROM expenses WHERE id=?").all(timeLockId);
check("잠긴 결제일시 사진 교체 안 함", r.data.created === 0 && rows[0].paid_at === "2026-12-25T09:00",
  JSON.stringify({ data: r.data, rows }));

// 금액 잠금: 사진 금액과 달라도 같은 건으로 보고 새 행 안 만들고 금액 유지
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '금액잠금상점', '2026-12-26T12:00', 9900, 9900, '기타', '신용카드', '지출', '2026-12', '사진입력')`).run();
const amtLockId = sqlite.prepare("SELECT id FROM expenses WHERE name='금액잠금상점'").get().id;
r = await call("PATCH", `/api/expenses/${amtLockId}`, { headers: session, body: { amount: 9000, category: "식비", method: "현금" } });
check("금액·유형·종류 수동 수정", r.status === 200, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 금액잠금상점 2026.12.26 12:00 · 본인 123* · 일시불 · 신용 9,900원" } });
rows = sqlite.prepare("SELECT amount, category, method FROM expenses WHERE name='금액잠금상점'").all();
check("잠긴 금액·유형·종류 유지+중복 처리", r.data.created === 0 && r.data.duplicate === 1 &&
  rows.length === 1 && rows[0].amount === 9000 && rows[0].category === "식비" && rows[0].method === "현금",
  JSON.stringify({ data: r.data, rows }));

// 토스 실제 OCR: 줄 합침 + 유니코드 마이너스 + 달력 합계 + 첫 구분 앞 항목
const tossReal = "12월 전체 카드 입·출금 투자 페이·기타 일 월 화 수 목 금 토 " +
  "20 21 22 23 24 25 26 -11,000원 " +
  "가짜분식 Toss One −11,000원 19일 토요일 가짜문구 가짜은행 -2,500원 4,000원 " +
  "가짜송금상대 내 가짜 계좌 -7,000원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossReal }, headers: auth3 });
check("토스 실제 OCR 3건 기록(1건은 같은 날·금액 이름 교체)", r.status === 200 && r.data.format === "toss" &&
  r.data.parsed === 3 && r.data.created === 2 && r.data.duplicate === 1 && r.data.renamed === 1, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE name IN ('가짜분식','가짜문구','가짜송금상대') ORDER BY paid_at DESC, name").all();
check("토스 실제 OCR 행 내용(날짜 추정·종류)", rows.length === 3 &&
  rows.find((x) => x.name === "가짜분식").paid_at.startsWith("2026-12-20") &&
  rows.find((x) => x.name === "가짜문구").method === "계좌결제" &&
  rows.find((x) => x.name === "가짜송금상대").method === "계좌결제", JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: tossReal }, headers: auth3 });
check("토스 실제 OCR 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 3,
  JSON.stringify(r.data));

// 사진 화면인데 못 나누면 합쳐진 한 행으로 들어가지 않고 진단 응답
r = await call("POST", "/api/shortcut/expense", {
  body: { text: "카드이용내역(매출전표) 888,888원 총 0건" }, headers: auth3 });
check("사진 파싱 0건 진단 응답", r.status === 422 && r.data.format === "shinhan" &&
  r.data.parsed === 0, JSON.stringify(r.data));


// 날짜/가격 같으면 같은 건: 이름만 사진 속 이름으로 교체, 다른 필드 유지
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime, category, method, io, month, source)
  VALUES (1, '옛이름상점', '2026-12-17T12:00', 8000, 7000, 500, 300, '식비', '신용카드', '지출', '2026-12', '수동입력')`).run();
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "카드이용내역(매출전표)", "999,999원", "총 1건",
  "새이름상점", "8,000원", "2026.12.17 12:00 · 본인 123* · 일시불 · 신용",
].join("\n") } });
check("같은 일시·금액 이름 교체", r.data.created === 0 && r.data.duplicate === 1 && r.data.renamed === 1,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE paid_at = '2026-12-17T12:00'").all();
check("이름만 교체·출처/혜택/유형 유지", rows.length === 1 && rows[0].name === "새이름상점" &&
  rows[0].source === "수동입력" && rows[0].card_discount === 500 && rows[0].prime === 300 &&
  rows[0].category === "식비", JSON.stringify(rows));
check("이름 교체 변경 기록", sqlite.prepare(
  "SELECT COUNT(*) c FROM history WHERE entity='expenses' AND action='수정' AND summary LIKE '%이름%'").get().c >= 1);

// 토스: 같은 날·같은 금액 여러 건은 기존 등록순 ↔ 사진 등장 순서 1:1 매칭
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '기존첫째', '2026-12-15T09:00', 6000, 6000, '기타', '신용카드', '지출', '2026-12', '자동입력'),
         (1, '기존둘째', '2026-12-15T18:00', 6000, 6000, '기타', '신용카드', '지출', '2026-12', '자동입력')`).run();
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "12월", "15일 화요일",
  "사진첫째", "Toss One", "-6,000원",
  "사진둘째", "Toss One", "-6,000원",
  "사진셋째", "Toss One", "-6,000원",
].join("\n") } });
check("토스 같은 날·금액 순서 매칭+초과분 생성", r.data.created === 1 && r.data.duplicate === 2 && r.data.renamed === 2,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name FROM expenses WHERE substr(paid_at,1,10)='2026-12-15' AND amount=6000 ORDER BY id").all();
check("토스 매칭 순서", rows.map((x) => x.name).join(",") === "사진첫째,사진둘째,사진셋째",
  JSON.stringify(rows));

// 같은 날·같은 금액 2건 중 이름 맞는 1건만 기존이면, 앞 항목이 그 행을
// 차지하지 않고 이름 맞는 항목이 중복, 나머지 항목이 신규 기록된다
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '뒤쪽가맹점', '2026-12-11T00:00', 5500, 5500, '기타', '신용카드', '지출', '2026-12', '사진입력')`).run();
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "12월", "11일 금요일",
  "앞쪽가맹점", "Toss One", "-5,500원",
  "뒤쪽가맹점", "Toss One", "-5,500원",
].join("\n") } });
check("같은 날·금액 이름 우선 매칭+나머지 신규", r.data.created === 1 && r.data.duplicate === 1 && r.data.renamed === 0,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name FROM expenses WHERE substr(paid_at,1,10)='2026-12-11' AND amount=5500 ORDER BY name").all();
check("같은 날·금액 두 건 모두 존재", rows.map((x) => x.name).join(",") === "뒤쪽가맹점,앞쪽가맹점",
  JSON.stringify(rows));

// KB 계좌 내역 형식: 잔액 오인 금지, 입금·카드대금·자산이동 제외, 종류 판정
const kb = "가짜계좌 전체 " +
  "12.20 가짜상대 -13,000원 11:59 90,000원 " +
  "토스페이 -7,500원 18:25 82,500원 " +
  "12.19 신한카드 -500,000원 20:11 582,500원 " +
  "가짜적금 -100,000원 09:00 682,500원 " +
  "가짜입금 50,000원 12:00 732,500원 " +
  "12.18 가짜단체 -20,000원 23:13 712,500원 채우기 보내기";
r = await call("POST", "/api/shortcut/expense", { body: { text: kb }, headers: auth3 });
check("KB 사진 3건 기록(제외 3종)", r.status === 200 && r.data.format === "kb" &&
  r.data.parsed === 3 && r.data.created === 3, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE name IN ('가짜상대','토스페이','가짜단체') ORDER BY paid_at DESC").all();
check("KB 행 내용(시간·종류·잔액 아님)", rows.length === 3 &&
  rows.find((x) => x.name === "가짜상대").amount === 13000 &&
  rows.find((x) => x.name === "가짜상대").method === "계좌이체" &&
  rows.find((x) => x.name === "가짜상대").paid_at === "2026-12-20T11:59" &&
  rows.find((x) => x.name === "토스페이").method === "토스페이" &&
  rows.find((x) => x.name === "토스페이").paid_at === "2026-12-20T18:25" &&
  rows.find((x) => x.name === "가짜단체").paid_at === "2026-12-18T23:13",
  JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: kb }, headers: auth3 });
check("KB 사진 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 3,
  JSON.stringify(r.data));

// 폼 간 매칭: 토스(날짜만) 먼저 → 신한(시간) 나중이면 중복 생성 없이 시간 승격+이름 교체
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "12월", "14일 월요일", "토스쪽이름", "Toss One", "-9,900원",
].join("\n") } });
check("교차 매칭 토스 선행 생성", r.data.created === 1, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "카드이용내역(매출전표)", "총 1건",
  "신한쪽이름", "9,900원", "2026.12.14 15:30 · 본인 123* · 일시불 · 신용",
].join("\n") } });
check("교차 매칭 신한 후행 중복+이름 교체", r.data.created === 0 && r.data.duplicate === 1 &&
  r.data.renamed === 1, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE amount = 9900").all();
check("시간 승격", rows.length === 1 && rows[0].name === "신한쪽이름" &&
  rows[0].paid_at === "2026-12-14T15:30", JSON.stringify(rows));

// KB 일반명(페이명)이 구체적인 가맹점명을 덮지 않음
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '구체가맹점', '2026-12-13T00:00', 7500, 7500, '기타', '계좌결제', '지출', '2026-12', '사진입력')`).run();
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "가짜계좌 전체 12.13 토스페이 -7,500원 10:00 90,000원 채우기 보내기" } });
check("KB 일반명 중복 처리", r.data.created === 0 && r.data.duplicate === 1 && r.data.renamed === 0,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE amount = 7500 AND substr(paid_at,1,10) = '2026-12-13'").all();
check("가맹점명 유지+시간 승격", rows.length === 1 && rows[0].name === "구체가맹점" &&
  rows[0].paid_at === "2026-12-13T10:00", JSON.stringify(rows));

// 오인식 가드: 없는 기록을 만들지 않고 skipped로 보고
// 토스: 상태바 시간 + 달력 합계 + 캐시백 음수 오인 + 취소선 원금액 음수 오인
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "09:23 71% 12월 전체 카드 입·출금 투자 페이·기타 일 월 화 수 목 금 토 " +
  "20 21 22 23 24 25 26 -24,000원 +1,500원 -20,000원 " +
  "가짜충전 토스뱅크 체크카드 -20,000원 캐시백 -1,500원 " +
  "19일 토요일 가짜식당2 가짜은행 -27,000원 -31,000원" } });
check("토스 오인식 가드(달력합계·캐시백·취소선 제외)", r.status === 200 &&
  r.data.created === 2 && r.data.skipped >= 4, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE amount IN (24000, 1500, 31000) AND substr(paid_at,1,7)='2026-12'").all();
check("토스 가짜 기록 없음", rows.length === 0, JSON.stringify(rows));

// 신한: 상단 합계만 있고 건 금액이 없으면 합계를 건 금액으로 쓰지 않음
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 777,777원 총 1건 가짜상점3 2026.12.10 09:00 · 본인 123* · 일시불 · 신용" } });
check("신한 합계 오인 방지", r.status === 422 && r.data.parsed === 0 && r.data.skipped >= 1,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE amount = 777777").all();
check("신한 합계 기록 없음", rows.length === 0, JSON.stringify(rows));

// KB: 잔액에 마이너스가 붙어 읽혀도 이름 없는 음수는 기록하지 않음
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "가짜계좌 전체 12.09 가짜상대2 -11,000원 10:00 -99,000원 채우기 보내기" } });
check("KB 잔액 오인 방지", r.status === 200 && r.data.created === 1 && r.data.skipped >= 1,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE amount = 99000").all();
check("KB 잔액 기록 없음", rows.length === 0, JSON.stringify(rows));


// 토스 열 단위 OCR: 이름·라벨 열 먼저, 금액 열 뒤에 몰림 (이름 합침·금액 밀림 방지)
const tossColumn = "09:23 71% 12월 전체 카드 입·출금 투자 페이·기타 일 월 화 수 목 금 토 " +
  "20 21 22 23 24 25 26 -8,000원 +1,000원 -9,000원 " +
  "내 계좌 이체 자유적금 → 가짜뱅크 통장 " +
  "20일 일요일 열송금상대 내 가짜 계좌 " +
  "19일 토요일 열식당 Toss One 열카페 Toss One 열마트 | 내 포인트 사용 가짜은행 " +
  "열커피 가짜은행 열플래닛 Toss One " +
  "100,001원 -8,000원 -6,500원 -5,600원 -27,100원 31,000원 -5,100원 10,000원 -15,000원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumn }, headers: auth3 });
check("토스 열 단위 OCR 건별 기록", r.status === 200 && r.data.format === "toss" &&
  r.data.parsed === 6 && r.data.created === 6, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount, method, paid_at FROM expenses WHERE name LIKE '열%' ORDER BY paid_at DESC, amount DESC").all();
check("토스 열 단위 행 내용(맨 아래 포함·금액 안 밀림)", rows.length === 6 &&
  rows.find((x) => x.name === "열송금상대").amount === 8000 &&
  rows.find((x) => x.name === "열송금상대").paid_at.startsWith("2026-12-20") &&
  rows.find((x) => x.name === "열식당").amount === 6500 &&
  rows.find((x) => x.name === "열마트").amount === 27100 &&
  rows.find((x) => x.name === "열마트").method === "계좌결제" &&
  rows.find((x) => x.name === "열커피").amount === 5100 &&
  rows.find((x) => x.name === "열플래닛").amount === 15000, JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumn }, headers: auth3 });
check("토스 열 단위 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 6,
  JSON.stringify(r.data));
check("토스 진단 패턴(값·이름 없음)", r.data.diag && r.data.diag.mode === "simple" &&
  /^[DL aAtMn]+$/.test(r.data.diag.pattern.replace(/ /g, "")) &&
  !r.data.diag.pattern.includes("열"), JSON.stringify(r.data.diag));

// 실측 패턴 aaaAAaAa: 자기 계좌 이체 금액이 열에 없고, 취소선 뒤
// 최종금액 마이너스가 빠져 양수 쌍으로 읽힘. 금액 밀림·중복 실패 방지.
const tossColumnReal = "14:06 80% +1,500원 12월 전체 카드 입·출금 투자 페이·기타 " +
  "일 월 화 수 목 금 토 20 21 22 23 24 25 26 " +
  "내 계좌 이체 자유적금 → 가짜뱅크 통장 " +
  "20일 일요일 실송금상대 내 가짜 계좌 " +
  "19일 토요일 실식당 Toss One 실카페 Toss One 실마트 | 내 포인트 사용 가짜은행 " +
  "실커피 가짜은행 실플래닛 Toss One " +
  "-8,100원 -6,600원 -5,700원 31,100원 27,200원 -5,200원 10,100원 -15,100원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumnReal }, headers: auth3 });
check("토스 실측 패턴 건별 기록", r.status === 200 && r.data.parsed === 6 &&
  r.data.created === 6, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount, paid_at FROM expenses WHERE name LIKE '실%'").all();
check("토스 실측 패턴 금액 안 밀림", rows.length === 6 &&
  rows.find((x) => x.name === "실송금상대").amount === 8100 &&
  rows.find((x) => x.name === "실송금상대").paid_at.startsWith("2026-12-20") &&
  rows.find((x) => x.name === "실식당").amount === 6600 &&
  rows.find((x) => x.name === "실카페").amount === 5700 &&
  rows.find((x) => x.name === "실마트").amount === 27200 &&
  rows.find((x) => x.name === "실커피").amount === 5200 &&
  rows.find((x) => x.name === "실플래닛").amount === 15100, JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumnReal }, headers: auth3 });
check("토스 실측 패턴 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 6,
  JSON.stringify(r.data));

// 실측 변형: 취소선 쌍이 최종금액→원금액 순서(양수 쌍 오름차순)로 읽힘.
// 쌍 판정이 깨지면 양수 둘 다 입금으로 버려져 count_mismatch로 전부 제외됐음.
const tossColumnRealRev = "14:06 80% +1,500원 12월 전체 카드 입·출금 투자 페이·기타 " +
  "일 월 화 수 목 금 토 20 21 22 23 24 25 26 " +
  "내 계좌 이체 자유적금 → 가짜뱅크 통장 " +
  "20일 일요일 역송금상대 내 가짜 계좌 " +
  "19일 토요일 역식당 Toss One 역카페 Toss One 역마트 | 내 포인트 사용 가짜은행 " +
  "역커피 가짜은행 역플래닛 Toss One " +
  "-8,200원 -6,700원 -5,800원 27,300원 31,200원 -5,300원 10,200원 -15,200원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumnRealRev }, headers: auth3 });
check("토스 취소선 역순 쌍 기록", r.status === 200 && r.data.parsed === 6 &&
  r.data.created === 6, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE name LIKE '역%'").all();
check("토스 취소선 역순 쌍 금액 배정", rows.length === 6 &&
  rows.find((x) => x.name === "역마트").amount === 27300 &&
  rows.find((x) => x.name === "역커피").amount === 5300 &&
  rows.find((x) => x.name === "역플래닛").amount === 15200, JSON.stringify(rows));

// 안전 모드: 열 단위인데 항목 수와 금액 수가 안 맞으면 전부 기록하지 않음
const tossColumnMismatch = "12월 전체 카드 " +
  "18일 금요일 안전식당 Toss One 안전카페 Toss One 안전마트 가짜은행 " +
  "-6,500원 -5,600원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumnMismatch }, headers: auth3 });
check("토스 열 단위 수 불일치 안전 모드 전부 제외", r.status === 422 &&
  r.data.created === 0 && r.data.diag && /count_mismatch/.test(r.data.diag.uncertain || ""),
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses WHERE name LIKE '안전%'").all();
check("안전 모드 기록 없음", rows.length === 0, JSON.stringify(rows));

// 단순 모델: 라벨 앞 텍스트가 이름이라 라벨 뒤 텍스트는 다음 항목 이름으로 넘어감
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "12월", "17일 목요일",
  "밀림식당", "Toss One", "밀림카페", "-4,400원",
  "정상식당", "Toss One", "-3,300원",
].join("\n") } });
check("토스 라벨 앞 이름 기록", r.status === 200 && r.data.created === 2,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE name LIKE '밀림%' OR name = '정상식당'").all();
check("라벨 앞 이름·금액 배정", rows.length === 2 &&
  rows.find((x) => x.name === "밀림식당").amount === 4400 &&
  rows.find((x) => x.name === "정상식당").amount === 3300, JSON.stringify(rows));

// 부가 문구(" | 내 포인트 사용")가 다음 가맹점명과 한 구간에 합쳐 읽힌 경우:
// 앞 가맹점 이름이 다음 금액에 중복 기록되지 않고 다음 가맹점으로 기록됨 (열 단위)
const tossColumnNote = "12월 전체 카드 입·출금 " +
  "16일 수요일 노트식당 Toss One 노트마트 | 내 포인트 사용 노트커피 가짜은행 " +
  "노트플래닛 Toss One " +
  "-6,100원 -27,200원 -5,300원 -15,200원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumnNote }, headers: auth3 });
check("토스 부가문구 열 단위 건별 기록", r.status === 200 && r.data.parsed === 4 &&
  r.data.created === 4, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE name LIKE '노트%'").all();
check("토스 부가문구 이름 배정(앞 이름 중복 없음)", rows.length === 4 &&
  rows.find((x) => x.name === "노트마트").amount === 27200 &&
  rows.find((x) => x.name === "노트커피").amount === 5300 &&
  rows.find((x) => x.name === "노트플래닛").amount === 15200, JSON.stringify(rows));

// 교대 순서: 부가 문구 뒤 다음 가맹점명이 금액 주인
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "12월", "15일 화요일",
  "교대마트", "|", "내 포인트 사용", "교대커피", "가짜은행", "-5,400원",
  "교대상점", "|", "내 포인트 사용", "가짜은행", "-7,100원",
].join("\n") } });
check("토스 부가문구 교대 순서 기록", r.status === 200 && r.data.created === 2,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE name LIKE '교대%'").all();
check("토스 부가문구 교대 이름 배정", rows.length === 2 &&
  rows.find((x) => x.name === "교대커피").amount === 5400 &&
  rows.find((x) => x.name === "교대상점").amount === 7100, JSON.stringify(rows));


// 부가 문구에 구분자가 없거나 전각 구분자로 읽혀도 다음 가맹점과 분리 (열 단위)
const tossColumnNoteVariant = "12월 전체 카드 입·출금 " +
  "14일 월요일 변형식당 Toss One 변형마트내포인트사용 변형커피 가짜은행 " +
  "변형플래닛 Toss One " +
  "-6,100원 -27,200원 -5,300원 -15,200원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumnNoteVariant }, headers: auth3 });
check("토스 부가문구 구분자 없음 열 단위 기록", r.status === 200 && r.data.parsed === 4 &&
  r.data.created === 4 && r.data.diag && !!r.data.diag.segs, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE name LIKE '변형%'").all();
check("토스 부가문구 구분자 없음 이름 배정", rows.length === 4 &&
  rows.find((x) => x.name === "변형마트").amount === 27200 &&
  rows.find((x) => x.name === "변형커피").amount === 5300, JSON.stringify(rows));

// 같은 가맹점 연속 결제도 각각 기록 (이름이 같다고 버리지 않음)
const tossColumnDupName = "12월 전체 카드 입·출금 " +
  "13일 일요일 중복식당 Toss One 중복식당 가짜은행 중복카페 Toss One " +
  "-6,100원 -5,300원 -4,200원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossColumnDupName }, headers: auth3 });
check("토스 연속 동일 이름 각각 기록", r.status === 200 && r.data.created === 3,
  JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE name LIKE '중복%'").all();
check("토스 연속 동일 이름 행", rows.length === 3 &&
  rows.filter((x) => x.name === "중복식당").length === 2, JSON.stringify(rows));

// 아이콘 작은 영문 글자가 이름 앞에 붙어 읽히면 제거 (정상 영문 이름은 유지)
const tossIcon = "12월 전체 카드 입·출금 " +
  "12일 토요일 AB planet AB플래닛 Toss One olive 가짜올리브 가짜은행 " +
  "CU 가짜편의점 Toss One -15,100원 -8,200원 -3,300원";
r = await call("POST", "/api/shortcut/expense", { body: { text: tossIcon }, headers: auth3 });
check("토스 아이콘 영문 제거 기록", r.status === 200 && r.data.created === 3,
  JSON.stringify(r.data));
rows = sqlite.prepare(
  "SELECT name, amount FROM expenses WHERE name IN ('AB플래닛','가짜올리브','CU 가짜편의점')").all();
check("토스 아이콘 영문 제거 이름", rows.length === 3 &&
  rows.find((x) => x.name === "AB플래닛")?.amount === 15100 &&
  rows.find((x) => x.name === "가짜올리브")?.amount === 8200 &&
  rows.find((x) => x.name === "CU 가짜편의점")?.amount === 3300,
  JSON.stringify(rows));
r = await call("POST", "/api/shortcut/expense", { body: { text: tossIcon }, headers: auth3 });
check("토스 아이콘 영문 재전송 전부 중복", r.data.created === 0 && r.data.duplicate === 3,
  JSON.stringify(r.data));

// 승인 문자 절단 이름(최대 6글자) ↔ 사진 전체 이름: 앞 6글자가 맞으면 같은 건.
// 금액을 수동 수정해 날짜+금액이 어긋난 상태에서도 이름으로 중복 판정하고,
// 잠기지 않은 절단 이름은 사진 전체 이름으로 교체된다.
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '절단이름상점', '2026-12-08T12:00', 6200, 6200, '기타', '신용카드', '지출', '2026-12', '자동입력')`).run();
const truncId = sqlite.prepare("SELECT id FROM expenses WHERE name='절단이름상점'").get().id;
r = await call("PATCH", `/api/expenses/${truncId}`, { headers: session, body: { amount: 6000 } });
check("절단 이름 행 금액 수동 수정", r.status === 200, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 절단이름상점본점 2026.12.08 12:00 · 본인 123* · 일시불 · 신용 6,200원" } });
check("절단 이름 앞 6글자 중복 판정+전체 이름 교체", r.data.created === 0 &&
  r.data.duplicate === 1 && r.data.renamed === 1, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE id=?").all(truncId);
check("전체 이름으로 교체·잠긴 금액 유지", rows[0].name === "절단이름상점본점" &&
  rows[0].amount === 6000, JSON.stringify(rows));

// 수동 수정된 행: 수정 전 이름(별칭)이 절단본이어도 사진 전체 이름과
// 앞 6글자가 맞으면 중복 판정하고, 수동 이름은 사진 이름으로 덮지 않는다.
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '원래긴이름상', '2026-12-07T12:00', 6300, 6300, '기타', '신용카드', '지출', '2026-12', '자동입력')`).run();
const aliasTruncId = sqlite.prepare("SELECT id FROM expenses WHERE name='원래긴이름상'").get().id;
r = await call("PATCH", `/api/expenses/${aliasTruncId}`, { headers: session,
  body: { name: "내가바꾼이름", amount: 6100 } });
check("절단 별칭 행 수동 수정", r.status === 200, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 원래긴이름상점본점 2026.12.07 12:00 · 본인 123* · 일시불 · 신용 6,300원" } });
check("별칭 앞 6글자 중복 판정", r.data.created === 0 && r.data.duplicate === 1 &&
  r.data.renamed === 0, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name, amount FROM expenses WHERE id=?").all(aliasTruncId);
check("수동 이름·금액 유지(사진 전체 이름으로 안 덮음)",
  rows[0].name === "내가바꾼이름" && rows[0].amount === 6100, JSON.stringify(rows));

// 앞 6글자가 다르면 이름이 맞는 것으로 보지 않는다 (금액 잠금 상태에선 신규)
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '가나다라마바', '2026-12-06T12:00', 6400, 6400, '기타', '신용카드', '지출', '2026-12', '자동입력')`).run();
const diffId = sqlite.prepare("SELECT id FROM expenses WHERE name='가나다라마바'").get().id;
r = await call("PATCH", `/api/expenses/${diffId}`, { headers: session, body: { amount: 6200 } });
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 가나다라마사본점 2026.12.06 12:00 · 본인 123* · 일시불 · 신용 6,400원" } });
check("앞 6글자 다르면 신규 기록", r.data.created === 1 && r.data.duplicate === 0,
  JSON.stringify(r.data));

// 전체 이름이 절단 이름으로 되돌아가는 교체는 하지 않는다
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '긴이름상점강남점', '2026-12-05T12:00', 6500, 6500, '기타', '신용카드', '지출', '2026-12', '사진입력')`).run();
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "카드이용내역(매출전표) 총 1건 긴이름상점 2026.12.05 12:00 · 본인 123* · 일시불 · 신용 6,500원" } });
check("절단 이름으로 되돌리지 않음", r.data.created === 0 && r.data.duplicate === 1 &&
  r.data.renamed === 0, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT name FROM expenses WHERE paid_at='2026-12-05T12:00'").all();
check("전체 이름 유지", rows.length === 1 && rows[0].name === "긴이름상점강남점",
  JSON.stringify(rows));

// 승인 문자가 나중에 와도 수동 수정 전 별칭(절단본)과 맞으면 중복
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '문자절단이름', '2026-12-04T12:00', 6600, 6600, '기타', '신용카드', '지출', '2026-12', '자동입력')`).run();
const smsAliasId = sqlite.prepare("SELECT id FROM expenses WHERE name='문자절단이름'").get().id;
r = await call("PATCH", `/api/expenses/${smsAliasId}`, { headers: session, body: { name: "수동으로바꿈" } });
check("문자 별칭 행 수동 수정", r.status === 200, JSON.stringify(r.data));
const smsCountBefore = sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c;
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text:
  "신한카드 승인 6,600원 12/04 12:00 문자절단이름 누적10,000원" } });
check("승인 문자 별칭 중복 판정", r.status === 200 && r.data.duplicate === true &&
  sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c === smsCountBefore,
  JSON.stringify(r.data));

// 토스 상세 내역(개별 건): 제목·금액·결제방법·결제일시·캐시백만 본다.
// 카테고리·결제수단·잔액·사용처의 다른 값은 무시한다 (합성 텍스트).
const tossDetail = [
  "상세 내역 숨기기", "가짜교통", "-12,345원",
  "카테고리 설정 다른분류", "메모 메모를 남겨보세요", "지출 합계에 포함",
  "결제수단 가짜뱅크 체크카드", "결제방법 체크카드 국내",
  "결제일시 2026년 12월 20일 09:10", "거래 후 잔액 999,999원",
  "캐시백 321원", "사용처 전혀다른이름", "더치페이 하기",
].join("\n");
r = await call("POST", "/api/shortcut/expense", { body: { text: tossDetail }, headers: auth3 });
check("토스 상세 내역 1건 기록", r.status === 200 && r.data.format === "toss-detail" &&
  r.data.parsed === 1 && r.data.created === 1 && r.data.duplicate === 0,
  JSON.stringify(r.data));
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜교통'").get();
check("토스 상세 행 내용(제목·체크카드 계좌이체·캐시백 적립·다른 항목 무시)",
  !!exp && exp.amount === 12345 && exp.actual === 12345 &&
  exp.method === "계좌이체" && exp.prime === 321 && exp.card_discount === 0 &&
  exp.paid_at === "2026-12-20T09:10" && exp.source === "사진입력",
  JSON.stringify(exp));
r = await call("POST", "/api/shortcut/expense", { body: { text: tossDetail }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜교통'").get();
check("토스 상세 재전송 중복·캐시백 이중 합산 없음",
  r.data.created === 0 && r.data.duplicate === 1 && exp.prime === 321,
  JSON.stringify(r.data));

// 캐시백 항목이 없으면 적립 0, 신용카드 결제방법은 신용카드
const tossDetailNoCashback = [
  "상세 내역 숨기기", "가짜서점상세", "-8,765원",
  "결제수단 가짜카드", "결제방법 신용카드 일시불",
  "결제일시 2026년 12월 3일 10:20", "거래 후 잔액 111,111원",
  "사용처 다른표기",
].join("\n");
r = await call("POST", "/api/shortcut/expense",
  { body: { text: tossDetailNoCashback }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜서점상세'").get();
check("토스 상세 캐시백 없음·신용카드", r.data.created === 1 && !!exp &&
  exp.method === "신용카드" && exp.prime === 0, JSON.stringify(exp));

// 기존 행(승인 문자 등)과 매칭되면 종류·캐시백만 채우고, 잠긴 적립은 유지
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '가짜마트상세', '2026-12-20T11:30', 5000, 5000, '기타', '신용카드', '지출', '2026-12', '자동입력')`).run();
const tossDetailExisting = [
  "상세 내역 숨기기", "가짜마트상세", "-5,000원",
  "결제방법 체크카드 국내", "결제일시 2026년 12월 20일 11:30",
  "캐시백 100원", "사용처 다른표기",
].join("\n");
r = await call("POST", "/api/shortcut/expense",
  { body: { text: tossDetailExisting }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜마트상세'").get();
check("토스 상세 기존 행 종류·캐시백 반영", r.data.created === 0 &&
  r.data.duplicate === 1 && exp.method === "계좌이체" && exp.prime === 100,
  JSON.stringify(exp));
r = await call("PATCH", `/api/expenses/${exp.id}`, { headers: session, body: { prime: 50 } });
check("적립 수동 수정(잠금)", r.status === 200, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense",
  { body: { text: tossDetailExisting }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜마트상세'").get();
check("잠긴 적립은 상세 재전송으로 안 덮음", r.data.duplicate === 1 && exp.prime === 50,
  JSON.stringify(exp));

// 결제방법을 알아볼 수 없으면 기록하지 않는다 (안전 모드)
const detailCountBefore = sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c;
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "상세 내역 숨기기", "가짜불명", "-1,000원",
  "결제방법 알수없음", "결제일시 2026년 12월 20일 12:00",
].join("\n") } });
check("토스 상세 결제방법 불명 422·미기록", r.status === 422 &&
  r.data.format === "toss-detail" &&
  sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c === detailCountBefore,
  JSON.stringify(r.data));


// OCR 열 순서: 라벨 전부 먼저, 값 전부 뒤 (합성 텍스트)
const tossDetailColumn = [
  "상세 내역 숨기기", "가짜열순서", "-9,900원",
  "카테고리 설정 메모 지출 합계에 포함 결제수단 결제방법 결제일시 거래 후 잔액 캐시백 사용처",
  "다른분류 메모를 남겨보세요 가짜뱅크 체크카드 체크카드 국내",
  "2026년 12월 20일 13:40 888,888원 222원 전혀다른이름 더치페이 하기",
].join("\n");
r = await call("POST", "/api/shortcut/expense",
  { body: { text: tossDetailColumn }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜열순서'").get();
check("토스 상세 열 순서(라벨→값 분리) 기록", r.status === 200 &&
  r.data.created === 1 && !!exp && exp.amount === 9900 &&
  exp.method === "계좌이체" && exp.prime === 222 &&
  exp.paid_at === "2026-12-20T13:40", JSON.stringify(r.data) + JSON.stringify(exp));

// OCR 값→라벨 순서 + 라벨·시간 띄어쓰기 (합성 텍스트)
const tossDetailReversed = [
  "상 세 내 역 숨기기", "가짜역순서", "-7,700원",
  "토스페이 국내 결 제 방 법",
  "2026 년 12 월 20 일 오후 2 : 05 결 제 일 시",
  "777,777원 거래 후 잔액", "111원 캐 시 백", "전혀다른이름 사용처",
].join("\n");
r = await call("POST", "/api/shortcut/expense",
  { body: { text: tossDetailReversed }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜역순서'").get();
check("토스 상세 값→라벨 순서·띄어쓰기 기록", r.status === 200 &&
  r.data.created === 1 && !!exp && exp.amount === 7700 &&
  exp.method === "토스페이" && exp.prime === 111 &&
  exp.paid_at === "2026-12-20T14:05", JSON.stringify(r.data) + JSON.stringify(exp));

// 토스카드 결제방법은 신용카드로 뭉개지 않고 토스카드 종류로 기록한다.
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "상세 내역 숨기기", "가짜토스카드", "-6,600원",
  "결제방법 토스카드 국내", "결제일시 2026년 12월 20일 15:00",
].join("\n") } });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜토스카드'").get();
check("토스 상세 토스카드 종류 기록", r.status === 200 && r.data.created === 1 &&
  !!exp && exp.method === "토스카드", JSON.stringify(r.data) + JSON.stringify(exp));

// 결제수단이 토스뱅크 체크카드면 결제방법 체크카드여도 토스카드로 기록하고,
// 같은 건 재전송 시 기존 행 종류도 토스카드로 수정한다 (잠기지 않은 경우).
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '가짜토스뱅크체크', '2026-12-20T16:00', 4400, 4400, '기타', '계좌이체', '지출', '2026-12', '사진입력')`).run();
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "상세 내역 숨기기", "가짜토스뱅크체크", "-4,400원",
  "결제수단 토스뱅크 체크카드", "결제방법 체크카드 국내",
  "결제일시 2026년 12월 20일 16:00",
].join("\n") } });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜토스뱅크체크'").get();
check("토스뱅크 체크카드 기존 행 토스카드로 수정", r.status === 200 &&
  r.data.created === 0 && r.data.duplicate === 1 &&
  !!exp && exp.method === "토스카드", JSON.stringify(r.data) + JSON.stringify(exp));

// 토스 송금 상세 내역: 유형(송금)·금액·카테고리·이체일시만 본다.
// 메모·입금처·출금처·최근 거래 합계는 무시하고 종류는 계좌이체다 (합성 텍스트).
const tossTransfer = [
  "상세 내역 숨기기", "송금", "-11,111원",
  "카테고리 설정 식비", "메모 메모를 남겨보세요", "지출 합계에 포함",
  "입금처 송금", "출금처 내 가짜은행 1234567890",
  "이체일시 2026년 12월 23일 11:43",
  "최근 3개월간 거래 내역 거래 횟수 7회 총 금액 -222,222원", "더치페이 하기",
].join("\n");
r = await call("POST", "/api/shortcut/expense", { body: { text: tossTransfer }, headers: auth3 });
check("토스 송금 상세 1건 기록", r.status === 200 && r.data.format === "toss-transfer" &&
  r.data.parsed === 1 && r.data.created === 1 && r.data.duplicate === 0,
  JSON.stringify(r.data));
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='송금' AND amount=11111").get();
check("토스 송금 행 내용(계좌이체·카테고리 식비·합계 무시)",
  !!exp && exp.actual === 11111 && exp.method === "계좌이체" &&
  exp.category === "식비" && exp.prime === 0 &&
  exp.paid_at === "2026-12-23T11:43" && exp.source === "사진입력",
  JSON.stringify(exp));
r = await call("POST", "/api/shortcut/expense", { body: { text: tossTransfer }, headers: auth3 });
check("토스 송금 재전송 중복", r.data.created === 0 && r.data.duplicate === 1,
  JSON.stringify(r.data));

// OCR 열 순서: 라벨 전부 먼저, 값 전부 뒤 (합성 텍스트)
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "상세 내역 숨기기", "송금", "-22,222원",
  "카테고리 설정 메모 지출 합계에 포함 입금처 출금처 이체일시",
  "교통 메모를 남겨보세요 송금 내 가짜은행 1234567890",
  "2026년 12월 23일 12:01", "최근 3개월간 거래 내역 총 금액 -333,333원",
].join("\n") } });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='송금' AND amount=22222").get();
check("토스 송금 열 순서 기록", r.status === 200 && r.data.created === 1 &&
  !!exp && exp.method === "계좌이체" && exp.category === "교통" &&
  exp.paid_at === "2026-12-23T12:01", JSON.stringify(r.data) + JSON.stringify(exp));

// 기존 행과 매칭되면 종류·카테고리만 맞추고, 일반명 송금이 구체적 이름을 덮지 않는다.
sqlite.prepare(`INSERT INTO expenses (user_id, name, paid_at, amount, actual, category, method, io, month, source)
  VALUES (1, '가짜식당송금', '2026-12-23T12:30', 33333, 33333, '기타', '신용카드', '지출', '2026-12', '자동입력')`).run();
const tossTransferExisting = [
  "상세 내역 숨기기", "송금", "-33,333원",
  "카테고리 설정 식비", "입금처 송금", "출금처 내 가짜은행 1234567890",
  "이체일시 2026년 12월 23일 12:30",
].join("\n");
r = await call("POST", "/api/shortcut/expense",
  { body: { text: tossTransferExisting }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜식당송금'").get();
check("토스 송금 기존 행 종류·카테고리 반영·이름 유지",
  r.data.created === 0 && r.data.duplicate === 1 && !!exp &&
  exp.method === "계좌이체" && exp.category === "식비",
  JSON.stringify(r.data) + JSON.stringify(exp));
r = await call("PATCH", `/api/expenses/${exp.id}`, { headers: session, body: { category: "교통" } });
check("카테고리 수동 수정(잠금)", r.status === 200, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/expense",
  { body: { text: tossTransferExisting }, headers: auth3 });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='가짜식당송금'").get();
check("잠긴 카테고리는 송금 재전송으로 안 덮음",
  r.data.duplicate === 1 && exp.category === "교통", JSON.stringify(exp));

// 사이트 유형 목록에 없는 카테고리는 기타로 기록한다.
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "상세 내역 숨기기", "송금", "-44,444원",
  "카테고리 설정 생활", "입금처 송금", "출금처 내 가짜은행 1234567890",
  "이체일시 2026년 12월 23일 13:00",
].join("\n") } });
exp = sqlite.prepare("SELECT * FROM expenses WHERE name='송금' AND amount=44444").get();
check("토스 송금 미지 카테고리 기타", r.status === 200 && r.data.created === 1 &&
  !!exp && exp.category === "기타" && exp.method === "계좌이체",
  JSON.stringify(r.data) + JSON.stringify(exp));

// 이체일시 값을 못 읽으면 기록하지 않는다 (안전 모드).
const transferCountBefore = sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c;
r = await call("POST", "/api/shortcut/expense", { headers: auth3, body: { text: [
  "상세 내역 숨기기", "송금", "-55,555원",
  "카테고리 설정 식비", "입금처 송금", "이체일시",
].join("\n") } });
check("토스 송금 이체일시 없음 422·미기록", r.status === 422 &&
  r.data.format === "toss-transfer" &&
  sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c === transferCountBefore,
  JSON.stringify(r.data));

finish();
