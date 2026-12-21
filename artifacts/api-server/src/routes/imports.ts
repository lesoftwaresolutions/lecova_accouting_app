import { Router, type IRouter } from "express";
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { ImportRowsDecisionInput } from "@workspace/contracts";
import { db, importBatchesTable, importRowsTable, transactionsTable } from "@workspace/db";
import { audit } from "../lib/audit";
import { defaultAllowable, looksLikePlatformIncome, suggestExpenseCategory, suggestIncomeCategory } from "../lib/categories";
import { importBatchDto } from "../lib/dto";
import { HttpError, badRequest, notFound, paramId, parse, queryString } from "../lib/http";
import { penceToDb, toPence } from "../lib/money";
import { addDays } from "../lib/periods";
import { toCsv, toXlsx, type Sheet } from "../lib/tabular";
import { singleUpload, validateUpload } from "../lib/uploads";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { storeDocument } from "../services/documents";
import { extractText } from "../services/ocr";
import { balanceCheck, parseStatementTable, parseStatementText, type ParsedStatement } from "../services/parse-statement";
import { createTransaction } from "../services/transactions";
import { uploadLimiter } from "./documents";

const router: IRouter = Router();

async function readXlsx(buffer: Buffer): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as never);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows: unknown[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values = (row.values as unknown[]).slice(1).map((v) => {
      if (v && typeof v === "object" && "result" in (v as object)) return (v as { result: unknown }).result;
      if (v && typeof v === "object" && "text" in (v as object)) return (v as { text: unknown }).text;
      return v;
    });
    rows.push(values);
  });
  return rows.slice(0, 20000);
}

function decodeCsv(buffer: Buffer): string {
  const utf8 = buffer.toString("utf8");
  // Fall back to Latin-1 (some UK bank exports) if UTF-8 decoding produced replacement characters.
  return (utf8.includes("\uFFFD") ? buffer.toString("latin1") : utf8).replace(/^\uFEFF/, "");
}

router.post("/imports", requireBusiness("write"), uploadLimiter, singleUpload, async (req, res) => {
  const { business, profile } = ctxOf(req);
  const file = await validateUpload(req.file, ["csv", "xlsx", "pdf"]);
  const { document, duplicate } = await storeDocument(req, file, "bank_statement");
  if (duplicate) {
    const [existing] = await db.select().from(importBatchesTable).where(eq(importBatchesTable.documentId, document.id)).orderBy(desc(importBatchesTable.createdAt)).limit(1);
    throw new HttpError(409, "duplicate_file", "This statement file has already been uploaded.", { batchId: existing?.id ?? null });
  }
  let parsed: ParsedStatement;
  try {
    if (file.category === "csv") {
      const result = Papa.parse<string[]>(decodeCsv(file.buffer), { skipEmptyLines: true });
      parsed = parseStatementTable(result.data.slice(0, 20000));
    } else if (file.category === "xlsx") {
      parsed = parseStatementTable(await readXlsx(file.buffer));
    } else {
      const text = await extractText(file.buffer, file.mimeType, 15);
      parsed = parseStatementText(text.lines, text.method !== "pdf_text");
      if (text.method === "pdf_ocr" && text.pages > 15) parsed.warnings.push("Only the first 15 pages of this scanned statement were read.");
    }
  } catch (err) {
    req.log?.warn({ err }, "Statement parse failed");
    throw new HttpError(422, "unreadable", "This statement could not be read. Try the CSV or Excel export from your online banking.");
  }

  const check = balanceCheck(parsed);
  // Likely duplicates against confirmed records (same amount and direction within ±3 days).
  const dated = parsed.rows.filter((r) => r.date).map((r) => r.date!) as string[];
  const minDate = dated.length ? dated.reduce((a, b) => (a < b ? a : b)) : null;
  const maxDate = dated.length ? dated.reduce((a, b) => (a > b ? a : b)) : null;
  const existing = minDate
    ? await db
        .select()
        .from(transactionsTable)
        .where(and(eq(transactionsTable.businessId, business.id), gte(transactionsTable.date, addDays(minDate, -3)), lte(transactionsTable.date, addDays(maxDate!, 3)), isNull(transactionsTable.deletedAt)))
    : [];
  const used = new Set<string>();
  const seenInFile = new Map<string, number>();

  const batch = await db.transaction(async (tx) => {
    const [b] = await tx
      .insert(importBatchesTable)
      .values({
        businessId: business.id,
        documentId: document.id,
        sourceType: file.category === "pdf" ? "pdf" : file.category,
        rowCount: parsed.rows.length,
        openingBalance: parsed.openingBalance === null ? null : penceToDb(parsed.openingBalance),
        closingBalance: parsed.closingBalance === null ? null : penceToDb(parsed.closingBalance),
        balanceCheck: check,
        warnings: parsed.warnings,
        createdBy: profile.id,
      })
      .returning();
    const values = parsed.rows.map((r, index) => {
      const kind = r.moneyIn !== null ? "income" : r.moneyOut !== null ? "expense" : null;
      const amount = r.moneyIn ?? r.moneyOut ?? 0;
      let duplicateOf: string | null = null;
      let duplicateReason: string | null = null;
      if (kind && r.date) {
        const match = existing.find(
          (t) => !used.has(t.id) && t.kind === kind && toPence(t.amount) === amount && t.date >= addDays(r.date!, -3) && t.date <= addDays(r.date!, 3),
        );
        if (match) {
          used.add(match.id);
          duplicateOf = match.id;
          duplicateReason = match.date === r.date ? "Same amount and date as an existing record" : "Same amount within 3 days of an existing record";
        }
      }
      const key = `${r.date}|${amount}|${kind}|${r.description}`;
      const issues = [...r.issues];
      const seen = seenInFile.get(key) ?? 0;
      if (seen > 0) issues.push("Identical to another row in this statement (may be genuine)");
      seenInFile.set(key, seen + 1);
      const suggested = kind === "income" ? suggestIncomeCategory(r.description) : kind === "expense" ? suggestExpenseCategory(r.description) : null;
      return {
        batchId: b.id,
        businessId: business.id,
        rowIndex: index,
        date: r.date,
        description: r.description.slice(0, 240),
        moneyIn: r.moneyIn === null ? null : penceToDb(r.moneyIn),
        moneyOut: r.moneyOut === null ? null : penceToDb(r.moneyOut),
        balance: r.balance === null ? null : penceToDb(r.balance),
        confidence: r.confidence.toFixed(2),
        suggestedCategory: suggested,
        duplicateOfTransactionId: duplicateOf,
        duplicateReason,
        decision: duplicateOf ? "skip" : "pending",
        kind,
        category: suggested,
        allowable: kind === "expense" && suggested ? defaultAllowable(suggested) : null,
        raw: r.raw as object,
        issues,
      };
    });
    for (let i = 0; i < values.length; i += 500) {
      if (values.slice(i, i + 500).length) await tx.insert(importRowsTable).values(values.slice(i, i + 500));
    }
    return b;
  });
  const rows = await db.select().from(importRowsTable).where(eq(importRowsTable.batchId, batch.id)).orderBy(asc(importRowsTable.rowIndex));
  await audit(req, "import.create", "import_batch", batch.id, { rows: rows.length, sourceType: batch.sourceType });
  res.status(201).json(importBatchDto(batch, rows));
});

