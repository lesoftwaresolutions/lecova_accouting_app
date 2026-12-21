/** The part of an ExcelJS worksheet that statement reading uses. */
export interface WorksheetLike {
  eachRow(options: { includeEmpty: boolean }, callback: (row: { values: unknown }) => void): void;
}

/**
 * Cell values of the first worksheet, as the API server reads them: formula
 * results and rich-text values are reduced to their value; at most 20,000 rows.
 */
export function worksheetRows(ws: WorksheetLike | undefined): unknown[][] {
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
