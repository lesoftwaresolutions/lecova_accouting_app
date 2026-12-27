/**
 * On-device document reader for the web app.
 *
 * Receipts and statements are read in the browser by the LECOVA reader page
 * (public/ocr/engine.html, built by lib/ocr-engine) inside a hidden iframe
 * from this same website. The page's security policy only allows it to load
 * its own files, so the document is never sent anywhere for reading.
 *
 * The iframe is created on first use. Not yet wired into the upload pages
 * (that is stage 7).
 */
import { createReaderClient, ReaderError, type StatementReading } from "@workspace/ocr-engine/client";
import type { DocumentExtraction } from "@workspace/contracts";

export { ReaderError };
export type { StatementReading };

const READER_PATH = `${import.meta.env.BASE_URL.replace(/\/?$/, "/")}ocr/engine.html`;
const MAX_FILE_BYTES = 15 * 1024 * 1024;

let frame: HTMLIFrameElement | null = null;

const client = createReaderClient((message) => {
  frame?.contentWindow?.postMessage(message, window.location.origin);
});

function ensureFrame() {
  if (frame) return;
  frame = document.createElement("iframe");
  frame.src = READER_PATH;
  frame.title = "Document reader";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;width:1px;height:1px;left:0;bottom:0;opacity:0;border:0;pointer-events:none";
  window.addEventListener("message", (event) => {
    if (event.source !== frame?.contentWindow || event.origin !== window.location.origin) return;
    client.handleMessage(event.data);
  });
  document.body.appendChild(frame);
}

async function toBase64(file: Blob): Promise<string> {
  if (file.size > MAX_FILE_BYTES) {
    throw new ReaderError("too_large", "This file is larger than 15 MB. Try a smaller copy.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Start loading the reader (about 7 MB the first time, then cached) before the user picks a file. */
export function warmUpReader(): Promise<void> {
  ensureFrame();
  return client.warmUp();
}

export async function readReceipt(file: File, kind = "receipt"): Promise<DocumentExtraction> {
  ensureFrame();
  return client.readReceipt(await toBase64(file), file.name, kind);
}

export async function readStatement(file: File): Promise<StatementReading> {
  ensureFrame();
  return client.readStatement(await toBase64(file), file.name);
}
