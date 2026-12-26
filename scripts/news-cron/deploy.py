#!/usr/bin/env python3
"""kdj-news-cron 워커 배포 (Workers API multipart 업로드 + 크론 + workers.dev).

사용: python3 scripts/news-cron/deploy.py
CRON_KEY는 최초 배포 시 생성해 ~/.config/kdj/news_cron_key 에 보관한다 (repo 밖).
"""
import json, os, secrets, sys, urllib.request, urllib.error, uuid
sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

ACCOUNT = os.environ.get("CF_ACCOUNT_ID") or sys.exit("CF_ACCOUNT_ID 환경변수 필요")
NAME = "kdj-news-cron"
D1_ID = os.environ.get("KDJ_D1_ID") or os.environ.get("CF_D1_DATABASE_ID") or sys.exit("KDJ_D1_ID 또는 CF_D1_DATABASE_ID 환경변수 필요")
KEY_PATH = os.path.expanduser("~/.config/kdj/news_cron_key")
BASE = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/workers/scripts/{NAME}"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused")

def call(method, url, body=None, content_type="application/json"):
    req = urllib.request.Request(url, data=body, method=method)
    if body:
        req.add_header("Content-Type", content_type)
    add_surrogate_to_request(req, "custom.cloudflare", allowed_hosts=["api.cloudflare.com"])
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=60) as resp:
            return read_json_response(resp)
    except urllib.error.HTTPError as e:
        return {"http_status": e.code, "body": e.read().decode(errors="replace")[:2000]}

def main():
    if os.path.exists(KEY_PATH):
        cron_key = open(KEY_PATH).read().strip()
    else:
        cron_key = secrets.token_hex(24)
        os.makedirs(os.path.dirname(KEY_PATH), exist_ok=True)
        with open(KEY_PATH, "w") as f:
            f.write(cron_key)
        os.chmod(KEY_PATH, 0o600)
    script = open(os.path.join(os.path.dirname(__file__), "worker.js"), "rb").read()
    metadata = {
        "main_module": "worker.js",
        "compatibility_date": "2026-12-01",
        "bindings": [
            {"type": "d1", "name": "DB", "id": D1_ID},
            {"type": "ai", "name": "AI"},
            {"type": "secret_text", "name": "CRON_KEY", "text": cron_key},
        ],
        "observability": {"enabled": True},
    }
    boundary = "----kdj" + uuid.uuid4().hex
    parts = []
    def part(name, filename, ctype, data):
        head = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\""
                + (f"; filename=\"{filename}\"" if filename else "")
                + f"\r\nContent-Type: {ctype}\r\n\r\n").encode()
        parts.append(head + data + b"\r\n")
    part("metadata", None, "application/json", json.dumps(metadata).encode())
    part("worker.js", "worker.js", "application/javascript+module", script)
    body = b"".join(parts) + f"--{boundary}--\r\n".encode()
    r = call("PUT", BASE, body, f"multipart/form-data; boundary={boundary}")
    print("upload:", json.dumps(r, ensure_ascii=False)[:500])
    if not r.get("success"):
        sys.exit(1)
    r = call("PUT", BASE + "/schedules",
             json.dumps([{"cron": "0 * * * *"}]).encode())
    print("schedules:", json.dumps(r, ensure_ascii=False)[:500])
    r = call("POST", BASE + "/subdomain",
             json.dumps({"enabled": True, "previews_enabled": False}).encode())
    print("subdomain:", json.dumps(r, ensure_ascii=False)[:500])
    r = call("GET", f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/workers/subdomain")
    sub = (r.get("result") or {}).get("subdomain")
    print("url:", f"https://{NAME}.{sub}.workers.dev" if sub else r)

if __name__ == "__main__":
    main()
