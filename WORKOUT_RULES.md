# 운동 계산·운영 규칙

KDJ Lighthouse 운동 메뉴의 계산 공식·계수·데이터 규칙 정본.
**코드 정본은 `public/js/workout-rules.js`의 `WORKOUT_RULES` 하나다.**
화면 파일(`public/js/views/workout.js`)에 공식이나 상수를 따로 하드코딩하지 않으며,
공식·계수·임계치를 바꿀 때는 `public/js/workout-rules.js`와 이 문서를 함께 수정하고
`tests/workout.test.mjs`·`tests/rules_system.test.mjs`로 검증한다.

## 단일 정본 원칙

- 모든 운동 계산 상수·규칙표는 `public/js/workout-rules.js`의 `WORKOUT_RULES` (deep-freeze)에서 관리한다.
- 기록 탭 하단 「계산 방법 총정리」 안내 문구도 `workoutCalcSummaryRows()`가 `WORKOUT_RULES`에서 동적으로 생성해 코드와 화면 설명이 어긋나지 않게 한다.
- `public/js/views/workout.js`는 `../workout-rules.js`의 함수·상수만 가져다 쓰고 재선언하지 않는다.

## 1. 부하(load) · 볼륨(volume) · 덤벨 · 맨몸 규칙

- **세트 부하 (`workoutSetLoad`)**
  - 일반 중량 종목: `입력 무게(kg)`
  - **양손 덤벨 종목** (`isDualDumbbellExercise`, `WORKOUT_RULES.dumbbell`): 입력·표시는 **한쪽 무게(kg)** (`한쪽 20kg`)로 하고, 볼륨·1RM·자극 총량 등 합계 계산 시 `× 2` (양손 합계)를 적용한다.
    - 덤벨 판별(`isDumbbellExercise`): `includePattern`(`덤벨`·`dumbbell`·`DB`) → `excludePattern`(`케이블`·`머신`·`로프`·`바벨`) → `bareIncludePattern`(`해머 컬`·`아놀드 프레스`) 순으로 판별한다.
    - **원암·단일 덤벨 제외 (`isSingleDumbbellExercise`, `singleDumbbellPattern`)**: 한 팔로 수행하거나 덤벨 1개만 사용하는 종목(`원 암`·`원암`·`싱글 암`·`한 팔`·`한 손`·`편측`·`컨센트레이션`·`리닝`·`풀오버`·`스벤드 프레스`·`웨이터 컬`·`고블릿`·`트위스트`·`백 익스텐션`·`오버헤드 익스텐션` 등)은 `dumbbellMultiplier = 1`로 고정하며(`× 2` 미적용), 입력·기록 라벨도 일반 `kg`로 표시한다.
    - 맨몸·어시스트 종목에도 `× 2`를 적용하지 않는다.
  - **맨몸 종목** (`WORKOUT_RULES.bodyweight.rules`): `체중(kg) × 종목별 체중 비율`
    - 근거: 푸시업 계열(일반 0.64·무릎 0.49·손 올림 0.55·발 올림 0.70)은 Ebben et al. 2011 실측, 그 외(풀업/딥스 0.95·벤치딥 0.65·스쿼트/런지/점핑 스쿼트/버피 0.88·한쪽 다리 0.94·카프 레이즈 0.97·인버티드 로우 0.55·크런치/싯업 0.35·행잉 레그 레이즈 0.32)는 de Leva 1996 분절 질량 기준.
    - 규칙표 매칭 순서: 특수 변형(`knee_pushup`·`incline_pushup`·`decline_pushup`, `bench_dip`, `single_leg_squat`)을 상위 일반 패턴(`pushup`, `dips`, `bodyweight_squat_lunge`)보다 앞에 둔다.
    - 설정 탭 체중 미입력 시 맨몸·어시스트 부하는 `0`으로 처리한다.
  - **어시스트 종목**: `max(0, 체중 × 비율 − 보조 무게)` (보조 무게는 `보조 -Nkg`로 표시).
