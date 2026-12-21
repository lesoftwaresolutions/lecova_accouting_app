export const money = (value: number | null | undefined = 0) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(value ?? 0);

export const shortDate = (value: string | null | undefined) =>
  value ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : '—';

export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
}

/** UK tax year (6 April to 5 April) containing a date, e.g. "2025-26". */
export function taxYearFor(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const start = m > 4 || (m === 4 && d >= 6) ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function currentTaxYear() {
  return taxYearFor(todayISO());
}

export function recentTaxYears(count = 4) {
  const start = Number(currentTaxYear().slice(0, 4));
  return Array.from({ length: count }, (_, i) => {
    const y = start - i;
    return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
  });
}

export const taxYearLabel = (ty: string) => ty.replace('-', ' / ');

export function numberOrNull(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
