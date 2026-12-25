// 운동 계산 공식·계수·규칙 정본 (단일 소스, 하드코딩 금지).
// 상세 문서: WORKOUT_RULES.md · 연동 화면: public/js/views/workout.js.
// 수식·계수·임계치를 바꿀 때는 이 파일의 WORKOUT_RULES만 수정하면
// 계산 로직(1RM·자극 총량·피로도·3대 예측·볼륨)과 기록 탭 안내 문구가 함께 갱신된다.

const deepFreeze = (obj) => {
  if (!obj || typeof obj !== "object" || obj instanceof RegExp) return obj;
  Object.freeze(obj);
  for (const v of Object.values(obj)) deepFreeze(v);
  return obj;
};

export const WORKOUT_RULES = deepFreeze({
  routine: {
    minCycleDays: 2,
    maxCycleDays: 7,
    defaultBlankCycleDays: 2,
    defaultLegacyCycleDays: 6,
    maxRestDays: 4,
    dailyExtraMaxDays: 60,
  },
  dumbbell: {
    multiplier: 2,
    includePattern: /덤벨|dumbbell|\bdb\b/i,
    excludePattern: /케이블|머신|로프|바벨|cable|machine|rope|barbell/i,
    bareIncludePattern: /해머\s*컬|hammer\s*curl|아놀드\s*프레스|arnold\s*press/i,
    // 원암(한 팔) 또는 덤벨 1개만 들고 수행하는 종목은 ×2(양손 합계)를 적용하지 않는다.
    singleDumbbellPattern: /원\s*암|싱글\s*암|한\s*팔|한\s*손|편측|one\s*-?\s*arm|single\s*-?\s*arm|one\s*-?\s*hand|single\s*-?\s*hand|unilateral|컨센트레이션|concentration|리닝|leaning|풀오버|pullover|스벤드\s*프레스|svend|웨이터\s*컬|waiter|고블릿|goblet|트위스트|twist|백\s*익스텐션|back\s*extension|하이퍼\s*익스텐션|hyper\s*extension|오버헤드\s*(?:트라이셉스\s*)?익스텐션/i,
  },
  // 체중 비율 근거: 푸시업 계열은 Ebben et al. 2011(J Strength Cond Res) 실측,
  // 그 외는 de Leva 1996(J Biomechanics) 신체 분절 질량 기준.
  bodyweight: {
    assistPattern: /어시스트|어시스티드|보조|assisted/i,
    rules: [
      { id: "knee_pushup", pattern: /무릎.*(푸시업|팔굽혀펴기)|니푸시업/, factor: 0.49 },
      { id: "incline_pushup", pattern: /(인클라인|손올린).*(푸시업|팔굽혀펴기)/, factor: 0.55 },
      { id: "decline_pushup", pattern: /(디클라인|발올린).*(푸시업|팔굽혀펴기)/, factor: 0.70 },
      { id: "pushup", pattern: /푸시업|팔굽혀펴기|push-?up/i, factor: 0.64 },
      { id: "pullup", pattern: /풀업|친업|턱걸이|pull-?up|chin-?up/i, factor: 0.95 },
      { id: "bench_dip", pattern: /벤치딥|체어딥|chairdip/i, factor: 0.65 },
      { id: "dips", pattern: /딥스|딥\b|dips?\b/i, factor: 0.95 },
      { id: "hanging_leg_raise", pattern: /행잉.*레그레이즈|hanginglegraise/i, factor: 0.32 },
      { id: "single_leg_squat", pattern: /불가리안|피스톨|한쪽.*스쿼트|스텝업|step-?up/i, factor: 0.94 },
      { id: "calf_raise", pattern: /카프레이즈|calfraise/i, factor: 0.97 },
      { id: "bodyweight_squat_lunge", pattern: /(?:맨몸|점핑|점프).*(?:스쿼트|런지)|에어스쿼트|워킹런지|런지|jumpsquat|lunge/i, factor: 0.88 },
      { id: "crunch_situp", pattern: /크런치|싯업|sit-?up|crunch/i, factor: 0.35 },
      { id: "burpee", pattern: /버피|burpee/i, factor: 0.88 },
      { id: "inverted_row", pattern: /인버티드로우|invertedrow/i, factor: 0.55 },
    ],
  },
  // 반복 구간별 1RM 추정 공식 (1회는 해당 무게 그대로)
  oneRm: {
    tiers: [
      {
        id: "brzycki",
        name: "Brzycki",
        year: 1993,
        minReps: 1,
        maxReps: 6,
        rangeLabel: "1~6회",
        formulaLabel: "W × 36 ÷ (37 − R)",
        calc: (w, r) => (w * 36) / Math.max(1, 37 - r),
      },
      {
        id: "epley",
        name: "Epley",
        year: 1985,
        minReps: 7,
        maxReps: 14,
        rangeLabel: "7~14회",
        formulaLabel: "W × (1 + R ÷ 30)",
        calc: (w, r) => w * (1 + r / 30),
      },
      {
        id: "oconner",
        name: "O'Conner",
        year: 1989,
        minReps: 15,
        maxReps: Infinity,
        rangeLabel: "15회 이상",
        formulaLabel: "W × (1 + R ÷ 40)",
        calc: (w, r) => w * (1 + r / 40),
      },
    ],
    // 중량 기반 1RM 추정이 의미 없는 종목 범주(맨몸·어시스트는 bodyweight 규칙으로 별도 제외)
    excludedCategories: {
      cardio: /트레드밀|러닝|런닝|달리기|조깅|걷기|인클라인\s*워킹|사이클|싸이클|자전거|스핀|스텝밀|천국의\s*계단|일립티컬|로잉\s*머신|에르고|에어\s*바이크|줄넘기|점핑|유산소|인터벌|hiit|cardio|treadmill|running|cycling|stair|elliptical|rowing\s*machine|jump\s*rope|ski\s*erg/i,
      isometric: /플랭크|plank|데드\s*행|dead\s*hang|매달리기|월\s*싯|wall\s*sit|할로우|hollow|엘\s*싯|l-?sit|버드\s*독|bird\s*dog|데드\s*버그|dead\s*bug|슈퍼맨|superman|스태틱|홀드|hold|버티기|파머스\s*워크|farmer/i,
      bodyweightCore: /레그\s*레이즈|leg\s*raise|ab\s*슬라이드|ab\s*wheel|ab\s*roller|롤\s*아웃|rollout|러시안\s*트위스트|russian\s*twist|마운틴\s*클라이머|mountain\s*climber|바이시클|bicycle|v-?\s*업|브이\s*업|니\s*(업|레이즈)|knee\s*(up|raise)|토\s*투\s*바|toes?\s*to\s*bar|플러터\s*킥|flutter\s*kick|시저스|scissor|힐\s*터치|팔로프|pallof/i,
      mobility: /스트레칭|stretch|폼롤러|foam\s*roll|모빌리티|mobility|워밍업|warm\s*up|쿨다운|cool\s*down|밴드\s*풀\s*어파트|band\s*pull|외회전|내회전|로테이터|회전근개/i,
    },
  },
  // 세트 자극 총량 = 근육 비율(%) × 강도계수 × 횟수계수 × 중량계수
  stimulus: {
    failureIntensity: 1.25,
    normalIntensity: 1.0,
    repBase: 10,
    repMin: 0.7,
    repMax: 1.3,
    loadRefKg: 40,
    loadMin: 0.6,
    loadMax: 2.0,
    loadFallback: 1.0,
    loadExponent: 0.5,
  },
  // 기록 탭 날짜별 주요 부위 추출 기준
  historyTopParts: {
    maxCount: 3,
    minSharePct: 5,
  },
  // 부위별 피로도·회복 속도 모델 (Johnson 1973 · Schiaffino 2011 · Chen 2011)
  fatigue: {
    windowDays: 14,
    fullEffectiveSets: 8,
    defaultTypeI: 0.50,
    tauBase: 2.8,
    tauSlope: 1.8,
    typeI: {
      "전면 삼각근": 0.57, "측면 삼각근": 0.57, "후면 삼각근": 0.60,
      "대흉근 상부": 0.45, "대흉근 중부": 0.45, "대흉근 하부": 0.45,
      "이두근": 0.46, "상완근": 0.66,
      "전완 굴곡근": 0.55, "전완 신전근": 0.50,
      "상복근": 0.46, "중복근": 0.46, "하복근": 0.46,
      "외복사근": 0.55, "내복사근": 0.55,
      "대퇴직근": 0.38, "외측광근": 0.46, "내측광근": 0.53,
      "박근": 0.66, "장내전근": 0.58,
      "장요근": 0.45, "대퇴근막장근": 0.55,
      "전경골근": 0.74, "장지신근": 0.65,
      "승모근 상부": 0.54, "승모근 중부": 0.54, "승모근 하부": 0.54,
      "광배근 상부": 0.51, "광배근 하부": 0.51,
      "능형근": 0.45, "대원근": 0.50, "소원근": 0.55,
      "삼두근 장두": 0.40, "삼두근 외측두": 0.33, "삼두근 내측두": 0.35,
      "척추기립근": 0.61, "대둔근": 0.52, "중둔근": 0.60,
      "대퇴이두근": 0.54, "반건양근": 0.48, "반막양근": 0.49,
      "비복근 내측두": 0.44, "비복근 외측두": 0.51, "가자미근": 0.81,
    },
    susceptibility: {
      "이두근": 1.15, "상완근": 1.15,
      "삼두근 장두": 1.15, "삼두근 외측두": 1.15, "삼두근 내측두": 1.15,
      "대퇴이두근": 1.15, "반건양근": 1.15, "반막양근": 1.15,
      "척추기립근": 1.20,
      "대흉근 상부": 1.05, "대흉근 중부": 1.05, "대흉근 하부": 1.05,
      "광배근 상부": 1.05, "광배근 하부": 1.05, "대둔근": 1.05,
      "대퇴직근": 0.95, "외측광근": 0.95, "내측광근": 0.95,
      "가자미근": 0.90, "전경골근": 0.90,
    },
  },
  // 3대 운동(스쿼트·벤치프레스·데드리프트) 예측 규칙
  big3: {
    recentDays: 90,
    lowRepMax: 12,
    minCosSim: 0.20,
    dumbbellRatio: 0.85,
    squatToDeadliftRatio: 1.15,
    tierWeight: { 2: 1.0, 3: 0.55, 4: 0.25 },
    crossWeight: { 1: 0.10, 2: 0.12, 3: 0.06 },
    conversions: {
      incline: 0.83,
      decline: 1.05,
      closeGrip: 0.90,
      smithBench: 0.97,
      smithSquat: 0.92,
      frontSquat: 0.80,
      zercherSquat: 0.82,
      gobletSquat: 0.65,
      guidedSquat: 0.83,
      legPressRepScale: 0.68,
      legPressIntercept: 16.1,
      legPressSlope: 1.66,
      legPressLowFallback: 0.50,
      legPressLowThreshold: 32,
      singleLegPressEfficiency: 0.90,
      trapBar: 1.08,
      rdl: 0.75,
      machine: 0.85,
      halfDeadlift: 0.85,
      hipThrust: 0.80,
      pecDeck: 0.87,
      dbFly: 0.48,
      cableFly: 0.50,
      overheadPress: 0.65,
      tricepsIsolation: 0.52,
      bulgarianLunge: 0.75,
      legExtension: 0.72,
      legExtensionRepScale: 0.85,
      legCurl: 0.52,
      legCurlRepScale: 0.85,
      goodMorning: 0.55,
      backExtension: 0.45,
      barbellRow: 0.58,
      dipsToBench: 0.78,
      pushupToBench: 0.95,
    },
  },
  // 공유 카드 규칙
  share: {
    width: 1080,
    minHeight: 1350,
    includeBrandWatermark: false,
    includeExerciseCountLabel: false,
    includeFailureBadge: false,
  },
});

