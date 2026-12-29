// BlockNote 0.59 커스텀 스키마: KDJ 모든 블록(DB 기능 제외)을 편집 가능하게 구현
import { useEffect, useRef, useState } from "react";
import {
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  createHeadingBlockSpec,
} from "@blocknote/core";
import {
  createReactBlockSpec,
  createReactInlineContentSpec,
} from "@blocknote/react";
import { renderMarkdown, BG_COLORS } from "../markdown.js";
import { embedSrc, hydrateMath, hydrateMermaid, EMBED_PROVIDERS } from "../rich.js";
import { showPrompt } from "../ui.js";
import { serializeSingleBlock } from "./convert.js";

// ---------- 컨텍스트 브릿지 (동기화 블록 저장 · 템플릿 삽입 콜백) ----------
export function createEditorCallbacks() {
  return {
    saveSyncBlock: null,
    onTemplateInsert: null,
    onUploadStatus: null,
  };
}

// ---------- 인라인 커스텀 스펙 ----------
export const DateMentionSpec = createReactInlineContentSpec(
  {
    type: "dateMention",
    propSchema: { date: { default: "" } },
    content: "none",
  },
  {
    render: (props) => {
      const date = props.inlineContent.props.date || "";
      const editDate = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!props.editor?.isEditable) return;
        const next = await showPrompt("날짜 (YYYY-MM-DD)", date || new Date().toISOString().slice(0, 10));
        if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(next.trim())) return;
        const tr = props.editor._tiptapEditor?.state?.tr;
        if (!tr) return;
        // 커서 근처 인라인 노드를 교체
        const { selection } = props.editor._tiptapEditor.state;
        const pos = selection.$from.pos;
        const view = props.editor._tiptapEditor.view;
        const nodePos = view.posAtDOM(e.currentTarget, 0);
        const node = view.state.doc.nodeAt(Math.max(0, nodePos - 1)) || view.state.doc.nodeAt(nodePos);
        if (node && node.type.name === "dateMention") {
          const target = view.state.doc.nodeAt(nodePos)?.type.name === "dateMention" ? nodePos : nodePos - 1;
          view.dispatch(view.state.tr.setNodeMarkup(target, undefined, { date: next.trim() }));
        } else {
          void pos;
        }
      };
      return (
        <span
          className="md-date-mention kdj-date-mention"
          data-date={date}
          contentEditable={false}
          title={props.editor?.isEditable ? "클릭해 날짜 변경" : undefined}
          onClick={editDate}
        >
          @{date}
        </span>
      );
    },
  },
);

export const InlineMathSpec = createReactInlineContentSpec(
  {
    type: "inlineMath",
    propSchema: { tex: { default: "" } },
    content: "none",
  },
  {
    render: (props) => {
      const ref = useRef(null);
      const tex = props.inlineContent.props.tex || "";
      useEffect(() => {
        if (!ref.current) return;
        ref.current.textContent = tex;
        ref.current.dataset.tex = tex;
        hydrateMath(ref.current.parentElement || ref.current).catch(() => {});
      }, [tex]);
      const editTex = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!props.editor?.isEditable) return;
        const next = await showPrompt("인라인 수식 (LaTeX)", tex);
        if (next == null) return;
        const view = props.editor._tiptapEditor?.view;
        if (!view) return;
        const domPos = view.posAtDOM(e.currentTarget, 0);
        const target = view.state.doc.nodeAt(domPos)?.type.name === "inlineMath" ? domPos : domPos - 1;
        if (view.state.doc.nodeAt(target)?.type.name === "inlineMath") {
          view.dispatch(view.state.tr.setNodeMarkup(target, undefined, { tex: next.trim() }));
        }
      };
      return (
        <span
          ref={ref}
          className="md-math-inline kdj-inline-math"
          data-tex={tex}
          contentEditable={false}
          title={props.editor?.isEditable ? "클릭해 수식 수정" : undefined}
          onClick={editTex}
        >
          {tex}
        </span>
      );
    },
  },
);

