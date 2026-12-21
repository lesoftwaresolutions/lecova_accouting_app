/**
 * Bank statement extraction. Produces candidate rows for review; nothing here
 * creates transactions. Supports:
 *  - CSV / Excel exports (column headings detected automatically)
 *  - PDF statements with a text layer, and scanned PDFs via OCR (lower confidence)
 */
import { DATE_PATTERN, findAmounts, parseUkDate } from "./parse-common";
import type { TextLine } from "./types";

export interface ParsedStatementRow {
  date: string | null;
  description: string;
  moneyIn: number | null; // pence
  moneyOut: number | null; // pence
  balance: number | null; // pence
  confidence: number;
  issues: string[];
  raw: unknown;
}

export interface ParsedStatement {
  rows: ParsedStatementRow[];
  openingBalance: number | null;
  closingBalance: number | null;
  warnings: string[];
}

const SYNONYMS: Record<string, RegExp> = {
  date: /^(transaction\s+)?date$|^(posted|posting|value|completed|booking)\s+date$|^date\s+(posted|of\s+transaction)$/i,
  description: /^(description|details|transaction\s+(description|details)|narrative|merchant|payee|name|memo|reference|particulars|counter\s*party)$/i,
  amount: /^(amount|value|transaction\s+amount|amount\s*\(gbp\)|amount\s*£|net\s+amount)$/i,
  in: /^(paid\s+in|money\s+in|credit|credits|in|credit\s+amount|deposits?|receipts?)(\s*\(?£\)?)?$/i,
  out: /^(paid\s+out|money\s+out|debit|debits|out|debit\s+amount|withdrawals?|payments?)(\s*\(?£\)?)?$/i,
  balance: /^(balance|running\s+balance|balance\s*\(gbp\)|balance\s*£)$/i,
  type: /^(type|transaction\s+type|dr\/cr|cr\/dr)$/i,
};

function parseMoney(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 100) : null;
  const s = String(value).trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s) || /\bDR$/i.test(s);
  const digits = s.replace(/[^\d.]/g, "");
  if (!/\d/.test(digits)) return null;
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (negative ? -1 : 1);
}

function parseCellDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && value > 20000 && value < 80000) {
    // Excel serial date
    return new Date(Date.UTC(1899, 11, 30) + value * 86_400_000).toISOString().slice(0, 10);
  }
  if (typeof value === "string") return parseUkDate(value)?.date ?? null;
  return null;
}

export function parseStatementTable(table: unknown[][]): ParsedStatement {
  const warnings: string[] = [];
  let headerIndex = -1;
  let map: Record<string, number> = {};
  for (let i = 0; i < Math.min(table.length, 25); i++) {
    const cells = table[i].map((c) => String(c ?? "").trim());
    const found: Record<string, number> = {};
    cells.forEach((c, idx) => {
      for (const [key, re] of Object.entries(SYNONYMS)) if (found[key] === undefined && re.test(c)) found[key] = idx;
    });
    if (found.date !== undefined && (found.amount !== undefined || found.in !== undefined || found.out !== undefined)) {
      headerIndex = i;
      map = found;
      break;
    }
  }
  if (headerIndex < 0) {
    return {
      rows: [],
      openingBalance: null,
      closingBalance: null,
      warnings: ["Could not find the column headings (for example Date, Description, Amount or Paid in / Paid out). Check the file is a bank statement export."],
    };
  }
  if (map.description === undefined) warnings.push("No description column was found.");
  if (map.amount !== undefined && map.in === undefined && map.out === undefined) {
    warnings.push("This file has a single amount column: positive amounts are treated as money in and negative as money out. Some card providers use the opposite convention; check a few rows.");
  }
  const rows: ParsedStatementRow[] = [];
  let skipped = 0;
  for (const raw of table.slice(headerIndex + 1)) {
    const cell = (key: string) => (map[key] === undefined ? undefined : raw[map[key]]);
    const date = parseCellDate(cell("date"));
    const description = String(cell("description") ?? "").replace(/\s+/g, " ").trim();
    let moneyIn: number | null = null;
    let moneyOut: number | null = null;
    const issues: string[] = [];
    if (map.in !== undefined || map.out !== undefined) {
      const i = parseMoney(cell("in"));
      const o = parseMoney(cell("out"));
      if (i) moneyIn = Math.abs(i);
      if (o) moneyOut = Math.abs(o);
    }
    if (moneyIn === null && moneyOut === null && map.amount !== undefined) {
      const a = parseMoney(cell("amount"));
      const type = String(cell("type") ?? "").toUpperCase();
      if (a !== null && a !== 0) {
        if (/\bCR|CREDIT\b/.test(type)) moneyIn = Math.abs(a);
        else if (/\bDR|DEBIT\b/.test(type)) moneyOut = Math.abs(a);
        else if (a > 0) moneyIn = a;
        else moneyOut = -a;
      }
    }
    const balance = parseMoney(cell("balance"));
    if (moneyIn === null && moneyOut === null) {
      // Balance-only lines (opening balance, "balance brought forward") and blank rows.
      if (raw.some((c) => String(c ?? "").trim())) skipped++;
      continue;
    }
    if (!date) issues.push("Date could not be read");
    rows.push({
      date,
      description,
      moneyIn,
      moneyOut,
      balance,
      confidence: issues.length ? 0.5 : 0.98,
      issues,
      raw: raw.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c)),
    });
  }
  if (skipped) warnings.push(`${skipped} line(s) without an amount (for example opening or closing balance lines) were skipped.`);
  return { rows, openingBalance: null, closingBalance: null, warnings };
}

