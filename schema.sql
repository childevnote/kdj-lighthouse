-- logkdj D1 스키마 (SQLite)
-- 모든 사용자 데이터 테이블은 user_id 포함 (멀티유저 대비)

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  display_name TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Seoul',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER NOT NULL REFERENCES users(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS holdings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,              -- 종목명
  ticker TEXT,                     -- 티커/종목코드
  market TEXT,                     -- 미국/국내/기타
  account TEXT,                    -- 토스증권/ISA
  qty REAL NOT NULL DEFAULT 0,
  avg_price REAL,                  -- 평균매수가 (숫자)
  currency TEXT NOT NULL DEFAULT 'KRW',  -- USD/KRW
  purchase_fx REAL,                -- 매수시점환율 (원/USD)
  target_weight REAL,              -- 목표비중 (0~1)
  current_price REAL,              -- 현재가 (ts 갱신)
  eval_krw REAL,                   -- 평가금액(원) (ts 갱신)
  return_rate REAL,                -- 수익률 (0.1 = 10%)
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  version INTEGER NOT NULL DEFAULT 1, -- 동시 수정 잠금
  UNIQUE (user_id, account, name)
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,              -- YYYY-MM-DD
  section TEXT NOT NULL,           -- 원화/달러
  type TEXT NOT NULL,              -- 거래구분 (구매/판매/환전원화출금 등)
  name TEXT,
  code TEXT,
  fx REAL,                         -- 환율
  qty REAL,
  amount_krw REAL,
  settle_krw REAL,
  price_krw REAL,
  fee_krw REAL,
  tax_krw REAL,
  amount_usd REAL,
  settle_usd REAL,
  price_usd REAL,
  fee_usd REAL,
  tax_usd REAL,
  balance_qty REAL,
  balance_krw REAL,
  balance_usd REAL,
  row_hash TEXT NOT NULL,          -- 중복 입력 방지
  UNIQUE (user_id, row_hash)
);
CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tx_user_type_date ON transactions(user_id, type, date DESC, id DESC);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,              -- YYYY-MM-DD
  kind TEXT NOT NULL,              -- 총수익률/TradingSecretary
  total_eval_krw REAL,
  principal_krw REAL,
  return_rate REAL,
  fx_rate REAL,                    -- 기준환율
  fx_pnl_krw REAL,                 -- 환차손익
  body TEXT,                       -- 리포트 본문 (마크다운)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, date, kind)
);

-- 개인 단계 기본 사용자 (id=1). 이메일은 배포 후 실제 값으로 교체.
INSERT OR IGNORE INTO users (id, email, display_name) VALUES (1, 'owner@example.com', 'kim');

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  date TEXT NOT NULL,              -- YYYY-MM-DD (시작, 시간 포함 시 ISO)
  end_date TEXT,                   -- YYYY-MM-DD (종료, 없으면 NULL)
  category TEXT,                   -- 노션 분류
  priority TEXT,                   -- 중요도1/중요도2/기록 (NULL=없음)
  focus TEXT,                      -- 집중/여유 (NULL=여유)
  done INTEGER NOT NULL DEFAULT 0, -- 완료 여부
  notion_url TEXT,
  version INTEGER NOT NULL DEFAULT 1, -- 동시 수정 잠금
  UNIQUE (user_id, notion_url)
);
CREATE INDEX IF NOT EXISTS idx_events_user_date ON events(user_id, date);