// ---------- 레이아웃 커스텀 블록 (자식 블록 직접 편집) ----------
// 콜아웃: 아이콘 없는 회색(또는 선택 배경) 박스
export const CalloutSpec = createReactBlockSpec(
  {
    type: "callout",
    propSchema: { bg: { default: "" } },
    content: "none",
    layoutOnly: true,
  },
  {
    renderFrame: ({ block, editor, slotRef }) => {
      const bg = block.props.bg || "";
      const [showColors, setShowColors] = useState(false);
      return (
        <div
          className="md-callout kdj-callout"
          style={bg ? { backgroundColor: bg } : undefined}
        >
          {editor.isEditable && (
            <div className={`kdj-frame-bar${showColors ? " is-open" : ""}`} contentEditable={false}>
              <button
                type="button"
                className="kdj-frame-btn"
                title="콜아웃 배경색"
                onClick={() => setShowColors((v) => !v)}
              >
                배경색
              </button>
              {showColors && (
                <span className="kdj-swatch-row">
                  {BG_COLORS.map(([label, hex]) => (
                    <button
                      key={label}
                      type="button"
                      className={`kdj-swatch ${bg === hex ? "active" : ""}`}
                      title={label}
                      style={{ background: hex || "var(--muted)" }}
                      onClick={() => {
                        editor.updateBlock(block.id, { props: { bg: hex } });
                        setShowColors(false);
                      }}
                    />
                  ))}
                </span>
              )}
            </div>
          )}
          <div className="md-callout-body kdj-callout-slot" ref={slotRef} />
        </div>
      );
    },
  },
);

// 컬럼: 2~5열, 드래그 너비 조절 + 열 추가/삭제
export const ColumnSpec = createReactBlockSpec(
  {
    type: "column",
    propSchema: { ratio: { default: "50" } },
    content: "none",
    layoutOnly: true,
    placeable: "namedOnly",
    children: { allow: "blocks", exclude: ["columns"] },
  },
  {
    renderFrame: ({ block, slotRef }) => {
      const ratio = Number(block.props.ratio) || 50;
      return (
        <div
          className="md-column kdj-column"
          style={{ flex: `${ratio} 1 0` }}
          data-ratio={ratio}
        >
          <div className="kdj-column-slot" ref={slotRef} />
        </div>
      );
    },
  },
);

