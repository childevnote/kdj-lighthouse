#!/usr/bin/env python3
"""노션 Task DB(날짜 있는 항목) → D1 events 테이블 동기화 SQL 생성.

notion-cli SQL 조회 사용. 100행 상한 때문에 분기 단위로 나눠 조회한다.
query_data_sources 사용량 한도(usage_limit_reached)에 걸리면 재시도하지 말고
리셋 후 다시 실행할 것.

사용법:
  python3 scripts/sync_events.py [출력SQL]   # 기본 seed_events.sql
적용 (전체 교체):
  python3 ~/workspace/custom-connectors/custom.cloudflare/bin/d1_exec.py \
    $CF_ACCOUNT_ID $CF_D1_DATABASE_ID seed_events.sql

노션 데이터는 읽기만 한다.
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
import json
import os
import sys
from pathlib import Path

from _common import notion_call, sql_val

DS = os.environ.get("NOTION_TASK_DS", "collection://<NOTION_DATA_SOURCE_ID>")


def query(sql):
    args = {"data": {"mode": "sql", "data_source_urls": [DS], "query": sql}}
    text = notion_call("notion-query-data-sources", args, timeout=120)["content"][0]["text"]
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        raise RuntimeError(f"노션 조회 실패 (사용량 한도 가능): {text[:300]}")
    if isinstance(parsed, dict) and parsed.get("code"):
        raise RuntimeError(f"노션 조회 실패: {text[:300]}")
    return parsed.get("results", [])


def fetch_all():
    """2024~2028 분기 분할 조회. 분기당 100행 상한에 닿으면 월 단위로 쪼갠다."""
    rows, seen = [], set()

    def collect(lo, hi, depth=0):
        got = query(
            f'SELECT "이름", "분류", "date:날짜:start", "date:날짜:end", url '
            f'FROM "{DS}" WHERE "date:날짜:start" >= \'{lo}\' '
            f'AND "date:날짜:start" < \'{hi}\'')
        if len(got) >= 100 and depth < 2:
            # 기간을 반으로 나눠 재조회
            from datetime import date, timedelta
            d0 = date.fromisoformat(lo)
            d1 = date.fromisoformat(hi)
            mid = d0 + (d1 - d0) / 2
            collect(lo, mid.isoformat(), depth + 1)
            collect(mid.isoformat(), hi, depth + 1)
            return
        for r in got:
            if r.get("url") not in seen:
                seen.add(r.get("url"))
                rows.append(r)

    for year in range(2024, 2029):
        for m0 in (1, 4, 7, 10):
            lo = f"{year}-{m0:02d}-01"
            hi = f"{year + (m0 == 10)}-{(m0 + 2) % 12 + 1:02d}-01"
            collect(lo, hi)
    return rows


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("seed_events.sql")
    rows = fetch_all()
    lines = ["-- 일정 동기화 (user_id=1, 전체 교체)",
             "DELETE FROM events WHERE user_id = 1;"]
    for r in rows:
        if not r.get("date:날짜:start") or not r.get("이름"):
            continue
        vals = [1, r["이름"], r["date:날짜:start"], r.get("date:날짜:end"),
                r.get("분류"), r.get("url")]
        lines.append(
            "INSERT OR REPLACE INTO events "
            "(user_id, title, date, end_date, category, notion_url) VALUES "
            f"({vals[0]}, {', '.join(sql_val(v) for v in vals[1:])});")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"일정 {len(lines) - 2}건 → {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