export const MAX_WORKOUT_REST_DAYS = WORKOUT_RULES.routine.maxRestDays;
export const MIN_WORKOUT_CYCLE_DAYS = WORKOUT_RULES.routine.minCycleDays;
export const MAX_WORKOUT_CYCLE_DAYS = WORKOUT_RULES.routine.maxCycleDays;
export const FATIGUE_TYPE_I = WORKOUT_RULES.fatigue.typeI;
// 신체도 SVG 구획 하나가 여러 세부 근육을 묶는 영역 정본 (피로도·공유 카드 공통)
export const BODY_SHAPE_GROUPS = deepFreeze({
  "전완": ["전완 굴곡근", "전완 신전근"],
  "승모근 중·하부": ["승모근 중부", "승모근 하부"],
  "광배근 상·하부": ["광배근 상부", "광배근 하부"],
  "대둔근·중둔근": ["대둔근", "중둔근"],
  "반건양근·반막양근": ["반건양근", "반막양근"],
});

export function fatigueRecoveryOf(part) {
  const { defaultTypeI, tauBase, tauSlope, typeI: typeIMap, susceptibility } = WORKOUT_RULES.fatigue;
  const typeI = typeIMap[part] ?? defaultTypeI;
  const tauDays = (tauBase - tauSlope * typeI) * (susceptibility[part] ?? 1);
  return { typeI, tauDays, halfLifeDays: tauDays * Math.LN2 };
}

