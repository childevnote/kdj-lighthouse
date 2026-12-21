// BlockNote 편집기 래퍼 — 기존 createBlockEditor와 같은 인터페이스.
// 번들(React+BlockNote)은 노트 상세 진입 시에만 지연 로딩하고,
// 로딩 실패 시 기존 편집기(editor.js)로 폴백한다 (롤백 경로 유지).
import { createBlockEditor as createLegacyEditor } from "./editor.js";
import { uploadMediaFile } from "./media-upload.js";

let bundlePromise = null;
function loadBundle() {
  if (window.KDJBlockNote) return Promise.resolve();
  if (!bundlePromise) {
    bundlePromise = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "/vendor/blocknote.css";
      document.head.appendChild(css);
      const s = document.createElement("script");
      s.src = "/vendor/blocknote.js";
      s.onload = () => (window.KDJBlockNote ? resolve() : reject(new Error("bundle missing")));
      s.onerror = () => reject(new Error("bundle load failed"));
      document.head.appendChild(s);
    });
  }
  return bundlePromise;
}

async function uploadFile(file) {
  const lines = await uploadMediaFile(file);
  const m = lines.join("\n").match(/\/api\/files\/\d+/);
  if (!m) throw new Error("업로드 결과를 찾지 못했어");
  return m[0];
}

export function createBlockEditor(container, initialBody, opts = {}) {
  let body = String(initialBody || "");
  let inner = null;
  let destroyed = false;
  container.classList.add("blocknote-host");
  container.innerHTML = '<div class="bn-loading">편집기 불러오는 중…</div>';

  loadBundle().then(() => {
    if (destroyed) return;
    container.innerHTML = "";
    inner = window.KDJBlockNote.mount(container, {
      body,
      onChange: () => { body = inner.getBody(); opts.onChange && opts.onChange(); },
      uploadFile,
    });
  }).catch(() => {
    if (destroyed) return;
    container.classList.remove("blocknote-host");
    inner = createLegacyEditor(container, body, opts);
  });

  return {
    getBody: () => (inner ? inner.getBody() : body),
    setBody: (md) => { body = String(md || ""); if (inner) inner.setBody(body); },
    destroy: () => { destroyed = true; if (inner?.destroy) inner.destroy(); },
  };
}
