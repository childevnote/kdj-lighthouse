// 단축어 혜택 OCR 반영: 가상 샘플 텍스트로 파싱·매칭·멱등·격리 검증
// 실행: node tests/shortcut_benefit.test.mjs
import { createHmac } from "node:crypto";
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

// 가상 지출 행 준비 (실제 데이터 아님)
const ins = sqlite.prepare(
  `INSERT INTO expenses (user_id, name, paid_at, amount, actual, card_discount, prime,
     category, method, io, month) VALUES (1, ?, ?, ?, ?, ?, ?, '기타', '신용카드', '지출', '2026-12')`);
ins.run("가상편의점", "2026-12-18T19:06", 6000, 6000, 0, 0);       // id 1
ins.run("가상식당", "2026-12-16T12:30", 13000, 13000, 0, 0);      // id 2
ins.run("가상카페", "2026-12-10T09:00", 5000, 5000, 999, 0);      // id 3 (기존 할인 큼)
ins.run("다른날가게", "2026-12-17T10:00", 7000, 7000, 0, 0);      // id 4
ins.run("GS25가상", "2026-12-19T08:00", 4000, 4000, 0, 0);        // id 5
ins.run("더가상(the gasang)", "2026-12-19T09:00", 9000, 9000, 0, 0); // id 6

let r = await call("POST", "/api/admin/shortcut-token", { body: {}, headers: session });
const token = r.data.token;
const auth = { authorization: `Bearer ${token}` };

// 인증 격리
const discountOcr = [
  "이번달 받은 혜택",
  "즉시 할인  결제일 할인",
  "2026.12.01~12.20",
  "총 받은 할인",
  "9,999원",
  "가상카드 요식/커피 토스페이 180원 >",
  "3% 할인",
  "2026.12.18거래 · 가상편의점 쌍문점",
  "가상카드 요식 페이스페이 17% 할인 2,200원 >",
  "2026.12.16 거래 · (주)가상식당",
  "가상카드 일반가맹점 100원 >",
  "1% 할인",
  "2026.12.10거래 · 가상카페",
  "가상카드 일반가맹점 70원 >",
  "1% 할인",
  "2026.12.15거래 · 없는가게",
].join("\n");
r = await call("POST", "/api/shortcut/benefit", { body: { text: discountOcr } });
check("토큰 없으면 401", r.status === 401);
r = await call("POST", "/api/shortcut/benefit", { body: { text: discountOcr }, headers: apiToken });
check("기존 API 토큰으로는 불가 401", r.status === 401);
r = await call("GET", "/api/shortcut/benefit", { headers: auth });
check("GET 불가", r.status === 401 || r.status === 404);

// 할인 탭 반영: 총합계 9,999는 항목 아님, 미매칭 1건, 행 신규 생성 없음
r = await call("POST", "/api/shortcut/benefit", { body: { text: discountOcr }, headers: auth });
check("할인 반영 개수", r.status === 200 && r.data.applied === 3 &&
  r.data.skipped === 0 && r.data.unmatched === 1, JSON.stringify(r.data));
check("응답에 값·가맹점 없음", !JSON.stringify(r.data).includes("가상") &&
  !JSON.stringify(r.data).includes("2200"));
let rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("행 수 유지 (미매칭 신규 생성 없음)", rows.length === 6);
check("부분 일치 매칭 할인 반영", rows[0].card_discount === 180, JSON.stringify(rows[0]));
check("(주) 제거 매칭 할인 반영", rows[1].card_discount === 2200);
check("기존 값보다 작아지는 덮어쓰기 금지", rows[2].card_discount === 999);

