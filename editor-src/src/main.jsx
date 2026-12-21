// BlockNote 편집기 번들 진입점.
// 빌드: npm run build → public/vendor/blocknote.js (+ blocknote.css)
// 사이트 본체는 window.KDJBlockNote.mount()로만 붙는다.
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BlockNoteSchema, defaultBlockSpecs, defaultProps, filterSuggestionItems } from "@blocknote/core";
import { ko } from "@blocknote/core/locales";
import {
  createReactBlockSpec, useCreateBlockNote, SuggestionMenuController,
  getDefaultReactSlashMenuItems,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import { mdToBlocks, blocksToMd } from "../../public/js/blocknote-convert.js";
import { renderMarkdown } from "../../public/js/markdown.js";

// 콜아웃: 아이콘 없음, 회색 박스 + 자식 블록
const createCallout = createReactBlockSpec(
  {
    type: "callout",
    propSchema: { textAlignment: defaultProps.textAlignment, textColor: defaultProps.textColor,
      backgroundColor: defaultProps.backgroundColor },
    content: "none",
    layoutOnly: true,
  },
  {
    renderFrame: (props) => <div className="kdj-callout">{props.children}</div>,
  },
);

// 원문 블록: 컬럼·탭·동기화·수식·임베드 등 BlockNote로 못 옮기는 구조.
// 원문 마크다운을 품고 기존 렌더러로 표시만 한다 (편집은 원문 모드).
const createKdjRaw = createReactBlockSpec(
  {
    type: "kdjRaw",
    propSchema: { raw: { default: "" } },
    content: "none",
  },
  {
    render: (props) => (
      <div className="kdj-raw md-body" contentEditable={false}
        dangerouslySetInnerHTML={{ __html: renderMarkdown(props.block.props.raw || "") }} />
    ),
  },
);

const schema = BlockNoteSchema.create().extend({
  blockSpecs: { ...defaultBlockSpecs, callout: createCallout(), kdjRaw: createKdjRaw() },
});

const slashItems = (editor) => [
  ...getDefaultReactSlashMenuItems(editor),
  {
    title: "콜아웃",
    subtext: "아이콘 없는 회색 박스",
    aliases: ["callout", "콜아웃"],
    group: "기본",
    onItemClick: () => {
      const block = editor.getTextCursorPosition().block;
      editor.updateBlock(block, { type: "callout", children: [{ type: "paragraph", content: [] }] });
    },
  },
];

function dateItems(editor) {
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date();
  const mk = (label, offset) => {
    const d = new Date(today); d.setDate(d.getDate() + offset);
    return { title: label, subtext: fmt(d), onItemClick: () => editor.insertInlineContent(fmt(d) + " ") };
  };
  return [mk("오늘", 0), mk("내일", 1), mk("어제", -1)];
}

function EditorApp({ body, onChange, uploadFile, register }) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const stateRef = useRef(null);
  if (!stateRef.current) stateRef.current = mdToBlocks(body);
  const editor = useCreateBlockNote({
    schema,
    dictionary: ko,
    initialContent: stateRef.current.blocks,
    uploadFile,
  });

  useEffect(() => {
    const obs = new MutationObserver(() =>
      setDark(document.documentElement.classList.contains("dark")));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    register({
      getBody: () => blocksToMd(editor.document, stateRef.current.rawMap),
      setBody: (md) => {
        stateRef.current = mdToBlocks(md);
        editor.replaceBlocks(editor.document, stateRef.current.blocks);
      },
      focus: () => editor.focus(),
    });
  }, [editor, register]);

  return (
    <BlockNoteView editor={editor} theme={dark ? "dark" : "light"} slashMenu={false}
      onChange={() => onChange && onChange()}>
      <SuggestionMenuController triggerCharacter="/"
        getItems={async (query) => filterSuggestionItems(slashItems(editor), query)} />
      <SuggestionMenuController triggerCharacter="@"
        getItems={async (query) => filterSuggestionItems(dateItems(editor), query)} />
    </BlockNoteView>
  );
}

window.KDJBlockNote = {
  mount(container, { body = "", onChange, uploadFile } = {}) {
    let api = null;
    const root = createRoot(container);
    root.render(<EditorApp body={body} onChange={onChange} uploadFile={uploadFile}
      register={(a) => { api = a; }} />);
    return {
      getBody: () => (api ? api.getBody() : body),
      setBody: (md) => api && api.setBody(md),
      focus: () => api && api.focus(),
      destroy: () => root.unmount(),
    };
  },
};
