import PDFDocument from "pdfkit";
import { and, eq, sql } from "drizzle-orm";
import type { InvoiceLineDto, InvoiceLineInput } from "@workspace/contracts";
import { businessesTable, db, invoicesTable, type Business, type Invoice } from "@workspace/db";
import { HttpError } from "../lib/http";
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
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Invoice ${invoice.invoiceNumber}`, Producer: "LECOVA" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const emerald = "#205a42";
    const navy = "#173345";
    const ukDate = (d: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

    doc.fillColor(emerald).fontSize(22).font("Helvetica-Bold").text(business.name, 50, 50);
    doc.fillColor(navy).fontSize(9).font("Helvetica");
    if (business.address) doc.text(business.address, { width: 250 });
    if (business.vatRegistered && business.vatNumber) doc.text(`VAT registration: ${business.vatNumber}`);
    if (business.companyNumber) doc.text(`Company number: ${business.companyNumber}`);

    doc.fontSize(26).font("Helvetica-Bold").fillColor(navy).text(invoice.status === "draft" ? "DRAFT INVOICE" : "INVOICE", 330, 50, { width: 215, align: "right" });
    doc.fontSize(10).font("Helvetica").text(`Invoice number: ${invoice.invoiceNumber}`, 330, 86, { width: 215, align: "right" });
    doc.text(`Issue date: ${ukDate(invoice.issueDate)}`, { width: 215, align: "right" });
    doc.text(`Due date: ${ukDate(invoice.dueDate)}`, { width: 215, align: "right" });

    doc.moveDown(3);
    const billY = Math.max(doc.y, 150);
    doc.font("Helvetica-Bold").fontSize(10).text("Bill to", 50, billY);
    doc.font("Helvetica").text(invoice.customerName ?? "", 50, billY + 14, { width: 260 });
    if (invoice.customerAddress) doc.text(invoice.customerAddress, { width: 260 });
    if (invoice.customerEmail) doc.text(invoice.customerEmail, { width: 260 });

    let y = Math.max(doc.y + 25, billY + 80);
    const cols = { desc: 50, qty: 300, unit: 350, vat: 420, total: 470 };
    doc.rect(50, y - 5, 495, 20).fill("#edf4ee");
    doc.fillColor(navy).font("Helvetica-Bold").fontSize(9);
    doc.text("Description", cols.desc + 4, y).text("Qty", cols.qty, y).text("Unit", cols.unit, y).text("VAT", cols.vat, y).text("Amount", cols.total, y, { width: 75, align: "right" });
    y += 22;
    doc.font("Helvetica").fontSize(9);
    for (const line of (invoice.lineItems as InvoiceLineDto[]) ?? []) {
      const height = doc.heightOfString(line.description, { width: 240 });
      if (y + height > 720) {
        doc.addPage();
        y = 50;
      }
      doc.text(line.description, cols.desc + 4, y, { width: 240 });
      doc.text(String(line.quantity), cols.qty, y);
      doc.text(formatGBP(Math.round(line.unitPrice * 100)), cols.unit, y);
      doc.text(`${line.vatRate}%`, cols.vat, y);
      doc.text(formatGBP(Math.round(line.net * 100)), cols.total, y, { width: 75, align: "right" });
      y += Math.max(height, 12) + 8;
    }
    y += 10;
    const row = (label: string, pence: number, bold = false) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11 : 9.5);
      doc.text(label, 330, y, { width: 130, align: "right" }).text(formatGBP(pence), cols.total, y, { width: 75, align: "right" });
      y += bold ? 18 : 15;
    };
    row("Subtotal", toPence(invoice.subtotal));
    if (toPence(invoice.discount) > 0) row("Discount", -toPence(invoice.discount));
    row("VAT", toPence(invoice.vatAmount));
    row("Total due", toPence(invoice.total), true);
    if (toPence(invoice.amountPaid) > 0) {
      row("Paid", -toPence(invoice.amountPaid));
      row("Balance", toPence(invoice.total) - toPence(invoice.amountPaid), true);
    }
    if (invoice.notes) {
      doc.font("Helvetica").fontSize(9).fillColor(navy).text(invoice.notes, 50, y + 20, { width: 495 });
    }
    doc.fontSize(7.5).fillColor("#65736e").text(`Generated by LECOVA · ${invoice.invoiceNumber}`, 50, 780, { width: 495, align: "center" });
    doc.end();
  });
}

