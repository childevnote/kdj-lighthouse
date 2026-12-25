// 운동 기록 투명 배경 PNG 공유 카드 렌더링 및 모달.
// 규칙 정본: ./workout-rules.js (WORKOUT_RULES.share, BODY_SHAPE_GROUPS).
import { $, esc, DOW } from "./core.js";
import { segTabs } from "./components.js";
import { BODY_FRONT, BODY_BACK } from "./body-map.js";
import { syncIndicatorNow } from "./motion.js";
import { openInfoModal } from "./ui.js";
import {
  WORKOUT_RULES, BODY_SHAPE_GROUPS, bodyweightLoadFactor,
  workoutSetVolume, workoutSetLoadLabel, estimateExerciseE1RM,
} from "./workout-rules.js";

const SHARE_FONT = "-apple-system,BlinkMacSystemFont,'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif";
const fmtShareDate = (dateIso) => {
  const d = new Date(dateIso + "T00:00:00");
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${DOW[d.getDay()]}요일`;
};
const approxSharePx = (str, fontSize) => {
  let w = 0;
  for (const ch of String(str || "")) {
    if (ch === " ") w += 0.32;
    else if (/[0-9A-Za-z.,·×\-:%()/]/.test(ch)) w += 0.56;
    else w += 0.96;
  }
  return w * fontSize;
};
const wrapShareItems = (items, fontSize, maxWidth, sep = "  ·  ") => {
  const lines = [];
  let cur = "";
  for (const item of items) {
    const next = cur ? `${cur}${sep}${item}` : item;
    if (cur && approxSharePx(next, fontSize) > maxWidth) {
      lines.push(cur);
      cur = item;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines;
};

export function buildWorkoutShareExercises(exs, bodyWeightKg) {
  const bw = Number(bodyWeightKg);
  const hasBw = Number.isFinite(bw) && bw > 0;
  const hasAnyDone = (exs || []).some(({ sets }) => (sets || []).some((l) => l.done));
  const out = [];
  for (const { name, sets } of exs || []) {
    const sorted = [...(sets || [])].sort((a, b) => a.set_no - b.set_no);
    const doneSets = sorted.filter((l) => l.done);
    const chosen = hasAnyDone ? doneSets : sorted;
    if (!chosen.length) continue;
    const exVol = doneSets.reduce((sum, l) => sum + workoutSetVolume(l, bodyWeightKg), 0);
    const isBwEx = bodyweightLoadFactor(name) != null;
    const volumeText = exVol > 0
      ? `총볼륨 ${Math.round(exVol).toLocaleString("ko-KR")}kg`
      : (isBwEx && !hasBw ? "총볼륨 -" : "");
    const e1rm = estimateExerciseE1RM(doneSets, name);
    const setLabels = chosen.map((l) => {
      const reps = l.reps != null ? `${l.reps}회` : "-";
      return `${l.set_no}세트 ${workoutSetLoadLabel(l)} × ${reps}`;
    });
    out.push({ name, setLabels, volume: Math.round(exVol), volumeText, e1rm });
  }
  return out;
}

export function buildWorkoutShareSvg({
  date, partSummary, volumeNumber, volumeUnit = "kg", volumeText,
  doneSets = 0, streakWeeks = 0, exercises = [], stimulated, theme = "light",
}) {
  const W = WORKOUT_RULES.share.width;
  const PAD = 76;
  const CONTENT_W = W - PAD * 2;
  const isDark = theme === "dark";
  const fg = isDark ? "#111111" : "#ffffff";
  const sub = isDark ? "rgba(17,17,17,0.62)" : "rgba(255,255,255,0.68)";
  const sub2 = isDark ? "rgba(17,17,17,0.82)" : "rgba(255,255,255,0.84)";
  const line = isDark ? "rgba(17,17,17,0.22)" : "rgba(255,255,255,0.22)";
  const bodyBase = isDark ? "rgba(17,17,17,0.82)" : "rgba(14,14,18,0.88)";
  const bodyIdle = isDark ? "rgba(145,145,152,0.68)" : "rgba(128,128,136,0.82)";
  const accent = "#fc4c02";
  const shadow = isDark
    ? "drop-shadow(0 2px 6px rgba(255,255,255,0.32))"
    : "drop-shadow(0 3px 10px rgba(0,0,0,0.45))";

  const intensityOf = (part) => {
    if (stimulated?.has?.(part)) return stimulated.get(part);
    const subs = BODY_SHAPE_GROUPS[part] || [];
    let best = 0;
    for (const s of subs) best = Math.max(best, stimulated?.get?.(s) || 0);
    return best;
  };
  const renderBody = (shapes, offsetX, offsetY, heightPx) => {
    const scale = heightPx / 1024;
    const srcX = shapes === BODY_FRONT ? 150 : 785;
    const paths = shapes.map(({ part, d }) => {
      if (part === "base") return `<path d="${d}" fill="${bodyBase}"/>`;
      const hit = intensityOf(part);
      if (hit > 0) {
        const op = (0.55 + 0.45 * hit).toFixed(2);
        return `<path d="${d}" fill="${accent}" fill-opacity="${op}"/>`;
      }
      return `<path d="${d}" fill="${bodyIdle}"/>`;
    }).join("");
    return `<g transform="translate(${offsetX}, ${offsetY}) scale(${scale.toFixed(5)}) translate(${-srcX}, 0)">${paths}</g>`;
  };

  const dateStr = fmtShareDate(date);
  const dateLabel = esc(dateStr);
  const dateRuleX1 = Math.min(W - PAD - 80, Math.round(PAD + approxSharePx(dateStr, 40) + 32));
  const partLabel = esc(partSummary || "부위 정보 없음");

  let volNum = volumeNumber != null ? String(volumeNumber) : "";
  let volUnit = volumeUnit ?? "";
  if (!volNum && volumeText) {
    const m = String(volumeText).trim().match(/^(.+?)\s*(kg)$/i);
    if (m) { volNum = m[1]; volUnit = m[2]; }
    else { volNum = String(volumeText); volUnit = ""; }
  }
  if (!volNum) { volNum = "-"; volUnit = ""; }

  const streakNum = Number(streakWeeks) || 0;
  const streakSvg = streakNum > 0
    ? `${esc(String(streakNum))}<tspan dx="10" fill="${sub2}" font-size="46" font-weight="700" letter-spacing="0">주째</tspan>`
    : `-`;

  const bodyY = 696;
  const bodyH = 410;
  const bodyPartsSvg = `${renderBody(BODY_FRONT, 234, bodyY, bodyH)}
    ${renderBody(BODY_BACK, 598, bodyY, bodyH)}`;

  let cursorY = bodyY + bodyH + 54;
  const exBlocks = [];
  const exList = Array.isArray(exercises) ? exercises : [];
  if (exList.length) {
    exBlocks.push(`<line x1="${PAD}" y1="${cursorY}" x2="${W - PAD}" y2="${cursorY}" stroke="${line}" stroke-width="2"/>`);
    cursorY += 56;
    for (const item of exList) {
      const nameStr = String(item?.name || "").trim();
      if (!nameStr) continue;
      const metaParts = [];
      if (item.volumeText) metaParts.push(item.volumeText);
      if (item.e1rm != null && Number(item.e1rm) > 0) {
        metaParts.push(`e1RM ${Math.round(Number(item.e1rm)).toLocaleString("ko-KR")}kg`);
      }
      const metaStr = metaParts.join(" · ");
      const sameRowMeta = metaStr
        && (approxSharePx(nameStr, 34) + approxSharePx(metaStr, 24) + 32 <= CONTENT_W);

      exBlocks.push(`<text x="${PAD}" y="${cursorY}" fill="${fg}" font-size="34" font-weight="800" letter-spacing="-0.6">${esc(nameStr)}</text>`);
      if (sameRowMeta) {
        exBlocks.push(`<text x="${W - PAD}" y="${cursorY - 2}" fill="${sub}" font-size="24" font-weight="700" text-anchor="end" letter-spacing="-0.3">${esc(metaStr)}</text>`);
      } else if (metaStr) {
        cursorY += 34;
        exBlocks.push(`<text x="${PAD}" y="${cursorY}" fill="${sub}" font-size="24" font-weight="700" letter-spacing="-0.3">${esc(metaStr)}</text>`);
      }

      cursorY += 40;
      const setLines = wrapShareItems(item.setLabels || [], 25, CONTENT_W, "  ·  ");
      for (const sLine of setLines) {
        exBlocks.push(`<text x="${PAD}" y="${cursorY}" fill="${sub2}" font-size="25" font-weight="600" letter-spacing="-0.3">${esc(sLine)}</text>`);
        cursorY += 38;
      }
      cursorY += 22;
    }
  }

  const H = Math.max(WORKOUT_RULES.share.minHeight, Math.ceil(cursorY + 56));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <g style="filter:${shadow};font-family:${SHARE_FONT}" text-anchor="start">
    <text x="${PAD}" y="112" fill="${sub2}" font-size="40" font-weight="700" letter-spacing="-0.5">${dateLabel}</text>
    <line x1="${dateRuleX1}" y1="98" x2="${W - PAD}" y2="98" stroke="${line}" stroke-width="2"/>
    <text x="${PAD}" y="176" fill="${sub2}" font-size="38" font-weight="600" letter-spacing="-0.5">${partLabel}</text>
    <text x="${PAD}" y="286" fill="${sub}" font-size="34" font-weight="700">총 볼륨</text>
    <text x="${PAD}" y="428" fill="${fg}" font-size="136" font-weight="900" letter-spacing="-3">${esc(volNum)}${volUnit ? `<tspan dx="18" fill="${sub}" font-size="68" font-weight="700" letter-spacing="0">${esc(volUnit)}</tspan>` : ""}</text>
    <text x="${PAD}" y="538" fill="${sub}" font-size="34" font-weight="700">완료 세트</text>
    <text x="${PAD}" y="632" fill="${fg}" font-size="80" font-weight="900" letter-spacing="-1.5">${esc(String(doneSets))}<tspan dx="10" fill="${sub2}" font-size="46" font-weight="700" letter-spacing="0">세트</tspan></text>
    <line x1="496" y1="504" x2="496" y2="650" stroke="${line}" stroke-width="2"/>
    <text x="556" y="538" fill="${sub}" font-size="34" font-weight="700">연속 운동주</text>
    <text x="556" y="632" fill="${fg}" font-size="80" font-weight="900" letter-spacing="-1.5">${streakSvg}</text>
    ${bodyPartsSvg}
    ${exBlocks.join("\n    ")}
  </g>
</svg>`;
}

