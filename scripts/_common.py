"""데이터 이관·동기화 스크립트 공통 유틸리티.

운영 식별자는 환경변수로 주입한다(코드에 하드코딩하지 않음):
  CF_ACCOUNT_ID, CF_D1_DATABASE_ID (필수), CF_CONNECTOR_DIR, NOTION_CLI, GWS_CLI
"""
import json
import math
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

KST = ZoneInfo("Asia/Seoul")

CF_ACCOUNT_ID = os.environ.get("CF_ACCOUNT_ID", "")
CF_D1_DATABASE_ID = os.environ.get("CF_D1_DATABASE_ID", "")
CF_CONNECTOR_DIR = os.environ.get(
    "CF_CONNECTOR_DIR",
    str(Path.home() / "workspace/custom-connectors/custom.cloudflare/bin"),
)
NOTION_CLI = os.environ.get("NOTION_CLI", "/opt/hatch/bin/notion-cli")
GWS_CLI = os.environ.get("GWS_CLI", "/opt/hatch/bin/hatch_gws_cli")

_cf_call = None


def _get_cf_call():
    global _cf_call
    if _cf_call is None:
        if CF_CONNECTOR_DIR not in sys.path:
            sys.path.insert(0, CF_CONNECTOR_DIR)
        from cf import call  # type: ignore
        _cf_call = call
    return _cf_call


def sql_val(v):
    """Python 값을 안전한 SQLite 리터럴로 직렬화한다."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (int, float)):
        if isinstance(v, float) and not math.isfinite(v):
            return "NULL"
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def to_kst(iso_str):
    """UTC ISO → KST naive ISO (YYYY-MM-DDTHH:MM). 날짜만 있으면 그대로."""
    if not iso_str:
        return None
    s = str(iso_str)
    if len(s) <= 10:
        return s
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if dt.tzinfo is not None:
        dt = dt.astimezone(KST).replace(tzinfo=None)
    return dt.strftime("%Y-%m-%dT%H:%M")


def d1_query(sql, params=None, *, full=False):
    """Cloudflare D1 REST API로 SQL을 실행한다."""
    if not CF_ACCOUNT_ID or not CF_D1_DATABASE_ID:
        raise RuntimeError(
            "CF_ACCOUNT_ID와 CF_D1_DATABASE_ID 환경변수가 필요합니다. "
            "예: CF_ACCOUNT_ID=<계정ID> CF_D1_DATABASE_ID=<DB ID> python3 scripts/<스크립트>.py")
    body = {"sql": sql}
    if params is not None:
        body["params"] = params
    r = _get_cf_call()("POST", f"/accounts/{CF_ACCOUNT_ID}/d1/database/{CF_D1_DATABASE_ID}/query", body)
    if not r.get("success"):
        raise RuntimeError(f"D1 실패: {json.dumps(r, ensure_ascii=False)[:500]}")
    res0 = r["result"][0]
    return res0 if full else res0["results"]


def notion_call(tool, args, *, timeout=180):
    """notion-cli를 호출하고 파싱된 JSON 응답을 반환한다."""
    r = subprocess.run(
        [NOTION_CLI, "call-tool", "--name", tool,
         "--arguments-json", json.dumps(args, ensure_ascii=False)],
        capture_output=True, text=True, timeout=timeout,
    )
    if r.returncode != 0:
        raise RuntimeError(f"{tool} 실패: {r.stdout[:300]} {r.stderr[:300]}")
    return json.loads(r.stdout)
