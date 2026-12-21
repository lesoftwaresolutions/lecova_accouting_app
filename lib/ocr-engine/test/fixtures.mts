// Generates DUMMY receipts and bank statements (made-up businesses and
// amounts) plus the values a correct reading should find. No real documents.
//   tsx fixtures.mts <output folder>
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const need = createRequire(new URL("../../../artifacts/api-server/package.json", import.meta.url));
const { createCanvas } = need("@napi-rs/canvas");
const PDFDocument = need("pdfkit");
const ExcelJS = need("exceljs");

const out = process.argv[2];
if (!out) throw new Error("output folder required");
mkdirSync(out, { recursive: true });
const truth: Record<string, unknown> = {};

// Seeded randomness so every run produces the same files.
let seed = 20261221;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

interface Receipt {
  name: string; supplier: string; lines: string[]; items: [string, number][]; date: string; dateText: string; vat: boolean; totalLabel?: string;
}
const money = (p: number) => `£${(p / 100).toFixed(2)}`;
function receiptText(r: Receipt): { rows: string[]; gross: number; vat: number | null; net: number | null } {
  const gross = r.items.reduce((s, [, p]) => s + p, 0);
  const vat = r.vat ? Math.round(gross / 6) : null;
  const rows = [r.supplier, ...r.lines, `Date: ${r.dateText}`, ""];
  for (const [d, p] of r.items) rows.push(`${d.padEnd(22)}${money(p).padStart(10)}`);
  rows.push("");
  if (vat !== null) {
    rows.push(`${"SUBTOTAL".padEnd(22)}${money(gross - vat).padStart(10)}`);
    rows.push(`${"VAT 20%".padEnd(22)}${money(vat).padStart(10)}`);
  }
  rows.push(`${(r.totalLabel ?? "TOTAL").padEnd(22)}${money(gross).padStart(10)}`);
  rows.push(`${"Card payment".padEnd(22)}${money(gross).padStart(10)}`);
  rows.push("", "Thank you for your custom");
  return { rows, gross, vat, net: vat === null ? null : gross - vat };
}

interface Style { font: string; size: number; width: number; rotate?: number; noise?: number; background?: string; ink?: string; scale?: number; format: "png" | "jpeg" | "webp"; quality?: number }
function render(rows: string[], s: Style): Buffer {
  const lh = Math.round(s.size * 1.45);
  const h = rows.length * lh + 80;
  const scale = s.scale ?? 1;
  const c = createCanvas(Math.round((s.width + 120) * scale), Math.round((h + 120) * scale));
  const g = c.getContext("2d");
  g.fillStyle = s.background ?? "#ffffff";
  g.fillRect(0, 0, c.width, c.height);
  g.save();
  g.scale(scale, scale);
  g.translate(60 + s.width / 2, 60 + h / 2);
  g.rotate(((s.rotate ?? 0) * Math.PI) / 180);
  g.translate(-s.width / 2, -h / 2);
  g.fillStyle = "#fcfcf8";
  g.fillRect(0, 0, s.width, h);
  g.fillStyle = s.ink ?? "#111111";
  g.font = `${s.size}px "${s.font}"`;
  rows.forEach((t, i) => g.fillText(t, 24, 40 + i * lh));
  g.restore();
  if (s.noise) {
    const img = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (rand() - 0.5) * s.noise;
      img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
  }
  return c.toBuffer(s.format === "png" ? "image/png" : `image/${s.format}`, s.quality);
}

async function pdfOf(draw: (d: any) => void): Promise<Buffer> {
  return new Promise((res) => {
    const d = new PDFDocument({ size: "A4", margin: 40 });
    const ch: Buffer[] = [];
    d.on("data", (c: Buffer) => ch.push(c));
    d.on("end", () => res(Buffer.concat(ch)));
    draw(d);
    d.end();
  });
}