router.get("/imports", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const rows = await db.select().from(importBatchesTable).where(eq(importBatchesTable.businessId, business.id)).orderBy(desc(importBatchesTable.createdAt)).limit(100);
  res.json(rows.map((b) => importBatchDto(b)));
});

async function loadBatch(businessId: string, id: string) {
  const [batch] = await db.select().from(importBatchesTable).where(and(eq(importBatchesTable.id, id), eq(importBatchesTable.businessId, businessId)));
  if (!batch) throw notFound("Import");
  return batch;
}

router.get("/imports/:id", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const batch = await loadBatch(business.id, paramId(req));
  const rows = await db.select().from(importRowsTable).where(eq(importRowsTable.batchId, batch.id)).orderBy(asc(importRowsTable.rowIndex));
  res.json(importBatchDto(batch, rows));
});

/** Save the user's review choices. Does not create any transactions. */
router.patch("/imports/:id/rows", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const batch = await loadBatch(business.id, paramId(req));
  if (batch.status !== "review") throw new HttpError(409, "bad_state", "This import is closed.");
  const input = parse(ImportRowsDecisionInput, req.body);
  const ids = input.rows.map((r) => r.id);
  if (ids.length) {
    const owned = await db.select({ id: importRowsTable.id, transactionId: importRowsTable.transactionId }).from(importRowsTable).where(and(eq(importRowsTable.batchId, batch.id), inArray(importRowsTable.id, ids)));
    const ownedIds = new Map(owned.map((o) => [o.id, o.transactionId]));
    await db.transaction(async (tx) => {
      for (const r of input.rows) {
        if (!ownedIds.has(r.id)) throw badRequest("A row does not belong to this import");
        if (ownedIds.get(r.id)) continue; // already imported rows are final
        await tx
          .update(importRowsTable)
          .set({
            decision: r.decision,
            ...(r.kind ? { kind: r.kind } : {}),
            ...(r.category !== undefined ? { category: r.category || null } : {}),
            ...(r.allowable !== undefined ? { allowable: r.allowable } : {}),
            ...(r.date ? { date: r.date } : {}),
            ...(r.description ? { description: r.description } : {}),
          })
          .where(eq(importRowsTable.id, r.id));
      }
    });
  }
  const rows = await db.select().from(importRowsTable).where(eq(importRowsTable.batchId, batch.id)).orderBy(asc(importRowsTable.rowIndex));
  res.json(importBatchDto(batch, rows));
});

/**
 * Create transactions for rows the user marked "import". Each row is
 * idempotent (clientRef import:<rowId>), so a retried request never doubles up.
 */
