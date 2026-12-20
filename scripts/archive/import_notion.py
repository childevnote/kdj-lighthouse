#!/usr/bin/env python3
"""노션 주식 DB(보유 종목)·주식 리포트 DB → D1 INSERT SQL 생성.

notion-cli의 view mode 조회를 사용한다 (SQL 조회 한도와 무관).
사용법:
  python3 scripts/import_notion.py [출력SQL]   # 기본 seed_holdings_reports.sql
적용:
  npx wrangler d1 execute kdj --remote --file=seed_holdings_reports.sql

주의: 노션 뷰 URL은 환경마다 다를 수 있다. 아래 VIEW 상수는
주식 DB에 만든 임시 뷰 기준이며, 실패하면 notion-cli 도구 스키마에서
view mode 사용법을 확인해 조정할 것. 노션 데이터는 읽기만 한다.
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

# 주식 DB / 주식 리포트 DB data source
STOCK_DS = os.environ.get("NOTION_STOCK_DS", "collection://<NOTION_DATA_SOURCE_ID>")
REPORT_DS_URL = os.environ.get("NOTION_REPORT_DS_URL", "https://app.notion.com/p/<NOTION_PAGE_ID>")


def query_view(view_url):
    """view mode 조회. 반환: 행 dict 리스트."""
    args = {"data": {"mode": "view", "view_url": view_url}}
    data = notion_call("notion-query-data-sources", args, timeout=120)
    text = data["content"][0]["text"]
    parsed = json.loads(text)
    if isinstance(parsed, dict) and parsed.get("code"):
        raise RuntimeError(f"노션 조회 실패: {text[:300]}")
    return parsed.get("results", parsed if isinstance(parsed, list) else [])


def holdings_sql(rows):
    lines = []
    for r in rows:
        if r.get("상태") != "보유중":
            continue
        vals = [1, r.get("이름"), r.get("티커") or r.get("종목코드"),
                r.get("시장"), r.get("계좌"), r.get("수량") or 0,
                r.get("평균매수가(숫자)"), r.get("통화") or "KRW",
                r.get("매수시점환율"), r.get("목표비중"),
                None, r.get("평가금액(원)"), r.get("수익률")]
        cols = ("user_id, name, ticker, market, account, qty, avg_price, "
                "currency, purchase_fx, target_weight, current_price, "
                "eval_krw, return_rate")
        lines.append(
            f"INSERT OR REPLACE INTO holdings ({cols}) VALUES "
            f"({', '.join(sql_val(v) for v in vals)});")
    return lines


def reports_sql(rows):
    lines = []
    for r in rows:
        name = r.get("이름") or ""
        date = (r.get("날짜") or name[:10])[:10]
        kind = "총수익률" if "총수익률" in name else "TradingSecretary"
        vals = [1, date, kind, r.get("총평가금(원)"), r.get("원금(원)"),
                r.get("수익률"), r.get("기준환율"), r.get("환차손익"),
                r.get("최근조언")]
        cols = ("user_id, date, kind, total_eval_krw, principal_krw, "
                "return_rate, fx_rate, fx_pnl_krw, body")
        lines.append(
            f"INSERT OR IGNORE INTO reports ({cols}) VALUES "
            f"({', '.join(sql_val(v) for v in vals)});")
    return lines


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(
        "seed_holdings_reports.sql")
    # 뷰 URL은 실행 환경에서 확인 필요 — 인자로 받을 수 있게 한다.
    stock_view = sys.argv[2] if len(sys.argv) > 2 else None
    report_view = sys.argv[3] if len(sys.argv) > 3 else None
    if not stock_view or not report_view:
        print("사용법: import_notion.py [출력SQL] <주식DB 뷰URL> <리포트DB 뷰URL>")
        print("뷰 URL은 노션에서 해당 DB 뷰를 열고 주소창에서 복사한다.")
        return 1
    lines = ["-- 보유 종목·리포트 이관 (user_id=1)", "BEGIN TRANSACTION;"]
    h = holdings_sql(query_view(stock_view))
    rp = reports_sql(query_view(report_view))
    lines += h + rp + ["COMMIT;"]
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"보유 {len(h)}행, 리포트 {len(rp)}행 → {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
