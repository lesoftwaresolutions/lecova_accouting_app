import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { createCanvas } from "@napi-rs/canvas";
import { detectFileType } from "@workspace/doc-parsing";
import { validateUpload } from "../src/lib/uploads";

// The shared detector (used by the Supabase upload check) must agree with the
// API server's existing check, apart from two deliberate tightenings.

/** Minimal ZIP writer (stored entries) for test archives. */
function zip(entries: Record<string, string>): Buffer {
  const enc = new TextEncoder();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const n = Buffer.from(enc.encode(name));
    const data = Buffer.from(enc.encode(content));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    locals.push(local, n, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

async function pdf(): Promise<Buffer> {
  const doc = new PDFDocument();
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  doc.text("Dummy statement");
  doc.end();
  await new Promise((r) => doc.on("end", r));
  return Buffer.concat(chunks);
}

async function xlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Sheet1").addRow(["Date", "Description", "Amount"]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function image(mime: "image/png" | "image/jpeg" | "image/webp"): Buffer {
  const c = createCanvas(40, 20);
  c.getContext("2d").fillRect(0, 0, 10, 10);
  return c.toBuffer(mime as "image/png");
}

const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(4), Buffer.from("mif1heic"), Buffer.alloc(64)]);
const tiff = Buffer.concat([Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0, 0, 0]), Buffer.alloc(64)]);

async function express(buffer: Buffer, name: string) {
  try {
    const v = await validateUpload({ buffer, originalname: name } as Express.Multer.File, ["image", "pdf", "csv", "xlsx"]);
    return { category: v.category, mimeType: v.mimeType };
  } catch {
    return null;
  }
}

describe("shared file type detector", () => {
  it("agrees with the API server on accepted and refused files", async () => {
    const cases: [string, Buffer, string][] = [
      ["png", image("image/png"), "a.png"],
      ["jpeg", image("image/jpeg"), "a.jpg"],
      ["webp", image("image/webp"), "a.webp"],
      ["heic", heic, "a.heic"],
      ["tiff", tiff, "a.tiff"],
      ["pdf", await pdf(), "a.pdf"],
      ["xlsx", await xlsx(), "a.xlsx"],
      ["csv", Buffer.from("Date,Description,Amount\n01/04/2025,Dummy,-4.50\n"), "a.csv"],
      ["latin-1 csv", Buffer.from([0x44, 0x61, 0x74, 0x65, 0x2c, 0xa3, 0x31, 0x0a]), "a.csv"],
      ["html named .jpg", Buffer.from("<!doctype html><html><script>alert(1)</script></html>"), "a.jpg"],
      ["svg named .png", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "a.png"],
      ["html named .csv", Buffer.from("a,b\n<script>alert(1)</script>\n"), "a.csv"],
      ["program named .pdf", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]), "a.pdf"],
      ["program named .csv", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200, 0x41)]), "a.csv"],
      ["gif", Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(40)]), "a.gif"],
      ["gzip named .csv", Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0]), Buffer.alloc(40, 0x41)]), "a.csv"],
      ["text with NUL named .csv", Buffer.from("a,b\n\0\0\0"), "a.csv"],
      ["text named .exe", Buffer.from("a,b\n1,2\n"), "a.exe"],
      ["plain zip named .zip", zip({ "notes.txt": "hello" }), "a.zip"],
      ["empty file", Buffer.alloc(0), "a.csv"],
    ];
    for (const [label, buffer, name] of cases) {
      const ours = detectFileType(new Uint8Array(buffer), name);
      const theirs = buffer.length ? await express(buffer, name) : null;
      expect({ label, ours }).toEqual({ label, ours: theirs });
    }
  });

  it("is stricter than the API server for disguised or macro workbooks", async () => {
    const plainZipNamedXlsx = zip({ "notes.txt": "hello" });
    expect(await express(plainZipNamedXlsx, "a.xlsx")).not.toBeNull(); // the API server accepted these
    expect(detectFileType(new Uint8Array(plainZipNamedXlsx), "a.xlsx")).toBeNull();
    const macro = zip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/vbaProject.bin": "x" });
    expect(detectFileType(new Uint8Array(macro), "a.xlsx")).toBeNull();
    const minimal = zip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>" });
    expect(detectFileType(new Uint8Array(minimal), "a.xlsx")?.category).toBe("xlsx");
  });

  it("never trusts the file name for media types", () => {
    const png = new Uint8Array(image("image/png"));
    expect(detectFileType(png, "statement.csv")?.mimeType).toBe("image/png");
    expect(detectFileType(png, "x.exe")?.mimeType).toBe("image/png");
  });
});

describe("platform statement period", () => {
  it("reads both dates when the period is on one line", async () => {
    const { parsePlatformStatement } = await import("@workspace/doc-parsing");
    const p = parsePlatformStatement("Uber Eats\nPeriod: 01/09/2025 - 07/09/2025\nFares £312.40\nTotal payout £289.30");
    expect([p.periodStart, p.periodEnd]).toEqual(["2025-09-01", "2025-09-07"]);
    const q = parsePlatformStatement("Deliveroo\nWeek starting 01/09/2025\nPaid on 09/09/2025");
    expect([q.periodStart, q.periodEnd]).toEqual(["2025-09-01", "2025-09-09"]);
  });
});
