// ============================================================================
// Expense & Benefit SMS/OCR Pure Parsers
// ============================================================================
import { kstNow } from "./validate.js";

// 유형 분류 (el_auto_poll.py TYPE_RULES와 동일 순서)
const EXPENSE_TYPE_RULES = [
  [["주점", "호프", "술집", "바", "포차", "이자카야"], "주점"],
  [["스타벅스", "커피", "카페", "투썸", "이디야", "메가커피", "컴포즈"], "커피전문점"],
  [["빵", "베이커리", "파리바게뜨", "뚜레쥬르", "폼드팡", "핫브레드", "단팥"], "베이커리"],
  [["CU", "GS25", "세븐일레븐", "편의점", "이마트24"], "편의점"],
  [["hair", "헤어", "미용", "네일", "피부", "마사지", "스파"], "미용"],
  [["헬스장", "헬스", "피트니스", "필라테스", "요가", "스포츠센터", "레포츠", "수영장"], "스포츠센터"],
  [["약국", "약"], "약국"],
  [["버스", "지하철", "택시", "교통", "티머니", "카카오T"], "교통"],
  [["넷플릭스", "유튜브", "구독", "멜론", "스포티파이"], "구독"],
  [["선물", "기프트"], "선물"],
  [["호텔", "항공", "여행", "숙소", "에어비앤비"], "여행"],
  [["회비", "동호회"], "회비"],
  [["경조사", "축의", "부의"], "경조사"],
  [["넥슨", "스팀", "게임", "쇼핑", "쿠팡", "올리브영", "이랜드", "지모", "네이버페이"], "쇼핑"],
  [["식당", "국수", "치킨", "피자", "햄버거", "분식", "한식", "중식", "일식", "식비",
    "쉐프", "가이오", "우아한형제들", "배민", "요기요", "쿠팡이츠", "용산들"], "식비"],
];

export function classifyExpense(name) {
  for (const [kws, type] of EXPENSE_TYPE_RULES) {
    if (kws.some((k) => name.includes(k))) return type;
  }
  return "기타";
}

