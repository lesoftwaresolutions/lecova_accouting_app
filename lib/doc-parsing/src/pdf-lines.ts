import type { TextLine } from "./types";

export interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
}

/** Rebuilds visual lines from pdf.js text items using their y coordinates. */
export function pdfItemsToLines(items: PdfTextItem[], page: number): TextLine[] {
  const rows = new Map<number, { x: number; str: string; w: number }[]>();
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;
    const y = Math.round(item.transform[5] / 3) * 3;
    const x = item.transform[4];
    const list = rows.get(y) ?? [];
    list.push({ x, str: item.str, w: item.width });
    rows.set(y, list);
  }
  const lines: TextLine[] = [];
  for (const y of [...rows.keys()].sort((a, b) => b - a)) {
    const sorted = rows.get(y)!.sort((a, b) => a.x - b.x);
    let text = "";
    let lastEnd = -Infinity;
    for (const it of sorted) {
      // Wide horizontal gaps become two spaces so columns stay separable.
      text += text ? (it.x - lastEnd > 12 ? "  " : " ") : "";
      text += it.str.trim();
      lastEnd = it.x + it.w;
    }
    lines.push({ text, page });
  }
  return lines;
}

/** Same rule as the API server: enough text means the PDF has a usable text layer. */
export function hasTextLayer(lines: TextLine[], pages: number): boolean {
  const chars = lines.reduce((s, l) => s + l.text.length, 0);
  return chars >= 40 * Math.min(pages, 3) || chars > 400;
}

/** Splits OCR output into trimmed, non-empty lines. */
export function ocrTextToLines(text: string, page: number): TextLine[] {
  return text
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => ({ text: t, page }));
}
