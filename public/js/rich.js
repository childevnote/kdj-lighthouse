// KaTeX · Mermaid · 임베드 · 동기화/템플릿 블록 하이드레이션
// 라이브러리는 해당 블록이 있을 때만 자체 호스팅 파일에서 지연 로딩한다.
import { esc } from "./core.js";

const enc = encodeURIComponent;

// 허용 목록 기반 임베드 변환. 임의 URL iframe은 허용하지 않고 북마크 카드로 떨어진다.
export function embedSrc(rawUrl, parentHost = "") {
  let u;
  try { u = new URL(String(rawUrl || "")); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const path = u.pathname;
  const seg = path.split("/").filter(Boolean);

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    const id = host === "youtu.be" ? seg[0]
      : u.searchParams.get("v") || (["shorts", "embed", "live"].includes(seg[0]) ? seg[1] : null);
    return id && /^[\w-]{6,}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = seg.find((s) => /^\d+$/.test(s));
    return id ? `https://player.vimeo.com/video/${id}` : null;
  }
  if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    const id = (path.match(/\/status\/(\d+)/) || [])[1];
    return id ? `https://platform.twitter.com/embed/Tweet.html?id=${id}` : null;
  }
  if (host === "instagram.com") {
    const m = path.match(/^\/(p|reel|tv)\/([\w-]+)/);
    return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed/` : null;
  }
  if (host === "google.com" || host === "maps.google.com" || host === "goo.gl") {
    if (path.startsWith("/maps")) {
      const q = u.searchParams.get("q") || u.searchParams.get("query")
        || decodeURIComponent(path.replace(/^\/maps\/(place|search)\//, "").split("/")[0] || "");
      return q ? `https://www.google.com/maps?q=${enc(q)}&output=embed` : "https://www.google.com/maps?output=embed";
    }
    const doc = path.match(/^\/(document|spreadsheets|presentation|forms)\/d\/([\w-]+)/);
    if (doc) return `https://docs.google.com/${doc[1]}/d/${doc[2]}/preview`;
    const drive = path.match(/^\/drive\/folders\/([\w-]+)/) || path.match(/^\/file\/d\/([\w-]+)/);
    if (drive) return `https://drive.google.com/file/d/${drive[1]}/preview`;
  }
  if (host === "docs.google.com") {
    const doc = path.match(/^\/(document|spreadsheets|presentation|forms)\/d\/([\w-]+)/);
    return doc ? `https://docs.google.com/${doc[1]}/d/${doc[2]}/preview` : null;
  }
  if (host === "drive.google.com") {
    const id = (path.match(/\/file\/d\/([\w-]+)/) || [])[1] || u.searchParams.get("id");
    return id ? `https://drive.google.com/file/d/${id}/preview` : null;
  }
  if (host === "figma.com") {
    return /^\/(file|design|proto|board|slides)\//.test(path)
      ? `https://www.figma.com/embed?embed_host=share&url=${enc(u.href)}` : null;
  }
  if (host === "codepen.io") {
    const m = path.match(/^\/([^/]+)\/(?:pen|details|full)\/([\w-]+)/);
    return m ? `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result` : null;
  }
  if (host === "open.spotify.com") {
    const m = path.match(/^\/(track|album|playlist|episode|show|artist)\/([\w]+)/);
    return m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null;
  }
  if (host === "soundcloud.com") {
    return seg.length >= 2
      ? `https://w.soundcloud.com/player/?url=${enc(u.href)}&color=%23111111&auto_play=false&hide_related=true&show_comments=false`
      : null;
  }
  if (host === "loom.com") {
    const id = (path.match(/^\/(?:share|embed)\/([\w-]+)/) || [])[1];
    return id ? `https://www.loom.com/embed/${id}` : null;
  }
  if (host === "twitch.tv" || host === "player.twitch.tv" || host === "clips.twitch.tv") {
    const parent = parentHost || (typeof location !== "undefined" ? location.hostname : "");
    if (!parent) return null;
    const video = (path.match(/^\/videos\/(\d+)/) || [])[1] || u.searchParams.get("video");
    const clip = host === "clips.twitch.tv" ? seg[0] : u.searchParams.get("clip");
    if (video) return `https://player.twitch.tv/?video=${video}&parent=${enc(parent)}&autoplay=false`;
    if (clip) return `https://clips.twitch.tv/embed?clip=${enc(clip)}&parent=${enc(parent)}&autoplay=false`;
    const channel = u.searchParams.get("channel") || (seg.length === 1 ? seg[0] : null);
    return channel ? `https://player.twitch.tv/?channel=${enc(channel)}&parent=${enc(parent)}&autoplay=false` : null;
  }
  if (host === "tiktok.com") {
    const id = (path.match(/\/video\/(\d+)/) || [])[1];
    return id ? `https://www.tiktok.com/embed/v2/${id}` : null;
  }
  if (host === "facebook.com" || host === "fb.watch") {
    return `https://www.facebook.com/plugins/video.php?href=${enc(u.href)}&show_text=false`;
  }
  if (host === "codesandbox.io") {
    const id = seg[seg.length - 1];
    return id ? `https://codesandbox.io/embed/${enc(id)}?fontsize=14&hidenavigation=1&theme=dark` : null;
  }
  if (host === "stackblitz.com") {
    return path.startsWith("/edit/") ? `${u.origin}${path}?embed=1&file=index.html` : null;
  }
  if (host === "music.apple.com") {
    return `https://embed.music.apple.com${path}${u.search}`;
  }
  if (host === "deezer.com" || host === "www.deezer.com") {
    const m = path.match(/\/(track|album|playlist)\/(\d+)/);
    return m ? `https://widget.deezer.com/widget/dark/${m[1]}/${m[2]}` : null;
  }
  if (host === "mixcloud.com") {
    return `https://www.mixcloud.com/widget/iframe/?feed=${enc(path)}`;
  }
  if (host === "airtable.com") {
    return path.startsWith("/embed/") || path.startsWith("/shr")
      ? `https://airtable.com/embed/${seg[seg.length - 1]}` : null;
  }
  if (host === "miro.com") {
    const id = (path.match(/\/app\/board\/([\w=-]+)/) || [])[1];
    return id ? `https://miro.com/app/live-embed/${id}/` : null;
  }
  if (host === "canva.com") {
    return /\/design\//.test(path) ? `${u.origin}${path.replace(/\/(edit|view).*$/, "/view")}?embed` : null;
  }
  if (host === "reddit.com" || host === "old.reddit.com") {
    return path.includes("/comments/") ? `https://www.redditmedia.com${path}?ref_source=embed&ref=share&embed=true` : null;
  }
  if (host === "observablehq.com") {
    return seg.length ? `https://observablehq.com/embed/${seg.join("/")}?cells=*` : null;
  }
  if (host === "gist.github.com") return null; // 스크립트 임베드라 북마크 카드로
  return null;
}