const receipts: [Receipt, Style][] = [
  [{ name: "r01-fuel-clean", supplier: "DUMMY FUEL STATION LTD", lines: ["12 Example Road, Testtown", "VAT Reg No: GB 123 4567 89"], items: [["Unleaded 32.10L", 4820], ["Car wash", 600]], date: "2025-08-14", dateText: "14/08/2025 07:42", vat: true },
    { font: "DejaVu Sans", size: 22, width: 520, format: "png" }],
  [{ name: "r02-cafe-mono-jpeg", supplier: "Testtown Cafe Stores", lines: ["1 Sample Street"], items: [["Flat white", 340], ["Toastie", 495]], date: "2025-09-03", dateText: "03/09/2025", vat: false },
    { font: "DejaVu Sans Mono", size: 20, width: 480, format: "jpeg", quality: 70 }],
  [{ name: "r03-phone-photo", supplier: "EXAMPLE CYCLE PARTS LTD", lines: ["Unit 4, Demo Park", "VAT Reg No: GB 987 6543 21"], items: [["Inner tube 700c", 799], ["Brake pads", 1450], ["Chain lube", 650]], date: "2025-07-21", dateText: "21/07/2025", vat: true },
    { font: "DejaVu Sans", size: 26, width: 600, rotate: 1.5, noise: 40, background: "#9a9a92", scale: 2.6, format: "jpeg", quality: 80 }],
  [{ name: "r04-thermal-small", supplier: "MOCK MOBILE SHOP LTD", lines: ["VAT Reg No: GB 111 2222 33"], items: [["SIM top-up", 1000], ["Phone case", 1299]], date: "2025-10-02", dateText: "02/10/25 12:01", vat: true },
    { font: "DejaVu Sans Mono", size: 15, width: 360, format: "png" }],
  [{ name: "r05-grand-total", supplier: "PRETEND HARDWARE LIMITED", lines: ["VAT Reg No: GB 555 6666 77"], items: [["Hi-vis vest", 899], ["Thermal gloves", 1250], ["Delivery bag strap", 499]], date: "2025-11-11", dateText: "11/11/2025", vat: true, totalLabel: "GRAND TOTAL" },
    { font: "Carlito", size: 24, width: 520, format: "png" }],
  [{ name: "r06-webp", supplier: "SAMPLE STATIONERY LTD", lines: ["VAT Reg No: GB 222 3333 44"], items: [["Printer ink", 2399], ["A4 paper", 450]], date: "2025-06-30", dateText: "30/06/2025", vat: true },
    { font: "DejaVu Serif", size: 22, width: 520, format: "webp", quality: 85 }],
  [{ name: "r07-month-name", supplier: "DEMO PARKING LTD", lines: ["Car park 7"], items: [["Parking 3 hours", 750]], date: "2025-09-03", dateText: "3 Sep 2025", vat: false },
    { font: "DejaVu Sans", size: 24, width: 500, format: "png" }],
  [{ name: "r08-low-contrast", supplier: "TRIAL TYRES LTD", lines: ["VAT Reg No: GB 333 4444 55"], items: [["Tyre fitting", 2500], ["Valve", 300]], date: "2025-05-19", dateText: "19/05/2025", vat: true },
    { font: "DejaVu Sans", size: 22, width: 520, ink: "#8a8a8a", format: "jpeg", quality: 85 }],
  [{ name: "r09-rotated", supplier: "IMAGINARY TOOLS LTD", lines: ["VAT Reg No: GB 444 5555 66"], items: [["Screwdriver set", 1599], ["Cable ties", 299]], date: "2025-12-01", dateText: "01.12.2025", vat: true },
    { font: "DejaVu Sans", size: 24, width: 520, rotate: 3, format: "png" }],
  [{ name: "r10-freemono", supplier: "FICTIONAL PRINT SHOP LTD", lines: ["VAT Reg No: GB 666 7777 88"], items: [["Flyers x500", 4500], ["Design fee", 2000]], date: "2025-04-28", dateText: "28/04/2025", vat: true },
    { font: "FreeMono", size: 22, width: 560, format: "png" }],
];

for (const [r, style] of receipts) {
  const t = receiptText(r);
  const file = `${r.name}.${style.format === "jpeg" ? "jpg" : style.format}`;
  writeFileSync(path.join(out, file), render(t.rows, style));
  truth[file] = { op: "receipt", kind: "receipt", supplierHas: r.supplier.split(" ")[0], date: r.date, gross: t.gross / 100, vat: t.vat === null ? null : t.vat / 100 };
}

// Receipt as a PDF with a text layer, and the same receipt scanned into a PDF.
{
  const [r] = receipts[0];
  const t = receiptText(r);
  writeFileSync(path.join(out, "r11-text.pdf"), await pdfOf((d) => { d.font("Courier").fontSize(11); for (const row of t.rows) d.text(row); }));
  truth["r11-text.pdf"] = { op: "receipt", kind: "receipt", method: "pdf_text", supplierHas: "DUMMY", date: r.date, gross: t.gross / 100, vat: t.vat! / 100 };
  const png = render(t.rows, { font: "DejaVu Sans", size: 22, width: 520, format: "png" });
  writeFileSync(path.join(out, "r12-scanned.pdf"), await pdfOf((d) => d.image(png, 40, 40, { width: 400 })));
  truth["r12-scanned.pdf"] = { op: "receipt", kind: "receipt", method: "pdf_ocr", supplierHas: "DUMMY", date: r.date, gross: t.gross / 100, vat: t.vat! / 100 };
}

