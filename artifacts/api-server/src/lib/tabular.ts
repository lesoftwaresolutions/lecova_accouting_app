import ExcelJS from "exceljs";

export type Cell = string | number | boolean | null | undefined;
export interface Sheet {
  name: string;
  columns: { header: string; key: string; width?: number; money?: boolean }[];
  rows: Record<string, Cell>[];
}

/**
 * Neutralise spreadsheet formula injection: text that starts with = + - @ or a
 * control character is prefixed with an apostrophe. Numbers are left alone.
 */
export function safeText(value: Cell): Cell {
  if (typeof value !== "string") return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function toCsv(sheet: Sheet): string {
  const esc = (v: Cell) => {
    const s = v === null || v === undefined ? "" : String(safeText(v));
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [sheet.columns.map((c) => esc(c.header)).join(",")];
  for (const row of sheet.rows) lines.push(sheet.columns.map((c) => esc(row[c.key])).join(","));
  // BOM so Excel opens UTF-8 (£ signs) correctly.
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export async function toXlsx(sheets: Sheet[]): Promise<Buffer> {
  return Buffer.from(await xlsxBytes(ExcelJS, sheets));
}

/** The workbook as bytes. ExcelJS is passed in so the Edge Function can use its browser build. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function xlsxBytes(Excel: any, sheets: Sheet[]): Promise<Uint8Array> {
  const wb = new Excel.Workbook();
  wb.creator = "LECOVA";
  wb.created = new Date();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name.slice(0, 31));
    ws.columns = sheet.columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 18 }));
    for (const row of sheet.rows) {
      const clean: Record<string, Cell> = {};
      for (const c of sheet.columns) clean[c.key] = safeText(row[c.key]);
      ws.addRow(clean);
    }
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    sheet.columns.forEach((c, i) => {
      if (c.money) ws.getColumn(i + 1).numFmt = '"£"#,##0.00;[Red]-"£"#,##0.00';
    });
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