// 같은 화면 재전송 멱등
r = await call("POST", "/api/shortcut/benefit", { body: { text: discountOcr }, headers: auth });
check("재전송 전부 스킵", r.data.applied === 0 && r.data.skipped === 3 &&
  r.data.unmatched === 1, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("재전송 후 값 유지", rows[0].card_discount === 180 && rows[1].card_discount === 2200);

// 캐시백 탭: prime 반영 + 같은 행 구성요소 합산
const cashbackOcr = [
  "이번달 받은 혜택",
  "카드 캐시백  이벤트 캐시백",
  "2026.12.01~12.20",
  "총 받은 캐시백",
  "5,000원",
  "가상카드 페이스페이 결제 시, 5% 320원 >",
  "캐시백 (프로모션)",
  "2026.12.16거래 · 가상식당",
].join("\n");
r = await call("POST", "/api/shortcut/benefit", { body: { text: cashbackOcr }, headers: auth });
check("캐시백 반영", r.status === 200 && r.data.applied === 1, JSON.stringify(r.data));
rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("prime 반영, 할인 유지", rows[1].prime === 320 && rows[1].card_discount === 2200);

// 다른 구성요소(다른 금액·라벨) 추가 전송 시 합산
const primeOcr = [
  "가상포인트 캐시백 520원",
  "2026.12.16거래 · 가상식당",
].join("\n");
r = await call("POST", "/api/shortcut/benefit", { body: { text: primeOcr }, headers: auth });
rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("구성요소 합산", r.data.applied === 1 && rows[1].prime === 840, JSON.stringify(rows[1]));

// 토스식 순서 (가맹점 → 날짜 → 금액+적립)
const tossOcr = [
  "가상편의점",
  "2026.12.18 · 토스프라임",
  "+240원 적립",
].join("\n");
r = await call("POST", "/api/shortcut/benefit", {
  body: { text: tossOcr }, headers: auth,
});
rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("토스식 적립 반영", r.status === 200 && r.data.applied === 1 && rows[0].prime === 240,
  JSON.stringify(r.data));

// text/plain 원문·text 없는 본문은 받지 않는다 (JSON {text}만)
r = await call("POST", "/api/shortcut/benefit", {
  raw: tossOcr, headers: { ...auth, "content-type": "text/plain" },
});
check("혜택 text/plain 거부 422", r.status === 422, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/benefit", {
  body: { text: "", other: tossOcr }, headers: auth,
});
check("혜택 text 비면 다른 필드 수집 안 함 422", r.status === 422, JSON.stringify(r.data));

// 표기 변형 매칭: 지에스(GS)25 지점명 ↔ GS25, 괄호 병기 제거
const variantOcr = [
  "가상카드 토스페이 120원 >",
  "3% 할인",
  "2026.12.19거래 · 지에스(GS)25 가상로점",
  "가상카드 페이스페이 17% 할인 1,500원 >",
  "2026.12.19거래 · 더가상",
].join("\n");
r = await call("POST", "/api/shortcut/benefit", { body: { text: variantOcr }, headers: auth });
rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("한글 음차·괄호 병기·지점명 변형 매칭", r.status === 200 &&
  r.data.applied === 2 && rows[4].card_discount === 120 &&
  rows[5].card_discount === 1500, JSON.stringify(r.data));

// 항목 없음 422, 원문 미포함, 개수 진단만
r = await call("POST", "/api/shortcut/benefit", { body: { text: "그냥 잡담" }, headers: auth });
check("항목 없음 422", r.status === 422 && !JSON.stringify(r.data).includes("잡담") &&
  /benefit_parse_empty len=5/.test(r.data.detail || ""), JSON.stringify(r.data));

// 인증 실패 사유 코드 (값 미포함)
r = await call("POST", "/api/shortcut/benefit", { body: { text: "x" } });
check("헤더 없음 사유", r.status === 401 && r.data.detail === "shortcut_auth:no_header");
r = await call("POST", "/api/shortcut/benefit", {
  body: { text: "x" }, headers: { authorization: token },
});
check("Bearer 접두사 없음 사유", r.status === 401 &&
  r.data.detail === "shortcut_auth:bad_scheme" && !JSON.stringify(r.data).includes(token));
