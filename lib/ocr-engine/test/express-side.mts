// Reads every dummy document with the API SERVER's existing code (Node
// Tesseract, unpdf, ExcelJS, Papa Parse) exactly as its upload routes do.
//   tsx express-side.mts <fixtures folder>
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { extractText, shutdownOcr } from "../../../artifacts/api-server/src/services/ocr";
import { balanceCheck, decodeCsv, parsePlatformStatement, parseReceipt, parseStatementTable, parseStatementText, worksheetRows, detectFileType } from "@workspace/doc-parsing";

const need = createRequire(new URL("../../../artifacts/api-server/package.json", import.meta.url));
const ExcelJS = need("exceljs");
const Papa = need("papaparse");

const dir = process.argv[2];
const truth = JSON.parse(readFileSync(path.join(dir, "truth.json"), "utf8"));
const out: Record<string, unknown> = {};
for (const [file, t] of Object.entries<any>(truth)) {
  const buf = readFileSync(path.join(dir, file));
  const detected = detectFileType(new Uint8Array(buf), file)!;
  const started = performance.now();
  if (t.op === "receipt") {
    const text = await extractText(buf, detected.mimeType, 5);
    const e = parseReceipt(text.lines, text.method, text.confidence);
    if (t.kind === "platform_statement") e.platform = parsePlatformStatement(e.text);
    out[file] = { result: e, ms: Math.round(performance.now() - started) };
  } else {
    let statement;
    if (detected.category === "csv") statement = parseStatementTable(Papa.parse(decodeCsv(new Uint8Array(buf)), { skipEmptyLines: true }).data.slice(0, 20000));
    else if (detected.category === "xlsx") { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); statement = parseStatementTable(worksheetRows(wb.worksheets[0])); }
    else { const text = await extractText(buf, detected.mimeType, 15); statement = parseStatementText(text.lines, text.method !== "pdf_text"); }
    out[file] = { result: { sourceType: detected.category, statement, balanceCheck: balanceCheck(statement) }, ms: Math.round(performance.now() - started) };
  }
  process.stdout.write(".");
}
await shutdownOcr();
writeFileSync(path.join(dir, "express.json"), JSON.stringify(out, null, 1));
console.log(`\nAPI server read ${Object.keys(out).length} documents`);