// 승인 문자 파싱 (el_auto_poll.py parse_sms 이식).
// 반환: { item } | { skip: "가승인"|"취소" } | { fail: 사유 } — 사유에 원문은 넣지 않는다.
export function parseExpenseSms(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return { fail: "빈 내용" };
  if (t.includes("가승인")) return { skip: "가승인" };
  if (t.includes("취소")) return { skip: "취소" };
  let m = t.match(/(\d{4})[./](\d{1,2})[./](\d{1,2})\s+(\d{1,2}):(\d{2})/);
  let y, mo, d, h, mi;
  if (m) {
    [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
  } else {
    m = t.match(/(?<!\d)(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
    if (!m) return { fail: "일시 없음" };
    y = kstNow().getUTCFullYear();
    [mo, d, h, mi] = m.slice(1, 5).map(Number);
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return { fail: "일시 형식 오류" };
  const amounts = [];
  for (const am of t.matchAll(/(\d[\d,]*)\s*원/g)) {
    const prev = t.slice(Math.max(0, am.index - 3), am.index);
    if (prev.includes("누적") || prev.includes("잔액")) continue;
    amounts.push(Number(am[1].replace(/,/g, "")));
  }
  if (!amounts.length) return { fail: "금액 없음" };
  const rest = t.slice(m.index + m[0].length);
  const name = rest.split(/누적|잔액/)[0].trim();
  if (!name) return { fail: "이름 없음" };
  let method = (t.includes("체크승인") || t.includes("체크카드")) ? "계좌이체" : "신용카드";
  if (name.includes("비바리퍼블리카")) method = "토스페이";
  const pad = (n) => String(n).padStart(2, "0");
  return {
    item: {
      name,
      amount: amounts[0],
      method,
      category: classifyExpense(name),
      paid_at: `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}`,
      taxi: /택시|카카오\s*T/i.test(name),
    },
  };
}


// 사진 OCR 지출 파싱: 토스 상세 내역 / 신한카드 카드이용내역 / KB 계좌 내역 /
// 토스 전체 내역 화면.
// 실제 iOS OCR은 줄 순서가 화면 레이아웃과 다르고 여러 항목이 한 줄로
// 합쳐져 오므로, 줄 단위가 아니라 일시/날짜 앵커 기준 토큰 스트림으로 나눈다.
// 반환: { format: "shinhan"|"kb"|"toss"|null, items: [...] }
export function parsePhotoExpenseOcr(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  const pad = (n) => String(n).padStart(2, "0");
  const items = [];
  let skipped = 0; // 제외·불확실이라 기록하지 않은 후보 수 (응답 진단용)
  if (!flat) return { format: null, items, skipped };
  // 이름 검증: 글자 없는 잔재(상태바 시간·달력 숫자·기호), 너무 긴 덩어리
  // (여러 가맹점이 합쳐진 OCR), 합계/잔액/캐시백 같은 부가 줄은 기록하지 않는다.
  const validName = (name) => !!name && name.length <= 40 &&
    /[가-힣A-Za-z]/.test(name) &&
    !/^(캐시백|적립|적립금|포인트\s*적립|합계|총액|잔액|조회|내역)$/.test(name.trim());
  const validAmount = (a) => Number.isFinite(a) && a > 0 && a <= 50000000;
  const AMT = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)\\s*원|\\d{1,3}(?:,\\d{3})+";
  const amtVal = (s) => Number(s.replace(/[^\d]/g, ""));
  // 이름 정리: 상태바 잔재(시간·퍼센트·기호 나열)와 한자 단독 토큰이
  // 이름 앞에 붙어 읽히는 OCR 쓰레기를 걷어낸다. 정상 이름은 건드리지 않는다.
  const cleanOcrName = (name) => {
    let toks = String(name || "").split(/\s+/).filter(Boolean)
      .filter((t) => !/%/.test(t) && !/^[\u3400-\u9fff]$/.test(t) &&
        !/^[^\p{L}\p{N}]+$/u.test(t));
    while (toks.length > 1 && (/^\d{1,2}:\d{2}$/.test(toks[0]) ||
        /^\d+$/.test(toks[0]))) toks.shift();
    return toks.join(" ").replace(/^[^가-힣A-Za-z0-9(]+/, "").trim();
  };

  // --- 토스 송금 상세 내역 (개별 건) ---
  // 화면 순서대로 유형(송금)·상단 음수 금액·카테고리·이체일시만 본다.
  // 메모·입금처·출금처·최근 거래 합계 등 다른 항목은 읽지 않는다.
  // 송금이면 종류는 계좌이체다. 카테고리는 사이트 유형 목록에 있는
  // 값만 유형으로 쓰고, 없거나 못 읽으면 기타로 기록한다.
  const isTossTransfer = /상\s*세\s*내\s*역/.test(flat) &&
    /이\s*체\s*일\s*시/.test(flat) &&
    (/송\s*금/.test(flat) || /입\s*금\s*처/.test(flat) || /출\s*금\s*처/.test(flat));
  if (isTossTransfer) {
    const transferDiag = (neg = 0, pattern = "NLACD") => ({
      mode: "transfer", dates: 1, labels: 2,
      neg_amounts: neg, pos_amounts: 0, pattern,
    });
    const amountMatch = flat.match(/[-−–—]\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/);
    if (!amountMatch) {
      return { format: "toss-transfer", items, skipped: skipped + 1,
        diag: transferDiag(0, "miss:amount") };
    }
    const amount = amtVal(amountMatch[1]);
    // 제목이 송금이면 이름도 송금이다. 수신자 이름이 제목이면 그 이름을 쓴다.
    const titleSeg = flat.slice(0, amountMatch.index);
    let name = /송\s*금/.test(titleSeg) ? "송금"
      : cleanOcrName(titleSeg
          .replace(/상\s*세\s*내\s*역|숨\s*기\s*기/g, " ")
          .replace(/\bLTE\b|\b5G\b/gi, " "));
    {
      const toks = name.split(/\s+/).filter(Boolean);
      if (toks.length > 1 && /^[A-Za-z]$/.test(toks[0]) &&
          /[가-힣]/.test(toks.slice(1).join(" "))) {
        name = toks.slice(1).join(" ");
      }
    }
    const dtRe =
      /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dtNumRe =
      /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s+(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dt = flat.match(dtRe) || flat.match(dtNumRe);
    // 카테고리는 금액 뒤~이체일시 앞 구간에서 찾는다. 행 순서(라벨→값)든
    // 열 순서(라벨 전부→값 전부)든 카테고리 값이 이 구간에 들어간다.
    const catSeg = flat.slice(amountMatch.index + amountMatch[0].length,
      dt && dt.index > amountMatch.index ? dt.index : undefined);
    const KNOWN_CATEGORIES = ["커피전문점", "스포츠센터", "베이커리", "편의점",
      "주점", "쇼핑", "미용", "약국", "교통", "구독", "선물", "여행", "회비",
      "경조사", "식비", "통신", "기타"];
    const foundCategory = KNOWN_CATEGORIES
      .map((c) => ({ c, i: catSeg.indexOf(c) }))
      .filter((x) => x.i >= 0)
      .sort((a, b) => a.i - b.i || b.c.length - a.c.length)[0]?.c || null;
    if (!dt || !validName(name) || !validAmount(amount)) {
      const miss = [!validName(name) && "name", !validAmount(amount) && "amount",
        !dt && "date"].filter(Boolean).join(",");
      return { format: "toss-transfer", items, skipped: skipped + 1,
        diag: transferDiag(1, `miss:${miss}`) };
    }
    const [y, mo, d] = dt.slice(1, 4).map(Number);
    let h = Number(dt[5]);
    const mi = Number(dt[6]);
    if (dt[4] === "오후" && h < 12) h += 12;
    if (dt[4] === "오전" && h === 12) h = 0;
    const checkDate = new Date(Date.UTC(y, mo - 1, d, h, mi));
    if (checkDate.getUTCFullYear() !== y || checkDate.getUTCMonth() !== mo - 1 ||
        checkDate.getUTCDate() !== d || h > 23 || mi > 59) {
      return { format: "toss-transfer", items, skipped: skipped + 1,
        diag: transferDiag(1, "miss:date") };
    }
    items.push({
      name, amount, method: "계좌이체",
      category: foundCategory || classifyExpense(name),
      paid_at: `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}`,
      taxi: false, dateOnly: false,
      prime: 0, methodAuthoritative: true,
      categoryAuthoritative: !!foundCategory,
    });
    return { format: "toss-transfer", items, skipped,
      diag: transferDiag(1, foundCategory ? "NLACD" : "NLAD") };
  }

  // --- 토스 상세 내역 (개별 건) ---
  // 제목(사용처 이름)·상단 음수 금액·결제방법·결제일시·캐시백만 본다.
  // 카테고리·메모·결제수단·거래 후 잔액·사용처 등 다른 항목은 읽지 않는다.
  const isTossDetail = /상\s*세\s*내\s*역/.test(flat) &&
    /결\s*제\s*방\s*법/.test(flat) && /결\s*제\s*일\s*시/.test(flat);
  if (isTossDetail) {
    const detailDiag = (neg = 0, pos = 0, pattern = "NLAD") => ({
      mode: "detail", dates: 1, labels: 2,
      neg_amounts: neg, pos_amounts: pos, pattern,
    });
    const amountMatch = flat.match(/[-−–—]\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/);
    if (!amountMatch) {
      return { format: "toss-detail", items, skipped: skipped + 1,
        diag: detailDiag(0, 0, "NLD") };
    }
    const amount = amtVal(amountMatch[1]);
    // 제목은 상단 금액 바로 앞 텍스트다. 상태바·화면 제목·아이콘 글자만 걷어낸다.
    let name = cleanOcrName(flat.slice(0, amountMatch.index)
      .replace(/상\s*세\s*내\s*역|숨\s*기\s*기/g, " ")
      .replace(/\bLTE\b|\b5G\b/gi, " "));
    {
      const toks = name.split(/\s+/).filter(Boolean);
      if (toks.length > 1 && /^[A-Za-z]$/.test(toks[0]) &&
          /[가-힣]/.test(toks.slice(1).join(" "))) {
        name = toks.slice(1).join(" ");
      }
    }
    // 라벨 뒤 구간만 본다. 다음 라벨이 나오면 그 앞에서 끊어 다른 항목 값을
    // 끌어오지 않는다.
    const segmentAfter = (labelRe, stopRe) => {
      const lm = flat.match(labelRe);
      if (!lm) return "";
      const rest = flat.slice(lm.index + lm[0].length);
      const stop = rest.search(stopRe);
      return stop >= 0 ? rest.slice(0, stop) : rest;
    };
    // iOS OCR은 행 순서(라벨→값)가 아니라 열 순서(라벨 전부→값 전부,
    // 또는 값→라벨)로 읽을 수 있다. 라벨 뒤 구간이 비면 값들의 상대
    // 순서(결제방법→결제일시→잔액→캐시백)를 앵커로 찾는다. 다른 항목
    // 값(잔액 등)은 앵커로만 세고 기록에는 쓰지 않는다.
    const stopLabels =
      /거래\s*후\s*잔액|캐\s*시\s*백|사\s*용\s*처|더\s*치\s*페\s*이/;
    const dateSeg = segmentAfter(/결\s*제\s*일\s*시/, stopLabels);
    const dtRe =
      /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dtNumRe =
      /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s+(오전|오후)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    const dt = dateSeg.match(dtRe) || dateSeg.match(dtNumRe) ||
      flat.match(dtRe) || flat.match(dtNumRe);
    const methodOf = (seg) => /토스\s*카드/.test(seg) ? "토스카드"
      : /체크\s*카드/.test(seg) ? "계좌이체"
      : /토스\s*페이/.test(seg) ? "토스페이"
      : /카카오\s*페이/.test(seg) ? "카카오페이"
      : /페이스\s*페이/.test(seg) ? "페이스페이"
      : /페이코/.test(seg) ? "페이코"
      : /네이버\s*페이|계좌\s*결제/.test(seg) ? "계좌결제"
      : /계좌\s*이체/.test(seg) ? "계좌이체"
      : /현금/.test(seg) ? "현금"
      : /포인트/.test(seg) ? "포인트"
      : /신용\s*카드|카드/.test(seg) ? "신용카드"
      : null;
    const methodSeg = segmentAfter(/결\s*제\s*방\s*법/,
      new RegExp("결\\s*제\\s*일\\s*시|" + stopLabels.source));
    let method = methodOf(methodSeg);
    if (!method && dt) {
      // 결제방법 값은 값 순서상 결제일시 값 바로 앞이다. 일시 앞 구간에서
      // 가장 뒤에 나오는 방법 키워드가 결제수단이 아니라 결제방법 값이다.
      const before = flat.slice(Math.max(0, dt.index - 80), dt.index);
      const kw = [...before.matchAll(
        /토스\s*카드|체크\s*카드|토스\s*페이|카카오\s*페이|페이스\s*페이|페이코|네이버\s*페이|계좌\s*결제|계좌\s*이체|현금|포인트|신용\s*카드/g)];
      if (kw.length) method = methodOf(kw[kw.length - 1][0]);
    }
    // 결제방법이 체크카드여도 결제수단이 토스뱅크 체크카드면 토스카드다.
    if (method === "계좌이체" && /토스\s*뱅크\s*체크\s*카드/.test(flat)) {
      method = "토스카드";
    }
    const cashbackSeg = segmentAfter(/캐\s*시\s*백/,
      /사\s*용\s*처|더\s*치\s*페\s*이/);
    let cashbackMatch = cashbackSeg.match(
      /\+?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/);
    if (!cashbackMatch) {
      // 값→라벨 순서: 캐시백 라벨 바로 앞 금액이 캐시백 값이다.
      const lm = flat.match(/캐\s*시\s*백/);
      if (lm) {
        const before = flat.slice(Math.max(0, lm.index - 24), lm.index);
        const am = [...before.matchAll(
          /\+?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원\s*$/g)];
        if (am.length) cashbackMatch = am[am.length - 1];
      }
    }
    if (!cashbackMatch && dt && /캐\s*시\s*백/.test(flat)) {
      // 라벨 전부→값 전부 순서: 일시 뒤 양수 금액은 잔액, 그다음이 캐시백.
      // 하나뿐이면 잔액으로 보고 캐시백으로 쓰지 않는다 (안전 모드).
      const after = flat.slice(dt.index + dt[0].length);
      const positives = [...after.matchAll(
        /(?<![-−–—])\+?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원/g)]
      if (positives.length >= 2) cashbackMatch = positives[1];
    }
    const cashback = cashbackMatch
      ? Math.min(amtVal(cashbackMatch[1]), amount) : 0;
    if (!dt || !method || !validName(name) || !validAmount(amount)) {
      const miss = [!validName(name) && "name", !validAmount(amount) && "amount",
        !dt && "date", !method && "method"].filter(Boolean).join(",");
      return { format: "toss-detail", items, skipped: skipped + 1,
        diag: detailDiag(1, cashback ? 1 : 0, `miss:${miss}`) };
    }
    const [y, mo, d] = dt.slice(1, 4).map(Number);
    let h = Number(dt[5]);
    const mi = Number(dt[6]);
    if (dt[4] === "오후" && h < 12) h += 12;
    if (dt[4] === "오전" && h === 12) h = 0;
    const checkDate = new Date(Date.UTC(y, mo - 1, d, h, mi));
    if (checkDate.getUTCFullYear() !== y || checkDate.getUTCMonth() !== mo - 1 ||
        checkDate.getUTCDate() !== d || h > 23 || mi > 59) {
      return { format: "toss-detail", items, skipped: skipped + 1,
        diag: detailDiag(1, cashback ? 1 : 0) };
    }
    items.push({
      name, amount, method, category: classifyExpense(name),
      paid_at: `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}`,
      taxi: /택시|카카오\s*T/i.test(name), dateOnly: false,
      prime: cashback, methodAuthoritative: true,
    });
    return { format: "toss-detail", items, skipped,
      diag: detailDiag(1, cashback ? 1 : 0, cashback ? "NLADC" : "NLAD") };
  }

  // --- 신한카드 카드이용내역 ---
  // 실제 OCR 순서: 가맹점 → 일시 → 본인/일시불/신용 라벨 → 금액 → 다음 가맹점 …
  // (금액이 일시 앞에 오는 순서도 지원). 일시를 앵커로 건별 분리한다.
  const dtRe = /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s+(\d{1,2}):(\d{2})/g;
  const dts = [...flat.matchAll(dtRe)];
  const isShinhan = flat.includes("카드이용내역") || flat.includes("매출전표") ||
    (dts.length >= 1 && /일시불|할부/.test(flat));
  const shinhanDiag = (mode) => {
    const toks = [];
    const re = /(\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}\s+\d{1,2}:\d{2})|(본인\s*\d+\*?|일시불|할부|신용|체크|자동납부)|((?:\d{1,3}(?:,\d{3})+|\d+)\s*원|\d{1,3}(?:,\d{3})+)|(\d+\s*%)|(?<!\d)(\d{1,2}:\d{2})(?!\d)|([\u3400-\u9fff])|(\S+)/g;
    for (const m of flat.matchAll(re)) {
      toks.push(m[1] ? "D" : m[2] ? "L" : m[3] ? "A" : m[4] ? "%" : m[5] ? "t" : m[6] ? "H" : "n");
    }
    return { mode, dates: dts.length,
      labels: (flat.match(/일시불|할부/g) || []).length,
      neg_amounts: 0, pos_amounts: toks.filter((x) => x === "A").length,
      pattern: toks.join("").slice(0, 400) };
  };
  if (isShinhan && !dts.length) return { format: "shinhan", items, skipped, diag: shinhanDiag("none") };
  if (isShinhan && dts.length) {
    const stripLabels = (s) => s
      .replace(/본인\s*\d+\*?/g, " ")
      .replace(/일시불|할부|신용|체크/g, " ")
      .replace(/총\s*\d+\s*건/g, " ")
      .replace(/자동납부|신한슈퍼\s*SOL|분할납부|즉시결제|일부결제금액|이월약정\s*\(?리볼빙\)?/g, " ")
      .replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, " ")
      .replace(/[·•|]/g, " ").replace(/\s+/g, " ").trim();
    const cleanHeader = (s) => stripLabels(s
      .replace(/카드이용내역\s*\(?매출전표\)?/g, " ")
      .replace(/\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}\s*[~\-]\s*\d{1,2}[.\-/]\d{1,2}/g, " ")
      .replace(/분할납부|즉시결제|일부결제금액|이월약정\s*\(?리볼빙\)?/g, " ")
      .replace(/총\s*\d+\s*건/g, " "));
    // 일시 사이 구간들. 구간 i = 일시_i 뒤 ~ 일시_{i+1} 앞 (마지막은 끝까지)
    const segs = dts.map((m, i) => flat.slice(
      m.index + m[0].length,
      i + 1 < dts.length ? dts[i + 1].index : flat.length));
    // 순서 판정: 첫 구간에서 금액 뒤에 가맹점 텍스트가 이어지면 실제 OCR 순서(A),
    // 금액이 구간 끝에 있으면 금액-선행 순서(B).
    let orderA = true;
    {
      const s0 = stripLabels(segs[0]);
      const am = s0.match(new RegExp(AMT));
      if (segs.length > 1) {
        if (am) orderA = s0.slice(am.index + am[0].length).trim().length > 0;
      } else {
        // 단일 건: 일시 뒤 구간에 금액이 있으면 A, 없으면 금액-선행(B)
        orderA = !!am;
      }
    }
    const pre = cleanHeader(flat.slice(0, dts[0].index));
    const parsed = dts.map((m, i) => ({
      y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5],
      check: /체크/.test(segs[i]), cancel: /취소/.test(segs[i]),
      name: "", amount: null,
    }));
    if (orderA) {
      // 첫 가맹점: 헤더/합계 금액을 걷어낸 나머지
      parsed[0].name = pre.replace(new RegExp(AMT, "g"), " ")
        .replace(/\s+/g, " ").trim();
      segs.forEach((seg, i) => {
        const s = stripLabels(seg);
        const am = s.match(new RegExp(AMT));
        if (!am) return;
        parsed[i].amount = amtVal(am[0]);
        if (i + 1 < parsed.length) {
          parsed[i + 1].name = s.slice(am.index + am[0].length)
            .replace(/\s+/g, " ").trim();
        }
      });
    } else {
      // 금액 선행: 헤더 구간 마지막 금액이 첫 건 금액, 그 앞 텍스트가 가맹점
      const preAmts = [...pre.matchAll(new RegExp(AMT, "g"))];
      if (preAmts.length) {
        const last = preAmts[preAmts.length - 1];
        // 금액이 하나뿐이고 그 뒤에 가맹점 텍스트가 이어지면 상단 합계로 보고
        // 첫 건 금액으로 쓰지 않는다 (없는 기록 방지).
        const afterAmt = pre.slice(last.index + last[0].length).trim();
        if (preAmts.length === 1 && afterAmt) { parsed[0].amount = null; }
        else parsed[0].amount = amtVal(last[0]);
        const before = preAmts.length > 1
          ? pre.slice(preAmts[0].index + preAmts[0][0].length, last.index)
          : pre.slice(0, last.index);
        parsed[0].name = before.replace(/\s+/g, " ").trim();
      }
      segs.forEach((seg, i) => {
        if (i + 1 >= parsed.length) return;
        const s = stripLabels(seg);
        const amts = [...s.matchAll(new RegExp(AMT, "g"))];
        if (!amts.length) return;
        const last = amts[amts.length - 1];
        parsed[i + 1].amount = amtVal(last[0]);
        parsed[i + 1].name = s.slice(0, last.index).replace(/\s+/g, " ").trim();
      });
    }
    for (const p of parsed) {
      const name = cleanOcrName((p.name || "").replace(/^[\s·•|]+|[\s·•|]+$/g, "").trim());
      if (!validName(name) || !validAmount(p.amount) || p.cancel) { skipped++; continue; }
      if (p.mo < 1 || p.mo > 12 || p.d < 1 || p.d > 31 || p.h > 23 || p.mi > 59) { skipped++; continue; }
      const method = p.check ? "계좌이체"
        : name.includes("비바리퍼블리카") ? "토스페이" : "신용카드";
      items.push({
        name, amount: p.amount, method, category: classifyExpense(name),
        paid_at: `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`,
        taxi: /택시|카카오\s*T/i.test(name), dateOnly: false,
      });
    }
    const diag = shinhanDiag(orderA ? "A" : "B");
    diag.segs = parsed.map((p) => (p.name || "").split(/\s+/).filter(Boolean).length).join(",");
    return { format: "shinhan", items, skipped, diag };
  }

  // --- KB 계좌 내역 ---
  // 행 구성: 날짜(MM.DD, 같은 날 후속 행은 생략) · 상대 이름 · 출금액(음수) ·
  // 시간(HH:MM) · 잔액(양수). 입금은 양수 금액 + 잔액 순서라 제외하고,
  // 잔액은 거래 금액으로 잡지 않는다. 토큰 스트림 상태 기계로 순서 변형을 흡수한다.
  const kbDateRe = /(?<!\d)(\d{1,2})\.(\d{1,2})(?!\d)/g;
  const kbDates = [...flat.matchAll(kbDateRe)];
  const negAmtReKb = /[-−–—]\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원/;
  const isKb = (/채우기/.test(flat) && /보내기/.test(flat)) ||
    (kbDates.length >= 2 && negAmtReKb.test(flat) && /(?<!\d)\d{1,2}:\d{2}(?!\d)/.test(flat));
  if (isKb) {
    const nowKb = kstNow();
    const yearFor = (mo) => nowKb.getUTCFullYear() +
      (mo === 12 && nowKb.getUTCMonth() === 0 ? -1
        : mo === 1 && nowKb.getUTCMonth() === 11 ? 1 : 0);
    // 제외: 카드 대금 출금(카드 지출과 이중), 자기 계좌 이동, 적금·청약·예금·증권 등 자산 이동
    const KB_EXCLUDE = [
      /신한카드|삼성카드|현대카드|롯데카드|우리카드|하나카드|국민카드|농협카드|BC카드|비씨카드|씨티카드|카드대금/,
      /토뱅|토스뱅크|내\s*계좌|내계좌/,
      /적금|청약|예금|ISA|증권|투자/,
    ];
    const kbMethod = (name) =>
      /토스페이/.test(name) ? "토스페이"
      : /카카오페이/.test(name) ? "카카오페이"
      : /페이스페이/.test(name) ? "페이스페이"
      : /페이코/.test(name) ? "페이코"
      : /네이버페이/.test(name) ? "계좌결제"
      : "계좌이체";
    const tokenRe = /(?<!\d)(\d{1,2})\.(\d{1,2})(?!\d)|(?<!\d)(\d{1,2}):(\d{2})(?!\d)|([-−–—])\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원|(\d{1,3}(?:,\d{3})+|\d+)\s*원/g;
    let curMo = null, curDay = null, pendingName = "", pendingTime = null;
    let lastItem = null, expectBalance = false, swallowTime = false;
    let prevEnd = 0;
    const cleanKbText = (s) => s
      .replace(/채우기|보내기/g, " ")
      .replace(/(?<![가-힣])전체(?![가-힣])/g, " ")
      .replace(/[·•|]/g, " ").replace(/\s+/g, " ").trim();
    for (const tk of flat.matchAll(tokenRe)) {
      const gap = cleanKbText(flat.slice(prevEnd, tk.index));
      prevEnd = tk.index + tk[0].length;
      if (gap) {
        // 새 상대 이름이 시작되면 직전 행의 시간/잔액 대기는 끝난다
        pendingName = pendingName ? `${pendingName} ${gap}` : gap;
        lastItem = null; expectBalance = false; swallowTime = false;
      }
      if (tk[1] !== undefined) { // 날짜 MM.DD: 새 행 시작, 앞 텍스트(계좌명 등)는 버린다
        const mo = Number(tk[1]), d = Number(tk[2]);
        if (mo < 1 || mo > 12 || d < 1 || d > 31) continue; // 날짜 아닌 숫자 조합은 무시
        curMo = mo; curDay = d;
        pendingName = ""; pendingTime = null; lastItem = null;
        expectBalance = false; swallowTime = false;
      } else if (tk[3] !== undefined) { // 시간 HH:MM
        const h = Number(tk[3]), mi = Number(tk[4]);
        if (h > 23 || mi > 59) continue;
        if (swallowTime) { swallowTime = false; continue; }
        if (lastItem && !lastItem.time) lastItem.time = [h, mi];
        else if (!pendingTime) pendingTime = [h, mi];
      } else if (tk[5] !== undefined) { // 음수 금액 = 출금
        const name = pendingName.trim();
        pendingName = "";
        expectBalance = true; swallowTime = false;
        lastItem = null;
        if (!validName(name) || !validAmount(amtVal(tk[6])) || curMo == null) {
          skipped++; pendingTime = null; swallowTime = true; continue;
        }
        if (KB_EXCLUDE.some((re) => re.test(name))) {
          skipped++; pendingTime = null; swallowTime = true; continue;
        }
        const item = {
          name, amount: amtVal(tk[6]), method: kbMethod(name),
          category: classifyExpense(name),
          mo: curMo, day: curDay, time: pendingTime, dateOnly: false,
        };
        pendingTime = null;
        items.push(item);
        lastItem = item;
      } else { // 양수 금액: 잔액이거나 입금
        if (expectBalance) { expectBalance = false; continue; }
        if (pendingName) { // 입금 행: 이름·시간·잔액까지 통째로 건너뛴다
          skipped++;
          pendingName = ""; pendingTime = null;
          expectBalance = true; swallowTime = true; lastItem = null;
        }
      }
    }
    const kbItems = items.splice(0).map((it) => {
      const [h, mi] = it.time || [0, 0];
      return {
        name: it.name, amount: it.amount, method: it.method, category: it.category,
        paid_at: `${yearFor(it.mo)}-${pad(it.mo)}-${pad(it.day)}T${pad(h)}:${pad(mi)}`,
        taxi: /택시|카카오\s*T/i.test(it.name), dateOnly: !it.time,
      };
    });
    return { format: "kb", items: kbItems, skipped };
  }

  // --- 토스 전체 내역 (단순 모델) ---
  // 규칙은 세 가지뿐이다.
  // 1) 결제수단 라벨이 항목 경계다. 라벨 앞 텍스트 구간이 그 항목 이름이고,
  //    구분자(|) 뒤 부가 문구는 버린다. 부가 문구 뒤에 다음 가맹점명이
  //    이어져 한 구간에 합쳐 읽히면 구간을 나눠 각각 항목으로 센다.
  // 2) 금액은 등장 순서대로 항목에 1:1 배정한다. 열 단위 OCR이면 금액 열이
  //    뒤에 몰려 있고, 교대 순서면 항목 바로 뒤에 온다. 어느 쪽이든 순서가
  //    같으므로 같은 규칙으로 맞는다. 라벨보다 먼저 나오는 금액(달력 합계)과
  //    항목 없이 끼어든 금액(캐시백 부가 줄)은 세지 않는다.
  // 3) 날짜 구분(N일 X요일)이 날짜 경계다. 첫 구분 앞 항목은 선택된 날짜
  //    (첫 구분일+1)로 본다.
  // 취소선 원금액은 양수라 지출로 세지 않는다. 최종금액 마이너스가 빠져
  // 양수 쌍(원금액 > 최종금액)으로 읽히면 작은 쪽을 지출로 본다.
  // 항목 수와 금액 수가 끝까지 안 맞으면 배정이 밀린 것으로 보고 전부
  // 기록하지 않는다 (잘못된 행보다 누락이 낫다).
  const dayRe = /(\d{1,2})\s*일\s*[월화수목금토일]요일/g;
  const days = [...flat.matchAll(dayRe)];
  const negAmtRe = /[-−–—]\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원/;
  const isToss = days.length > 0 ||
    (/전체/.test(flat) && /카드/.test(flat) && negAmtRe.test(flat));
  if (!isToss) return { format: null, items, skipped };
  const now = kstNow();
  let month = now.getUTCMonth() + 1, year = now.getUTCFullYear();
  const monthHeader = flat.slice(0, 200).match(/(\d{1,2})\s*월(?!\s*요일)/);
  if (monthHeader) {
    month = Number(monthHeader[1]);
    if (month === 12 && now.getUTCMonth() === 0) year -= 1;
    if (month === 1 && now.getUTCMonth() === 11) year += 1;
  }
  const labelSrc = String.raw`Toss\s*One|토스원|토스\s*카드|내\s*\S+\s*계좌|(?:토스뱅크\s*)?체크카드|\S+은행`;
  // 진단: 토큰 유형 순서 패턴만 기록한다 (원문·값·이름 없음).
  // D=날짜구분 L=결제수단라벨 a=음수금액 A=양수금액 t=시간 M=월헤더 n=기타텍스트
  const diagTokens = [];
  {
    const tokRe = new RegExp(
      String.raw`(\d{1,2}\s*일\s*[월화수목금토일]요일)|(${labelSrc})|([-−–—])\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원|(?:\d{1,3}(?:,\d{3})+|\d+)\s*원|(?<!\d)\d{1,2}:\d{2}(?!\d)|(\d{1,2}\s*월(?!\s*요일))|([가-힣A-Za-z][가-힣A-Za-z0-9()]*)`,
      "gi");
    for (const m of flat.matchAll(tokRe)) {
      diagTokens.push(m[1] ? "D" : m[2] ? "L" : m[3] ? "a"
        : /원/.test(m[0]) ? "A" : m[4] ? "M" : m[5] ? "n" : "t");
    }
  }
  const segDiag = [];
  const tossDiag = (uncertain = null) => ({
    mode: "simple", uncertain,
    segs: segDiag.length ? segDiag.join(",") : null,
    dates: diagTokens.filter((x) => x === "D").length,
    labels: diagTokens.filter((x) => x === "L").length,
    neg_amounts: diagTokens.filter((x) => x === "a").length,
    pos_amounts: diagTokens.filter((x) => x === "A").length,
    pattern: diagTokens.join("").slice(0, 400),
  });
  // 이름 구간에서 화면 장식(탭·달력 숫자·시간 등)을 지운다.
  const cleanName = (s) => s
    .replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, " ")
    .replace(/\d+\s*%/g, " ")
    .replace(/전체|입[·\s]?출금|투자|페이[·\s]?기타/g, " ")
    .replace(/(?<![가-힣])카드(?![가-힣])/g, " ")
    .replace(/\d{1,2}\s*월/g, " ")
    .replace(/(?<![가-힣])[일월화수목금토](?![가-힣])/g, " ")
    .replace(/(?<![\d,])\d{1,2}(?![\d,:])/g, " ")
    .replace(/[·•]/g, " ")
    .replace(/\s+/g, " ").trim();
  // 아이콘에 작게 써진 영문 글자를 OCR이 이름 앞에 붙여 읽는 경우 제거.
  // 보수적으로: (1) 영문 토큰들 뒤에 영문+한글 결합 토큰(실제 이름 본체)이
  // 오면 앞 영문은 아이콘 글자로 본다. (2) 소문자 영문 토큰 뒤에 한글
  // 이름이 이어지면 아이콘 작은 글자로 본다. 대문자 브랜드+한글, 영문만인
  // 이름은 건드리지 않는다.
  const stripIconText = (s) => {
    const toks = s.split(" ").filter(Boolean);
    if (toks.length < 2) return s;
    const idx = toks.findIndex((t, i) => i > 0 && /^[A-Za-z]+[가-힣]/.test(t));
    if (idx > 0 && toks.slice(0, idx).every((t) => /^[A-Za-z]+$/.test(t)))
      return toks.slice(idx).join(" ");
    let i = 0;
    while (i < toks.length - 1 && /^[a-z]+$/.test(toks[i]) &&
           /[가-힣]/.test(toks.slice(i + 1).join(" "))) i++;
    return i > 0 ? toks.slice(i).join(" ") : s;
  };
  const methodOfLabel = (label) => /토스\s*카드|토스\s*뱅크\s*체크\s*카드/.test(label) ? "토스카드"
    : /Toss\s*One|토스원/i.test(label) ? "신용카드"
    : /체크카드/.test(label) ? "계좌이체"
    : /내\s*\S*\s*계좌/.test(label) ? "계좌이체"
    : "계좌결제"; // 은행 라벨

  // 토큰 순회: 날짜 구분 / 라벨 / 금액만 경계로 본다.
  const entries = []; // {day, name, label, splitHead}
  const amounts = []; // {neg, value}
  let curDay = days.length ? Number(days[0][1]) + 1 : now.getUTCDate();
  let pending = "";
  let lastLabelEnd = -1, firstLabelStart = -1;
  for (const lm of flat.matchAll(new RegExp(labelSrc, "gi"))) {
    if (firstLabelStart < 0) firstLabelStart = lm.index;
    lastLabelEnd = Math.max(lastLabelEnd, lm.index + lm[0].length);
  }
  // 금액 열이 뒤에 몰린 열 단위 OCR인지: 라벨 사이에는 금액이 없고
  // 마지막 라벨 뒤에 금액이 몰려 있으면 열 단위다.
  const amtScanRe = /([-−–—])?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\s*원/g;
  let amountsBetweenLabels = 0, amountsAfterLastLabel = 0;
  for (const am of flat.matchAll(amtScanRe)) {
    if (am.index >= lastLabelEnd) amountsAfterLastLabel++;
    else if (am.index > firstLabelStart) amountsBetweenLabels++;
  }
  const columnTail = amountsBetweenLabels === 0 && amountsAfterLastLabel >= 2;
  const tokenRe = new RegExp(
    String.raw`(\d{1,2})\s*일\s*[월화수목금토일]요일|(${labelSrc})|([-−–—])?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*원`,
    "gi");
  let prevEnd = 0;
  for (const tk of flat.matchAll(tokenRe)) {
    pending += " " + flat.slice(prevEnd, tk.index);
    prevEnd = tk.index + tk[0].length;
    if (tk[1] !== undefined) { // 날짜 구분
      curDay = Number(tk[1]);
      pending = "";
    } else if (tk[2] !== undefined) { // 라벨: 항목 확정
      const nameText = pending;
      pending = "";
      const parts = nameText
        .split(/[|ㅣ｜│¦]|(?:내\s*)?포인트\s*사용\S*/)
        .map((p) => stripIconText(cleanName(p))).filter(Boolean);
      segDiag.push(
        `${(nameText.match(/[가-힣A-Za-z][가-힣A-Za-z0-9()]*/g) || []).length}` +
        `${/[|ㅣ｜│¦]/.test(nameText) ? "s" : ""}` +
        `${/포인트\s*사용/.test(nameText) ? "p" : ""}:${parts.length}`);
      if (!parts.length) {
        entries.push({ day: curDay, name: "", label: tk[2], splitHead: false });
      } else {
        parts.forEach((part, i) => entries.push({
          day: curDay, name: part, label: tk[2],
          splitHead: i < parts.length - 1,
        }));
      }
    } else { // 금액
      pending = "";
      // 항목이 아직 없거나(달력 합계) 항목 수만큼 이미 받았으면(캐시백 등
      // 부가 금액) 세지 않는다. 단, 마지막 라벨 뒤 금액 열은 전부 받는다.
      if (amounts.length < entries.length ||
          (columnTail && tk.index >= lastLabelEnd)) {
        amounts.push({ neg: !!tk[3], value: amtVal(tk[4]) });
      } else {
        skipped++;
      }
    }
  }

  // 금액 정리: 취소선 원금액(양수) 제거, 마이너스 빠진 최종금액 복원.
  const usable = []; // {expense: bool, value}
  for (let i = 0; i < amounts.length; i++) {
    const a = amounts[i];
    const next = amounts[i + 1];
    const prev = usable[usable.length - 1];
    if (!a.neg && next && !next.neg && a.value !== next.value) {
      // 취소선 원금액+최종금액 쌍. OCR 순서가 최종금액→원금액일 수도 있어
      // 순서와 무관하게 작은 쪽(최종금액)을 지출로 본다.
      usable.push({ expense: true, value: Math.min(a.value, next.value) });
      skipped++; i++;
    } else if (!a.neg && prev && prev.expense && a.value > prev.value) {
      skipped++; // 최종금액 뒤 취소선 원금액
    } else {
      usable.push({ expense: a.neg, value: a.value });
    }
  }
  // 개수 맞추기: 금액이 많으면 입금(양수)부터, 항목이 많으면 합쳐 읽힌
  // 구간의 앞부분(splitHead)부터 버린다. 그래도 안 맞으면 전부 제외.
  let kept = entries;
  if (usable.length > kept.length) {
    for (let i = 0; i < usable.length && usable.length > kept.length; i++) {
      if (!usable[i].expense) { usable.splice(i, 1); skipped++; i--; }
    }
  }
  if (kept.length > usable.length) {
    let excess = kept.length - usable.length;
    kept = kept.filter((e) => {
      if (e.splitHead && excess > 0) { excess--; skipped++; return false; }
      return true;
    });
  }
  if (kept.length !== usable.length) {
    skipped += kept.length;
    return { format: "toss", items, skipped,
      diag: tossDiag(`count_mismatch entries=${kept.length} amounts=${usable.length}`) };
  }
  kept.forEach((e, i) => {
    const a = usable[i];
    if (!a.expense) { skipped++; return; } // 입금
    if (e.day < 1 || e.day > 31 || !validName(e.name) || !validAmount(a.value)) {
      skipped++; return;
    }
    if (/내\s*계좌\s*이체/.test(e.name)) { skipped++; return; } // 자기 계좌 간 이체
    if (/^(캐시백|적립금|포인트\s*적립)$/.test(e.name)) { skipped++; return; }
    items.push({
      name: e.name, amount: a.value,
      method: e.name.includes("비바리퍼블리카") ? "토스페이" : methodOfLabel(e.label),
      category: classifyExpense(e.name),
      paid_at: `${year}-${pad(month)}-${pad(e.day)}T00:00`,
      taxi: /택시|카카오\s*T/i.test(e.name), dateOnly: true,
    });
  });
  return { format: "toss", items, skipped, diag: tossDiag() };
}

