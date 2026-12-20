#!/usr/bin/env python3
"""토스 거래내역 JSON → D1 INSERT SQL 생성.

사용법:
  python3 scripts/import_transactions.py [JSON경로] [출력SQL]
  기본: ~/workspace/goals/jepq-isa/hidden_files/toss-transactions.json → seed_transactions.sql
적용:
  npx wrangler d1 execute kdj --remote --file=seed_transactions.sql
"""

# --- 아카이브 실행 가드 (일회성 이관 스크립트: 재실행 시 운영 데이터 덮임 방지) ---
import os as _os, sys as _sys
if "--i-understand-archive" in _sys.argv:
    _sys.argv.remove("--i-understand-archive")
elif _os.environ.get("KDJ_ARCHIVE_CONFIRM") != "1":
    raise SystemExit(
        "아카이브된 일회성 이관 스크립트입니다. 재실행하면 운영 데이터가 옛 상태로 "
        "덮일 수 있어 중단합니다. 정말 실행하려면 KDJ_ARCHIVE_CONFIRM=1 환경변수나 "
        "--i-understand-archive 플래그를 붙이세요.")
_sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent.parent))
# --- 가드 끝 ---
import hashlib
import json
import sys
from pathlib import Path

FIELDS = ["date", "section", "type", "name", "code", "fx", "qty",
          "amount_krw", "settle_krw", "price_krw", "fee_krw", "tax_krw",
          "amount_usd", "settle_usd", "price_usd", "fee_usd", "tax_usd",
          "balance_qty", "balance_krw", "balance_usd"]


from _common import sql_val


def row_hash(row, idx):
    # 동일 날짜·금액의 별도 거래가 실제로 존재하므로 순번을 해시에 포함한다.
    raw = json.dumps([row.get(f) for f in FIELDS], ensure_ascii=False)
    return hashlib.sha256(f"{idx}|{raw}".encode()).hexdigest()[:32]


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(
        "~/workspace/goals/jepq-isa/hidden_files/toss-transactions.json").expanduser()
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("seed_transactions.sql")
    rows = json.loads(src.read_text(encoding="utf-8"))
    lines = ["-- 거래내역 이관 (user_id=1)", "BEGIN TRANSACTION;"]
    cols = ", ".join(["user_id"] + FIELDS + ["row_hash"])
    for i, row in enumerate(rows):
        vals = ", ".join(["1"] + [sql_val(row.get(f)) for f in FIELDS]
                         + [sql_val(row_hash(row, i))])
        lines.append(
            f"INSERT OR IGNORE INTO transactions ({cols}) VALUES ({vals});")
    lines.append("COMMIT;")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"{len(rows)}행 → {out}")


if __name__ == "__main__":
    main()
