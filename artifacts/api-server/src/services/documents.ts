import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import type { DocumentExtraction } from "@workspace/contracts";
import { db, documentsTable, type DocumentRecord } from "@workspace/db";
import { audit } from "../lib/audit";
import { logger } from "../lib/logger";
import { storeFile } from "../lib/storage";
import type { ValidatedFile } from "../lib/uploads";
import { ctxOf } from "../middlewares/auth";

export { parsePlatformStatement } from "@workspace/doc-parsing";
import { extractText } from "./ocr";
import { parsePlatformStatement, parseReceipt } from "@workspace/doc-parsing";

/**
 * Stores a validated file once per business. The same file (same SHA-256)
 * uploaded again returns the existing document instead of processing it twice.
 */
export async function storeDocument(
  req: Request,
  file: ValidatedFile,
  kind: string,
): Promise<{ document: DocumentRecord; duplicate: boolean }> {
  const { business, profile } = ctxOf(req);
  const [existing] = await db
    .select()
    .from(documentsTable)
    .where(and(eq(documentsTable.businessId, business.id), eq(documentsTable.sha256, file.sha256)))
    .limit(1);
  if (existing && !existing.deletedAt && existing.status !== "discarded") return { document: existing, duplicate: true };
  const stored = await storeFile(business.id, file.buffer);
  if (existing) {
    // Previously discarded: bring it back for a fresh review.
    const [revived] = await db
      .update(documentsTable)
      .set({ storageKey: stored.key, encrypted: stored.encrypted, status: "uploaded", deletedAt: null, kind, extraction: null, extractionError: null, transactionId: null })
      .where(eq(documentsTable.id, existing.id))
      .returning();
    return { document: revived, duplicate: false };
  }
  const [doc] = await db
    .insert(documentsTable)
    .values({
      businessId: business.id,
      uploadedBy: profile.id,
      kind,
      filename: file.filename,
      mimeType: file.mimeType,
      sizeBytes: file.buffer.length,
      sha256: file.sha256,
      storageKey: stored.key,
      encrypted: stored.encrypted,
      status: "uploaded",
    })
    .returning();
  await audit(req, "document.upload", "document", doc.id, { kind, sizeBytes: doc.sizeBytes, mimeType: doc.mimeType });
  return { document: doc, duplicate: false };
}

/** Runs extraction and stores the suggestion. Failure never loses the file. */
export async function extractDocument(req: Request, doc: DocumentRecord, buffer: Buffer): Promise<DocumentRecord> {
  let extraction: DocumentExtraction | null = null;
  let error: string | null = null;
  try {
    if (doc.mimeType === "image/heic" || doc.mimeType === "image/heif") {
      throw new Error("HEIC photos cannot be read automatically yet. Enter the details manually, or upload a JPEG.");
    }
    const text = await extractText(buffer, doc.mimeType, 5);
    extraction = parseReceipt(text.lines, text.method, text.confidence);
    if (doc.kind === "platform_statement") {
      extraction.platform = parsePlatformStatement(extraction.text);
    }
  } catch (err) {
    logger.warn({ err, documentId: doc.id }, "Document extraction failed");
    error = err instanceof Error && err.message.length < 200 ? err.message : "The document could not be read automatically.";
  }
  const [updated] = await db
    .update(documentsTable)
    .set({ extraction, extractionError: error, status: error ? "failed" : "needs_review" })
    .where(eq(documentsTable.id, doc.id))
    .returning();
  await audit(req, error ? "document.extract_failed" : "document.extracted", "document", doc.id, { method: extraction?.method });
  return updated;
}
