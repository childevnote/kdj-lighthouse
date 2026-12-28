// BlockNote 슬래시(/) · 날짜(@) · 페이지 링크([[) · 이모지(:) 메뉴 + 업로드 어댑터 + 테마
import { getDefaultReactSlashMenuItems } from "@blocknote/react";
import { filterSuggestionItems } from "@blocknote/core/extensions";
import { showAlert, showPrompt } from "../ui.js";
import { pickMediaFiles, uploadMediaFile } from "../media-upload.js";
import { EMBED_PROVIDERS, blockAnchorId } from "../rich.js";
import { serializeSingleBlock } from "./convert.js";

export const VALID_LINK_URL_RE = /^(https?:\/\/|mailto:|\/|#)/i;

// ---------- 이모지 데이터 (기존 editor.js와 동일) ----------
export const EMOJI_DATA = [
  ["😀","웃음","smile"],["😂","눈물웃음","joy"],["😊","미소","blush"],["😍","하트눈","heart_eyes"],
  ["🤔","생각","thinking"],["😴","잠","sleep"],["😭","울음","cry"],["😡","화남","angry"],
  ["👍","좋아요","thumbsup"],["👎","싫어요","thumbsdown"],["👏","박수","clap"],["🙏","기도","pray"],
  ["💪","힘","muscle"],["🔥","불","fire"],["⭐","별","star"],["✨","반짝","sparkles"],
  ["❤️","하트","heart"],["💡","아이디어","idea"],["📌","핀","pin"],["📎","첨부","paperclip"],
  ["✅","완료","check"],["❌","취소","x"],["⚠️","주의","warning"],["❓","질문","question"],
  ["📅","달력","calendar"],["⏰","시계","clock"],["📝","메모","memo"],["📚","책","books"],
  ["💰","돈","money"],["📈","상승","chart_up"],["📉","하락","chart_down"],["🏃","러닝","running"],
  ["☕","커피","coffee"],["🍚","밥","rice"],["🍜","라면","noodles"],["🍺","맥주","beer"],
  ["🎉","축하","party"],["🎂","생일","birthday"],["🎵","음악","music"],["🎬","영화","movie"],
  ["🚗","자동차","car"],["✈️","비행기","plane"],["🏠","집","house"],["⛪","교회","church"],
  ["🌿","잎","leaf"],["🌸","꽃","flower"],["☀️","해","sun"],["🌙","달","moon"],
  ["☔","비","rain"],["❄️","눈","snow"],["💻","노트북","laptop"],["📱","휴대폰","phone"],
  ["🔍","검색","search"],["🔒","잠금","lock"],["🔑","열쇠","key"],["⚙️","설정","gear"],
  ["🚀","로켓","rocket"],["🎯","목표","target"],["🏆","트로피","trophy"],["🥇","금메달","gold"],
  ["👀","눈","eyes"],["🙌","만세","hands"],["🤝","악수","handshake"],["💬","말풍선","chat"],
  ["📢","공지","megaphone"],["🔔","알림","bell"],["💤","졸림","zzz"],["🤯","폭발","mind_blown"],
];

// ---------- KDJ 라이트 / 다크 테마 (Pretendard + 토큰 일치) ----------
export const KDJ_LIGHT_THEME = {
  colors: {
    editor: { text: "#171717", background: "#ffffff" },
    menu: { text: "#171717", background: "#ffffff" },
    tooltip: { text: "#171717", background: "#f3f4f6" },
    hovered: { text: "#171717", background: "#eef0f2" },
    selected: { text: "#ffffff", background: "#111111" },
    disabled: { text: "#8a9199", background: "#f3f4f6" },
    shadow: "rgba(0, 0, 0, 0.14)",
    border: "#e3e6ea",
    sideMenu: "#8a9199",
  },
  borderRadius: 8,
  fontFamily: '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
};

export const KDJ_DARK_THEME = {
  colors: {
    editor: { text: "#f2f2f2", background: "#1a1a1a" },
    menu: { text: "#f2f2f2", background: "#1a1a1a" },
    tooltip: { text: "#f2f2f2", background: "#242424" },
    hovered: { text: "#f2f2f2", background: "#262626" },
    selected: { text: "#111111", background: "#f2f2f2" },
    disabled: { text: "#7d838a", background: "#242424" },
    shadow: "rgba(0, 0, 0, 0.45)",
    border: "#2b2b2b",
    sideMenu: "#7d838a",
  },
  borderRadius: 8,
  fontFamily: '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
};

// BlockNote 0.59 테마 포맷(textColor/backgroundColor)과 구 포맷 모두 대응
export const KDJ_BN_LIGHT = {
  fontFamily: { default: KDJ_LIGHT_THEME.fontFamily },
  border: { color: "#e3e6ea", colorStrong: "#8a9199" },
  backgroundColor: { editor: "#ffffff", menu: "#ffffff", hovered: "#eef0f2", muted: "#f3f4f6", tooltip: "#f3f4f6", selected: "#111111", disabled: "#f3f4f6" },
  textColor: { primary: "#171717", menu: "#171717", hovered: "#171717", muted: "#5f666d", placeholder: "#8a9199", selected: "#ffffff", disabled: "#8a9199", tooltip: "#171717", secondary: "#5f666d" },
};

export const KDJ_BN_DARK = {
  fontFamily: { default: KDJ_DARK_THEME.fontFamily },
  border: { color: "#2b2b2b", colorStrong: "#7d838a" },
  backgroundColor: { editor: "#1a1a1a", menu: "#1a1a1a", hovered: "#262626", muted: "#242424", tooltip: "#242424", selected: "#f2f2f2", disabled: "#242424" },
  textColor: { primary: "#f2f2f2", menu: "#f2f2f2", hovered: "#f2f2f2", muted: "#a8adb3", placeholder: "#7d838a", selected: "#111111", disabled: "#7d838a", tooltip: "#f2f2f2", secondary: "#a8adb3" },
};

// ---------- 미디어 업로드 어댑터 (HEIC/TIFF 변환·720p 동영상 최적화 재사용) ----------
export function createMediaUploader(callbacks) {
  return async (file) => {
    try {
      const lines = await uploadMediaFile(file, (msg) => callbacks?.onUploadStatus?.(msg));
      callbacks?.onUploadStatus?.("");
      const url = lines.join("\n").match(/\/api\/files\/\d+/)?.[0];
      if (!url) throw new Error("업로드된 파일 URL을 확인하지 못했습니다.");
      return url;
    } catch (e) {
      callbacks?.onUploadStatus?.("");
      showAlert(String(e?.message || "파일 업로드에 실패했습니다."));
      throw e;
    }
  };
}

// ---------- 최근 사용 슬래시 명령 ----------
const RECENT_KEY = "kdj-slash-recent";
function rememberSlash(key) {
  if (!key) return;
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").filter((k) => k !== key);
    arr.unshift(key);
    localStorage.setItem(RECENT_KEY, JSON.stringify(arr.slice(0, 5)));
  } catch { /* 저장소 불가 시 무시 */ }
}

