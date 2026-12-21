#!/usr/bin/env python3
"""노션에서 추출한 JSON → D1 expenses/notes 적재 SQL 생성.

입력 (기본 /tmp/kdj_import/):
  expenses.json        [{name, paid_at(UTC ISO), amount, actual, card_discount, prime,
                         total_spend_cum, total_actual_cum, month_perf_cum,
                         month_benefit_cum, category, method, io, month, url}]
  notes_qt.json / notes_sermon.json / notes_resume.json / notes_project.json
                       [{kind, title, date, meta, body, url}]
  (없는 파일은 건너뜀)

사용법:
  python3 scripts/import_expenses_notes.py [입력디렉터리]
  → seed_expenses.sql, seed_notes.sql 생성
적용 (해당 kind만 전체 교체 — 대시보드에서 수정한 내용은 덮어써짐.
브리핑/메일 정리는 scripts/import_briefing_mail.py가 따로 담당):
  python3 ~/workspace/custom-connectors/custom.cloudflare/bin/d1_exec.py \
    $CF_ACCOUNT_ID $CF_D1_DATABASE_ID seed_expenses.sql
  (seed_notes.sql도 동일)

노션 추출 방법: SQL/rows 조회는 사용량 한도가 있어 view 모드 사용.
notion-create-view로 임시 뷰 생성 후 notion-query-data-sources
{"data":{"mode":"view","view_url":"view://...","page_size":100}} 페이지네이션,
본문은 notion-fetch. 지출 DB collection://<NOTION_DATA_SOURCE_ID>,
묵상 collection://<NOTION_DATA_SOURCE_ID>,
설교 collection://<NOTION_DATA_SOURCE_ID>.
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
import sys
from pathlib import Path

from _common import sql_val, to_kst


def expenses_sql(rows):
    lines = ["-- 지출 가져오기 (노션 지출 내역 DB, user_id=1, 전체 교체)",
             "DELETE FROM expenses WHERE user_id = 1;"]
    for r in rows:
        vals = [r.get("name"), to_kst(r.get("paid_at")), r.get("amount"),
                r.get("actual"), r.get("card_discount"), r.get("prime"),
                r.get("total_spend_cum"), r.get("total_actual_cum"),
                r.get("month_perf_cum"), r.get("month_benefit_cum"),
                r.get("category"), r.get("method"), r.get("io") or "지출",
                r.get("month"), r.get("url"), "이관입력"]
        lines.append(
            "INSERT OR REPLACE INTO expenses (user_id, name, paid_at, amount, actual, "
            "card_discount, prime, total_spend_cum, total_actual_cum, month_perf_cum, "
            "month_benefit_cum, category, method, io, month, notion_url, source) VALUES "
            f"(1, {', '.join(sql_val(v) for v in vals)});")
    return lines


def notes_sql(rows):
    # 가져오는 kind만 교체한다 (브리핑/메일 정리/업무 일지는 별도 스크립트 소관이라 보존)
    kinds = sorted({r["kind"] for r in rows})
    kind_list = ", ".join(sql_val(k) for k in kinds)
    lines = ["-- 노트 가져오기 (묵상/설교/이력서/프로젝트, user_id=1, 해당 kind만 전체 교체)",
             f"DELETE FROM notes WHERE user_id = 1 AND kind IN ({kind_list});"]
    for r in rows:
        meta = r.get("meta")
        vals = [r["kind"], r.get("title") or "(제목 없음)", r.get("date"),
                json.dumps(meta, ensure_ascii=False) if meta else None,
                r.get("body") or "", r.get("url")]
        lines.append(
            "INSERT OR REPLACE INTO notes (user_id, kind, title, date, meta, body, notion_url) "
            f"VALUES (1, {', '.join(sql_val(v) for v in vals)});")
    return lines


def main():
    src = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/kdj_import")
    exp_file = src / "expenses.json"
    if exp_file.exists():
        rows = json.loads(exp_file.read_text(encoding="utf-8"))
        Path("seed_expenses.sql").write_text(
            "\n".join(expenses_sql(rows)) + "\n", encoding="utf-8")
        print(f"지출 {len(rows)}행 → seed_expenses.sql")
    notes = []
    for name in ["notes_qt.json", "notes_sermon.json", "notes_resume.json",
                 "notes_project.json"]:
        f = src / name
        if f.exists():
            part = json.loads(f.read_text(encoding="utf-8"))
            notes.extend(part)
            print(f"{name}: {len(part)}건")
    if notes:
        Path("seed_notes.sql").write_text(
            "\n".join(notes_sql(notes)) + "\n", encoding="utf-8")
        print(f"노트 총 {len(notes)}건 → seed_notes.sql")
    return 0


if __name__ == "__main__":
    sys.exit(main())
