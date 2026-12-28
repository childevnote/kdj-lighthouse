// Unified esbuild pipeline for Backend Worker (public/_worker.js) and Frontend (public/assets/*)
import { build } from "esbuild";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const ASSETS_DIR = path.join(PUBLIC_DIR, "assets");

async function buildWorker() {
  const outfile = path.join(PUBLIC_DIR, "_worker.js");
  await build({
    entryPoints: [path.join(ROOT, "src", "worker", "index.js")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    minify: true,
    legalComments: "none",
    outfile,
    banner: { js: "// AUTO-GENERATED from src/worker — DO NOT EDIT" },
  });
  return statSync(outfile).size;
}

async function buildBlockNoteCss() {
  const bnCssSrc = path.join(ROOT, "node_modules", "@blocknote", "mantine", "src", "style.css");
  if (!existsSync(bnCssSrc)) return { cssPublicPath: "", cssBytes: 0 };
  const res = await build({
    entryPoints: { blocknote: bnCssSrc },
    outdir: ASSETS_DIR,
    bundle: true,
    minify: true,
    metafile: true,
    entryNames: "[name]-[hash]",
  });
  const out = Object.keys(res.metafile.outputs).find((p) =>
    path.basename(p).startsWith("blocknote-") && p.endsWith(".css"));
  if (!out) throw new Error("Failed to locate hashed BlockNote CSS bundle");
  const cssPublicPath = "/" + path.relative(PUBLIC_DIR, path.resolve(ROOT, out)).replace(/\\/g, "/");
  return { cssPublicPath, cssBytes: statSync(path.resolve(ROOT, out)).size };
}

async function buildFrontend() {
  rmSync(ASSETS_DIR, { recursive: true, force: true });
  mkdirSync(ASSETS_DIR, { recursive: true });

  // 0. Lazy-loaded BlockNote CSS bundle (fetched only when note detail opens)
  const bnCss = await buildBlockNoteCss();

  // 1. JS bundle with ESM code-splitting & content hashes
  const jsRes = await build({
    entryPoints: { app: path.join(PUBLIC_DIR, "app.js") },
    outdir: ASSETS_DIR,
    bundle: true,
    splitting: true,
    format: "esm",
    target: ["es2022"],
    minify: true,
    legalComments: "none",
    jsx: "automatic",
    define: {
      __BLOCKNOTE_CSS__: JSON.stringify(bnCss.cssPublicPath),
      "process.env.NODE_ENV": '"production"',
    },
    metafile: true,
    entryNames: "[name]-[hash]",
    chunkNames: "chunks/[name]-[hash]",
  });

  const jsEntryOut = Object.keys(jsRes.metafile.outputs).find((p) =>
    path.basename(p).startsWith("app-") && p.endsWith(".js"));
  if (!jsEntryOut) throw new Error("Failed to locate hashed app JS bundle");
  const jsPublicPath = "/" + path.relative(PUBLIC_DIR, path.resolve(ROOT, jsEntryOut)).replace(/\\/g, "/");

  // 2. CSS bundle (supports modular public/styles/index.css when present, else public/style.css)
  const modularCssEntry = path.join(PUBLIC_DIR, "styles", "index.css");
  const legacyCssEntry = path.join(PUBLIC_DIR, "style.css");
  const cssSource = existsSync(modularCssEntry) ? modularCssEntry : legacyCssEntry;

  if (existsSync(modularCssEntry)) {
    // Assemble unminified public/style.css in exact partial order (preserves formatting for dev/tests)
    const entryText = readFileSync(modularCssEntry, "utf8");
    const stylesDir = path.dirname(modularCssEntry);
    const parts = [];
    for (const line of entryText.split(/\r?\n/)) {
      const m = line.match(/^\s*@import\s+["']([^"']+)["']\s*;\s*$/);
      if (m) {
        parts.push(readFileSync(path.resolve(stylesDir, m[1]), "utf8").trimEnd());
      }
    }
    const header = "/* AUTO-GENERATED from public/styles/index.css — edit files in public/styles/ */\n";
    writeFileSync(legacyCssEntry, header + parts.join("\n\n") + "\n", "utf8");
  }

  const cssRes = await build({
    entryPoints: { style: cssSource },
    outdir: ASSETS_DIR,
    bundle: true,
    minify: true,
    metafile: true,
    entryNames: "[name]-[hash]",
  });

  const cssEntryOut = Object.keys(cssRes.metafile.outputs).find((p) =>
    path.basename(p).startsWith("style-") && p.endsWith(".css"));
  if (!cssEntryOut) throw new Error("Failed to locate hashed CSS bundle");
  const cssPublicPath = "/" + path.relative(PUBLIC_DIR, path.resolve(ROOT, cssEntryOut)).replace(/\\/g, "/");

  // 3. Rewrite public/index.html asset references to hashed immutable paths
  const indexPath = path.join(PUBLIC_DIR, "index.html");
  let html = readFileSync(indexPath, "utf8");
  const nextHtml = html
    .replace(
      /<link rel="stylesheet" href="(?:\/style\.css|\/assets\/style-[^"]+\.css)">/,
      `<link rel="stylesheet" href="${cssPublicPath}">`,
    )
    .replace(
      /<script type="module" src="(?:\/app\.js|\/assets\/app-[^"]+\.js)"><\/script>/,
      `<script type="module" src="${jsPublicPath}"></script>`,
    );
  if (!nextHtml.includes(cssPublicPath) || !nextHtml.includes(jsPublicPath)) {
    throw new Error("Failed to inject hashed asset paths into public/index.html");
  }
  if (nextHtml !== html) writeFileSync(indexPath, nextHtml, "utf8");

  return {
    jsPublicPath,
    jsBytes: statSync(path.resolve(ROOT, jsEntryOut)).size,
    cssPublicPath,
    cssBytes: statSync(path.resolve(ROOT, cssEntryOut)).size,
    bnCssBytes: bnCss.cssBytes,
    chunkCount: Object.keys(jsRes.metafile.outputs).filter((p) => p.endsWith(".js")).length,
  };
}

const t0 = Date.now();
const [workerBytes, fe] = await Promise.all([buildWorker(), buildFrontend()]);
const ms = Date.now() - t0;
console.log(
  `[build] ${ms}ms | _worker.js ${(workerBytes / 1024).toFixed(1)}KB | `
  + `${fe.jsPublicPath} ${(fe.jsBytes / 1024).toFixed(1)}KB (${fe.chunkCount} JS chunks) | `
  + `${fe.cssPublicPath} ${(fe.cssBytes / 1024).toFixed(1)}KB`
  + (fe.bnCssBytes ? ` | blocknote.css ${(fe.bnCssBytes / 1024).toFixed(1)}KB` : ""),
);
