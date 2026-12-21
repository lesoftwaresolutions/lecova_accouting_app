/**
 * "exports" Edge Function: the CSV and Excel downloads and invoice PDFs that
 * the API server produces, from the caller's own Supabase data (read as that
 * user, so Row Level Security applies). Uses the API server's own sheet
 * layouts and invoice drawing code, so the files are the same. Read-only,
 * apart from an audit entry for each download.
 *
 *   GET /exports/<dataset>?format=csv|xlsx&taxYear | from&to
 *         dataset: transactions, mileage, invoices, platform-earnings, profit-and-loss
 *                                                     (API: /exports/<dataset>)
 *   GET /exports/imports/<batch id>?format=csv|xlsx   (API: /imports/:id/export)
 *   GET /exports/invoices/<invoice id>/pdf            (API: /invoices/:id/pdf)
 *
 * Header X-Business-Id picks the business, as with the API server.
 */
// Browser builds: no file system or Node APIs are needed.
import ExcelJS from "exceljs";
import { PDFDocument, registerStdFonts } from "pdfkit";
import Helvetica from "pdfkit/standard-fonts/Helvetica";
import HelveticaBold from "pdfkit/standard-fonts/HelveticaBold";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Business, Invoice, Mileage, PlatformEarning, Transaction, Vehicle } from "@workspace/db";
import { profitAndLoss } from "../../../artifacts/api-server/src/services/ledger-core";
import {
  EXPORT_DATASETS,
  UNKNOWN_EXPORT,
  invoicesSheet,
  mileageSheet,
  platformSheet,
  profitAndLossSheet,
  statementSheet,
  transactionsSheet,
  type ExportDataset,
} from "../../../artifacts/api-server/src/services/export-sheets";
import { drawInvoice, invoicePdfFilename, invoicePdfOptions } from "../../../artifacts/api-server/src/services/invoice-pdf";
import { toCsv, xlsxBytes, type Sheet } from "../../../artifacts/api-server/src/lib/tabular";
import { userClient } from "./shared/auth";
import { HttpError, badRequest, corsHeaders, serveWith } from "./shared/http";
import { param, range } from "./shared/params";
import { all, resolveBusiness, supabaseLedgerSource, toRow } from "./shared/supabase-source";

registerStdFonts(Helvetica, HelveticaBold);

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const UUID_RE = /^[0-9a-f-]{36}$/i;

function download(req: Request, body: BodyInit, type: string, filename: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...corsHeaders(req),
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function sheetFile(req: Request, format: string, filename: string, sheets: Sheet[]): Promise<Response> {
  if (format === "xlsx") return download(req, (await xlsxBytes(ExcelJS, sheets)) as BodyInit, XLSX, `${filename}.xlsx`);
  return download(req, toCsv(sheets[0]), "text/csv; charset=utf-8", `${filename}.csv`);
}

async function logExport(sb: SupabaseClient, businessId: string, entity: string, entityId: string, details: Record<string, unknown>) {
  const { error } = await sb.rpc("log_export", { p_business_id: businessId, p_entity: entity, p_entity_id: entityId, p_details: details });
  if (error) {
    console.error("export audit failed", error.code);
    throw new HttpError(500, "server_error", "Something went wrong. Please try again.");
  }
}

function pdfBytes(business: Business, invoice: Invoice): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument(invoicePdfOptions(invoice) as never);
    const chunks: Uint8Array[] = [];
    doc.on("data", (c: Uint8Array) => chunks.push(c));
    doc.on("end", () => {
      const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) {
        out.set(c, at);
        at += c.length;
      }
      resolve(out);
    });
    doc.on("error", reject);
    drawInvoice(doc, business, invoice);
    doc.end();
  });
}

