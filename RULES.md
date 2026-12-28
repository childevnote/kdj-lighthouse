# 데이터·운영 규칙

KDJ Lighthouse의 데이터 정본과 쓰기 규칙. 화면 규칙은 `UI_RULES.md`,
지출·혜택 파서는 `EXPENSE_RULES.md`·`BENEFIT_RULES.md`, 운동 계산 공식·규칙은
`WORKOUT_RULES.md` (`public/js/workout-rules.js`)가 정본이다.
새 규칙이 정해지면 이 문서에 추가하고, 코드 강제와 테스트를 같은 작업에서 넣는다.

## 설정(settings) 키

- 범용 `PUT /api/settings`, `PUT|DELETE /api/settings/:key`는 허용 목록
  (`SETTING_VALIDATORS`)에 있는 키만 쓴다. 허용 목록에 없는 키는 400으로 거부한다.
  새 설정 키를 추가할 때는 허용 목록에 검증 함수와 함께 등록한다.
- 전용 경로 키는 범용 API로 조회·변경·삭제할 수 없다 (403):
  `workout_plan`(운동 `/api/workouts/plan`), `weather_places`, `news_stocks`,
  `session_version`, `assets_seeded`, 백필 완료 플래그(`*_backfilled`).
  이 키들은 서버 내부 코드와 전용 API만 쓴다.
- 일괄 PUT은 전부 검증한 뒤에만 쓴다. 하나라도 틀리면 아무것도 반영하지 않는다.
- 월 예산 정본은 `settings.month_budget` 하나다.

## 동시 수정 잠금 (낙관적 잠금)

- 사용자 편집 대상 행(`notes`·`expenses`·`events`·`assets`·`holdings`)은
  `version` 열을 갖고, 수정될 때마다 1씩 오른다.
- 클라이언트는 수정 요청에 `expected_version`(화면을 열 때 본 version)을 보낸다.
  서버 version과 다르면 409 `version_conflict`로 거부하고, 화면은 롤백 후
  새로고침을 안내한다. 마지막 쓰기가 조용히 이기는 동작은 금지다.
- `expected_version`을 보내지 않는 스킬·자동화 쓰기는 허용하되 version은 올린다.
  자동화가 바꾼 행을 옛 화면에서 저장하면 충돌로 걸린다.

## 노트 수동 고정

- 노트 고정은 `notes.pinned_at`(NULL=고정 아님)이 정본이며 전 종류 공통이다.
  고정 문서는 목록·건수·facet에서 제외해 검색조건 위 카드로 분리하고,
  전역 검색에서는 그대로 찾는다. 토글은 `PATCH /api/notes/:id`의
  `{pinned: true|false}`만 받는다.
- 고정 토글은 표시 메타데이터라 `version`·`updated_at`을 올리지 않는다
  (편집 중 자동 저장 충돌·수정날짜 변경 방지). 변경 기록·백업·복원에는
  `pinned_at`을 포함하고, 고정 도입 전 스냅샷 복원 시 현재 고정 상태를 유지한다.
- `pinned_at` 열을 처음 만들 때만 기존 「일일 업무 일지」를 고정 상태로
  승계한다. 이후 수동 해제는 다시 자동으로 고정하지 않는다.

## 부분 수정

- PUT이어도 **생략한 필드는 기존 값을 유지**한다. 값을 비우려면 명시적
  `null`(또는 빈 문자열)을 보낸다.
- upsert(보유 종목·거래내역·리포트)도 같다: 생략 필드는 기존 행 값을 유지하고,
  신규 행에서만 기본값을 쓴다.
- PATCH는 보낸 필드만 바꾼다 (기존 동작 유지).

## 백업 범위

- 백업(`GET /api/admin/backup`, 세션 전용)은 사용자 데이터 전체와 혜택 원장
  (`shortcut_benefit_lines`)을 포함한다. 본문에 `schema_version`,
  `included_tables`, `excluded_tables`(사유 포함), 테이블별 `counts`,
  실패 시 `complete: false`와 `failed_tables`를 명시한다.