CREATE TABLE IF NOT EXISTS passkeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  credential_id TEXT UNIQUE NOT NULL,  -- base64url
  public_key TEXT NOT NULL,            -- JSON {jwk, alg}
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,              -- 이름
  paid_at TEXT,                    -- 결제일시 ISO (YYYY-MM-DD[THH:MM])
  amount REAL,                     -- 금액
  actual REAL,                     -- 실지출
  card_discount REAL,              -- 카드 할인
  prime REAL,                      -- 프라임 적립
  total_spend_cum REAL,            -- 총 지출 (월 누적, 노션 원본값)
  total_actual_cum REAL,           -- 총실지출 (월 누적, 노션 원본값)
  month_perf_cum REAL,             -- 해당 월 실적 (누적, 노션 원본값)
  month_benefit_cum REAL,          -- 해당 월 혜택 (누적, 노션 원본값)
  category TEXT,                   -- 유형
  method TEXT,                     -- 종류
  io TEXT,                         -- 지출/수익
  month TEXT,                      -- 월 (노션 select 원본값)
  notion_url TEXT,
  source TEXT,                     -- 기록 출처: 자동입력/수동입력/사진입력/이관입력 (읽기 전용)
  name_locked INTEGER NOT NULL DEFAULT 0, -- 수동 수정 이름 잠금 (사진 입력이 덮지 않음)
  name_aliases TEXT,               -- 수동 수정 전 원래 이름 JSON 배열 (혜택 매칭용 별칭)
  locked_fields TEXT,              -- 수동 수정 필드 잠금 JSON 배열 (사진/혜택 호출이 덮지 않음)
  memo TEXT,                       -- 메모 (최대 100자, 기존 행은 빈 값)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  version INTEGER NOT NULL DEFAULT 1, -- 동시 수정 잠금
  UNIQUE (user_id, notion_url)
);
CREATE INDEX IF NOT EXISTS idx_expenses_user_paid ON expenses(user_id, paid_at);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,              -- qt/sermon/resume/project/worklog/briefing/mail
  title TEXT NOT NULL,
  date TEXT,                       -- YYYY-MM-DD
  meta TEXT,                       -- JSON (본문 범위, 설교자, 종류 등)
  body TEXT,                       -- 마크다운 본문
  notion_url TEXT,
  pinned_at TEXT,                  -- 수동 고정 시각 (NULL=고정 아님, 목록에서 분리해 상단 카드로 표시)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  version INTEGER NOT NULL DEFAULT 1, -- 동시 수정 잠금
  UNIQUE (user_id, notion_url)
);
CREATE INDEX IF NOT EXISTS idx_notes_user_kind ON notes(user_id, kind, date);
CREATE INDEX IF NOT EXISTS idx_notes_user_kind_pinned ON notes(user_id, kind, pinned_at);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  data TEXT,                       -- base64 (R2 미바인딩 시 폴백, R2 저장 시 NULL)
  r2_key TEXT,                     -- R2 오브젝트 키 (FILES_BUCKET 바인딩 시 사용)
  source_ref TEXT,                 -- 노션 파일 uuid (중복 이관 방지)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_files_user_created ON files(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS file_refs (
  user_id INTEGER NOT NULL REFERENCES users(id),
  file_id INTEGER NOT NULL,
  entity TEXT NOT NULL,            -- notes/reports
  entity_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, file_id, entity, entity_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_file_refs_entity ON file_refs(user_id, entity, entity_id);

CREATE TABLE IF NOT EXISTS req_stats (
  day TEXT NOT NULL,              -- KST YYYY-MM-DD
  hour INTEGER NOT NULL,          -- KST 0-23
  path_group TEXT NOT NULL,       -- /, /stocks, /api/notes 등 (숫자 id는 :id)
  method TEXT NOT NULL,
  status_class TEXT NOT NULL,     -- 2xx/3xx/4xx/5xx
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hour, path_group, method, status_class)
);

CREATE TABLE IF NOT EXISTS perf_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  day TEXT NOT NULL,              -- KST YYYY-MM-DD (하루 최대 20건)
  created_at TEXT NOT NULL,       -- ISO8601 (UTC)
  ttfb_ms INTEGER,                -- 문서 TTFB (클라이언트 navigation timing)
  api_ms INTEGER,                 -- API 핑 왕복 (클라이언트 실측, 정의는 api_def)
  api_def INTEGER NOT NULL DEFAULT 1, -- 1=통계+핑 합산(구), 2=핑 3회 순차 중앙값
  db_ms INTEGER,                  -- DB 핑 (서버 실측)
  stats_ms INTEGER,               -- 통계 집계 (서버 실측)
  font_bytes INTEGER,             -- 이번 로드 폰트 전송량 (0=캐시)
  viewport_w INTEGER              -- 측정 화면 너비 (조건 구분용)
);
CREATE INDEX IF NOT EXISTS idx_perf_samples_user_day ON perf_samples(user_id, day, id);
CREATE INDEX IF NOT EXISTS idx_perf_samples_user_id ON perf_samples(user_id, id DESC);

CREATE TABLE IF NOT EXISTS d1_usage (
  day TEXT PRIMARY KEY,               -- UTC YYYY-MM-DD (Cloudflare 한도 리셋 기준)
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  queries INTEGER NOT NULL DEFAULT 0
);

-- 조회 성능 보강 인덱스 (신규/기존 DB 모두 안전 적용)
CREATE INDEX IF NOT EXISTS idx_holdings_user_eval ON holdings(user_id, eval_krw DESC);
CREATE INDEX IF NOT EXISTS idx_holdings_user_eval_pos ON holdings(user_id, eval_krw DESC) WHERE qty > 0;
CREATE INDEX IF NOT EXISTS idx_reports_user_kind_date ON reports(user_id, kind, date);
CREATE INDEX IF NOT EXISTS idx_events_user_end ON events(user_id, end_date);
CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);



CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,        -- ISO8601 (UTC)
  actor TEXT NOT NULL,             -- 사용자/스킬/복원
  entity TEXT NOT NULL,            -- notes/expenses/events/holdings/reports/transactions/settings/passkeys
  entity_id TEXT,                  -- 행 id (settings는 key)
  menu TEXT NOT NULL,              -- 표시용 메뉴명
  title TEXT,                      -- 대상 제목
  action TEXT NOT NULL,            -- 생성/수정/삭제/배치/배치 초기화/복원
  summary TEXT,
  before_json TEXT,                -- 변경 전 스냅샷 (생성이면 NULL)
  after_json TEXT,                 -- 변경 후 스냅샷 (삭제면 NULL)
  batch_id TEXT,                   -- 시점 복원 묶음
  restored_from INTEGER            -- 복원이 되돌린 history id
);
CREATE INDEX IF NOT EXISTS idx_history_user_id ON history(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_history_user_created ON history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_user_actor_created ON history(user_id, actor, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_user_actor_entity_created ON history(user_id, actor, entity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_user_menu ON history(user_id, menu, id DESC);
CREATE INDEX IF NOT EXISTS idx_history_user_entity_eid_id ON history(user_id, entity, entity_id, id);
CREATE INDEX IF NOT EXISTS idx_notes_user_kind_unpinned_date ON notes(user_id, kind, date DESC, id DESC) WHERE pinned_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_settings_key_user ON settings(key, user_id);
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(lower(email));
CREATE INDEX IF NOT EXISTS idx_files_user_unmigrated ON files(user_id, id) WHERE r2_key IS NULL AND data IS NOT NULL AND data <> '';

CREATE TABLE IF NOT EXISTS registry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  menu TEXT NOT NULL,
  name TEXT NOT NULL,
  data_desc TEXT,
  add_method TEXT,
  skill TEXT,
  skill_path TEXT,
  schedule TEXT,
  cron_id TEXT,
  content TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  applied_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_registry_user_menu ON registry(user_id, menu, id);

CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,              -- 계좌명
  kind TEXT NOT NULL DEFAULT '기타', -- 적금/청약/예금/현금/기타
  balance REAL NOT NULL DEFAULT 0, -- 기록 잔액 (base_date 기준)
  monthly REAL NOT NULL DEFAULT 0, -- 월 납입액
  base_date TEXT,                  -- 잔액 기준일 YYYY-MM-DD
  maturity TEXT,                   -- 만기일 YYYY-MM-DD
  memo TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  version INTEGER NOT NULL DEFAULT 1 -- 동시 수정 잠금
);
CREATE INDEX IF NOT EXISTS idx_assets_user_sort ON assets(user_id, sort, id);

CREATE TABLE IF NOT EXISTS asset_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,              -- YYYY-MM-DD
  total_krw REAL NOT NULL,         -- 총 순자산 (주식+현금성+기타)
  cash_krw REAL NOT NULL,          -- 현금성 자산 (적금/청약/예금/현금 예상 잔액)
  stock_krw REAL NOT NULL,         -- 주식 총평가
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, date)
);

-- 인증 시도 횟수 제한 (IP 해시 키, 실패 10회/10분 → 15분 차단)
CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT PRIMARY KEY,            -- scope:sha256(IP)
  fails INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,   -- epoch ms
  blocked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_updated ON auth_attempts(updated_at);

-- 워커 ensure DDL과 동기화 (복원 시 schema.sql만으로 완전한 DB가 되도록)
CREATE TABLE IF NOT EXISTS api_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  root TEXT, method TEXT, actor TEXT, message TEXT, stack TEXT, status INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_errors_created ON api_errors(created_at DESC);

CREATE TABLE IF NOT EXISTS shortcut_tokens (
  user_id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shortcut_tokens_hash ON shortcut_tokens(token_hash);

CREATE TABLE IF NOT EXISTS shortcut_benefit_lines (
  user_id INTEGER NOT NULL,
  line_hash TEXT NOT NULL,
  expense_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  component TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, line_hash)
);
CREATE INDEX IF NOT EXISTS idx_benefit_lines_user_exp_kind
  ON shortcut_benefit_lines(user_id, expense_id, kind, created_at, line_hash, amount, component);

CREATE TABLE IF NOT EXISTS news_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 0, -- 0=공용(popular/macro/domestic), 양수=사용자별 stocks
  tab TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT,
  tag TEXT,
  link TEXT NOT NULL,
  summary TEXT,
  summary_kind TEXT,
  published_at TEXT,
  collected_at TEXT NOT NULL DEFAULT (datetime('now')),
  rank INTEGER,
  batch INTEGER,
  UNIQUE (user_id, tab, link)
);
CREATE INDEX IF NOT EXISTS idx_news_items_collected ON news_items(collected_at);
CREATE INDEX IF NOT EXISTS idx_news_items_user_tab_pub ON news_items(user_id, tab, published_at DESC, collected_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_items_user_tab_batch ON news_items(user_id, tab, batch DESC, rank ASC);

CREATE TABLE IF NOT EXISTS workout_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  exercise TEXT NOT NULL,
  exercise_id TEXT,
  set_no INTEGER NOT NULL,
  weight REAL,
  reps INTEGER,
  to_failure INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, date, exercise, set_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_logs_user_date_exid_set
  ON workout_logs(user_id, date, exercise_id, set_no) WHERE exercise_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS exercise_muscle_targets (
  id INTEGER PRIMARY KEY,
  exercise TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  targets TEXT NOT NULL,
  source_version TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exercise_target_aliases (
  alias TEXT PRIMARY KEY,
  exercise TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
