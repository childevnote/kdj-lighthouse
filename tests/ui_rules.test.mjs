// 공통 UI·레이아웃·회귀 규칙 통합 테스트 (기존 소형 UI 규칙 스위트 25개 병합)
// 실행: node tests/ui_rules.test.mjs
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";
import { api, expenseNet, invalidateExpenses, listCountHtml, loadExpensesMonth, pagerHtml, pnlDiffByDate, signedWon } from "../public/js/core.js";
import { donutChart } from "../public/js/ui.js";
import { filterChips, pageHead } from "../public/js/components.js";

const { check, finish } = createChecker();
const fileCache = new Map();
const readText = (relPath) => {
  const norm = relPath.startsWith("../") || relPath.startsWith("./") ? relPath : `../${relPath}`;
  if (!fileCache.has(norm)) {
    fileCache.set(norm, readFileSync(new URL(norm, import.meta.url), "utf8"));
  }
  return fileCache.get(norm);
};


// ---------- seg_indicator ----------
{
  // seg 인디케이터 위치 기록 분리 (모바일 겹침 회귀 방지)
  // id 없는 seg 여러 개가 className을 공유하면 위치 기록이 섞여
  // pill이 활성 버튼과 어긋난 채 서로의 자리로 미끄러지길 반복한다

  const motion = readText("../public/js/motion.js");
  const ui = readText("../public/js/ui.js");

  check("segTabs가 용도별 data-slide-key를 붙인다",
    ui.includes('data-slide-key="${esc(dataAttr)}"'));
  check("인디케이터 키가 className 단독이 아니다",
    motion.includes("container.id || container.dataset.slideKey") &&
    !motion.includes("(container.id || container.className)"));
  check("폰트 교체 후 인디케이터 재동기화",
    motion.includes("document.fonts?.ready"));
  check("컨테이너 크기 변화 시 인디케이터 재동기화",
    motion.includes("new ResizeObserver(() => syncAllIndicators())"));
}

