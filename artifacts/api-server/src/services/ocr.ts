/**
 * Free, self-hosted text extraction. No document leaves the LECOVA server.
 *  - PDFs with a text layer: text is read directly (pdf.js via unpdf).
 *  - Images and scanned PDFs: Tesseract OCR with bundled English data
 *    (@tesseract.js-data/eng), so no download from a CDN is needed.
 *
 * OCR runs one job at a time to keep memory use within small free-tier hosts.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { logger } from "../lib/logger";

const require = createRequire(import.meta.url);

export interface TextLine {
  text: string;
  page: number;
}

export interface ExtractedText {
  method: "pdf_text" | "ocr" | "pdf_ocr";
  lines: TextLine[];
  confidence: number; // 0..1
  pages: number;
}

type TesseractWorker = { recognize: (img: Buffer) => Promise<{ data: { text: string; confidence: number } }>; terminate: () => Promise<unknown> };
let workerPromise: Promise<TesseractWorker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function getWorker(): Promise<TesseractWorker> {
  workerPromise ??= (async () => {
    const Tesseract = require("tesseract.js");
    const langDir = path.join(path.dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
    const worker = await Tesseract.createWorker("eng", 1, {
      langPath: langDir,
      gzip: true,
      cachePath: process.env.OCR_CACHE_DIR ?? path.join(process.cwd(), ".data", "ocr-cache"),
    });
    return worker as TesseractWorker;
  })();
  try {
    return await workerPromise;
  } catch (err) {
    workerPromise = null;
    throw err;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * Decodes the image ourselves first (so corrupt files fail cleanly instead of
 * crashing the OCR worker), downscales very large photos and re-encodes as PNG.
 */
async function prepareImage(image: Buffer): Promise<Buffer> {
  const { createCanvas, loadImage } = require("@napi-rs/canvas");
  let img: { width: number; height: number };
  try {
    img = await loadImage(image);
  } catch {
    throw new Error("The image could not be read. Try a JPEG or PNG photo.");
  }
  if (!img.width || !img.height) throw new Error("The image could not be read. Try a JPEG or PNG photo.");
  const max = 2200;
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = createCanvas(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)));
  const g = canvas.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toBuffer("image/png");
}

export function ocrImage(image: Buffer): Promise<{ text: string; confidence: number }> {
  const job = queue.then(async () => {
    const input = await prepareImage(image);
    const worker = await getWorker();
    const result = await withTimeout(worker.recognize(input), 60_000, "OCR");
    return { text: result.data.text, confidence: result.data.confidence / 100 };
  });
  queue = job.catch(() => undefined);
  return job;
}

async function unpdf() {
  return import("unpdf");
}

/** Rebuilds visual lines from pdf.js text items using their y coordinates. */
async function pdfTextLines(data: Uint8Array): Promise<{ lines: TextLine[]; pages: number }> {
  const { getDocumentProxy } = await unpdf();
  const pdf = await getDocumentProxy(data);
  const lines: TextLine[] = [];
  const pages = Math.min(pdf.numPages, 60);
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; str: string; w: number }[]>();
    for (const item of content.items as { str: string; transform: number[]; width: number }[]) {
      if (!item.str || !item.str.trim()) continue;
      const y = Math.round(item.transform[5] / 3) * 3;
      const x = item.transform[4];
      const list = rows.get(y) ?? [];
      list.push({ x, str: item.str, w: item.width });
      rows.set(y, list);
    }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) {
      const items = rows.get(y)!.sort((a, b) => a.x - b.x);
      let text = "";
      let lastEnd = -Infinity;
      for (const it of items) {
        // Wide horizontal gaps become two spaces so columns stay separable.
        text += text ? (it.x - lastEnd > 12 ? "  " : " ") : "";
        text += it.str.trim();
        lastEnd = it.x + it.w;
      }
      lines.push({ text, page: p });
    }
  }
  return { lines, pages: pdf.numPages };
}

export async function extractText(buffer: Buffer, mimeType: string, maxPdfOcrPages = 10): Promise<ExtractedText> {
  if (mimeType === "application/pdf") {
    const data = new Uint8Array(buffer);
    const { lines, pages } = await pdfTextLines(data.slice());
    const chars = lines.reduce((s, l) => s + l.text.length, 0);
    if (chars >= 40 * Math.min(pages, 3) || chars > 400) {
      return { method: "pdf_text", lines, confidence: 0.95, pages };
    }
    // Scanned PDF: render each page and OCR it.
    const { renderPageAsImage } = await unpdf();
    const ocrLines: TextLine[] = [];
    let confidenceSum = 0;
    const count = Math.min(pages, maxPdfOcrPages);
    for (let p = 1; p <= count; p++) {
      const image = await renderPageAsImage(data.slice(), p, {
        canvasImport: async () => require("@napi-rs/canvas"),
        scale: 2,
      });
      const { text, confidence } = await ocrImage(Buffer.from(image));
      confidenceSum += confidence;
      for (const t of text.split(/\r?\n/)) if (t.trim()) ocrLines.push({ text: t.trim(), page: p });
    }
    if (pages > count) logger.info({ pages, count }, "Scanned PDF truncated for OCR");
    return { method: "pdf_ocr", lines: ocrLines, confidence: count ? confidenceSum / count : 0, pages };
  }
  const { text, confidence } = await ocrImage(buffer);
  return {
    method: "ocr",
    lines: text
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => ({ text: t, page: 1 })),
    confidence,
    pages: 1,
  };
}

export async function shutdownOcr(): Promise<void> {
  if (workerPromise) {
    const w = await workerPromise.catch(() => null);
    workerPromise = null;
    await w?.terminate();
  }
}
