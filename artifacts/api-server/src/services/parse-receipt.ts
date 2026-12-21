/**
 * Receipt / purchase-invoice field extraction from OCR or PDF text.
 * Heuristic and deliberately cautious: every value is a suggestion the user
 * reviews before anything is saved. Missing values stay null.
 */
import type { DocumentExtraction } from "@workspace/contracts";
import { suggestExpenseCategory } from "../lib/categories";
import { todayISO, addDays } from "../lib/periods";
import { detectCurrency, findAmounts, parseUkDate } from "./parse-common";
import type { TextLine } from "./ocr";

const TOTAL_RE = /\b(grand\s+total|total\s+(?:due|to\s+pay|paid|amount|gbp|inc\.?\s*vat|including\s+vat)|amount\s+(?:due|paid)|balance\s+due|total|to\s+pay|card\s+payment|paid\s+by\s+card)\b/i;
const SUBTOTAL_RE = /\b(sub[\s-]?total|net\s+(?:total|amount)?|total\s+(?:ex|excl\.?|excluding)\s*vat|goods\s+value)\b/i;
const VAT_RE = /\b(vat|v\.a\.t\.?|tax)\b/i;
const IGNORE_SUPPLIER = /\b(receipt|invoice|tax invoice|vat|tel|phone|www\.|http|@|date|time|till|cashier|order|table|welcome|thank|customer|copy)\b/i;

export function parseReceipt(lines: TextLine[], method: DocumentExtraction["method"], ocrConfidence: number): DocumentExtraction {
  const texts = lines.map((l) => l.text.replace(/\s+/g, " ").trim()).filter(Boolean);
  const all = texts.join("\n");
  const warnings: string[] = [];

  // Supplier: an early line with letters, preferring company suffixes.
  const candidates = texts.slice(0, 8).filter((t) => /[A-Za-z]{3}/.test(t) && t.length <= 60 && !IGNORE_SUPPLIER.test(t) && !findAmounts(t).length);
  const supplier = candidates.find((t) => /\b(ltd|limited|plc|llp|& co|stores?)\b/i.test(t)) ?? candidates[0] ?? null;

  // Date: first valid date not in the future.
  let date: string | null = null;
  const latest = addDays(todayISO(), 1);
  for (const t of texts) {
    const d = parseUkDate(t, Number(todayISO().slice(0, 4)));
    if (d && d.date <= latest) {
      date = d.date;
      break;
    }
  }
  if (!date) warnings.push("No date was found. Please enter the date on the receipt.");

  const invoiceMatch = /\b(?:invoice|inv|receipt|ref)\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})\b/i.exec(all);
  const invoiceNumber = invoiceMatch && /\d/.test(invoiceMatch[1]) ? invoiceMatch[1] : null;

  let gross: number | null = null;
  let net: number | null = null;
  let vat: number | null = null;
  let vatRate: number | null = null;

  for (const t of texts) {
    const amounts = findAmounts(t).filter((a) => a.pence > 0);
    if (!amounts.length) continue;
    const last = amounts[amounts.length - 1].pence;
    if (SUBTOTAL_RE.test(t)) net ??= last;
    else if (VAT_RE.test(t) && !TOTAL_RE.test(t.replace(VAT_RE, ""))) {
      const rate = /(\d{1,2}(?:\.\d)?)\s?%/.exec(t);
      if (rate) vatRate ??= Number(rate[1]);
      // On "VAT 20% 6.67" the last amount is the VAT; ignore lines that only state the rate.
      if (vat === null && !(amounts.length === 1 && rate && t.indexOf(rate[0]) > t.indexOf(amounts[0].raw))) vat = last;
    } else if (TOTAL_RE.test(t)) {
      gross = Math.max(gross ?? 0, last);
    }
  }
  if (vatRate === null) {
    const rate = /\bvat\b[^\n%]{0,20}?(\d{1,2}(?:\.\d)?)\s?%/i.exec(all);
    if (rate) vatRate = Number(rate[1]);
  }

  if (gross === null) {
    const amounts = texts.flatMap((t) => findAmounts(t)).filter((a) => a.pence > 0);
    if (amounts.length) {
      gross = Math.max(...amounts.map((a) => a.pence));
      warnings.push("No 'total' line was found; the largest amount was used. Please check the total.");
    } else {
      warnings.push("No amounts were found. Please enter the amounts manually.");
    }
  }
  if (gross !== null && vat !== null && net === null) net = gross - vat;
  if (gross !== null && net !== null && vat === null && net <= gross) vat = gross - net;
  if (gross !== null && vat === null && vatRate !== null && vatRate > 0) {
    vat = Math.round((gross * vatRate) / (100 + vatRate));
    net = gross - vat;
    warnings.push(`VAT was calculated from the ${vatRate}% rate shown. Check it against the receipt.`);
  }
  if (gross !== null && net !== null && vat !== null && Math.abs(net + vat - gross) > 2) {
    warnings.push("The net, VAT and total amounts do not add up. Please check them.");
  }
  if (vat !== null && gross !== null && vat > gross) {
    vat = null;
    warnings.push("A VAT amount larger than the total was ignored.");
  }

  const currency = detectCurrency(all);
  if (currency !== "GBP") warnings.push(`This looks like a ${currency} receipt. LECOVA records GBP; convert the amount before saving.`);
  if (method !== "pdf_text" && ocrConfidence < 0.6) warnings.push("The image was hard to read. Check every value carefully.");
  if (vat && !/\bvat\s*(?:reg|registration|no|number)/i.test(all)) {
    warnings.push("No VAT registration number was found. You can only reclaim VAT with a valid VAT receipt.");
  }

  const lineItems: { description: string; amount: number }[] = [];
  for (const t of texts) {
    if (TOTAL_RE.test(t) || SUBTOTAL_RE.test(t) || VAT_RE.test(t) || /change|cash|card|visa|mastercard|contactless/i.test(t)) continue;
    const amounts = findAmounts(t);
    if (amounts.length !== 1 || amounts[0].pence <= 0) continue;
    const description = t.slice(0, amounts[0].index).replace(/[£\s]+$/, "").trim();
    if (description.length >= 2 && /[A-Za-z]/.test(description)) lineItems.push({ description: description.slice(0, 120), amount: amounts[0].pence / 100 });
    if (lineItems.length >= 30) break;
  }

  const found = [supplier, date, gross].filter((v) => v !== null).length;
  const confidence = Math.round(Math.min(1, (method === "pdf_text" ? 0.95 : ocrConfidence) * (0.4 + 0.2 * found)) * 100) / 100;
  const description = supplier ? `${supplier}${lineItems[0] ? ` – ${lineItems[0].description}` : ""}`.slice(0, 200) : lineItems[0]?.description ?? null;

  return {
    method,
    confidence,
    supplier,
    date,
    invoiceNumber,
    gross: gross === null ? null : gross / 100,
    net: net === null ? null : net / 100,
    vat: vat === null ? null : vat / 100,
    vatRate,
    currency,
    description,
    lineItems,
    suggestedCategory: suggestExpenseCategory(all),
    warnings,
    text: all.slice(0, 8000),
  };
}
