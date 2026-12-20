#!/usr/bin/env python3
"""메뉴·스킬 레지스트리 반영 대기 항목 동기화.

사이트 DB(registry)가 설정 정본이다. 관리 페이지에서 수정하면 status=pending
(반영 대기)이 되고, 이 스크립트를 실행하는 동기화 에이전트가 실제 스킬 파일과
크론에 반영한 뒤 적용 완료로 표시한다.

동작:
  1. GET /api/registry 로 반영 대기(pending) 항목 조회
  2. content와 skill_path가 있으면 해당 SKILL.md에 내용을 쓴다 (백업 .bak 생성)
  3. 주기(schedule/cron_id) 변경은 이 스크립트가 크론을 직접 바꾸지 못하므로
     변경 목록을 출력한다 — 실제 크론 변경은 에이전트가 cron 도구로 수행한다
  4. --apply 지정 시 각 항목을 POST /api/registry/<id>/applied 로 적용 완료 표시
     (크론 변경이 필요한 항목은 에이전트가 크론을 바꾼 뒤에만 --apply 할 것)

사용법:
  python3 scripts/sync_registry.py           # 반영 대기 목록만 출력 (dry-run)
  python3 scripts/sync_registry.py --write   # 스킬 파일 쓰기까지
  python3 scripts/sync_registry.py --apply   # 파일 쓰기 + 적용 완료 표시
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from site_api import get, post  # noqa: E402

# DB 값(skill_path)은 웹 세션으로 바꿀 수 있으므로 로컬 파일 쓰기 범위를 제한한다:
# 허용 루트 하위의 SKILL.md만, 심링크 거부.
ALLOWED_ROOTS = [
    Path.home() / "workspace" / "custom-skills",
    Path.home() / "workspace" / "skills",
]


def safe_target(skill_path):
    target = Path(skill_path).expanduser()
    if target.name != "SKILL.md" or target.is_symlink():
        return None
    try:
        resolved = target.resolve()
    except OSError:
        return None
    if any(resolved.is_relative_to(r.resolve()) for r in ALLOWED_ROOTS):
        return target
    return None


def main():
    ap = argparse.ArgumentParser(description="레지스트리 반영 대기 동기화")
    ap.add_argument("--write", action="store_true", help="스킬 파일에 내용 쓰기")
    ap.add_argument("--apply", action="store_true",
                    help="파일 쓰기 + 적용 완료 표시 (크론 변경 완료 후에만)")
    args = ap.parse_args()
    do_write = args.write or args.apply

    items = get("/api/registry").get("registry", [])
    pending = [x for x in items if x.get("status") == "pending"]
    print(f"레지스트리 전체 {len(items)}건, 반영 대기 {len(pending)}건")
    if not pending:
        return

    for x in pending:
        print(f"\n[{x['id']}] {x['menu']} · {x['name']}")
        if x.get("schedule") or x.get("cron_id"):
            print(f"  주기: {x.get('schedule') or '-'} (크론: {x.get('cron_id') or '-'})"
                  " — 크론 변경은 에이전트가 cron 도구로 수행")
        content, skill_path = x.get("content"), x.get("skill_path")
        written = True
        if content and skill_path:
            target = safe_target(skill_path)
            if target is None:
                print(f"  허용 범위 밖 skill_path라 거부: {skill_path}")
                written = False
                target = None
            if target is not None:
                current = target.read_text() if target.exists() else None
                if current == content:
                    print(f"  스킬 파일 동일: {target}")
                elif do_write:
                    if target.exists():
                        target.with_suffix(target.suffix + ".bak").write_text(current)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    tmp = target.with_suffix(".md.tmp")
                    tmp.write_text(content)
                    tmp.replace(target)  # 원자적 교체
                    print(f"  스킬 파일 기록: {target} ({len(content)}자, 백업 .bak)")
                else:
                    print(f"  스킬 파일 변경 예정: {target} ({len(content)}자) — --write로 기록")
        elif content:
            print("  스킬 내용 있음, skill_path 없음 — 파일 기록 건너뜀")
            written = False
        if args.apply and written:
            post(f"/api/registry/{x['id']}/applied", {})
            print("  적용 완료 표시")
        elif args.apply:
            print("  파일 기록이 안 돼 적용 완료 표시 건너뜀")

    if not do_write:
        print("\ndry-run입니다. 파일 기록은 --write, 적용 완료 표시는 --apply를 붙이세요.")


if __name__ == "__main__":
    main()
