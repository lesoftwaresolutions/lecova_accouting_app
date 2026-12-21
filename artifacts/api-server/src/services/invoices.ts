import PDFDocument from "pdfkit";
import { and, eq, sql } from "drizzle-orm";
import type { InvoiceLineDto, InvoiceLineInput } from "@workspace/contracts";
import { businessesTable, db, invoicesTable, type Business, type Invoice } from "@workspace/db";
import { HttpError } from "../lib/http";
import { drawInvoice, invoicePdfOptions } from "./invoice-pdf";
import { formatGBP, penceToPounds, toPence } from "../lib/money";

export interface InvoiceTotals {
  lines: InvoiceLineDto[];
  subtotalPence: number;
  discountPence: number;
  vatPence: number;
  totalPence: number;
}

/** Line net = qty × unit price; VAT per line; discount reduces net and VAT pro rata. */
export function calculateInvoice(lines: InvoiceLineInput[], discountPounds: number): InvoiceTotals {
  let subtotal = 0;
  let vat = 0;
  const out = lines.map((l) => {
    const net = Math.round(l.quantity * l.unitPrice * 100);
    const lineVat = Math.round((net * l.vatRate) / 100);
    subtotal += net;
    vat += lineVat;
    return { ...l, net: penceToPounds(net), vat: penceToPounds(lineVat), gross: penceToPounds(net + lineVat) };
  });
  const discount = Math.round(discountPounds * 100);
  if (discount > subtotal) throw new HttpError(400, "bad_discount", "The discount cannot be more than the subtotal.");
  const vatAfterDiscount = subtotal === 0 ? 0 : Math.round((vat * (subtotal - discount)) / subtotal);
  return {
    lines: out,
    subtotalPence: subtotal,
    discountPence: discount,
    vatPence: vatAfterDiscount,
    totalPence: subtotal - discount + vatAfterDiscount,
  };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Allocates the next unique invoice number atomically (row lock on the
 * business counter). Skips any number already used, e.g. by an imported invoice.
 */
export async function allocateInvoiceNumber(tx: Tx, business: Business): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const [row] = await tx
      .update(businessesTable)
      .set({ nextInvoiceNumber: sql`${businessesTable.nextInvoiceNumber} + 1` })
      .where(eq(businessesTable.id, business.id))
      .returning({ next: businessesTable.nextInvoiceNumber, prefix: businessesTable.invoicePrefix });
    const number = `${row.prefix}-${String(row.next - 1).padStart(4, "0")}`;
    const [clash] = await tx
      .select({ id: invoicesTable.id })
      .from(invoicesTable)
      .where(and(eq(invoicesTable.businessId, business.id), eq(invoicesTable.invoiceNumber, number)))
      .limit(1);
    if (!clash) return number;
  }
  throw new HttpError(500, "numbering_failed", "Could not allocate an invoice number.");
}

export function invoicePdf(business: Business, invoice: Invoice): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument(invoicePdfOptions(invoice) as PDFKit.PDFDocumentOptions);
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    drawInvoice(doc, business, invoice);
    doc.end();
  });
}
