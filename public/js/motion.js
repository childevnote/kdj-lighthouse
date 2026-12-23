// 마이크로 인터랙션 (움직임만 추가, 디자인 불변)
// 원칙: 사용자가 뭔가 했을 때만 움직인다 / 자주 누르는 곳부터 /
//       prefers-reduced-motion이면 JS 애니메이션도 끈다 (CSS 쪽은 style.css 말미에서 일괄 차단)

const reduced = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = () =>
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

/* ---------- 2. 탭 활성 표시 슬라이딩 (사이드바 nav · seg) ---------- */
function ensureIndicator(container) {
  let ind = container.querySelector(":scope > .slide-ind");
  if (!ind) {
    ind = document.createElement("span");
    ind.className = "slide-ind no-anim";
    ind.setAttribute("aria-hidden", "true");
    container.prepend(ind);
    container.classList.add("has-slide");
  }
  return ind;
}

const lastIndPos = new Map(); // 재렌더로 인디케이터가 새로 생겨도 이전 자리에서 미끄러져 오게
function syncIndicator(container) {
  const active = container.querySelector(
    ":scope > button.active",
  );
  const isNew = !container.querySelector(":scope > .slide-ind");
  const ind = ensureIndicator(container);
  if (!active || !active.offsetWidth) {
    ind.classList.remove("on");
    return;
  }
  // 탭 집합이 바뀌는 컨테이너(모바일 네브 상위↔하위)는 data-slide-key로
  // 집합별 위치를 따로 기억한다 — 다른 집합 위치에서 가로질러 미끄러지지 않게
  // id 없는 seg가 여럿이면 className이 같아 위치 기록을 공유하게 되고,
  // 서로의 자리에서 미끄러져 오길 반복해 pill이 활성 버튼과 어긋난 채 남는다.
  // segTabs가 붙이는 data-slide-key(용도)나 aria-label로 컨테이너를 구분한다
  const identity = container.id || container.dataset.slideKey ||
    container.getAttribute("aria-label") || container.className;
  const key = identity + "|" +
    (container.id ? container.dataset.slideKey || "" : "");
  const pos = {
    x: active.offsetLeft, y: active.offsetTop,
    w: active.offsetWidth, h: active.offsetHeight,
  };
  // 크기 변화까지 transform(scale)으로만 애니메이션한다 (width/height 전환은
  // 프레임마다 레이아웃을 다시 계산해 120Hz를 못 채운다). 최종 크기로 먼저
  // 맞추고 이전 크기 비율만큼 scale로 눌러둔 뒤 1로 풀어 FLIP처럼 보이게 한다
  const place = (p) => {
    ind.style.width = p.w + "px";
    ind.style.height = p.h + "px";
    ind.style.transform = `translate(${p.x}px, ${p.y}px)`;
  };
  const slideFrom = (prev) => {
    ind.style.width = pos.w + "px";
    ind.style.height = pos.h + "px";
    ind.style.transform =
      `translate(${prev.x}px, ${prev.y}px) scale(${prev.w / pos.w}, ${prev.h / pos.h})`;
    ind.classList.add("no-anim", "on");
    const go = () => {
      ind.classList.remove("no-anim");
      ind.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    };
    if (isNew) {
      // 새로 생긴 인디케이터는 한 프레임 그려진 뒤에야 전환이 걸린다
      requestAnimationFrame(() => requestAnimationFrame(go));
    } else {
      void ind.offsetWidth; // 눌린 상태를 확정하고 바로 전환 시작 (지연 없음)
      go();
    }
  };
  const prev = lastIndPos.get(key);
  const moved = prev && (prev.x !== pos.x || prev.y !== pos.y ||
    prev.w !== pos.w || prev.h !== pos.h);
  if (moved && !reduced() && (isNew || ind.classList.contains("on"))) {
    slideFrom(prev);
  } else if (!ind.classList.contains("on")) {
    // 첫 배치는 미끄러지지 않고 제자리에서 나타난다
    place(pos);
    ind.classList.add("no-anim", "on");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => ind.classList.remove("no-anim")),
    );
  } else {
    place(pos);
  }
  lastIndPos.set(key, pos);
}

// 폰트 교체·레이아웃 변화로 버튼 너비가 바뀌면 인디케이터가 옛 크기에 남는다.
// 컨테이너 크기 변화를 지켜보다가 다시 맞춘다 (인디케이터는 absolute라
// 컨테이너 크기에 영향을 주지 않아 관찰 루프가 생기지 않는다)
let resizeObs = null;
const observed = new WeakSet();
function observeContainer(container) {
  if (!window.ResizeObserver) return;
  if (!resizeObs) {
    resizeObs = new ResizeObserver(() => syncAllIndicators());
  }
  if (!observed.has(container)) {
    observed.add(container);
    resizeObs.observe(container);
  }
}