export function bodyweightLoadFactor(name) {
  const n = String(name || "").replace(/\s+/g, "");
  for (const rule of WORKOUT_RULES.bodyweight.rules) {
    if (rule.pattern.test(n)) return rule.factor;
  }
  return null;
}

export function isAssistedExercise(name) {
  return WORKOUT_RULES.bodyweight.assistPattern.test(String(name || ""));
}

export function isBodyweightExercise(name) {
  return bodyweightLoadFactor(name) != null;
}

// 양손 덤벨 종목은 한쪽 무게(kg)로 입력·표시하고, 볼륨·1RM·자극 총량 등 합계 계산 시 ×2(양손 합계)를 적용한다.
// 원암(한 팔) 또는 덤벨 1개만 사용하는 종목(컨센트레이션·풀오버·리닝 등)은 ×2를 적용하지 않는다.
export function isDumbbellExercise(name) {
  const s = String(name || "");
  if (WORKOUT_RULES.dumbbell.includePattern.test(s)) return true;
  if (WORKOUT_RULES.dumbbell.excludePattern.test(s)) return false;
  return WORKOUT_RULES.dumbbell.bareIncludePattern.test(s);
}

export function isSingleDumbbellExercise(name) {
  return WORKOUT_RULES.dumbbell.singleDumbbellPattern.test(String(name || ""));
}

