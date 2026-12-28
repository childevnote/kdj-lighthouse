// 모바일 하단 네비게이션 (상위 5그룹 ↔ 하위 탭 같은 줄 교체, 기록>묵상 묶음) 정적 검증
// 실행: node tests/mobile_nav.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const motion = readFileSync(new URL("../public/js/motion.js", import.meta.url), "utf8");

// 그룹핑 정의 (업무일지는 일정 하위, 기록에서 제외)
check("상위 그룹 5개 라벨", ["홈", "일정", "자산", "기록", "관리"]
  .every((l) => app.includes(`label: "${l}"`)));
check("일정 그룹 = 일정+운동+업무일지",
  app.includes('items: ["calendar", "workout", "worklog"]'));
check("자산 그룹 = 주식+자산+지출",
  app.includes('items: ["stocks", "assets", "expenses"]'));
check("기록 그룹 = 보고/묵상/CV/기타 (3단 없음)",
  app.includes('"briefing", "qt", "resume", "mail"')
  && !app.includes('id: "devotion"'));
check("관리 그룹 = 관리", app.includes('items: ["admin"]'));
check("주식 하위(리포트·거래내역)는 자산>주식 판정",
  app.includes('STOCK_GROUP.has(view) ? "stocks" : (MENU_ALIAS[view] || view)'));
check("그룹별 마지막 방문 메뉴 기억", app.includes("mobileLastView"));
check("화면 전환 시 모바일 네비 동기화", app.includes("syncMobileNav(view)"));

// 마크업: 하단 바 한 줄 컨테이너만 (위쪽 하위 행 없음)
check("모바일 네비 컨테이너 존재 (한 줄)",
  html.includes('id="mobile-nav"') && html.includes('id="mobile-mainnav"')
  && !html.includes("mobile-subnav"));

// CSS: PC 숨김, 모바일에서만 표시, 사이드바 메뉴는 모바일에서 숨김
check("PC에서 모바일 네비 숨김", /\.mobile-nav \{ display: none; \}/.test(css));
const mobileBlock = css.slice(css.indexOf("@media (max-width: 768px) {\n  .sidebar {"));
check("모바일에서 하단 네비 표시", mobileBlock.includes(".mobile-nav { display: flex;"));
check("모바일에서 기존 사이드바 메뉴 숨김", mobileBlock.includes(".sidebar .nav { display: none; }"));
check("메인 바 5개 균등 (flex: 1 1 0)", mobileBlock.includes("flex: 1 1 0"));
check("하위 모드는 같은 줄 교체 + 뒤로가기 고정",
  mobileBlock.includes(".mobile-mainnav.sub-mode")
  && mobileBlock.includes(".mobile-mainnav.sub-mode .mobile-back")
  && app.includes('class="mobile-back"'));
check("뒤로가기는 상위 전환이 아니라 무조건 홈 (2026-12-21)",
  app.includes('aria-label="홈으로"') && app.includes('goToView("home")')
  && !app.includes('mobileNavMode = sg ? gid : "top"'));
check("safe-area 반영", mobileBlock.includes("env(safe-area-inset-bottom)"));
check("활성 그룹 표시 스타일", mobileBlock.includes(".mobile-mainnav button.active"));
check("활성 하위 탭 표시 스타일", mobileBlock.includes(".mobile-mainnav.sub-mode .mobile-subtab.active"));

// 메뉴명 변경·통합 (자산/보고/묵상/CV/기타, 설교노트·프로젝트·메모 메뉴 없음)
const core = readFileSync(new URL("../public/js/core.js", import.meta.url), "utf8");
check("메뉴명 변경·통합", html.includes(">자산</button>") && html.includes(">보고</button>")
  && html.includes(">묵상</button>") && html.includes(">CV</button>") && html.includes(">기타</button>")
  && !html.includes('data-view="sermon"') && !html.includes('data-view="project"')
  && !html.includes('data-view="memo"') && html.includes('id="view-memo"')
  && core.includes('assets: "자산"') && core.includes('briefing: "보고"')
  && core.includes('qt: "묵상"') && core.includes('resume: "CV"') && core.includes('mail: "기타"')
  && core.includes('memo: "기타"') && core.includes('memo: "/memo"')
  && app.includes('memo: "mail"') && app.includes('renderMemo'));

// 슬라이딩 인디케이터 연동
check("모바일 메인 바 인디케이터 동기화", motion.includes(".mobile-mainnav"));
// 집합 교체 버벅임 방지: 위치 기억은 탭 집합별, 교체 즉시 동기화, 바 페이드 전환
check("인디케이터 위치 기억 탭 집합별 분리",
  motion.includes("container.dataset.slideKey")
  && app.includes("main.dataset.slideKey = mobileNavMode"));
check("교체 시 인디케이터 즉시 동기화 (60ms 공백 없음)",
  motion.includes("export function syncIndicatorNow")
  && app.includes("syncIndicatorNow(main)"));
check("집합 교체 방향성 페이드 전환",
  mobileBlock.includes(".mobile-mainnav.nav-swap-fwd")
  && mobileBlock.includes(".mobile-mainnav.nav-swap-back")
  && app.includes('mobileNavMode !== "top" && prevMode === "top"')
  && app.includes('fwd ? "nav-swap-fwd" : "nav-swap-back"'));

// 카드 배치 초기화 버튼 제거 + 모바일 데이터 새로고침 버튼
check("배치 초기화 버튼 없음, 모바일 새로고침 버튼 존재",
  !html.includes("layout-reset") && html.includes('id="data-refresh"')
  && html.includes("mobile-only") && app.includes('$("#data-refresh")')
  && app.includes("location.reload()") && !app.includes("enhanceLayout"));

finish();