- 제외: 인증 비밀(`passkeys`·`shortcut_tokens`·`session_version` — 복원 시
  옛 세션·토큰 부활 방지, 새 기기 재등록·재발급으로 복구),
  단기 운영 데이터(`auth_attempts`·`req_stats`·`d1_usage`·`api_errors`·
  `news_items`·`perf_samples`).
- 파일 삭제는 복원 불가다 (데이터를 보관하지 않음). 삭제 전 확인창에서 경고한다.

## 명칭

- 관리 화면 명칭은 PC·모바일·페이지 제목 모두 **관리**로 통일한다.
  모바일 하단 네브 상위 그룹도 "관리"다. "설정"은 루틴 설정·설정 코드처럼
  개별 설정 항목에만 쓴다.

## 스켈레톤

- 전 페이지 공통: 제목·설명·탭 등 고정 데이터는 진입 즉시 실제 요소로
  표시하고, 불러오는 값만 스켈레톤으로 둔다. 스켈레톤은 지연 없이 즉시
  표시하고 실제 배치·규격을 유지하며, 데이터는 도착하는 대로 자리별로 채운다.
  상세 규칙은 `UI_RULES.md` 로딩 규칙이 정본이다.
- 스켈레톤은 메뉴뿐 아니라 **탭·보기 모드별 실제 배치**와 맞춘다:
  관리 탭(현황/데이터/보안/변경/스킬/문서), 일정 달력/칸반, 운동 피로도 카드 포함.
  배치를 바꾸면 같은 작업에서 `viewShellHtml`·`skeletonHtml`도 고친다.

## 인프라 현행화

- 인프라가 바뀌면(서비스·저장소·연결·자동화·배포 경로 추가/삭제/교체)
  같은 작업에서 관리 페이지 인프라 구성도(노드·연결·설명·헬스체크 근거)와
  관련 스킬 문서를 함께 현행화한다. 한쪽만 고치고 끝내지 않는다.

## 원자성·멱등 (ACID)

- 본문 쓰기와 변경 기록(history)은 **한 batch(트랜잭션)** 로 실행한다
  (`atomicWrite`). history 기록이 실패하면 본문도 롤백된다.
  version 가드에 걸려 수정이 0행이면 history도 남기지 않는다
  (`changes() > 0` 가드).
- 단축어(사진 지출·혜택 반영) 수정도 `version`을 올린다. 옛 화면에서
  저장하면 409 충돌로 걸린다.
- 혜택 원장 정리(중복 삭제)·추가와 필드 재계산·history는 한 batch다.
  정리만 되고 재계산이 실패해 부풀려진 값이 고정되는 일을 막는다.
- 생성 POST(일정·지출·노트·자산·레지스트리·파일)는 멱등 키를 받는다
  (`Idempotency-Key` 헤더 또는 본문 `idempotency_key`). 같은 키 재전송은
  중복 행을 만들지 않고 기존 행을 `duplicate: true`로 돌려준다.
  클라이언트는 진행 중 같은 생성 요청을 공유하고 키를 자동 전송한다.
- 날짜·일시는 형식만이 아니라 **실제 달력 값**까지 검증한다
  (2월 30일·13월·24시 거부). 지출은 할인+적립 합계가 결제 금액
  (실지출이 더 크면 실지출)을 넘을 수 없다.
- 백업 가져오기(`POST /api/admin/backup/import`, 세션 전용)는 백업에 든
  테이블만 한 batch로 통째 교체한다. 불완전 백업(`complete: false`)은
  거부하고, 인증 비밀과 `session_version`은 복원하지 않는다.
  중간 실패 시 기존 데이터가 그대로 남는다.

## 성능 실측 적재