export function isDualDumbbellExercise(name) {
  return !isAssistedExercise(name)
    && !isBodyweightExercise(name)
    && isDumbbellExercise(name)
    && !isSingleDumbbellExercise(name);
}

export function dumbbellMultiplier(name) {
  return isDualDumbbellExercise(name) ? WORKOUT_RULES.dumbbell.multiplier : 1;
}

export function workoutSetLoad(log, bodyWeightKg) {
  const weight = Number(log?.weight) || 0;
  const factor = bodyweightLoadFactor(log?.exercise);
  if (factor == null) return Math.max(0, weight * dumbbellMultiplier(log?.exercise));
  const bw = Number(bodyWeightKg);
  if (!Number.isFinite(bw) || bw <= 0) return 0;
  const assist = isAssistedExercise(log?.exercise) ? weight : 0;
  return Math.max(0, bw * factor - assist);
}

export function workoutSetVolume(log, bodyWeightKg) {
  const reps = Number(log?.reps) || 0;
  return workoutSetLoad(log, bodyWeightKg) * reps;
}

// 기록 표시: 맨몸은 무게 없이, 어시스트는 보조 무게를 -로, 양손 덤벨만 한쪽 무게로 표시한다(원암·단일 덤벨은 그대로 kg).
export function workoutSetLoadLabel(log) {
  if (isAssistedExercise(log?.exercise)) {
    return log?.weight != null ? `보조 -${log.weight}kg` : "보조 없음";
  }
  if (isBodyweightExercise(log?.exercise)) return "맨몸";
  if (log?.weight == null) return "맨몸";
  if (isDualDumbbellExercise(log?.exercise)) return `한쪽 ${log.weight}kg`;
  return `${log.weight}kg`;
}

