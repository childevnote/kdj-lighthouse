#!/usr/bin/env python3
"""exercise_muscle_target_percentages.json을 D1 적재용 SQL로 변환하고 점검 결과를 출력한다.

사용법:
  python3 scripts/seed_exercise_targets.py <json 경로> <출력 sql 경로>
  python3 ~/workspace/custom-connectors/custom.cloudflare/bin/d1_exec.py \
    <account_id> <database_id> <출력 sql 경로>

원본 targets는 그대로 저장한다. 세부 부위 매핑은 프론트
(public/js/views/workout.js expandMuscleParts)가 수행한다.
루틴 종목명과 표기가 다른 JSON 종목은 exercise_target_aliases로 연결한다.
"""
import json
import sys
from collections import Counter

# 루틴 종목명 -> JSON 종목명 (표기·장비 표기 차이)
ALIASES = {
    "바벨 벤치프레스": "벤치 프레스",
    "인클라인 덤벨 프레스": "덤벨 인클라인 벤치 프레스",
    "시티드 숄더 프레스": "시티드 오버헤드 프레스",
    "덤벨 레터럴 레이즈": "덤벨 사이드 레터럴 레이즈",
    "케이블 체스트 플라이": "케이블 플라이",
    "트라이셉스 푸시다운": "케이블 푸쉬다운",
    "오버헤드 트라이셉스 익스텐션": "케이블 오버헤드 트라이셉스 익스텐션",
    "풀업": "풀업 (턱걸이)",
    "시티드 케이블 로우": "시티드 케이블 로우 (롱 풀)",
    "해머 컬": "덤벨 해머 컬",
    "바벨 스쿼트": "스쿼트",
    "인클라인 바벨 프레스": "인클라인 벤치 프레스",
    "머신 체스트 프레스": "체스트 프레스 머신",
    "케이블 레터럴 레이즈": "케이블 사이드 레터럴 레이즈",
    "펙덱 플라이": "펙 덱 플라이",
    "클로즈그립 벤치프레스": "클로즈 그립 벤치 프레스",
    "로프 트라이셉스 푸시다운": "케이블 로프 푸쉬다운",
    "체스트 서포티드 로우": "체스트 서포티드 티 바 로우",
    "클로즈그립 랫 풀다운": "클로즈 그립 랫 풀다운",
    "이지바 컬": "이지바(EZ바) 컬",
    "힙 스러스트": "바벨 힙 쓰러스트",
    # 기본 검색 DB(default_exercises.json)와 표기(띄어쓰기·괄호·외래어)가 다른 종목
    "푸시업": "푸쉬업 (팔굽혀펴기)",
    "벤치프레스": "벤치 프레스",
    "덤벨 벤치프레스": "덤벨 벤치 프레스",
    "인클라인 벤치프레스": "인클라인 벤치 프레스",
    "디클라인 벤치프레스": "디클라인 벤치 프레스",
    "티바 로우": "티 바 로우",
    "브이스쿼트": "브이 스쿼트",
    "핵스쿼트": "핵 스쿼트",
    "리버스 펙덱 플라이": "리버스 펙 덱 플라이",
    "싯업": "싯업 (윗몸 일으키기)",
    "데드버그": "데드 버그",
    "AB 슬라이드 (롤아웃)": "AB 슬라이드",
    "천국의 계단": "스텝밀 (천국의계단)",
    "데드리프트 (1인치 데피싯)": "데드리프트",
    "스탠딩 카프 레이즈 (해머 스트렝스)": "스탠딩 카프 레이즈",
}

DDL = """CREATE TABLE IF NOT EXISTS exercise_muscle_targets (
  id INTEGER PRIMARY KEY,
  exercise TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  targets TEXT NOT NULL,
  source_version TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exercise_target_aliases (
  alias TEXT PRIMARY KEY,
  exercise TEXT NOT NULL
);
"""


def esc(value):
    return "'" + str(value).replace("'", "''") + "'"


def main():
    src, out = sys.argv[1], sys.argv[2]
    data = json.load(open(src, encoding="utf-8-sig"))
    exercises = data["exercises"]
    names = {e["exercise"] for e in exercises}
    assert len(names) == len(exercises), "종목명 중복"
    for alias, target in ALIASES.items():
        assert target in names, f"별칭 대상 없음: {alias} -> {target}"
        assert alias not in names, f"별칭이 실제 종목명과 충돌: {alias}"
    for e in exercises:
        total = sum(t["percentage"] for t in e["targets"])
        assert total in (0, 100), f"비율 합계 이상: {e['exercise']} {total}"

    lines = [DDL, "DELETE FROM exercise_muscle_targets;",
             "DELETE FROM exercise_target_aliases;"]
    for e in exercises:
        lines.append(
            "INSERT INTO exercise_muscle_targets"
            " (id, exercise, status, targets, source_version, updated_at) VALUES "
            f"({int(e['id'])}, {esc(e['exercise'])}, {esc(e['status'])}, "
            f"{esc(json.dumps(e['targets'], ensure_ascii=False))}, "
            f"{esc(data.get('version', ''))}, datetime('now'));"
        )
    for alias, target in ALIASES.items():
        lines.append(
            "INSERT INTO exercise_target_aliases (alias, exercise) VALUES "
            f"({esc(alias)}, {esc(target)});"
        )
    open(out, "w", encoding="utf-8").write("\n".join(lines) + "\n")

    muscles = Counter(t["muscle"] for e in exercises for t in e["targets"])
    print(f"종목 {len(exercises)}건 "
          f"(mapped {sum(e['status'] == 'mapped' for e in exercises)}, "
          f"excluded {sum(e['status'] != 'mapped' for e in exercises)}), "
          f"별칭 {len(ALIASES)}건, 근육 표기 {len(muscles)}종 -> {out}")


if __name__ == "__main__":
    main()