r = await call("POST", "/api/shortcut/benefit", {
  body: { text: "x" }, headers: { authorization: "Bearer wrong token" },
});
check("토큰 공백 사유", r.status === 401 &&
  r.data.detail === "shortcut_auth:token_has_space");

// 줄바꿈 없는 한 줄 OCR도 파싱
const oneLine = "가상카드 토스페이 90원 > 3% 할인 2026.12.19거래 · GS25가상";
r = await call("POST", "/api/shortcut/benefit", { body: { text: oneLine }, headers: auth });
rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("한 줄 OCR 반영", r.status === 200 && r.data.applied === 1 &&
  rows[4].card_discount === 210, JSON.stringify(r.data));

// text 키가 비고 다른 필드에 OCR이 실린 본문은 받지 않는다
const altKeyOcr = [
  "가상카드 일반가맹점 1% 할인 70원 >",
  "2026.12.19거래 · 더가상",
].join("\n");
r = await call("POST", "/api/shortcut/benefit", {
  body: { text: "", extracted: altKeyOcr }, headers: auth,
});
rows = sqlite.prepare("SELECT * FROM expenses ORDER BY id").all();
check("다른 필드 OCR 본문 거부", r.status === 422 &&
  rows[5].card_discount === 1500, JSON.stringify(r.data));

// 격리: 단축어 토큰으로 다른 API 불가 유지
r = await call("GET", "/api/expenses", { headers: auth });
check("단축어 토큰으로 지출 조회 불가 401", r.status === 401);
r = await call("POST", "/api/expenses", { body: { name: "x", amount: 1 }, headers: auth });
check("단축어 토큰으로 일반 지출 API 불가 401", r.status === 401);

// 변경 기록: 요약은 개수만, 행 단위 기록은 주체=단축어로 남는다
// (스냅샷은 다른 지출 수정과 같은 정책, 토큰은 어디에도 없음)
const hist = sqlite.prepare("SELECT actor, entity, summary, before_json, after_json FROM history").all();
check("기록에 토큰 없음", !JSON.stringify(hist).includes(token));
check("혜택 요약 기록 개수만", hist.some((h) => h.entity === "shortcut-benefit" &&
  /혜택 반영 \d+건/.test(h.summary || "") && !h.before_json && !h.after_json));
check("혜택 행 단위 기록 주체 단축어", hist.some((h) => h.actor === "단축어" &&
  h.entity === "expenses" && h.before_json && h.after_json));
const adminJs = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
check("변경 기록 주체 필터에 단축어", adminJs.includes("<option>단축어</option>"));

// 토스 포인트 내역 폼: 지출 엔드포인트로 보내도 프라임 적립 구성요소 합산 반영
ins.run("가상통로", "2026-12-19T12:14", 13000, 13000, 0, 0);
const beforeCount = sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c;
const tossPointOcr = [
  "포인트 내역", "12월 19일",
  "토스프라임 캐시백", "가상통로", "500원",
  "페이스페이 적립", "가상통로", "80원",
  "결제", "가상통로", "-3,000원",
  "쓸 때마다 돌려받기", "3원",
].join("\n");
r = await call("POST", "/api/shortcut/expense", { body: { text: tossPointOcr }, headers: auth });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상통로'").all();
check("토스 포인트 폼 구성요소 합산", r.status === 200 && r.data.format === "toss-point" &&
  r.data.applied === 2 && r.data.skipped >= 2 && rows.length === 1 && rows[0].prime === 580,
  JSON.stringify(r.data));
check("결제 항목 지출 기록 안 만듦",
  sqlite.prepare("SELECT COUNT(*) c FROM expenses").get().c === beforeCount);
r = await call("POST", "/api/shortcut/expense", { body: { text: tossPointOcr }, headers: auth });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상통로'").all();
check("토스 포인트 재전송 중복 방지", r.data.applied === 0 && rows[0].prime === 580,
  JSON.stringify(r.data));