function syncAllIndicators() {
  document
    .querySelectorAll(".nav, .seg, .mobile-mainnav")
    .forEach((c) => { observeContainer(c); syncIndicator(c); });
}

// 탭 집합 교체처럼 인디케이터가 지워지는 경우, MutationObserver의
// 60ms 지연을 기다리지 않고 같은 프레임에 제자리에 놓는다
export function syncIndicatorNow(container) {
  if (container) syncIndicator(container);
}

/* ---------- 3. 숫자 카운트업 (stat-value · 예산 %) ---------- */
const lastValues = new Map(); // 라벨 -> 직전 값 (값이 바뀌면 그 값부터 이어서 센다)
const NUM_RE = /[+-]?\d[\d,]*(?:\.\d+)?/;

function formatLike(template, value) {
  const decimals = (template.split(".")[1] || "").length;
  const sign = template.startsWith("+") && value > 0 ? "+" : "";
  const body = Math.abs(value).toLocaleString("ko-KR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return sign + (value < 0 ? "-" : "") + body;
}

function countUp(el) {
  el.dataset.counted = "1";
  if (reduced()) return;
  // 숫자가 든 첫 텍스트 노드만 바꾼다 (budget-pct의 <span> 등 마크업 보존)
  const node = [...el.childNodes].find(
    (n) => n.nodeType === 3 && NUM_RE.test(n.textContent),
  );
  if (!node) return;
  const m = node.textContent.match(NUM_RE);
  const target = parseFloat(m[0].replace(/,/g, ""));
  if (!Number.isFinite(target) || target === 0) return;
  const label =
    el.closest(".stat-card")?.querySelector(".stat-label")?.textContent ||
    el.className;
  const from = lastValues.has(label) ? lastValues.get(label) : 0;
  lastValues.set(label, target);
  if (from === target) return;
  const prefix = node.textContent.slice(0, m.index);
  const suffix = node.textContent.slice(m.index + m[0].length);
  const dur = 650;
  const t0 = performance.now();
  const tick = (t) => {
    if (!el.isConnected) return;
    const p = Math.min(1, (t - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    node.textContent =
      prefix + formatLike(m[0], from + (target - from) * eased) + suffix;
    if (p < 1) requestAnimationFrame(tick);
    else node.textContent = prefix + m[0] + suffix; // 원본 표기로 정확히 복귀
  };
  requestAnimationFrame(tick);
}

function scanCountUps() {
  document
    .querySelectorAll(".stat-value:not([data-counted]), .budget-pct:not([data-counted])")
    .forEach((el) => {
      if (el.offsetParent !== null) countUp(el);
    });
}

/* ---------- 6. 카드 스포트라이트 hover ---------- */
function initSpotlight() {
  if (!finePointer()) return;
  let raf = 0;
  document.addEventListener("pointermove", (e) => {
    if (reduced() || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const card = e.target.closest?.(".card, .kb-card");
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", e.clientX - r.left + "px");
      card.style.setProperty("--my", e.clientY - r.top + "px");
    });
  }, { passive: true });
}

/* ---------- 9. 화면 전환: 방향·스태거 없이 짧은 페이드 한 번만 ---------- */
export function animateViewEnter(el) {
  if (!el || reduced()) return;
  el.classList.remove("view-enter-fade");
  void el.offsetWidth; // 리플로우로 애니메이션 재시작
  el.classList.add("view-enter-fade");
  setTimeout(() => el.classList.remove("view-enter-fade"), 200);
}

/* ---------- 초기화: DOM 변화를 지켜보다가 인디케이터·숫자를 맞춘다 ---------- */
export function initMotion() {
  initSpotlight();
  let scheduled = 0;
  const schedule = () => {
    if (scheduled) return;
    scheduled = setTimeout(() => {
      scheduled = 0;
      syncAllIndicators();
      scanCountUps();
    }, 60);
  };
  const isRelevant = (muts) => muts.some((m) => {
    const t = m.target;
    if (!t || t.nodeType !== 1) return false;
    if (t.classList?.contains("slide-ind")) return false;
    if (m.type === "attributes" && t === document.body) return false;
    return true;
  });
  new MutationObserver((muts) => {
    if (isRelevant(muts)) schedule();
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  window.addEventListener("resize", schedule, { passive: true });
  // 웹폰트 로딩이 끝나면 버튼 너비가 바뀔 수 있다
  document.fonts?.ready?.then(schedule).catch(() => {});
  schedule();
}