// 단축어 토큰 검증. token_hash로 역조회해 해당 토큰 소유자의 user_id를 반환한다.

// 가맹점 비교용 정규화: 공백·구두점·법인 표기 제거, 괄호 안 병기 제거,
// 한글 음차 ↔ 영문 브랜드 표기 통일 (지에스(GS)25 ↔ GS25 같은 변형 흡수)
const MERCHANT_ALIASES = [
  [/지에스/g, "gs"], [/씨유/g, "cu"], [/세븐일레븐/g, "7eleven"],
  [/이마트/g, "emart"], [/스타벅스/g, "starbucks"], [/맥도날드/g, "mcdonalds"],
  [/버거킹/g, "burgerking"], [/올리브영/g, "oliveyoung"], [/다이소/g, "daiso"],
];
export function normalizeMerchant(s) {
  let t = String(s || "").toLowerCase()
    .replace(/\([^)]*\)/g, "")           // (GS) 같은 병기 괄호 제거
    .replace(/주식회사|㈜/g, "");
  for (const [re, rep] of MERCHANT_ALIASES) t = t.replace(re, rep);
  return t.replace(/[\s·•・.,()[\]{}'"“”‘’\-_/\\|&+*<>]/g, "");
}

// 토스 포인트 내역 폼: 날짜(M월 D일) 구분, 항목명(토스프라임 캐시백/
// 페이스페이 적립/결제/쓸 때마다 돌려받기), 아래 가맹점명, 금액.
// 가맹점 있는 캐시백/적립만 prime 구성요소로 반환하고, 결제(포인트 사용)와
// 쓸 때마다 돌려받기(가맹점 귀속 불가)는 skipped로 센다.
export function parseTossPointOcr(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  const items = [];
  let skipped = 0;
  const skippedReasons = { unattributable: 0, point_payment: 0, no_amount: 0, no_merchant: 0, no_date: 0 };
  const skip = (reason) => { skipped++; skippedReasons[reason]++; };
  // 날짜가 "12월 / 항목 / 금액 / 19일 / 가맹점"처럼 끼어 읽히는 OCR 순서가
  // 있어 날짜 연속 표기를 요구하지 않는다. 제목 키워드 자체가 이 폼의 표식.
  const isForm = /토스프라임\s*캐시백|페이스페이\s*적립|쓸\s*때마다\s*돌려받기/.test(flat) &&
    !/\d{4}\s*[.\-/]\s*\d{1,2}\s*[.\-/]\s*\d{1,2}\s*거래/.test(flat);
  if (!isForm) return { isForm: false, items, skipped, skipped_reasons: skippedReasons };
  const now = kstNow();
  const pad = (n) => String(n).padStart(2, "0");
  const titleRe = /(토스프라임\s*캐시백|페이스페이\s*적립|카드\s*캐시백|쓸\s*때마다\s*돌려받기|캐시백|적립|결제)/g;
  const titles = [...flat.matchAll(titleRe)];
  // 날짜 마커: 결합(12월 19일)·월만·일만. 제목 앞 마커는 그 항목 날짜,
  // 구간 안 일 마커 뒤에 가맹점이 이어지면 끼어 읽힌 그 항목의 날짜다.
  const markerRe = /(\d{1,2})\s*월\s*(\d{1,2})\s*일|(\d{1,2})\s*월|(\d{1,2})\s*일/g;
  const markers = [...flat.matchAll(markerRe)].map((m) => ({
    index: m.index, end: m.index + m[0].length,
    mo: m[1] ? Number(m[1]) : m[3] ? Number(m[3]) : null,
    d: m[2] ? Number(m[2]) : m[4] ? Number(m[4]) : null,
  })).filter((m) => (m.mo == null || (m.mo >= 1 && m.mo <= 12)) &&
    (m.d == null || (m.d >= 1 && m.d <= 31)));
  const cleanMerchant = (seg) => seg
    .replace(/[-+−–—]?\s*\d[\d,]*\s*원/g, " ")
    .replace(/(?<![\d,:])\d{1,6}(?![\d,:])/g, " ")
    .replace(/\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}\s*월|\d{1,2}\s*일/g, " ")
    .replace(/\d{1,2}:\d{2}/g, " ")
    .replace(/포인트\s*잔액|잔액|포인트\s*내역|내역|전체/g, " ")
    .replace(/[·•|]/g, " ").replace(/\s+/g, " ").trim();
  const state = { mo: null, d: null };
  const consumed = new Set();
  const applyMarker = (m) => {
    if (m.mo != null && m.d != null) { state.mo = m.mo; state.d = m.d; }
    else if (m.mo != null) { state.mo = m.mo; state.d = null; } // 월만 다시 나오면 새 날짜 그룹
    else if (m.d != null) { state.d = m.d; }
  };
  // 1차: 제목별 구간·날짜·가맹점·구간 내 금액 수집.
  // 금액 열이 한꺼번에 뒤에 몰려 읽히는 OCR 순서에서는 구간 내 금액이
  // 비므로, 금액 배정은 2차에서 전역 순서로 보정한다.
  // 금액: 원 붙은 금액 + 원이 OCR에서 빠진 천단위 콤마 금액.
  // 숫자 사이 공백(1, 097원)도 흡수한다.
  const amountRe = /([-+−–—])?\s*(\d{1,3}(?:,\s?\d{3})+|\d[\d,]*)\s*원|([-+−–—])?\s*(\d{1,3}(?:,\s?\d{3})+)(?!\s*일)/g;
  const allAmounts = [...flat.matchAll(amountRe)].map((m) => ({
    index: m.index,
    end: m.index + m[0].length,
    negative: !!((m[1] || m[3])) && (m[1] || m[3]) !== "+",
    value: Number((m[2] || m[4]).replace(/[,\s]/g, "")),
  }));
  // 원 없이 숫자만 읽힌 금액 후보 (날짜·시간·금액 토큰과 겹치지 않는 것)
  const bareNumbers = [...flat.matchAll(/(?<![\d,:])(\d{1,6})(?![\d,:])/g)]
    .map((m) => ({ index: m.index, end: m.index + m[0].length, value: Number(m[1]) }))
    .filter((n) => n.value > 0 &&
      !allAmounts.some((a) => n.index >= a.index && n.index < a.end) &&
      !markers.some((mk) => n.index >= mk.index && n.index < mk.end));
  const entries = titles.map((tm, ti) => {
    const title = tm[1].replace(/\s+/g, " ");
    const segStart = tm.index + tm[0].length;
    const segEnd = ti + 1 < titles.length ? titles[ti + 1].index : flat.length;
    const seg = flat.slice(segStart, segEnd);
    // 제목 앞 날짜 마커 적용 (이전 구간 꼬리의 다음 날짜 마커 포함)
    for (const m of markers) {
      if (m.index < tm.index && !consumed.has(m)) { applyMarker(m); consumed.add(m); }
    }
    // 구간 안 마커: 뒤에 가맹점 텍스트가 이어지고 날짜가 미완성이면 이 항목 것,
    // 구간 꼬리에 있으면 다음 항목 날짜라 소비하지 않는다.
    for (const m of markers) {
      if (m.index < segStart || m.index >= segEnd || consumed.has(m)) continue;
      const after = cleanMerchant(flat.slice(m.end, segEnd));
      if (after && (state.d == null || state.mo == null)) {
        applyMarker(m); consumed.add(m);
      }
    }
    let merchant = cleanMerchant(seg);
    if (!merchant) {
      // 가맹점이 제목보다 먼저 읽힌 순서: 직전 제목 구간 꼬리의 마지막
      // 텍스트 조각을 가맹점 후보로 본다 (금액·날짜 제거 후).
      const prevEnd = ti > 0 ? titles[ti - 1].index + titles[ti - 1][0].length : 0;
      const before = cleanMerchant(flat.slice(prevEnd, tm.index));
      const parts = before.split(" ").filter(Boolean);
      merchant = parts.length ? parts[parts.length - 1] : "";
    }
    return {
      title, merchant, mo: state.mo, d: state.d, segStart, segEnd,
      segAmounts: allAmounts.filter((a) => a.index >= segStart && a.index < segEnd),
      amount: null,
    };
  });
  // 2차: 금액 배정. 제목 수와 금액 수가 같고 구간 배정이 어긋나 있으면
  // (금액 열 몰림) 등장 순서대로 1:1 배정하고, 아니면 구간 첫 금액을 쓴다.
  const segAssigned = entries.filter((e) => e.segAmounts.length === 1).length;
  if (allAmounts.length === entries.length && segAssigned < entries.length) {
    entries.forEach((e, i) => { e.amount = allAmounts[i]; });
  } else {
    const orphans = allAmounts.filter((a) =>
      !entries.some((e) => e.segAmounts[0] === a));
    for (const e of entries) {
      e.amount = e.segAmounts[0] || orphans.shift() || null;
      if (!e.amount) {
        // 구간 안에 원 없는 숫자만 있으면 그 숫자를 금액으로 본다
        // (상태바 시간·배터리 등 구간 밖 숫자는 쓰지 않는다).
        const segStart = e.segStart, segEnd = e.segEnd;
        const bare = bareNumbers.find((n) => n.index >= segStart && n.index < segEnd);
        if (bare) e.amount = { ...bare, negative: false };
      }
    }
  }
  for (const e of entries) {
    if (/쓸\s*때마다/.test(e.title)) { skip("unattributable"); continue; }
    if (e.title === "결제") { skip("point_payment"); continue; }
    if (!e.amount || e.amount.negative || e.amount.value <= 0) {
      skip("no_amount"); continue;
    }
    const merchant = e.merchant;
    if (!merchant || merchant.length > 40 || !/[가-힣A-Za-z]/.test(merchant)) {
      skip("no_merchant"); continue;
    }
    if (e.mo == null || e.d == null) { skip("no_date"); continue; }
    let y = now.getUTCFullYear();
    if (e.mo === 12 && now.getUTCMonth() === 0) y -= 1;
    if (e.mo === 1 && now.getUTCMonth() === 11) y += 1;
    const date = `${y}-${pad(e.mo)}-${pad(e.d)}`;
    items.push({ date, merchant, amount: e.amount.value, kind: "prime", component: e.title });
  }
  // 진단: 원문·값 없이 토큰 유형 순서만 남긴다.
  // P=프라임캐시백 F=페이스페이적립 U=쓸때마다 X=결제 C=캐시백 E=적립
  // M=월 D=일 A=금액+ a=금액- N=원없는숫자 t=텍스트
  const diagTokens = [];
  const scanRe = /(토스프라임\s*캐시백|페이스페이\s*적립|쓸\s*때마다\s*돌려받기|카드\s*캐시백|캐시백|적립|결제)|(\d{1,2})\s*월|(\d{1,2})\s*일|([-+−–—])?\s*(?:\d{1,3}(?:,\s?\d{3})+|\d[\d,]*)\s*원|([-+−–—])?\s*\d{1,3}(?:,\s?\d{3})+|(?<![\d,:])\d{1,6}(?![\d,:])|([가-힣A-Za-z][가-힣A-Za-z ]*)/g;
  for (const m of flat.matchAll(scanRe)) {
    if (m[1]) diagTokens.push(/토스프라임/.test(m[1]) ? "P" : /페이스페이/.test(m[1]) ? "F"
      : /쓸/.test(m[1]) ? "U" : m[1] === "결제" ? "X" : /캐시백/.test(m[1]) ? "C" : "E");
    else if (m[2]) diagTokens.push("M");
    else if (m[3]) diagTokens.push("D");
    else if (m[6]) diagTokens.push("t");
    else if (/원/.test(m[0]) || m[0].includes(",")) diagTokens.push((m[4] || m[5]) && (m[4] || m[5]) !== "+" ? "a" : "A");
    else diagTokens.push("N");
  }
  const diag = {
    titles: titles.length, amounts: allAmounts.length,
    bare_numbers: bareNumbers.length,
    pattern: diagTokens.join("").slice(0, 300),
  };
  return { isForm: true, items, skipped, skipped_reasons: skippedReasons, diag };
}