async function datasetSheets(sb: SupabaseClient, business: Business, dataset: ExportDataset, from: string, to: string): Promise<Sheet[]> {
  const id = business.id;
  switch (dataset) {
    case "transactions":
      return [transactionsSheet(await all<Transaction>("accounting_transactions", () =>
        sb.from("accounting_transactions").select("*").eq("business_id", id).gte("date", from).lte("date", to)
          .is("deleted_at", null).order("date").order("created_at").order("id")))];
    case "mileage": {
      const [rows, vehicles] = await Promise.all([
        all<Mileage>("mileage_logs", () =>
          sb.from("mileage_logs").select("*").eq("business_id", id).gte("date", from).lte("date", to)
            .is("deleted_at", null).order("date").order("created_at").order("id")),
        all<Vehicle>("vehicles", () => sb.from("vehicles").select("*").eq("business_id", id).order("id")),
      ]);
      return [mileageSheet(rows, vehicles)];
    }
    case "invoices":
      return [invoicesSheet(await all<Invoice>("invoices", () =>
        sb.from("invoices").select("*").eq("business_id", id).gte("issue_date", from).lte("issue_date", to)
          .order("issue_date").order("invoice_number").order("id")))];
    case "platform-earnings":
      return [platformSheet(await all<PlatformEarning>("platform_earnings", () =>
        sb.from("platform_earnings").select("*").eq("business_id", id).gte("period_end", from).lte("period_end", to)
          .is("deleted_at", null).order("period_end", { ascending: false }).order("created_at", { ascending: false }).order("id")))];
    case "profit-and-loss":
      return [profitAndLossSheet(await profitAndLoss(supabaseLedgerSource(sb), business, from, to))];
  }
}

export const handler = serveWith(async (req) => {
  if (req.method !== "GET") throw new HttpError(405, "method_not_allowed", "Use GET.");
  const url = new URL(req.url);
  // The path seen here starts with the function name (/exports/...).
  const path = url.pathname.replace(/^.*?\/exports(?=\/|$)/, "").replace(/\/+$/, "") || "/";
  const format = param(url, "format") === "xlsx" ? "xlsx" : "csv";

  const pdf = /^\/invoices\/([^/]+)\/pdf$/.exec(path);
  const statement = /^\/imports\/([^/]+)$/.exec(path);
  const dataset = /^\/([a-z-]+)$/.exec(path);
  if (!pdf && !statement && !dataset) throw new HttpError(404, "not_found", "Not found");

  const { sb, userId } = await userClient(req);
  const { business } = await resolveBusiness(sb, userId, req.headers.get("x-business-id"));

  if (pdf) {
    if (!UUID_RE.test(pdf[1])) throw new HttpError(404, "not_found", "Record not found");
    const { data, error } = await sb.from("invoices").select("*").eq("id", pdf[1]).eq("business_id", business.id).maybeSingle();
    if (error) throw new HttpError(500, "server_error", "Could not load the invoice. Please try again.");
    if (!data) throw new HttpError(404, "not_found", "Invoice not found");
    const invoice = toRow<Invoice>("invoices", data);
    await logExport(sb, business.id, "invoice", invoice.id, { format: "pdf" });
    return download(req, (await pdfBytes(business, invoice)) as BodyInit, "application/pdf", invoicePdfFilename(invoice));
  }

  if (statement) {
    if (!UUID_RE.test(statement[1])) throw new HttpError(404, "not_found", "Record not found");
    const { data, error } = await sb.from("import_batches").select("*").eq("id", statement[1]).eq("business_id", business.id).maybeSingle();
    if (error) throw new HttpError(500, "server_error", "Could not load the import. Please try again.");
    if (!data) throw new HttpError(404, "not_found", "Import not found");
    const batch = toRow<Record<string, unknown>>("import_batches", data);
    const rows = await all<Record<string, unknown>>("import_rows", () =>
      sb.from("import_rows").select("*").eq("batch_id", batch.id as string).order("row_index").order("id"));
    await logExport(sb, business.id, "import_batch", String(batch.id), { format });
    return sheetFile(req, format, `lecova-statement-${String(batch.id).slice(0, 8)}`, [statementSheet(batch as never, rows as never)]);
  }

  const name = dataset![1];
  if (!(EXPORT_DATASETS as readonly string[]).includes(name)) throw badRequest(UNKNOWN_EXPORT);
  const r = range(url, business);
  const sheets = await datasetSheets(sb, business, name as ExportDataset, r.from, r.to);
  await logExport(sb, business.id, "export", name, { format, from: r.from, to: r.to });
  return sheetFile(req, format, `lecova-${name}-${r.from}_to_${r.to}`, sheets);
});