export function workoutSetEffectiveIntensity(log) {
  return log?.to_failure
    ? WORKOUT_RULES.stimulus.failureIntensity
    : WORKOUT_RULES.stimulus.normalIntensity;
}

export function workoutSetRepFactor(log) {
  const { repBase, repMin, repMax } = WORKOUT_RULES.stimulus;
  return Math.min(repMax, Math.max(repMin, (Number(log?.reps) || repBase) / repBase));
}

export function workoutSetLoadFactor(log, bodyWeightKg) {
  const { loadRefKg, loadMin, loadMax, loadFallback, loadExponent } = WORKOUT_RULES.stimulus;
  const load = workoutSetLoad(log, bodyWeightKg);
  if (load <= 0) return loadFallback;
  return Math.min(loadMax, Math.max(loadMin, Math.pow(load / loadRefKg, loadExponent)));
}

// 세트 자극 총량 = 강도계수 × 횟수계수 × 중량계수
export function workoutSetStimulus(log, bodyWeightKg) {
  return workoutSetEffectiveIntensity(log)
    * workoutSetRepFactor(log)
    * workoutSetLoadFactor(log, bodyWeightKg);
}

// 반복 구간별 1RM 추정식 (WORKOUT_RULES.oneRm.tiers 정본 기반)
export function estimateSet1RM(weight, reps, { repScale = 1 } = {}) {
  const w = Number(weight);
  const rawReps = Number(reps);
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(rawReps) || rawReps < 1) return 0;
  if (rawReps === 1) return w;
  const effReps = rawReps * repScale;
  if (!Number.isFinite(effReps) || effReps <= 1) return w;
  const tier = WORKOUT_RULES.oneRm.tiers.find((t) => effReps <= t.maxReps)
    || WORKOUT_RULES.oneRm.tiers.at(-1);
  return tier.calc(w, effReps);
}

export function isMeaningful1RMExercise(name) {
  const raw = String(name || "").trim();
  if (!raw) return false;
  if (isBodyweightExercise(raw) || isAssistedExercise(raw)) return false;
  for (const re of Object.values(WORKOUT_RULES.oneRm.excludedCategories)) {
    if (re.test(raw)) return false;
  }
  return true;
}

export function estimateExerciseE1RM(sets, name) {
  if (!isMeaningful1RMExercise(name)) return null;
  const mult = dumbbellMultiplier(name);
  let best = 0;
  for (const l of sets || []) {
    if (!l?.done) continue;
    const w = Number(l.weight);
    const reps = Number(l.reps);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(reps) || reps < 1) continue;
    const est = estimateSet1RM(w * mult, reps);
    if (est > best) best = est;
  }
  return best > 0 ? Math.round(best) : null;
}

