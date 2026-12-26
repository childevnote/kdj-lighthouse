#!/usr/bin/env python3
"""KDJ Lighthouse 사이트 API 공통 클라이언트 (스킬 공용).

기록 정본은 노션이 아니라 사이트(D1)다. 스킬 스크립트는 이 모듈로 읽고 쓴다.

토큰: ~/.config/kdj/api_token (권한 600, git 제외). 값은 출력·로그 금지.
환경변수 KDJ_API_TOKEN이 있으면 우선, KDJ_SITE_URL로 주소 교체 가능.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ.get("KDJ_SITE_URL", "https://kdj-lighthouse.pages.dev")
TOKEN_PATH = os.path.expanduser("~/.config/kdj/api_token")


def _token():
    t = os.environ.get("KDJ_API_TOKEN")
    if t:
        return t.strip()
    with open(TOKEN_PATH) as f:
        return f.read().strip()


class SiteApiError(RuntimeError):
    pass


def call(method, path, body=None, params=None):
    url = BASE + path
    headers = {
        "Authorization": "Bearer " + _token(),
        # python-urllib 기본 UA는 Cloudflare 봇 차단(1010)에 걸림
        "User-Agent": "kdj-site-api/1.0",
    }
    try:
        import requests
    except ImportError:
        requests = None
    if requests is not None:
        try:
            resp = requests.request(method, url, json=body, params=params,
                                    headers=headers, timeout=30)
        except requests.RequestException as e:
            raise SiteApiError(f"{method} {path} -> 연결 실패 {e}")
        if resp.status_code >= 400:
            raise SiteApiError(f"{method} {path} -> {resp.status_code} {resp.text[:300]}")
        return resp.json()
    if params:
        url += "?" + urllib.parse.urlencode(params)
    data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    for k, v in headers.items():
        req.add_header(k, v)
    if data:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        raise SiteApiError(f"{method} {path} -> {e.code} {e.read().decode(errors='replace')[:300]}")
    except urllib.error.URLError as e:
        raise SiteApiError(f"{method} {path} -> 연결 실패 {e.reason}")


def get(path, **params):
    return call("GET", path, params=params or None)


def post(path, body):
    return call("POST", path, body)


def put(path, body):
    return call("PUT", path, body)


def patch(path, body):
    return call("PATCH", path, body)


def delete(path):
    return call("DELETE", path)


# ---- 자주 쓰는 조회/기록 ----
def expenses():
    return get("/api/expenses")["expenses"]


def add_expense(**kw):
    return post("/api/expenses", kw)


def patch_expense(expense_id, **kw):
    return patch(f"/api/expenses/{expense_id}", kw)


def notes(kind, q=None, include_pinned=False):
    params = {"kind": kind}
    if q:
        params["q"] = q
    res = get("/api/notes", **params)
    if include_pinned:
        return (res.get("pinned_notes") or []) + (res.get("notes") or [])
    return res["notes"]


def upsert_note(kind, title, date=None, body="", meta=None):
    """kind+제목(있으면 날짜까지) 일치 노트가 있으면 수정, 없으면 생성 (고정 노트 포함)."""
    for n in notes(kind, q=title, include_pinned=True):
        if n["title"] == title and (date is None or n.get("date") == date):
            put(f"/api/notes/{n['id']}",
                {"title": title, "date": date, "body": body, "meta": meta})
            return {"ok": True, "id": n["id"], "updated": True}
    r = post("/api/notes",
             {"kind": kind, "title": title, "date": date, "body": body, "meta": meta})
    return {**r, "updated": False}


def events(**params):
    return get("/api/events", **params)["events"]


def holdings():
    return get("/api/holdings")["holdings"]


def reports(limit=100):
    return get("/api/reports", limit=limit)["reports"]


def settings():
    return get("/api/settings")["settings"]


def put_settings(**kw):
    return put("/api/settings", kw)


def month_budget(fallback=None):
    """월 생활비 예산 정본: D1 settings.month_budget.

    사이트에서 예산을 바꾸면 스킬도 따라가도록 매번 읽는다.
    조회 실패·값 없음·0 이하면 fallback(있을 때만)을 쓴다.
    """
    try:
        v = int(float(settings().get("month_budget")))
    except Exception:
        if fallback is not None:
            return int(fallback)
        raise
    if v > 0:
        return v
    if fallback is not None:
        return int(fallback)
    raise SiteApiError("settings.month_budget 값이 없음")
