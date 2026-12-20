#!/usr/bin/env python3
"""노션 Task DB의 우선순위/집중을 D1 events에 반영 (제목 정규화+시작일 매칭).

매핑: 우선순위 1→중요도1, 우선순위 2→중요도2, 기록→기록, 추후 Task/미지정→없음(NULL)
      집중🔥→집중, Task→여유, 미지정→여유(NULL로 저장, 화면 기본값 여유)
구글 캘린더 복사가 정본이라 매칭 안 되는 노션 행은 만들지 않고 건수만 보고한다.
조회는 query_data_sources SQL 모드 월 단위 분할 (100행 상한 회피).
usage_limit_reached면 재시도하지 않고 중단한다.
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
import re

from _common import d1_query as d1, notion_call

DS = os.environ.get("NOTION_TASK_DS", "collection://<NOTION_DATA_SOURCE_ID>")
PRIORITY_MAP = {"우선순위 1": "중요도1", "우선순위 2": "중요도2", "기록": "기록"}
FOCUS_MAP = {"집중🔥": "집중", "Task": "여유"}


def notion_sql(query):
    args = {"data": {"mode": "sql", "data_source_urls": [DS], "query": query}}
    out = notion_call("notion-query-data-sources", args, timeout=300)
    text = out["content"][0]["text"]
    if "usage_limit_reached" in text:
        raise RuntimeError("Notion query 사용량 한도 (usage_limit_reached) — 재시도 금지, 나중에 다시 실행")
    t = json.loads(text)
    if isinstance(t, dict) and t.get("code"):
        raise RuntimeError(f"노션 조회 실패: {str(t)[:300]}")
    return t.get("results", [])


def norm_title(t):
    return re.sub(r"[\s\-_·.,!?'\"()\[\]]+", "", (t or "")).lower()


def main():
    months = ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
              "2027-01", "2027-02", "2027-03"]
    notion_rows = []
    for m in months:
        rows = notion_sql(
            f'SELECT url, "이름", "date:날짜:start" AS start, "우선순위", "집중" '
            f'FROM "{DS}" WHERE "date:날짜:start" >= \'{m}-01\' '
            f'AND "date:날짜:start" < date(\'{m}-01\', \'+1 month\') LIMIT 100')
        print(f"{m}: 노션 {len(rows)}행")
        notion_rows.extend(rows)

    events = d1("SELECT id, title, date FROM events WHERE user_id = 1")
    by_key = {}
    for e in events:
        by_key.setdefault((norm_title(e["title"]), str(e["date"])[:10]), []).append(e)
    by_title = {}
    for e in events:
        by_title.setdefault(norm_title(e["title"]), []).append(e)

    matched = updated = unmatched = ambiguous = 0
    unmatched_samples = []
    for row in notion_rows:
        title = row.get("이름") or ""
        start = str(row.get("start") or "")[:10]
        cands = by_key.get((norm_title(title), start), [])
        if not cands:
            # 날짜가 하루 어긋난 경우(종일/시간 변환) 제목 유일 매칭 허용
            t = by_title.get(norm_title(title), [])
            if len(t) == 1:
                cands = t
        if not cands:
            unmatched += 1
            if len(unmatched_samples) < 10:
                unmatched_samples.append(f"{start} {title}")
            continue
        if len(cands) > 1:
            ambiguous += 1
        matched += 1
        priority = PRIORITY_MAP.get(row.get("우선순위"))
        focus = FOCUS_MAP.get(row.get("집중"))
        for e in cands:
            d1("UPDATE events SET priority = ?, focus = ? WHERE id = ?",
               [priority, focus, e["id"]])
            updated += 1

    print(f"노션 날짜 행 {len(notion_rows)} · 매칭 {matched} · D1 반영 {updated}건"
          f" · 미매칭 {unmatched} · 중복 후보 {ambiguous}")
    print("미매칭 예시:", unmatched_samples)
    print(d1("SELECT COALESCE(priority,'(없음)') p, COALESCE(focus,'(여유)') f, count(*) c "
             "FROM events WHERE user_id = 1 GROUP BY p, f ORDER BY c DESC"))


if __name__ == "__main__":
    main()