- 성능 탭에 클릭 진입할 때마다 성능 실측 1건을 `perf_samples`에 적재한다
  (`POST /api/admin/perf-samples`, 세션 전용). 값은 문서 TTFB·API 핑
  3회 중앙값(api_def=2)·DB 응답·통계 집계·화면 너비다. 현황 탭은
  측정·적재하지 않고 저장된 실측 데이터만 표시한다.
- 적재 상한은 두지 않는다. 365일 지난 행은 적재 시 정리한다.
  실시간 계측만으로는 개선 추이를 볼 수 없어 적재하되,
  조건(기기·네트워크·캐시)이 달라 방향 확인용이다.
- 주간·수동 관리 문서(admindoc) 생성 경로(`POST /api/admin/weekly-doc`)는
  제거됐다. 기존 admindoc 노트는 보기 전용 가드(직접 생성·수정·삭제·
  컬럼 변경 403, 고정 토글만 허용)를 유지한다. 컨디션 기준 시각
  초기화 엔드포인트(`POST /api/admin/condition-reset`, 세션 전용)는
  유지하되 화면 버튼은 두지 않는다.

## 서버 코드 구조 (`src/worker/`)

- **서버 코드는 `src/worker/`만 수정한다. `public/_worker.js`는 esbuild 빌드 산출물이며 직접 수정 금지.**
- 수정 후 `npm run build`(또는 `npm test` / `npm run deploy`)로 `public/_worker.js`를 다시 생성해 함께 커밋한다.
- 서버 소스 파일을 `public/` 아래 여러 파일로 두지 않는다(정적 자산 노출 방지).
- 의존 방향은 `config → lib → domains → index` 한 방향만 허용하며 순환 import·`node:` 내장 모듈·외부 패키지 import를 금지한다. 각 파일은 2,000줄 이하를 유지한다(`tests/worker_structure.test.mjs` 검증).

| 경로 | 역할 |
|---|---|
| `src/worker/index.js` | 진입점 (`export default { fetch }`, `handleFetch`, `onRequest` 라우팅) |
| `src/worker/config.js` | 상수·CSP·보안 헤더·업로드/저장공간 한도·보호 설정 키 |
| `src/worker/lib/http.js` | HTTP 응답(`json`), `HttpError`, 캐시·보안 헤더, 바디 파싱, Base64/상수시간 비교 |
| `src/worker/lib/auth.js` | 세션·HMAC 토큰·WebAuthn(Passkey)·인증 레이트리밋·CSRF (`authRoute`) |
| `src/worker/lib/validate.js` | 날짜/시간(KST)·일정/지출/노트 입력 검증 및 SQL 검색 헬퍼 |
| `src/worker/lib/db.js` | `uidOf`, `withUserDb`, `trackedDb`, `execBatch`, 멱등 키, 낙관적 잠금, `file_refs`, `ensureRegistry` |
| `src/worker/lib/history.js` | 변경 기록(`recordHistory`, `rowChangeDesc`, `atomicWrite`) 및 시점 복원 역적용 |
| `src/worker/lib/schema.js` | 도메인 공용 스키마 보장(`ensureWorkouts`, `ensureAssets`, `ensureShortcutTokens`, `ensureExpenseSource`, `ensureBenefitLedger`) |
| `src/worker/lib/expense_match.js` | 지출 가맹점명 6글자 별칭 매칭·수동 수정 필드 잠금 순수 도메인 로직 |
| `src/worker/lib/workout_validate.js` | 운동 루틴·체중/골격근량·일별 추가 종목·이동 이력 정규화 및 검증 |
| `src/worker/lib/telemetry.js` | isolate 메모리 버퍼링 텔레메트리(`recordTelemetry`, `flushTelemetry`), API 에러 집계, 성능 실측 추이, `adminStats`, 컨디션 판정 |
| `src/worker/lib/expense_parsers.js` | 승인 문자·사진 지출·토스 포인트·혜택 화면 순수 OCR/텍스트 파서 |
| `src/worker/lib/static_assets.js` | 워커 내장 아이콘(`iconResponse`) 및 로그인 페이지 HTML(`LOGIN_PAGE`) |
| `src/worker/domains/finance.js` | 보유 종목·거래내역·리포트·요약·환율·미국 지수(`fxAverages` 포함) |
| `src/worker/domains/expenses.js` | 지출 CRUD·사진/단축어 지출·혜택 반영·단축어 토큰 관리 |
| `src/worker/domains/notes.js` | 노트 CRUD·고정·사용자 컬럼 |
| `src/worker/domains/events.js` | 일정(달력/칸반) CRUD |
| `src/worker/domains/assets.js` | 자산관리·순자산 스냅샷·추이 |
| `src/worker/domains/settings.js` | 허용 목록 기반 설정 API |
| `src/worker/domains/workouts.js` | 운동 기록·루틴·종목 타깃 API |
| `src/worker/domains/registry.js` | 메뉴·스킬 레지스트리 |
| `src/worker/domains/search.js` | 전역 검색(노트·지출) |
| `src/worker/domains/files.js` | 파일 업로드/서빙(Range 파싱 포함)·DB 용량 관리·파일 삭제·R2 이관 |
| `src/worker/domains/weather.js` | 날씨 조회(WeatherKit·Open-Meteo·wttr) |
| `src/worker/domains/news.js` | 뉴스 조회(DB 캐시·RSS/트렌드) |
| `src/worker/domains/admin.js` | 변경 기록/복원, 백업 내보내기/가져오기, 전 기기 로그아웃, 패스키 관리, 클라이언트 오류 수집, 성능 실측, 컨디션 초기화, 주간 점검 문서 |