export const ColumnsSpec = createReactBlockSpec(
  {
    type: "columns",
    propSchema: {},
    content: "none",
    layoutOnly: true,
    children: { allow: ["column"], min: 2, dissolve: true },
  },
  {
    renderFrame: ({ block, editor, slotRef }) => {
      const count = block.children?.length || 2;
      const addColumn = () => {
        if (count >= 5) return;
        const fresh = editor.getBlock(block.id);
        if (!fresh) return;
        const nextCount = fresh.children.length + 1;
        const ratio = (100 / nextCount).toFixed(1);
        const updated = [
          ...fresh.children.map((c) => ({ ...c, props: { ...c.props, ratio } })),
          {
            type: "column",
            props: { ratio },
            children: [{ type: "paragraph", content: [] }],
          },
        ];
        editor.updateBlock(block.id, { children: updated });
      };
      const removeLastColumn = () => {
        const fresh = editor.getBlock(block.id);
        if (!fresh || fresh.children.length <= 2) return;
        const rest = fresh.children.slice(0, -1);
        const ratio = (100 / rest.length).toFixed(1);
        editor.updateBlock(block.id, {
          children: rest.map((c) => ({ ...c, props: { ...c.props, ratio } })),
        });
      };
      const equalize = () => {
        const fresh = editor.getBlock(block.id);
        if (!fresh?.children?.length) return;
        const ratio = (100 / fresh.children.length).toFixed(1);
        editor.updateBlock(block.id, {
          children: fresh.children.map((c) => ({ ...c, props: { ...c.props, ratio } })),
        });
      };
      // 열 경계 드래그로 비율 조정 (PC 전용, 비율은 column props에 저장돼 노트 본문에 남음)
      const ratios = (block.children || []).map((c) => Number(c.props?.ratio) || 100 / count);
      const startResize = (idx) => (e) => {
        if (!editor.isEditable || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const container = e.currentTarget.closest(".kdj-columns");
        const slot = container?.querySelector(".kdj-columns-slot");
        if (!slot) return;
        const width = slot.getBoundingClientRect().width;
        const startX = e.clientX;
        const fresh0 = editor.getBlock(block.id);
        if (!fresh0?.children?.length) return;
        const start = fresh0.children.map((c) => Number(c.props?.ratio) || 100 / count);
        const pair = start[idx] + start[idx + 1];
        const MIN = 20;
        let raf = 0;
        const apply = (clientX) => {
          const delta = ((clientX - startX) / width) * 100;
          const left = Math.min(pair - MIN, Math.max(MIN, start[idx] + delta));
          const fresh = editor.getBlock(block.id);
          if (!fresh?.children?.length) return;
          editor.updateBlock(block.id, {
            children: fresh.children.map((c, i) => {
              if (i === idx) return { ...c, props: { ...c.props, ratio: left.toFixed(1) } };
              if (i === idx + 1) return { ...c, props: { ...c.props, ratio: (pair - left).toFixed(1) } };
              return c;
            }),
          });
        };
        const onMove = (ev) => {
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(() => apply(ev.clientX));
        };
        const onUp = (ev) => {
          cancelAnimationFrame(raf);
          apply(ev.clientX);
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          document.body.classList.remove("kdj-col-resizing");
        };
        document.body.classList.add("kdj-col-resizing");
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      };
      let cum = 0;
      const handles = ratios.slice(0, -1).map((r, idx) => {
        cum += r;
        // gap 16px 보정: 경계 중심 = (전체폭 - gap합) * 누적% + gap*idx + gap/2
        const px = (-16 * (count - 1) * cum) / 100 + 16 * idx + 8;
        return (
          <div
            key={idx}
            className="kdj-col-resizer"
            contentEditable={false}
            title="드래그해 열 비율 조정"
            style={{ left: `calc(${cum}% + ${px.toFixed(1)}px)` }}
            onPointerDown={startResize(idx)}
          />
        );
      });
      return (
        <div className="kdj-columns">
          {editor.isEditable && (
            <div className="kdj-frame-bar kdj-columns-bar" contentEditable={false}>
              <span className="kdj-frame-label">{count}열</span>
              {count < 5 && (
                <button type="button" className="kdj-frame-btn" onClick={addColumn}>
                  + 열
                </button>
              )}
              {count > 2 && (
                <button type="button" className="kdj-frame-btn" onClick={removeLastColumn}>
                  − 열
                </button>
              )}
              <button type="button" className="kdj-frame-btn" onClick={equalize}>
                균등
              </button>
            </div>
          )}
          <div className="kdj-columns-wrap">
            <div className="kdj-columns-slot" ref={slotRef} />
            {editor.isEditable && handles}
          </div>
        </div>
      );
    },
  },
);

// 탭: 탭 바 전환 + 탭 제목 수정 + 탭 추가/삭제 + 활성 탭 내부 자식 블록 편집
export const TabSpec = createReactBlockSpec(
  {
    type: "tab",
    propSchema: { label: { default: "탭" } },
    content: "none",
    layoutOnly: true,
    placeable: "namedOnly",
    children: { allow: "blocks" },
  },
  {
    renderFrame: ({ block, editor, slotRef }) => {
      const rename = async () => {
        if (!editor.isEditable) return;
        const next = await showPrompt("탭 이름", block.props.label || "탭");
        if (next != null && next.trim()) {
          editor.updateBlock(block.id, { props: { label: next.trim() } });
        }
      };
      return (
        <div className="md-tab kdj-tab" data-tab-id={block.id}>
          <div className="kdj-tab-head" contentEditable={false}>
            <span className="kdj-tab-title">{block.props.label || "탭"}</span>
            {editor.isEditable && (
              <button type="button" className="kdj-frame-btn" onClick={rename}>
                이름 변경
              </button>
            )}
          </div>
          <div className="kdj-tab-slot" ref={slotRef} />
        </div>
      );
    },
  },
);

export const TabsSpec = createReactBlockSpec(
  {
    type: "tabs",
    propSchema: {},
    content: "none",
    layoutOnly: true,
    children: { allow: ["tab"], min: 1, dissolve: false },
  },
  {
    renderFrame: ({ block, editor, slotRef }) => {
      const wrapRef = useRef(null);
      const [activeIdx, setActiveIdx] = useState(0);
      const [tabsMeta, setTabsMeta] = useState(() =>
        (block.children || []).map((c, i) => ({ id: c.id, label: c.props?.label || `탭 ${i + 1}` })),
      );
      useEffect(() => {
        const refresh = () => {
          const fresh = editor.getBlock(block.id);
          if (!fresh?.children) return;
          setTabsMeta(fresh.children.map((c, i) => ({ id: c.id, label: c.props?.label || `탭 ${i + 1}` })));
        };
        refresh();
        const unsub = editor.onChange(refresh);
        return () => { if (typeof unsub === "function") unsub(); };
      }, [editor, block.id]);

      const safeIdx = Math.min(activeIdx, Math.max(0, tabsMeta.length - 1));
      useEffect(() => {
        const slot = wrapRef.current?.querySelector(".kdj-tabs-slot");
        if (!slot) return;
        const tabEls = [...slot.querySelectorAll(".kdj-tab")];
        tabEls.forEach((el, i) => {
          el.classList.toggle("is-active-tab", i === safeIdx);
        });
      }, [safeIdx, tabsMeta]);

      const addTab = () => {
        const fresh = editor.getBlock(block.id);
        if (!fresh) return;
        const nextIdx = fresh.children.length;
        editor.updateBlock(block.id, {
          children: [
            ...fresh.children,
            {
              type: "tab",
              props: { label: `탭 ${nextIdx + 1}` },
              children: [{ type: "paragraph", content: [] }],
            },
          ],
        });
        setActiveIdx(nextIdx);
      };
      const removeTab = () => {
        const fresh = editor.getBlock(block.id);
        if (!fresh || fresh.children.length <= 1) return;
        const next = fresh.children.filter((_, i) => i !== safeIdx);
        editor.updateBlock(block.id, { children: next });
        setActiveIdx(Math.max(0, safeIdx - 1));
      };

      return (
        <div className="kdj-tabs" ref={wrapRef}>
          <div className="kdj-tabs-bar" contentEditable={false}>
            <div className="kdj-tabs-buttons" role="tablist">
              {tabsMeta.map((t, i) => (
                <button
                  key={t.id || i}
                  type="button"
                  role="tab"
                  aria-selected={i === safeIdx}
                  className={`kdj-tab-btn ${i === safeIdx ? "active" : ""}`}
                  onClick={() => setActiveIdx(i)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {editor.isEditable && (
              <div className="kdj-tabs-actions">
                <button type="button" className="kdj-frame-btn" onClick={addTab}>
                  + 탭
                </button>
                {tabsMeta.length > 1 && (
                  <button type="button" className="kdj-frame-btn" onClick={removeTab}>
                    삭제
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="kdj-tabs-slot" ref={slotRef} />
        </div>
      );
    },
  },
);

// 동기화 블록: 내부 자식 편집 시 settings.sync_blocks로 디바운스 저장
export function createSyncBlockSpec(callbacks) {
  return createReactBlockSpec(
    {
      type: "syncBlock",
      propSchema: { syncId: { default: "" } },
      content: "none",
      layoutOnly: true,
    },
    {
      renderFrame: ({ block, editor, slotRef }) => {
        const timerRef = useRef(null);
        const syncId = block.props.syncId || "";
        useEffect(() => {
          if (!syncId || !editor.isEditable) return undefined;
          const unsub = editor.onChange(() => {
            if (!callbacks.saveSyncBlock) return;
            clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => {
              const fresh = editor.getBlock(block.id);
              if (!fresh) return;
              const innerMd = (fresh.children || []).map(serializeSingleBlock).filter(Boolean).join("\n\n");
              callbacks.saveSyncBlock(syncId, innerMd).catch(() => {});
            }, 800);
          });
          return () => {
            clearTimeout(timerRef.current);
            if (typeof unsub === "function") unsub();
          };
        }, [editor, block.id, syncId]);
        return (
          <div className="md-sync kdj-sync" data-sync-id={syncId}>
            <div className="md-sync-label kdj-frame-bar" contentEditable={false}>
              <span>↻ 동기화 블록</span>
              {syncId && <span className="md-sync-id">{syncId}</span>}
            </div>
            <div className="md-sync-body kdj-sync-slot" ref={slotRef} />
          </div>
        );
      },
    },
  );
}

// 템플릿 버튼: 버튼 클릭 시 자식 블록 복제본을 바로 아래에 삽입
export function createTemplateButtonSpec(callbacks) {
  return createReactBlockSpec(
    {
      type: "templateButton",
      propSchema: { label: { default: "템플릿" } },
      content: "none",
      layoutOnly: true,
    },
    {
      renderFrame: ({ block, editor, slotRef }) => {
        const label = block.props.label || "템플릿";
        const cloneChildren = (list) =>
          (list || []).map((b) => ({
            type: b.type,
            props: { ...(b.props || {}) },
            ...(b.content !== undefined ? { content: structuredClone(b.content) } : {}),
            children: cloneChildren(b.children),
          }));
        const insertTemplate = () => {
          if (!editor.isEditable) return;
          const fresh = editor.getBlock(block.id);
          if (!fresh?.children?.length) return;
          if (callbacks.onTemplateInsert) {
            const innerMd = fresh.children.map(serializeSingleBlock).filter(Boolean).join("\n\n");
            callbacks.onTemplateInsert(innerMd, label);
            return;
          }
          editor.insertBlocks(cloneChildren(fresh.children), block.id, "after");
        };
        const rename = async () => {
          const next = await showPrompt("템플릿 버튼 이름", label);
          if (next != null && next.trim()) {
            editor.updateBlock(block.id, { props: { label: next.trim() } });
          }
        };
        return (
          <div className="md-template-edit kdj-template">
            <div className="md-template-bar kdj-frame-bar" contentEditable={false}>
              <button type="button" className="btn md-template-btn" onClick={insertTemplate}>
                {label}
              </button>
              {editor.isEditable && (
                <>
                  <button type="button" className="btn btn-sm kdj-frame-btn" onClick={rename}>
                    이름 변경
                  </button>
                  <span className="stat-sub">아래 내용이 템플릿으로 복사됩니다</span>
                </>
              )}
            </div>
            <div className="md-template-body kdj-template-slot" ref={slotRef} />
          </div>
        );
      },
    },
  );
}

// ---------- 리프 커스텀 블록 (미리보기 + 인라인 편집) ----------
export const MathBlockSpec = createReactBlockSpec(
  {
    type: "math",
    propSchema: { tex: { default: "E = mc^2" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const tex = block.props.tex || "";
      const [editing, setEditing] = useState(false);
      const [draft, setDraft] = useState(tex);
      const ref = useRef(null);
      useEffect(() => { setDraft(tex); }, [tex]);
      useEffect(() => {
        if (editing || !ref.current) return;
        ref.current.textContent = tex;
        ref.current.dataset.tex = tex;
        hydrateMath(ref.current.parentElement || ref.current).catch(() => {});
      }, [tex, editing]);
      return (
        <div className="kdj-leaf-block kdj-math" contentEditable={false}>
          {editing ? (
            <div className="kdj-source-editor">
              <textarea
                className="md-editor kdj-source-ta"
                value={draft}
                spellCheck={false}
                placeholder="LaTeX 수식 입력 (예: E = mc^2)"
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="kdj-leaf-bar">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    editor.updateBlock(block.id, { props: { tex: draft.trim() } });
                    setEditing(false);
                  }}
                >
                  적용
                </button>
                <button type="button" className="btn btn-sm" onClick={() => { setDraft(tex); setEditing(false); }}>
                  취소
                </button>
              </div>
            </div>
          ) : (
            <div
              className="kdj-math-preview"
              onClick={() => editor.isEditable && setEditing(true)}
              title={editor.isEditable ? "클릭해 수식 편집" : undefined}
            >
              <div ref={ref} className="md-math" data-tex={tex}>{tex}</div>
              {editor.isEditable && (
                <button type="button" className="kdj-leaf-edit-btn" onClick={() => setEditing(true)}>
                  수식 편집
                </button>
              )}
            </div>
          )}
        </div>
      );
    },
  },
);

export const MermaidBlockSpec = createReactBlockSpec(
  {
    type: "mermaid",
    propSchema: { code: { default: "flowchart TD\n  A[시작] --> B[끝]" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const code = block.props.code || "";
      const [editing, setEditing] = useState(false);
      const [draft, setDraft] = useState(code);
      const ref = useRef(null);
      useEffect(() => { setDraft(code); }, [code]);
      useEffect(() => {
        if (editing || !ref.current) return;
        ref.current.innerHTML = "";
        ref.current.dataset.source = code;
        delete ref.current.dataset.rendered;
        hydrateMermaid(ref.current.parentElement || ref.current).catch(() => {});
      }, [code, editing]);
      return (
        <div className="kdj-leaf-block kdj-mermaid" contentEditable={false}>
          {editing ? (
            <div className="kdj-source-editor">
              <textarea
                className="md-editor kdj-source-ta"
                rows={6}
                value={draft}
                spellCheck={false}
                placeholder="Mermaid 코드 입력"
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="kdj-leaf-bar">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    editor.updateBlock(block.id, { props: { code: draft } });
                    setEditing(false);
                  }}
                >
                  적용
                </button>
                <button type="button" className="btn btn-sm" onClick={() => { setDraft(code); setEditing(false); }}>
                  취소
                </button>
              </div>
            </div>
          ) : (
            <div className="kdj-mermaid-preview">
              <div ref={ref} className="md-mermaid" data-source={code}>{code}</div>
              {editor.isEditable && (
                <button type="button" className="kdj-leaf-edit-btn" onClick={() => setEditing(true)}>
                  다이어그램 편집
                </button>
              )}
            </div>
          )}
        </div>
      );
    },
  },
);

export const BookmarkBlockSpec = createReactBlockSpec(
  {
    type: "bookmark",
    propSchema: { url: { default: "" }, title: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const url = block.props.url || "";
      const title = block.props.title || url;
      const safe = /^https?:\/\//i.test(url);
      const edit = async () => {
        const nextUrl = await showPrompt("북마크 URL", url || "https://");
        if (!nextUrl || !/^https?:\/\//i.test(nextUrl.trim())) return;
        const nextTitle = (await showPrompt("제목 (비우면 URL)", title)) || nextUrl.trim();
        editor.updateBlock(block.id, { props: { url: nextUrl.trim(), title: nextTitle.trim() } });
      };
      return (
        <div className="kdj-leaf-block kdj-bookmark" contentEditable={false}>
          {safe ? (
            <a className="md-bookmark" href={url} target="_blank" rel="noopener noreferrer">
              <span className="md-bookmark-title">{title}</span>
              <span className="md-bookmark-url">{url}</span>
            </a>
          ) : (
            <div className="md-bookmark kdj-empty-leaf">유효한 북마크 URL을 입력하세요</div>
          )}
          {editor.isEditable && (
            <button type="button" className="kdj-leaf-edit-btn" onClick={edit}>
              북마크 편집
            </button>
          )}
        </div>
      );
    },
  },
);

export const EmbedBlockSpec = createReactBlockSpec(
  {
    type: "embed",
    propSchema: { url: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const url = block.props.url || "";
      const src = embedSrc(url);
      const edit = async () => {
        const nextUrl = await showPrompt(`임베드 URL (${EMBED_PROVIDERS.join("·")})`, url || "https://");
        if (!nextUrl || !/^https?:\/\//i.test(nextUrl.trim())) return;
        editor.updateBlock(block.id, { props: { url: nextUrl.trim() } });
      };
      return (
        <div className="kdj-leaf-block kdj-embed" contentEditable={false}>
          {src ? (
            <div className="md-embed">
              <iframe src={src} title="임베드" loading="lazy" allowFullScreen sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
            </div>
          ) : /^https?:\/\//i.test(url) ? (
            <a className="md-bookmark" href={url} target="_blank" rel="noopener noreferrer">
              <span className="md-bookmark-title">{url}</span>
              <span className="md-bookmark-url">임베드 미지원 URL · 북마크로 표시</span>
            </a>
          ) : (
            <div className="kdj-empty-leaf">임베드 URL을 입력하세요</div>
          )}
          {editor.isEditable && (
            <button type="button" className="kdj-leaf-edit-btn" onClick={edit}>
              임베드 URL 편집
            </button>
          )}
        </div>
      );
    },
  },
);

export const PdfBlockSpec = createReactBlockSpec(
  {
    type: "pdf",
    propSchema: { src: { default: "" }, title: { default: "PDF" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const src = block.props.src || "";
      const title = block.props.title || "PDF";
      const safe = /^(\/api\/files\/\d+|https?:\/\/)/i.test(src);
      const rename = async () => {
        const next = await showPrompt("PDF 제목", title);
        if (next != null && next.trim()) {
          editor.updateBlock(block.id, { props: { title: next.trim() } });
        }
      };
      return (
        <div className="kdj-leaf-block kdj-pdf" contentEditable={false}>
          <div className="md-pdf-head">
            <span>📄 {title}</span>
            <span className="kdj-pdf-actions">
              {safe && <a href={src} target="_blank" rel="noopener noreferrer">새 창</a>}
              {editor.isEditable && (
                <button type="button" className="kdj-frame-btn" onClick={rename}>제목 변경</button>
              )}
            </span>
          </div>
          {safe ? (
            <iframe src={src} title={title} loading="lazy" className="md-pdf-frame" />
          ) : (
            <div className="kdj-empty-leaf">PDF 파일 경로가 올바르지 않습니다</div>
          )}
        </div>
      );
    },
  },
);

export const TocBlockSpec = createReactBlockSpec(
  {
    type: "toc",
    propSchema: {},
    content: "none",
  },
  {
    render: ({ editor }) => {
      const [heads, setHeads] = useState([]);
      useEffect(() => {
        const collect = () => {
          const out = [];
          const walk = (list) => {
            for (const b of list || []) {
              if (b.type === "heading") {
                const lv = Math.min(3, Math.max(1, Number(b.props?.level) || 1));
                const text = Array.isArray(b.content)
                  ? b.content.map((c) => c.type === "link" ? (c.content || []).map((x) => x.text || "").join("") : (c.text || "")).join("")
                  : "";
                if (text.trim()) out.push({ id: b.id, lv, text: text.trim() });
              }
              if (b.children?.length) walk(b.children);
            }
          };
          walk(editor.document);
          setHeads(out);
        };
        collect();
        const unsub = editor.onChange(collect);
        return () => { if (typeof unsub === "function") unsub(); };
      }, [editor]);
      return (
        <nav className="md-toc kdj-toc" contentEditable={false} aria-label="목차">
          {heads.length ? heads.map((h) => (
            <div key={h.id} className={`md-toc-item md-toc-h${h.lv}`}>
              {h.text}
            </div>
          )) : (
            <div className="md-toc-item muted">제목이 없습니다</div>
          )}
        </nav>
      );
    },
  },
);

// 레거시/알 수 없는 HTML 블록용 폴백 (인라인 원문 편집 지원)
export const KdjRawBlockSpec = createReactBlockSpec(
  {
    type: "kdjRaw",
    propSchema: { raw: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const raw = block.props.raw || "";
      const [editing, setEditing] = useState(false);
      const [draft, setDraft] = useState(raw);
      useEffect(() => { setDraft(raw); }, [raw]);
      return (
        <div className="kdj-leaf-block kdj-raw" contentEditable={false}>
          {editing ? (
            <div className="kdj-source-editor">
              <textarea
                className="md-editor kdj-source-ta"
                rows={6}
                value={draft}
                spellCheck={false}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="kdj-leaf-bar">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    editor.updateBlock(block.id, { props: { raw: draft } });
                    setEditing(false);
                  }}
                >
                  적용
                </button>
                <button type="button" className="btn btn-sm" onClick={() => { setDraft(raw); setEditing(false); }}>
                  취소
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="blk-raw md-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(raw) }} />
              {editor.isEditable && (
                <div className="blk-raw-bar">
                  <span className="badge tag-gray">복잡한 블록</span>
                  <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
                    원문 편집
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      );
    },
  },
);

// ---------- 스키마 빌더 ----------
export function buildKdjSchema(callbacks) {
  return BlockNoteSchema.create({
    blockSpecs: {
      ...defaultBlockSpecs,
      heading: createHeadingBlockSpec({ levels: [1, 2, 3, 4, 5, 6], allowToggleHeadings: true }),
      callout: CalloutSpec(),
      columns: ColumnsSpec(),
      column: ColumnSpec(),
      tabs: TabsSpec(),
      tab: TabSpec(),
      syncBlock: createSyncBlockSpec(callbacks)(),
      templateButton: createTemplateButtonSpec(callbacks)(),
      math: MathBlockSpec(),
      mermaid: MermaidBlockSpec(),
      bookmark: BookmarkBlockSpec(),
      embed: EmbedBlockSpec(),
      pdf: PdfBlockSpec(),
      toc: TocBlockSpec(),
      kdjRaw: KdjRawBlockSpec(),
    },
    inlineContentSpecs: {
      ...defaultInlineContentSpecs,
      dateMention: DateMentionSpec,
      inlineMath: InlineMathSpec,
    },
  });
}
