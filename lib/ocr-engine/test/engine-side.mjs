// Reads every dummy document with the ON-DEVICE engine in headless Chromium,
// through both ways the apps load it:
//   web:    a page on the web app's site with the engine in a hidden iframe;
//   mobile: the engine page itself in a phone-sized view, talking through a
//           stand-in for React Native WebView's bridge (window.ReactNativeWebView).
//   node engine-side.mjs <fixtures folder> <built engine folder (public/ocr)>
import { createServer } from "node:http";
import { readFileSync, writeFileSync, statSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
// Playwright is pre-installed globally (found through NODE_PATH by require).
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const [dir, engineDir] = process.argv.slice(2);
const truth = JSON.parse(readFileSync(path.join(dir, "truth.json"), "utf8"));
const types = { ".html": "text/html", ".js": "text/javascript", ".gz": "application/gzip", ".txt": "text/plain" };
let bytesServed = 0;
const requests = [];
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  requests.push(url.pathname);
  if (url.pathname === "/host.html") {
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(`<!doctype html><iframe id="ocr" src="/ocr/engine.html" style="display:none"></iframe>`);
  }
  if (!url.pathname.startsWith("/ocr/")) { res.writeHead(404); return res.end(); }
  const file = path.join(engineDir, path.normalize(url.pathname.slice(5)).replace(/^(\.\.[/\\])+/, ""));
  try {
    const body = readFileSync(file);
    bytesServed += body.length;
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "max-age=3600" });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const results = { web: {}, mobile: {} };
const external = [];

async function runAll(mode, page, send) {
  for (const [file, t] of Object.entries(truth)) {
    const base64 = readFileSync(path.join(dir, file)).toString("base64");
    const started = Date.now();
    const reply = await send(page, { lecova: "ocr", id: file, op: t.op, base64, filename: file, kind: t.kind ?? "bank_statement" });
    results[mode][file] = { ...reply, ms: Date.now() - started };
    process.stdout.write(reply.ok ? "." : "x");
  }
}

// ---- web: iframe on the same site
{
  const ctx = await browser.newContext();
  // Listen before the page loads, so the engine's "ready" message is not missed.
  await ctx.addInitScript(() => {
    if (window !== window.top) return;
    window.__replies = {};
    addEventListener("message", (e) => { try { const m = JSON.parse(e.data); if (m.lecova === "ocr") window.__replies[m.id] = m; } catch {} });
  });
  const page = await ctx.newPage();
  page.on("request", (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) external.push(r.url()); });
  await page.goto(`${origin}/host.html`);
  await page.waitForFunction(() => window.__replies.ready, null, { timeout: 30_000 });
  const loadStart = Date.now();
  await page.evaluate(() => new Promise((resolve) => {
    document.getElementById("ocr").contentWindow.postMessage(JSON.stringify({ lecova: "ocr", id: "warm", op: "warmup" }), location.origin);
    const t = setInterval(() => { if (window.__replies.warm) { clearInterval(t); resolve(); } }, 50);
    setTimeout(() => { clearInterval(t); resolve(); }, 120_000);
  }));
  results.webWarmupMs = Date.now() - loadStart;
  await runAll("web", page, (p, msg) => p.evaluate((m) => new Promise((resolve) => {
    document.getElementById("ocr").contentWindow.postMessage(JSON.stringify(m), location.origin);
    const t = setInterval(() => { if (window.__replies[m.id]) { clearInterval(t); resolve(window.__replies[m.id]); } }, 50);
    setTimeout(() => { clearInterval(t); resolve({ ok: false, error: { code: "no_reply" } }); }, 180_000);
  }), msg));
  await ctx.close();
}

// ---- mobile: engine page with a React Native WebView bridge stand-in, phone viewport
{
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  await ctx.addInitScript(() => {
    window.__replies = {};
    window.ReactNativeWebView = { postMessage: (s) => { const m = JSON.parse(s); window.__replies[m.id] = m; } };
  });
  const page = await ctx.newPage();
  page.on("request", (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) external.push(r.url()); });
  await page.goto(`${origin}/ocr/engine.html`);
  await page.waitForFunction(() => window.__replies.ready);
  let n = 0;
  await runAll("mobile", page, (p, msg) => p.evaluate(([m, android]) => new Promise((resolve) => {
    // Android delivers WebView messages on document, iOS on window: use both.
    (android ? document : window).dispatchEvent(new MessageEvent("message", { data: JSON.stringify(m) }));
    const t = setInterval(() => { if (window.__replies[m.id]) { clearInterval(t); resolve(window.__replies[m.id]); } }, 50);
    setTimeout(() => { clearInterval(t); resolve({ ok: false, error: { code: "no_reply" } }); }, 180_000);
  }), [msg, n++ % 2 === 0]));
  // Errors come back as messages, not crashes.
  results.mobileErrors = await page.evaluate(() => new Promise((resolve) => {
    const send = (m) => window.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(m) }));
    send({ lecova: "ocr", id: "e1", op: "receipt", base64: btoa("<html><script>x</script></html>"), filename: "a.jpg", kind: "receipt" });
    send({ lecova: "ocr", id: "e2", op: "receipt", base64: btoa("%PDF-1.4 broken"), filename: "a.pdf", kind: "receipt" });
    send({ lecova: "ocr", id: "e3", op: "nope", base64: "", filename: "a" });
    send({ lecova: "ocr", id: "e4", op: "receipt", base64: "A".repeat(21 * 1024 * 1024), filename: "a.jpg" });
    const t = setInterval(() => { const r = window.__replies; if (r.e1 && r.e2 && r.e3 && r.e4) { clearInterval(t); resolve([r.e1, r.e2, r.e3, r.e4].map((x) => x.error?.code)); } }, 50);
    setTimeout(() => { clearInterval(t); resolve(["no_reply"]); }, 60_000);
  }));
  await ctx.close();
}

// ---- a page on ANOTHER website cannot use the engine
{
  const other = createServer((req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(`<!doctype html><iframe id="ocr" src="${origin}/ocr/engine.html"></iframe>`); });
  await new Promise((r) => other.listen(0, "127.0.0.1", r));
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${other.address().port}/`);
  await page.waitForTimeout(1500);
  results.otherSiteGotReply = await page.evaluate(() => new Promise((resolve) => {
    let got = false;
    addEventListener("message", (e) => { if (String(e.data).includes('"id":"steal"')) got = true; });
    document.getElementById("ocr").contentWindow.postMessage(JSON.stringify({ lecova: "ocr", id: "steal", op: "statement", base64: btoa("Date,Amount\n01/01/2025,1.00\n"), filename: "a.csv" }), "*");
    setTimeout(() => resolve(got), 3000);
  }));
  await ctx.close();
  other.close();
}

await browser.close();
server.close();
results.externalRequests = external;
results.engineBytesServed = bytesServed;
writeFileSync(path.join(dir, "engine.json"), JSON.stringify(results, null, 1));
console.log(`\nengine read ${Object.keys(results.web).length} documents (web) and ${Object.keys(results.mobile).length} (mobile)`);