## 통합 빌드·프론트엔드 구조 (`scripts/build.mjs`, `public/`)

- `npm run build` (`scripts/build.mjs`)가 백엔드(`public/_worker.js`, minify)와 프론트엔드(`public/assets/app-<hash>.js` 코드 분할 청크 + `public/assets/style-<hash>.css` 압축 번들 + 지연 로딩용 `public/assets/blocknote-<hash>.css`)를 동시에 빌드하고 `public/index.html`의 자산 경로를 content-hash로 자동 갱신한다.
- CSS 정본은 `public/styles/` 모듈 8개(`tokens`, `layout`, `components`, `calendar-modal`, `editor`, `responsive`, `overlays-motion`, `views-extended`) + `public/styles/index.css`이며, 빌드 시 개발/테스트 호환용 `public/style.css`와 운영용 `public/assets/style-<hash>.css`를 함께 생성한다.
- 프론트엔드 대형 뷰·편집기는 역할별 모듈로 분리해 관리한다(`public/js/route-state.js`, `public/js/domain/finance-math.js`, `public/js/admin/infra.js`, `public/js/editor/parse.js`, `public/js/editor-bn/{convert.js,schema.jsx,menus.jsx,mount.jsx}`, `public/js/workout/model.js`, `public/js/workout/analytics.js`, 구조 가드: `tests/frontend_structure.test.mjs`).
- 해시 번들(`/assets/*`)은 `Cache-Control: private, max-age=31536000, immutable` 및 Service Worker(`kdj-static-v6`) cache-first로 서빙하고(누락·오류·HTML fallback 응답은 `404`/`no-store`로 장기 캐시 오염 차단, SW 미스 시 `cache: "reload"`), `/data/*`는 1일 캐시, API와 HTML은 항상 최신(no-store/no-cache)으로 서빙한다.
- **푸시할 때 빌드 산출물은 `public/assets/` 전체(app·style·chunks 전부)와 `public/index.html`, `public/_worker.js`를 빠짐없이 포함한다.** 해시가 바뀌면 청크 파일명이 전부 바뀌어, 일부만 올리면 청크 요청에 SPA fallback HTML이 반환돼 MIME 오류로 앱 부팅이 죽는다 (2026-12-27 사고: 청크 14개 누락). 푸시 후에는 원격 트리와 로컬 `public/assets`를 대조해 누락이 없는지 확인한다.