export const EMBED_PROVIDERS = [
  "YouTube", "Vimeo", "X(트윗)", "Instagram", "Google 지도", "Google 문서/시트/슬라이드/폼/Drive",
  "Figma", "CodePen", "CodeSandbox", "StackBlitz", "Spotify", "SoundCloud", "Loom", "Twitch",
  "TikTok", "Facebook 동영상", "Apple Music", "Deezer", "Mixcloud", "Airtable", "Miro", "Canva",
  "Reddit", "Observable",
];

const libPromises = {};
function loadScript(src, globalName) {
  if (typeof window === "undefined") return Promise.reject(new Error("browser only"));
  if (window[globalName]) return Promise.resolve(window[globalName]);
  libPromises[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => window[globalName] ? resolve(window[globalName]) : reject(new Error(src));
    s.onerror = () => reject(new Error(src));
    document.head.appendChild(s);
  });
  libPromises[src].catch(() => { delete libPromises[src]; }); // 실패 캐시 제거(재시도 가능)
  return libPromises[src];
}
function loadCss(href) {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = href;
  document.head.appendChild(l);
}

export async function hydrateMath(root) {
  const nodes = [...root.querySelectorAll(".md-math[data-tex], .md-math-inline[data-tex]")]
    .filter((n) => !n.dataset.katexDone);
  if (!nodes.length) return;
  loadCss("/vendor/katex.css");
  try {
    const katex = await loadScript("/vendor/katex.min.js", "katex");
    for (const n of nodes) {
      try {
        katex.render(n.dataset.tex || n.textContent, n, {
          displayMode: n.classList.contains("md-math"),
          throwOnError: false,
          strict: false,
          trust: false,
        });
        n.dataset.katexDone = "1";
      } catch { /* 원문 유지 */ }
    }
  } catch { /* 오프라인 등: 원문 표시 유지 */ }
}