const OPENING_RE = /\b(opening\s+balance|balance\s+brought\s+forward|brought\s+forward|previous\s+balance|start\s+balance)\b/i;
const CLOSING_RE = /\b(closing\s+balance|balance\s+carried\s+forward|carried\s+forward|new\s+balance|end\s+balance)\b/i;
const NOISE_RE = /^(page\s+\d+|continued|sort\s+code|account\s+(number|no)|statement\s+(date|period|number)|date\s+description|date\s+payment\s+type|iban|bic|swift|www\.|.*\bfinancial services\b.*|.*\bregistered in\b.*)/i;

export function parseStatementText(lines: TextLine[], ocr: boolean): ParsedStatement {
  const warnings: string[] = [];
  const all = lines.map((l) => l.text).join("\n");
  const yearMatch = /\b(20\d{2})\b/.exec(all);
  let year = yearMatch ? Number(yearMatch[1]) : new Date().getUTCFullYear();
  let openingBalance: number | null = null;
  let closingBalance: number | null = null;
  const rows: ParsedStatementRow[] = [];
  let currentDate: string | null = null;
  let lastMonth = 0;

  for (const { text: rawText } of lines) {
    const text = rawText.replace(/\s{3,}/g, "  ").trim();
    if (!text) continue;
    const amounts = findAmounts(text);
    if (OPENING_RE.test(text) && amounts.length) {
      openingBalance ??= amounts[amounts.length - 1].pence * (amounts[amounts.length - 1].marker === "DR" ? -1 : 1);
      continue;
    }
    if (CLOSING_RE.test(text) && amounts.length) {
      closingBalance = amounts[amounts.length - 1].pence * (amounts[amounts.length - 1].marker === "DR" ? -1 : 1);
      continue;
    }
    if (NOISE_RE.test(text)) continue;
    const head = text.slice(0, 20);
    const dateMatch = new RegExp(DATE_PATTERN.source).exec(head);
    const parsedDate = dateMatch && dateMatch.index <= 3 ? parseUkDate(head, year) : null;
    if (parsedDate) {
      const month = Number(parsedDate.date.slice(5, 7));
      // Statement crossing a year end (Dec -> Jan) without years printed.
      if (!/\d{4}|\/\d{2}\b/.test(head.slice(parsedDate.index, parsedDate.index + parsedDate.length)) && lastMonth === 12 && month === 1) {
        year += 1;
        parsedDate.date = `${year}${parsedDate.date.slice(4)}`;
      }
      lastMonth = month;
      currentDate = parsedDate.date;
    }
    if (!amounts.length) {
      // A wrapped description line belongs to the previous transaction.
      const prev = rows[rows.length - 1];
      if (prev && !parsedDate && text.length < 80) prev.description = `${prev.description} ${text}`.trim().slice(0, 240);
      continue;
    }
    if (!currentDate) continue;
    const start = parsedDate ? parsedDate.index + parsedDate.length : 0;
    const description = text.slice(start, amounts[0].index).replace(/\s+/g, " ").trim();
    const issues: string[] = [];
    let amount = Math.abs(amounts[0].pence);
    let balance: number | null = null;
    if (amounts.length >= 2) {
      const last = amounts[amounts.length - 1];
      balance = last.pence * (last.marker === "DR" ? -1 : 1);
      if (amounts.length >= 3) issues.push("More than two amounts on this line; check the amount");
    }
    let moneyIn: number | null = null;
    let moneyOut: number | null = null;
    const prevBalance = rows.length ? rows[rows.length - 1].balance : openingBalance;
    const marker = amounts[0].marker;
    if (balance !== null && prevBalance !== null && prevBalance + amount === balance) moneyIn = amount;
    else if (balance !== null && prevBalance !== null && prevBalance - amount === balance) moneyOut = amount;
    else if (marker === "CR") moneyIn = amount;
    else if (marker === "DR" || amounts[0].pence < 0) moneyOut = amount;
    else if (/\b(paid in|credit|deposit|transfer from|faster payment received|bgc|refund)\b/i.test(description)) moneyIn = amount;
    else if (/\b(card payment|direct debit|dd|standing order|so|atm|cash withdrawal|purchase|pos|bill payment|transfer to)\b/i.test(description)) moneyOut = amount;
    else issues.push("Could not tell if this is money in or out");
    if (amount === 0) issues.push("Zero amount");
    rows.push({
      date: currentDate,
      description: description || "(no description)",
      moneyIn,
      moneyOut,
      balance,
      confidence: Math.max(0.2, (ocr ? 0.7 : 0.9) - issues.length * 0.3),
      issues,
      raw: text,
    });
    amount = 0;
  }
  if (!rows.length) {
    warnings.push(
      ocr
        ? "No transactions could be read from this scanned statement. Try a clearer scan, or download a CSV export from your bank."
        : "No transaction lines were recognised in this PDF. If your bank offers a CSV or Excel export, that is the most reliable option.",
    );
  }
  if (ocr && rows.length) warnings.push("This statement was read with OCR. Check every amount and date before importing.");
  return { rows, openingBalance, closingBalance, warnings };
}

