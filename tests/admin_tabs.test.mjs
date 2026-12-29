// 관리 페이지 섹션 탭 + 긴 목록 접기 검증 (UI_RULES 통일 패턴)
// 실행: node tests/admin_tabs.test.mjs
import { readFileSync } from "node:fs";
import { createChecker } from "./helpers/test_env.mjs";
import { skeletonHtml } from "../public/js/ui.js";

const { check, finish } = createChecker();
const admin = readFileSync(new URL("../public/js/views/admin.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const components = readFileSync(new URL("../public/js/components.js", import.meta.url), "utf8");

// 섹션 탭: 기존 segTabs 컴포넌트 재사용, 5개 섹션
check("segTabs 재사용 + 섹션 6개",
  admin.includes("segTabs(ADMIN_TABS") &&
  ["현황", "데이터", "보안", "변경", "스킬", "성능"].every((l) => admin.includes(`label: "${l}"`)) &&
  !admin.includes('label: "레지스트리"'));
check("패널 6개 data-admin-panel",
  ["status", "data", "security", "history", "skill", "docs"]
    .every((id) => admin.includes(`panel("${id}"`)));
check("카드 배치: 현황=요청·한도·헬스 / 데이터=용량 최상단·메뉴 / 보안=백업·단축어·에러",
  admin.indexOf('panel("status"') < admin.indexOf("${quotaHtml}") &&
  admin.indexOf("${quotaHtml}") < admin.indexOf('panel("data"') &&
  admin.indexOf('panel("data"') < admin.indexOf("${storageCardHtml()}") &&
  admin.indexOf("${storageCardHtml()}") < admin.indexOf("메뉴별 데이터 현황") &&
  admin.indexOf("메뉴별 데이터 현황") < admin.indexOf('panel("security"') &&
  admin.indexOf('panel("security"') < admin.indexOf("${securityCardHtml()}") &&
  admin.indexOf("${shortcutCardHtml()}") < admin.indexOf("${errorSummaryHtml}") &&
  admin.indexOf("${errorSummaryHtml}") < admin.indexOf("${errorTrendHtml}") &&
  admin.indexOf("${errorTrendHtml}") < admin.indexOf('panel("history"') &&
  admin.indexOf("${historyCardHtml()}") < admin.indexOf('panel("skill"') &&
  admin.indexOf('panel("skill"') < admin.indexOf("${skillsHtml}") &&
  admin.indexOf("${skillsHtml}") < admin.indexOf("${registryCardHtml()}"));

// URL 쿼리 상태 유지 + 뒤로가기(navigateTo push, popstate는 app.js가 재렌더)
check("?tab= 쿼리 읽기/쓰기",
  admin.includes('new URLSearchParams(location.search).get("tab")') &&
  admin.includes("navigateTo(") && admin.includes("`/admin?tab=${id}`"));
// 현황 탭도 쿼리를 명시해야 한다: 쿼리 없는 /admin은 navigate() 가드에
// 걸려 옛 ?tab=가 남아 새로고침 시 다른 탭이 열린다 (2026-12-22 데이터 탭 고정 버그)
check("현황 탭 클릭 시 ?tab=status 명시 (새로고침 탭 유지)",
  !admin.includes('id === "status" ? "/admin"'));
check("잘못된 tab 값은 현황으로 폴백 + 옛 registry 주소는 스킬 탭 승계",
  admin.includes('ADMIN_TABS.some((x) => x.id === t) ? t : "status"') &&
  admin.includes('if (t === "registry") return "skill"'));

// 긴 목록 접기: 기본 5건
check("접기 기본 5건 + 펼치기 버튼",
  admin.includes("const FOLD_SHOWN = 5") &&
  admin.includes('foldBtnHtml("hist"') && admin.includes('foldBtnHtml("registry"') &&
  admin.includes('foldBtnHtml("files"') &&
  css.includes(".fold-list.folded > .event-item:nth-child(n+6)"));
check("DB 용량 파일 목록은 기본 2개만 접힘",
  admin.includes("const FILES_SHOWN = 2") &&
  admin.includes("file-fold-list") &&
  admin.includes("FILES_SHOWN)}") &&
  css.includes(".file-fold-list.folded > .event-item:nth-child(n+3)"));
check("접힌 상태에서는 변경 기록 페이저 숨김",
  admin.includes("!foldState.hist && histState.items.length > FOLD_SHOWN"));

// 모바일 탭 줄: 가로 스크롤 + 끝 페이드 힌트, 터치 타깃 40px
check("탭 줄 가로 스크롤+페이드 힌트",
  css.includes(".admin-tabs-wrap") && css.includes("overflow-x: auto") &&
  css.includes(".admin-tabs-wrap.fade-r") && css.includes(".admin-tabs-wrap.fade-l") &&
  admin.includes('classList.toggle("fade-r"'));
check("모바일 탭 터치 타깃 40px",
  css.includes(".admin-tabs button { min-height: 40px;"));

// segTabs mini 옵션 (기존 호출은 기본 mini 유지)
check("segTabs mini 옵션", components.includes("segTabs") && readFileSync(new URL("../public/js/ui.js", import.meta.url), "utf8").includes("mini = true"));

// 스켈레톤이 새 배치(현황 탭)와 동일
const skel = skeletonHtml("admin");
check("스켈레톤: seg 자리 + 현황 카드 배치",
  skel.includes("skel-seg") && skel.includes("grid-summary") && skel.includes("grid grid-2 stack"));
check("카드 이름: 변경 탭 + Cloudflare 한도 (무료 표기 없음)",
  admin.includes('label: "변경"') && !admin.includes('label: "변경기록"') &&
  admin.includes('"Cloudflare 한도"') && !admin.includes("Cloudflare 무료 한도"));
check("2열 배치: 현황 한도|헬스체크+상태코드(같은 열 바로 밑), 보안 에러 원인|에러 추이 (모바일 1열은 grid-2 규칙)",
  admin.includes('<div class="grid grid-2 stack admin-quota-grid">${quotaHtml}<div class="admin-health-col">${healthHtml}<div class="stack">${statusHtml}</div></div></div>') &&
  admin.includes('<div class="grid grid-2 stack">${errorSummaryHtml}${errorTrendHtml}</div>'));

check("한도 카드: Pages 빌드·파일 수 사용량 행 (하단 설명만 아님)",
  admin.includes('quotaRow("Pages 빌드 (이번 달, UTC)", q.pages_builds_used') &&
  admin.includes('quotaRow("Pages 파일 수 (프로젝트당)", q.pages_files_used') &&
  !admin.includes("자체 집계 불가 항목은 한도만 표기") && !admin.includes("파일당 최대 25MiB"));


// 탭 지연 로딩: 숨은 탭 데이터는 처음 열 때 1회만, 현황 새로고침 11건→5건
check("지연 로딩: loadAdminTab 가드 + 탭별 바인딩",
  admin.includes("const loadedTabs = new Set()") &&
  admin.includes("if (loadedTabs.has(id)) return;") &&
  admin.includes('if (id === "data") bindStorage();') &&
  admin.includes('else if (id === "security") { bindSecurity(); bindShortcut(); }') &&
  admin.includes('else if (id === "history") bindHistory();') &&
  admin.includes('else if (id === "skill") bindRegistry();') &&
  admin.includes("bindAdminTabs(el, loadAdminTab)") &&
  admin.includes("loadAdminTab(tab);"));
check("지연 로딩: 무조건 바인딩 제거 + 성능 탭은 진입마다 자동 측정",
  !admin.includes("  bindStorage();\n  bindRegistry();") &&
  !admin.includes("  bindHistory();\n  bindSecurity();") &&
  admin.includes('if (id === "docs") {') && admin.includes("queuePerfMeasure(") &&
  !admin.includes("weekly-doc") && !admin.includes("renderAdminDoc"));
check("지연 로딩: 변경 탭 열기 전 다른 탭 액션이 history를 미리 불러오지 않음",
  admin.includes("let histLoaded = false;") &&
  admin.includes("if (!histLoaded) return;") &&
  admin.includes("histLoaded = true;"));

finish();