// OCR 텍스트 → [{ date, merchant, amount, kind: "discount"|"prime" }]
// 신한솔페이 '이번달 받은 혜택' 구조 기준, 토스 포인트 내역 같은
// (가맹점/날짜 → 금액+라벨) 순서도 받는다. 총합계 줄은 항목으로 세지 않는다.
export function parseBenefitOcr(text) {
  // 혜택 종류는 세 가지다: 캐시백·적립 → prime(적립 란), 할인 →
  // card_discount(할인 란). 제목(혜택 설명)·금액·날짜+가맹점이 각각
  // 항목 순서대로 읽히므로, 세 흐름을 따로 모아 같은 순번끼리 짝짓는다.
  // 행 단위 OCR이든 열 단위(제목 몰림→금액 몰림→날짜 몰림)든,
  // 금액이 제목보다 먼저/나중에 읽히든 같은 규칙으로 맞는다.
  // OCR이 줄바꿈 없이 한 줄로 오면 날짜·합계 경계에서 줄을 나눠 준다.
  const normalized = String(text || "")
    .replace(/(\d{4}\s*[.\-/]\s*\d{1,2}\s*[.\-/]\s*\d{1,2}\s*거래)/g, "\n$1")
    .replace(/(총\s*받은\s*(?:할인|캐시백|적립|혜택))/g, "\n$1");
  const lines = normalized.split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const amounts = [];   // 항목 금액 (등장 순서)
  const kindWords = []; // 항목 제목의 종류 단어: 할인|캐시백|적립 (등장 순서)
  const dates = [];     // { date, merchant } (등장 순서)
  let lastTextLine = "";      // 가맹점 후보 (날짜 줄에 가맹점이 없을 때)
  let skipNextAmount = false; // '총 받은 …' 다음 금액은 합계
  // 한 줄에 종류 단어가 여럿이면 마지막 것이 실제 혜택 종류다.
  // (예: "할인 결제 시 캐시백"은 캐시백, "캐시백 결제 시 할인"은 할인)
  const kindWordOf = (l) => {
    const ms = [...l.matchAll(/할인|캐시백|적립/g)];
    return ms.length ? ms[ms.length - 1][0] : null;
  };
  const dateRe = /^(?:(\d{4})\s*[.\-/]\s*)?(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*(?:거래)?\s*(?:[·•・|\-]\s*)?(.*)$/;
  for (const line of lines) {
    const dm = line.match(dateRe);
    const isDateLine = dm && (line.includes("거래") || /[·•・|]/.test(line) ||
      /^\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}$/.test(line));
    if (isDateLine) {
      let [, y, mo, d, merchant] = dm;
      mo = Number(mo); d = Number(d);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      if (!y) {
        const now = kstNow();
        y = now.getUTCFullYear();
        // 연초에 작년 12월 화면을 보내면 작년으로 본다
        if (mo === 12 && now.getUTCMonth() === 0) y -= 1;
      }
      const pad = (n) => String(n).padStart(2, "0");
      const date = `${y}-${pad(mo)}-${pad(d)}`;
      merchant = (merchant || "").replace(/[>›»]+$/g, "").trim();
      // 날짜 줄 뒤가 혜택 라벨이면 앞 줄이 가맹점이다. 가맹점명에
      // 할인·적립 같은 단어가 들어간 경우까지 라벨로 보지 않는다.
      if (!merchant || /^(토스프라임|프라임|포인트|혜택|프로모션|캐시백|적립|할인)$/.test(merchant) ||
          /^(토스프라임|페이스페이).*(캐시백|적립|할인)$/.test(merchant)) {
        merchant = lastTextLine;
      }
      if (merchant) {
        dates.push({ date, merchant });
        lastTextLine = "";
      }
      continue;
    }
    const am = line.match(/([+\-−–—])?\s*(\d[\d,]*)\s*원/);
    const isNegAmount = Boolean(am && /[\-−–—]/.test(am[1] || ""));
    if (/총\s*받은|합계|총액/.test(line)) {
      // 합계 금액이 같은 줄에 있으면 그 금액만 버리고, 다음 줄에
      // 있으면 다음 금액 하나만 버린다 (첫 항목 금액을 버리지 않게).
      if (!am) skipNextAmount = true;
      continue;
    }
    // 탭 이름 줄(즉시 할인/결제일 할인/카드 캐시백/이벤트 캐시백)은
    // 항목 제목이 아니므로 종류로 세지 않는다.
    const isTabLine = !am && !line.includes("%") &&
      (/^(즉시|결제일)\s*할인$/.test(line) || /^(카드|이벤트)\s*캐시백$/.test(line) ||
       ((line.match(/할인/g) || []).length >= 2 && /즉시|결제일/.test(line)) ||
       ((line.match(/캐시백/g) || []).length >= 2 && /카드|이벤트/.test(line)));
    const kw = isTabLine ? null : kindWordOf(line);
    if (kw) kindWords.push(kw);
    if (am) {
      const amount = Number(am[2].replace(/,/g, ""));
      if (skipNextAmount) {
        skipNextAmount = false;
        const looksLikeItem = dates.length > 0 || /%|할인|적립|캐시백/.test(line);
        if (!looksLikeItem) continue;
      }
      if (!isNegAmount && amount > 0) amounts.push(amount);
      continue;
    }
    // 제목 첫 줄(종류 단어 없이 %·카드·페이 표기만 있는 줄)은 가맹점이
    // 아니므로 가맹점 후보로 쓰지 않는다.
    if (!kw && !/^\d{4}[.\-/]/.test(line) &&
        !/%|카드|페이스페이|토스페이|프로모션|혜택|이번달/.test(line)) {
      lastTextLine = line.replace(/[>›»]+$/g, "").trim();
    }
  }
  if (!amounts.length || !dates.length || !kindWords.length) return [];
  // 제목이 두 줄로 접혀 종류 단어가 두 번 읽히면 종류 수가 금액보다
  // 많아진다. 연속 중복부터 접고, 그래도 많으면 뒤쪽(제목 끝 단어)을 쓴다.
  let kinds = kindWords;
  while (kinds.length > amounts.length) {
    const dupAt = kinds.findIndex((k, i) => i > 0 && k === kinds[i - 1]);
    if (dupAt < 0) break;
    kinds = kinds.filter((_, i) => i !== dupAt);
  }
  if (kinds.length > amounts.length) kinds = kinds.slice(kinds.length - amounts.length);
  // 종류 줄이 OCR에서 빠진 항목은 마지막 종류로 본다 (탭 단위 화면은
  // 한 화면이 한 종류라 이 보정이 맞다).
  while (kinds.length < amounts.length) kinds.push(kinds[kinds.length - 1]);
  const items = [];
  const n = Math.min(amounts.length, dates.length);
  for (let i = 0; i < n; i++) {
    const word = kinds[i];
    items.push({
      ...dates[i], amount: amounts[i],
      kind: word === "할인" ? "discount" : "prime",
      component: word,
    });
  }
  return items;
}