- **세트 볼륨 (`workoutSetVolume`)**: 완료 세트(`done`)만 대상으로 `세트 부하(kg) × 횟수`.

## 2. 반복 구간별 1RM 추정 공식 (`WORKOUT_RULES.oneRm`)

종목별 예상 1RM(`e1RM`)과 3대 운동 예측(`estimateBig3`) 모두 동일한 `estimateSet1RM`을 사용한다. 1회(`rawReps === 1` 또는 보정 후 `effReps <= 1`)는 해당 무게 그대로 반환한다.

| 반복 구간 | 공식명 | 수식 |
|---|---|---|
| 저반복 (1~6회) | Brzycki (1993) | `W × 36 ÷ max(1, 37 − R)` |
| 중반복 (7~14회) | Epley (1985) | `W × (1 + R ÷ 30)` |
| 고반복 (15회 이상) | O'Conner (1989) | `W × (1 + R ÷ 40)` |

- **종목별 e1RM (`estimateExerciseE1RM`)**
  - 완료 세트 중 유효 부하(`> 0`)·횟수(`>= 1`)가 있는 세트들의 최고 1RM을 반올림(kg)해 표시한다.
  - 양손 덤벨 종목은 한쪽 무게 `× 2` (양손 합계)를 `W`로 사용하고, 원암·단일 덤벨 종목은 입력 무게 그대로(`× 1`) 계산한다.
  - **1RM 무의미 종목 자동 제외** (`isMeaningful1RMExercise`):
    - 맨몸·어시스트 종목 전부 제외 (단, 3대 운동 예측 `estimateBig3`는 `estimateExerciseE1RM`이 아닌 `estimateSet1RM`을 직접 호출해 체중 입력 시 딥스·푸시업의 벤치 보조 추정(`dipsToBench`·`pushupToBench`)을 별도로 유지한다)
    - `WORKOUT_RULES.oneRm.excludedCategories` 4개 범주 제외: 유산소(`cardio`), 등척성 홀드(`isometric`: 플랭크·데드행·월싯·데드버그 등), 맨몸 코어(`bodyweightCore`: 레그 레이즈·AB 슬라이드·러시안 트위스트 등), 모빌리티/스트레칭(`mobility`).

## 3. 3대 운동 예측 (`WORKOUT_RULES.big3`)

- 대상 기간: 최근 `90일` 완료 세트 우선, 해당 기간 기록이 없으면 전체 기록 폴백. 저반복(`<= 12회`) 세트를 고반복보다 우선한다.
- 직접 바벨 기록(Tier 1)이 있으면 최우선으로 사용한다.
- 직접 기록이 없으면 같은 기능 근육군을 쓰는 기록 종목들을 코사인 유사도(`cosSim >= 0.20`) 제곱 가중치(`tierWeight × sim²`)로 가중 평균한다.
- 주요 환산 비율(`WORKOUT_RULES.big3.conversions`):
  - 덤벨(양손 합계) → 바벨: `÷ 0.85` (Saeterbakken et al. 2011)
  - 인클라인 `÷ 0.83`, 디클라인 `÷ 1.05`, 클로즈그립 `÷ 0.90`, 스미스 벤치 `÷ 0.97`, 스미스 스쿼트 `× 0.92`
  - 프론트 스쿼트 `÷ 0.80`, 저쳐 `÷ 0.82`, 고블릿 `÷ 0.65`, 가이드/핵/브이스쿼트 `× 0.83`
  - 레그 프레스: 반복-강도 보정 `× 0.68` (Nuzzo et al. 2024) 후 `(LP − 16.1) ÷ 1.66` (Wong et al. 2010)
  - 트랩바 `÷ 1.08`, RDL `÷ 0.75`, 스쿼트↔데드리프트 교차 추정 `1.15` 비율.

## 4. 세트 자극 총량 · 날짜별 주요 부위 (`WORKOUT_RULES.stimulus` · `historyTopParts`)

