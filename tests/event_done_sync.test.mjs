// 홈 일정 완료 동기화 (오늘 카드·다가오는 일정·달력 칩·칸반) 정적 검증
// 실행: node tests/event_done_sync.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const cal = readFileSync(new URL("../public/js/views/calendar.js", import.meta.url), "utf8");
const home = readFileSync(new URL("../public/js/views/home.js", import.meta.url), "utf8");

// 다가오는 일정은 미완료만
check("다가오는 일정에서 완료 항목 제외",
  cal.includes(".filter((e) => evEnd(e) >= from && !e.done)"));

// 완료 토글 시 화면의 모든 사본 동기화
check("syncEventDone 존재", cal.includes("function syncEventDone(id, done)"));
check("모든 체크박스 동기화",
  cal.includes('document.querySelectorAll(`[data-check-id="${id}"]`)'));
check("오늘 카드·검색 결과·칸반 카드 동기화",
  cal.includes('.event-item[data-event-id="${id}"], .kb-card[data-kb="${id}"]'));
check("달력 칩 동기화 (done 클래스 + ✓)",
  cal.includes('.cal-chip[data-chip="${id}"]') && cal.includes('title.textContent.replace(/^✓ /, "")'));
check("칸반 캐시(kbEvents)도 갱신", cal.includes("kbEvents?.find((e) => e.id === id)"));
check("모든 객체 사본 갱신 (재렌더 시 되돌아감 방지)",
  cal.includes("EVENT_COPIES") && cal.includes("for (const copy of EVENT_COPIES.get(id) || [])"));

// 낙관적 업데이트: 서버 응답 전에 로컬 캐시로 다가오는 일정을 즉시 다시 그림
check("paintUpcomingLists가 홈·일정 목록 모두 갱신",
  cal.includes('document.querySelector("#home-upcoming")') && cal.includes('document.querySelector("#cal-upcoming")') && cal.includes("function paintUpcomingLists()"));
check("토글 즉시 반영 (PATCH 전에 동기화+목록+칸반)",
  cal.indexOf("syncEventDone(id, done);") < cal.indexOf('apiWrite(`/api/events/${id}`, "PATCH", { done }') &&
  cal.includes("paintUpcomingLists();") && cal.includes("paintKanban(board)"));
check("저장 실패 시 롤백 + 알림",
  cal.includes("syncEventDone(id, !done);") && cal.includes('showAlert("완료 저장 실패: " + friendlyErrorMessage(err))'));
check("저장 성공 후 서버 값으로 조용히 맞춤 (토글 경합 가드)",
  cal.includes("refreshUpcomingLists(seq)") && cal.includes("if (seq !== doneToggleSeq) return;"));
check("옛 단일 항목만 갱신하던 코드 제거",
  !cal.includes('box.closest(".event-item, .kb-card")'));

// 홈은 오늘 카드와 다가오는 일정을 같은 화면에 함께 렌더 (버그 재현 조건)
check("홈에 오늘 카드+다가오는 일정 동시 존재",
  home.includes('id="home-day"') && home.includes('id="home-upcoming"'));

// 홈 다가오는 일정 접기: 기본 4개, 펼치기 버튼, 일정 화면은 접지 않음
check("홈 다가오는 일정 기본 4개 접힘",
  cal.includes("const HOME_UPCOMING_SHOWN = 4") &&
  cal.includes("let homeUpcomingExpanded = false") &&
  cal.includes("upcoming.slice(0, HOME_UPCOMING_SHOWN)"));
check("펼치기/접기 버튼과 토글 핸들러",
  cal.includes("data-upcoming-fold") && cal.includes("homeUpcomingExpanded = !homeUpcomingExpanded"));
check("홈 진입 시 접힌 상태로 초기화",
  cal.includes("if (foldable) homeUpcomingExpanded = false") &&
  home.includes("upcomingHtml(14, { foldable: true })"));
check("일정 화면 다가오는 일정은 접지 않음",
  cal.includes("cal.innerHTML = upcomingListHtml();"));

finish();
