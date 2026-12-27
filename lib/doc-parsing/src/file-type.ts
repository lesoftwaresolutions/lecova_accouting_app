/**
 * Identifies an uploaded file by its CONTENT (magic bytes), never by the name
 * or the type the browser declared. Same accepted set as the API server:
 * photos (JPEG, PNG, WebP, HEIC/HEIF, TIFF), PDF, Excel (.xlsx) and CSV.
 * Everything else (HTML, SVG, scripts, programs, archives, macro workbooks)
 * is refused. Used by the server-side upload check and, for early friendly
 * errors, by the on-device reader.
 */
export type FileCategory = "image" | "pdf" | "csv" | "xlsx";

export interface DetectedFile {
  category: FileCategory;
  mimeType: string;
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const startsWith = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));

function detectImageOrPdf(b: Uint8Array): DetectedFile | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return { category: "image", mimeType: "image/jpeg" };
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { category: "image", mimeType: "image/png" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { category: "image", mimeType: "image/webp" };
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a])) return { category: "image", mimeType: "image/tiff" };
  if (ascii(b, 4, 8) === "ftyp") {
    const brand = ascii(b, 8, 12);
    if (["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(brand)) return { category: "image", mimeType: "image/heic" };
    if (["mif1", "msf1"].includes(brand)) return { category: "image", mimeType: "image/heif" };
    return null; // other ISO media files (video, AVIF) are not accepted
  }
  if (ascii(b, 0, 5) === "%PDF-") return { category: "pdf", mimeType: "application/pdf" };
  return null;
}

/** Entry names from a ZIP file's central directory (the index at its end). */
export function zipEntryNames(b: Uint8Array): string[] | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // End of central directory record: within the last 64 KB + 22 bytes.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const names: string[] = [];
  for (let n = 0; n < count && n < 5000; n++) {
    if (p + 46 > b.length || view.getUint32(p, true) !== 0x02014b50) return null;
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    names.push(new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen)));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function detectXlsx(b: Uint8Array): DetectedFile | null | "refused" {
  if (!startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return null;
  const names = zipEntryNames(b);
  if (!names) return "refused";
  const lower = names.map((n) => n.toLowerCase());
  if (!lower.includes("[content_types].xml") || !lower.includes("xl/workbook.xml")) return "refused";
  // Macro-enabled workbooks and embedded programs are never accepted.
  if (lower.some((n) => n.endsWith("vbaproject.bin") || n.endsWith(".exe") || n.endsWith(".dll") || n.includes("activex"))) return "refused";
  return { category: "xlsx", mimeType: XLSX_MIME };
}

/** CSV has no magic bytes: plain text, no NUL bytes, no markup, named .csv or .txt. */
function looksLikeCsv(b: Uint8Array, filename: string): boolean {
  if (!/\.(csv|txt)$/i.test(filename)) return false;
  const sample = b.subarray(0, 64 * 1024);
  if (sample.length === 0) return false;
  let control = 0;
  for (const c of sample) {
    if (c === 0) return false;
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d && c !== 0x0c) control++;
  }
  if (control > sample.length / 100) return false;
  let text = "";
  for (let i = 0; i < sample.length; i += 8192) text += String.fromCharCode(...sample.subarray(i, i + 8192));
  return !/<\s*(script|html|svg|iframe|object|embed)/i.test(text);
}

/** Returns the detected type, or null when the file is not an accepted type. */
export function detectFileType(bytes: Uint8Array, filename: string): DetectedFile | null {
  if (bytes.length === 0) return null;
  const media = detectImageOrPdf(bytes);
  if (media) return media;
  const xlsx = detectXlsx(bytes);
  if (xlsx === "refused") return null;
  if (xlsx) return xlsx;
  // Any other recognisable binary signature is refused before the CSV check.
  if (startsWith(bytes, [0x4d, 0x5a]) || startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46]) || startsWith(bytes, [0x1f, 0x8b]) || ascii(bytes, 0, 4) === "GIF8") return null;
  if (looksLikeCsv(bytes, filename)) return { category: "csv", mimeType: "text/csv" };
  return null;
}

/** Which kinds of document accept which file types (as the API server's upload routes). */
export const ACCEPTED_BY_KIND: Record<string, FileCategory[]> = {
  bank_statement: ["csv", "xlsx", "pdf"],
  receipt: ["image", "pdf"],
  purchase_invoice: ["image", "pdf"],
  platform_statement: ["image", "pdf"],
  vehicle: ["image", "pdf"],
  other: ["image", "pdf"],
};

const NAMES: Record<FileCategory, string> = { image: "photo (JPEG, PNG, WebP, HEIC)", pdf: "PDF", csv: "CSV", xlsx: "Excel (.xlsx)" };

export function unsupportedMessage(kind: string): string {
  const allowed = ACCEPTED_BY_KIND[kind] ?? ["image", "pdf"];
  return `This file type is not supported here. Upload a ${allowed.map((a) => NAMES[a]).join(", ")}.`;
}
