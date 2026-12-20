// 프로젝트 그룹 filterChips + 필터 라디오 칩 통일 (행 뱃지 없음)
// 실행: node tests/project_badge_filter_chips.test.mjs
import { readFileSync } from "node:fs";
import { filterChips } from "../public/js/components.js";
import { createChecker } from "./helpers/test_env.mjs";

const { check, finish } = createChecker();
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const notes = read("../public/js/views/notes.js");
const css = read("../public/style.css");

// filterChips 컴포넌트: 둥근 칩 라디오 + 개수 + 선택 표시
const html = filterChips(
  [{ id: "전체", label: "전체", count: 33 }, { id: "주일설교", label: "주일설교", count: 20 }],
  "주일설교", { name: "sermon-category", label: "설교 종류" });
check("라디오 그룹", html.includes('role="radiogroup"') && html.includes('name="sermon-category"'));
check("선택 칩 active+checked", html.includes('filter-chip active') && html.includes("checked"));
check("개수 표시", html.includes("filter-chip-count") && html.includes(">33<") && html.includes(">20<"));
check("라벨 이스케이프", !filterChips([{ id: "<x>", label: "<x>" }], "", { name: "n" }).includes("<x>"));

// 칩 디자인: 둥근 칩, 선택 시 검정(primary) 배경+흰 글자
check("둥근 칩", /\.filter-chip \{[^}]*border-radius: 999px/.test(css));
check("선택 검정 배경", /\.filter-chip\.active \{[^}]*background: var\(--primary\)[^}]*color: var\(--primary-foreground\)/.test(css));

// 설교·업무 필터 둘 다 공통 컴포넌트 사용, 옛 디자인 잔재 없음
check("설교 필터 컴포넌트", notes.includes('name: "sermon-category"'));
check("업무 필터 컴포넌트", notes.includes('name: "worklog-tag"'));
check("옛 라디오/탭 잔재 없음", !notes.includes("note-radio") && !notes.includes("proj-tab")
  && !css.includes(".note-radio") && !css.includes(".proj-tab"));

// 프로젝트: 그룹 탭·섹션 없이 행 뱃지 + 클릭 필터
check("프로젝트 그룹 칩 필터", notes.includes('name: "project-group"') && notes.includes('input[name="project-group"]'));
check("행 뱃지 없음", !notes.includes("data-group-badge") && !notes.includes("data-group-clear"));
check("그룹 섹션 제목 없음", !notes.includes("note-section-title"));

finish();