router.post("/imports/:id/commit", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const batch = await loadBatch(business.id, paramId(req));
  if (batch.status === "discarded") throw new HttpError(409, "bad_state", "This import was discarded.");
  const rows = await db.select().from(importRowsTable).where(and(eq(importRowsTable.batchId, batch.id), eq(importRowsTable.decision, "import"), isNull(importRowsTable.transactionId)));
  const problems: { rowId: string; message: string }[] = [];
  for (const row of rows) {
    const amount = toPence(row.moneyIn ?? row.moneyOut);
    if (!row.date || !row.kind || !row.category || amount <= 0) {
      problems.push({ rowId: row.id, message: "Needs a date, money in/out, amount and category before it can be imported" });
    }
  }
  if (problems.length) throw new HttpError(400, "rows_incomplete", "Some approved rows are incomplete.", { problems });
  let created = 0;
  await db.transaction(async (tx) => {
    for (const row of rows) {
      const { transaction, created: isNew } = await createTransaction(
        req,
        {
          kind: row.kind as "income" | "expense",
          date: row.date!,
          description: row.description || "Bank statement item",
          category: row.category!,
          amount: toPence(row.moneyIn ?? row.moneyOut) / 100,
          allowable: row.kind === "expense" ? (row.allowable ?? defaultAllowable(row.category!)) : false,
          paymentMethod: looksLikePlatformIncome(row.description) && row.kind === "income" ? "platform_payout" : "bank_transfer",
          source: "Bank statement import",
          documentId: batch.documentId,
          clientRef: `import:${row.id}`,
        },
        { executor: tx, importRowId: row.id, skipDuplicateCheck: true, auditAction: "transaction.create_from_import" },
      );
      if (isNew) created++;
      await tx.update(importRowsTable).set({ transactionId: transaction.id }).where(eq(importRowsTable.id, row.id));
    }
    const [pending] = await tx.select({ id: importRowsTable.id }).from(importRowsTable).where(and(eq(importRowsTable.batchId, batch.id), eq(importRowsTable.decision, "pending"))).limit(1);
    if (!pending) await tx.update(importBatchesTable).set({ status: "imported", importedAt: new Date() }).where(eq(importBatchesTable.id, batch.id));
  });
  await audit(req, "import.commit", "import_batch", batch.id, { created });
  const all = await db.select().from(importRowsTable).where(eq(importRowsTable.batchId, batch.id)).orderBy(asc(importRowsTable.rowIndex));
  const [fresh] = await db.select().from(importBatchesTable).where(eq(importBatchesTable.id, batch.id));
  res.json({ created, batch: importBatchDto(fresh, all) });
});

router.post("/imports/:id/discard", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const batch = await loadBatch(business.id, paramId(req));
  const [imported] = await db.select({ id: importRowsTable.id }).from(importRowsTable).where(and(eq(importRowsTable.batchId, batch.id), eq(importRowsTable.decision, "import"))).limit(1);
  if (imported && batch.status !== "review") throw new HttpError(409, "bad_state", "Rows from this import are already in your records.");
  await db.transaction(async (tx) => {
    await tx.update(importRowsTable).set({ decision: "skip" }).where(and(eq(importRowsTable.batchId, batch.id), isNull(importRowsTable.transactionId)));
    await tx.update(importBatchesTable).set({ status: "discarded" }).where(eq(importBatchesTable.id, batch.id));
  });
  await audit(req, "import.discard", "import_batch", batch.id);
  res.json({ ok: true });
});

/** Export the extracted statement rows (useful as a PDF-to-spreadsheet conversion). */
router.get("/imports/:id/export", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const batch = await loadBatch(business.id, paramId(req));
  const rows = await db.select().from(importRowsTable).where(eq(importRowsTable.batchId, batch.id)).orderBy(asc(importRowsTable.rowIndex));
  const sheet: Sheet = {
    name: "Statement",
    columns: [
      { header: "Date", key: "date", width: 12 },
      { header: "Description", key: "description", width: 44 },
      { header: "Money in (£)", key: "moneyIn", money: true },
      { header: "Money out (£)", key: "moneyOut", money: true },
      { header: "Balance (£)", key: "balance", money: true },
      { header: "Confidence", key: "confidence", width: 11 },
      { header: "Issues", key: "issues", width: 40 },
    ],
    rows: importBatchDto(batch, rows).rows!.map((r) => ({ ...r, issues: r.issues.join("; ") })),
  };
  const format = queryString(req, "format") === "xlsx" ? "xlsx" : "csv";
  res.setHeader("Cache-Control", "private, no-store");
  await audit(req, "export.download", "import_batch", batch.id, { format });
  if (format === "xlsx") {
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="lecova-statement-${batch.id.slice(0, 8)}.xlsx"`);
    res.send(await toXlsx([sheet]));
  } else {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="lecova-statement-${batch.id.slice(0, 8)}.csv"`);
    res.send(toCsv(sheet));
  }
});

export default router;
