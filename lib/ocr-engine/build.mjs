// Builds the on-device document reader into one folder of static files:
//   engine.html, engine.js (+ chunks), worker.min.js, core/*.wasm.js, lang/eng.traineddata.gz
// By default into the web app's public/ocr/ folder (served at <web app>/ocr/),
// which the web app's hidden iframe and the mobile app's WebView load.
//   node build.mjs [output folder]
import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] ?? path.join(here, "../../artifacts/uk-sme-accounting/public/ocr"));
const require = createRequire(import.meta.url);
const tesseractDir = path.dirname(require.resolve("tesseract.js/package.json"));
const coreDir = path.dirname(createRequire(path.join(tesseractDir, "package.json")).resolve("tesseract.js-core/package.json"));
const langDir = path.join(path.dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");

await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, "core"), { recursive: true });
await mkdir(path.join(out, "lang"), { recursive: true });

await build({
  entryPoints: { engine: path.join(here, "src/page.ts") },
  outdir: out,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: ["es2020", "safari15", "chrome100"],
  conditions: ["workspace", "browser"],
  chunkNames: "chunks/[name]-[hash]",
  minify: true,
  legalComments: "external",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
});

await cp(path.join(here, "static/engine.html"), path.join(out, "engine.html"));
await cp(path.join(tesseractDir, "dist/worker.min.js"), path.join(out, "worker.min.js"));
// LSTM-only cores (OEM 1, as the API server); the browser picks the fastest it supports.
for (const f of ["tesseract-core-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-relaxedsimd-lstm.wasm.js"]) {
  await cp(path.join(coreDir, f), path.join(out, "core", f));
}
await cp(path.join(langDir, "eng.traineddata.gz"), path.join(out, "lang/eng.traineddata.gz"));
console.log(`built the document reader into ${path.relative(process.cwd(), out) || "."}`);
