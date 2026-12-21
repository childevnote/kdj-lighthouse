// 낙관적 업데이트 전수 적용 정적 검증 (일정·지출·노트·자산)
// 실행: node tests/optimistic.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (f) => readFileSync(new URL("../public/js/views/" + f, import.meta.url), "utf8");
const cal = read("calendar.js");
const exp = read("expenses.js");
const notes = read("notes.js");
const assets = read("assets.js");

// 일정 추가/수정/삭제: 모달 먼저 닫고 화면 반영, 백그라운드 저장, 실패 롤백
check("일정: paintAllEventViews (달력·다가오는·칸반 동시)",
  cal.includes("function paintAllEventViews()") && cal.includes("calendarInstances"));
check("일정 추가 낙관적 (임시 id → 서버 id 교체)",
  cal.includes("insertEventLocal(temp)") && cal.includes("EVENT_COPIES.set(r.id"));
check("일정 수정 낙관적 + 롤백",
  cal.includes("mutateEventCopies(ev.id, { ...body") &&
  cal.includes("mutateEventCopies(ev.id, prev)"));
check("일정 삭제 낙관적 + 복원",
  cal.includes("removeEventLocal(ev.id)") && cal.includes("insertEventLocal(snapshot)"));
check("일정 저장 실패 알림", cal.includes('showAlert("일정 저장 실패: "') &&
  cal.includes('showAlert("일정 삭제 실패: "'));
check("드래그(날짜·칸반) 저장 silent",
  cal.includes('{ date: ev.date, end_date: ev.end_date }, { silent: true }') &&
  cal.includes('{ priority: newPri, focus: newFoc }, { silent: true }'));

// 지출: 캐시 배열 먼저 바꾸고 합계·남은 돈 즉시 재계산
check("지출 추가 낙관적", exp.includes("all.push(temp)") &&
  exp.indexOf("all.push(temp)") < exp.indexOf('apiWrite("/api/expenses", "POST"'));
check("지출 수정 낙관적 + 롤백", exp.includes("Object.assign(target, body)") &&
  exp.includes("Object.assign(target, prev)"));
check("지출 삭제 낙관적 + 복원", exp.includes("all.splice(idx, 1)") &&
  exp.includes("all.splice(idx, 0, removed)"));
check("예산 수정 낙관적 + 롤백", exp.includes("updateSettingsCache({ month_budget: Math.round(v) })") &&
  exp.includes("updateSettingsCache({ month_budget: prev })"));

// 노트: 상세=바로 편집 + 자동 저장, 삭제 즉시 목록
check("노트 자동 저장 (디바운스+상태 표시)",
  notes.includes("onChange: scheduleSave") && notes.includes("저장됨"));
check("노트 저장 실패 시 재시도 표시", notes.includes("저장 실패 · 다시 시도"));
check("노트 삭제 낙관적 + 실패 복원", notes.includes("st.listFresh = true") &&
  notes.includes('showAlert("문서 삭제 실패: "'));

// 자산: 계좌·처방·가정값·체크리스트
check("자산 계좌 낙관적 + 롤백", assets.includes("data.assets.push(temp)") &&
  assets.includes("Object.assign(a, prev)"));
check("자산 계좌 삭제 낙관적 + 복원", assets.includes("data.assets.splice(idx, 1)") &&
  assets.includes("data.assets.splice(idx, 0, removed)"));
check("처방·가정값 낙관적", assets.includes("s.asset_prescriptions = next;\n        paint();") &&
  assets.includes("Object.assign(s, body);\n        paint();"));
check("체크리스트 실패 롤백", assets.includes('showAlert("체크리스트 저장 실패: "'));

finish();
