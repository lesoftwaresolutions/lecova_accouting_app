/**
 * On-device document reading. Runs in a browser context (the web app's
 * hidden iframe or the mobile app's hidden WebView), never on a server:
 *  - photos: decoded, downscaled like the API server (max 2,200 px, white
 *    background, PNG) and read with Tesseract (English, LSTM);
 *  - PDFs: the text layer is read with pdf.js; scanned PDFs are rendered page
 *    by page and read with Tesseract;
 *  - CSV and Excel statements: read as tables.
 * The results go through the same parsers as the API server
 * (@workspace/doc-parsing), so the suggestions are the same.
 *
 * All engine files (Tesseract worker, core and English data) are served from
 * the LECOVA web app itself; nothing is fetched from a third party and the
 * document's content is never sent anywhere.
 */
import type { DocumentExtraction } from "@workspace/contracts";
import {
  balanceCheck,
  decodeCsv,
  detectFileType,
  hasTextLayer,
  ocrTextToLines,
  parsePlatformStatement,
  parseReceipt,
  parseStatementTable,
  parseStatementText,
  pdfItemsToLines,
  unsupportedMessage,
  worksheetRows,
  ACCEPTED_BY_KIND,
  type ExtractedText,
  type ParsedStatement,
  type PdfTextItem,
  type TextLine,
} from "@workspace/doc-parsing";

export class EngineError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

type TesseractWorker = {
  recognize: (img: Blob) => Promise<{ data: { text: string; confidence: number } }>;
  terminate: () => Promise<unknown>;
};

let assetBase = "./";
let workerPromise: Promise<TesseractWorker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** Where the engine files are served (the folder containing worker.min.js). */
export function configure(options: { assetBase: string }) {
  assetBase = options.assetBase.endsWith("/") ? options.assetBase : `${options.assetBase}/`;
}

