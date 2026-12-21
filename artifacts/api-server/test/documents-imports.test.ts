import { createRequire } from "node:module";
import { describe, expect, it, afterAll } from "vitest";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, documentsTable } from "@workspace/db";
import { app, newUser, todayISO } from "./helpers";
import { parseReceipt } from "../src/services/parse-receipt";
import { parseStatementTable } from "../src/services/parse-statement";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { shutdownOcr } from "../src/services/ocr";

const require = createRequire(import.meta.url);
afterAll(() => shutdownOcr());

function receiptPng(lines: string[]): Buffer {
  const { createCanvas } = require("@napi-rs/canvas");
  const c = createCanvas(700, 80 + lines.length * 55);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#000";
  g.font = "30px sans-serif";
  lines.forEach((t, i) => g.fillText(t, 30, 60 + i * 55));
  return c.toBuffer("image/png");
}

function pdf(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ margin: 40 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    build(doc);
    doc.end();
  });
}

const lines = (t: string) => t.split("\n").map((text) => ({ text, page: 1 }));

describe("receipt parsing", () => {
  it("extracts supplier, date, gross, net and VAT from receipt text", () => {
    const r = parseReceipt(lines("GREENWAY FUEL LTD\nVAT Reg No GB 123 4567 89\nDate: 14/05/2025\nUnleaded 40.00\nSubtotal 33.33\nVAT 20% 6.67\nTOTAL GBP 40.00\nCard payment 40.00"), "pdf_text", 1);
    expect(r).toMatchObject({ supplier: "GREENWAY FUEL LTD", date: "2025-05-14", gross: 40, net: 33.33, vat: 6.67, vatRate: 20, currency: "GBP", suggestedCategory: "Vehicle fuel and charging" });
    expect(r.warnings).toEqual([]);
  });

  it("flags non-GBP receipts, missing totals and inconsistent figures for review", () => {
    const r = parseReceipt(lines("Cafe Paris\n12 Mar 2025\nCroissant €3.50\nCoffee €2.80"), "ocr", 0.9);
    expect(r.currency).toBe("EUR");
    expect(r.warnings.join(" ")).toMatch(/EUR/);
    expect(r.warnings.join(" ")).toMatch(/largest amount/);
    const bad = parseReceipt(lines("Shop\n01/02/2025\nNet 10.00\nVAT 2.00\nTotal 15.00"), "pdf_text", 1);
    expect(bad.warnings.join(" ")).toMatch(/do not add up/);
  });

  it("never invents values when nothing is readable", () => {
    const r = parseReceipt(lines("~~~ ### ~~~"), "ocr", 0.2);
    expect(r).toMatchObject({ gross: null, date: null, vat: null });
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe("document capture workflow", () => {
  it("OCRs a photographed receipt, waits for review, and stores the original privately", async () => {
    const u = await newUser();
    const png = receiptPng(["HALFORDS STORES LTD", "Date: 03/06/2025", "Inner tube 12.00", "VAT 20% 2.00", "TOTAL 12.00"]);
    const up = await u.post("/api/documents").field("kind", "receipt").attach("file", png, { filename: "receipt.png", contentType: "image/png" });
    expect(up.status).toBe(201);
    expect(up.body.status).toBe("needs_review");
    expect(up.body.extraction.gross).toBe(12);
    expect(up.body.extraction.date).toBe("2025-06-03");
    expect(up.body.extraction.method).toBe("ocr");
    // Nothing is recorded until the user confirms.
    expect((await u.get("/api/transactions")).body).toHaveLength(0);

    // Same file again is recognised, not processed twice.
    const again = await u.post("/api/documents").attach("file", png, { filename: "copy.png", contentType: "image/png" });
    expect(again.status).toBe(200);
    expect(again.body.duplicateOf).toBe(up.body.id);

    // Stored encrypted at rest; served only to the owner.
    const [row] = await db.select().from(documentsTable).where(eq(documentsTable.id, up.body.id));
    expect(row.encrypted).toBe(true);
    const onDisk = await readFile(path.join("/var/tmp/lecova-test-uploads", row.storageKey));
    expect(onDisk.subarray(0, 4).toString()).toBe("LCV1");
    expect(onDisk.includes(png.subarray(100, 140))).toBe(false);
    const file = await u.get(`/api/documents/${up.body.id}/file`);
    expect(file.status).toBe(200);
    expect(Buffer.compare(file.body, png)).toBe(0);
    const other = await newUser();
    expect((await other.get(`/api/documents/${up.body.id}/file`)).status).toBe(404);
    expect((await request(app).get(`/api/documents/${up.body.id}/file`)).status).toBe(401);

    // User corrects and confirms.
    const confirm = await u.post(`/api/documents/${up.body.id}/confirm`).send({ date: "2025-06-03", description: "Inner tube", supplier: "Halfords", category: "Vehicle repairs and servicing", amount: 12, vatAmount: 2 });
    expect(confirm.status).toBe(201);
    expect(confirm.body.transaction.documentId).toBe(up.body.id);
    expect(confirm.body.document.status).toBe("confirmed");
    expect((await u.post(`/api/documents/${up.body.id}/confirm`).send({ date: "2025-06-03", description: "x", category: "Travel", amount: 12 })).status).toBe(409);
    expect((await u.get("/api/transactions")).body).toHaveLength(1);
  });

  it("reads PDF receipts with a text layer", async () => {
    const u = await newUser();
    const file = await pdf((d) => d.fontSize(12).text("SCREWFIX DIRECT LTD\nInvoice No: SF-88231\nDate 21/07/2025\nDrill bits 25.00\nSubtotal 25.00\nVAT 5.00\nTotal 30.00"));
    const up = await u.post("/api/documents").field("kind", "purchase_invoice").attach("file", file, { filename: "inv.pdf", contentType: "application/pdf" });
    expect(up.status).toBe(201);
    expect(up.body.extraction).toMatchObject({ method: "pdf_text", gross: 30, vat: 5, net: 25, invoiceNumber: "SF-88231", date: "2025-07-21" });
  });

  it("rejects files that are not what they claim to be", async () => {
    const u = await newUser();
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    expect((await u.post("/api/documents").attach("file", html, { filename: "receipt.jpg", contentType: "image/jpeg" })).status).toBe(415);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect((await u.post("/api/documents").attach("file", svg, { filename: "r.svg", contentType: "image/svg+xml" })).status).toBe(415);
    expect((await u.post("/api/documents")).status).toBe(400);
  });

  it("keeps the file and allows manual entry when extraction fails", async () => {
    const u = await newUser();
    // A valid PNG header with a corrupt body.
    const broken = Buffer.concat([receiptPng(["x"]).subarray(0, 64), Buffer.alloc(200, 1)]);
    const up = await u.post("/api/documents").attach("file", broken, { filename: "broken.png", contentType: "image/png" });
    expect(up.status).toBe(201);
    expect(up.body.status).toBe("failed");
    expect(up.body.extractionError).toBeTruthy();
    const confirm = await u.post(`/api/documents/${up.body.id}/confirm`).send({ date: "2025-06-03", description: "Manual entry", category: "Travel", amount: 4.5 });
    expect(confirm.status).toBe(201);
  });
});

const csv = `Account: 12345678,,,,
Date,Description,Paid out,Paid in,Balance
01/07/2025,Opening transfer,,,1000.00
02/07/2025,SHELL FUEL LONDON,45.00,,955.00
03/07/2025,UBER BV PAYMENT,,210.50,1165.50
04/07/2025,"=HYPERLINK(""http://evil"")",1.00,,1164.50
05/07/2025,EE MOBILE,20.00,,1144.50
`;

describe("bank statement import", () => {
  it("stages CSV rows for review, detects duplicates, and imports only approved rows", async () => {
    const u = await newUser();
    await u.post("/api/transactions").send({ kind: "expense", date: "2025-07-02", description: "Fuel already entered", category: "Vehicle fuel and charging", amount: 45 });
    const up = await u.post("/api/imports").attach("file", Buffer.from(csv), { filename: "statement.csv", contentType: "text/csv" });
    expect(up.status).toBe(201);
    const rows = up.body.rows;
    expect(rows).toHaveLength(4);
    expect(up.body.balanceCheck.ok).toBe(true);
    const fuel = rows.find((r: any) => r.description.startsWith("SHELL"));
    expect(fuel).toMatchObject({ moneyOut: 45, decision: "skip", duplicateReason: expect.stringMatching(/Same amount/) });
    const uber = rows.find((r: any) => r.description.startsWith("UBER"));
    expect(uber).toMatchObject({ moneyIn: 210.5, kind: "income", suggestedCategory: "Platform earnings", decision: "pending" });
    // Nothing has been created yet.
    expect((await u.get("/api/transactions")).body).toHaveLength(1);

    // Same file again is refused.
    expect((await u.post("/api/imports").attach("file", Buffer.from(csv), { filename: "again.csv", contentType: "text/csv" })).status).toBe(409);

    const ee = rows.find((r: any) => r.description.startsWith("EE"));
    await u.patch(`/api/imports/${up.body.id}/rows`).send({ rows: [{ id: uber.id, decision: "import" }, { id: ee.id, decision: "import", category: "Phone, internet & office costs" }] });
    const commit = await u.post(`/api/imports/${up.body.id}/commit`);
    expect(commit.status).toBe(200);
    expect(commit.body.created).toBe(2);
    const again = await u.post(`/api/imports/${up.body.id}/commit`);
    expect(again.body.created).toBe(0);
    expect((await u.get("/api/transactions")).body).toHaveLength(3);

    // Statement rows export safely to CSV (formula injection neutralised).
    const exp = await u.get(`/api/imports/${up.body.id}/export?format=csv`);
    expect(exp.status).toBe(200);
    expect(exp.text).toContain("'=HYPERLINK");
  });

  it("refuses to import approved rows that are incomplete", async () => {
    const u = await newUser();
    const up = await u.post("/api/imports").attach("file", Buffer.from(csv.replace("statement", "s2")), { filename: "s2.csv", contentType: "text/csv" });
    const hyper = up.body.rows.find((r: any) => r.description.includes("HYPERLINK"));
    await u.patch(`/api/imports/${up.body.id}/rows`).send({ rows: [{ id: hyper.id, decision: "import" }] });
    const commit = await u.post(`/api/imports/${up.body.id}/commit`);
    expect(commit.status).toBe(400);
    expect(commit.body.error).toBe("rows_incomplete");
  });

  it("reads Excel exports with a single signed amount column", async () => {
    const u = await newUser();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRow(["Transaction Date", "Merchant", "Amount"]);
    ws.addRow([new Date(Date.UTC(2025, 6, 10)), "ScrewFix", -18.99]);
    ws.addRow([new Date(Date.UTC(2025, 6, 11)), "Client payment", 250]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const up = await u.post("/api/imports").attach("file", buf, { filename: "export.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    expect(up.status).toBe(201);
    expect(up.body.rows.map((r: any) => [r.date, r.moneyIn, r.moneyOut])).toEqual([
      ["2025-07-10", null, 18.99],
      ["2025-07-11", 250, null],
    ]);
    expect(up.body.warnings.join(" ")).toMatch(/single amount column/);
  });

  it("reads multi-page text PDF statements and checks the balances", async () => {
    const u = await newUser();
    const file = await pdf((d) => {
      d.fontSize(10).text("Example Bank  Statement period 1 August 2025 to 31 August 2025");
      d.text("Balance brought forward   500.00");
      d.text("01 Aug  CARD PAYMENT TESCO   12.50   487.50");
      d.text("02 Aug  DELIVEROO PAYOUT   300.00   787.50");
      d.addPage();
      d.text("03 Aug  DIRECT DEBIT ZEGO INSURANCE   87.50   700.00");
      d.text("          POLICY 1234");
      d.text("Balance carried forward   700.00");
    });
    const up = await u.post("/api/imports").attach("file", file, { filename: "statement.pdf", contentType: "application/pdf" });
    expect(up.status).toBe(201);
    expect(up.body.rows.map((r: any) => [r.date, r.moneyIn, r.moneyOut, r.balance])).toEqual([
      ["2025-08-01", null, 12.5, 487.5],
      ["2025-08-02", 300, null, 787.5],
      ["2025-08-03", null, 87.5, 700],
    ]);
    expect(up.body.rows[2].description).toMatch(/POLICY 1234/);
    expect(up.body.openingBalance).toBe(500);
    expect(up.body.closingBalance).toBe(700);
    expect(up.body.balanceCheck.ok).toBe(true);
  });

  it("reads a scanned (image-only) PDF statement with OCR, at lower confidence", async () => {
    const u = await newUser();
    const image = receiptPng(["Balance brought forward 100.00", "04/09/2025 CARD PAYMENT SHELL 20.00 80.00", "05/09/2025 UBER PAYMENT 50.00 130.00", "Balance carried forward 130.00"]);
    const file = await pdf((d) => d.image(image, 20, 40, { width: 560 }));
    const up = await u.post("/api/imports").attach("file", file, { filename: "scan.pdf", contentType: "application/pdf" });
    expect(up.status).toBe(201);
    expect(up.body.sourceType).toBe("pdf");
    expect(up.body.rows.length).toBe(2);
    expect(up.body.rows[0]).toMatchObject({ date: "2025-09-04", moneyOut: 20 });
    expect(up.body.rows[1]).toMatchObject({ date: "2025-09-05", moneyIn: 50 });
    expect(up.body.warnings.join(" ")).toMatch(/OCR/);
  });

  it("explains when column headings cannot be found", () => {
    const r = parseStatementTable([["foo", "bar"], ["1", "2"]]);
    expect(r.rows).toHaveLength(0);
    expect(r.warnings[0]).toMatch(/column headings/);
  });
});

describe("exports", () => {
  it("exports transactions as CSV and Excel for the owner only", async () => {
    const u = await newUser();
    await u.post("/api/transactions").send({ kind: "expense", date: todayISO(), description: "+cmd|' /C calc'!A0", category: "Travel", amount: 3 });
    const c = await u.get("/api/exports/transactions?format=csv");
    expect(c.status).toBe(200);
    expect(c.headers["content-type"]).toMatch(/text\/csv/);
    expect(c.text).toContain("'+cmd");
    const x = await u.get("/api/exports/profit-and-loss?format=xlsx").buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe("PK");
    expect((await u.get("/api/exports/unknown")).status).toBe(400);
  });
});
