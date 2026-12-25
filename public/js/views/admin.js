// 관리 (사이트 상태 · 헬스체크 · 요청 통계 · 데이터 현황 대시보드)
import { $, $$, api, apiWrite, esc, num, colorOf, bindSearchInput, pagerHtml, bindPager, clampPage, listCountHtml, friendlyErrorMessage, navigateTo } from "../core.js";
import { card, statCard, barChart, sparkline, bindTips, viewShellHtml, skeletonRows, openGenericModal, mountLineCharts, showAlert, showConfirm } from "../ui.js";
import { pageHead, fileName, segTabs } from "../components.js";

function parseDbTime(v) {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + "T00:00:00+09:00");
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) {
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)) return new Date(v);
    return new Date(v + ":00+09:00".slice(v.length > 16 ? 3 : 0));
  }
  return new Date(String(v).replace(" ", "T") + "Z");
}

function relTime(v) {
  const d = parseDbTime(v);
  if (!d || Number.isNaN(d.getTime())) return "-";
  const diff = Date.now() - d.getTime();
  const abs = d.toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
  if (diff < 0) return abs + " (예정)";
  const m = Math.floor(diff / 60000);
  const rel = m < 1 ? "방금"
    : m < 60 ? m + "분 전"
    : m < 1440 ? Math.floor(m / 60) + "시간 전"
    : Math.floor(m / 1440) + "일 전";
  return `${rel} · ${abs}`;
}

const fmtBytes = (b) =>
  b == null ? "-"
  : b >= 1048576 ? (b / 1048576).toFixed(1) + "MB"
  : b >= 1024 ? (b / 1024).toFixed(1) + "KB" : b + "B";

const healthBadge = (ok, label) =>
  `<span class="badge ${ok ? "tag-green" : "tag-red"}">${ok ? "정상" : "이상"} · ${esc(label)}</span>`;

const adminBarOpts = (unit = "건") => ({
  height: 180,
  colorFn: (i) => colorOf(i + 1),
  tipFn: (d) => [d.tip || d.label, `${num(d.value, 0)}${unit}`],
});

const KIND_LABELS = {
  qt: "매일묵상", sermon: "설교노트", resume: "이력서", project: "프로젝트",
  worklog: "업무", briefing: "보고", mail: "메일", admindoc: "문서",
};


