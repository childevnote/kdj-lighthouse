// 관리 메뉴 인프라 구성도 · 헬스체크 (admin.js에서 SRP 분리)
import { esc, num } from "../core.js";

// ---------- 인프라 구성도 (실제 노드·연결선, 클릭 시 연결 하이라이트) ----------
export const INFRA_ZONES = [
  { id: "device", label: "사용자 기기" },
  { id: "cf", label: "Cloudflare (운영)" },
  { id: "ext", label: "외부 서비스" },
  { id: "vm", label: "Muse VM (자동화)" },
  { id: "gh", label: "GitHub" },
];
export const INFRA_NODES = [
  { id: "iphone", zone: "device", title: "iPhone 웹앱", sub: "패스키 · SW v5", desc: "홈 화면 웹앱 접속. 해시 번들(/assets/*) SW v5 캐시 우선, API는 매번 서버 조회" },
  { id: "shortcut", zone: "device", title: "iPhone 단축어", sub: "승인문자 · 사진 OCR", desc: "승인문자 원문과 사진 OCR 텍스트를 서버로 직접 전송 (Bearer 토큰)" },
  { id: "pc", zone: "device", title: "PC 브라우저", sub: "패스키 · SW v5", desc: "PC 접속·편집. 해시 번들(/assets/*) SW v5 캐시 우선, 노트·리포트 지연 로드" },
  { id: "pages", zone: "cf", title: "Pages 프론트", sub: "해시 번들 · SW v5", desc: "esbuild 해시 번들(JS 17청크·모듈 CSS 8개, /assets/* immutable 1년 캐시)과 SW v5 서빙. 브라우저가 같은 도메인의 Worker API 호출" },
  { id: "worker", zone: "cf", title: "Worker API", sub: "인증 · API · 버퍼", desc: "패스키(WebAuthn) 인증, 단축어 파싱, 데이터 API(esbuild minify 단일 번들), isolate 메모리 버퍼 텔레메트리" },
  { id: "d1", zone: "cf", title: "D1 데이터베이스", sub: "정본 · 35 인덱스", desc: "일정·지출·주식·노트·운동 등 모든 데이터의 정본 (명시적 인덱스 35개·중복 제거, 버퍼 텔레메트리 배치 적재)" },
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
  { id: "github", zone: "gh", title: "kdj-lighthouse repo", sub: "푸시 → 통합 빌드", desc: "코드 원본(src/worker, public/styles, public/js). main 푸시 시 통합 esbuild 빌드(프론트 JS/CSS + Worker) 자동 배포" },
];
// kind: req(사용자 요청) auto(자동화) store(저장·배포) ext(외부 조회)
export const INFRA_EDGES = [
  ["iphone", "pages", "req", "화면 접속 · SW v5"],
  ["shortcut", "worker", "req", "승인문자·사진 OCR 전송"],
  ["pc", "pages", "req", "화면 접속 · SW v5"],
  ["iphone", "cdn", "ext", "폰트 로드"],
  ["pc", "cdn", "ext", "폰트 로드"],
  ["pages", "worker", "req", "브라우저 API 호출 (같은 도메인)"],
  ["worker", "d1", "store", "읽기·쓰기 · 버퍼 배치"],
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
  ["github", "pages", "store", "esbuild 통합 배포"],
];
// [x, y, w, h] — 데스크톱 / 모바일(좁은 너비) 배치
// 간격 통일 규칙: 노드-노드 간격 40(가로·세로 동일), 노드-영역 경계 간격 24(좌·우·하 동일,
// 상단은 영역 이름 자리라 56), 영역-영역 간격 64, 바깥 여백 20. 노드 높이도 행마다 동일하다.
// 데스크톱 아래 행(자동화+GitHub)은 위 행보다 좁아 가운데 정렬한다 (영역 사이 간격은 동일 64).
export const INFRA_LAYOUT = {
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
export function infraSvgHtml(mobile, statuses = {}) {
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
    const isNarrowHook = mobile && w < 200 && n.id === "hook";
    const titleStyle = (n.id === "gcal" || n.id === "github")
      ? ` style="font-size:${mobile ? 24 : 16}px"`
      : isNarrowHook ? ' style="font-size:16px"' : "";
    const subStyle = isNarrowHook ? ' style="font-size:14px"'
      : (mobile && w < 200 ? ' style="font-size:17px"' : "");
    return `<g class="infra-node" data-infra-node="${n.id}" tabindex="0" role="button" aria-pressed="false" aria-label="${esc(n.title)} 연결 보기${state === "unknown" ? "" : ", 상태 " + INFRA_STATUS_LABEL[state]}">` +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>` +
      `<text class="infra-node-title" x="${x + w / 2}" y="${y + h / 2 - (mobile ? 10 : 4)}" text-anchor="middle"${titleStyle}>${esc(n.title)}</text>` +
      `<text class="infra-node-sub" x="${x + w / 2}" y="${y + h / 2 + (mobile ? 27 : 20)}" text-anchor="middle"${subStyle}>${esc(n.sub)}</text>${dot}</g>`;
  }).join("");
  return `<svg class="infra-svg${mobile ? " is-mobile" : ""}" viewBox="0 0 ${L.vb[0]} ${L.vb[1]}" role="group" aria-label="인프라 구성도">` +
    `<defs>${markers}</defs>${zones}${edges}${zoneLabels}${nodes}</svg>`;
}

// 노드 상태는 헬스체크·스킬 실행 기록 근거로만 판정한다. 근거 없는 노드는 확인 불가(회색).
export function computeInfraStatuses(d, ping, pingMs, hasFont, relTime = (v) => String(v || "-")) {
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
    // ping === undefined는 측정 중, stored는 저장된 최근 측정값(현황 탭은 측정하지 않음),
    // 그 외 null·ok=false는 측정 실패다.
    pages: ping === undefined ? { state: "checking", label: "API 핑 측정 중입니다" }
      : ping?.ok ? { state: "ok", label: ping.stored ? "최근 측정 기록 있음" : "화면·API 응답 정상" }
      : ping?.stored === false ? { state: "unknown", label: "API 핑 측정 기록 없음" }
      : { state: "warn", label: "API 핑 실패" },
    worker: ping === undefined ? { state: "checking", label: "API 핑 측정 중입니다" }
      : ping?.ok ? { state: "ok", label: `${ping.stored ? "최근 API 핑" : "API 핑"} ${pingMs}ms` }
      : ping?.stored === false ? { state: "unknown", label: "API 핑 측정 기록 없음" }
      : { state: "bad", label: "API 핑 실패" },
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
export function bindInfra(el, statuses = {}, onRefresh = null) {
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
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      if (!wrap.isConnected) { ro.disconnect(); return; }
      render();
    });
    ro.observe(wrap);
  }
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
  return {
    update(next) {
      if (!next || checking) return;
      currentStatuses = next;
      render(true);
    },
  };
}