function makeColumnsBlock(count) {
  const ratio = (100 / count).toFixed(1);
  return {
    type: "columns",
    props: {},
    children: Array.from({ length: count }, (_, i) => ({
      type: "column",
      props: { ratio },
      children: [{ type: "paragraph", content: `열 ${i + 1}` }],
    })),
  };
}

async function uploadAndInsert(editor, accept, kind, callbacks) {
  const files = await pickMediaFiles(accept);
  if (!files?.length) return;
  const cur = editor.getTextCursorPosition().block;
  for (const file of files) {
    try {
      const lines = await uploadMediaFile(file, (msg) => callbacks?.onUploadStatus?.(msg));
      callbacks?.onUploadStatus?.("");
      const joined = lines.join("\n");
      const url = joined.match(/\/api\/files\/\d+/)?.[0];
      if (!url) continue;
      if (kind === "pdf" || /^<pdf\b/.test(joined.trim())) {
        editor.insertBlocks([{ type: "pdf", props: { src: url, title: file.name || "PDF" } }], cur.id, "after");
      } else if (kind === "audio" || /^<audio\b/.test(joined.trim())) {
        editor.insertBlocks([{ type: "audio", props: { url, name: file.name || "" } }], cur.id, "after");
      } else if (kind === "video" || /^<video\b/.test(joined.trim())) {
        editor.insertBlocks([{ type: "video", props: { url, name: file.name || "" } }], cur.id, "after");
      } else if (kind === "image" || /^!\[/.test(joined.trim())) {
        editor.insertBlocks([{ type: "image", props: { url, caption: "", textAlignment: "center" } }], cur.id, "after");
      } else {
        editor.insertBlocks([{ type: "file", props: { url, name: file.name || "첨부파일" } }], cur.id, "after");
      }
    } catch (e) {
      callbacks?.onUploadStatus?.("");
      showAlert(String(e?.message || "파일 업로드에 실패했습니다."));
    }
  }
}

export function buildSlashItems(editor, callbacks) {
  const defaults = getDefaultReactSlashMenuItems(editor);
  const replaceCurrent = (block) => {
    const cur = editor.getTextCursorPosition().block;
    editor.updateBlock(cur.id, block);
  };
  const custom = [
    {
      key: "callout",
      title: "콜아웃",
      subtext: "아이콘 없는 회색 강조 상자",
      aliases: ["callout", "콜아웃", "강조"],
      group: "기본",
      onItemClick: () => {
        rememberSlash("callout");
        replaceCurrent({ type: "callout", props: { bg: "" }, children: [{ type: "paragraph", content: [] }] });
      },
    },
    ...[1, 2, 3].map((lv) => ({
      key: `toggle-h${lv}`,
      title: `토글 제목 ${lv}`,
      subtext: `접히는 제목 ${lv}`,
      aliases: [`toggle-h${lv}`, `토글제목${lv}`, `토글 제목 ${lv}`],
      group: "기본",
      onItemClick: () => {
        rememberSlash(`toggle-h${lv}`);
        replaceCurrent({ type: "heading", props: { level: lv, isToggleable: true }, content: [], children: [{ type: "paragraph", content: [] }] });
      },
    })),
    ...[2, 3, 4, 5].map((n) => ({
      key: `columns${n}`,
      title: `${n}열`,
      subtext: `${n}칸 나란히 배치`,
      aliases: [`columns${n}`, `${n}열`, "컬럼", "columns", "단"],
      group: "고급",
      onItemClick: () => {
        rememberSlash(`columns${n}`);
        replaceCurrent(makeColumnsBlock(n));
      },
    })),
    {
      key: "tabs",
      title: "탭",
      subtext: "탭 전환 컨테이너 (2개)",
      aliases: ["tabs", "tab", "탭"],
      group: "고급",
      onItemClick: () => {
        rememberSlash("tabs");
        replaceCurrent({
          type: "tabs",
          props: {},
          children: [
            { type: "tab", props: { label: "탭 1" }, children: [{ type: "paragraph", content: [] }] },
            { type: "tab", props: { label: "탭 2" }, children: [{ type: "paragraph", content: [] }] },
          ],
        });
      },
    },
    {
      key: "sync-block",
      title: "동기화 블록",
      subtext: "여러 노트에서 같은 내용 참조",
      aliases: ["sync", "동기화", "동기화블록"],
      group: "고급",
      onItemClick: () => {
        rememberSlash("sync-block");
        const id = "sync-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        replaceCurrent({
          type: "syncBlock",
          props: { syncId: id },
          children: [{ type: "paragraph", content: "동기화할 내용을 입력하세요" }],
        });
        callbacks?.saveSyncBlock?.(id, "동기화할 내용을 입력하세요")?.catch?.(() => {});
      },
    },
    {
      key: "template-button",
      title: "템플릿 버튼",
      subtext: "클릭하면 아래 내용 복사 삽입",
      aliases: ["template", "템플릿", "버튼"],
      group: "고급",
      onItemClick: () => {
        rememberSlash("template-button");
        replaceCurrent({
          type: "templateButton",
          props: { label: "템플릿" },
          children: [{ type: "paragraph", content: "복사될 내용을 입력하세요" }],
        });
      },
    },
    {
      key: "math",
      title: "수식",
      subtext: "LaTeX 수식 블록 (KaTeX)",
      aliases: ["math", "수식", "equation", "katex"],
      group: "고급",
      onItemClick: () => {
        rememberSlash("math");
        replaceCurrent({ type: "math", props: { tex: "E = mc^2" } });
      },
    },
    {
      key: "mermaid",
      title: "Mermaid",
      subtext: "다이어그램 블록",
      aliases: ["mermaid", "머메이드", "다이어그램", "순서도"],
      group: "고급",
      onItemClick: () => {
        rememberSlash("mermaid");
        replaceCurrent({ type: "mermaid", props: { code: "flowchart TD\n  A[시작] --> B[끝]" } });
      },
    },
    {
      key: "toc",
      title: "목차",
      subtext: "제목 자동 목차",
      aliases: ["toc", "목차", "차례"],
      group: "고급",
      onItemClick: () => {
        rememberSlash("toc");
        replaceCurrent({ type: "toc", props: {} });
      },
    },
    {
      key: "bookmark",
      title: "북마크",
      subtext: "링크 카드",
      aliases: ["bookmark", "북마크", "링크"],
      group: "미디어",
      onItemClick: async () => {
        rememberSlash("bookmark");
        const url = await showPrompt("북마크 URL", "https://");
        if (!url || !/^https?:\/\//i.test(url.trim())) return;
        const title = (await showPrompt("제목 (비우면 URL)", "")) || url.trim();
        replaceCurrent({ type: "bookmark", props: { url: url.trim(), title: title.trim() } });
      },
    },
    {
      key: "embed",
      title: "임베드",
      subtext: EMBED_PROVIDERS.join("·"),
      aliases: ["embed", "임베드", "유튜브", "youtube", "지도", "피그마", "스포티파이"],
      group: "미디어",
      onItemClick: async () => {
        rememberSlash("embed");
        const url = await showPrompt(`임베드 URL (${EMBED_PROVIDERS.join("·")})`, "https://");
        if (!url || !/^https?:\/\//i.test(url.trim())) return;
        replaceCurrent({ type: "embed", props: { url: url.trim() } });
      },
    },
    {
      key: "pdf",
      title: "PDF 업로드",
      subtext: "인라인 PDF 뷰어",
      aliases: ["pdf", "문서"],
      group: "미디어",
      onItemClick: () => {
        rememberSlash("pdf");
        uploadAndInsert(editor, "application/pdf,.pdf", "pdf", callbacks);
      },
    },
    {
      key: "kdj-image",
      title: "이미지 업로드 (HEIC 변환)",
      subtext: "사진 추가 및 HEIC 자동 변환",
      aliases: ["heic", "사진", "이미지업로드"],
      group: "미디어",
      onItemClick: () => {
        rememberSlash("kdj-image");
        uploadAndInsert(editor, "image/*,.heic,.heif,.tif,.tiff,.bmp,.svg,.avif", "image", callbacks);
      },
    },
    {
      key: "kdj-video",
      title: "동영상 업로드 (720p 최적화)",
      subtext: "동영상 자동 최적화 후 삽입",
      aliases: ["동영상최적화", "비디오업로드"],
      group: "미디어",
      onItemClick: () => {
        rememberSlash("kdj-video");
        uploadAndInsert(editor, "video/*,.mkv,.avi,.wmv,.mov,.m4v,.3gp", "video", callbacks);
      },
    },
    {
      key: "kdj-copy-link",
      title: "블록 링크 복사",
      subtext: "현재 블록 앵커 링크 복사",
      aliases: ["링크복사", "블록링크", "anchor"],
      group: "액션",
      onItemClick: () => {
        const cur = editor.getTextCursorPosition().block;
        const text = serializeSingleBlock(cur) || cur.id;
        const anchor = blockAnchorId(text, 0);
        const url = `${location.origin}${location.pathname}${location.search}#block=${anchor}`;
        navigator.clipboard?.writeText(url);
      },
    },
    {
      key: "kdj-duplicate",
      title: "블록 복제",
      subtext: "현재 블록을 아래에 복제",
      aliases: ["복제", "duplicate", "복사"],
      group: "액션",
      onItemClick: () => {
        const cur = editor.getTextCursorPosition().block;
        editor.insertBlocks([{
          type: cur.type,
          props: { ...(cur.props || {}) },
          ...(cur.content !== undefined ? { content: structuredClone(cur.content) } : {}),
          children: structuredClone(cur.children || []),
        }], cur.id, "after");
      },
    },
    {
      key: "kdj-delete",
      title: "블록 삭제",
      subtext: "현재 블록 삭제",
      aliases: ["삭제", "delete"],
      group: "액션",
      onItemClick: () => {
        const cur = editor.getTextCursorPosition().block;
        editor.removeBlocks([cur.id]);
      },
    },
  ];
  return [...defaults, ...custom];
}

// ---------- @ 날짜 멘션 메뉴 ----------
const isoDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function buildDateItems(editor, query) {
  const today = new Date();
  const at = (days) => { const d = new Date(today); d.setDate(d.getDate() + days); return isoDate(d); };
  const all = [
    { title: "오늘", subtext: at(0), date: at(0) },
    { title: "내일", subtext: at(1), date: at(1) },
    { title: "어제", subtext: at(-1), date: at(-1) },
    { title: "다음 주", subtext: at(7), date: at(7) },
    { title: "날짜 선택…", subtext: "YYYY-MM-DD 입력", date: null },
  ].map((it) => ({
    title: it.title,
    subtext: it.subtext,
    aliases: [it.title, it.date || ""],
    onItemClick: async () => {
      let d = it.date;
      if (!d) {
        d = await showPrompt("날짜 (YYYY-MM-DD)", at(0));
        if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d.trim())) return;
        d = d.trim();
      }
      editor.insertInlineContent([{ type: "dateMention", props: { date: d } }, " "]);
    },
  }));
  return filterSuggestionItems(all, query);
}

// ---------- [[ 노트 페이지 링크 메뉴 ----------
export async function buildPageLinkItems(editor, searchNotes, query) {
  if (!searchNotes) return [];
  try {
    const found = await searchNotes(query);
    return (found || []).slice(0, 8).map((n) => ({
      title: n.title || "(제목 없음)",
      subtext: n.hint || n.kind || "",
      onItemClick: () => {
        editor.insertInlineContent([
          {
            type: "link",
            href: `#note/${n.id}`,
            content: [{ type: "text", text: n.title || "(제목 없음)", styles: {} }],
          },
          " ",
        ]);
      },
    }));
  } catch {
    return [];
  }
}

// ---------- : 이모지 피커 메뉴 ----------
export function buildEmojiItems(editor, query) {
  const q = String(query || "").trim().toLowerCase();
  const list = EMOJI_DATA
    .filter(([, ko, en]) => !q || ko.includes(q) || en.includes(q))
    .slice(0, 12)
    .map(([emoji, ko, en]) => ({
      title: `${emoji} :${en}:`,
      subtext: ko,
      aliases: [ko, en],
      onItemClick: () => editor.insertInlineContent(emoji + " "),
    }));
  return list;
}
