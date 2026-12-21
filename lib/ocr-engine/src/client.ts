/**
 * The apps' side of the document reader: sends a file to the hidden reader
 * page (iframe on the web, WebView in the Expo Go app) and waits for the reply.
 * No DOM or React Native code here, so both apps share it.
 */
import type { DocumentExtraction } from "@workspace/contracts";
import type { ParsedStatement } from "@workspace/doc-parsing";

export interface StatementReading {
  sourceType: "csv" | "xlsx" | "pdf";
  statement: ParsedStatement;
  balanceCheck: { ok: boolean; message: string } | null;
}

export class ReaderError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: ReaderError) => void; timer: ReturnType<typeof setTimeout> };

export interface ReaderClient {
  /** Pass every message the reader page sends (the raw string). */
  handleMessage(data: unknown): void;
  /** Resolves once the reader page has loaded. */
  ready(): Promise<void>;
  /** Loads the OCR engine ahead of the first document (about 7 MB the first time, then cached). */
  warmUp(): Promise<void>;
  readReceipt(base64: string, filename: string, kind?: string): Promise<DocumentExtraction>;
  readStatement(base64: string, filename: string): Promise<StatementReading>;
  /** Call when the page reloads (e.g. the WebView restarted): pending reads fail. */
  reset(): void;
}

const READ_TIMEOUT_MS = 180_000;

export function createReaderClient(post: (message: string) => void): ReaderClient {
  const pending = new Map<string, Pending>();
  let counter = 0;
  let markReady: () => void = () => undefined;
  let readyPromise = new Promise<void>((r) => (markReady = r));

  function call<T>(op: string, fields: Record<string, unknown> = {}): Promise<T> {
    return readyPromise.then(
      () =>
        new Promise<T>((resolve, reject) => {
          const id = `r${++counter}`;
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new ReaderError("timeout", "Reading the document took too long. Enter the details manually, or try a clearer photo."));
          }, READ_TIMEOUT_MS);
          pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
          post(JSON.stringify({ lecova: "ocr", id, op, ...fields }));
        }),
    );
  }

  return {
    handleMessage(data) {
      let msg: { lecova?: string; id?: string; ok?: boolean; result?: unknown; error?: { code: string; message: string } };
      try {
        msg = typeof data === "string" ? JSON.parse(data) : (data as typeof msg);
      } catch {
        return;
      }
      if (!msg || msg.lecova !== "ocr" || typeof msg.id !== "string") return;
      if (msg.id === "ready") return markReady();
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new ReaderError(msg.error?.code ?? "unreadable", msg.error?.message ?? "The document could not be read automatically."));
    },
    ready: () => readyPromise,
    warmUp: () => call<{ warm: boolean }>("warmup").then(() => undefined),
    readReceipt: (base64, filename, kind = "receipt") => call<DocumentExtraction>("receipt", { base64, filename, kind }),
    readStatement: (base64, filename) => call<StatementReading>("statement", { base64, filename }),
    reset() {
      for (const [, p] of pending) {
        clearTimeout(p.timer);
        p.reject(new ReaderError("restarted", "The document reader restarted. Please try again."));
      }
      pending.clear();
      readyPromise = new Promise<void>((r) => (markReady = r));
    },
  };
}