// ---------- modal_sheet ----------
{
  // 모달 기존 디자인 유지 + 모바일만 중앙 그랩 바·헤더 아래 블러 페이드 검증

  const read = (p) => readText("../" + p);
  const ui = read("public/js/ui.js");
  const cal = read("public/js/views/calendar.js");
  const css = read("public/style.css");

  check("시트 드래그 닫기 없음", !ui.includes("attachSheetDrag") && !cal.includes("attachSheetDrag"));
  check("범용·정보·다이얼로그·일정 모달 헤더 구조 유지",
    (ui.match(/modalHeadHtml\(/g) || []).length >= 3 && cal.includes("modal-grab"));
  check("기존 모달 디자인 (모서리 12px·제목 왼쪽)",
    css.includes("border-radius: 12px") && css.includes(".modal-title { font-size: 17px") && !css.includes("border-radius: 20px"));
  check("그랩 바는 모바일에서만",
    css.includes(".modal-grab { display: none; }") &&
    /\.modal-grab\s*\{\s*display:\s*block/.test(css.slice(css.indexOf("@media (max-width: 768px)"))));
  check("모바일 헤더 블러·페이드",
    css.includes(".modal-head::after") && css.includes("backdrop-filter: blur(16px)"));
  check("배경 스크롤 잠금 유지", ui.includes("initScrollLock"));
}

// ---------- audit_fixes ----------
{
  // 2026-12-20 전수 점검 수정 회귀 테스트 (기존 죽은 ok() 카운터를 실제 check()로 전환)
  const read = (p) => readText(p);

  const cal = read("public/js/views/calendar.js");
  check("calendar tempId 보관", cal.includes("const tempId = temp.id"));
  check("calendar 치환 후 temp.id 조회 없음", !cal.includes('[data-check-id="${temp.id}"]'));

  const ui = read("public/js/ui.js");
  check("다이얼로그 IME Enter 가드", ui.includes("!e.isComposing"));
  check("다이얼로그 겹침 마감", ui.includes("dialogResolve?.(null)"));

  const home = read("public/js/views/home.js");
  check("뉴스 링크 스킴 검증", home.includes("safeNewsLink"));

  const settingsWorker = read("src/worker/domains/settings.js");
  const adminWorker = read("src/worker/domains/admin.js");
  check("settings 내부 키 차단", settingsWorker.includes("PROTECTED_SETTING_KEYS"));
  check("백업 실패 명시", adminWorker.includes("failed_tables"));

  const cron = read("scripts/news-cron/worker.js");
  check("news-cron 상수시간 키 비교",
    cron.includes("keyOk") && !cron.includes('headers.get("x-cron-key") === env.CRON_KEY'));
  check("news-cron 모델 화이트리스트", cron.includes("AI_MODELS.includes(model)"));

  const schema = read("schema.sql");
  for (const t of ["api_errors", "shortcut_tokens", "shortcut_benefit_lines", "news_items"]) {
    check(`schema.sql ${t}`, schema.includes(`CREATE TABLE IF NOT EXISTS ${t}`));
  }

  const sync = read("scripts/sync_registry.py");
  check("sync_registry 경로 화이트리스트", sync.includes("ALLOWED_ROOTS") && sync.includes("safe_target"));

  const gitignore = read(".gitignore");
  check(".gitignore wrangler.toml", gitignore.includes("wrangler.toml"));
}

// ---------- expense_net ----------
{
  // 행 실지출(혜택 차감 후) 산식과 화면 연결 검증

  const exp = readText("../public/js/views/expenses.js");
  const home = readText("../public/js/views/home.js");

  check("실지출 = 기준액 - 카드 할인 - 프라임 적립",
    expenseNet({ amount: 10000, actual: 10000, card_discount: 700, prime: 300 }) === 9000);
  check("택시 기준액 0이어도 혜택만큼 차감",
    expenseNet({ amount: 10000, actual: 0, card_discount: 700, prime: 300 }) === -1000);
  check("기준액이 비면 금액을 기준액으로 사용",
    expenseNet({ amount: 10000, actual: null, card_discount: 700, prime: 300 }) === 9000);
  check("혜택이 없으면 기준액 그대로",
    expenseNet({ amount: 10000, actual: 8000 }) === 8000);

  check("목록 행 실지출은 혜택 차감 후 값 표시",
    exp.includes('<td class="exp-field" data-label="실지출"><b>${won(expenseNet(e))}</b></td>'));
  check("누적도 같은 expenseNet 사용", exp.includes("cumNet += expenseNet(e)"));
  check("유형별·일별 집계도 같은 expenseNet 사용",
    exp.includes("+ net;") && exp.includes("daily[d - 1].value += net;"));
  check("유형별 도넛 중심값은 양수 조각 합계와 일치",
    exp.includes('centerValue: wonShort(catDonutTotal) + "원"'));
  check("도넛 상세 유형 기준도 expenseNet",
    exp.includes("const basis = (e) => (isCat ? expenseNet(e)"));
  check("추가·수정 폼에 실지출 입력칸 없음",
    !exp.includes("혜택 차감 전 실지출") && !exp.includes('id="ex-actual"'));
  check("실지출 자리(금액 옆)에 기록 출처 읽기 전용 표시",
    exp.includes('<span>금액 (원)</span>') &&
    exp.indexOf("<span>기록 출처</span>") > exp.indexOf("<span>금액 (원)</span>") &&
    exp.indexOf("<span>기록 출처</span>") < exp.indexOf("<span>할인 (원)</span>") &&
    exp.includes("readonly disabled"));
  check("메모 입력칸 최대 100자",
    exp.includes('<span>메모 (최대 100자)</span><input id="ex-memo" type="text" maxlength="100"'));
  const financeMath = readText("../public/js/domain/finance-math.js");
  check("홈 총실지출도 같은 expenseNet 사용",
    financeMath.includes("totalNet += expenseNet(e)") && home.includes("computeMonthBudgetStats("));
}

// ---------- scroll_lock ----------
{
  // 오버레이 배경 스크롤 잠금 회귀 체크

  const read = (p) => readText(p);
  const ui = read("../public/js/ui.js");
  const css = read("../public/style.css");
  const cal = read("../public/js/views/calendar.js");

  // 잠금 대상: 모든 오버레이 종류
  check("오버레이 셀렉터 (모달/피커/메뉴/검색)",
    [".modal-backdrop:not(.hidden)", ".csel-panel", ".slash-menu", ".search-results:not(.hidden)"]
      .every((s) => ui.includes(s)));
  check("일정 모달도 같은 backdrop 클래스 사용", cal.includes('wrap.className = "modal-backdrop hidden"'));

  // iOS 대응: position fixed + 위치 복원
  check("position:fixed 잠금 + top 음수 오프셋",
    ui.includes('b.position = "fixed"') && ui.includes("b.top = `-${scrollLockY}px`"));
  check("닫을 때 스크롤 위치 복원", ui.includes("window.scrollTo(0, y)"));
  check("스크롤바 너비 패딩 보정 (PC 레이아웃 흔들림 방지)",
    ui.includes("innerWidth - document.documentElement.clientWidth") && ui.includes("paddingRight"));

  // 중첩: 전부 닫힐 때만 해제 (열린 오버레이 존재 여부로 판정)
  check("중첩 해제 조건 (오버레이 없을 때만)",
    ui.includes("else if (!open && scrollLockY !== null)"));
  check("DOM 변화 감지 자동 동기화", ui.includes("new MutationObserver(syncScrollLock)"));
  check("전역 초기화에서 시작", ui.includes("initScrollLock();"));

  // CSS: 잠금 + 내부 오버스크롤 전파 차단
  check("body.scroll-locked CSS", css.includes("body.scroll-locked { overflow: hidden;"));
  check("오버레이 내부 overscroll contain",
    css.includes(".modal, .csel-panel, .slash-menu, .search-results, .detail-list") &&
    css.includes("overscroll-behavior: contain"));
}

// ---------- ios_input_zoom ----------
{
  // iOS 포커스 확대 방지 검증: 모바일 입력 요소 글자 16px 이상 (UI_RULES)

  const read = (p) => readText("../" + p);
  const css = read("public/style.css");

  // 마지막 모바일 블록(iOS 확대 방지)이 파일 끝에 있어 앞 규칙을 덮는지
  const zoomBlock = css.slice(css.lastIndexOf("iOS 포커스 확대 방지"));
  check("CSS: 모바일 입력 요소 일괄 16px 규칙",
    zoomBlock.includes('@media (max-width: 768px)') &&
    zoomBlock.includes('input:not([type="checkbox"]):not([type="radio"])') &&
    zoomBlock.includes('textarea, select, [contenteditable] { font-size: 16px; }'));
  check("CSS: 구체 선택자(필드 textarea·코드/수식 블록·작은 제목·탭 제목)도 16px",
    zoomBlock.includes(".field textarea, .blk-code-langsel,") &&
    zoomBlock.includes(".md-code.blk-editable, .md-code code, .blk-math-src,") &&
    zoomBlock.includes("h5.md-h, h6.md-h, .md-tab-title.blk-editable { font-size: 16px; }"));
  check("CSS: 편집기 본문(.md-body) 모바일 16px",
    zoomBlock.includes(".md-body { font-size: 16px; }"));
  check("viewport 확대 금지 속성으로 막지 않음",
    !/maximum-scale|user-scalable/.test(read("public/index.html")));
  check("UI_RULES에 iOS 확대 방지 규칙 명시",
    read("UI_RULES.md").includes("iOS Safari가 포커스 시 화면을 확대"));

  // 입력 중 하단 네비바 숨김
  const app = read("public/app.js");
  check("app.js: 포커스+visualViewport로 kb-open 토글",
    app.includes('classList.toggle("kb-open"') &&
    app.includes("visualViewport") &&
    app.includes('[contenteditable="true"]'));
  check("CSS: kb-open이면 모바일 하단 네비바 내림",
    css.includes("body.kb-open .sidebar { transform: translateY(110%); pointer-events: none; }"));
  check("UI_RULES에 입력 중 네비 숨김 규칙 명시",
    read("UI_RULES.md").includes("하단 네비바를 숨긴다"));
}

// ---------- tab_list_nav ----------
{
  // 탭·상세 이동 규칙 회귀 검증 (2026-12-20)
  // 탭 전환 = 항상 목록부터, 상세 「목록」 = 그 탭 목록으로 replace

  const read = (p) => readText("../" + p);
  const app = read("public/app.js");
  const core = read("public/js/core.js");
  const notes = read("public/js/views/notes.js");
  const records = read("public/js/views/records.js");
  const ui = read("public/js/ui.js");
  const assets = read("public/js/views/assets.js");
  const rules = read("UI_RULES.md");

  // 탭 전환 경로는 goToTabView 하나로, 상세 열기만 showView
  check("goToTab 브릿지 등록", core.includes("goToTabView") && app.includes("goToTab: goToView"));
  check("goToView가 대상 탭 상세를 목록으로 초기화",
    app.includes('st.mode = "list"; st.selectedId = null;')
    && app.includes('if (view === "stocks" || view === "reports")'));
  check("묵상/CV seg 토글은 goToTabView", notes.includes("goToTabView(NOTE_CONFIG[b.dataset.kindSwitch].view)"));
  check("주식 하위 탭은 goToTabView", ui.includes("goToTabView(b.dataset.stockTab)"));
  check("자산 주식 링크는 goToTabView", assets.includes('goToTabView("stocks")'));
  check("하단 네브·사이드바는 goToView",
    (app.match(/goToView\(/g) || []).length >= 5);
  check("상세 열기는 상태 세팅 후 showView 유지",
    notes.includes("await showView(NOTE_CONFIG[kind].view)"));

  // 상세 「목록」은 history.back이 아니라 그 탭 목록으로 replace
  check("노트 목록 버튼 history.back 금지", !notes.includes("history.back()"));
  check("리포트 목록 버튼 history.back 금지", !records.includes("history.back()"));
  check("노트 목록 복귀는 자기 탭 경로 replace",
    notes.includes("navigateTo(ROUTES[cfg.view], { replace: true });"));
  check("리포트 목록 복귀 replace",
    (records.match(/navigateTo\("\/reports", \{ replace: true \}\)/g) || []).length === 2);

  // 규칙 문서 명시
  check("UI_RULES 탭·상세 규칙", rules.includes("탭·상세 이동 규칙"));
}

// ---------- list_count ----------
{
  // 표 좌상단 총 개수 + 페이저 중앙 정렬


  // 총 개수 형식
  check("기본 총 개수", listCountHtml(628) === '<div class="list-count">총 <b>628</b>건</div>', listCountHtml(628));
  check("천 단위 구분", listCountHtml(12345).includes("<b>12,345</b>"));
  check("필터 기준 표시", listCountHtml(12, { label: "필터 결과" }).includes("필터 결과 총 <b>12</b>건"));
  check("검색 기준 표시", listCountHtml(3, { label: "검색 결과" }).includes("검색 결과 총 <b>3</b>건"));
  check("단위 교체(종목)", listCountHtml(10, { unit: "종목" }).includes("총 <b>10</b>종목"));
  check("0건 표시", listCountHtml(0).includes("총 <b>0</b>건"));
  check("라벨 이스케이프", !listCountHtml(1, { label: "<x>" }).includes("<x>"));

  // 페이저: "N/M페이지" 글자 없이 버튼만 중앙 정렬
  const pager = pagerHtml(2, 628);
  check("페이저 페이지 글자 없음", !pager.includes("페이지</span>") && !pager.includes("2/21"), pager);
  check("페이저 총 건수 중복 없음", !pager.includes("총 628건"));
  check("페이저 이전/다음", pager.includes("이전") && pager.includes("다음"));

  // 페이저 중앙 정렬 CSS (core.js에서 public/styles/components.css → public/style.css로 이관)
  const css = readText("../public/style.css");
  check("페이저 중앙 정렬", /\.pager\s*\{[^}]*justify-content:\s*center/.test(css));

  // 각 화면 표 좌상단 개수 적용
  for (const [file, min] of [
    ["records.js", 2], ["expenses.js", 1], ["notes.js", 1],
    ["calendar.js", 1], ["admin.js", 1], ["stocks.js", 1],
  ]) {
    const src = readText(`../public/js/views/${file}`);
    const uses = (src.match(/listCountHtml\(/g) || []).length;
    check(`${file} 총 개수 ${min}곳 이상`, uses >= min, `${uses}곳`);
  }
  const notes = readText("../public/js/views/notes.js");
  const routeState = readText("../public/js/route-state.js");
  check("전역 검색 총 개수", routeState.includes("검색 결과 총"));
}

// ---------- project_badge_filter_chips ----------
{
  // 프로젝트 그룹 filterChips + 필터 라디오 칩 통일 (행 뱃지 없음)

  const read = (p) => readText(p);
  const notes = read("../public/js/views/notes.js");
  const css = read("../public/style.css");

  // filterChips 컴포넌트: 둥근 칩 라디오 + 개수 + 선택 표시
  const html = filterChips(
    [{ id: "전체", label: "전체", count: 33 }, { id: "주일설교", label: "주일설교", count: 20 }],
    "주일설교", { name: "sermon-category", label: "설교 종류" });
  check("라디오 그룹", html.includes('role="radiogroup"') && html.includes('name="sermon-category"'));
  check("선택 칩 active+checked", html.includes('filter-chip active') && html.includes("checked"));
  check("개수 표시", html.includes("filter-chip-count") && html.includes(">33<") && html.includes(">20<"));
  check("라벨 이스케이프", !filterChips([{ id: "<x>", label: "<x>" }], "", { name: "n" }).includes("<x>"));

  // 칩 디자인: 둥근 칩, 선택 시 검정(primary) 배경+흰 글자
  check("둥근 칩", /\.filter-chip \{[^}]*border-radius: 999px/.test(css));
  check("선택 검정 배경", /\.filter-chip\.active \{[^}]*background: var\(--primary\)[^}]*color: var\(--primary-foreground\)/.test(css));

  // 설교만 칩, 업무·프로젝트는 종류 컬럼 선택 필터
  check("설교 필터 컴포넌트", notes.includes('name: "sermon-category"'));
  check("업무 종류 컬럼 필터", notes.includes("data-note-tag-filter")
    && notes.includes("selectedTags") && !notes.includes("data-worklog-tag"));
  check("옛 라디오/탭 잔재 없음", !notes.includes("note-radio") && !notes.includes("proj-tab")
    && !css.includes(".note-radio") && !css.includes(".proj-tab"));

  // 프로젝트: 그룹 칩 없이 종류 컬럼 + 컬럼 머리 선택 필터
  check("프로젝트 종류 컬럼 필터", notes.includes("data-note-group-filter")
    && notes.includes("note-col-kind") && !notes.includes('name: "project-group"'));
  check("옛 그룹 배지 클릭 없음", !notes.includes("data-group-badge") && !notes.includes("data-group-clear"));
  check("그룹 섹션 제목 없음", !notes.includes("note-section-title"));
}

// ---------- category_colors ----------
{
  // 일정 분류 색상: 교회=주황(데이트 분홍과 구분), 여행=보라(회사 파랑과 구분)
  // 구독(orange)·가족/마라톤/기록(purple)과 겹치지 않게 별도 명도 키 사용

  const cal = readText("../public/js/views/calendar.js");
  const core = readText("../public/js/core.js");
  const css = readText("../public/style.css");

  check("데이트 분홍 유지", cal.includes('"데이트": "pink"'));
  check("교회 주황(orange-deep)", cal.includes('"교회": "orange-deep"'));
  check("회사 파랑 유지", cal.includes('"회사": "blue"'));
  check("여행 보라(violet)", cal.includes('"여행": "violet"'));
  check("구독 기존 orange 유지", cal.includes('"구독": "orange"'));
  check("가족 purple 유지, 마라톤·기록은 구분 색상",
    cal.includes('"가족": "purple"') && cal.includes('"마라톤": "indigo"') && cal.includes('"기록": "lavender"'));
  check("할일·약속 색상 구분", cal.includes('"약속": "yellow"') && cal.includes('"할일": "amber"'));
  {
    const map = cal.match(/const CATEGORY_NOTION_COLOR = \{([\s\S]*?)\};/)[1];
    const pairs = [...map.matchAll(/"([^"]+)": "([a-z-]+)"/g)].map((m) => [m[1], m[2]]);
    const seen = new Map(); const dups = [];
    for (const [cat, color] of pairs) {
      if (seen.has(color)) dups.push(`${seen.get(color)}/${cat}:${color}`);
      seen.set(color, cat);
    }
    check("분류 색상 중복 없음 (" + pairs.length + "개)", dups.length === 0, dups.join(", "));
    for (const [, color] of pairs) {
      check(`tag-${color} 칩·뱃지·다크·FG 존재`,
        css.includes(`.cal-chip.tag-${color}`) && css.includes(`html.dark .cal-chip.tag-${color}`) &&
        core.includes(`${color}:`) || core.includes(`"${color}":`));
    }
  }
  check("도넛·바용 FG 색상 존재",
    core.includes('"orange-deep": "#e8590c"') && core.includes('violet: "#7c3aed"'));
  for (const cls of ["tag-orange-deep", "tag-violet"]) {
    check(`${cls} 칩·뱃지·다크 스타일 존재`,
      css.includes(`.cal-chip.${cls}`) && css.includes(`.${cls} `) &&
      css.includes(`html.dark .cal-chip.${cls}`) && css.includes(`html.dark .${cls}`));
  }
}

// ---------- expense_scroll_anchor ----------
{
  // 지출 수정 후 스크롤 위치 유지 정적 검증

  const exp = readText("../public/js/views/expenses.js");
  const rules = readText("../UI_RULES.md");

  // 목록 행 클릭 시 그 행의 화면상 위치를 앵커로 잡는다.
  check("행 클릭 시 앵커 행 전달", exp.includes("openExpenseEditor(item, row)"));
  check("행 top·스크롤 위치 캡처",
    exp.includes("top: row ? row.getBoundingClientRect().top : null") &&
    exp.includes("scrollY: effectiveScrollY()"));
  // 모달 스크롤 잠금 중에는 body top이 원래 위치다.
  check("잠금 중 원래 위치 읽기", exp.includes("parseFloat(document.body.style.top)"));
  check("잠금 중 복원 위치를 body top에 반영",
    exp.includes("document.body.style.top = `-${targetY}px`"));
  check("잠금 해제 후 window 스크롤 복원", exp.includes("window.scrollTo(0, targetY)"));

  // 스켈레톤 교체 중 문서 높이 유지로 스크롤 잘림 방지.
  check("렌더 중 기존 높이 유지",
    exp.includes("el.style.minHeight = `${el.offsetHeight}px`"));
  check("렌더 후 높이 유지 해제·앵커 복원",
    exp.includes('el.style.minHeight = "";\n    restoreExpenseScrollAnchor(scrollAnchor, el);'));

  // 결제일시 변경으로 순서·페이지가 바뀌어도 수정 행 페이지로 따라간다.
  check("수정 행 페이지 추적",
    exp.includes("expensePage = Math.floor(idx / PAGE_SIZE) + 1;"));

  // 낙관적 렌더 뒤 서버 재조회 렌더까지 앵커를 유지하고, 끝나면 정리한다.
  check("수정 저장 시 앵커 활성화",
    exp.includes("expenseScrollAnchor = isNew ? null : scrollAnchor;"));
  check("서버 재조회 후 앵커 정리",
    exp.includes("await renderExpensesAndSettleAnchor(scrollAnchor); // 서버 값으로 목록·통계 즉시 재조회"));
  check("삭제도 같은 앵커 사용",
    exp.includes("expenseScrollAnchor = scrollAnchor;\n      renderExpenses();"));
  // 수동 탐색(검색·월·페이지)에서는 앵커가 화면을 끌어당기지 않는다.
  check("수동 탐색 시 앵커 해제",
    (exp.match(/expenseScrollAnchor = null;/g) || []).length >= 4);

  check("UI 규칙 문서화", rules.includes("수정하던 행의 화면상 위치(스크롤)를 그대로 유지"));
}

// ---------- animation_compositor ----------
{
  // 애니메이션은 transform·opacity만 (120Hz, UI_RULES) 검증

  const css = readText("../public/style.css");
  const rules = readText("../UI_RULES.md");

  // transition에 레이아웃 속성이 없어야 한다
  const layoutProps = ["width", "height", "top", "left", "right", "bottom",
    "margin", "padding", "font-size", "max-height", "min-height"];
  const transitions = [...css.matchAll(/transition:\s*([^;}]+)/g)].map((m) => m[1]);
  const bad = transitions.filter((t) =>
    t.split(",").some((part) => layoutProps.includes(part.trim().split(/\s+/)[0])));
  check("transition에 레이아웃 속성 없음", bad.length === 0, bad.join(" | "));

  // @keyframes 안에도 레이아웃 속성이 없어야 한다
  const keyframes = [];
  for (const m of css.matchAll(/@keyframes[^{]+\{/g)) {
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    while (i < css.length && depth > 0) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
      i++;
    }
    keyframes.push(css.slice(start, i - 1));
  }
  const badKf = keyframes.filter((k) =>
    layoutProps.some((p) => new RegExp(`(^|[\\s{;])${p}\\s*:`).test(k)));
  check("@keyframes에 레이아웃 속성 없음", badKf.length === 0);

  // 진행바는 scaleX로 그린다
  for (const cls of [".budget-fill", ".quota-fill", ".weight-fill"]) {
    const rule = css.match(new RegExp(`\\${cls} \\{[^}]*transition: transform`));
    check(`${cls} transform 전환`, !!rule);
  }
  check("#write-progress scaleX", css.includes("#write-progress.on { transform: scaleX(.72)"));

  // 인라인 진행바가 width%가 아니라 scaleX를 쓴다
  for (const f of ["components.js", "views/expenses.js", "views/assets.js",
    "views/stocks.js", "views/admin.js"]) {
    const src = readText(`../public/js/${f}`);
    check(`${f} 진행바 scaleX`, src.includes("transform:scaleX(") &&
      !/fill[^"]*" style="width:/.test(src));
  }

  // pill 크기 변화는 FLIP scale, will-change 남용 없음
  const motion = readText("../public/js/motion.js");
  check("pill FLIP scale", motion.includes("scale(${prev.w / pos.w}"));
  check("will-change 없음", !css.includes("will-change") && !motion.includes("will-change"));

  // 규칙 문서
  check("UI_RULES 애니메이션 규칙", rules.includes("애니메이션은 transform·opacity만"));
}

// ---------- custom_select ----------
{
  // 커스텀 셀렉트 전 화면 적용 + 월 예산 DB 관리 회귀 체크

  const read = (p) => readText(p);
  const ui = read("../public/js/ui.js");
  const app = read("../public/app.js");
  const css = read("../public/style.css");
  const expenses = read("../public/js/views/expenses.js");
  const core = read("../public/js/core.js");

  // 커스텀 셀렉트: 전역 초기화 + 동적 추가 자동 적용
  check("initCustomSelects export", ui.includes("export function initCustomSelects"));
  check("app 초기화에서 호출", app.includes("initCustomSelects();"));
  check("동적 select 자동 적용 (MutationObserver)",
    ui.includes("MutationObserver") && ui.includes('querySelectorAll?.("select")'));
  check("원본 select 유지 (값/이벤트 호환)", ui.includes("csel-native") && ui.includes('dispatchEvent(new Event("change"'));
  check("키보드 ↑↓/엔터/Esc", ["ArrowDown", "ArrowUp", "Enter", "Escape"].every((k) => ui.includes(k)));
  check("프로그램 값 변경 라벨 동기화", ui.includes('["value", "selectedIndex"]'));
  check("셀렉트 CSS (버튼/패널/선택 상태)",
    [".csel-btn", ".csel-panel", ".csel-item.selected", ".csel.open .csel-chev"].every((c) => css.includes(c)));

  // 월 예산: 하드코딩 제거, DB settings 정본, 수정 UI
  check("예산 하드코딩 없음", !expenses.includes("DEFAULT_MONTH_BUDGET"));
  check("예산 settings에서 읽기", expenses.includes("settings.month_budget"));
  check("예산 수정 UI", expenses.includes("exp-budget-edit") && expenses.includes("/api/settings/month_budget"));
  check("예산 미설정 표시", expenses.includes("미설정"));

  // 커스텀 날짜/시간 피커
  check("시간/날짜 피커 교체", ui.includes("enhancePicker") &&
    ui.includes('input[type="time"]') && ui.includes('input[type="date"]') && ui.includes('input[type="datetime-local"]'));
  check("피커 오전/오후·5분 단위·직접 입력", ui.includes("오전") && ui.includes("mi += 5") && ui.includes("cpick-direct"));
  check("피커 CSS", [".cpick-panel", ".cpick-cell.selected", ".cpick-day.selected", ".cpick-seg"].every((c) => css.includes(c)));

  // 쓰기 로딩 표시
  check("apiWrite 로딩 표시 (진행 바+버튼+모달 dim)", core.includes("write-progress") && core.includes("btn-loading") && core.includes("modal-busy"));
  check("로딩 CSS", ["#write-progress", ".btn-loading", ".modal-busy"].every((c) => css.includes(c)));
}

// ---------- theme_moon ----------
{
  // 테마 시스템 추종 + 밤 달 위상·일몰 표시 검증

  const read = (p) => readText("../" + p);
  const app = read("public/app.js");
  const index = read("public/index.html");
  const admin = read("public/js/views/admin.js");
  const home = read("public/js/views/home.js");
  const worker = read("src/worker/domains/weather.js");
  const ui = read("public/js/ui.js");

  check("테마 기본 system + OS 변경 실시간 반영",
    app.includes('THEME_MODES = ["system", "light", "dark"]') &&
    app.includes('systemDarkMq.addEventListener') &&
    app.includes('kdj-theme-mode'));
  check("첫 페인트 테마: system이면 prefers-color-scheme",
    index.includes("kdj-theme-mode") && index.includes("prefers-color-scheme: dark"));
  check("관리 테마 카드 없음 + 검색창 왼쪽 토글 순환 유지", !admin.includes('id="theme-mode"') && app.includes("toggleTheme") && app.includes("#theme-toggle"));
  check("워커 날씨 is_day·sunrise·sunset (Open-Meteo+wttr)",
    worker.includes("is_day") && worker.includes("sunrise,sunset") && worker.includes("wttrTime"));
  check("홈 날씨 밤 달 + 일몰 + 위상 이름 작게 표시",
    home.includes("{ night }") && home.includes("일몰 ${sunset}") &&
    home.includes("moonPhaseName()") && home.includes("weather-moon-name"));
  check("달 아이콘은 해·구름과 같은 선 스타일 (채움·금색 없음)",
    !ui.includes("#e8b93e") && ui.includes("밝은 부분의 윤곽만"));

  // 달 위상 계산 단위 검증 (ui.js에서 함수만 추출해 평가)
  const fnSrc = ui.slice(ui.indexOf("export function moonPhase"), ui.indexOf("// 위상 모양 SVG"))
    .replace("export function", "function");
  const moonPhase = new Function(fnSrc + "; return moonPhase;")();
  const knownNew = moonPhase(new Date(Date.UTC(2000, 0, 6, 18, 14)));
  check("기준일 삭", knownNew.illum < 0.01 && !("name" in knownNew));
  const full = moonPhase(new Date(Date.UTC(2000, 0, 21, 4, 40)));
  check("보름", full.illum > 0.99);
  const firstQ = moonPhase(new Date(Date.UTC(2000, 0, 14, 0, 0)));
  check("상현 부근", firstQ.phase > 0.22 && firstQ.phase < 0.28);

  const indexHtml = readText("../public/index.html");
  check("테마 버튼 검색창 왼쪽·사이드바에 없음",
    indexHtml.indexOf('id="theme-toggle"') > indexHtml.indexOf('class="topbar"')
    && indexHtml.indexOf('id="theme-toggle"') < indexHtml.indexOf('class="search-wrap"')
    && !indexHtml.includes('id="theme-toggle-m"'));
}

// ---------- rules_consistency ----------
{
  // 규칙 충돌 정리(2026-12-22) 회귀 검증: 자체 편집기·달 이름·아이콘 워커 내장

  const read = (p) => readText(`../${p}`);
  const rules = read("UI_RULES.md");
  const css = read("public/style.css");
  const routes = JSON.parse(read("public/_routes.json"));

  check("Tiptap 잔존 파일 없음",
    !existsSync("../public/vendor/tiptap.js") &&
    !existsSync("../public/js/tiptap-convert.js") &&
    !existsSync("../editor-src"));
  check("BlockNote CSS 잔존 없음", !css.includes("blocknote-host"));
  check("UI_RULES 자체 편집기 현행", rules.includes("노트 편집기는 자체 편집기") && !rules.includes("노트 편집기는 BlockNote"));
  check("달 위상 이름 표시 유지", rules.includes("위상 이름은 아이콘 옆에 작게 표시한다"));
  check("아이콘 워커 내장 현행", rules.includes("워커에 base64로 내장해 직접 서빙") &&
    !(routes.exclude || []).some((p) => /favicon|apple-touch|icon-|logo/.test(p)));
  const workoutSrc = read("public/js/views/workout.js") + "\n" + read("public/js/workout/analytics.js");
  const assetsSrc = read("public/js/views/assets.js");
  const adminSrc = read("public/js/views/admin.js");
  check("기간 표기 하루·한달·6개월·1년 통일",
    rules.includes("기간 선택 seg의 표기는 전 화면에서 조회 기간으로 통일한다: 하루·한달·6개월·1년")
    && workoutSrc.includes('label: "하루"') && workoutSrc.includes('label: "한달"')
    && assetsSrc.includes('[0, "하루"], [1, "한달"], [6, "6개월"], [12, "1년"]')
    && adminSrc.includes('data-range="30d">한달</button>')
    && !workoutSrc.includes('label: "날짜별"') && !assetsSrc.includes('"1달"'));
  check("종목 카드 디자인(루틴 헤더·자극 막대·열 토글)", workoutSrc.includes("workout-ex-target")
    && workoutSrc.includes("오늘의 루틴") && workoutSrc.includes("workout-muscle-bar")
    && css.includes(".workout-exercises.cols-4")
    && rules.includes("모바일에서는 열 보기 토글을 표시하지 않는다")
    && css.includes(".workout-cols-toggle { display: none; }"));

}

// ---------- sidebar_collapse ----------
{
  // PC 사이드바 접기/펴기: 버튼·경계 드래그·상태 유지·모바일 무영향

  const html = readText("public/index.html");
  const css = readText("public/style.css");
  const app = readText("public/app.js");

  check("접기 버튼 존재", html.includes('id="sidebar-toggle"'));
  check("드래그 핸들 존재", html.includes('id="sidebar-resizer"'));
  check("첫 페인트 전 접힌 상태 복원",
    html.includes('localStorage.getItem("kdj-sidebar-collapsed")') &&
    html.includes('classList.add("sidebar-collapsed")'));
  check("접힌 너비 64px (아이콘만)",
    css.includes("html.sidebar-collapsed { --sidebar-w: 64px; }"));
  check("접힘 스타일은 PC 미디어쿼리 안",
    css.indexOf("@media (min-width: 769px)") < css.indexOf("html.sidebar-collapsed { --sidebar-w:"));
  check("접힘 시 라벨·번호 숨김",
    css.includes("html.sidebar-collapsed .nav-label") &&
    css.includes("html.sidebar-collapsed .nav-num") &&
    css.includes("html.sidebar-collapsed .brand-name"));
  check("접힘 시 그룹 라벨 자리 유지 (아이콘 위치 불변)",
    css.includes("html.sidebar-collapsed .nav-label { visibility: hidden;"));
  check("핸들 기본 숨김 (모바일 무영향)",
    css.includes(".sidebar-resizer { display: none; }"));
  check("버튼 토글 + 상태 저장",
    app.includes("initSidebarCollapse") &&
    app.includes('localStorage.setItem("kdj-sidebar-collapsed"'));
  check("경계 드래그 + 스냅",
    app.includes('resizer.addEventListener("pointerdown"') &&
    app.includes("setPointerCapture") &&
    app.includes("ev.clientX < 140"));
  check("모바일 너비에서 드래그 무시", app.includes("window.innerWidth <= 768"));
  check("접힌 메뉴 aria-label 부여", app.includes('b.setAttribute("aria-label", label)'));
}

// ---------- donut_detail ----------
{
  // 지출 도넛 클릭 상세 팝업 정적 검증

  const ui = readText("../public/js/ui.js");
  const exp = readText("../public/js/views/expenses.js");
  const css = readText("../public/style.css");

  // 도넛 조각·범례 클릭 식별 속성
  check("donutChart clickKey 옵션", ui.includes("clickKey"));
  check("조각/범례 data-donut-click·label", ui.includes("data-donut-click") && ui.includes("data-donut-label"));
  check("범례 키보드 접근(role/tabindex)", ui.includes('role="button" tabindex="0"'));

  // 정보 팝업 모달: 딤 배경, 바깥 클릭/ESC, 닫기는 ✕ 하나만
  check("openInfoModal 존재", ui.includes("export function openInfoModal"));
  check("info-modal 딤 배경 재사용", ui.includes('wrap.className = "modal-backdrop hidden"'));
  check("바깥 클릭 닫기", ui.includes("if (e.target === wrap) closeInfoModal()"));
  check("ESC 닫기", ui.includes('e.key === "Escape"') && ui.includes("closeInfoModal"));
  check("닫기는 ✕ 하나만 (하단 닫기 버튼 없음)", ui.includes('id="im-x"') && !ui.includes('id="im-close"'));

  // 지출 화면 연결
  check("유형별 도넛 clickKey=category", exp.includes('clickKey: "category"'));
  check("결제수단별 도넛 clickKey=method", exp.includes('clickKey: "method"'));
  check("결제수단 종류에 토스카드 포함", exp.includes('"토스카드": "pink"'));
  check("금액 큰 순 정렬", exp.includes(".sort((a, b) => basis(b) - basis(a))"));
  check("현재 달 rows 기준 필터", exp.includes("const list = rows"));
  check("합계·비중·건수 헤더", exp.includes("비중 ${pct}%") && exp.includes("${list.length}건"));
  check("행 클릭 시 수정 모달", exp.includes("closeInfoModal(); openExpenseEditor(item)"));

  // 스타일
  check("범례 클릭 hover", css.includes(".legend-row[data-donut-click]:hover"));
  check("도넛 카드 좁은 폭 자동 적층·금액/비율 줄바꿈 차단·주식 3카드 균형 배치",
    css.includes(".donut-wrap { container-type: inline-size;")
    && css.includes(".legend-row .amt { flex-shrink: 0; white-space: nowrap;")
    && css.includes(".legend-row .pct { flex-shrink: 0; white-space: nowrap;")
    && css.includes("@container (max-width: 440px)")
    && css.includes(".stock-donuts > :first-child { grid-column: 1 / -1; }"));
  check("상세 목록 스크롤 상한", css.includes(".detail-list { max-height: 55dvh"));

  // 저장 후 목록·통계 즉시 갱신: 낙관적 렌더 + 성공 후 캐시 무효화·재조회 렌더
  check("추가 저장 후 재조회 렌더", exp.includes("invalidateExpenses();\n          renderExpenses(); // 서버 값으로 목록·통계 즉시 재조회"));
  check("수정 대상은 현재 목록에서 재탐색(낡은 객체 방지)",
    exp.includes("const foundInTarget = all.find((x) => x.id === e.id);")
    && exp.includes("const target = foundInTarget || e;"));
  check("추가 시 첫 페이지로 이동", exp.includes("expensePage = 1; setPageUrl(1); // 새 행이 보이는 첫 페이지로"));
}

// ---------- resp_table ----------
{
  // 모바일 카드형 표(.resp-table) 검증: 가로 스크롤 없이 라벨+값으로 표시 (UI_RULES)

  const read = (p) => readText("../" + p);
  const css = read("public/style.css");

  check("CSS: 모바일에서 resp-table 가로 스크롤 해제+행 카드화",
    css.includes(".resp-table { overflow-x: visible;") &&
    css.includes(".resp-table thead { display: none; }") &&
    css.includes("content: attr(data-label)"));
  check("CSS: 첫 셀 제목은 라벨 없이, 빈 행·› 셀 처리",
    css.includes("td:first-child:not([data-label])") &&
    css.includes(".resp-table td.report-open { display: none; }"));

  const views = {
    "public/js/views/assets.js": ["예상 현재 잔액", "월 납입", "만기", "평가금", "처방"],
    "public/js/views/stocks.js": ["수량", "평균매수가", "현재가", "평가금", "수익률"],
    "public/js/views/expenses.js": ["결제일시", "이름", "금액", "실지출"],
    "public/js/views/records.js": ["거래구분", "거래대금", "총평가금", "환차손익"],
    "public/js/views/admin.js": ["시각", "경로", "상태", "건수"],
  };
  for (const [file, labels] of Object.entries(views)) {
    const src = read(file);
    check(`${file}: resp-table 적용+data-label`,
      src.includes("resp-table") &&
      labels.every((l) => src.includes(`data-label="${l}"`)));
  }

  const expSrc = read("public/js/views/expenses.js");
  check("모바일 지출: 할인·적립·누적은 펼칠 때만+날짜 제외 2열+알약 너비 맞춤",
    expSrc.includes("expandedExpenseIds") &&
    expSrc.includes("data-expense-expand") &&
    expSrc.includes("exp-detail") &&
    css.includes(".expense-table tbody tr:not(:has(> td.empty))") &&
    css.includes("grid-template-columns: repeat(2, minmax(0, 1fr))") &&
    css.includes(".expense-table tbody td.exp-detail { display: none; }") &&
    css.includes(".expense-table tbody tr.exp-expanded td.exp-detail { display: flex; }") &&
    css.includes("width: fit-content") &&
    read("UI_RULES.md").includes("할인·적립·누적은 행별 펼치기"));

  check("CSS: 표 행 호버는 마우스 기기 전용+클릭 행 탭 하이라이트 끔 (터치 눌어붙음 방지)",
    css.includes("@media (hover: hover) and (pointer: fine) {\n  tbody tr:hover { background: var(--accent); }") &&
    !css.includes("\ntbody tr:hover") &&
    css.includes("tr.clickable {\n  -webkit-tap-highlight-color: transparent;") &&
    read("UI_RULES.md").includes("터치 기기에서는 탭·스크롤 뒤"));

  check("UI_RULES에 카드형 표 규칙 명시",
    read("UI_RULES.md").includes(".resp-table"));
}

// ---------- note_autosave ----------
{
  // 노트 상세 바로 편집 + 자동 저장 정적 회귀 검증

  const notes = readText("../public/js/views/notes.js");
  const core = readText("../public/js/core.js");
  const app = readText("../public/app.js");
  const css = readText("../public/style.css");
  const rules = readText("../UI_RULES.md");

  check("수정 버튼 없음", !notes.includes('data-role="note-edit"'));
  check("저장 버튼 없음", !notes.includes('data-role="nt-save"'));
  check("읽기/수정 분리 렌더러 없음", !notes.includes("renderNoteRead") && !notes.includes("renderNoteEdit"));
  check("상세=편집 단일 렌더러", notes.includes("renderNoteDetail"));
  check("편집기 onChange 자동 저장 연결", notes.includes("onChange: scheduleSave"));
  check("디바운스 자동 저장", /setTimeout\(\(\) => \{ flush\(\); \}, 1200\)/.test(notes));
  check("저장 상태 표시", notes.includes('data-role="nt-status"') && notes.includes("저장됨"));
  check("저장 실패 재시도", notes.includes("저장 실패 · 다시 시도"));
  check("beforeunload 이탈 경고", notes.includes("beforeunload") && notes.includes("isDirty()"));
  check("라우터 이탈 가드 등록", notes.includes("setLeaveGuard") && core.includes("checkLeaveGuard"));
  check("화면 전환 시 가드 확인", app.includes("await checkLeaveGuard()"));
  check("뒤로가기(popstate) 가드", /popstate[\s\S]{0,900}checkLeaveGuard/.test(app));
  check("삭제 버튼 유지", notes.includes('data-role="note-del"'));
  check("새 노트 첫 저장 시 생성+URL 교체", notes.includes('apiWrite("/api/notes", "POST"') && notes.includes("navigateTo(ROUTES[cfg.view]"));
  check("소속 열·배지 없음", !notes.includes("<th>소속</th>") && !notes.includes("m.parent") && !notes.includes("note-root"));
  check("UI 규칙에 소속 없음 명시", rules.includes("소속(계층) 개념은 없다"));
  check("목록 순번+체크박스", notes.includes("note-seq") && notes.includes("data-note-check"));
  check("선택 도구바(전체선택/해제/선택삭제)", notes.includes("note-selbar") && notes.includes("전체선택") && notes.includes("선택삭제"));
  check("체크박스 클릭이 노트 열기와 충돌 없음", notes.includes('closest(".note-check")'));
  check("등록/수정 날짜 열", notes.includes("등록날짜") && notes.includes("수정날짜") && notes.includes("note-col-date"));
  check("제목 밑 날짜 표기 없음", !notes.includes('esc(n.date) + " · "'));
  check("설교노트 종류 필터 칩", notes.includes('name: "sermon-category"') && notes.includes("filterChips"));
  check("편집기 강제 최소 높이 없음", !/\.block-editor \{[^}]*min-height/.test(css));
  check("UI 규칙에 자동 저장 명시", rules.includes("자동 저장") && rules.includes("바로 편집"));

}

// ---------- list_header_dialog ----------
{
  // 목록 컬럼 헤더·정렬, 체크박스 호버, 공통 다이얼로그, 페이지 제목

  const read = (p) => readText(p);
  const notes = read("../public/js/views/notes.js");
  const css = read("../public/style.css");
  const worker = read("../src/worker/domains/notes.js");
  const ui = read("../public/js/ui.js");

  // 컬럼 헤더 + 정렬
  check("목록 컬럼 헤더", notes.includes("noteListHeadHtml") && notes.includes("NOTE_COLUMNS"));
  check("업무 표 정렬 헤더", notes.includes("WORKLOG_COLUMNS") && notes.includes("data-sort"));
  check("정렬 순환 기본→오름→내림→기본", notes.includes('st.sort = key; st.sortDir = "asc"') && notes.includes('st.sortDir === "asc") st.sortDir = "desc"') && notes.includes("st.sort = null"));
  check("서버 정렬 화이트리스트", worker.includes("SORT_EXPR") && worker.includes('url.searchParams.get("sort")'));
  check("모바일 업무 등록/수정 열 숨김", css.includes(".note-table .col-date-meta { display: none; }"));

  // 체크박스 순서·호버·순번 가운데
  const checkHtml = notes.slice(notes.indexOf('<label class="note-check"'), notes.indexOf('<label class="note-check"') + 400);
  check("체크박스→순번 순서", checkHtml.indexOf('type="checkbox"') < checkHtml.indexOf("note-seq"));
  check("순번 가운데 정렬", /\.note-seq \{[^}]*text-align: center/.test(css));
  check("체크박스 호버 표시", css.includes(".note-item:hover .note-check input")
    && css.includes(".has-selection .note-check input"));
  check("터치 기기 체크박스 상시", css.includes("@media (hover: none) { .note-check input { opacity: 1; } }"));

  // 브라우저 기본 팝업 없음
  const jsFiles = ["../public/app.js", "../public/js/ui.js", "../public/js/editor.js",
    ...readdirSync(new URL("../public/js/views/", import.meta.url)).map((f) => "../public/js/views/" + f)];
  const nativePopups = jsFiles.filter((f) => /\b(alert|confirm|prompt)\(/.test(read(f)));
  check("alert/confirm/prompt 잔재 없음", nativePopups.length === 0);
  check("공통 다이얼로그", ui.includes("showAlert") && ui.includes("showConfirm") && ui.includes("showPrompt")
    && ui.includes('id="dlg-x"'));

  // 페이지 제목+설명
  const head = pageHead("업무", "업무 기록과 일일 업무일지", "<div>탭</div>");
  check("pageHead 제목+설명+우측 슬롯", head.includes("page-heading") && head.includes(">업무<")
    && head.includes("업무 기록과 일일 업무일지") && head.includes("page-head-right"));
  for (const [file, title] of [
    ["home.js", "홈"], ["calendar.js", "일정"], ["stocks.js", "주식"],
    ["assets.js", "자산"], ["expenses.js", "지출"], ["admin.js", "관리"],
  ]) {
    check(`페이지 제목 ${title}`, read("../public/js/views/" + file).includes(`pageHead("${title}"`));
  }
  check("노트 페이지 제목", notes.includes('worklog: ["업무", "업무 기록과 일일 업무일지"]'));
}

// ---------- optimistic ----------
{
  // 낙관적 업데이트 전수 적용 정적 검증 (일정·지출·노트·자산)

  const read = (f) => readText("../public/js/views/" + f);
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
    cal.includes('{ date: ev.date, end_date: ev.end_date,') &&
    cal.includes('{ priority: newPri, focus: newFoc,'));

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
}

// ---------- event_done_sync ----------
{
  // 홈 일정 완료 동기화 (오늘 카드·다가오는 일정·달력 칩·칸반) 정적 검증

  const cal = readText("../public/js/views/calendar.js");
  const home = readText("../public/js/views/home.js");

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
    cal.indexOf("syncEventDone(id, done);") < cal.indexOf('apiWrite(`/api/events/${id}`, "PATCH"') &&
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
}

// ---------- touch_scroll_select ----------
{
  // 모바일 편집기 드래그 텍스트 선택 차단 회귀 체크
  // iOS Safari는 contenteditable 안에서 user-select:none을 무시하므로,
  // 모바일에서는 기본 읽기 전용(contenteditable=false)으로 렌더하고
  // 짧은 탭으로 닿은 블록 하나만 true로 여는 구조가 정본이다.

  const read = (p) => readText(p, 'utf8');
  const editor = read('../public/js/editor.js');
  const css = read('../public/style.css');
  const app = read('../public/app.js');
  const sw = read('../public/sw.js');

  // 구조: 모바일 렌더는 전부 contenteditable=false, PC만 true
  check('editableAttr가 coarse에서 false',
    editor.includes('const editableAttr = () => (readOnly || coarsePointer() ? "false" : "true");'));
  check('모바일 판정 blk-touch 클래스',
    editor.includes('container.classList.toggle("blk-touch", coarsePointer())'));
  check('블록 드래그 선택 마우스 전용(터치 스크롤 선택 방지)',
    editor.includes('if (readOnly || e.pointerType !== "mouse" || e.button !== 0 || coarsePointer()) return;'));
  check('모든 편집 템플릿이 editableAttr 사용',
    (editor.match(/contenteditable="\$\{editableAttr\(\)\}"/g) || []).length >= 9 &&
    !editor.includes('contenteditable="true"'));
  // 탭한 블록 하나만 열고, 이전 블록은 닫는다
  check('activateEditable 단일 활성',
    editor.includes('if (activeEditable && activeEditable !== ed) deactivateEditable(activeEditable);') &&
    editor.includes('ed.contentEditable = "true";'));
  check('deactivateEditable 읽기 전용 복귀',
    editor.includes('ed.contentEditable = "false";'));
  // 스크롤·길게 누름·포커스 이탈 시 닫힘
  check('스크롤 이동 시 편집 닫기',
    editor.includes('Math.hypot(e.clientX - g.x, e.clientY - g.y) > 12') &&
    editor.includes('deactivateEditable(); // 스크롤은 스크롤만'));
  check('길게 누름 시 편집 닫기 (400ms)',
    editor.includes('}, 400);') && editor.includes('performance.now() - g.t > 500'));
  check('포커스 이탈 시 읽기 전용 복귀',
    editor.includes('container.addEventListener("focusout"'));
  // 선택 시작 자체 차단 + 최후 가드
  check('selectstart·contextmenu 차단',
    editor.includes('container.addEventListener("selectstart"') &&
    editor.includes('container.addEventListener("contextmenu"'));
  check('selectionchange 범위 접기',
    editor.includes('sel.collapse(sel.anchorNode, sel.anchorOffset)') &&
    editor.includes('coarsePointer()'));
  // 탭 커서 배치, 직접 focus는 activateEditable 경유 (원문 textarea 제외)
  check('탭 지점 커서 배치', editor.includes('document.caretRangeFromPoint'));
  check('편집 요소 직접 focus 없음',
    !/querySelector\("\[contenteditable\]"\)\?\.focus\(\)/.test(editor) &&
    (editor.match(/activateEditable\(/g) || []).length >= 6);
  // CSS 보조: 터치 기기에서만 선택 끔 (PC 마우스 선택 유지)
  check('coarse 포인터 전용 CSS(클래스 기반, MQ4 중첩 not 없음)',
    css.includes('.block-editor.blk-touch') && !css.includes('(not (pointer: fine))'));
  check('편집기 user-select none',
    css.includes('.block-editor.blk-touch .blk-editable {') &&
    css.includes('-webkit-user-select: none !important;') &&
    css.includes('-webkit-touch-callout: none;'));
  check('편집 영역 touch-action pan-y',
    css.includes('.block-editor.blk-touch .blk-editable { touch-action: pan-x pan-y; }'));
  check('편집기 안 입력칸은 선택 유지',
    css.includes('.block-editor.blk-touch input, .block-editor.blk-touch textarea'));
  // 배포 후 옛 JS 잔류 방지: SW 교체 시 새로고침
  check('SW 업데이트 시 새로고침',
    app.includes('navigator.serviceWorker.addEventListener("controllerchange"') &&
    /kdj-static-v\d+/.test(sw));

  check("표 툴바는 편집 중인 표에서만 (coarse CSS)",
    css.includes(".block-editor.blk-touch .blk.blk-active:has(.blk-editing) .blk-table-tools"));
  check("스크롤·pointercancel 시 활성 블록 해제",
    editor.includes("setActiveBlk(null); // 표 툴바"));
}

// ---------- history_back ----------
{
  // 뒤로가기 히스토리 회귀 검증 (2026-12-20 목록↔상세 반복 버그)

  const read = (p) => readText("../" + p);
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
    (notes.match(/navigateTo\(ROUTES\[cfg\.view\], \{ replace: true \}\)/g) || []).length >= 2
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
}

// ---------- pnl_diff ----------
{
  // 전일대비 총수익금 증감(pnlDiffByDate) 검증

  const reports = [
    { date: "2026-12-18", kind: "총수익률", total_eval_krw: 10500000, principal_krw: 11000000 },
    { date: "2026-12-16", kind: "총수익률", total_eval_krw: 9800000, principal_krw: 10000000 },
    { date: "2026-12-17", kind: "총수익률", total_eval_krw: 10200000, principal_krw: 10000000 },
    { date: "2026-12-17", kind: "TradingSecretary", total_eval_krw: null, principal_krw: null },
  ];
  const map = pnlDiffByDate(reports);
  check("첫 리포트는 전일대비 없음", !map.has("2026-12-16"));
  check("전일대비 = 손익 차이", map.get("2026-12-17") === 400000, String(map.get("2026-12-17")));
  check("원금 증가분은 증감에서 제외", map.get("2026-12-18") === -700000, String(map.get("2026-12-18")));
  check("signedWon 양수 부호", signedWon(1234) === "+1,234원");
  check("signedWon 음수", signedWon(-1234) === "-1,234원");
}

// ---------- mobile_focus_and_edit_rules ----------
{
  const ui = readText("../public/js/ui.js");
  const notes = readText("../public/js/views/notes.js");
  const cal = readText("../public/js/views/calendar.js");
  const exp = readText("../public/js/views/expenses.js");
  const assets = readText("../public/js/views/assets.js");
  const workout = readText("../public/js/views/workout.js");
  const css = readText("../public/style.css");
  const rulesDoc = readText("../UI_RULES.md");

  check("공통 flashAndFocus 헬퍼 존재", ui.includes("export function flashAndFocus("));
  check("모달 직접 classList.add('hidden') 닫기 금지 (notes.js)",
    !notes.includes('document.querySelector("#generic-modal")?.classList.add("hidden")'));
  check("범용·일정 모달 중복 제출 방지 (disabled 가드)",
    ui.includes("saveBtn.disabled = true;") && ui.includes("delBtn.disabled = true;")
    && cal.includes("saveBtn.disabled = true;") && cal.includes("delBtn.disabled = true;"));
  check("터치 기기 모달 열림 시 입력칸 자동 포커스 회피",
    ui.includes("isTouchDevice()") && ui.includes('? $("#gm-x")')
    && cal.includes('isTouch ? $("#ev-x") : $("#ev-title")'));
  check("수정·추가 응답 version 즉시 반영 (expenses·assets·calendar)",
    exp.includes("if (r?.version != null) target.version = r.version;")
    && exp.includes("if (r?.version != null) temp.version = r.version;")
    && assets.includes("if (r?.version != null) a.version = r.version;")
    && cal.includes("mutateEventCopies(ev.id, { version: r.version })"));
  check("지출·자산·일정·루틴 완료 후 flashAndFocus 복귀",
    exp.includes("flashAndFocus(updatedRow") && assets.includes("flashAndFocus(row")
    && cal.includes("flashAndFocus(target") && workout.includes("flashAndFocus(btn"));
  check("지출 월 이동 수정 시 이전 달에서 제거·새 달에 낙관적 추가",
    exp.includes("prevMonth !== targetMonth") && exp.includes("all.push(target);"));
  check("운동 체크 직후 상단·카드 완료 카운터 즉시 부분 갱신",
    workout.includes("완료 ${allDone} / ${allSetRows.length} 세트")
    && workout.includes("countEl.textContent = `${cardDone}/${setRows.length}`;")
    && workout.includes("const isCountedDone = (r) =>"));
  check("운동 재렌더 가드가 전체 텍스트 입력칸을 보호",
    workout.includes("active.isContentEditable") && workout.includes('active.tagName === "TEXTAREA"'));
  check("운동 루틴 안내 문구 방향 중립화",
    !workout.includes("오른쪽에서 확인하고") && workout.includes("열어서 확인하고"));
  check("전역 검색 알약 칩 정렬 충돌 방지 + 모바일 고정 정렬",
    css.includes(".search-results button:not(.sr-kind-chip)")
    && css.includes("display: inline-flex; align-items: center; justify-content: center;")
    && css.includes("left: 12px; right: 12px; width: auto; max-height: 62dvh;"));
  check("모바일 터치 타깃 40px·모달 하단 페이드·keep-all",
    /#theme-toggle\s*\{[^}]*min-width:\s*40px;[^}]*min-height:\s*40px;/.test(css)
    && css.includes(".modal-actions::before")
    && css.includes(".card-desc {") && css.includes("word-break: keep-all;")
    && css.includes(".hist-date-range"));
  check("UI_RULES에 신규 모바일·포커스·모달·문구 규칙 반영",
    rulesDoc.includes("전 화면 입력 중 재렌더 금지")
    && rulesDoc.includes("수정·추가 완료 후 즉시 반영·포커스·강조")
    && rulesDoc.includes("모달 공통 생명주기·중복 제출 방지")
    && rulesDoc.includes("모바일 터치 판정·타깃 실측 기준")
    && rulesDoc.includes("모바일 문구·필터·시트 가독성")
    && rulesDoc.includes("회귀 테스트 가드"));
}

// ---------- absorbed_p0_and_audit_ui ----------
{
  const defaultHtml = donutChart([{ label: "식비", value: 15000 }]);
  check("donutChart 기본값은 원화 표기 유지", defaultHtml.includes("15,000원") && defaultHtml.includes("2만원"));
  const countHtml = donutChart([{ label: "회사", value: 12 }], { fmt: (v) => `${v}건`, shortFmt: (v) => `${v}건` });
  check("donutChart 커스텀 단위(건) 지정 시 '원' 미표기", countHtml.includes("12건") && !countHtml.includes("원"), countHtml);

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
        month: "2026-12", months: [{ m: "2026-12", net: 10000 }], expenses: [{ id: 1, name: "커피", amount: 5000 }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const summaryData = await loadExpensesMonth("2026-12", { includeSummary: true });
    const rowsData = await loadExpensesMonth("2026-12");
    check("loadExpensesMonth summary 후 rows 조회는 동일 배열 참조 공유", calls === 1 && summaryData.expenses === rowsData, `calls=${calls}`);
    rowsData.push({ id: 2, name: "점심", amount: 10000 });
    const summaryAgain = await loadExpensesMonth("2026-12", { includeSummary: true });
    check("rows 변이가 summary 캐시에 즉시 반영(낙관적 업데이트)", summaryAgain.expenses.length === 2, `len=${summaryAgain.expenses.length}`);
    let caught = null;
    try { await api("/api/conflict-test"); } catch (e) { caught = e; }
    check("throwFriendly가 status=409, code='version_conflict', version=3 보존",
      caught?.status === 409 && caught?.code === "version_conflict" && caught?.version === 3);
  } finally {
    globalThis.fetch = origFetch;
    invalidateExpenses();
  }

  const notesSrc = readText("../public/js/views/notes.js");
  const workoutSrc = readText("../public/js/views/workout.js");
  const editorSrc = readText("../public/js/editor.js");
  const calSrc = readText("../public/js/views/calendar.js");
  const adminSrc = readText("../public/js/views/admin.js");
  const swSrc = readText("../public/sw.js");
  const css = readText("../public/style.css");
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
  check("admin.js parseDbTime Z/오프셋 유지", adminSrc.includes("/(?:Z|[+-]\\d{2}:?\\d{2})$/i.test(v)"));
  check("sw.js redirect/login/no-store 캐시 차단",
    swSrc.includes("!res.redirected") && swSrc.includes("no-store|private") && swSrc.includes('pathname === "/login"'));
  check("style.css 미정의 토큰 및 오용 --accent 제거",
    !/--(?:destructive|danger|surface|surface-muted|text|accent-soft)\b/.test(css)
    && !css.includes("var(--accent, #1e40af)"));
}

finish();
