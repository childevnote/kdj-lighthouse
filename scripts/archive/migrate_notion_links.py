#!/usr/bin/env python3
"""노트 본문의 노션 링크를 내부 콘텐츠로 이관·교체.

- D1 notes 본문에서 app.notion.com/p/<hex> 링크와 notion-file-block 참조를 찾는다.
- 링크 대상 페이지/DB를 notion-fetch로 가져와 notes에 추가(kind는 부모 상속,
  meta.parent 기록). DB는 기존 뷰(없으면 임시 뷰)로 전 행+행 본문까지 재귀 이관.
- 이미지/pdf 파일은 다운로드해 D1 files 테이블(BLOB)에 저장(이미지는 과대하면 리사이즈),
  .md/.html 텍스트 파일은 notes로 만든다.
- 본문 링크를 내부 링크 [제목](#note/<id>) / ![이름](/api/files/<id>)로 교체한다.

재실행 안전: 이미 이관된 notion_url/source_ref는 재사용하고, 교체 완료된 본문은 건너뛴다.
import_expenses_notes.py로 노트를 다시 가져온 뒤에는 이 스크립트를 다시 실행할 것.

사용법: python3 scripts/migrate_notion_links.py [--dry-run]
캐시: /tmp/kdj_migrate/cache (노션 fetch/파일 다운로드 결과)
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
import base64
import hashlib
import io
import json
import re
import subprocess
import sys
import urllib.parse
from collections import deque
from pathlib import Path

from _common import d1_query, notion_call

CACHE = Path("/tmp/kdj_migrate/cache")
DRY = "--dry-run" in sys.argv

PAGE_RE = re.compile(r"https://app\.notion\.com/p/([0-9a-f]{32})(?:#[0-9a-f]{32})?")
FILE_RE = re.compile(r'notion-file-block://[^"\s]+')
created_views = []
failures = []


def d1(sql, params=None):
    return d1_query(sql, params, full=True)


def notion(tool, args, cache_key=None):
    if cache_key:
        p = CACHE / cache_key
        if p.exists():
            return json.loads(p.read_text(encoding="utf-8"))
    out = notion_call(tool, args, timeout=300)
    if cache_key:
        CACHE.mkdir(parents=True, exist_ok=True)
        (CACHE / cache_key).write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def notion_text(tool, args, cache_key=None):
    out = notion(tool, args, cache_key)
    return json.loads(out["content"][0]["text"])


def norm_hex(url_or_hex):
    m = re.search(r"([0-9a-f]{32})", (url_or_hex or "").replace("-", ""))
    return m.group(1) if m else None


def page_body(text):
    m = re.search(r"<content>\n?(.*)\n?</content>", text, re.S)
    if m:
        return m.group(1).strip()
    return text.strip()


def fetch_entity(hexid):
    t = notion_text("notion-fetch", {"id": hexid}, f"fetch_{hexid}.json")
    return t


def query_view(view_url):
    rows, cursor = [], None
    while True:
        data = {"mode": "view", "view_url": view_url, "page_size": 100}
        if cursor:
            data["start_cursor"] = cursor
        key = "view_" + hashlib.md5((view_url + str(cursor)).encode()).hexdigest() + ".json"
        t = notion_text("notion-query-data-sources", {"data": data}, key)
        if isinstance(t, dict) and t.get("code"):
            raise RuntimeError(f"view 조회 실패 {view_url}: {str(t)[:300]}")
        rows.extend(t.get("results", []))
        if not t.get("has_more"):
            return rows
        cursor = t.get("next_cursor")


def create_temp_view(db_hex, ds_url):
    t = notion_text("notion-create-view", {
        "database_id": db_hex, "data_source_id": ds_url,
        "type": "table", "name": "kdj-가져오기-링크"})
    m = re.search(r"view://[0-9a-f-]+", json.dumps(t))
    if not m:
        raise RuntimeError(f"임시 뷰 생성 실패: {str(t)[:300]}")
    created_views.append(m.group(0))
    return m.group(0)


def db_rows(entity, db_hex):
    text = entity["text"]
    ds = (re.search(r'data-source url="(collection://[^"]+)"', text) or [None, None])[1]
    views = re.findall(r'<view url="(view://[^"]+)">', text)
    schema = {}
    m = re.search(r"<data-source-state>\n(\{.*?\})\n</data-source-state>", text, re.S)
    if m:
        try:
            schema = json.loads(m.group(1)).get("schema", {})
        except json.JSONDecodeError:
            pass
    # displayProperties가 전체 속성을 포함하는 뷰 우선, 없으면 임시 뷰
    all_props = set(schema.keys())
    chosen = None
    for vm in re.finditer(r'<view url="(view://[^"]+)">\s*(\{.*?\})\s*</view>', text, re.S):
        try:
            cfg = json.loads(vm.group(2))
        except json.JSONDecodeError:
            continue
        # 다른 데이터소스의 뷰(연결 DB 보기)는 쓰지 않는다
        if cfg.get("dataSourceUrl") and cfg["dataSourceUrl"] != ds:
            continue
        if all_props and all_props <= set(cfg.get("displayProperties", [])):
            chosen = vm.group(1)
            break
    if not chosen:
        if ds:
            chosen = create_temp_view(db_hex, ds)
        elif views:
            chosen = views[0]
    if not chosen:
        raise RuntimeError("DB 뷰를 찾을 수 없음")
    return query_view(chosen), schema


def title_prop(schema):
    for name, v in schema.items():
        if v.get("type") == "title":
            return name
    return None


def row_date(row, schema):
    for name, v in schema.items():
        if v.get("type") == "date":
            d = row.get(f"date:{name}:start")
            if d:
                return str(d)[:10]
    return None


def row_meta(row, schema, parent):
    meta = {"parent": parent, "source": "notion-link"}
    tp = title_prop(schema)
    for k, v in row.items():
        if k in ("url", tp) or k.startswith("date:") and k.endswith(":is_datetime"):
            continue
        if v in (None, "", []):
            continue
        key = k
        if k.startswith("date:") and k.endswith(":start"):
            key = k[5:-6]
        elif k.startswith("date:"):
            continue
        if isinstance(v, str) and "notion.com" in v:
            continue
        if isinstance(v, list):
            v = [x for x in v if not (isinstance(x, str) and "notion.com" in x)]
            if not v:
                continue
        meta[key] = v
    return meta


# ---------------- 파일 ----------------
def file_name(ref):
    m = re.search(r"[?&]name=([^&]+)", ref)
    name = urllib.parse.unquote(m.group(1)) if m else "file"
    return name


def file_uuid(ref):
    m = re.match(r"notion-file-block://[0-9a-f-]+/([0-9a-f-]+)", ref)
    return m.group(1) if m else hashlib.md5(ref.encode()).hexdigest()


def download_file(ref):
    key = "file_" + file_uuid(ref) + ".json"
    out = notion("notion-get-file-content", {"file": ref}, key)
    c = out["content"][0]
    if "resource" in c:
        return c["resource"].get("mimeType", "text/plain"), c["resource"].get("text", "")
    if "data" in c:
        return c.get("mimeType", "application/octet-stream"), base64.b64decode(c["data"])
    # 5MiB 초과 등: 다운로드 URL 발급 후 직접 받기
    err = c.get("text", "")[:200]
    bin_key = CACHE / ("filebin_" + file_uuid(ref))
    if bin_key.exists():
        meta = json.loads((CACHE / ("filebin_" + file_uuid(ref) + ".meta")).read_text())
        return meta["mime"], bin_key.read_bytes()
    t = notion_text("notion-get-file-download-urls", {"references": [ref]})
    files = t.get("files") or []
    if not files:
        raise RuntimeError(f"다운로드 불가: {err}")
    import urllib.request
    req = urllib.request.Request(files[0]["url"], headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
        mime = r.headers.get_content_type()
    CACHE.mkdir(parents=True, exist_ok=True)
    bin_key.write_bytes(data)
    (CACHE / ("filebin_" + file_uuid(ref) + ".meta")).write_text(json.dumps({"mime": mime}))
    return mime, data


def shrink_image(data, mime):
    """과대한 이미지는 최대 1920px로 리사이즈해 D1 BLOB 크기를 줄인다."""
    if len(data) <= 700_000:
        return data, mime, False
    try:
        from PIL import Image, ImageFile
        ImageFile.LOAD_TRUNCATED_IMAGES = True
    except ImportError:
        return data, mime, False
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
    except Exception:
        return data, mime, False  # PIL이 못 여는 형식(svg 등)은 원본 유지
    if getattr(im, "is_animated", False):
        # 애니메이션 GIF: 프레임별로 축소해 애니메이션 유지
        from PIL import ImageSequence
        frames = []
        durations = []
        all_frames = list(ImageSequence.Iterator(im))
        step = max(1, len(all_frames) // 100)
        for frame in all_frames[::step]:
            f = frame.convert("RGB")
            f.thumbnail((560, 560))
            frames.append(f.quantize(colors=96))
            durations.append(frame.info.get("duration", 100) * step)
        buf = io.BytesIO()
        frames[0].save(buf, "GIF", save_all=True, append_images=frames[1:],
                       duration=durations, loop=0, optimize=True)
        return buf.getvalue(), "image/gif", True
    im.thumbnail((1920, 1920))
    buf = io.BytesIO()
    if mime == "image/png" and im.mode in ("RGBA", "LA", "P"):
        im.save(buf, "PNG", optimize=True)
        if buf.tell() <= 1_200_000:
            return buf.getvalue(), "image/png", True
        buf = io.BytesIO()
    im.convert("RGB").save(buf, "JPEG", quality=82)
    return buf.getvalue(), "image/jpeg", True


# ---------------- 링크 교체 ----------------
def replace_links(body, note_id_by_hex, file_link_by_uuid, self_hex=None):
    """반환: (새 본문, 교체 수, 미해결 목록)"""
    count = 0
    unresolved = []

    def note_link(hexid, label):
        nonlocal count
        nid = note_id_by_hex.get(hexid)
        if nid is None:
            unresolved.append(hexid)
            return label
        count += 1
        return f"[{label}](#note/{nid})"

    s = body or ""
    # meeting-notes 래퍼 제거 (자기참조 view-url 포함)
    s = re.sub(r"<meeting-notes\b[^>]*>", "", s)
    s = s.replace("</meeting-notes>", "")
    s = re.sub(r"<meeting-notes-section[^>]*>", "", s)
    s = re.sub(r"</meeting-notes-section[^>]*>", "", s)
    # 파일/이미지 태그
    def file_tag(m):
        nonlocal count
        tag, ref = m.group(1), m.group(2)
        link = file_link_by_uuid.get(file_uuid(ref))
        name = file_name(ref)
        if link is None:
            unresolved.append(ref)
            return name
        count += 1
        if link.startswith("#note/"):
            return f"[📎 {name}]({link})"
        if tag == "image":
            return f"![{name}]({link})"
        return f"[📎 {name}]({link})"
    s = re.sub(r'<(image|file|pdf|video|audio)\b[^>]*?source="(notion-file-block://[^"]+)"[^>]*/>', file_tag, s)
    # database/page/mention 태그 (내용=라벨)
    def page_tag(m):
        hexid = norm_hex(m.group(2))
        label = re.sub(r"<[^>]+>", "", m.group(3)).strip() or "문서"
        return note_link(hexid, label)
    s = re.sub(r'<(database|page|mention)\b[^>]*?url="(https://app\.notion\.com/p/[0-9a-f]{32}[^"]*)"[^>]*>([\s\S]*?)</\1>',
               page_tag, s)
    # 자기닫힘 태그 (unknown/database/page 등)
    def self_tag(m):
        hexid = norm_hex(m.group(2))
        if hexid == self_hex:
            return ""
        return note_link(hexid, "문서")
    s = re.sub(r'<(unknown|database|page|mention)\b[^>]*?url="(https://app\.notion\.com/p/[0-9a-f]{32}[^"]*)"[^>]*/>',
               self_tag, s)
    # 마크다운 링크
    def md_link(m):
        return note_link(norm_hex(m.group(2)), m.group(1))
    s = re.sub(r"\[([^\]]+)\]\((https://app\.notion\.com/p/[0-9a-f]{32}[^)\s]*)\)", md_link, s)
    # 맨 URL
    def bare(m):
        hexid = m.group(1)
        if hexid == self_hex:
            return ""
        return note_link(hexid, "문서")
    s = PAGE_RE.sub(bare, s)
    # 남은 notion-file 참조 (태그 밖)
    def bare_file(m):
        nonlocal count
        ref = m.group(0)
        link = file_link_by_uuid.get(file_uuid(ref))
        if link is None:
            unresolved.append(ref)
            return file_name(ref)
        count += 1
        return f"[{file_name(ref)}]({link})"
    s = FILE_RE.sub(bare_file, s)
    return s, count, unresolved


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    # files 테이블 보장
    if not DRY:
        d1("""CREATE TABLE IF NOT EXISTS files (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id),
          name TEXT NOT NULL, mime TEXT, size INTEGER,
          data TEXT, source_ref TEXT,  -- data는 base64
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (user_id, source_ref))""")

    # --seed <page_hex> --kind <kind>: 새 루트 페이지를 노트로 넣고 재귀 이관
    if "--seed" in sys.argv and not DRY:
        seed_hex = sys.argv[sys.argv.index("--seed") + 1]
        seed_kind = sys.argv[sys.argv.index("--kind") + 1]
        exists = d1("SELECT id FROM notes WHERE user_id = 1 AND notion_url LIKE ?",
                    [f"%{seed_hex}%"])["results"]
        if not exists:
            ent = fetch_entity(seed_hex)
            d1("INSERT INTO notes (user_id, kind, title, date, meta, body, notion_url) "
               "VALUES (1, ?, ?, ?, ?, ?, ?)",
               [seed_kind, ent.get("title") or "(제목 없음)", None,
                json.dumps({"source": "notion"}, ensure_ascii=False),
                page_body(ent["text"]), f"https://app.notion.com/p/{seed_hex}"])
    notes = d1("SELECT id, kind, title, date, meta, body, notion_url FROM notes WHERE user_id = 1")["results"]
    note_id_by_hex = {}
    kind_by_hex = {}
    for n in notes:
        h = norm_hex(n.get("notion_url"))
        if h:
            note_id_by_hex[h] = n["id"]
            kind_by_hex[h] = n["kind"]
    bodies = {n["id"]: (n.get("body") or "") for n in notes}
    meta_by_id = {n["id"]: n.get("meta") for n in notes}

    # 큐: (hex, kind, parent_title)
    queue = deque()
    queued = set()
    file_refs = {}  # uuid -> (ref, kind, parent_title)

    def scan(body, kind, parent_title, self_hex=None):
        for m in PAGE_RE.finditer(body or ""):
            h = m.group(1)
            if h != self_hex and h not in note_id_by_hex and h not in queued:
                queued.add(h)
                queue.append((h, kind, parent_title))
        for m in FILE_RE.finditer(body or ""):
            ref = m.group(0)
            file_refs.setdefault(file_uuid(ref), (ref, kind, parent_title))

    for n in notes:
        if "notion.com" in bodies[n["id"]] or "notion-file" in bodies[n["id"]]:
            scan(bodies[n["id"]], n["kind"], n["title"], norm_hex(n.get("notion_url")))

    new_notes = []  # dict(kind,title,date,meta,body,hex)
    stats = {"pages": 0, "dbs": 0, "db_rows": 0, "files": 0, "text_files": 0,
             "resized": 0, "file_bytes": 0, "replaced": 0}
    while queue:
        hexid, kind, parent = queue.popleft()
        if hexid in note_id_by_hex:
            continue
        try:
            ent = fetch_entity(hexid)
        except Exception as e:
            failures.append(f"fetch {hexid}: {e}")
            continue
        title = ent.get("title") or "(제목 없음)"
        etype = (ent.get("metadata") or {}).get("type")
        if etype == "database":
            stats["dbs"] += 1
            try:
                rows, schema = db_rows(ent, hexid)
            except Exception as e:
                failures.append(f"db {title} {hexid}: {e}")
                rows, schema = [], {}
            tp = title_prop(schema)
            lines = [f"노션 데이터베이스 「{title}」에서 옮긴 항목 {len(rows)}건입니다.", ""]
            for row in rows:
                rhex = norm_hex(row.get("url"))
                rtitle = (row.get(tp) if tp else None) or "(제목 없음)"
                rdate = row_date(row, schema)
                suffix = " · ".join(str(x) for x in [rdate] +
                                     [v for k, v in row_meta(row, schema, title).items()
                                      if k not in ("parent", "source") and not isinstance(v, (list, dict))][:3] if x)
                if rhex:
                    lines.append(f"- [{rtitle}](#note/{{{{note:{rhex}}}}})" + (f" — {suffix}" if suffix else ""))
                    if rhex not in note_id_by_hex and rhex not in queued:
                        queued.add(rhex)
                        queue.append((rhex, kind, title))
                    # 행 메타를 임시 보관 (노트 생성 시 사용)
                    row_meta_cache[rhex] = (row_meta(row, schema, title), rdate, rtitle)
                else:
                    lines.append(f"- {rtitle}")
                stats["db_rows"] += 1
            body = "\n".join(lines)
            new_notes.append({"kind": kind, "title": title, "date": None,
                              "meta": {"parent": parent, "source": "notion-link", "db": True},
                              "body": body, "hex": hexid})
        else:
            stats["pages"] += 1
            body = page_body(ent["text"])
            meta = {"parent": parent, "source": "notion-link"}
            date = None
            if hexid in row_meta_cache:
                meta, date, _ = row_meta_cache[hexid]
            elif ent.get("page_last_edited_at"):
                date = str(ent["page_last_edited_at"])[:10]
            new_notes.append({"kind": kind, "title": title, "date": date,
                              "meta": meta, "body": body, "hex": hexid})
            scan(body, kind, title, hexid)
        # DB 본문의 행 링크는 placeholder라 scan 불필요 (이미 큐에 넣음)

    # 새 노트 삽입
    for nn in new_notes:
        if DRY:
            note_id_by_hex[nn["hex"]] = -len(note_id_by_hex) - 1
            bodies[note_id_by_hex[nn["hex"]]] = nn["body"]
            continue
        res = d1("INSERT OR IGNORE INTO notes (user_id, kind, title, date, meta, body, notion_url) "
                 "VALUES (1, ?, ?, ?, ?, ?, ?)",
                 [nn["kind"], nn["title"], nn["date"],
                  json.dumps(nn["meta"], ensure_ascii=False), nn["body"],
                  f"https://app.notion.com/p/{nn['hex']}"])
        nid = res["meta"].get("last_row_id")
        if not nid:
            nid = d1("SELECT id FROM notes WHERE user_id = 1 AND notion_url = ?",
                     [f"https://app.notion.com/p/{nn['hex']}"])["results"][0]["id"]
        note_id_by_hex[nn["hex"]] = nid
        bodies[nid] = nn["body"]
        meta_by_id[nid] = json.dumps(nn["meta"], ensure_ascii=False)

    # 파일 이관 (새 노트 본문에서 발견된 파일도 포함해 다시 스캔)
    for nid, body in list(bodies.items()):
        kind = next((n["kind"] for n in notes if n["id"] == nid), None)
        if kind is None:
            kind = next((nn["kind"] for nn in new_notes
                         if note_id_by_hex.get(nn["hex"]) == nid), "project")
        title = next((n["title"] for n in notes if n["id"] == nid),
                     next((nn["title"] for nn in new_notes
                           if note_id_by_hex.get(nn["hex"]) == nid), ""))
        for m in FILE_RE.finditer(body or ""):
            ref = m.group(0)
            file_refs.setdefault(file_uuid(ref), (ref, kind, title))

    file_link_by_uuid = {}
    existing_files = {}
    if not DRY:
        for f in d1("SELECT id, source_ref, size, length(data) AS dlen FROM files WHERE user_id = 1")["results"]:
            if f["dlen"] == ((f["size"] + 2) // 3) * 4:
                existing_files[f["source_ref"]] = f["id"]
            else:  # 청크 적재 중 중단된 파일은 지우고 다시
                d1("DELETE FROM files WHERE id = ?", [f["id"]])
    for uuid, (ref, kind, parent) in file_refs.items():
        name = file_name(ref)
        ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if uuid in existing_files:
            file_link_by_uuid[uuid] = f"/api/files/{existing_files[uuid]}"
            continue
        try:
            mime, content = download_file(ref)
        except Exception as e:
            failures.append(f"file {name}: {e}")
            continue
        if ext in ("md", "markdown", "html", "htm", "txt") or mime.startswith("text/"):
            text = content if isinstance(content, str) else content.decode("utf-8", "replace")
            body = text if ext in ("md", "markdown", "txt") else f"```html\n{text}\n```"
            stats["text_files"] += 1
            if DRY:
                file_link_by_uuid[uuid] = "#note/-1"
                continue
            res = d1("INSERT OR IGNORE INTO notes (user_id, kind, title, date, meta, body, notion_url) "
                     "VALUES (1, ?, ?, NULL, ?, ?, ?)",
                     [kind, name, json.dumps({"parent": parent, "source": "notion-file"},
                                              ensure_ascii=False),
                      body, f"notion-file://{uuid}"])
            nid = res["meta"].get("last_row_id")
            if not nid:
                nid = d1("SELECT id FROM notes WHERE user_id = 1 AND notion_url = ?",
                         [f"notion-file://{uuid}"])["results"][0]["id"]
            bodies[nid] = body
            file_link_by_uuid[uuid] = f"#note/{nid}"
            # 텍스트 파일 본문 안의 노션 링크는 아래 교체 단계에서 처리되도록 스캔
            scan(body, kind, name)
        else:
            data = content if isinstance(content, bytes) else content.encode()
            if mime.startswith("image/"):
                data, mime, resized = shrink_image(data, mime)
                stats["resized"] += 1 if resized else 0
            stats["files"] += 1
            stats["file_bytes"] += len(data)
            if DRY:
                file_link_by_uuid[uuid] = "/api/files/-1"
                continue
            # mime이 바뀌면(리사이즈 변환) 확장자도 맞춘다
            ext_by_mime = {"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif"}
            if mime in ext_by_mime and "." in name:
                name = name.rsplit(".", 1)[0] + "." + ext_by_mime[mime]
            # D1의 || 연산은 BLOB을 TEXT로 바꿔 깨뜨리므로 base64 텍스트로 저장,
            # 문장 길이 제한(~100KB) 때문에 나눠 붙인다
            b64 = base64.b64encode(data).decode()
            res = d1("INSERT OR IGNORE INTO files (user_id, name, mime, size, data, source_ref) "
                     "VALUES (1, ?, ?, ?, '', ?)",
                     [name, mime, len(data), uuid])
            fid = res["meta"].get("last_row_id")
            if not fid:
                fid = d1("SELECT id FROM files WHERE user_id = 1 AND source_ref = ?",
                         [uuid])["results"][0]["id"]
            for i in range(0, len(b64), 60_000):
                d1("UPDATE files SET data = data || ? WHERE id = ?",
                   [b64[i:i + 60_000], fid])
            file_link_by_uuid[uuid] = f"/api/files/{fid}"

    # 텍스트 파일에서 새로 발견된 페이지 링크가 있으면 경고 (재실행 필요)
    if queue:
        failures.append(f"텍스트 파일 본문에서 새 링크 {len(queue)}건 발견 — 스크립트 재실행 필요")

    # 링크 교체 + placeholder 해소
    placeholder_re = re.compile(r"#note/\{\{note:([0-9a-f]{32})\}\}")
    updated = 0
    for nid, body in list(bodies.items()):
        if not body:
            continue
        self_hex = next((h for h, i in note_id_by_hex.items() if i == nid), None)
        new_body = placeholder_re.sub(
            lambda m: f"#note/{note_id_by_hex.get(m.group(1), m.group(1))}", body)
        if "notion.com" in new_body or "notion-file" in new_body:
            new_body, cnt, unresolved = replace_links(new_body, note_id_by_hex,
                                                      file_link_by_uuid, self_hex)
            stats["replaced"] += cnt
            for u in unresolved:
                failures.append(f"note {nid} 미해결 링크: {u}")
        if new_body != body:
            updated += 1
            if not DRY:
                d1("UPDATE notes SET body = ?, updated_at = datetime('now') WHERE id = ? AND user_id = 1",
                   [new_body, nid])
            bodies[nid] = new_body

    print(json.dumps({"stats": stats, "new_notes": len(new_notes),
                      "updated_bodies": updated, "created_views": created_views,
                      "failures": failures}, ensure_ascii=False, indent=1))
    leftovers = [nid for nid, b in bodies.items()
                 if "notion.com" in (b or "") or "notion-file" in (b or "")]
    print("잔존 링크 노트:", leftovers)


row_meta_cache = {}
if __name__ == "__main__":
    main()
