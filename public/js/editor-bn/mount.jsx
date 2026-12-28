// BlockNote 0.59 React 마운트 컴포넌트 (KDJ 모든 커스텀 기능 + 다크모드 + 업로드 연동)
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ko } from "@blocknote/core/locales";
import { filterSuggestionItems } from "@blocknote/core/extensions";
import {
  useCreateBlockNote,
  SuggestionMenuController,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import { mdToBlocks, blocksToMd } from "./convert.js";
import { buildKdjSchema, createEditorCallbacks } from "./schema.jsx";
import { attachLassoSelection } from "./lasso.js";
import { createKdjPasteHandler } from "./clipboard.js";
import {
  buildSlashItems,
  buildDateItems,
  buildPageLinkItems,
  buildEmojiItems,
  createMediaUploader,
  VALID_LINK_URL_RE,
} from "./menus.jsx";

function hasDoubleBracketTrigger(editor) {
  try {
    const view = editor._tiptapEditor?.view;
    if (!view) return false;
    const { from } = view.state.selection;
    const text = view.state.doc.textBetween(Math.max(0, from - 45), from, "\n", "\0");
    return /\[\[[^\]\n]{0,40}$/.test(text);
  } catch {
    return false;
  }
}

function KdjBlockNoteApp({
  initialBody,
  readOnly,
  onChange,
  searchNotes,
  loadSyncBlocks,
  saveSyncBlock,
  onTemplateInsert,
  registerApi,
}) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [uploadMsg, setUploadMsg] = useState("");
  const rootRef = useRef(null);
  const stateRef = useRef(null);
  const dirtyRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const callbacks = useMemo(() => createEditorCallbacks(), []);
  callbacks.saveSyncBlock = readOnly ? null : saveSyncBlock;
  callbacks.onTemplateInsert = readOnly ? null : onTemplateInsert;
  callbacks.onUploadStatus = (msg) => setUploadMsg(msg || "");

  const schema = useMemo(() => buildKdjSchema(callbacks), [callbacks]);
  if (!stateRef.current) {
    stateRef.current = mdToBlocks(initialBody);
  }
  const uploadFile = useMemo(
    () => (readOnly ? undefined : createMediaUploader(callbacks)),
    [readOnly, callbacks],
  );
  const pasteHandler = useMemo(() => createKdjPasteHandler(), []);

  const editor = useCreateBlockNote({
    schema,
    dictionary: ko,
    initialContent: stateRef.current.blocks,
    uploadFile,
    pasteHandler,
    tables: {
      splitCells: true,
      cellBackgroundColor: true,
      cellTextColor: true,
      headers: true,
    },
    trailingBlock: true,
  }, [schema]);

  // 다크모드 토글 실시간 추종
  useEffect(() => {
    const obs = new MutationObserver(() =>
      setDark(document.documentElement.classList.contains("dark")));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);

  // 노션 방식 마우스 드래그(올가미) 다중 블록 선택
  useEffect(() => {
    if (!rootRef.current) return undefined;
    return attachLassoSelection({ rootEl: rootRef.current, editor, readOnly });
  }, [editor, readOnly]);

  // 동기화 블록 최신본 초기 반영 (설정에 저장된 정본이 있을 때만)
  useEffect(() => {
    if (!loadSyncBlocks) return;
    let alive = true;
    loadSyncBlocks().then((all) => {
      if (!alive || !all || typeof all !== "object") return;
      const walk = (list) => {
        for (const b of list || []) {
          if (b.type === "syncBlock" && b.props?.syncId && typeof all[b.props.syncId] === "string") {
            const currentInner = blocksToMd(b.children || [], null);
            const remote = all[b.props.syncId];
            if (remote && remote !== currentInner) {
              const parsed = mdToBlocks(remote);
              editor.updateBlock(b.id, { children: parsed.blocks });
            }
          }
          if (b.children?.length) walk(b.children);
        }
      };
      walk(editor.document);
    }).catch(() => {});
    return () => { alive = false; };
  }, [editor, loadSyncBlocks]);

  // 안전하지 않은 링크 클릭 차단 (http/https/mailto/#/ /만 허용)
  useEffect(() => {
    const dom = editor._tiptapEditor?.view?.dom;
    if (!dom) return undefined;
    const onClick = (e) => {
      const a = e.target?.closest?.("a[href]");
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (!VALID_LINK_URL_RE.test(href)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    dom.addEventListener("click", onClick);
    return () => dom.removeEventListener("click", onClick);
  }, [editor]);

  // 외부 API 등록 (getBody / setBody / isDirty / focus)
  useEffect(() => {
    registerApi({
      getBody: () => {
        if (!dirtyRef.current) return String(initialBody || "");
        return blocksToMd(editor.document, stateRef.current.rawMap);
      },
      setBody: (md) => {
        stateRef.current = mdToBlocks(md);
        dirtyRef.current = true;
        editor.replaceBlocks(editor.document, stateRef.current.blocks);
      },
      isDirty: () => dirtyRef.current,
      focus: () => editor.focus(),
    });
  }, [editor, initialBody, registerApi]);

  const handleChange = () => {
    if (readOnly) return;
    dirtyRef.current = true;
    onChangeRef.current?.();
  };

  return (
    <div ref={rootRef} className="kdj-bn-root" data-kdj-bn-theme={dark ? "dark" : "light"}>
      {uploadMsg && (
        <div className="kdj-bn-upload-status" role="status" aria-live="polite">
          {uploadMsg}
        </div>
      )}
      <BlockNoteView
        editor={editor}
        editable={!readOnly}
        theme={dark ? "dark" : "light"}
        slashMenu={false}
        onChange={handleChange}
      >
        {!readOnly && (
          <>
            <SuggestionMenuController
              triggerCharacter="/"
              getItems={async (query) =>
                filterSuggestionItems(buildSlashItems(editor, callbacks), query)}
            />
            <SuggestionMenuController
              triggerCharacter="@"
              getItems={async (query) => buildDateItems(editor, query)}
            />
            <SuggestionMenuController
              triggerCharacter="["
              getItems={async (query) =>
                hasDoubleBracketTrigger(editor)
                  ? buildPageLinkItems(editor, searchNotes, query)
                  : []}
            />
            <SuggestionMenuController
              triggerCharacter=":"
              getItems={async (query) => buildEmojiItems(editor, query)}
            />
          </>
        )}
      </BlockNoteView>
    </div>
  );
}

export function mountBlockNote(container, initialBody, opts = {}) {
  const {
    onChange,
    searchNotes,
    loadSyncBlocks,
    saveSyncBlock,
    onTemplateInsert,
    readOnly = false,
  } = opts;
  const original = String(initialBody || "");
  let api = null;
  let unmounted = false;
  const root = createRoot(container);
  container.classList.add("kdj-bn-host");
  container.classList.toggle("kdj-bn-readonly", !!readOnly);
  if (readOnly) container.setAttribute("aria-readonly", "true");
  else container.removeAttribute("aria-readonly");

  root.render(
    <KdjBlockNoteApp
      initialBody={original}
      readOnly={readOnly}
      onChange={onChange}
      searchNotes={searchNotes}
      loadSyncBlocks={loadSyncBlocks}
      saveSyncBlock={saveSyncBlock}
      onTemplateInsert={onTemplateInsert}
      registerApi={(a) => { api = a; }}
    />,
  );

  return {
    getBody: () => (api ? api.getBody() : original),
    setBody: (md) => { api?.setBody?.(md); },
    isDirty: () => (api ? api.isDirty() : false),
    focus: () => { api?.focus?.(); },
    destroy: () => {
      if (unmounted) return;
      unmounted = true;
      root.unmount();
      container.classList.remove("kdj-bn-host", "kdj-bn-readonly");
      container.removeAttribute("aria-readonly");
    },
  };
}