// 혜택 엔드포인트로 보내도 같은 폼 인식
ins.run("가상분식", "2026-12-18T18:00", 9000, 9000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 18일", "토스프라임 캐시백", "가상분식", "360원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상분식'").all();
check("혜택 엔드포인트 토스 포인트 폼", r.status === 200 && r.data.applied === 1 &&
  rows[0].prime === 360, JSON.stringify(r.data));


// 실제 OCR 순서 변형: 날짜가 "12월 / 항목 / 금액 / 19일 / 가맹점"으로 끼어 읽힘
ins.run("가상김밥", "2026-12-19T18:25", 20000, 20000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "전체",
  "12월", "쓸 때마다 돌려받기", "1원", "20일",
  "쓸 때마다 돌려받기", "3원",
  "12월", "토스프라임 캐시백", "700원", "19일", "가상김밥",
  "페이스페이 적립", "90원", "가상김밥",
  "결제", "-2,000원", "가상김밥",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상김밥'").all();
check("날짜 끼어 읽힌 OCR 순서 반영", r.status === 200 && r.data.applied === 2 &&
  rows[0].prime === 790, JSON.stringify(r.data));

// 금액이 가맹점보다 먼저 오는 순서 + 날짜 그룹 전환
ins.run("가상떡볶이", "2026-12-18T12:00", 8000, 8000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일", "토스프라임 캐시백", "가상김밥", "10원",
  "12월", "페이스페이 적립", "40원", "18일", "가상떡볶이",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상떡볶이'").all();
check("날짜 그룹 전환 끼어읽기 반영", r.status === 200 && r.data.applied === 2 &&
  rows[0].prime === 40, JSON.stringify(r.data));

// 미매칭 사유 구분: 같은 날 행 없음 vs 가맹점 불일치
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일", "토스프라임 캐시백", "없는가게", "100원",
  "12월 5일", "토스프라임 캐시백", "가상김밥", "100원",
].join("\n") } });
check("미매칭 사유 구분", r.status === 200 && r.data.unmatched === 2 &&
  r.data.unmatched_reasons?.merchant_mismatch === 1 &&
  r.data.unmatched_reasons?.no_row_same_day === 1, JSON.stringify(r.data));

// 폼 인식됐으나 전부 제외(쓸 때마다)면 422가 아닌 진단 응답
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월", "쓸 때마다 돌려받기", "2원", "20일",
].join("\n") } });
check("전부 제외 폼 진단 응답", r.status === 200 && r.data.format === "toss-point" &&
  r.data.applied === 0 && r.data.skipped_reasons?.unattributable === 1,
  JSON.stringify(r.data));

// 금액 열이 뒤에 몰려 읽힌 OCR 순서 + 지출 행 이름 부가 표기 매칭
ins.run("가상국밥 | 내 포인트 사용", "2026-12-19T18:25", 27000, 27000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "전체", "12월", "20일",
  "쓸 때마다 돌려받기", "쓸 때마다 돌려받기",
  "12월", "19일",
  "토스프라임 캐시백", "가상국밥",
  "페이스페이 적립", "가상국밥",
  "결제", "가상국밥",
  "1원", "3원", "1,000원", "80원", "-3,000원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name LIKE '가상국밥%'").all();
check("금액 열 몰림 OCR + 부가 표기 이름 매칭", r.status === 200 &&
  r.data.applied === 2 && rows.length === 1 && rows[0].prime === 1080,
  JSON.stringify(r.data));