let mermaidSeq = 0;
export async function hydrateMermaid(root) {
  const nodes = [...root.querySelectorAll(".md-mermaid[data-source]")]
    .filter((n) => !n.dataset.mermaidDone);
  if (!nodes.length) return;
  try {
    const mermaid = await loadScript("/vendor/mermaid.min.js", "mermaid");
    const dark = document.documentElement.classList.contains("dark");
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
    for (const n of nodes) {
      try {
        const { svg } = await mermaid.render(`kdj-mermaid-${++mermaidSeq}`, n.dataset.source);
        n.innerHTML = svg;
        n.dataset.mermaidDone = "1";
      } catch (e) {
        n.innerHTML = `<div class="md-mermaid-error">다이어그램 문법 오류</div><pre class="md-code"><code>${esc(n.dataset.source)}</code></pre>`;
        n.dataset.mermaidDone = "1";
      }
    }
  } catch { /* 원문 코드 유지 */ }
}

// 블록 앵커: 본문 텍스트 해시 + 같은 텍스트 순번. 편집기/읽기 화면 공통.
export function blockAnchorId(text, occurrence = 0) {
  const norm = String(text || "").replace(/\s+/g, " ").trim().slice(0, 300);
  let h = 5381;
  for (let i = 0; i < norm.length; i++) h = ((h << 5) + h + norm.charCodeAt(i)) >>> 0;
  return `block-${h.toString(36)}${occurrence ? "-" + occurrence : ""}`;
}

export function assignBlockAnchors(root) {
  const seen = new Map();
  const selector = ":scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6,"
    + " :scope > ul, :scope > ol, :scope > blockquote, :scope > pre, :scope > hr, :scope > details,"
    + " :scope > .md-callout, :scope > .md-columns, :scope > .table-wrap, :scope > .md-math,"
    + " :scope > .md-embed, :scope > .md-bookmark, :scope > .md-toc, :scope > figure, :scope > .md-pdf,"
    + " :scope > .md-sync, :scope > .md-template, :scope > video, :scope > img";
  root.querySelectorAll(".md-body").forEach((body) => {
    body.querySelectorAll(selector).forEach((el) => {
      if (el.id) return;
      const base = blockAnchorId(el.textContent || el.tagName);
      const n = seen.get(base) || 0;
      seen.set(base, n + 1);
      el.id = blockAnchorId(el.textContent || el.tagName, n);
      el.dataset.blockAnchor = el.id;
    });
  });
}

export function scrollToBlockAnchor(root = document) {
  const m = location.hash.match(/block=([\w-]+)/);
  if (!m) return false;
  const el = root.querySelector(`#${CSS.escape(m[1])}`);
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("blk-anchor-flash");
  setTimeout(() => el.classList.remove("blk-anchor-flash"), 1800);
  return true;
}

// 동기화 블록: settings.sync_blocks[id]가 정본. 읽기 화면에서 최신 내용으로 교체.
export async function hydrateSyncBlocks(root, loadSyncBlocks, renderMarkdown) {
  const nodes = [...root.querySelectorAll(".md-sync[data-sync-id]")];
  if (!nodes.length || !loadSyncBlocks || !renderMarkdown) return;
  try {
    const all = await loadSyncBlocks();
    for (const n of nodes) {
      const content = all?.[n.dataset.syncId];
      if (typeof content === "string" && content.trim()) {
        n.querySelector(".md-sync-body").innerHTML = renderMarkdown(content);
      }
    }
    await hydrateRich(root, { renderMarkdown });
  } catch { /* 로컬 복사본 유지 */ }
}

export function bindTemplateButtons(root, onTemplate) {
  root.querySelectorAll(".md-template-btn:not([data-bound])").forEach((btn) => {
    btn.dataset.bound = "1";
    btn.addEventListener("click", async () => {
      const wrap = btn.closest(".md-template");
      const content = wrap?.dataset.templateContent || "";
      if (onTemplate) await onTemplate(content, wrap?.dataset.templateLabel || "템플릿");
      else {
        await navigator.clipboard?.writeText(content);
        btn.textContent = "복사됨";
        setTimeout(() => { btn.textContent = wrap?.dataset.templateLabel || "템플릿"; }, 1200);
      }
    });
  });
}

export async function hydrateRich(root, opts = {}) {
  if (!root) return;
  assignBlockAnchors(root);
  bindTemplateButtons(root, opts.onTemplate);
  await Promise.allSettled([hydrateMath(root), hydrateMermaid(root)]);
  if (opts.loadSyncBlocks && opts.renderMarkdown && !root.dataset.syncHydrating) {
    root.dataset.syncHydrating = "1";
    try { await hydrateSyncBlocks(root, opts.loadSyncBlocks, opts.renderMarkdown); }
    finally { delete root.dataset.syncHydrating; }
  }
}