// ---------- 인프라 구성도 (실제 노드·연결선, 클릭 시 연결 하이라이트) ----------
const INFRA_ZONES = [
  { id: "device", label: "사용자 기기" },
  { id: "cf", label: "Cloudflare (운영)" },
  { id: "ext", label: "외부 서비스" },
  { id: "vm", label: "Muse VM (자동화)" },
  { id: "gh", label: "GitHub" },
];
const INFRA_NODES = [
  { id: "iphone", zone: "device", title: "iPhone 웹앱", sub: "패스키 로그인", desc: "홈 화면 웹앱으로 사이트 접속" },
  { id: "shortcut", zone: "device", title: "iPhone 단축어", sub: "승인문자 · 사진 OCR", desc: "승인문자 원문과 사진 OCR 텍스트를 서버로 직접 전송 (Bearer 토큰)" },
  { id: "pc", zone: "device", title: "PC 브라우저", sub: "패스키 로그인", desc: "PC에서 사이트 접속·편집" },
  { id: "pages", zone: "cf", title: "Pages 프론트", sub: "정적 HTML/CSS/JS", desc: "화면 서빙. 브라우저가 같은 도메인의 Worker API를 호출" },
  { id: "worker", zone: "cf", title: "Worker API", sub: "인증 · 단축어 파서 · CRUD", desc: "패스키 인증, 단축어 파싱, 데이터 API" },
  { id: "d1", zone: "cf", title: "D1 데이터베이스", sub: "데이터 정본", desc: "일정·지출·주식·노트 등 모든 데이터의 정본" },
  { id: "newscron", zone: "cf", title: "뉴스 크론 워커", sub: "매시 수집", desc: "매시 뉴스 수집·정리 후 D1 저장" },
  { id: "workersai", zone: "cf", title: "Workers AI", sub: "뉴스 정리·번역", desc: "수집한 뉴스를 한국어로 정리" },
  { id: "gcal", zone: "ext", title: "Google Calendar", sub: "사이트 → 구글 동기화", desc: "사이트 일정이 구글 캘린더로 단방향 동기화" },
  { id: "gmail", zone: "ext", title: "Gmail", sub: "mo 메일 분류", desc: "인박스 라벨 분류·정리" },
  { id: "yahoo", zone: "ext", title: "Yahoo Finance", sub: "시세 · 환율", desc: "ts 시세 조회, Worker 환율·지수 조회" },
  { id: "weather", zone: "ext", title: "Open-Meteo", sub: "날씨 (wttr.in 대체)", desc: "홈 날씨 조회, 실패 시 wttr.in" },
  { id: "newssrc", zone: "ext", title: "Bing 뉴스·트렌드", sub: "뉴스 원천", desc: "종목/경제/국내/인기 뉴스 수집 원천" },
  { id: "cdn", zone: "ext", title: "jsDelivr CDN", sub: "Pretendard 폰트", desc: "PC·모바일 공통 폰트 동적 서브셋 로드" },
  { id: "skills", zone: "vm", title: "스킬 크론", sub: "gm·ts·dq·mo·wb·md", desc: "정해진 시간에 브리핑(날씨 직접 조회)·시세·묵상·메일·예산·주간 관리 문서 실행" },
  { id: "hook", zone: "vm", title: "cs 즉시 동기화 훅", sub: "60초 해시 감지", desc: "사이트 일정 변경을 감지해 약 1분 내 구글 캘린더 반영" },
  { id: "groot", zone: "vm", title: "Groot 채팅", sub: "지시 · 기록 · 배포", desc: "채팅 지시로 데이터 기록과 코드 수정·배포, Gmail·캘린더 커넥터 조회" },
  { id: "github", zone: "gh", title: "kdj-lighthouse repo", sub: "main 푸시 → 자동 배포", desc: "코드 원본, main 푸시 시 프론트+Worker API 자동 배포" },
];
// kind: req(사용자 요청) auto(자동화) store(저장·배포) ext(외부 조회)
const INFRA_EDGES = [
  ["iphone", "pages", "req", "화면 접속"],
  ["shortcut", "worker", "req", "승인문자·사진 OCR 전송"],
  ["pc", "pages", "req", "화면 접속"],
  ["iphone", "cdn", "ext", "폰트 로드"],
  ["pc", "cdn", "ext", "폰트 로드"],
  ["pages", "worker", "req", "브라우저 API 호출 (같은 도메인)"],
  ["worker", "d1", "store", "읽기·쓰기"],
  ["worker", "weather", "ext", "날씨 조회"],
  ["worker", "yahoo", "ext", "환율·지수 조회"],
  ["newscron", "newssrc", "ext", "뉴스 수집"],
  ["newscron", "workersai", "auto", "정리 요청"],
  ["newscron", "d1", "store", "정리본 저장"],
  ["skills", "worker", "auto", "API 토큰 기록"],
  ["skills", "gmail", "auto", "메일 분류"],
  ["skills", "yahoo", "ext", "시세·환율 조회"],
  ["hook", "worker", "auto", "일정 해시 감지"],
  ["hook", "gcal", "auto", "캘린더 동기화"],
  ["groot", "worker", "auto", "기록·조회"],
  ["groot", "github", "store", "코드 푸시"],
  ["github", "pages", "store", "프론트+API 자동 배포"],
];
// [x, y, w, h] — 데스크톱 / 모바일(좁은 너비) 배치
// 간격 통일 규칙: 노드-노드 간격 40(가로·세로 동일), 노드-영역 경계 간격 24(좌·우·하 동일,
// 상단은 영역 이름 자리라 56), 영역-영역 간격 64, 바깥 여백 20. 노드 높이도 행마다 동일하다.
// 데스크톱 아래 행(자동화+GitHub)은 위 행보다 좁아 가운데 정렬한다 (영역 사이 간격은 동일 64).
const INFRA_LAYOUT = {
  // 흐름 방향: 왼쪽 기기 → 가운데 Cloudflare → 오른쪽 외부 서비스, 아래 자동화는 위로 공급.
  // 외부 서비스는 연결 상대와 가까운 행에 둔다 (날씨·CDN 위, 뉴스·메일 가운데, 야후·캘린더 아래).
  desktop: {
    vb: [1392, 616],
    zones: { device: [20, 20, 248, 364], cf: [332, 20, 488, 364], ext: [884, 20, 488, 364], vm: [176, 448, 728, 148], gh: [968, 448, 248, 148] },
    nodes: {
      iphone: [44, 76, 200, 68], pc: [44, 184, 200, 68], shortcut: [44, 292, 200, 68],
      pages: [356, 76, 200, 68], worker: [596, 76, 200, 68], d1: [596, 184, 200, 68],
      newscron: [356, 292, 200, 68], workersai: [596, 292, 200, 68],
      weather: [908, 76, 200, 68], cdn: [1148, 76, 200, 68],
      newssrc: [908, 184, 200, 68], gmail: [1148, 184, 200, 68],
      yahoo: [908, 292, 200, 68], gcal: [1148, 292, 200, 68],
      skills: [200, 504, 200, 68], hook: [440, 504, 200, 68], groot: [680, 504, 200, 68],
      github: [992, 504, 200, 68],
    },
  },
  mobile: {
    vb: [720, 1736],
    zones: { device: [20, 20, 680, 288], cf: [20, 372, 680, 412], ext: [20, 848, 680, 412], vm: [20, 1324, 680, 164], gh: [20, 1552, 680, 164] },
    nodes: {
      iphone: [44, 76, 296, 84], pc: [380, 76, 296, 84], shortcut: [212, 200, 296, 84],
      pages: [44, 428, 296, 84], worker: [380, 428, 296, 84], d1: [212, 552, 296, 84],
      newscron: [44, 676, 296, 84], workersai: [380, 676, 296, 84],
      weather: [44, 904, 296, 84], cdn: [380, 904, 296, 84],
      newssrc: [44, 1028, 296, 84], gmail: [380, 1028, 296, 84],
      yahoo: [44, 1152, 296, 84], gcal: [380, 1152, 296, 84],
      skills: [44, 1380, 184, 84], hook: [268, 1380, 184, 84], groot: [492, 1380, 184, 84],
      github: [212, 1608, 296, 84],
    },
  },
};
const infraNodeById = Object.fromEntries(INFRA_NODES.map((n) => [n.id, n]));
const INFRA_STATUS_LABEL = { ok: "정상", warn: "주의", bad: "이상", unknown: "확인 불가", checking: "체크 중" };
function infraSvgHtml(mobile, statuses = {}) {
  const L = mobile ? INFRA_LAYOUT.mobile : INFRA_LAYOUT.desktop;
  // 연결선은 곡선이 아니라 90도로 꺾이는 둥근 직각(rounded orthogonal)으로 그린다.
  // 노드 사이 빈 통로(구역 경계·열/행 사이)를 따라가는 명시적 경유점을 써서
  // 선이 다른 노드 밑으로 지나가 엉뚱한 노드와 이어진 것처럼 보이지 않게 한다.
  const ROUTES = {
    // 긴 연결은 위·아래 구역 사이 가로 채널(64)에 8 간격 레인을 나눠 타고,
    // 세로 이동은 노드 열 사이 빈 통로로만 한다. 포트도 노드 변에 분산한다.
    // 스킬 선은 영역 이름 아래를 지나지 않게 노드 오른쪽 통로로 먼저 빠져나간다.
    desktop: {
      "iphone>pages": [[244,110],[356,110]],
      "pc>pages": [[244,218],[300,218],[300,126],[356,126]],
      "shortcut>worker": [[244,326],[284,326],[284,164],[640,164],[640,144]],
      "iphone>cdn": [[124,144],[124,156],[1280,156],[1280,144]],
      "pc>cdn": [[244,234],[316,234],[316,396],[1378,396],[1378,126],[1348,126]],
      "pages>worker": [[556,110],[596,110]],
      "worker>d1": [[696,144],[696,184]],
      "worker>weather": [[796,110],[908,110]],
      "worker>yahoo": [[796,126],[852,126],[852,326],[908,326]],
      "newscron>newssrc": [[556,342],[576,342],[576,372],[836,372],[836,218],[908,218]],
      "newscron>workersai": [[556,326],[596,326]],
      "newscron>d1": [[456,292],[456,218],[596,218]],
      "skills>worker": [[400,520],[424,520],[424,388],[576,388],[576,164],[612,164],[612,144]],
      "hook>worker": [[588,504],[588,164],[660,164],[660,144]],
      "groot>worker": [[880,522],[896,522],[896,444],[844,444],[844,164],[760,164],[760,144]],
      "skills>gmail": [[400,536],[432,536],[432,404],[1386,404],[1386,218],[1348,218]],
      "skills>yahoo": [[400,552],[416,552],[416,412],[1008,412],[1008,360]],
      "hook>gcal": [[560,504],[560,428],[1288,428],[1288,360]],
      "groot>github": [[880,538],[992,538]],
      "github>pages": [[1100,504],[1100,436],[292,436],[292,94],[356,94]],
    },
    mobile: {
      "iphone>pages": [[44,118],[12,118],[12,470],[44,470]],
      "pc>pages": [[528,160],[528,332],[300,332],[300,428]],
      "shortcut>worker": [[508,242],[560,242],[560,428]],
      "iphone>cdn": [[44,94],[8,94],[8,840],[528,840],[528,904]],
      "pc>cdn": [[676,118],[712,118],[712,946],[676,946]],
      "pages>worker": [[340,470],[380,470]],
      "worker>d1": [[528,512],[528,532],[440,532],[440,552]],
      "worker>weather": [[676,454],[696,454],[696,816],[192,816],[192,904]],
      "worker>yahoo": [[676,486],[704,486],[704,1248],[320,1248],[320,1236]],
      "newscron>newssrc": [[340,702],[360,702],[360,1070],[340,1070]],
      "newscron>workersai": [[340,718],[380,718]],
      "newscron>d1": [[260,676],[260,636]],
      "skills>worker": [[100,1464],[100,1496],[716,1496],[716,486],[676,486]],
      "hook>worker": [[268,1416],[248,1416],[248,1292],[4,1292],[4,348],[552,348],[552,428]],
      "groot>worker": [[676,1400],[708,1400],[708,470],[676,470]],
      "skills>gmail": [[160,1464],[160,1504],[696,1504],[696,1070],[676,1070]],
      "skills>yahoo": [[44,1432],[16,1432],[16,1308],[192,1308],[192,1236]],
      "hook>gcal": [[452,1440],[472,1440],[472,1284],[600,1284],[600,1236]],
      "groot>github": [[584,1464],[584,1528],[360,1528],[360,1608]],
      "github>pages": [[360,1692],[360,1726],[12,1726],[12,486],[44,486]],
    },
    };
  const roundedPath = (pts) => {
    const f = (n) => Math.round(n * 10) / 10;
    let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1], cur = pts[i], next = pts[i + 1];
      const r = Math.min(14,
        Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) / 2,
        Math.hypot(next[0] - cur[0], next[1] - cur[1]) / 2);
      const inPt = [cur[0] - Math.sign(cur[0] - prev[0]) * r, cur[1] - Math.sign(cur[1] - prev[1]) * r];
      const outPt = [cur[0] + Math.sign(next[0] - cur[0]) * r, cur[1] + Math.sign(next[1] - cur[1]) * r];
      d += ` L${f(inPt[0])},${f(inPt[1])} Q${f(cur[0])},${f(cur[1])} ${f(outPt[0])},${f(outPt[1])}`;
    }
    const last = pts[pts.length - 1];
    return d + ` L${f(last[0])},${f(last[1])}`;
  };
  const edgePath = (a, b) => {
    const route = ROUTES[mobile ? "mobile" : "desktop"][`${a}>${b}`];
    if (route) return roundedPath(route);
    // 경유점이 없는 새 연결은 중간 채널에서 한 번 꺾는 기본 직각으로 그린다
    const A = L.nodes[a], B = L.nodes[b];
    const ca = [A[0] + A[2] / 2, A[1] + A[3] / 2], cb = [B[0] + B[2] / 2, B[1] + B[3] / 2];
    if (Math.abs(cb[0] - ca[0]) >= Math.abs(cb[1] - ca[1])) {
      const sgn = cb[0] >= ca[0] ? 1 : -1;
      const p1 = [ca[0] + sgn * A[2] / 2, ca[1]], p2 = [cb[0] - sgn * B[2] / 2, cb[1]];
      const midX = (p1[0] + p2[0]) / 2;
      return roundedPath(Math.abs(p2[1] - p1[1]) < 2 ? [p1, p2] : [p1, [midX, p1[1]], [midX, p2[1]], p2]);
    }
    const sgn = cb[1] >= ca[1] ? 1 : -1;
    const p1 = [ca[0], ca[1] + sgn * A[3] / 2], p2 = [cb[0], cb[1] - sgn * B[3] / 2];
    const midY = (p1[1] + p2[1]) / 2;
    return roundedPath(Math.abs(p2[0] - p1[0]) < 2 ? [p1, p2] : [p1, [p1[0], midY], [p2[0], midY], p2]);
  };
  const zones = INFRA_ZONES.map((z) => {
    const [x, y, w, h] = L.zones[z.id];
    return `<g class="infra-zone"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14"/></g>`;
  }).join("");
  // 영역 이름은 배경 칩으로 선을 숨기지 않는다. 연결선 라우팅 자체가 이름 영역을 피해서 꺾인다
  const zoneLabels = INFRA_ZONES.map((z) => {
    const [x, y] = L.zones[z.id];
    return `<text class="infra-zone-label" x="${x + 18}" y="${y + 34}">${esc(z.label)}</text>`;
  }).join("");
  const edges = INFRA_EDGES.map(([a, b, kind, label]) => {
    return `<path class="infra-edge infra-edge-${kind}" data-from="${a}" data-to="${b}" d="${edgePath(a, b)}" marker-end="url(#infra-arrow-${kind})"><title>${esc(infraNodeById[a].title)} → ${esc(infraNodeById[b].title)} · ${esc(label)}</title></path>`;
  }).join("");
  const markers = ["req", "auto", "store", "ext"].map((k) =>
    `<marker id="infra-arrow-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="infra-arrow infra-arrow-${k}" d="M0,0 L10,5 L0,10 z"/></marker>`).join("");
  const nodes = INFRA_NODES.map((n) => {
    const [x, y, w, h] = L.nodes[n.id];
    const st = statuses[n.id] || { state: "unknown", label: "측정 근거 없음" };
    const state = INFRA_STATUS_LABEL[st.state] ? st.state : "unknown";
    // 상태 점은 노드 안 우측 상단(펄스 링까지 노드 안에 들어오게 여백 확보).
    // 정상·체크 중은 물결 파동(링 2개가 번갈아 퍼짐), 주의·이상은 정적 점.
    // 헬스체크 불가(확인 불가) 노드(Groot 채팅·Yahoo Finance·Open-Meteo 등)는 점을 아예 표시하지 않는다.
    const cx = x + w - 18, cy = y + 18;
    const dot = state === "unknown" ? "" :
      `<g class="infra-status infra-status-${state}"><title>상태: ${INFRA_STATUS_LABEL[state]} · ${esc(st.label || "")}</title>` +
      ((state === "ok" || state === "checking")
        ? `<g transform="translate(${cx},${cy})"><circle class="infra-status-pulse" cx="0" cy="0" r="9"/><circle class="infra-status-pulse infra-status-pulse-late" cx="0" cy="0" r="9"/></g>`
        : "") +
      `<circle class="infra-status-dot" cx="${cx}" cy="${cy}" r="8"/></g>`;
    // 글자는 노드 가운데 그대로 두고, 긴 이름 두 개(Google Calendar·kdj-lighthouse repo)만
    // 데스크톱에서 글자 크기를 약간 줄여 상태 점과 겹치지 않게 한다 (압축 변환 금지).
    const titleStyle = (n.id === "gcal" || n.id === "github")
      ? ` style="font-size:${mobile ? 24 : 16}px"` : "";
    return `<g class="infra-node" data-infra-node="${n.id}" tabindex="0" role="button" aria-pressed="false" aria-label="${esc(n.title)} 연결 보기${state === "unknown" ? "" : ", 상태 " + INFRA_STATUS_LABEL[state]}">` +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>` +
      `<text class="infra-node-title" x="${x + w / 2}" y="${y + h / 2 - (mobile ? 10 : 4)}" text-anchor="middle"${titleStyle}>${esc(n.title)}</text>` +
      `<text class="infra-node-sub" x="${x + w / 2}" y="${y + h / 2 + (mobile ? 27 : 20)}" text-anchor="middle"${mobile && w < 200 ? ' style="font-size:17px"' : ""}>${esc(n.sub)}</text>${dot}</g>`;
  }).join("");
  return `<svg class="infra-svg${mobile ? " is-mobile" : ""}" viewBox="0 0 ${L.vb[0]} ${L.vb[1]}" role="group" aria-label="인프라 구성도">` +
    `<defs>${markers}</defs>${zones}${edges}${zoneLabels}${nodes}</svg>`;
}

// 노드 상태는 헬스체크·스킬 실행 기록 근거로만 판정한다. 근거 없는 노드는 확인 불가(회색).
function computeInfraStatuses(d, ping, pingMs, hasFont) {
  const h = d.health || {};
  const hx = d.health_extra || {};
  const q = d.quota || {};
  const lim = q.limits || {};
  const newsOk = (hx.news?.recent_26h ?? 0) > 0;
  const skillState = (id) => {
    const sk = (d.skills || []).find((x) => x.id === id);
    if (!sk) return { state: "unknown", label: "실행 기록 없음" };
    return sk.status === "ok" ? { state: "ok", label: `${id} 최근 기록 ${sk.evidence_at || "-"}` }
      : sk.status === "late" ? { state: "bad", label: `${id} 지연 · 직전 기준 ${sk.last_expected_at || "-"}` }
      : sk.status === "due" ? { state: "warn", label: `${id} 실행 대기 · 기준 ${sk.last_expected_at || "-"}` }
      : { state: "unknown", label: `${id} 확인 불가` };
  };
  const skillList = d.skills || [];
  return {
    iphone: d.passkeys > 0 ? { state: "ok", label: `패스키 ${num(d.passkeys, 0)}개 등록` } : { state: "warn", label: "패스키 없음" },
    pc: d.passkeys > 0 ? { state: "ok", label: `패스키 ${num(d.passkeys, 0)}개 등록` } : { state: "warn", label: "패스키 없음" },
    shortcut: hx.shortcut?.tokens > 0
      ? (hx.shortcut?.fresh ? { state: "ok", label: "최근 사용 " + relTime(hx.shortcut.fresh) } : { state: "warn", label: "토큰 있으나 사용 기록 없음" })
      : { state: "bad", label: "단축어 토큰 없음" },
    pages: ping?.ok ? { state: "ok", label: "화면·API 응답 정상" } : { state: "warn", label: "API 핑 실패" },
    worker: ping?.ok ? { state: "ok", label: `API 핑 ${pingMs}ms` } : { state: "bad", label: "API 핑 실패" },
    d1: h.db_ok ? { state: "ok", label: `응답 ${h.db_ms}ms` } : { state: "bad", label: "DB 응답 없음" },
    newscron: newsOk ? { state: "ok", label: "최근 수집 " + relTime(hx.news?.fresh) } : { state: "bad", label: "최근 26시간 수집 없음" },
    workersai: newsOk ? { state: "ok", label: "최근 정리본 저장됨" } : { state: "unknown", label: "최근 정리 기록 없음" },
    newssrc: newsOk ? { state: "ok", label: "최근 수집 원천 응답" } : { state: "unknown", label: "최근 수집 기록 없음" },
    weather: { state: "unknown", label: "헬스체크 측정 없음" },
    yahoo: { state: "unknown", label: "헬스체크 측정 없음" },
    cdn: hasFont ? { state: "ok", label: "이번 로드 폰트 전송됨" } : { state: "unknown", label: "캐시 사용 중이라 측정 불가" },
    gmail: skillState("mo"),
    gcal: skillState("cs"),
    skills: skillList.some((x) => x.status === "late") ? { state: "bad", label: "지연된 스킬 있음" }
      : skillList.some((x) => x.status === "due") ? { state: "warn", label: "실행 대기 스킬 있음" }
      : skillList.some((x) => x.status === "ok") ? { state: "ok", label: "예정 스킬 기록 정상" }
      : { state: "unknown", label: "실행 기록 없음" },
    hook: skillState("cs"),
    groot: { state: "unknown", label: "헬스체크 측정 없음" },
    github: q.pages_builds_used == null ? { state: "unknown", label: "빌드 동기화 기록 없음" }
      : q.pages_builds_used >= (lim.pages_builds_month || 500) * 0.9 ? { state: "warn", label: `이번 달 빌드 ${num(q.pages_builds_used, 0)}회` }
      : { state: "ok", label: `이번 달 빌드 ${num(q.pages_builds_used, 0)}회 동기화됨` },
  };
}
function bindInfra(el, statuses = {}, onRefresh = null) {
  const wrap = el.querySelector(".infra-wrap");
  if (!wrap) return;
  const detail = el.querySelector(".infra-detail");
  let selected = null;
  let currentStatuses = statuses;
  let checking = false;
  const apply = () => {
    const connected = new Set();
    if (selected) {
      connected.add(selected);
      INFRA_EDGES.forEach(([a, b]) => {
        if (a === selected) connected.add(b);
        if (b === selected) connected.add(a);
      });
    }
    wrap.classList.toggle("has-selection", !!selected);
    wrap.querySelectorAll("[data-infra-node]").forEach((g) => {
      const on = connected.has(g.dataset.infraNode);
      g.classList.toggle("is-selected", g.dataset.infraNode === selected);
      g.classList.toggle("is-connected", on && g.dataset.infraNode !== selected);
      g.classList.toggle("is-dim", !!selected && !on);
      g.setAttribute("aria-pressed", String(g.dataset.infraNode === selected));
    });
    wrap.querySelectorAll(".infra-edge").forEach((line) => {
      const on = selected && (line.dataset.from === selected || line.dataset.to === selected);
      line.classList.toggle("is-on", !!on);
      line.classList.toggle("is-dim", !!selected && !on);
    });
    if (detail) {
      if (!selected) {
        detail.textContent = "노드를 누르면 연결된 구성 요소가 강조됩니다. 다시 누르면 해제됩니다.";
      } else {
        const n = infraNodeById[selected];
        const links = INFRA_EDGES
          .filter(([a, b]) => a === selected || b === selected)
          .map(([a, b, , label]) => a === selected
            ? `→ ${infraNodeById[b].title} (${label})`
            : `← ${infraNodeById[a].title} (${label})`);
        const st = currentStatuses[selected];
        detail.textContent = `${n.title} — ${n.desc}` +
          (st && st.state !== "unknown" ? ` · 상태 ${INFRA_STATUS_LABEL[st.state]} (${st.label})` : "") +
          ` · ${links.join(" · ")}`;
      }
    }
  };
  const render = (force = false) => {
    const mobile = wrap.clientWidth > 0 && wrap.clientWidth < 700;
    if (!force && wrap.dataset.mode === String(mobile) && wrap.querySelector("svg")) return;
    wrap.dataset.mode = String(mobile);
    const shown = checking
      ? Object.fromEntries(INFRA_NODES.map((n) => [n.id,
          currentStatuses[n.id]?.state === "unknown"
            ? currentStatuses[n.id]
            : { state: "checking", label: "헬스체크 진행 중입니다" }]))
      : currentStatuses;
    wrap.innerHTML = infraSvgHtml(mobile, shown);
    wrap.querySelectorAll("[data-infra-node]").forEach((g) => {
      const toggle = () => { selected = selected === g.dataset.infraNode ? null : g.dataset.infraNode; apply(); };
      g.addEventListener("click", toggle);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
      });
    });
    wrap.querySelector("svg")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) { selected = null; apply(); }
    });
    apply();
  };
  render();
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => render()).observe(wrap);
  // 카드 우상단 새로고침: 수동 헬스체크. 진행 중에는 버튼·안내·모든 점을 체크 중 상태로 바꾼다.
  const refreshBtn = el.querySelector(".infra-refresh-btn");
  const checkStatus = el.querySelector(".infra-check-status");
  refreshBtn?.addEventListener("click", async () => {
    if (checking || !onRefresh) return;
    checking = true;
    refreshBtn.disabled = true;
    refreshBtn.classList.add("is-checking");
    refreshBtn.setAttribute("aria-busy", "true");
    const label = refreshBtn.querySelector(".infra-refresh-label");
    if (label) label.textContent = "헬스체크 진행 중";
    if (checkStatus) checkStatus.textContent = "헬스체크 진행 중입니다.";
    render(true);
    let failed = false;
    try {
      // 진행 표시가 눈에 보이도록 최소 표시 시간을 둔다
      const [next] = await Promise.all([
        onRefresh(),
        new Promise((r) => setTimeout(r, 700)),
      ]);
      if (next) currentStatuses = next;
    } catch {
      failed = true;
    } finally {
      checking = false;
      refreshBtn.disabled = false;
      refreshBtn.classList.remove("is-checking");
      refreshBtn.removeAttribute("aria-busy");
      if (label) label.textContent = "새로고침";
      if (checkStatus) {
        checkStatus.textContent = failed
          ? "헬스체크에 실패했습니다. 잠시 후 다시 시도해 주세요."
          : "헬스체크 완료 · " + new Date().toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
      }
      render(true);
    }
  });
}

// ---------- 섹션 탭 (기존 seg 탭 패턴, ?tab= 쿼리로 상태 유지) ----------
const ADMIN_TABS = [
  { id: "status", label: "현황" },
  { id: "data", label: "데이터" },
  { id: "security", label: "보안" },
  { id: "history", label: "변경" },
  { id: "skill", label: "스킬" },
  { id: "docs", label: "문서" },
];
const adminTabFromUrl = () => {
  const t = new URLSearchParams(location.search).get("tab");
  // 옛 레지스트리 탭 주소(?tab=registry)는 스킬 탭으로 승계
  if (t === "registry") return "skill";
  return ADMIN_TABS.some((x) => x.id === t) ? t : "status";
};

function bindAdminTabs(el, onTab) {
  const wrap = $(".admin-tabs-wrap", el);
  if (!wrap) return;
  // 탭 줄이 넘칠 때만 끝 페이드 힌트 (모바일 가로 스크롤)
  const fade = () => {
    const max = wrap.scrollWidth - wrap.clientWidth;
    wrap.classList.toggle("fade-r", max > 4 && wrap.scrollLeft < max - 4);
    wrap.classList.toggle("fade-l", wrap.scrollLeft > 4);
  };
  wrap.addEventListener("scroll", fade, { passive: true });
  requestAnimationFrame(() => {
    $(".admin-tabs button.active", el)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    fade();
  });
  $$(".admin-tabs button", el).forEach((b) =>
    b.addEventListener("click", () => {
      const id = b.dataset.adminTab;
      $$(".admin-tabs button", el).forEach((x) => {
        x.classList.toggle("active", x === b);
        x.setAttribute("aria-selected", String(x === b));
      });
      $$("[data-admin-panel]", el).forEach((p) =>
        p.classList.toggle("hidden", p.dataset.adminPanel !== id));
      // 현황도 ?tab=status를 명시한다. 쿼리 없는 /admin은 navigate()의
      // 같은 화면 가드에 걸려 옛 ?tab=가 URL에 남아, 새로고침하면
      // 화면과 다른 탭(예: 데이터)이 다시 열렸다.
      navigateTo(`/admin?tab=${id}`);
      onTab?.(id);
      window.scrollTo({ top: 0 });
      fade();
    }));
}

// ---------- 긴 목록 접기 (기본 5건만, 펼치기 버튼) ----------
const FOLD_SHOWN = 5;
const foldState = { hist: false, registry: false, files: false, err: false, paths: false };
const foldCls = (key) => `fold-list${foldState[key] ? "" : " folded"}`;
const foldBtnHtml = (key, total, label, shown = FOLD_SHOWN) => total > shown
  ? `<button type="button" class="btn fold-toggle" data-fold="${key}" aria-expanded="${foldState[key]}">${
      foldState[key] ? "접기" : `펼치기 · ${label}`}</button>`
  : "";
function bindFold(scope, key, rerender) {
  scope?.querySelector(`[data-fold="${key}"]`)?.addEventListener("click", () => {
    foldState[key] = !foldState[key];
    rerender();
  });
}


// ---------- 변경 기록 · 시점 복원 ----------
const histState = { menu: "", actor: "", q: "", from: "", to: "", page: 1, total: 0, items: [], menus: [] };
const HIST_PAGE = 30;

const ACTION_TAG = { "생성": "tag-green", "수정": "tag-blue", "삭제": "tag-red", "복원": "tag-purple", "배치": "tag-yellow", "배치 초기화": "tag-yellow" };
const ACTOR_TAG = { "사용자": "tag-default", "스킬": "tag-orange", "복원": "tag-purple", "단축어": "tag-blue" };

function histTime(v) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return esc(v || "-");
  return d.toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });
}

function historyCardHtml() {
  return card(
    "변경 기록 · 시점 복원",
    "수정·저장·삭제·배치 등 모든 변경이 기록됩니다. 단건 되돌리기와 그 시점 전으로 돌아가기를 지원합니다 (복원 자체도 기록됨). 복원은 최근 90일 기록만 유지되며, 90일 지난 기록은 자동 정리됩니다",
    `<div class="filters hist-filters">
      <select id="hist-menu"><option value="">전체 메뉴</option></select>
      <select id="hist-actor">
        <option value="">전체 주체</option><option>사용자</option><option>스킬</option><option>단축어</option><option>복원</option>
      </select>
      <input type="search" id="hist-q" class="search-input" placeholder="제목·요약 검색" style="flex:1;min-width:140px">
      <input type="date" id="hist-from" title="시작일">
      <span class="muted">~</span>
      <input type="date" id="hist-to" title="종료일">
    </div>
    <div id="hist-list">${skeletonRows(5)}</div>
    <div id="hist-pager"></div>`
  );
}

function histQuery() {
  const p = new URLSearchParams({ per_page: HIST_PAGE, page: histState.page });
  if (histState.menu) p.set("menu", histState.menu);
  if (histState.actor) p.set("actor", histState.actor);
  if (histState.q) p.set("q", histState.q);
  if (histState.from) p.set("from", new Date(histState.from + "T00:00:00+09:00").toISOString());
  if (histState.to) p.set("to", new Date(histState.to + "T23:59:59+09:00").toISOString());
  return "/api/admin/history?" + p;
}

function renderHistList() {
  const list = $("#hist-list");
  if (!list) return;
  const histFiltered = !!(histState.menu || histState.actor || histState.q || histState.from || histState.to);
  const histCount = listCountHtml(histState.total, { label: histFiltered ? "필터 결과" : "" });
  if (!histState.items.length) {
    list.innerHTML = histCount + '<p class="empty">기록이 없습니다. 이 기능 배포 이후의 변경부터 기록됩니다.</p>';
  } else {
    list.innerHTML = histCount + `<div class="event-list ${foldCls("hist")}">${histState.items.map((h) => `
      <div class="event-item hist-item"><div class="event-main">
        <div class="event-title">${esc(h.summary || h.title || "-")}
          <span class="badge ${ACTION_TAG[h.action] || "tag-default"}">${esc(h.action)}</span>
          <span class="badge ${ACTOR_TAG[h.actor] || "tag-default"}">${esc(h.actor)}</span>
        </div>
        <div class="event-meta">#${h.id} · ${histTime(h.created_at)} · ${esc(h.menu)}${h.restored_from ? ` · 기록 #${h.restored_from} 복원` : ""}</div>
      </div>
      <div class="hist-actions">
        <button class="btn hist-restore" data-id="${h.id}" data-mode="single">되돌리기</button>
        <button class="btn hist-restore" data-id="${h.id}" data-mode="point">이 시점 전으로</button>
      </div></div>`).join("")}</div>`
      + foldBtnHtml("hist", histState.items.length, `${num(histState.items.length, 0)}건 보기`);
    bindFold(list, "hist", renderHistList);
    list.querySelectorAll(".hist-restore").forEach((b) =>
      b.addEventListener("click", () => confirmRestore(Number(b.dataset.id), b.dataset.mode)));
  }
  const pager = $("#hist-pager");
  if (pager && !foldState.hist && histState.items.length > FOLD_SHOWN) {
    pager.innerHTML = "";
  } else if (pager) {
    pager.innerHTML = pagerHtml(histState.page, histState.total, HIST_PAGE);
    bindPager(pager, (p) => {
      histState.page = clampPage(p, histState.total, HIST_PAGE);
      loadHistory(false).then(() =>
        $("#hist-list")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    });
  }
}

let histLoaded = false;
async function loadHistory(reset = true) {
  if (!histLoaded) return;
  if (reset) histState.page = 1;
  try {
    const d = await api(histQuery());
    histState.total = d.total;
    histState.items = d.history;
    if (d.menus?.length) {
      histState.menus = d.menus;
      const sel = $("#hist-menu");
      if (sel) {
        const cur = histState.menu;
        sel.innerHTML = '<option value="">전체 메뉴</option>' +
          d.menus.map((m) => `<option${m === cur ? " selected" : ""}>${esc(m)}</option>`).join("");
      }
    }
  } catch (e) {
    const list = $("#hist-list");
    if (list) list.innerHTML = `<p class="empty">기록 불러오기 실패: ${esc(friendlyErrorMessage(e))}</p>`;
    return;
  }
  renderHistList();
}

async function confirmRestore(id, mode) {
  let pv;
  try {
    pv = await api(`/api/admin/history/${id}/preview?mode=${mode}`);
  } catch (e) {
    showAlert(friendlyErrorMessage(e));
    return;
  }
  const title = mode === "point" ? "이 시점 전으로 돌아가기" : "이 변경 되돌리기";
  const warn = pv.over_limit
    ? `<p class="modal-msg">한 번에 1,000건까지만 복원할 수 있습니다. 더 최근 시점을 선택해주세요.</p>` : "";
  const later = pv.later_same_entity > 0
    ? `<p class="muted">주의: 이 대상은 이후 ${pv.later_same_entity}건 더 변경됐습니다. 되돌리면 그 변경들도 함께 덮어써집니다.</p>` : "";
  openGenericModal({
    title,
    saveLabel: "복원 실행",
    bodyHtml: `
      <p>${mode === "point"
        ? `기록 #${id}를 포함해 그 이후 변경 <b>${num(pv.count, 0)}건</b>을 역순으로 되돌립니다.`
        : `아래 변경 <b>1건</b>만 되돌립니다.`}
      복원 자체도 기록에 남아 다시 되돌릴 수 있습니다.</p>
      ${later}${warn}
      <div class="event-list" style="max-height:300px;overflow:auto;margin-top:12px">
        ${pv.items.map((h) => `<div class="event-item"><div class="event-main">
          <div class="event-title">${esc(h.summary || h.title || "-")}</div>
          <div class="event-meta">#${h.id} · ${histTime(h.created_at)} · ${esc(h.menu)} · ${esc(h.action)} · ${esc(h.actor)}</div>
        </div></div>`).join("")}
        ${pv.count > pv.items.length ? `<p class="muted">…외 ${num(pv.count - pv.items.length, 0)}건</p>` : ""}
      </div>`,
    onSave: async () => {
      if (pv.over_limit) throw new Error("복원 건수가 너무 많습니다.");
      const r = await apiWrite(`/api/admin/history/${id}/restore`, "POST", { mode });
      await showAlert(`${r.restored}건을 복원했습니다. 화면을 새로고침합니다.`);
      location.reload();
    },
  });
}

function bindHistory() {
  const menu = $("#hist-menu"), actor = $("#hist-actor"), q = $("#hist-q");
  const from = $("#hist-from"), to = $("#hist-to");
  if (!menu) return;
  menu.value = histState.menu; actor.value = histState.actor;
  q.value = histState.q; from.value = histState.from; to.value = histState.to;
  menu.addEventListener("change", () => { histState.menu = menu.value; loadHistory(); });
  actor.addEventListener("change", () => { histState.actor = actor.value; loadHistory(); });
  bindSearchInput(q, (v) => { histState.q = v; loadHistory(); });
  from.addEventListener("change", () => { histState.from = from.value; loadHistory(); });
  to.addEventListener("change", () => { histState.to = to.value; loadHistory(); });
  histLoaded = true;
  loadHistory(false);
}


// ---------- 메뉴·스킬 (스킬 탭) ----------
const REG_STATUS = {
  applied: ["적용됨", "tag-green"],
  pending: ["반영 대기", "tag-yellow"],
};
let registryItems = [];

function registryCardHtml() {
  return card(
    "메뉴·스킬",
    "사이트 DB가 설정 정본입니다. 여기서 수정하면 반영 대기 상태로 저장되고, 동기화 에이전트가 실제 스킬 파일·크론에 반영한 뒤 적용됨으로 표시합니다",
    `<div class="filters" style="margin-bottom:12px;justify-content:flex-end;align-items:center">
       <span class="muted" id="reg-pending"></span>
       <button class="btn btn-primary" id="reg-add">+ 스킬 추가</button>
     </div>
     <div id="reg-list">${skeletonRows(5)}</div>`
  );
}

function renderRegistry() {
  const list = $("#reg-list");
  if (!list) return;
  const pending = registryItems.filter((x) => x.status === "pending").length;
  const pendEl = $("#reg-pending");
  if (pendEl) pendEl.textContent = pending ? `반영 대기 ${pending}건 — 동기화 필요` : "전부 적용됨";
  if (!registryItems.length) {
    list.innerHTML = '<p class="empty">등록된 항목이 없습니다</p>';
    return;
  }
  list.innerHTML = `<div class="event-list ${foldCls("registry")}">${registryItems.map((x) => {
    const [stLabel, stCls] = REG_STATUS[x.status] || [x.status, "tag-default"];
    return `<div class="event-item"><div class="event-main">
      <div class="event-title">${esc(x.menu)} · ${esc(x.name)}
        <span class="badge ${stCls}">${esc(stLabel)}</span>
        ${x.skill ? `<span class="badge tag-blue">${esc(x.skill)}</span>` : ""}
      </div>
      <div class="event-meta">${esc(x.data_desc || "-")}</div>
      <div class="event-meta">추가: ${esc(x.add_method || "-")}${x.schedule ? " · 주기: " + esc(x.schedule) : ""}${x.cron_id ? " · 크론: " + esc(x.cron_id) : ""} · 수정 ${histTime(x.updated_at)}</div>
    </div>
    <div class="hist-actions">
      <button class="btn reg-edit" data-id="${x.id}">수정</button>
    </div></div>`;
  }).join("")}</div>`
    + foldBtnHtml("registry", registryItems.length, `전체 ${num(registryItems.length, 0)}건 보기`);
  bindFold(list, "registry", renderRegistry);
  list.querySelectorAll(".reg-edit").forEach((b) =>
    b.addEventListener("click", () => {
      const item = registryItems.find((x) => x.id === Number(b.dataset.id));
      if (item) openRegistryEditor(item);
    }));
}

async function loadRegistry() {
  try {
    const d = await api("/api/registry");
    registryItems = d.registry || [];
  } catch (e) {
    const list = $("#reg-list");
    if (list) list.innerHTML = `<p class="empty">스킬 목록 불러오기 실패: ${esc(friendlyErrorMessage(e))}</p>`;
    return;
  }
  renderRegistry();
}

function openRegistryEditor(item) {
  const isNew = !item;
  const v = (k) => esc(item?.[k] || "");
  openGenericModal({
    title: isNew ? "스킬 추가" : `스킬 수정 · ${item.menu}`,
    saveLabel: isNew ? "등록 (반영 대기)" : "저장 (반영 대기)",
    bodyHtml: `
      <div class="field-row">
        <label class="field"><span>메뉴</span><input id="reg-menu" type="text" value="${v("menu")}" placeholder="예: 주식"></label>
        <label class="field"><span>이름</span><input id="reg-name" type="text" value="${v("name")}" placeholder="예: ts (트레이딩 비서)"></label>
      </div>
      <label class="field"><span>데이터 구성</span><input id="reg-desc" type="text" value="${v("data_desc")}" placeholder="테이블·필드 요약"></label>
      <label class="field"><span>추가 방식</span><input id="reg-method" type="text" value="${v("add_method")}" placeholder="수동 / 스킬 자동 / 복사 등"></label>
      <div class="field-row">
        <label class="field"><span>담당 스킬</span><input id="reg-skill" type="text" value="${v("skill")}" placeholder="예: ts"></label>
        <label class="field"><span>주기</span><input id="reg-schedule" type="text" value="${v("schedule")}" placeholder="예: 평일 16:00"></label>
        <label class="field"><span>크론 ID</span><input id="reg-cron" type="text" value="${v("cron_id")}" placeholder="예: skill-ts"></label>
      </div>
      <label class="field"><span>스킬 파일 경로</span><input id="reg-path" type="text" value="${v("skill_path")}" placeholder="~/workspace/custom-skills/.../SKILL.md"></label>
      <label class="field"><span>스킬 내용 (SKILL.md)</span>
        <textarea id="reg-content" class="md-editor" style="min-height:260px" spellcheck="false">${esc(item?.content || "")}</textarea></label>
      <p class="muted" style="font-size:13px">저장하면 반영 대기 상태가 됩니다. 실제 스킬 파일·크론 반영은 동기화 에이전트가 수행한 뒤 적용됨으로 표시합니다.</p>`,
    onSave: async () => {
      const body = {
        menu: $("#reg-menu").value.trim(),
        name: $("#reg-name").value.trim(),
        data_desc: $("#reg-desc").value.trim() || null,
        add_method: $("#reg-method").value.trim() || null,
        skill: $("#reg-skill").value.trim() || null,
        schedule: $("#reg-schedule").value.trim() || null,
        cron_id: $("#reg-cron").value.trim() || null,
        skill_path: $("#reg-path").value.trim() || null,
        content: $("#reg-content").value || null,
      };
      if (!body.menu || !body.name) throw new Error("메뉴와 이름은 필수입니다.");
      if (isNew) await apiWrite("/api/registry", "POST", body);
      else await apiWrite(`/api/registry/${item.id}`, "PUT", body);
      loadRegistry();
      loadHistory(false);
    },
    onDelete: isNew ? null : async () => {
      await apiWrite(`/api/registry/${item.id}`, "DELETE");
      loadRegistry();
      loadHistory(false);
    },
    deleteLabel: item ? `${item.menu} · ${item.name}` : null,
  });
}

function bindRegistry() {
  $("#reg-add")?.addEventListener("click", () => openRegistryEditor(null));
  loadRegistry();
}

// ---------- 백업 · 세션 보안 ----------
function securityCardHtml() {
  return card(
    "백업 · 세션 보안",
    "전체 데이터 JSON 내보내기·가져오기 복원(패스키·인증 기록 제외)과 전 기기 로그아웃",
    `<div class="filters" style="gap:10px">
      <button class="btn" id="backup-download" type="button">백업 다운로드 (JSON)</button>
      <button class="btn" id="backup-import" type="button">백업 가져오기</button>
      <input type="file" id="backup-import-file" accept="application/json,.json" hidden>
      <button class="btn" id="logout-this" type="button">이 기기 로그아웃</button>
      <button class="btn" id="logout-all" type="button">전 기기 로그아웃</button>
    </div>
    <p class="muted" style="margin-top:12px">전 기기 로그아웃을 실행하면 이 기기를 포함해 모든 로그인 세션이 즉시 무효화됩니다. 패스키는 그대로라 다시 로그인하면 됩니다.</p>
    <div id="passkey-body" style="margin-top:12px">${skeletonRows(2)}</div>`
  );
}

async function loadPasskeys() {
  const box = $("#passkey-body");
  if (!box) return;
  let d;
  try {
    d = await api("/api/admin/passkeys");
  } catch (err) {
    box.innerHTML = `<p class="empty">${esc(friendlyErrorMessage(err))}</p>`;
    return;
  }
  const rows = d.passkeys || [];
  box.innerHTML = `<p class="muted">등록된 패스키 ${rows.length}개 · 모르는 패스키가 있으면 삭제하세요 (마지막 1개는 삭제 불가)</p>`
    + rows.map((r) => `<div class="filters" style="gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px">
        <span class="badge tag-default">…${esc(r.tail)}</span>
        <span class="muted">등록 ${relTime(r.created_at)}${r.transports ? " · " + esc(r.transports) : ""}</span>
        ${rows.length > 1 ? `<button class="btn" type="button" data-passkey-del="${r.id}">삭제</button>` : ""}
      </div>`).join("");
  box.querySelectorAll("[data-passkey-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!await showConfirm("이 패스키를 삭제하면 그 기기로는 더 이상 로그인할 수 없습니다.",
        { title: "패스키 삭제", okLabel: "삭제", danger: true })) return;
      try {
        await apiWrite(`/api/admin/passkeys/${btn.dataset.passkeyDel}`, "DELETE");
        await loadPasskeys();
        loadHistory(false);
      } catch (err) {
        showAlert(friendlyErrorMessage(err));
      }
    });
  });
}

function bindSecurity() {
  loadPasskeys();
  $("#backup-download")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const r = await fetch("/api/admin/backup");
      if (!r.ok) throw new Error("백업 실패 (" + r.status + ")");
      const blob = await r.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      const cd = r.headers.get("content-disposition") || "";
      a.download = (cd.match(/filename="([^"]+)"/) || [])[1] || "kdj-backup.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (err) {
      showAlert(friendlyErrorMessage(err));
    } finally {
      btn.disabled = false;
    }
  });
  $("#backup-import")?.addEventListener("click", () => {
    $("#backup-import-file")?.click();
  });
  $("#backup-import-file")?.addEventListener("change", async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    if (!await showConfirm(
      "백업 파일 내용으로 현재 데이터를 통째로 교체합니다. 패스키와 단축어 토큰은 그대로 유지됩니다. 계속하시겠습니까?",
      { title: "백업 가져오기", okLabel: "복원 실행", danger: true })) return;
    try {
      const text = await file.text();
      const r = await fetch("/api/admin/backup/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: text,
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "복원 실패 (" + r.status + ")");
      showAlert("백업을 복원했습니다. 화면을 새로고침합니다.");
      setTimeout(() => location.reload(), 600);
    } catch (err) {
      showAlert(friendlyErrorMessage(err));
    }
  });
  $("#logout-this")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const r = await fetch("/auth/logout", { method: "POST", redirect: "manual" });
      if (r.status >= 400) throw new Error("로그아웃 실패 (" + r.status + ")");
      location.href = "/login";
    } catch (err) {
      btn.disabled = false;
      showAlert(friendlyErrorMessage(err));
    }
  });
  $("#logout-all")?.addEventListener("click", () => {
    openGenericModal({
      title: "전 기기 로그아웃",
      saveLabel: "로그아웃 실행",
      bodyHtml: `<p>이 기기를 포함해 <b>모든 기기의 로그인 세션</b>이 즉시 무효화됩니다.
        복사된 세션 쿠키가 있어도 더 이상 쓸 수 없습니다. 패스키는 유지되므로 다시 로그인하면 됩니다.</p>`,
      onSave: async () => {
        await apiWrite("/api/admin/logout-all", "POST", {});
        location.href = "/login";
      },
    });
  });
}


// ---------- 단축어 지출 토큰 ----------
function shortcutCardHtml() {
  return card(
    "단축어 토큰",
    "아이폰 단축어가 승인 문자와 혜택 화면 OCR 텍스트를 사이트로 직접 보낼 때 쓰는 전용 토큰 · 지출 추가와 혜택 반영만 가능하고 다른 데이터는 열 수 없음",
    `<div id="shortcut-body">${skeletonRows(2)}</div>`
  );
}

async function loadShortcut() {
  const box = $("#shortcut-body");
  if (!box) return;
  let d;
  try {
    d = await api("/api/admin/shortcut-token");
  } catch (err) {
    box.innerHTML = `<p class="empty">${esc(friendlyErrorMessage(err))}</p>`;
    return;
  }
  const status = d.exists
    ? `<span class="badge tag-green">발급됨</span>
       <span class="muted">발급 ${relTime(d.created_at)} · 마지막 사용 ${d.last_used_at ? relTime(d.last_used_at) : "없음"}</span>`
    : `<span class="badge tag-default">미발급</span>
       <span class="muted">토큰을 발급하면 단축어 자동화를 연결할 수 있습니다</span>`;
  box.innerHTML = `
    <div class="filters" style="gap:10px;align-items:center;flex-wrap:wrap">${status}</div>
    <div class="filters" style="gap:10px;margin-top:12px;flex-wrap:wrap">
      <button class="btn" id="shortcut-issue" type="button">${d.exists ? "재발급" : "토큰 발급"}</button>
      ${d.exists ? '<button class="btn" id="shortcut-revoke" type="button">폐기</button>' : ""}
    </div>
    <div id="shortcut-token-out"></div>
    <p class="muted" style="margin-top:12px">토큰은 발급할 때 한 번만 표시됩니다. 재발급하면 이전 토큰은 바로 무효가 됩니다.</p>`;
  $("#shortcut-issue")?.addEventListener("click", async (e) => {
    if (d.exists && !await showConfirm(
      "재발급하면 이전 토큰은 바로 무효가 되고, 단축어에 새 토큰을 다시 넣어야 합니다.",
      { title: "토큰 재발급", okLabel: "재발급" })) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const r = await apiWrite("/api/admin/shortcut-token", "POST", {});
      const out = $("#shortcut-token-out");
      if (out) {
        out.innerHTML = `
          <div class="filters" style="gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center">
            <code class="mono" id="shortcut-token-val" style="min-width:0;overflow-wrap:anywhere">${esc(r.token)}</code>
            <button class="btn" id="shortcut-copy" type="button">복사</button>
          </div>
          <p class="muted" style="margin-top:8px">지금 복사해서 단축어 헤더에 넣으세요. 이 화면을 벗어나면 다시 볼 수 없습니다.</p>`;
        $("#shortcut-copy")?.addEventListener("click", async (ev) => {
          try {
            await navigator.clipboard.writeText(r.token);
            ev.currentTarget.textContent = "복사됨";
          } catch {
            showAlert("복사에 실패했습니다. 토큰을 길게 눌러 직접 복사해주세요.");
          }
        });
      }
      loadHistory(false);
    } catch (err) {
      showAlert(friendlyErrorMessage(err));
    } finally {
      btn.disabled = false;
    }
  });
  $("#shortcut-revoke")?.addEventListener("click", async () => {
    if (!await showConfirm(
      "토큰을 폐기하면 단축어 자동 기록이 바로 멈춥니다.",
      { title: "토큰 폐기", okLabel: "폐기", danger: true })) return;
    try {
      await apiWrite("/api/admin/shortcut-token", "DELETE");
      await loadShortcut();
      loadHistory(false);
    } catch (err) {
      showAlert(friendlyErrorMessage(err));
    }
  });
}

function bindShortcut() {
  loadShortcut();
}

// ---------- DB 용량 관리 ----------
const NOTE_KIND_ROUTE = {
  qt: "/qt", sermon: "/sermon", resume: "/resume", project: "/projects",
  worklog: "/worklog", briefing: "/briefing", mail: "/mail", admindoc: "/admin?tab=docs",
};
let storageData = null;
const FILES_SHOWN = 2; // 파일 큰 순 목록은 기본 2개만, 펼치기로 전체

function storageCardHtml() {
  return card(
    "DB 용량 관리",
    "데이터 자동 삭제는 하지 않습니다. 변경 기록 90일 보관 정리와 큰 파일 개별 삭제만 제공합니다",
    `<div id="storage-body">${skeletonRows(4)}</div>`
  );
}

function renderStorage() {
  const box = $("#storage-body");
  if (!box || !storageData) return;
  const s = storageData;
  const pct = s.used_pct ?? 0;
  const barCls = pct >= 90 ? "danger" : pct >= (s.warn_pct ?? 50) ? "warn" : "";
  const h = s.history || {};
  const f = s.files || {};
  const topTables = (s.tables || []).slice(0, 8);
  const pruneRange = h.prunable > 0
    ? `${histTime(h.prunable_oldest)} ~ ${histTime(h.prunable_newest)}`
    : "";
  box.innerHTML = `
    ${s.warn ? `<p class="storage-warn">DB 용량이 한도의 ${pct.toFixed(1)}%를 사용 중입니다 (${s.warn_pct}% 초과). 큰 파일과 오래된 변경 기록을 정리해주세요.</p>` : ""}
    <div class="quota-row" style="padding-top:0">
      <div class="quota-head"><span class="quota-name">DB 저장공간</span>
        <span class="quota-vals"><b>${fmtBytes(s.used_bytes)}</b> / ${fmtBytes(s.limit_bytes)} · ${pct < 0.01 && s.used_bytes > 0 ? "<0.01" : pct.toFixed(2)}%</span></div>
      <div class="quota-bar"><div class="quota-fill ${barCls}" style="transform:scaleX(${(Math.max(Math.min(pct, 100), s.used_bytes > 0 ? 0.4 : 0) / 100).toFixed(4)})"></div></div>
      <div class="quota-sub">${s.db_size_bytes != null
        ? "D1 실측 크기 기준"
        : `테이블별 바이트 합산 추정 ${fmtBytes(s.est_bytes)} 기준 (실측 불가)`}
        · 남은 양 ${fmtBytes(Math.max(0, s.limit_bytes - s.used_bytes))} · ${s.warn_pct}% 초과 시 경고</div>
    </div>
    <div class="legend" style="gap:8px;margin-top:12px">
      ${topTables.map((t) => `
        <div class="legend-row"><span class="name mono">${esc(t.name)}</span>
          <span class="amt">${t.rows == null ? "" : num(t.rows, 0) + "행 · "}${fmtBytes(t.bytes)}</span></div>`).join("")}
    </div>
    <p class="muted" style="margin-top:8px">테이블별 용량 ${s.tables_source === "dbstat" ? "페이지 실측" : "텍스트 바이트 합산 추정"} · 상위 ${topTables.length}개</p>

    <h4 class="storage-subhead">변경 기록 보관 (최근 ${h.retention_days ?? 90}일)</h4>
    <p class="muted">전체 ${num(h.total, 0)}건 · 추정 ${fmtBytes(h.total_bytes)}${h.oldest ? " · 가장 오래된 기록 " + histTime(h.oldest) : ""}
      · 복원은 최근 90일 기록만 가능합니다. 90일 지난 기록은 쓰기 시점에 자동 정리됩니다.</p>
    <div class="filters" style="gap:10px;align-items:center;margin-top:8px">
      <button class="btn" id="hist-prune" type="button" ${h.prunable > 0 ? "" : "disabled"}>오래된 변경 기록 정리</button>
      <span class="muted">${h.prunable > 0
        ? `정리 대상 ${num(h.prunable, 0)}건 (${pruneRange}) · 추정 ${fmtBytes(h.prunable_bytes)} 확보`
        : "정리 대상 없음 (90일 지난 기록이 없습니다)"}</span>
    </div>

    <h4 class="storage-subhead">파일 큰 순 (DB 점유 기준 상위 ${(f.largest || []).length}개)</h4>
    <p class="muted">전체 ${num(f.total, 0)}개 · DB 점유 ${fmtBytes(f.total_stored_bytes)}
      · 참조 없음 ${num(f.orphan_count, 0)}개 (${fmtBytes(f.orphan_stored_bytes)}) — 노트·리포트 본문에서 링크되지 않은 파일</p>
    <div class="event-list file-fold-list ${foldCls("files")}" style="margin-top:8px">
      ${(f.largest || []).map((file) => `
        <div class="event-item hist-item file-item"><div class="event-main">
          <div class="event-title file-title">${fileName(file.name)}</div>
          <div class="file-badges">
            <span class="badge tag-blue">DB ${fmtBytes(file.stored_bytes)}</span>
            ${file.size != null ? `<span class="badge">원본 ${fmtBytes(file.size)}</span>` : ""}
            <span class="badge tag-gray">${esc(file.mime || "-")}</span>
            ${file.orphan ? '<span class="badge tag-yellow">참조 없음</span>' : ""}
          </div>
          <div class="event-meta">${relTime(file.created_at)}
            ${file.refs?.length
              ? " · 연결: " + file.refs.map((r) => r.type === "note" && NOTE_KIND_ROUTE[r.kind]
                  ? `<a href="${NOTE_KIND_ROUTE[r.kind]}/${r.id}">${esc(KIND_LABELS[r.kind] || r.kind)} · ${esc(r.title || "-")}</a>`
                  : esc((r.type === "report" ? "리포트" : KIND_LABELS[r.kind] || r.kind) + " · " + (r.title || "-"))
                ).join(", ")
              : ""}</div>
        </div>
        <div class="hist-actions">
          <button class="btn btn-danger file-delete" data-id="${file.id}" type="button">삭제</button>
        </div></div>`).join("") || '<p class="empty">파일이 없습니다</p>'}
    </div>
    ${foldBtnHtml("files", (f.largest || []).length, `상위 ${num((f.largest || []).length, 0)}개 보기`, FILES_SHOWN)}`;
  bindFold(box, "files", renderStorage);
  $("#hist-prune")?.addEventListener("click", confirmPruneHistory);
  box.querySelectorAll(".file-delete").forEach((b) =>
    b.addEventListener("click", () => {
      const file = (storageData.files.largest || [])
        .find((x) => x.id === Number(b.dataset.id));
      if (file) confirmDeleteFile(file);
    }));
}

async function loadStorage() {
  try {
    storageData = await api("/api/admin/storage");
  } catch (e) {
    const box = $("#storage-body");
    if (box) box.innerHTML = `<p class="empty">용량 정보 불러오기 실패: ${esc(friendlyErrorMessage(e))}</p>`;
    return;
  }
  renderStorage();
}

function confirmPruneHistory() {
  const h = storageData?.history || {};
  if (!h.prunable) return;
  openGenericModal({
    title: "오래된 변경 기록 정리",
    saveLabel: "정리 실행",
    bodyHtml: `
      <p><b>${num(h.prunable, 0)}건</b>의 변경 기록을 삭제합니다
        (${histTime(h.prunable_oldest)} ~ ${histTime(h.prunable_newest)},
        추정 ${fmtBytes(h.prunable_bytes)} 확보).</p>
      <p class="muted">최근 ${h.retention_days ?? 90}일 기록은 그대로 유지됩니다.
        삭제된 기록으로는 복원할 수 없으며, 이 정리 자체도 기록에 남습니다.</p>`,
    onSave: async () => {
      const r = await apiWrite("/api/admin/history/prune", "POST", {});
      showAlert(`${num(r.deleted, 0)}건을 정리했습니다.`);
      await loadStorage();
      loadHistory(false);
    },
  });
}

function confirmDeleteFile(file) {
  const refText = file.refs?.length
    ? `<p class="muted">주의: ${file.refs.length}개 문서에서 연결된 파일입니다. 삭제하면 해당 문서의 이미지·링크가 깨집니다.</p>`
    : `<p class="muted">노트·리포트 본문에서 참조되지 않은 파일입니다.</p>`;
  openGenericModal({
    title: "파일 삭제",
    saveLabel: "삭제 실행",
    bodyHtml: `
      <p><b class="file-title">${fileName(file.name)}</b></p>
      <p class="muted">DB 점유 ${fmtBytes(file.stored_bytes)}${file.size != null ? " · 원본 " + fmtBytes(file.size) : ""} · ${esc(file.mime || "-")}</p>
      ${refText}
      <p class="muted">삭제 기록은 남지만 파일 데이터는 보관하지 않아 복원할 수 없습니다.</p>`,
    onSave: async () => {
      await apiWrite(`/api/admin/files/${file.id}`, "DELETE");
      await loadStorage();
      loadHistory(false);
    },
  });
}

function bindStorage() {
  loadStorage();
}

export async function renderAdmin() {
  histLoaded = false;
  const el = $("#view-admin");
  if (!el.querySelector("[data-admin-panel]")) el.innerHTML = viewShellHtml("admin");
  const t0 = performance.now();
  const [d, ping] = await Promise.all([
    api("/api/admin/stats"),
    api("/api/ping").catch(() => null),
  ]);
  const pingMs = Math.round(performance.now() - t0);
  const r = d.requests;
  const h = d.health;

  const noteRows = d.note_kinds.map((n) => ({
    label: KIND_LABELS[n.kind] || n.kind,
    count: n.c,
    fresh: n.fresh,
    extra: `본문 ${num(n.chars, 0)}자`,
  }));
  const menuRows = [
    ...d.menus.map((m) => ({
      label: m.label,
      count: m.count,
      fresh: m.fresh,
      extra: m.bytes != null ? fmtBytes(m.bytes) : m.updated ? "수정 " + relTime(m.updated) : "",
    })),
    ...noteRows,
  ];

  const totalNotes = d.note_kinds.reduce((s, n) => s + n.c, 0);
  const totalChars = d.note_kinds.reduce((s, n) => s + (n.chars || 0), 0);
  const fileMenu = d.menus.find((m) => m.label === "파일");
  const sessionLeft = h.session_exp
    ? Math.max(0, Math.round((h.session_exp - Date.now()) / 86400000)) + "일 남음" : "-";

  const hourlyMap = new Map(r.hourly_today.map((x) => [x.hour, x.c]));
  const hourly = Array.from({ length: 24 }, (_, i) => ({
    label: i + "시", value: hourlyMap.get(i) || 0, tip: "오늘 " + i + "시",
  }));
  const daily = r.daily_14d.map((x) => ({
    label: x.day.slice(5), value: x.c, tip: x.day,
  }));
  const daily30 = (r.daily_30d || r.daily_14d).map((x) => ({
    label: x.day.slice(5), value: x.c, tip: x.day,
  }));
  const reqRanges = {
    day: { label: "하루", items: hourly, desc: "오늘 시간대별 · KST 기준" },
    "14d": { label: "14일", items: daily, desc: "최근 14일 일별" },
    "30d": { label: "한달", items: daily30, desc: "최근 한달 일별" },
  };
  let reqRange = "14d";
  const errDetail = r.errors_detail || [];
  const errMap = new Map(r.errors_14d.map((x) => [x.day, x.c]));
  const errDaily = r.daily_14d.map((x) => ({
    label: x.day.slice(5), value: errMap.get(x.day) || 0, tip: x.day + " 에러",
  }));
  const statusTotal = r.by_status_7d.reduce((s, x) => s + x.c, 0) || 1;
  const barsCfg = adminBarOpts("건");

  // Cloudflare 한도 (자체 집계 근사값, UTC 자정 = KST 오전 9시 리셋)
  const q = d.quota || {};
  const lim = q.limits || {};
  const resetLeftMs = q.reset_at ? new Date(q.reset_at) - Date.now() : null;
  const resetLeft = resetLeftMs == null ? ""
    : resetLeftMs >= 3600000
      ? Math.floor(resetLeftMs / 3600000) + "시간 " + Math.floor((resetLeftMs % 3600000) / 60000) + "분 후"
      : Math.max(1, Math.round(resetLeftMs / 60000)) + "분 후";
  const quotaRow = (name, used, limit, fmt, sub) => {
    const pctUsed = limit ? Math.min(100, (used / limit) * 100) : 0;
    const barCls = pctUsed >= 90 ? "danger" : pctUsed >= 70 ? "warn" : "";
    return `<div class="quota-row">
      <div class="quota-head"><span class="quota-name">${esc(name)}</span>
        <span class="quota-vals"><b>${fmt(used)}</b> / ${fmt(limit)} · ${pctUsed < 0.01 && used > 0 ? "<0.01" : pctUsed.toFixed(2)}%</span></div>
      <div class="quota-bar"><div class="quota-fill ${barCls}" style="transform:scaleX(${(Math.max(pctUsed, used > 0 ? 0.4 : 0) / 100).toFixed(4)})"></div></div>
      <div class="quota-sub">남은 양 ${fmt(Math.max(0, limit - used))}${sub ? " · " + esc(sub) : ""}</div>
    </div>`;
  };
  const fmtCount = (n) => num(n, 0);
  const quotaHtml = card(
    "Cloudflare 한도",
    `Workers Free 플랜 · 일일 한도는 UTC 자정(KST 오전 9시) 리셋${resetLeft ? " · 다음 리셋 " + resetLeft : ""} · 자체 집계 근사값${q.d1_counting_since ? " (D1 카운팅 " + esc(q.d1_counting_since) + "부터)" : ""}`,
    `<div>
      ${quotaRow("Workers 요청 (오늘, UTC)", q.workers_requests_today_utc || 0, lim.workers_requests_day || 100000, fmtCount, "정적 파일 포함 자체 카운팅이라 실제보다 많을 수 있음")}
      ${quotaRow("D1 행 읽기 (오늘, UTC)", q.d1_rows_read_today_utc || 0, lim.d1_rows_read_day || 5000000, fmtCount, `쿼리 ${num(q.d1_queries_today_utc || 0, 0)}회`)}
      ${quotaRow("D1 행 쓰기 (오늘, UTC)", q.d1_rows_written_today_utc || 0, lim.d1_rows_written_day || 100000, fmtCount, "카운팅 기록 자체 포함")}
      ${q.d1_storage_warn ? `<p class="storage-warn">DB 용량이 한도의 ${q.d1_storage_warn_pct ?? 50}%를 초과했습니다. 아래 DB 용량 관리에서 정리해주세요.</p>` : ""}
      ${quotaRow("D1 저장공간 (이 DB)", q.d1_storage_bytes ?? q.d1_storage_est_bytes ?? 0, lim.d1_storage_per_db_bytes || 500 * 1024 ** 2, fmtBytes,
        q.d1_storage_bytes != null
          ? "DB당 500MB · 계정 총 5GB · D1 실측 크기"
          : "DB당 500MB · 계정 총 5GB · 본문/파일/변경 기록 바이트 합산 추정")}
      ${q.pages_builds_used != null
        ? quotaRow("Pages 빌드 (이번 달, UTC)", q.pages_builds_used, lim.pages_builds_month || 500, fmtCount,
            "배포 1회 = 빌드 1회" + (q.pages_usage_synced_at ? " · " + relTime(q.pages_usage_synced_at) + " 동기화" : ""))
        : `<div class="quota-row"><div class="quota-head"><span class="quota-name">Pages 빌드 (이번 달, UTC)</span><span class="quota-vals">확인 불가 / ${fmtCount(lim.pages_builds_month || 500)}회</span></div><div class="quota-sub">동기화 기록이 없습니다</div></div>`}
      ${q.pages_files_used != null
        ? quotaRow("Pages 파일 수 (프로젝트당)", q.pages_files_used, lim.pages_files_per_site || 20000, fmtCount,
            "정적 파일 기준 (_worker 제외)")
        : `<div class="quota-row"><div class="quota-head"><span class="quota-name">Pages 파일 수 (프로젝트당)</span><span class="quota-vals">확인 불가 / ${fmtCount(lim.pages_files_per_site || 20000)}개</span></div><div class="quota-sub">동기화 기록이 없습니다</div></div>`}
    </div>`
  );

  // 성능 실측: 기준선(최적화 전 비인증 실측)과 이번 로드 실측 비교.
  // 측정 조건이 달라 절대 비교는 아니고, 방향 확인용이다.
  const perf = d.perf || {};
  const base = perf.baseline || {};
  const nav = performance.getEntriesByType?.("navigation")?.[0];
  const navTtfb = nav && nav.responseStart > 0
    ? Math.round(nav.responseStart - nav.requestStart) : null;
  const fontRes = (performance.getEntriesByType?.("resource") || [])
    .filter((x) => /pretendard/i.test(x.name));
  const fontBytes = fontRes.reduce((s, x) => s + (x.transferSize || 0), 0);
  const pctDelta = (now, before) =>
    now == null || !before ? null : Math.round(((before - now) / before) * 100);
  const perfBadge = (text, ok = false) =>
    `<span class="badge perf-badge${ok ? " perf-badge-ok" : ""}">${esc(text)}</span>`;
  const perfTile = ({ label, badge, value, unit = "", sub, footLeft, footRight, ratio = null, trend = "" }) => `
    <div class="perf-tile">
      <div class="perf-tile-head"><span class="stat-label">${esc(label)}</span>${badge}</div>
      <div class="perf-value">${esc(value)}${unit ? `<span class="perf-unit">${esc(unit)}</span>` : ""}</div>
      <p class="perf-sub">${esc(sub)}</p>
      ${trend}
      <div class="perf-foot">
        <span>${esc(footLeft)}</span><span class="perf-foot-right">${esc(footRight)}</span>
      </div>
      ${ratio == null ? "" : `<div class="perf-track"><div class="perf-fill" style="transform:scaleX(${Math.min(Math.max(ratio, 0.02), 1).toFixed(4)})"></div></div>`}
    </div>`;
  // 실측 적재는 화면 표시 후 비동기로 보내고(렌더 차단 제거), 완료 시 배지·추이만 갱신한다.
  let perfHist = perf.history || null;
  let perfRecorded = null;
  const perfDailyOf = (hist) => (hist?.daily || []).slice(-14);
  // 체크항목별 추이: 적재된 항목(TTFB·API·DB·통계 집계·폰트 전송량)의 일별 중앙값 + 적재 건수.
  // 워커 크기·홈 초기 API는 고정값이라 적재 대상이 아니어서 추이에서 제외한다.
  const perfMedianOf = (vals) => {
    const a = vals.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
    if (!a.length) return null;
    const mid = Math.floor(a.length / 2);
    return a.length % 2 ? a[mid] : Math.round((a[mid - 1] + a[mid]) / 2);
  };
  // 환율 카드처럼 각 내부 타일 안에 항목값과 선 그래프(스파크라인)를 함께 둔다.
  // 별도 막대그래프 카드는 두지 않는다. 워커 크기·홈 초기 API는 고정값이라 그래프 없이 자리만 맞춘다.
  const perfTrendFor = (key, fmt, daily = perfDailyOf(perfHist)) => {
    const pts = daily
      .filter((x) => Number.isFinite(x[key]))
      .map((x) => ({ x: x.day, y: x[key] }));
    const recent = perfMedianOf(daily.slice(-7).map((x) => x[key]));
    const prev = perfMedianOf(daily.slice(-14, -7).map((x) => x[key]));
    const delta = recent != null && prev ? Math.round(((prev - recent) / prev) * 100) : null;
    const deltaText = delta == null ? "비교 기록 부족"
      : delta >= 0 ? `최근 7일 ${delta}% 개선` : `최근 7일 ${-delta}% 증가`;
    const color = delta == null || delta === 0 ? "var(--down)" : delta > 0 ? "var(--ok)" : "var(--up)";
    return { pts, deltaText, spark: sparkline(pts, { color, fmt }) };
  };
  const perfSpark = (key, fmt, daily = perfDailyOf(perfHist)) => {
    const t = perfTrendFor(key, fmt, daily);
    return `<div class="perf-spark-wrap" data-perf-spark="${esc(key)}">${t.spark}<p class="perf-spark-note">최근 14일 일별 중앙값 · ${esc(t.deltaText)}</p></div>`;
  };
  const perfDbSpark = (daily = perfDailyOf(perfHist)) => {
    const db = perfTrendFor("db_ms", (v) => `${num(v, 0)}ms`, daily);
    const stats = perfTrendFor("stats_ms", (v) => `${num(v, 0)}ms`, daily);
    return `<div class="perf-spark-wrap perf-spark-dual" data-perf-spark="db_stats">
      <div class="perf-spark-mini"><span>DB 응답 · ${esc(db.deltaText)}</span>${db.spark}</div>
      <div class="perf-spark-mini"><span>통계 집계 · ${esc(stats.deltaText)}</span>${stats.spark}</div>
    </div>`;
  };
  const perfFixedSpark = `<div class="perf-spark-wrap"><div class="spark-spacer perf-spark-spacer"></div><p class="perf-spark-note">고정값이라 추이에서 제외합니다</p></div>`;
  const perfBadgeText = (hist) => hist
    ? `오늘 ${hist.today_count}/${hist.daily_limit}건 · 전체 ${num(hist.total, 0)}건`
    : "적재 기록 없음";
  const perfDescText = (recorded) => `기준선은 최적화 전 비인증 실측, 현재는 이번 로드 실측입니다. 조건이 달라 방향 확인용입니다. ${recorded === false ? "오늘 적재 상한(20건)에 도달해 이번 실측은 기록하지 않았습니다." : "관리 화면을 열 때마다 1건씩 적재합니다 (하루 최대 20건 · 365일 보관)."}`;
  const ttfbDelta = pctDelta(navTtfb, base.root_ttfb_ms);
  const workerDelta = pctDelta(base.worker_bytes_after, base.worker_bytes_before);
  const dbMs = perf.current?.db_ms ?? h.db_ms;
  const perfHtml = `
    <section class="card perf-card" aria-label="성능 실측">
      <div class="perf-head">
        <div class="perf-title-wrap">
          <h3 class="card-title">성능 실측</h3>
          ${perfBadge("이번 로드 실측", true)}
        </div>
        <div class="perf-head-badges">
          <span class="badge perf-badge${perfRecorded === true ? " perf-badge-ok" : ""}" id="perf-count-badge">${esc(perfHist ? `오늘 ${perfHist.today_count}/${perfHist.daily_limit}건 · 전체 ${num(perfHist.total, 0)}건` : "적재 기록 없음")}</span>
          <span class="badge perf-baseline">기준선 ${esc(base.measured_at || "-")} 조건 안내</span>
        </div>
      </div>
      <p class="card-desc perf-desc">${esc(perfDescText(perfRecorded))}</p>
      <div class="perf-grid">
        ${perfTile({
          label: "문서 TTFB",
          badge: perfBadge(ttfbDelta == null ? "측정 불가" : ttfbDelta >= 0 ? `↓ ${ttfbDelta}% 개선` : `↑ ${-ttfbDelta}%`, ttfbDelta > 0),
          value: navTtfb == null ? "-" : String(navTtfb), unit: "ms",
          sub: "이번 문서 기준",
          footLeft: `기준 ${base.root_ttfb_ms ?? "-"}ms (홈 302)`,
          footRight: navTtfb == null || base.root_ttfb_ms == null ? "" : `${navTtfb - base.root_ttfb_ms > 0 ? "+" : ""}${navTtfb - base.root_ttfb_ms}ms`,
          trend: perfSpark("ttfb_ms", (v) => `${num(v, 0)}ms`),
        })}
        ${perfTile({
          label: "API 왕복", badge: perfBadge("신규 실측"),
          value: String(pingMs), unit: "ms", sub: "통계 + 핑 합산",
          footLeft: "기준선 없음", footRight: "이번 로드",
          trend: perfSpark("api_ms", (v) => `${num(v, 0)}ms`),
        })}
        ${perfTile({
          label: "DB 응답", badge: perfBadge("신규 실측"),
          value: String(dbMs ?? "-"), unit: "ms",
          sub: `핑 ${dbMs ?? "-"}ms · 통계 집계 ${perf.current?.stats_ms ?? "-"}ms`,
          footLeft: "기준선 없음", footRight: "서버 실측",
          trend: perfDbSpark(),
        })}
        ${perfTile({
          label: "워커 크기",
          badge: perfBadge(workerDelta == null ? "경량화" : `↓ ${workerDelta}% 경량화`, workerDelta > 0),
          value: fmtBytes(base.worker_bytes_after).replace(/KB|MB|B$/, ""),
          unit: fmtBytes(base.worker_bytes_after).match(/KB|MB|B$/)?.[0] || "",
          sub: "폰트·아이콘 분리 후",
          footLeft: `기준 ${fmtBytes(base.worker_bytes_before)} → ${fmtBytes(base.worker_bytes_after)}`,
          footRight: base.worker_bytes_before && base.worker_bytes_after
            ? `${((base.worker_bytes_after / base.worker_bytes_before) * 100).toFixed(1)}% 수준` : "",
          ratio: base.worker_bytes_before && base.worker_bytes_after
            ? base.worker_bytes_after / base.worker_bytes_before : null,
          trend: perfFixedSpark,
        })}
        ${perfTile({
          label: "폰트", badge: perfBadge(fontBytes > 0 ? "CDN 전송" : "캐시됨", true),
          value: "CDN 서브셋", sub: fontBytes > 0 ? `이번 로드 ${fmtBytes(fontBytes)} 전송` : "브라우저 캐시 사용",
          footLeft: `기준 ${fmtBytes(base.font_bytes)} 자체 서빙 ${base.font_ms ?? "-"}ms`,
          footRight: "최적화 완료",
          trend: perfSpark("font_bytes", (v) => fmtBytes(v)),
        })}
        ${perfTile({
          label: "홈 초기 API", badge: perfBadge("구조 유지"),
          value: "병렬 유지", sub: `초기 ${base.home_api_count ?? "-"}개 요청 병렬 처리`,
          footLeft: `기준 ${base.home_api_count ?? "-"}개 병렬`, footRight: "동일 구조",
          trend: perfFixedSpark,
        })}
      </div>
    </section>`;

  // 인프라 구성도(실제 노드·연결선, 클릭 하이라이트) + 전체 헬스체크
  const hx = d.health_extra || {};
  const newsOk = (hx.news?.recent_26h ?? 0) > 0;
  const infraStatuses = computeInfraStatuses(d, ping, pingMs, fontRes.length > 0);
  const infraHtml = `
    <section class="card infra-card" aria-label="인프라 구성도">
      <div class="card-head infra-card-head">
        <div class="infra-card-title">
          <h3 class="card-title">인프라 구성도</h3>
          <p class="card-desc">데이터 정본은 Cloudflare D1 · 인증은 패스키(WebAuthn) · 노드를 누르면 연결이 강조됩니다 · 노드 안 점은 헬스 상태</p>
        </div>
        <div class="infra-refresh-wrap">
          <span class="infra-check-status" role="status" aria-live="polite"></span>
          <button type="button" class="btn infra-refresh-btn" aria-label="인프라 헬스체크 새로고침">
            <span class="infra-refresh-icon" aria-hidden="true">↻</span><span class="infra-refresh-label">새로고침</span>
          </button>
        </div>
      </div>
    <div class="infra-wrap"></div>
    <div class="infra-legend">
      <span><i class="infra-key infra-key-req"></i>사용자 요청</span>
      <span><i class="infra-key infra-key-auto"></i>자동화</span>
      <span><i class="infra-key infra-key-store"></i>저장·배포</span>
      <span><i class="infra-key infra-key-ext"></i>외부 조회</span>
      <span><i class="infra-dot-key infra-dot-ok"></i>정상</span>
      <span><i class="infra-dot-key infra-dot-warn"></i>주의</span>
      <span><i class="infra-dot-key infra-dot-bad"></i>이상</span>
      <span><i class="infra-dot-key infra-dot-checking"></i>체크 중</span>
    </div>
    <p class="muted infra-detail"></p>
    </section>`;
  const healthHtml = card("헬스체크", "서버 " + new Date(d.server_time).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false }) + " KST", `
    <div class="legend" style="gap:12px">
      <div class="legend-row"><span class="name">데이터베이스 (D1)</span>${healthBadge(h.db_ok, h.db_ms + "ms")}</div>
      <div class="legend-row"><span class="name">API 핑</span>${healthBadge(!!ping?.ok, pingMs + "ms")}</div>
      <div class="legend-row"><span class="name">뉴스 크론 (매시 수집)</span>${healthBadge(newsOk, hx.news?.fresh ? "최근 " + relTime(hx.news.fresh) : "수집 기록 없음")}</div>
      <div class="legend-row"><span class="name">단축어 (승인문자·사진)</span><span class="amt">토큰 ${num(hx.shortcut?.tokens, 0)}개 · 최근 사용 ${relTime(hx.shortcut?.fresh)}</span></div>
      <div class="legend-row"><span class="name">로그인 세션</span>${healthBadge(!!h.session_exp, sessionLeft)}</div>
      <div class="legend-row"><span class="name">패스키</span><span class="amt">${num(d.passkeys, 0)}개 등록 · 최근 ${relTime(d.passkey_fresh)}</span></div>
      <div class="legend-row"><span class="name">최근 24시간 에러</span><span class="amt">${num(hx.errors_24h, 0)}건</span></div>
      <div class="legend-row"><span class="name">사용자</span><span class="amt">${num(d.users, 0)}명</span></div>
    </div>`);

  const skillBadge = (st) => st === "ok" ? '<span class="badge tag-green">정상</span>'
    : st === "late" ? '<span class="badge tag-red">지연</span>'
    : st === "due" ? '<span class="badge tag-yellow">실행 대기</span>'
    : '<span class="badge tag-gray">확인 불가</span>';
  const skillsHtml = card("자동 스킬 실행 상태", "정해진 시간에 돌았는지 사이트에 남은 기록으로 확인합니다 · 조회 전용(wb)은 기록이 없어 확인 불가, cs는 변경 시 즉시 훅으로 실행", `
    <div class="legend" style="gap:12px">
      ${(d.skills || []).map((sk) => `
        <div class="legend-row skill-row"><span class="name">${esc(sk.name)} <span class="muted">${esc(sk.schedule)}</span></span>
          <span class="amt">${sk.evidence_at ? "최근 기록 " + esc(sk.evidence_at) : "기록 없음"}${sk.next_expected_at ? " · 다음 예정 " + esc(sk.next_expected_at) : ""}</span>
          ${skillBadge(sk.status)}</div>`).join("") || '<p class="empty">스킬 정보가 없습니다</p>'}
    </div>`);

  // 에러 원인 정리: api_errors를 종류별로 묶은 그룹 + 해석 (서버가 분류해 내려줌)
  const errSummary = d.error_summary || { total_30d: 0, total_7d: 0, groups: [] };
  const errGroups = errSummary.groups || [];
  const errTop = errGroups[0];
  const errSummaryLine = !errSummary.total_30d
    ? "최근 30일 기록된 에러가 없습니다"
    : `최근 30일 ${num(errSummary.total_30d, 0)}건 (7일 ${num(errSummary.total_7d, 0)}건)`
      + (errTop ? ` · 가장 많은 원인은 ${errTop.kind} ${num(errTop.count, 0)}건`
        + ` (${((errTop.count / errSummary.total_30d) * 100).toFixed(0)}%)` : "");
  const errorSummaryHtml = card(
    "에러 원인 정리 (최근 30일)",
    errSummaryLine + " · 같은 원인끼리 묶어 해석한 결과 · 같은 에러 반복 기록은 10분에 1건으로 제한",
    errGroups.length ? `<div class="event-list">
      ${errGroups.map((g) => `
        <div class="event-item"><div class="event-main">
          <div class="event-title">${esc(g.kind)}
            <span class="badge ${g.status >= 500 ? "tag-red" : "tag-yellow"}">${esc(g.root)}${g.status ? " · " + g.status : ""}</span>
            <span class="muted">${num(g.count, 0)}건 · ${((g.count / (errSummary.total_30d || 1)) * 100).toFixed(0)}%</span></div>
          <div class="event-meta">${esc(g.cause)}</div>
          <div class="event-meta">최근 ${relTime(g.last_at)} · 예시: ${esc(g.sample)}</div>
        </div></div>`).join("")}
    </div>` : '<p class="empty">기록된 에러가 없습니다</p>'
  );

  const errorTrendHtml = card("에러 추이 (최근 14일)", "4xx + 5xx · 시간·경로·상태코드별 상세", barChart(errDaily, barsCfg) + (errDetail.length ? `
        <div class="table-wrap resp-table err-detail-wrap${foldState.err ? "" : " folded"}" style="margin-top:12px"><table>
          <thead><tr><th>시각</th><th>경로</th><th>메서드</th><th>상태</th><th>건수</th></tr></thead>
          <tbody>${errDetail.map((x) => `<tr>
            <td class="mono" data-label="시각">${esc(x.day.slice(5))} ${String(x.hour).padStart(2, "0")}시</td>
            <td style="text-align:left" class="mono" data-label="경로">${esc(x.path_group)}</td>
            <td data-label="메서드">${esc(x.method)}</td>
            <td data-label="상태"><span class="badge ${x.status_class === "5xx" ? "tag-red" : "tag-yellow"}">${esc(x.status_class)}</span></td>
            <td data-label="건수">${num(x.c, 0)}건</td></tr>`).join("")}</tbody>
        </table></div>` + foldBtnHtml("err", errDetail.length, `전체 ${num(errDetail.length, 0)}건 보기`, 4)
        : '<p class="empty" style="margin-top:12px">최근 14일 에러가 없습니다</p>'));

  const statusHtml = card("상태코드 (최근 7일)", "2xx 정상 · 3xx 리다이렉트 · 4xx/5xx 에러", `
        <div class="legend" style="gap:12px">
          ${r.by_status_7d.map((x, i) => `
            <div class="legend-row"><span class="dot" style="background:${colorOf(i + 1)}"></span>
              <span class="name">${esc(x.status_class)}</span>
              <span class="amt">${num(x.c, 0)}건</span>
              <span class="pct">${((x.c / statusTotal) * 100).toFixed(1)}%</span></div>`).join("")
            || '<p class="empty">아직 데이터가 없습니다</p>'}
        </div>`);

  const PATHS_SHOWN = 6;
  const pathsHtml = card("경로별 요청 (최근 7일)", "많이 본 메뉴·API 순", `
        <div class="legend paths-list${foldState.paths ? "" : " folded"}" style="gap:10px">
          ${r.by_group_7d.map((x, i) => `
            <div class="legend-row"><span class="dot" style="background:${colorOf(i + 1)}"></span>
              <span class="name">${esc(x.path_group)}</span>
              <span class="pct">${num(x.c, 0)}건</span></div>`).join("")
            || '<p class="empty">아직 데이터가 없습니다</p>'}
        </div>` + (r.by_group_7d.length > PATHS_SHOWN
          ? `<button type="button" class="btn fold-toggle paths-fold-btn" data-fold="paths" aria-expanded="${foldState.paths}">${foldState.paths ? "접기" : `펼치기 · 전체 ${num(r.by_group_7d.length, 0)}건 보기`}</button>`
          : ""));

  const tab = adminTabFromUrl();
  const panel = (id, inner) =>
    `<div class="admin-panel${id === tab ? "" : " hidden"}" data-admin-panel="${id}">${inner}</div>`;
  el.innerHTML = `
    ${pageHead("관리", "사이트 상태·데이터와 보안 관리",
      `<div class="admin-tabs-wrap">${segTabs(ADMIN_TABS, tab,
        { dataAttr: "admin-tab", label: "관리 섹션", mini: false, cls: "admin-tabs" })}</div>`)}
    ${panel("status", `
    <div style="margin-bottom:20px">${infraHtml}</div>
    <div class="grid grid-3-1" style="margin-bottom:20px">
    <div class="card">
      <div class="card-head" style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <h3 class="card-title">요청 추이</h3>
          <p class="card-desc" id="req-range-desc"></p>
        </div>
        <div class="seg" id="req-range" role="tablist" aria-label="요청 추이 범위">
          <button type="button" data-range="day">하루</button>
          <button type="button" data-range="14d" class="active">14일</button>
          <button type="button" data-range="30d">한달</button>
        </div>
      </div>
      <div id="req-chart"></div>
    </div>
    ${pathsHtml}
    </div>
    <div class="grid grid-4">
      ${statCard("오늘 요청", num(r.today, 0) + "건", r.counting_since ? "카운팅 시작 " + esc(r.counting_since) : "카운팅 시작 전")}
      ${statCard("최근 7일 요청", num(r.d7, 0) + "건", "최근 30일 " + num(r.d30, 0) + "건")}
      ${statCard("전체 데이터", num(menuRows.reduce((s, m) => s + (m.count || 0), 0), 0) + "건",
        `노트 ${num(totalNotes, 0)}건 · 본문 ${num(totalChars, 0)}자 · 파일 ${fmtBytes(fileMenu?.bytes)}`)}
      ${statCard("응답 지연", pingMs + "ms", "관리 통계+핑 왕복 기준")}
    </div>
    <div class="stack">${perfHtml}</div>
    <div class="grid grid-2 stack admin-quota-grid">${quotaHtml}<div class="admin-health-col">${healthHtml}<div class="stack">${statusHtml}</div></div></div>
    `)}
    ${panel("data", `
    <div>${storageCardHtml()}</div>
    <div class="grid grid-2 stack">
      ${card("메뉴별 데이터 현황", "건수와 최신 데이터 시각", `
        <div class="event-list">
          ${menuRows.map((m) => `
            <div class="event-item"><div class="event-main">
              <div class="event-title">${esc(m.label)} <span class="muted">${num(m.count, 0)}건</span></div>
              <div class="event-meta">최신 ${relTime(m.fresh)}${m.extra ? " · " + esc(m.extra) : ""}</div>
            </div></div>`).join("")}
        </div>`)}
      ${card("테이블별 행수", "D1 전체", `
        <div class="legend" style="gap:10px">
          ${d.tables.map((t) => `
            <div class="legend-row"><span class="name mono">${esc(t.name)}</span>
              <span class="pct">${t.rows == null ? "-" : num(t.rows, 0) + "행"}</span></div>`).join("")}
        </div>
        <p class="muted" style="margin-top:12px">요청 카운팅은 배포 시점부터 집계되며, 과거 요청 기록은 포함되지 않습니다.</p>`)}
    </div>
    `)}
    ${panel("security", `
    <div>${securityCardHtml()}</div>
    <div class="stack">${shortcutCardHtml()}</div>
    <div class="grid grid-2 stack">${errorSummaryHtml}${errorTrendHtml}</div>
    `)}
    ${panel("history", `
    <div>${historyCardHtml()}</div>
    `)}
    ${panel("skill", `
    <div>${skillsHtml}</div>
    <div class="stack">${registryCardHtml()}</div>
    `)}
    ${panel("docs", `
    <div class="admin-docs-head">
      <div>
        <h3 class="card-title">점검 · 성능실측 문서</h3>
        <p class="card-desc">매주 자동 점검 기록과 수동으로 기록한 시점별 성능실측 스냅샷을 함께 쌓습니다. 오류율은 최근 1시간(또는 기준 시각 초기화 이후)만 반영하고, 성능 컬럼은 기록값(직전 기록 대비 개선치, 양수=개선·음수=악화)이며 기록값 기준으로 정렬합니다.</p>
        <p class="admin-docs-reset-note" data-role="condition-reset-status">${hx.condition_reset_at
          ? `기준 시각 초기화: ${esc(new Date(hx.condition_reset_at.replace(" ", "T") + "Z").toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false }))} KST 이후 오류만 반영 (이전 로그 보존)`
          : ""}</p>
      </div>
      <div class="admin-docs-actions">
        <button type="button" class="btn" data-role="condition-reset">기준 시각 초기화</button>
        <button type="button" class="btn btn-primary" data-role="admin-doc-create">수동 생성</button>
      </div>
    </div>
    <section id="view-admindoc" aria-label="점검 및 성능실측 문서 목록"></section>
    `)}`;
  const paintReqChart = () => {
    const box = $("#req-chart", el);
    if (!box) return;
    box.innerHTML = barChart(reqRanges[reqRange].items, barsCfg);
    $("#req-range-desc", el).textContent = reqRanges[reqRange].desc +
      (r.counting_since ? " · 카운팅 시작 " + r.counting_since + "부터" : "");
    mountLineCharts(box);
    bindTips(box);
  };
  $$("#req-range button", el).forEach((b) =>
    b.addEventListener("click", () => {
      reqRange = b.dataset.range;
      $$("#req-range button", el).forEach((x) => x.classList.toggle("active", x === b));
      paintReqChart();
    }));
  paintReqChart();
  el.querySelector('[data-fold="err"]')?.addEventListener("click", (e) => {
    foldState.err = !foldState.err;
    el.querySelector(".err-detail-wrap")?.classList.toggle("folded", !foldState.err);
    e.currentTarget.setAttribute("aria-expanded", String(foldState.err));
    e.currentTarget.textContent = foldState.err ? "접기" : `펼치기 · 전체 ${num(errDetail.length, 0)}건 보기`;
  });
  el.querySelector('[data-fold="paths"]')?.addEventListener("click", (e) => {
    foldState.paths = !foldState.paths;
    el.querySelector(".paths-list")?.classList.toggle("folded", !foldState.paths);
    e.currentTarget.setAttribute("aria-expanded", String(foldState.paths));
    e.currentTarget.textContent = foldState.paths ? "접기" : `펼치기 · 전체 ${num(r.by_group_7d.length, 0)}건 보기`;
  });
  // 탭 지연 로딩: 활성 탭 데이터만 불러온다. 숨은 탭(데이터 용량·스킬 목록·
  // 주간 문서·변경 기록·패스키·단축어 토큰)은 처음 열 때 1회만 로딩해
  // 현황 새로고침 요청이 11건에서 5건(문서·설정·통계·핑·실측 적재)으로 준다.
  const loadedTabs = new Set();
  const loadAdminTab = (id) => {
    if (loadedTabs.has(id)) return;
    loadedTabs.add(id);
    if (id === "data") bindStorage();
    else if (id === "security") { bindSecurity(); bindShortcut(); }
    else if (id === "history") bindHistory();
    else if (id === "skill") bindRegistry();
    else if (id === "docs") {
      // 주간 문서: 문서 탭을 처음 열 때 이번 주 문서가 없으면 자동 생성(멱등).
      // md 크론이 월요일에 이미 생성하므로 안전망 역할은 유지된다.
      const weeklyEnsure = apiWrite("/api/admin/weekly-doc", "POST", {}, { silent: true })
        .catch(() => null);
      (async () => {
        await weeklyEnsure;
        const { renderAdminDoc } = await import("./notes.js");
        if (el.isConnected && $("#view-admindoc", el)) await renderAdminDoc();
      })();
    }
  };
  bindAdminTabs(el, loadAdminTab);
  bindInfra(el, infraStatuses, async () => {
    const t1 = performance.now();
    const [d2, ping2] = await Promise.all([
      api("/api/admin/stats"),
      api("/api/ping").catch(() => null),
    ]);
    return computeInfraStatuses(d2, ping2, Math.round(performance.now() - t1), fontRes.length > 0);
  });
  bindTips(el);
  $('[data-role="condition-reset"]', el)?.addEventListener("click", async (e) => {
    const ok = await showConfirm(
      "현재 시각을 컨디션 판정 기준 시각으로 설정할까요? 과거 에러 로그는 보존되며, 이후 새로 발생한 오류부터 컨디션 등급에 반영됩니다.",
      { okLabel: "초기화" },
    );
    if (!ok) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await apiWrite("/api/admin/condition-reset", "POST", {}, { silent: true });
      const noteEl = $('[data-role="condition-reset-status"]', el);
      if (noteEl && res?.condition_reset_at) {
        const kstText = new Date(res.condition_reset_at.replace(" ", "T") + "Z")
          .toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
        noteEl.textContent = `기준 시각 초기화: ${kstText} KST 이후 오류만 반영 (이전 로그 보존)`;
      }
    } catch (err) {
      showAlert("기준 시각 초기화에 실패했습니다: " + friendlyErrorMessage(err));
    } finally { btn.disabled = false; }
  });
  $('[data-role="admin-doc-create"]', el)?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const prevLabel = btn.textContent;
    btn.textContent = "측정 중…";
    try {
      const tPing = performance.now();
      const pingOk = await api("/api/ping").then(() => true, () => false);
      const livePingMs = pingOk ? Math.round(performance.now() - tPing) : null;
      await apiWrite("/api/admin/weekly-doc", "POST", {
        manual: true,
        perf: {
          ttfb_ms: navTtfb,
          api_ms: livePingMs,
          font_bytes: fontBytes,
        },
      }, { silent: true });
      const { renderAdminDoc, noteState } = await import("./notes.js");
      const st = noteState("admindoc");
      st.mode = "list"; st.selectedId = null; st.list = null; st.results = null;
      await renderAdminDoc();
    } catch (err) {
      showAlert("성능실측 문서 생성에 실패했습니다: " + friendlyErrorMessage(err));
    } finally {
      btn.textContent = prevLabel;
      btn.disabled = false;
    }
  });
  loadAdminTab(tab);
  // 실측 적재는 첫 표시를 막지 않게 렌더 뒤 백그라운드로 보낸다.
  // 응답이 오면 적재 건수 배지·안내 문구·스파크라인만 부분 갱신한다.
  apiWrite("/api/admin/perf-samples", "POST", {
    ttfb_ms: navTtfb,
    api_ms: pingMs,
    db_ms: perf.current?.db_ms ?? h.db_ms,
    stats_ms: perf.current?.stats_ms,
    font_bytes: fontBytes,
    viewport_w: window.innerWidth,
  }, { silent: true }).then((rec) => {
    if (!el.isConnected || !rec) return;
    const badge = $("#perf-count-badge", el);
    if (badge && rec.history) {
      badge.textContent = perfBadgeText(rec.history);
      badge.classList.toggle("perf-badge-ok", rec.recorded === true);
    }
    const desc = $(".perf-desc", el);
    if (desc) desc.textContent = perfDescText(rec.recorded);
    if (rec.history) {
      const daily = perfDailyOf(rec.history);
      const wrapMap = [
        ["ttfb_ms", () => perfSpark("ttfb_ms", (v) => `${num(v, 0)}ms`, daily)],
        ["api_ms", () => perfSpark("api_ms", (v) => `${num(v, 0)}ms`, daily)],
        ["db_stats", () => perfDbSpark(daily)],
        ["font_bytes", () => perfSpark("font_bytes", (v) => fmtBytes(v), daily)],
      ];
      for (const [key, htmlFn] of wrapMap) {
        const node = $(`[data-perf-spark="${key}"]`, el);
        if (node) node.outerHTML = htmlFn();
      }
      const card = $(".perf-card", el);
      if (card) { mountLineCharts(card); bindTips(card); }
    }
  }).catch(() => { /* 적재 실패 시 기존 추이 유지 */ });
}
