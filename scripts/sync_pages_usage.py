#!/usr/bin/env python3
"""Pages 빌드 수·파일 수 실측값을 사이트 settings.pages_usage에 동기화한다.

워커는 Cloudflare 계정 API를 호출할 수 없어(토큰을 워커에 두지 않음)
관리 페이지 Cloudflare 한도 카드의 Pages 항목은 이 스크립트가 채운다.
배포 후 실행하면 그 배포까지 포함된 값이 표시된다.

사용법: python3 scripts/sync_pages_usage.py
"""
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from site_api import put  # noqa: E402

ACCOUNT_ID = "9bd99494908933be06b6c04849f3ddc4"
PROJECT = "kdj-lighthouse"
CF_PY = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin/cf.py")
PUBLIC_DIR = Path(__file__).resolve().parent.parent / "public"


def builds_this_month(month):
    count = 0
    page = 1
    while True:
        out = subprocess.check_output(
            ["python3", CF_PY, "GET",
             f"/accounts/{ACCOUNT_ID}/pages/projects/{PROJECT}/deployments"
             f"?per_page=25&page={page}"],
            text=True)
        result = json.loads(out).get("result") or []
        if not result:
            break
        count += sum(1 for d in result if d["created_on"].startswith(month))
        if result[-1]["created_on"][:7] < month or len(result) < 25:
            break
        page += 1
    return count


def static_file_count():
    # _worker.js는 정적 자산이 아니라 Pages Functions라 파일 수에서 제외
    return sum(1 for p in PUBLIC_DIR.rglob("*")
               if p.is_file() and p.name != "_worker.js")


def main():
    now = datetime.now(timezone.utc)
    month = now.strftime("%Y-%m")
    usage = {
        "month": month,
        "builds": builds_this_month(month),
        "files": static_file_count(),
        "synced_at": now.isoformat().replace("+00:00", "Z"),
    }
    put("/api/settings/pages_usage", {"value": usage})
    print(json.dumps(usage, ensure_ascii=False))


if __name__ == "__main__":
    main()
