/**
 * Money helpers. All arithmetic is done in integer pence to avoid floating
 * point drift; the database stores numeric(12,2) pounds.
 */

/** Parse a numeric DB value ("12.30"), number or null into integer pence. */
export function toPence(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return Math.round(value * 100);
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const [whole, fraction = ""] = trimmed.replace(/^[-+]/, "").split(".");
  const pence = Number(whole || "0") * 100 + Number((fraction + "00").slice(0, 2));
  return negative ? -pence : pence;
}

/** Integer pence -> numeric string for the database ("12.30"). */
export function penceToDb(pence: number): string {
  const negative = pence < 0;
  const abs = Math.abs(Math.round(pence));
  return `${negative ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Integer pence -> pounds number for JSON responses. */
export function penceToPounds(pence: number): number {
  return Math.round(pence) / 100;
}

/** Nullable DB numeric -> pounds number or null. */
export function dbToPoundsOrNull(value: string | null | undefined): number | null {
  return value === null || value === undefined ? null : penceToPounds(toPence(value));
}

export function dbToPounds(value: string | null | undefined): number {
  return penceToPounds(toPence(value));
}

/** Pounds (validated, max 2dp) -> numeric string. */
export function poundsToDb(pounds: number): string {
  return penceToDb(Math.round(pounds * 100));
}

/** Apply a business-use percentage to an amount in pence (rounded half-up). */
export function applyPercent(pence: number, percent: number): number {
  return Math.round((pence * percent) / 100);
}

export function formatGBP(pence: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
}
