import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import type { DocumentExtraction, PlatformStatementSuggestion } from "@workspace/contracts";
import { db, documentsTable, type DocumentRecord } from "@workspace/db";
import { audit } from "../lib/audit";
import { logger } from "../lib/logger";
import { storeFile } from "../lib/storage";
import type { ValidatedFile } from "../lib/uploads";
import { ctxOf } from "../middlewares/auth";
import { extractText } from "./ocr";
import { findAmounts, parseUkDate } from "./parse-common";
import { parseReceipt } from "./parse-receipt";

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

/** Delivery platform statement fields, when they are labelled clearly. */
export function parsePlatformStatement(text: string): PlatformStatementSuggestion {
  const grab = (re: RegExp) => {
    for (const line of text.split("\n")) {
      if (re.test(line)) {
        const a = findAmounts(line);
        if (a.length) return Math.abs(a[a.length - 1].pence) / 100;
      }
    }
    return null;
  };
  const platform: PlatformStatementSuggestion["platform"] = /uber/i.test(text) ? "uber_eats" : /deliveroo|roofoods/i.test(text) ? "deliveroo" : /just\s?eat/i.test(text) ? "just_eat" : "other";
  const dates: string[] = [];
  for (const line of text.split("\n")) {
    const d = parseUkDate(line);
    if (d) dates.push(d.date);
    if (dates.length > 20) break;
  }
  dates.sort();
  return {
    platform,
    periodStart: dates[0] ?? null,
    periodEnd: dates[dates.length - 1] ?? null,
    grossEarnings: grab(/\b(fares?|delivery\s+fees?|gross\s+earnings|total\s+earnings|earnings|order\s+fees)\b/i),
    tips: grab(/\btips?\b/i),
    bonuses: grab(/\b(bonus|boost|incentive|promotion|quest|surge)\b/i),
    fees: grab(/\b(service\s+fee|commission|platform\s+fee|booking\s+fee)\b/i),
    adjustments: grab(/\badjustments?\b/i),
    payout: grab(/\b(total\s+paid|payout|paid\s+to\s+you|net\s+pay|amount\s+transferred|you\s+received|total\s+payout)\b/i),
    warnings: ["Platform statement layouts vary. Check every figure against your statement before saving."],
  };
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