// Delivery platform weekly statement (photo).
{
  const rows = ["Uber Eats", "Weekly statement", "Period: 01/09/2025 - 07/09/2025", "", "Fares                  £312.40", "Tips                    £22.00", "Service fee             £45.10", "", "Total payout           £289.30"];
  writeFileSync(path.join(out, "p01-platform.png"), render(rows, { font: "DejaVu Sans", size: 22, width: 520, format: "png" }));
  truth["p01-platform.png"] = { op: "receipt", kind: "platform_statement", platform: { platform: "uber_eats", periodStart: "2025-09-01", periodEnd: "2025-09-07", grossEarnings: 312.4, tips: 22, fees: 45.1, payout: 289.3 } };
}

// Bank statement: 30 dummy rows; CSV, Excel, text PDF and scanned PDF.
const stmt: { date: string; desc: string; out: number | null; in: number | null; balance: number }[] = [];
{
  let bal = 125000;
  const descs = ["DUMMY FUEL STATION", "UBER EATS PAYOUT", "TESTTOWN CAFE", "MOCK MOBILE TOPUP", "DELIVEROO PAYOUT", "PRETEND HARDWARE", "SAMPLE INSURANCE CO", "DEMO PARKING"];
  for (let i = 0; i < 30; i++) {
    const income = descs[i % descs.length].includes("PAYOUT");
    const amount = Math.round(500 + rand() * (income ? 40000 : 8000));
    bal += income ? amount : -amount;
    const d = new Date(Date.UTC(2025, 8, 1 + i));
    stmt.push({ date: d.toISOString().slice(0, 10), desc: `${descs[i % descs.length]} REF${1000 + i}`, out: income ? null : amount, in: income ? amount : null, balance: bal });
  }
}
const uk = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const p2 = (p: number | null) => (p === null ? "" : (p / 100).toFixed(2));
const stmtTruth = { op: "statement", rows: stmt.map((r) => ({ date: r.date, moneyIn: r.in, moneyOut: r.out, balance: r.balance })), openingBalance: 125000 };
writeFileSync(path.join(out, "s01-statement.csv"),
  "Transaction Date,Transaction Description,Debit Amount,Credit Amount,Balance\n" + stmt.map((r) => `${uk(r.date)},${r.desc},${p2(r.out)},${p2(r.in)},${p2(r.balance)}`).join("\n") + "\n");
truth["s01-statement.csv"] = stmtTruth;
{
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Statement");
  ws.addRow(["Date", "Description", "Paid out", "Paid in", "Balance"]);
  for (const r of stmt) ws.addRow([uk(r.date), r.desc, r.out === null ? null : r.out / 100, r.in === null ? null : r.in / 100, r.balance / 100]);
  writeFileSync(path.join(out, "s02-statement.xlsx"), Buffer.from(await wb.xlsx.writeBuffer()));
  truth["s02-statement.xlsx"] = stmtTruth;
}
const stmtLines = ["DUMMY BANK PLC - Business account statement", "Account: Dummy Rider (not a real account)", "", `Opening balance ${p2(125000)}`, "",
  "Date        Description                    Paid out     Paid in      Balance",
  ...stmt.map((r) => `${uk(r.date)}  ${r.desc.padEnd(28)} ${p2(r.out).padStart(10)}  ${p2(r.in).padStart(10)}  ${p2(r.balance).padStart(10)}`),
  "", `Closing balance ${p2(stmt[stmt.length - 1].balance)}`];
writeFileSync(path.join(out, "s03-statement-text.pdf"), await pdfOf((d) => { d.font("Courier").fontSize(8.5); for (const l of stmtLines) d.text(l); }));
truth["s03-statement-text.pdf"] = { ...stmtTruth, method: "pdf_text" };
{
  const img = render(stmtLines, { font: "DejaVu Sans Mono", size: 17, width: 1500, format: "png" });
  writeFileSync(path.join(out, "s04-statement-scanned.pdf"), await pdfOf((d) => d.image(img, 20, 20, { width: 555 })));
  truth["s04-statement-scanned.pdf"] = { ...stmtTruth, method: "pdf_ocr" };
}

writeFileSync(path.join(out, "truth.json"), JSON.stringify(truth, null, 1));
console.log(`wrote ${Object.keys(truth).length} dummy documents to ${out}`);
