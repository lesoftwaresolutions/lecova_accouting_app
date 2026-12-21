import { createHash } from "node:crypto";
import multer from "multer";
import { fileTypeFromBuffer } from "file-type";
import { HttpError } from "./http";

export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB ?? 15) * 1024 * 1024;

/** Memory upload, single file, size-limited. Files are never written with the user's name. */
export const singleUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10, fieldSize: 10_000 },
}).single("file");

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/tiff"]);
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export interface ValidatedFile {
  buffer: Buffer;
  mimeType: string;
  filename: string;
  sha256: string;
  category: "image" | "pdf" | "csv" | "xlsx";
}

/**
 * Validates by CONTENT (magic bytes), not by the client's declared type or
 * extension. Only images, PDFs, CSV and XLSX are accepted; HTML, SVG, scripts
 * and archives are rejected.
 */
export async function validateUpload(file: Express.Multer.File | undefined, allowed: ValidatedFile["category"][]): Promise<ValidatedFile> {
  if (!file || !file.buffer?.length) throw new HttpError(400, "no_file", "Choose a file to upload.");
  const buffer = file.buffer;
  const filename = (file.originalname || "upload").replace(/[^\w.\- ()]/g, "_").slice(0, 120);
  const detected = await fileTypeFromBuffer(buffer);
  let category: ValidatedFile["category"] | null = null;
  let mimeType = "";
  if (detected) {
    if (IMAGE_TYPES.has(detected.mime)) {
      category = "image";
      mimeType = detected.mime;
    } else if (detected.mime === "application/pdf") {
      category = "pdf";
      mimeType = detected.mime;
    } else if (detected.mime === XLSX || (detected.ext === "zip" && /\.xlsx$/i.test(filename))) {
      category = "xlsx";
      mimeType = XLSX;
    }
  } else if (/\.(csv|txt)$/i.test(filename)) {
    // CSV has no magic bytes: require valid UTF-8 (or Latin-1) text with no NUL bytes or markup.
    const sample = buffer.subarray(0, 64 * 1024);
    if (!sample.includes(0) && !/<\s*(script|html|svg|iframe)/i.test(sample.toString("latin1"))) {
      category = "csv";
      mimeType = "text/csv";
    }
  }
  if (!category || !allowed.includes(category)) {
    const names = { image: "photo (JPEG, PNG, WebP, HEIC)", pdf: "PDF", csv: "CSV", xlsx: "Excel (.xlsx)" };
    throw new HttpError(415, "unsupported_file", `This file type is not supported here. Upload a ${allowed.map((a) => names[a]).join(", ")}.`);
  }
  return { buffer, mimeType, filename, sha256: createHash("sha256").update(buffer).digest("hex"), category };
}