기록 탭 날짜별 `주요 부위(%)`, 주요 부위 필터, 공유 카드 미니 신체도 자극 강도는 모두 동일한 **자극 총량** 기준으로 계산한다 (`workoutSetStimulus`).

```
세트 자극 총량 = (근육 자극 비율 % ÷ 100) × 강도계수 × 횟수계수 × 중량계수
```

- **강도계수**: 실패지점 `1.25`, 일반 `1.0`
- **횟수계수**: `clamp(횟수 ÷ 10, 0.7, 1.3)`
- **중량계수**: 부하(`load`) `> 0`이면 `clamp(√(부하 ÷ 40), 0.6, 2.0)`, 무중량/체중 미입력 시 `1.0` 폴백
- **집계 대상**: 완료 세트(`done`) 기준. 완료 세트가 하나도 없는 날짜만 기록된 세트로 폴백한다.
- **표시 기준**: 8개 큰 부위(가슴·등·어깨·팔·하체·복근·전완·종아리)로 합산해 비중 높은 순 **최대 3개**(2·3위는 `5%` 이상만)를 표시한다.

## 5. 부위별 피로도 · 회복 속도 (`WORKOUT_RULES.fatigue`)

- 최근 `14일` 완료 세트를 대상으로 세부 부위 44종에 잔여 유효세트를 누적한다.
- 세트 유효자극: `(근육 자극 비율 % ÷ 100) × 강도계수(1.25 / 1.0) × 횟수계수(0.7~1.3) × exp(−경과일 ÷ τ)`
- 회복 시간상수: `τ = (2.8 − 1.8 × 지근 비율) × 손상 민감도 보정`, 반감기 `= τ × ln(2)` (지근 비율·민감도 표는 `WORKOUT_RULES.fatigue.typeI` · `susceptibility`가 정본).
- 잔여 유효세트 `8개`를 피로도 `100%`로 환산한다.

## 6. 루틴 · 순서 이동 · 오늘만 종목 추가 (`WORKOUT_RULES.routine`)

- **DAY 사이클**: 최소 `2일`, 최대 `7일`. 새 빈 루틴 기본값 `2일`, 기존 6일 루틴은 유지하되 임의 DAY 삭제로 최소 2일까지 축소 가능.
- **휴식일**: 주 최대 `4일`까지 설정 가능.
- **당기기·밀기 (`shiftHistory`)**: `[{ from: "YYYY-MM-DD", delta }]` 이력으로 저장해 **오늘 이후 날짜에만 적용**하고 어제까지 과거 날짜의 타깃은 고정 유지한다.
- **오늘만 종목 추가 (`dailyExtra`)**: 운동 탭에서 추가한 종목은 해당 날짜 `dailyExtra`에만 저장해 루틴 원본을 수정하지 않는다(최대 `60일` 보관).
- **자극 비율 정본**: D1 `exercise_muscle_targets` · `exercise_target_aliases` (`scripts/seed_exercise_targets.py`). `custom:` ID는 자극 비율을 비워 피로도·주요 부위 계산에서 제외한다.

## 7. 기록 공유 카드 (`WORKOUT_RULES.share` · `public/js/workout-share.js`)

- 투명 배경 PNG (`width: 1080`, `minHeight: 1350`, 종목 수에 따라 세로 동적 확장). SVG 생성·PNG 변환·공유 모달은 `public/js/workout-share.js`에 분리되어 있다.
- 포함 요소: 날짜, 주요 부위(자극 총량 기준), 총 볼륨, 완료 세트, 연속 운동주(`N주째`), 전/후면 자극 신체도(`BODY_SHAPE_GROUPS` 공유), 종목별 세트 상세(`N세트 무게 × 횟수`) + 종목 총볼륨 + (의미 있는 종목만) `e1RM`.
- **제외 요소**: 브랜드 워터마크(`KDJ LIGHTHOUSE`), `종목` 문구/개수 요약, 실패지점 표기.
