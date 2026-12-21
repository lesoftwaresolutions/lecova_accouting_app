const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += y >= 70 ? 1900 : 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
}

export const DATE_PATTERN =
  /\b(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})\b|\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3,9})\.?(?:[\s\-,]+(\d{2,4}))?\b/;

/** Parses UK-style dates (day first). Returns ISO date or null. */
export function parseUkDate(text: string, fallbackYear?: number): { date: string; index: number; length: number } | null {
  const re = new RegExp(DATE_PATTERN.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let out: string | null = null;
    if (m[1]) out = iso(Number(m[3]), Number(m[2]), Number(m[1]));
    else if (m[4]) out = iso(Number(m[4]), Number(m[5]), Number(m[6]));
    else if (m[7]) {
      const month = MONTHS[m[8].toLowerCase()];
      if (month) {
        const year = m[9] ? Number(m[9]) : fallbackYear;
        if (year) out = iso(year, month, Number(m[7]));
      }
    }
    if (out) return { date: out, index: m.index, length: m[0].length };
  }
  return null;
}

/** Money amounts in a line: £1,234.56 · 1234.56 · (12.50) · 12.50- · 12.50CR. Requires 2 decimals. */
export const AMOUNT_PATTERN = /(\(?-?\s?[£$€]?\s?\d{1,3}(?:,\d{3})*(?:\.\d{2})\)?|\(?-?\s?[£$€]?\s?\d+\.\d{2}\)?)(\s?(?:CR|DR|-))?(?![\d%])/gi;

export function findAmounts(text: string): { pence: number; raw: string; index: number; marker: string | null }[] {
  const out: { pence: number; raw: string; index: number; marker: string | null }[] = [];
  const re = new RegExp(AMOUNT_PATTERN.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[1];
    if (!/\.\d{2}\)?$/.test(raw.trim())) continue;
    const negative = /^\(|^-|\)$/.test(raw.trim()) || /-/.test(m[2] ?? "");
    const digits = raw.replace(/[^\d.]/g, "");
    const [whole, frac = "00"] = digits.split(".");
    const pence = Number(whole) * 100 + Number(frac.slice(0, 2).padEnd(2, "0"));
    if (!Number.isFinite(pence)) continue;
    const marker = (m[2] ?? "").trim().toUpperCase() || null;
    out.push({ pence: negative ? -pence : pence, raw: m[0], index: m.index, marker });
  }
  return out;
}

export function detectCurrency(text: string): string {
  if (/€|\bEUR\b/.test(text)) return "EUR";
  if (/\$|\bUSD\b/.test(text)) return "USD";
  return "GBP";
}