// 기록 탭 '계산 방법 총정리' 안내 문구를 WORKOUT_RULES 정본에서 동적으로 생성한다 (해라체 통일).
export function workoutCalcSummaryRows() {
  const { dumbbell, oneRm, stimulus, fatigue, big3, historyTopParts } = WORKOUT_RULES;
  const c = big3.conversions;
  const tierDesc = oneRm.tiers
    .map((t) => `${t.rangeLabel}는 ${t.name}(${t.formulaLabel})`)
    .join(", ");
  const soleusHalf = fatigueRecoveryOf("가자미근").halfLifeDays.toFixed(1);
  const triLatHalf = fatigueRecoveryOf("삼두근 외측두").halfLifeDays.toFixed(1);
  return [
    ["운동 볼륨", `완료한 세트만 부하(kg) × 횟수를 합산한다. 양손 덤벨 종목은 한쪽 무게(kg)로 입력하고 볼륨·합계 계산 시 ×${dumbbell.multiplier}(양손 합계)를 적용하며(원암·단일 덤벨 종목은 제외), 하루는 오늘 종목별, 한달은 최근 30일 일별, 6개월·1년은 월별 합계다.`],
    ["맨몸·어시스트", "맨몸 부하는 체중 × 종목별 체중 비율이다(푸시업 0.64·풀업/딥스 0.95·스쿼트/런지 0.88·행잉 레그 레이즈 0.32 등, Ebben et al. 2011 실측과 de Leva 1996 분절 질량 기준). 설정 탭에서 체중을 입력하지 않으면 맨몸 볼륨은 제외된다. 어시스트 종목은 (체중 × 비율 − 보조 무게) × 횟수로, 보조 무게만큼 빠진다."],
    ["3대 운동 예측(1RM)", `최근 ${big3.recentDays}일 완료 세트(없으면 전체 기록)로 추정 1RM을 계산한다. 반복 구간에 따라 ${tierDesc} 공식을 쓴다. 직접 바벨 기록이 있으면 그 값을 최우선으로 쓰고, 없을 때 같은 기능 근육군을 쓰는 기록 종목들을 코사인 유사도 제곱(tier 가중 × sim²)으로 가중 평균한다. 비중이 적은 보조·고립 종목은 반영 강도가 크게 줄고 무관 종목은 제외된다. 주요 환산 비율은 덤벨(한쪽 입력 ×${dumbbell.multiplier} = 양손 합계) ÷ ${big3.dumbbellRatio}(Saeterbakken et al. 2011), 인클라인 ÷ ${c.incline}(Rodríguez-Ridao et al. 2020), 클로즈그립 ÷ ${c.closeGrip}(Wagner et al. 1992), 스미스 벤치 ÷ ${c.smithBench}·스미스 스쿼트 × ${c.smithSquat}(Cotterman et al. 2005), 프론트 스쿼트 ÷ ${c.frontSquat}(Gullett et al. 2009), 레그 프레스는 반복-강도 보정(×${c.legPressRepScale}, Nuzzo et al. 2024) 후 (LP−${c.legPressIntercept})÷${c.legPressSlope}(Wong et al. 2010), 트랩바 ÷ ${c.trapBar}(Swinton et al. 2011), RDL ÷ ${c.rdl}, 스쿼트↔데드리프트 교차 추정은 ${big3.squatToDeadliftRatio} 비율을 쓴다(Ebben et al. 2008).`],
    ["루틴 주간 볼륨·반복주기", `루틴의 주 운동일(7 − 휴식일) ÷ 사이클 길이로 주당 사이클 수를 구해 총 세트와 큰 부위 8종(가슴·등·어깨·팔·하체·복근·전완·종아리)별 주간 유효세트·비중(%)·주간 반복 횟수·평균 간격(일)을 계산한다. 세트/볼륨 토글로 볼륨 기준(설정 무게 × 목표 횟수, 덤벨은 한쪽 입력 ×${dumbbell.multiplier}, 맨몸·어시스트는 체중 반영) 비중으로도 전환해 볼 수 있다.`],
    ["부위별 피로도", `완료 세트마다 자극 비율 × 강도계수(실패지점 ${stimulus.failureIntensity}배, 그 외 ${stimulus.normalIntensity.toFixed(1)}) × 횟수계수(${stimulus.repBase}회 기준 ${stimulus.repMin}~${stimulus.repMax})를 유효세트로 환산해 세부 부위 44종에 나눠 쌓고, 잔여 유효세트 ${fatigue.fullEffectiveSets}개를 피로도 100%로 표시한다.`],
    ["부위별 회복 속도", `잔여 피로는 exp(−경과일 ÷ τ)로 줄고, τ = (${fatigue.tauBase} − ${fatigue.tauSlope} × 지근 비율) × 손상 민감도 보정이다. 지근이 많은 가자미근(${Math.round(fatigue.typeI["가자미근"] * 100)}%)은 반감기 약 ${soleusHalf}일, 속근이 많은 삼두근 외측두(지근 ${Math.round(fatigue.typeI["삼두근 외측두"] * 100)}%)는 약 ${triLatHalf}일로, 부위 목록에서 지근 비율과 반감기를 확인할 수 있다. 근거는 Johnson et al. 1973의 근육별 지근 분포, Schiaffino & Reggiani 2011의 섬유형 생리학, Chen et al. 2011의 부위별 손상 비교를 결합한 추정 모델이다.`],
    ["날짜별 주요 부위", `완료 세트의 자극 총량을 큰 부위(가슴·등·어깨·팔·하체·복근·전완·종아리)별로 합산해 비중 높은 순 상위 ${historyTopParts.maxCount}개(2·3위는 ${historyTopParts.minSharePct}% 이상)를 표시한다. 세트당 자극 총량은 근육 자극 비율(%) × 강도계수(실패지점 ${stimulus.failureIntensity}배, 일반 ${stimulus.normalIntensity.toFixed(1)}) × 횟수계수(${stimulus.repBase}회 기준 ${stimulus.repMin}~${stimulus.repMax}) × 중량계수(√(부하 ÷ ${stimulus.loadRefKg}), ${stimulus.loadMin}~${stimulus.loadMax.toFixed(1)} 범위·덤벨 양손 합계·맨몸/어시스트 체중 반영·무중량 ${stimulus.loadFallback.toFixed(1)})로 계산한다.`],
    ["연속 운동주", "월요일부터 일요일까지 한 주에 완료 세트가 1개라도 있으면 운동한 주로 센다. 이번 주 기록이 아직 없으면 지난주까지의 연속을 유지한다."],
    ["참고 문서", "Johnson MA et al. (1973) Data on the distribution of fibre types in thirty-six human muscles. J Neurol Sci 18(1):111–129. DOI 10.1016/0022-510X(73)90023-3 · Schiaffino S, Reggiani C (2011) Fiber types in mammalian skeletal muscles. Physiol Rev 91(4):1447–1531 · Chen TC et al. (2011) Comparison in eccentric exercise-induced muscle damage among four limb muscles. Eur J Appl Physiol 111(2):211–223 · Jamurtas AZ et al. (2005) Comparison between leg and arm eccentric exercises of the same relative intensity on indices of muscle damage. Eur J Appl Physiol 95:179–185 · Ebben WP et al. (2011) 푸시업 지면반력 실측, J Strength Cond Res · de Leva P (1996) Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters. J Biomech 29(9):1223–1230 · Schoenfeld BJ et al. (2021) IUSCA 근비대 포지션 스탠드 · Brzycki M (1993) Strength testing—Predicting a one-rep max from reps-to-fatigue, JOPERD · Epley B (1985) Poundage Chart · O'Conner B et al. (1989) Weight Training Today · LeSuer DA et al. (1997) The accuracy of prediction equations for estimating 1-RM performance in the bench press, squat, and deadlift. J Strength Cond Res 11(4):211–213 · Nuzzo JL et al. (2024) Number of repetitions to failure across relative loads. Sports Med 54:303–321 · Saeterbakken AH et al. (2011) A comparison of muscle activity and 1-RM strength of three chest-press exercises. J Sports Sci 29(5):533–538 · Rodríguez-Ridao D et al. (2020) Effect of five bench inclinations on the EMG activity. IJERPH 17(19):7339 · Cotterman ML et al. (2005) Comparison of muscle force production using the Smith machine and free weights for bench press and squat. J Strength Cond Res 19(1):169–173 · Gullett JC et al. (2009) A biomechanical comparison of back and front squats. J Strength Cond Res 23(1):284–292 · Swinton PA et al. (2011) A biomechanical analysis of straight and hexagonal barbell deadlifts. J Strength Cond Res 25(7):2000–2009 · Ebben WP et al. (2008) / Wong DP et al. (2010) 하체·3대 운동 1RM 상관·회귀 추정, J Strength Cond Res. 부위별 회복 반감기를 직접 측정한 표는 문헌에 없어, 지근 분포와 손상 비교를 결합한 추정 모델이다."],
    ["기록 규칙", "기록은 오늘 날짜만 저장되고, 횟수가 0이거나 비어 있는 세트는 기록하지 않는다. 타깃 비율 DB에 없는 종목은 피로도 계산에서 제외된다."],
  ];
}
