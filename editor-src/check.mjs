import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = process.env.HOME + "/workspace";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split("?")[0]));
  fs.readFile(p, (e, d) => {
    if (e) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": mime[path.extname(p)] || "application/octet-stream" });
    res.end(d);
  });
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
// 번들 경로는 사이트 루트 기준(/vendor/...)이라 하네스에서는 logkdj/public으로 매핑
const exe = process.env.HOME + "/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell";
const browser = await chromium.launch({ executablePath: exe });

async function run(name, viewport, isMobile = false) {
  const ctx = await browser.newContext({ viewport, isMobile, hasTouch: isMobile });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") console.log(name, "console:", m.text().slice(0, 200)); });
  page.on("pageerror", (e) => console.log(name, "pageerror:", String(e).slice(0, 300)));
  await page.route("**/vendor/*", (route) => {
    const file = root + "/logkdj/public/vendor/" + route.request().url().split("/vendor/")[1];
    route.fulfill({ path: file, contentType: file.endsWith(".css") ? "text/css" : "text/javascript" });
  });
  await page.goto(`http://127.0.0.1:${port}/ui-check-20261221/harness-blocknote.html`);
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.waitForTimeout(800);
  const info = await page.evaluate(() => ({
    blocks: document.querySelectorAll(".bn-block").length,
    text: document.querySelector(".bn-editor")?.innerText.slice(0, 120),
    overflow: document.documentElement.scrollWidth > innerWidth,
    body: window.__editor.getBody().slice(0, 200),
  }));
  console.log(name, JSON.stringify(info));
  if (!isMobile) {
    // 다중 블록 드래그 선택: 첫 제목에서 마지막 문단까지
    const first = await page.locator(".bn-block").first().boundingBox();
    const last = await page.locator(".bn-block").last().boundingBox();
    await page.mouse.move(first.x + 10, first.y + 10);
    await page.mouse.down();
    await page.mouse.move(last.x + 120, last.y + 12, { steps: 20 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const sel = await page.evaluate(() => window.getSelection().toString());
    console.log(name, "selection len:", sel.length, JSON.stringify(sel.slice(0, 80)));
    await page.screenshot({ path: `${root}/ui-check-20261221/${name}-blocknote-select.png` });
    // 클릭으로 해제
    await page.mouse.click(first.x + 30, first.y + 12);
    await page.waitForTimeout(200);
    console.log(name, "after click sel len:", await page.evaluate(() => window.getSelection().toString().length));
    // 타이핑 → onChange + getBody 반영
    await page.keyboard.type("abc");
    await page.waitForTimeout(400);
    console.log(name, "changes:", await page.evaluate(() => window.__changes),
      "body has abc:", await page.evaluate(() => window.__editor.getBody().includes("abc")));
  } else {
    // 터치 스크롤 드래그 시 선택 생기는지
    await page.touchscreen.tap(200, 300);
    await page.evaluate(() => window.scrollTo(0, 200));
    await page.waitForTimeout(300);
    console.log(name, "sel after scroll:", await page.evaluate(() => window.getSelection().toString().length));
  }
  await page.screenshot({ path: `${root}/ui-check-20261221/${name}-blocknote.png` });
  await ctx.close();
}

await run("pc", { width: 1280, height: 900 });
await run("mid", { width: 900, height: 900 });
await run("mobile", { width: 390, height: 844 }, true);
await browser.close();
server.close();