/** Opening balance + money in − money out should equal the closing balance. */
export function balanceCheck(parsed: ParsedStatement): { ok: boolean; message: string } | null {
  if (parsed.openingBalance === null || parsed.closingBalance === null) {
    const withBalance = parsed.rows.filter((r) => r.balance !== null);
    if (withBalance.length < 2) return null;
    let mismatches = 0;
    for (let i = 1; i < parsed.rows.length; i++) {
      const prev = parsed.rows[i - 1].balance;
      const cur = parsed.rows[i];
      if (prev === null || cur.balance === null) continue;
      const delta = (cur.moneyIn ?? 0) - (cur.moneyOut ?? 0);
      if (prev + delta !== cur.balance) mismatches++;
    }
    return mismatches === 0
      ? { ok: true, message: "Every running balance agrees with the amounts read." }
      : { ok: false, message: `${mismatches} row(s) do not agree with the running balance. Check those rows (they may be in date order rather than statement order).` };
  }
  const sumIn = parsed.rows.reduce((s, r) => s + (r.moneyIn ?? 0), 0);
  const sumOut = parsed.rows.reduce((s, r) => s + (r.moneyOut ?? 0), 0);
  const expected = parsed.openingBalance + sumIn - sumOut;
  const diff = parsed.closingBalance - expected;
  return diff === 0
    ? { ok: true, message: "Opening balance plus money in, minus money out, equals the closing balance." }
    : { ok: false, message: `The amounts read differ from the closing balance by £${(Math.abs(diff) / 100).toFixed(2)}. Some rows may be missing or misread.` };
}