// 가맹점이 제목보다 먼저 읽힌 순서
ins.run("가상냉면", "2026-12-19T12:00", 11000, 11000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일", "가상냉면", "토스프라임 캐시백", "440원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상냉면'").all();
check("가맹점 선행 OCR 순서 반영", r.status === 200 && r.data.applied === 1 &&
  rows[0].prime === 440, JSON.stringify(r.data));

// 혜택 날짜가 결제 다음 날이어도 핵심 이름 유일 일치면 ±1일 매칭
ins.run("가상죽집", "2026-12-18T20:00", 9000, 9000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일", "토스프라임 캐시백", "가상죽집", "360원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상죽집'").all();
check("날짜 ±1일 유일 매칭 반영", r.status === 200 && r.data.applied === 1 &&
  r.data.date_fallback === 1 && rows[0].prime === 360, JSON.stringify(r.data));


// 원이 OCR에서 빠진 금액: 천단위 콤마 금액 + 구간 안 맨숫자 금액
ins.run("가상순대", "2026-12-19T18:25", 27000, 27000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "전체", "12월", "쓸 때마다 돌려받기", "1원", "20일",
  "쓸 때마다 돌려받기", "3원",
  "12월", "토스프라임 캐시백", "1, 097", "19일", "가상순대",
  "페이스페이 적립", "84", "가상순대",
  "결제", "-3,000원", "가상순대",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상순대'").all();
check("원 빠진 금액 인식 반영", r.status === 200 && r.data.applied === 2 &&
  rows[0].prime === 1181, JSON.stringify(r.data));
check("진단 패턴에 값·가맹점 없음", typeof r.data.diag?.pattern === "string" &&
  !/[가-힣0-9]/.test(r.data.diag.pattern) &&
  r.data.diag.titles === 5, JSON.stringify(r.data.diag));

// 수동으로 혜택을 0으로 되돌린 뒤 같은 사진 재전송하면 원장 합계로 복원
sqlite.prepare("UPDATE expenses SET prime = 0 WHERE name = '가상냉면'").run();
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일", "가상냉면", "토스프라임 캐시백", "440원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상냉면'").all();
check("수동 0 후 재전송 복원", r.status === 200 && r.data.applied === 1 &&
  rows[0].prime === 440, JSON.stringify(r.data));

// 수동으로 원장 합계보다 올린 값은 재전송해도 내리지 않는다
sqlite.prepare("UPDATE expenses SET prime = 900 WHERE name = '가상냉면'").run();
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일", "가상냉면", "토스프라임 캐시백", "440원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상냉면'").all();
check("수동 상향 값 재전송 유지", r.status === 200 && r.data.applied === 0 &&
  r.data.skipped === 1 && rows[0].prime === 900, JSON.stringify(r.data));


// 이중 합산 방지: 포인트 폼으로 반영한 구성요소가 혜택 화면 폼(구성요소
// 미상)으로 다시 들어와도 같은 행·같은 금액이면 한 번만 합산한다
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "가상카드 캐시백 500원 >",
  "캐시백",
  "2026.12.19거래 · 가상통로",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상통로'").all();
check("폼이 달라도 같은 구성요소 이중 합산 없음", r.status === 200 &&
  rows[0].prime === 580, JSON.stringify({ data: r.data, prime: rows[0].prime }));

// 날짜가 하루 어긋나 해시가 달라도 같은 행·같은 구성요소는 한 번만
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일", "토스프라임 캐시백", "가상분식", "360원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상분식'").all();
check("날짜 어긋난 재전송 이중 합산 없음", r.status === 200 &&
  rows[0].prime === 360, JSON.stringify({ data: r.data, prime: rows[0].prime }));

// 서로 다른 구성요소가 같은 금액이면 둘 다 합산한다
ins.run("가상호프", "2026-12-19T20:00", 30000, 30000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일",
  "토스프라임 캐시백", "가상호프", "100원",
  "페이스페이 적립", "가상호프", "100원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상호프'").all();
check("다른 구성요소 같은 금액은 둘 다 합산", r.status === 200 &&
  r.data.applied === 2 && rows[0].prime === 200,
  JSON.stringify({ data: r.data, prime: rows[0].prime }));

// 기존 이중 기록 정리: 구 원장(구성요소 미상)에 같은 금액이 두 번 쌓이고
// 필드가 부풀려진 상태에서 같은 사진을 재전송하면 원장 합계로 바로잡힌다
ins.run("가상중복", "2026-12-19T18:25", 27000, 27000, 0, 1490);
const dupRow = sqlite.prepare("SELECT id FROM expenses WHERE name = '가상중복'").get();
const insLine = sqlite.prepare(
  `INSERT INTO shortcut_benefit_lines
     (user_id, line_hash, expense_id, kind, amount, created_at)
   VALUES (1, ?, ?, 'prime', ?, ?)`);
insLine.run("legacy-a", dupRow.id, 700, "2026-12-20T00:00:00Z");
insLine.run("legacy-b", dupRow.id, 700, "2026-12-20T01:00:00Z");
insLine.run("legacy-c", dupRow.id, 90, "2026-12-20T00:00:00Z");
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 19일",
  "토스프라임 캐시백", "가상중복", "700원",
  "페이스페이 적립", "가상중복", "90원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상중복'").all();
const lineCount = sqlite.prepare(
  "SELECT COUNT(*) c FROM shortcut_benefit_lines WHERE expense_id = ?"
).get(dupRow.id).c;
check("기존 이중 기록 재전송 시 정리·재계산", r.status === 200 &&
  rows[0].prime === 790 && lineCount === 2,
  JSON.stringify({ data: r.data, prime: rows[0].prime, lineCount }));

// 별칭 매칭: 수동 변경 전 이름(A)으로 온 혜택이 현재 이름(B) 행에 반영
sqlite.prepare(`INSERT INTO expenses (user_id, name, name_locked, name_aliases, paid_at, amount, actual, card_discount, prime, category, method, io, month)
  VALUES (1, '바꾼이름가게', 1, ?, '2026-12-14T12:00', 9000, 9000, 0, 0, '기타', '신용카드', '지출', '2026-12')`)
  .run(JSON.stringify(["원래이름가게"]));
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "12월 14일", "토스프라임 캐시백", "원래이름가게", "360원",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '바꾼이름가게'").all();
check("별칭(A)으로 혜택 매칭", r.status === 200 && r.data.applied === 1 && rows[0].prime === 360,
  JSON.stringify({ data: r.data, prime: rows[0]?.prime }));

// 수동 수정 혜택 잠금: 혜택 반영 후 수동으로 바꾼 값은 재전송해도 안 바뀜
ins.run("가상잠금가게", "2026-12-13T12:00", 10000, 10000, 0, 0);
const lockBenefitText = ["12월 13일", "토스프라임 캐시백", "가상잠금가게", "400원"].join("\n");
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: lockBenefitText } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상잠금가게'").all();
check("잠금 전 혜택 반영", r.status === 200 && rows[0].prime === 400, JSON.stringify(rows[0]));
r = await call("PATCH", `/api/expenses/${rows[0].id}`, { headers: session, body: { prime: 123 } });
check("혜택 수동 수정", r.status === 200, JSON.stringify(r.data));
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: lockBenefitText } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상잠금가게'").all();
check("잠긴 혜택 재전송 복원 안 함", r.status === 200 && r.data.applied === 0 &&
  rows[0].prime === 123, JSON.stringify({ data: r.data, prime: rows[0].prime }));


