// 뒤로가기 히스토리 회귀 검증 (2026-12-20 목록↔상세 반복 버그)
// 실행: node tests/history_back.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const app = read("public/app.js");
const core = read("public/js/core.js");
const notes = read("public/js/views/notes.js");
const records = read("public/js/views/records.js");
const admin = read("public/js/views/admin.js");
const assets = read("public/js/views/assets.js");
const ui = read("public/js/ui.js");

// push는 navigate() 하나로만 (순번 idx 없는 항목이 섞이면 방향 판정 꼬임)
check("pushState는 app.js navigate 한 곳뿐",
  (app.match(/history\.pushState/g) || []).length === 1
  && !/history\.pushState/.test(core + notes + records + admin + assets + ui));
check("히스토리 항목에 순번 idx 부여", app.includes("history.pushState({ idx: histIdx }"));
check("같은 화면 중복 push 금지 (쿼리 유지)",
  app.includes('if (path === cur || (!path.includes("?") && path === location.pathname)) return;'));
check("관리 탭도 navigateTo 경유", admin.includes("navigateTo(`/admin?tab=${id}`)") && !admin.includes("pushState"));
check("자산 주식 링크는 화면 전환까지", assets.includes('goToTabView("stocks")'));

// popstate: 도착 지점 고정, stale 핸들러 버림, 취소 시 push 아닌 go 복원
check("popstate 도착 지점 이벤트 시점 고정", app.includes("const targetPath = location.pathname + location.search;"));
check("popstate stale 핸들러 버림", app.includes("if (seq !== popSeq) return;"));
check("가드 취소 시 history.go 복원 (중복 push 금지)",
  app.includes("popRestoring = true; history.go(-direction);"));
check("해시만 바뀐 이동은 화면 전환 아님", app.includes("if (targetPath === lastPath) return;"));
check("모달 열린 상태 뒤로가기는 모달부터 닫기",
  app.includes("if (closeTopModal())") && ui.includes("export function closeTopModal()"));

// show 순번을 가드 대기 전에 잡아 빠른 연속 이동 순서 보장
check("show 순번 가드 전 확보 + stale 이동 버림",
  app.indexOf("const seq = ++showSeq;") < app.indexOf("await checkLeaveGuard()")
  && app.includes("if (seq !== showSeq) return;"));
check("메뉴 상태 초기화는 prepare로 가드 후 실행",
  app.includes("opts.prepare?.();") && app.includes("show(view, { prepare:"));

// stale 비동기 렌더가 현재 화면·가드를 덮지 않음
check("노트 렌더 토큰 가드", notes.includes("st.renderSeq") && notes.includes("if (token !== st.renderSeq) return;"));
check("리포트 렌더 토큰 가드", records.includes("reportRenderSeq") && records.includes("if (token !== reportRenderSeq) return;"));
check("새 노트 저장 후 이동은 현재 화면일 때만",
  notes.includes('if (getCurrentView() === cfg.view) navigateTo(ROUTES[cfg.view] + "/" + r.id);'));

// 삭제·딥링크 상세에서 목록 복귀는 replace (뒤로가기가 옛 상세로 안 감)
check("노트 삭제/목록 복귀 replace",
  (notes.match(/navigateTo\(ROUTES\[cfg\.view\], \{ replace: true \}\)/g) || []).length === 2
  && !notes.includes("history.back()"));
check("리포트 목록 복귀 replace", records.includes('navigateTo("/reports", { replace: true })'));
check("navigateTo opts 전달", core.includes("routerBridge.navigate(path, opts)"));

// 모바일 하위 탭 뒤로가기 = 무조건 홈 (2026-12-21), PC는 기존 동작
check("하단 바 뒤로 버튼은 홈으로 이동",
  app.includes('aria-label="홈으로"') && app.includes('goToView("home")'));
check("기기 뒤로가기도 모바일 하위 탭이면 홈으로 replace",
  app.includes("const backToHome = direction < 0 && inMobileSubTab();")
  && app.includes('history.replaceState({ idx: histIdx }, "", "/");'));
check("모바일 판정은 768px 이하만 (PC 무영향)",
  app.includes('matchMedia("(max-width: 768px)").matches'));

finish();