async function getWorker(): Promise<TesseractWorker> {
  workerPromise ??= (async () => {
    // tesseract.js is a CommonJS package: in a browser bundle its API is on "default".
    const mod = (await import("tesseract.js")) as unknown as { createWorker?: unknown; default?: unknown };
    const Tesseract = (mod.createWorker ? mod : mod.default) as typeof import("tesseract.js");
    const base = new URL(assetBase, location.href).href;
    const worker = await Tesseract.createWorker("eng", 1, {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}core/`,
      langPath: `${base}lang`,
      gzip: true,
      workerBlobURL: false,
      logger: () => undefined,
    });
    return worker as unknown as TesseractWorker;
  })();
  try {
    return await workerPromise;
  } catch (err) {
    workerPromise = null;
    throw err;
  }
}

/** Loads Tesseract ahead of the first document (about 7 MB on first use, then cached by the browser). */
export async function warmUp(): Promise<void> {
  await getWorker();
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new EngineError("timeout", `${label} took too long. Try a smaller or clearer file.`)), ms);
    promise.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new EngineError("unreadable", "The image could not be read."))), "image/png"));
}

/** Same preparation as the API server: decode, downscale to 2,200 px, white background, PNG. */
async function prepareImage(bytes: Uint8Array, mimeType: string): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }));
  } catch {
    throw new EngineError("unreadable", "The image could not be read. Try a JPEG or PNG photo.");
  }
  if (!bitmap.width || !bitmap.height) throw new EngineError("unreadable", "The image could not be read. Try a JPEG or PNG photo.");
  const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvasToPng(canvas);
}

function ocr(image: Blob): Promise<{ text: string; confidence: number }> {
  const job = queue.then(async () => {
    const worker = await getWorker();
    const result = await withTimeout(worker.recognize(image), 90_000, "Reading the image");
    return { text: result.data.text, confidence: result.data.confidence / 100 };
  });
  queue = job.catch(() => undefined);
  return job;
}

async function pdfDocument(bytes: Uint8Array) {
  const { getDocumentProxy } = await import("unpdf");
  try {
    return await getDocumentProxy(bytes.slice());
  } catch {
    throw new EngineError("unreadable", "This PDF could not be opened. It may be damaged or password-protected.");
  }
}

/** Text of a document, exactly as the API server's extractText produces it. */
export async function extractText(bytes: Uint8Array, mimeType: string, maxPdfOcrPages = 10): Promise<ExtractedText> {
  if (mimeType === "application/pdf") {
    const pdf = await pdfDocument(bytes);
    const lines: TextLine[] = [];
    const pages = Math.min(pdf.numPages, 60);
    for (let p = 1; p <= pages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      lines.push(...pdfItemsToLines(content.items as PdfTextItem[], p));
    }
    if (hasTextLayer(lines, pdf.numPages)) return { method: "pdf_text", lines, confidence: 0.95, pages: pdf.numPages };
    // Scanned PDF: render each page at twice its size and read it.
    const ocrLines: TextLine[] = [];
    let confidenceSum = 0;
    const count = Math.min(pdf.numPages, maxPdfOcrPages);
    for (let p = 1; p <= count; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: g, viewport, canvas } as never).promise;
      const { text, confidence } = await ocr(await canvasToPng(canvas));
      confidenceSum += confidence;
      ocrLines.push(...ocrTextToLines(text, p));
    }
    return { method: "pdf_ocr", lines: ocrLines, confidence: count ? confidenceSum / count : 0, pages: pdf.numPages };
  }
  if (mimeType === "image/heic" || mimeType === "image/heif") {
    // The mobile app converts iPhone photos to JPEG before reading them.
    throw new EngineError("heic", "HEIC photos cannot be read automatically yet. Enter the details manually, or upload a JPEG.");
  }
  const { text, confidence } = await ocr(await prepareImage(bytes, mimeType));
  return { method: "ocr", lines: ocrTextToLines(text, 1), confidence, pages: 1 };
}

function accepted(bytes: Uint8Array, filename: string, kind: string) {
  const detected = detectFileType(bytes, filename);
  if (!detected || !(ACCEPTED_BY_KIND[kind] ?? ACCEPTED_BY_KIND.other).includes(detected.category)) {
    throw new EngineError("unsupported_file", unsupportedMessage(kind));
  }
  return detected;
}

/** Suggested values for a receipt, purchase invoice or platform statement (the user reviews them). */
export async function analyseReceipt(bytes: Uint8Array, filename: string, kind = "receipt"): Promise<DocumentExtraction> {
  const detected = accepted(bytes, filename, kind);
  const text = await extractText(bytes, detected.mimeType, 5);
  const extraction = parseReceipt(text.lines, text.method, text.confidence);
  if (kind === "platform_statement") extraction.platform = parsePlatformStatement(extraction.text);
  return extraction;
}

export interface StatementResult {
  sourceType: "csv" | "xlsx" | "pdf";
  statement: ParsedStatement;
  balanceCheck: { ok: boolean; message: string } | null;
}

/** Candidate rows from a bank statement, as the API server's import does. */
export async function analyseStatement(bytes: Uint8Array, filename: string): Promise<StatementResult> {
  const detected = accepted(bytes, filename, "bank_statement");
  let statement: ParsedStatement;
  try {
    if (detected.category === "csv") {
      const Papa = (await import("papaparse")).default;
      const result = Papa.parse<string[]>(decodeCsv(bytes), { skipEmptyLines: true });
      statement = parseStatementTable(result.data.slice(0, 20000));
    } else if (detected.category === "xlsx") {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes.slice().buffer as ArrayBuffer);
      statement = parseStatementTable(worksheetRows(wb.worksheets[0] as never));
    } else {
      const text = await extractText(bytes, detected.mimeType, 15);
      statement = parseStatementText(text.lines, text.method !== "pdf_text");
      if (text.method === "pdf_ocr" && text.pages > 15) statement.warnings.push("Only the first 15 pages of this scanned statement were read.");
    }
  } catch (err) {
    if (err instanceof EngineError && err.code === "timeout") throw err;
    throw new EngineError("unreadable", "This statement could not be read. Try the CSV or Excel export from your online banking.");
  }
  return { sourceType: detected.category as StatementResult["sourceType"], statement, balanceCheck: balanceCheck(statement) };
}