export async function renderShareSvgToPngBlob(svgStr) {
  const mW = svgStr.match(/\bwidth="(\d+)"/);
  const mH = svgStr.match(/\bheight="(\d+)"/);
  const width = Number(mW?.[1]) || WORKOUT_RULES.share.width;
  const height = Number(mH?.[1]) || WORKOUT_RULES.share.minHeight;
  const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("이미지 렌더링에 실패했습니다."));
      i.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG 생성에 실패했습니다."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function showWorkoutShareModal(basePayload) {
  const { date } = basePayload;
  let shareTheme = "light"; // light = 흰색 글자(어두운 사진 위), dark = 검정 글자(밝은 사진 위)
  let previewUrl = null;
  const revokePreview = () => {
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  };
  openInfoModal({
    title: `${fmtShareDate(date)} 기록 공유`,
    sub: "투명 배경 PNG · 복사해서 사진이나 스토리에 바로 붙여넣기할 수 있습니다.",
    bodyHtml: `
      <div class="workout-share-modal">
        <div class="workout-share-top">
          <span class="workout-share-badge">TRANSPARENT PNG</span>
          <div class="workout-share-theme">${segTabs(
            [{ id: "light", label: "흰색 텍스트" }, { id: "dark", label: "검정 텍스트" }],
            shareTheme, { dataAttr: "workout-share-theme", label: "공유 이미지 텍스트 색상" })}</div>
        </div>
        <div class="workout-share-stage theme-light" data-workout-share-stage>
          <img class="workout-share-preview" data-workout-share-img alt="투명 배경 운동 기록 공유 미리보기">
        </div>
        <div class="workout-share-actions">
          <button type="button" class="btn btn-primary" data-workout-share-copy>클립보드 복사</button>
          <button type="button" class="btn" data-workout-share-download>PNG 다운로드</button>
        </div>
        <p class="card-desc workout-share-status" data-workout-share-status aria-live="polite">사진 배경 밝기에 맞춰 흰색/검정 텍스트를 전환할 수 있습니다.</p>
      </div>`,
  });
  const modal = $("#info-modal");
  modal?.addEventListener("close", revokePreview, { once: true });
  const imgEl = modal?.querySelector("[data-workout-share-img]");
  const stageEl = modal?.querySelector("[data-workout-share-stage]");
  const statusEl = modal?.querySelector("[data-workout-share-status]");
  const copyBtn = modal?.querySelector("[data-workout-share-copy]");
  const dlBtn = modal?.querySelector("[data-workout-share-download]");
  const setStatus = (t) => { if (statusEl) statusEl.textContent = t; };
  const getSvg = () => buildWorkoutShareSvg({ ...basePayload, theme: shareTheme });
  const refreshPreview = () => {
    revokePreview();
    const blob = new Blob([getSvg()], { type: "image/svg+xml;charset=utf-8" });
    previewUrl = URL.createObjectURL(blob);
    if (imgEl) imgEl.src = previewUrl;
    if (stageEl) {
      stageEl.classList.toggle("theme-light", shareTheme === "light");
      stageEl.classList.toggle("theme-dark", shareTheme === "dark");
    }
    modal?.querySelectorAll("[data-workout-share-theme]").forEach((b) => {
      const active = b.dataset.workoutShareTheme === shareTheme;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    syncIndicatorNow(modal?.querySelector(".workout-share-theme .seg"));
  };
  refreshPreview();
  modal?.querySelectorAll("[data-workout-share-theme]").forEach((b) =>
    b.addEventListener("click", () => {
      const next = b.dataset.workoutShareTheme;
      if (!next || next === shareTheme) return;
      shareTheme = next;
      refreshPreview();
    }));
  const triggerDownload = (blob) => {
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = `workout-${date}-${shareTheme}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };
  copyBtn?.addEventListener("click", async () => {
    copyBtn.disabled = true;
    setStatus("투명 PNG 이미지를 생성하는 중입니다.");
    try {
      const pngBlob = await renderShareSvgToPngBlob(getSvg());
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
        setStatus("클립보드에 투명 PNG를 복사했습니다. 스토리나 메신저에 바로 붙여넣기하세요.");
      } else {
        triggerDownload(pngBlob);
        setStatus("이 브라우저는 이미지 클립보드 복사를 지원하지 않아 PNG 파일로 다운로드했습니다.");
      }
    } catch {
      try {
        const pngBlob = await renderShareSvgToPngBlob(getSvg());
        triggerDownload(pngBlob);
        setStatus("클립보드 복사 권한이 없어 PNG 파일로 대신 다운로드했습니다.");
      } catch {
        setStatus("공유 이미지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      copyBtn.disabled = false;
    }
  });
  dlBtn?.addEventListener("click", async () => {
    dlBtn.disabled = true;
    setStatus("투명 PNG를 준비하는 중입니다.");
    try {
      const pngBlob = await renderShareSvgToPngBlob(getSvg());
      triggerDownload(pngBlob);
      setStatus("투명 PNG 파일을 다운로드했습니다.");
    } catch {
      setStatus("PNG 다운로드에 실패했습니다.");
    } finally {
      dlBtn.disabled = false;
    }
  });
}
