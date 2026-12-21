import { Router, type IRouter } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { DOCUMENT_KINDS, DocumentConfirmInput } from "@workspace/contracts";
import { db, documentsTable, transactionsTable } from "@workspace/db";
import { audit } from "../lib/audit";
import { documentDto, transactionDto } from "../lib/dto";
import { HttpError, badRequest, notFound, paramId, parse, queryString } from "../lib/http";
import { readStoredFile } from "../lib/storage";
import { singleUpload, validateUpload } from "../lib/uploads";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { extractDocument, storeDocument } from "../services/documents";
import { createTransaction } from "../services/transactions";

const router: IRouter = Router();

export const uploadLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: Number(process.env.UPLOADS_PER_10_MIN ?? 40),
  keyGenerator: (req) => req.ctx?.profile.id ?? ipKeyGenerator(req.ip ?? "anon"),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "rate_limited", message: "Too many uploads in a short time. Please wait a few minutes." },
});

router.post("/documents", requireBusiness("write"), uploadLimiter, singleUpload, async (req, res) => {
  const kind = typeof req.body?.kind === "string" && (DOCUMENT_KINDS as readonly string[]).includes(req.body.kind) ? req.body.kind : "receipt";
  if (kind === "bank_statement") throw badRequest("Upload bank statements through the statement import instead.");
  const file = await validateUpload(req.file, ["image", "pdf"]);
  const { document, duplicate } = await storeDocument(req, file, kind);
  if (duplicate) {
    res.status(200).json({ ...documentDto(document), duplicateOf: document.id });
    return;
  }
  const extract = req.body?.extract !== "false" && kind !== "vehicle" && kind !== "other";
  const result = extract ? await extractDocument(req, document, file.buffer) : document;
  res.status(201).json(documentDto(result));
});

router.get("/documents", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const status = queryString(req, "status");
  const rows = await db
    .select()
    .from(documentsTable)
    .where(and(eq(documentsTable.businessId, business.id), isNull(documentsTable.deletedAt)))
    .orderBy(desc(documentsTable.createdAt))
    .limit(500);
  res.json(rows.filter((d) => !status || d.status === status).map(documentDto));
});

async function loadDoc(businessId: string, id: string) {
  const [doc] = await db
    .select()
    .from(documentsTable)
    .where(and(eq(documentsTable.id, id), eq(documentsTable.businessId, businessId), isNull(documentsTable.deletedAt)));
  if (!doc) throw notFound("Document");
  return doc;
}

router.get("/documents/:id", requireBusiness("read"), async (req, res) => {
  res.json(documentDto(await loadDoc(ctxOf(req).business.id, paramId(req))));
});

/** The original file, only to an authenticated member of the business. */
router.get("/documents/:id/file", requireBusiness("read"), async (req, res) => {
  const doc = await loadDoc(ctxOf(req).business.id, paramId(req));
  const data = await readStoredFile(doc.storageKey);
  res.setHeader("Content-Type", doc.mimeType);
  res.setHeader("Content-Disposition", `${req.query.download === "1" ? "attachment" : "inline"}; filename="${doc.filename.replace(/"/g, "")}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.send(data);
});

router.post("/documents/:id/reprocess", requireBusiness("write"), async (req, res) => {
  const doc = await loadDoc(ctxOf(req).business.id, paramId(req));
  if (doc.status === "confirmed") throw new HttpError(409, "bad_state", "This document is already confirmed.");
  const data = await readStoredFile(doc.storageKey);
  res.json(documentDto(await extractDocument(req, doc, data)));
});

/**
 * The user reviewed (and possibly corrected) the extracted values: create the
 * expense or income record and link the original document to it.
 */
router.post("/documents/:id/confirm", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const doc = await loadDoc(business.id, paramId(req));
  if (doc.status === "confirmed" && doc.transactionId) {
    throw new HttpError(409, "already_confirmed", "This document has already been saved as a record.", { transactionId: doc.transactionId });
  }
  const input = parse(DocumentConfirmInput, req.body);
  const result = await db.transaction(async (tx) => {
    const { transaction } = await createTransaction(
      req,
      {
        kind: input.kind,
        date: input.date,
        description: input.description,
        category: input.category,
        amount: input.amount,
        vatAmount: input.vatAmount,
        vatRate: input.vatRate,
        allowable: input.allowable,
        businessUsePercent: input.businessUsePercent,
        paymentMethod: input.paymentMethod,
        source: input.supplier ?? null,
        vehicleId: input.vehicleId,
        documentId: doc.id,
        clientRef: `document:${doc.id}`,
        confirmDuplicate: input.confirmDuplicate,
      },
      { executor: tx, auditAction: "transaction.create_from_document" },
    );
    const [updated] = await tx
      .update(documentsTable)
      .set({ status: "confirmed", transactionId: transaction.id, vehicleId: input.vehicleId ?? doc.vehicleId })
      .where(eq(documentsTable.id, doc.id))
      .returning();
    return { transaction, document: updated };
  });
  res.status(201).json({ document: documentDto(result.document), transaction: transactionDto(result.transaction) });
});

/** Attach a document to a record that already exists (no new transaction). */
router.post("/documents/:id/attach", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const doc = await loadDoc(business.id, paramId(req));
  const { transactionId } = parse(z.object({ transactionId: z.string().uuid() }), req.body);
  const [txn] = await db
    .select()
    .from(transactionsTable)
    .where(and(eq(transactionsTable.id, transactionId), eq(transactionsTable.businessId, business.id), isNull(transactionsTable.deletedAt)));
  if (!txn) throw notFound("Transaction");
  await db.update(transactionsTable).set({ documentId: doc.id, updatedAt: new Date() }).where(eq(transactionsTable.id, txn.id));
  const [updated] = await db.update(documentsTable).set({ status: "confirmed", transactionId: txn.id }).where(eq(documentsTable.id, doc.id)).returning();
  await audit(req, "document.attach", "document", doc.id, { transactionId: txn.id });
  res.json(documentDto(updated));
});

router.post("/documents/:id/discard", requireBusiness("write"), async (req, res) => {
  const doc = await loadDoc(ctxOf(req).business.id, paramId(req));
  if (doc.status === "confirmed") throw new HttpError(409, "bad_state", "Confirmed documents are kept with their record.");
  // The stored file is retained (soft delete) so nothing is lost by accident.
  const [updated] = await db.update(documentsTable).set({ status: "discarded" }).where(eq(documentsTable.id, doc.id)).returning();
  await audit(req, "document.discard", "document", doc.id);
  res.json(documentDto(updated));
});

export default router;
