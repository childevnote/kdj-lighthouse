#!/usr/bin/env python3
"""구글 캘린더(본인 소유 캘린더 전부) → D1 events 테이블 동기화 SQL 생성.

cs 스킬이 노션 Task를 구글 캘린더로 동기화하므로, 일정 원본 표시는
구글 캘린더가 상위집합이다. 휴일 캘린더(reader)는 제외.

사용법:
  python3 scripts/sync_events_gcal.py [시작일] [종료일] [출력SQL]
  기본: 2026-09-01 ~ 2027-02-01, seed_events.sql
적용 (전체 교체):
  python3 ~/workspace/custom-connectors/custom.cloudflare/bin/d1_exec.py \
    $CF_ACCOUNT_ID $CF_D1_DATABASE_ID seed_events.sql
"""
import json
import subprocess
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

from _common import GWS_CLI as CLI, KST, sql_val


def gcal(*args):
    r = subprocess.run([CLI, "calendar", *args],
                       capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        raise RuntimeError(f"gcal 실패: {r.stdout[:300]} {r.stderr[:300]}")
    return json.loads(r.stdout)


def local_dt(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(KST)


def convert(ev, category):
    start, end = ev.get("start", {}), ev.get("end", {})
    if "date" in start:  # 종일
        d0 = date.fromisoformat(start["date"])
        d1 = date.fromisoformat(end["date"]) - timedelta(days=1)  # exclusive → inclusive
        date_s = d0.isoformat()
        end_s = d1.isoformat() if d1 > d0 else None
    elif "dateTime" in start:
        s = local_dt(start["dateTime"])
        e = local_dt(end["dateTime"]) if "dateTime" in end else s
        date_s = s.strftime("%Y-%m-%dT%H:%M:%S")
        end_s = e.strftime("%Y-%m-%dT%H:%M:%S")
    else:
        return None
    link = ev.get("htmlLink")
    return (ev.get("summary") or "(제목 없음)", date_s, end_s, category, link, ev["id"])


def main():
    lo = sys.argv[1] if len(sys.argv) > 1 else "2026-09-01"
    hi = sys.argv[2] if len(sys.argv) > 2 else "2027-02-01"
    out = Path(sys.argv[3] if len(sys.argv) > 3 else "seed_events.sql")

    cals = [c for c in gcal("calendarList", "list")["items"]
            if c.get("accessRole") == "owner"]
    rows, seen_links = [], set()
    for cal in cals:
        category = "기본" if cal.get("primary") else cal["summary"]
        params = {
            "calendarId": cal["id"],
            "timeMin": f"{lo}T00:00:00+09:00",
            "timeMax": f"{hi}T00:00:00+09:00",
            "singleEvents": True,
            "orderBy": "startTime",
            "maxResults": 2500,
        }
        count = 0
        while True:
            res = gcal("events", "list", "--params", json.dumps(params))
            for ev in res.get("items", []):
                if ev.get("status") == "cancelled":
                    continue
                row = convert(ev, category)
                if not row:
                    continue
                title, date_s, end_s, cat, link, ev_id = row
                if link in seen_links:  # 반복 일정 인스턴스 링크 중복 방지
                    link = f"{link}#{ev_id}"
                seen_links.add(link)
                rows.append((title, date_s, end_s, cat, link))
                count += 1
            token = res.get("nextPageToken")
            if not token:
                break
            params["pageToken"] = token
        print(f"{category}: {count}건")

    rows.sort(key=lambda r: r[1])
    lines = ["-- 일정 동기화 (구글 캘린더, user_id=1, 전체 교체, 완료/데이트/중요도/집중 보존)",
             "BEGIN TRANSACTION;",
             "CREATE TEMP TABLE done_backup AS SELECT notion_url FROM events WHERE user_id = 1 AND done = 1;",
             "CREATE TEMP TABLE pri_backup AS SELECT notion_url, priority, focus FROM events WHERE user_id = 1 AND notion_url IS NOT NULL AND (priority IS NOT NULL OR focus IS NOT NULL);",
             # 데이트는 구글 캘린더에선 약속 캘린더에 있어 복사 시 약속으로 들어옴 → 기존 데이트 분류 보존
             "CREATE TEMP TABLE date_backup AS SELECT notion_url FROM events WHERE user_id = 1 AND category = '데이트';",
             "DELETE FROM events WHERE user_id = 1;"]
    for title, date_s, end_s, cat, link in rows:
        vals = ", ".join(sql_val(v) for v in (title, date_s, end_s, cat, link))
        lines.append(
            "INSERT OR REPLACE INTO events "
            "(user_id, title, date, end_date, category, notion_url) VALUES "
            f"(1, {vals});")
    lines.append("UPDATE events SET done = 1 WHERE user_id = 1 AND notion_url IN (SELECT notion_url FROM done_backup);")
    lines.append("DROP TABLE done_backup;")
    lines.append("UPDATE events SET priority = (SELECT priority FROM pri_backup WHERE pri_backup.notion_url = events.notion_url), "
                 "focus = (SELECT focus FROM pri_backup WHERE pri_backup.notion_url = events.notion_url) "
                 "WHERE user_id = 1 AND notion_url IN (SELECT notion_url FROM pri_backup);")
    lines.append("DROP TABLE pri_backup;")
    lines.append("UPDATE events SET category = '데이트' WHERE user_id = 1 AND notion_url IN (SELECT notion_url FROM date_backup);")
    lines.append("DROP TABLE date_backup;")
    lines.append("COMMIT;")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"일정 총 {len(rows)}건 ({lo} ~ {hi}) → {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
