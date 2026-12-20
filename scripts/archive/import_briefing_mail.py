#!/usr/bin/env python3
"""노션 Daily Briefing / Mails(Mail Optimizing) DB → D1 notes 적재 SQL 생성.

- Daily Briefing: collection://<NOTION_DATA_SOURCE_ID> (kind='briefing')
- Mails:          collection://<NOTION_DATA_SOURCE_ID> (kind='mail')

추출은 SQL/rows 조회 사용량 한도(usage_limit_reached, 재시도 금지)를 피해
view 모드(notion-query-data-sources mode=view, page_size=100 페이지네이션)로 한다.
기존 뷰가 전체 속성을 표시하면 그 뷰를 쓰고, 아니면 임시 뷰
(kdj-가져오기-브리핑 / kdj-가져오기-메일)를 만든다 — 임시 뷰 탭은 노션에서
사용자가 직접 지워야 한다(API 삭제 불가). 본문은 notion-fetch 전문,
</content> 종료 태그가 없으면 잘림으로 보고하고 실패 처리한다.

사용법:
  python3 scripts/import_briefing_mail.py            # 노션 추출 + seed_briefing_mail.sql
  python3 scripts/import_briefing_mail.py --from-json  # 캐시 JSON으로 SQL만 재생성
입력/캐시: /tmp/kdj_import/notes_briefing.json, notes_mail.json
           /tmp/kdj_import/cache_briefing_mail/fetch_<hex>.json (본문 fetch 캐시)
적용 (briefing/mail kind만 전체 교체 — 대시보드에서 수정한 내용은 덮어써짐):
  python3 ~/workspace/custom-connectors/custom.cloudflare/bin/d1_exec.py \
    $CF_ACCOUNT_ID $CF_D1_DATABASE_ID seed_briefing_mail.sql
적용 후 본문 노션 링크 교체: python3 scripts/migrate_notion_links.py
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
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

NOTION_CLI = "/opt/hatch/bin/notion-cli"
SRC = Path("/tmp/kdj_import")
CACHE = SRC / "cache_briefing_mail"
DBS = {
    "briefing": {
        "ds": "collection://<NOTION_DATA_SOURCE_ID>",
        "temp_view": "kdj-가져오기-브리핑",
        "json": "notes_briefing.json",
    },
    "mail": {
        "ds": "collection://<NOTION_DATA_SOURCE_ID>",
        "temp_view": "kdj-가져오기-메일",
        "json": "notes_mail.json",
    },
}
created_views = []


def notion(tool, args, retries=3):
    # 일시적 타임아웃/전송 실패는 재시도. usage_limit_reached는 재시도 금지라 즉시 실패.
    last = None
    for attempt in range(retries):
        try:
            r = subprocess.run([NOTION_CLI, "call-tool", "--name", tool,
                                "--arguments-json", json.dumps(args, ensure_ascii=False)],
                               capture_output=True, text=True, timeout=300)
        except subprocess.TimeoutExpired as e:
            last = e
            time.sleep(20 * (attempt + 1))
            continue
        if "usage_limit_reached" in r.stdout:
            raise RuntimeError(f"{tool} 사용량 한도(usage_limit_reached) — 재시도 금지")
        if r.returncode != 0:
            last = RuntimeError(f"{tool} 실패: {r.stdout[:300]} {r.stderr[:300]}")
            time.sleep(20 * (attempt + 1))
            continue
        out = json.loads(r.stdout)
        return json.loads(out["content"][0]["text"])
    raise RuntimeError(f"{tool} {retries}회 시도 실패: {last}")


def norm_hex(url):
    m = re.search(r"([0-9a-f]{32})", (url or "").replace("-", ""))
    return m.group(1) if m else None


def pick_view(kind, cfg):
    """기존 전체속성 뷰 우선, 없으면 임시 뷰 생성. (view_url, schema) 반환."""
    ds_ent = notion("notion-fetch", {"id": cfg["ds"]})
    schema = {}
    m = re.search(r"<data-source-state>\n(\{.*?\})\n</data-source-state>",
                  ds_ent["text"], re.S)
    if m:
        schema = json.loads(m.group(1)).get("schema", {})
    db_hex = norm_hex(ds_ent.get("url"))
    db_ent = notion("notion-fetch", {"id": db_hex})
    all_props = set(schema.keys())
    for vm in re.finditer(r'<view url="(view://[^"]+)">\s*(\{.*?\})\s*</view>',
                          db_ent["text"], re.S):
        try:
            vcfg = json.loads(vm.group(2))
        except json.JSONDecodeError:
            continue
        if vcfg.get("dataSourceUrl") and vcfg["dataSourceUrl"] != cfg["ds"]:
            continue
        if all_props and all_props <= set(vcfg.get("displayProperties", [])):
            return vm.group(1), schema
    t = notion("notion-create-view", {
        "database_id": db_hex, "data_source_id": cfg["ds"],
        "type": "table", "name": cfg["temp_view"]})
    m = re.search(r"view://[0-9a-f-]+", json.dumps(t))
    if not m:
        raise RuntimeError(f"임시 뷰 생성 실패({kind}): {str(t)[:300]}")
    created_views.append(cfg["temp_view"])
    return m.group(0), schema


def query_view(view_url):
    rows, cursor = [], None
    while True:
        data = {"mode": "view", "view_url": view_url, "page_size": 100}
        if cursor:
            data["start_cursor"] = cursor
        t = notion("notion-query-data-sources", {"data": data})
        if isinstance(t, dict) and t.get("code"):
            # usage_limit_reached(entitlement) 포함 — 재시도 금지
            raise RuntimeError(f"view 조회 실패 {view_url}: {str(t)[:300]}")
        rows.extend(t.get("results", []))
        if not t.get("has_more"):
            return rows
        cursor = t.get("next_cursor")


def fetch_body(hexid):
    """본문 전문. 캐시 사용. 잘림(</content> 없음)이면 예외."""
    CACHE.mkdir(parents=True, exist_ok=True)
    p = CACHE / f"fetch_{hexid}.json"
    if p.exists():
        ent = json.loads(p.read_text(encoding="utf-8"))
    else:
        ent = notion("notion-fetch", {"id": hexid})
        p.write_text(json.dumps(ent, ensure_ascii=False), encoding="utf-8")
    if "<blank-page>" in ent["text"]:
        return ""  # 빈 페이지 (본문 없음이 원본 상태)
    m = re.search(r"<content>\n?(.*)\n?</content>", ent["text"], re.S)
    if not m:
        raise RuntimeError(f"본문 잘림/형식 이상: {hexid} {ent.get('title')}")
    return m.group(1).strip()


def extract(kind, cfg):
    CACHE.mkdir(parents=True, exist_ok=True)
    rows_cache = CACHE / f"rows_{kind}.json"
    if "--resume-rows" in sys.argv and rows_cache.exists():
        saved = json.loads(rows_cache.read_text(encoding="utf-8"))
        rows, schema = saved["rows"], saved["schema"]
        print(f"{kind}: 행 캐시 재사용 {len(rows)}건 (--resume-rows)")
    else:
        view_url, schema = pick_view(kind, cfg)
        rows = query_view(view_url)
        rows_cache.write_text(json.dumps({"rows": rows, "schema": schema},
                                         ensure_ascii=False), encoding="utf-8")
    title_prop = next((n for n, v in schema.items() if v.get("type") == "title"), "이름")
    hexes = [norm_hex(r.get("url")) for r in rows]
    # 병렬을 높이면 노션 MCP가 느려져(스로틀) 3으로 제한. 본문은 캐시돼 재실행 시 이어받는다.
    with ThreadPoolExecutor(max_workers=3) as ex:
        bodies = list(ex.map(fetch_body, hexes))
    notes = []
    for row, hexid, body in zip(rows, hexes, bodies):
        title = row.get(title_prop) or "(제목 없음)"
        if kind == "briefing":
            date = str(row.get("date:날짜:start") or "")[:10] or title[:10]
            meta = {"source": "notion"}
            if row.get("최종 편집 일시"):
                meta["최종 편집 일시"] = row["최종 편집 일시"]
        else:
            date = title[:10] if re.match(r"\d{4}-\d{2}-\d{2}", title) else None
            meta = {"source": "notion"}
            for k in ["신규", "읽음 처리", "검토 필요", "삭제 처리", "생성 일시"]:
                if row.get(k) is not None:
                    meta[k] = row[k]
        notes.append({"kind": kind, "title": title, "date": date, "meta": meta,
                      "body": body,
                      "url": f"https://app.notion.com/p/{hexid}"})
    notes.sort(key=lambda n: (n["date"] or "", n["title"]))
    SRC.mkdir(parents=True, exist_ok=True)
    (SRC / cfg["json"]).write_text(
        json.dumps(notes, ensure_ascii=False), encoding="utf-8")
    chars = sum(len(n["body"]) for n in notes)
    print(f"{kind}: {len(notes)}건 "
          f"({notes[0]['date']}~{notes[-1]['date']}, 본문 {chars}자) → {cfg['json']}")
    return notes


def sql_val(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def notes_sql(notes):
    lines = ["-- 브리핑/메일 정리 가져오기 (노션 Daily Briefing·Mails DB, user_id=1, "
             "briefing/mail kind만 전체 교체)",
             "DELETE FROM notes WHERE user_id = 1 AND kind IN ('briefing', 'mail');"]
    for r in notes:
        vals = [r["kind"], r.get("title") or "(제목 없음)", r.get("date"),
                json.dumps(r["meta"], ensure_ascii=False) if r.get("meta") else None,
                r.get("body") or "", r.get("url")]
        lines.append(
            "INSERT OR REPLACE INTO notes (user_id, kind, title, date, meta, body, notion_url) "
            f"VALUES (1, {', '.join(sql_val(v) for v in vals)});")
    return lines


def main():
    notes = []
    if "--from-json" in sys.argv:
        for kind, cfg in DBS.items():
            part = json.loads((SRC / cfg["json"]).read_text(encoding="utf-8"))
            print(f"{cfg['json']}: {len(part)}건")
            notes.extend(part)
    else:
        for kind, cfg in DBS.items():
            notes.extend(extract(kind, cfg))
    Path("seed_briefing_mail.sql").write_text(
        "\n".join(notes_sql(notes)) + "\n", encoding="utf-8")
    print(f"노트 총 {len(notes)}건 → seed_briefing_mail.sql")
    if created_views:
        print("새로 만든 노션 임시 뷰 탭(사용자 삭제 필요):", ", ".join(created_views))
    else:
        print("임시 뷰 없음 (기존 뷰 사용)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