// 혜택 종류 3종 혼합 화면: 캐시백+적립은 적립 란 합산, 할인은 할인 란
ins.run("가상혼합가게", "2026-12-12T12:00", 20000, 20000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "이번달 받은 혜택",
  "총 받은 혜택 9,999원",
  "가상카드 페이스페이 결제 시, 5% 캐시백 (프로모션) 300원 >",
  "2026.12.12거래 · 가상혼합가게",
  "가상카드 페이스페이 17% 할인 1,000원 >",
  "2026.12.12거래 · 가상혼합가게",
  "가상포인트 적립 50원",
  "2026.12.12거래 · 가상혼합가게",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상혼합가게'").all();
check("캐시백+적립은 적립 란, 할인은 할인 란", r.status === 200 &&
  r.data.applied === 3 && rows[0].prime === 350 && rows[0].card_discount === 1000,
  JSON.stringify({ data: r.data, row: rows[0] }));

// 제목에 종류 단어가 둘 있으면 마지막 단어가 실제 종류
ins.run("가상제목가게", "2026-12-11T12:00", 20000, 20000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "할인 결제 시 캐시백 200원",
  "2026.12.11거래 · 가상제목가게",
  "캐시백 결제 시 할인 700원",
  "2026.12.11거래 · 가상제목가게",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상제목가게'").all();
check("제목 마지막 종류 단어로 분류", r.status === 200 && r.data.applied === 2 &&
  rows[0].prime === 200 && rows[0].card_discount === 700,
  JSON.stringify({ data: r.data, row: rows[0] }));

// 열 단위 OCR: 제목 몰림 → 금액 몰림 → 날짜 몰림도 순번대로 짝짓기
ins.run("가상열가게일", "2026-12-10T12:00", 20000, 20000, 0, 0);
ins.run("가상열가게이", "2026-12-10T13:00", 20000, 20000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "가상카드 페이스페이 결제 시, 5%",
  "캐시백 (프로모션)",
  "가상카드 일반가맹점 1% 할인",
  "400원 >", "600원 >",
  "2026.12.10거래 · 가상열가게일",
  "2026.12.10거래 · 가상열가게이",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name LIKE '가상열가게%' ORDER BY id").all();
check("열 단위 OCR 종류·금액·가맹점 짝짓기", r.status === 200 &&
  r.data.applied === 2 && rows[0].prime === 400 && rows[0].card_discount === 0 &&
  rows[1].card_discount === 600 && rows[1].prime === 0,
  JSON.stringify({ data: r.data, rows }));

// 가맹점명에 할인 단어가 있어도 라벨로 오인하지 않음
ins.run("가상할인마트", "2026-12-09T12:00", 20000, 20000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "가상카드 캐시백 150원 >",
  "2026.12.09거래 · 가상할인마트",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상할인마트'").all();
check("가맹점명 속 할인 단어 오인 없음", r.status === 200 &&
  r.data.applied === 1 && rows[0].prime === 150 && rows[0].card_discount === 0,
  JSON.stringify({ data: r.data, row: rows[0] }));

// 신한 혜택 화면 제목에 페이스페이 적립 표식이 있어도 포인트 폼으로
// 오인해 할인 항목을 버리지 않음
ins.run("가상폼가게", "2026-12-08T12:00", 20000, 20000, 0, 0);
r = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: [
  "페이스페이 적립 90원",
  "2026.12.08거래 · 가상폼가게",
  "가상카드 일반가맹점 1% 할인 110원 >",
  "2026.12.08거래 · 가상폼가게",
].join("\n") } });
rows = sqlite.prepare("SELECT * FROM expenses WHERE name = '가상폼가게'").all();
check("혜택 화면을 포인트 폼으로 오인 안 함", r.status === 200 &&
  r.data.applied === 2 && rows[0].prime === 90 && rows[0].card_discount === 110,
  JSON.stringify({ data: r.data, row: rows[0] }));

// 음수 취소 금액 제외 & lastTextLine 초기화 검증 (audit_fixes 병합)
{
  const negText = [
    "카드 캐시백",
    "가상취소상점",
    "2026.12.20 거래",
    "1% 결제 시 캐시백",
    "-500원",
  ].join("\n");
  const rNeg = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: negText } });
  check("혜택 OCR 음수 취소 금액 제외(양수 오인 차단)", rNeg.status === 422, JSON.stringify(rNeg.data));
  const resetText = [
    "카드 캐시백",
    "가상상점A",
    "2026.12.20 거래 · 혜택",
    "1% 결제 시 캐시백",
    "+300원",
    "2026.12.21 거래 · 혜택",
    "1% 결제 시 캐시백",
    "+400원",
  ].join("\n");
  const rReset = await call("POST", "/api/shortcut/benefit", { headers: auth, body: { text: resetText } });
  check("혜택 OCR lastTextLine 초기화(가맹점 재사용 차단)",
    rReset.status === 200 && rReset.data?.unmatched === 1, JSON.stringify(rReset.data));
}

finish();
