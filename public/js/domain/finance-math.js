// 공통 도메인 산식 · 브라우저 유틸 (홈·지출 월 예산/카드실적 산식, 스크립트 로더, Blob 다운로드)
import { expenseNet, cardPerfRows, cardPerfTotal, todayIso } from "../core.js";

export const PERF_TIERS = [400000, 700000, 1000000];
export const tierLabel = (v) => `${Math.round(v / 10000)}만`;

// 월별 예산·남은 돈·하루 한도·카드 실적 구간 단일 정본 (홈·지출 화면 공유)
export function computeMonthBudgetStats(rows, month, monthBudget, now = new Date()) {
  const ym = String(month || todayIso().slice(0, 7));
  let totalNet = 0;
  for (const e of rows || []) {
    if (String(e.paid_at || "").slice(0, 7) !== ym) continue;
    totalNet += expenseNet(e);
  }
  const perf = cardPerfTotal(cardPerfRows(rows || [], ym));
  const remain = monthBudget == null ? null : monthBudget - totalNet;
  const remainRatio = monthBudget ? remain / monthBudget : 0;
  const usedRatioRaw = monthBudget ? Math.max(totalNet / monthBudget, 0) : 0;
  const usedRatio = Math.min(usedRatioRaw, 1);
  const isCurMonth = ym === todayIso().slice(0, 7);
  const daysInMonth = new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate();
  const dayLeft = isCurMonth ? daysInMonth - now.getDate() + 1 : 0; // 오늘 포함
  const dailyLimit = isCurMonth && dayLeft > 0 && remain != null ? remain / dayLeft : null;
  const nextTier = PERF_TIERS.find((t) => perf < t) ?? null;
  const curTier = [...PERF_TIERS].reverse().find((t) => perf >= t) ?? null;
  const tierFrom = curTier ?? 0;
  const perfRatio = nextTier
    ? Math.min(Math.max((perf - tierFrom) / (nextTier - tierFrom), 0), 1)
    : 1;
  return {
    totalNet, perf, remain, remainRatio, usedRatioRaw, usedRatio,
    isCurMonth, daysInMonth, dayLeft, dailyLimit,
    nextTier, curTier, perfRatio,
  };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const scriptPromises = {};
export function loadExternalScript(src, globalName, errMsg = src) {
  if (typeof window === "undefined") return Promise.reject(new Error("browser only"));
  if (window[globalName]) return Promise.resolve(window[globalName]);
  scriptPromises[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    const fail = () => {
      delete scriptPromises[src];
      s.remove();
      reject(new Error(errMsg));
    };
    s.onload = () => (window[globalName] ? resolve(window[globalName]) : fail());
    s.onerror = fail;
    document.head.appendChild(s);
  });
  return scriptPromises[src];
}
