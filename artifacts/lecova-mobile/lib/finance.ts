import { api, newClientRef } from '@/lib/api';
import type { JourneyDto, TransactionDto } from '@workspace/contracts';

export type TransactionKind = 'income' | 'expense';

export interface TransactionRecord {
  id: string;
  date: string;
  kind: TransactionKind;
  description: string;
  category: string;
  amountPence: number;
  allowable: boolean;
  source: string;
  taxYear: string;
}

export interface MileageRecord {
  id: string;
  date: string;
  purpose: string;
  miles: number;
  amountPence: number;
  taxYear: string;
}

export interface BusinessProfile {
  email: string;
  businessName: string;
}

export type NewTransaction = Omit<TransactionRecord, 'id'>;
export type NewMileageRecord = Omit<MileageRecord, 'id'>;

export function todayISODate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function taxYearForDate(dateValue: string): string {
  const date = new Date(`${dateValue}T12:00:00`);
  const year = date.getFullYear();
  const taxYearStartsThisCalendarYear = date >= new Date(year, 3, 6);
  const startYear = taxYearStartsThisCalendarYear ? year : year - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

export function currentTaxYear(): string {
  return taxYearForDate(todayISODate());
}

export function isInTaxYear(dateValue: string, taxYear: string): boolean {
  const startYear = Number(taxYear.slice(0, 4));
  return (
    Number.isFinite(startYear) &&
    dateValue >= `${startYear}-04-06` &&
    dateValue < `${startYear + 1}-04-06`
  );
}

export function formatTaxYear(taxYear: string): string {
  const [start, end] = taxYear.split('-');
  return start && end ? `${start} / ${end}` : taxYear;
}

export function formatPence(amountPence: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
  }).format(amountPence / 100);
}

/**
 * HMRC simplified mileage for cars and vans: the higher rate applies to the
 * first 10,000 business miles in the tax year, then 25p. The higher rate is
 * 45p up to 2025-26 and 55p from 2026-27 (rates checked 21 December 2026).
 * Records without a vehicle type use the car/van rates; the reports apply the
 * right rule per vehicle type.
 */
export function higherMileageRatePence(taxYear: string): number {
  return Number(taxYear.slice(0, 4)) >= 2026 ? 55 : 45;
}

export function calculateMileageClaimPence(
  miles: number,
  priorYearMiles: number,
  taxYear: string = currentTaxYear(),
): number {
  const firstBandMiles = Math.max(0, Math.min(miles, 10_000 - priorYearMiles));
  const remainingMiles = Math.max(0, miles - firstBandMiles);
  return Math.round(firstBandMiles * higherMileageRatePence(taxYear) + remainingMiles * 25);
}

export async function listTransactions(_uid: string): Promise<TransactionRecord[]> {
  const rows = await api<TransactionDto[]>('/transactions?limit=2000');
  return rows.map((t) => ({
    id: t.id,
    date: t.date,
    kind: t.kind,
    description: t.description,
    category: t.category,
    amountPence: Math.round(t.amount * 100),
    allowable: t.allowable,
    source: t.source ?? '',
    taxYear: t.taxYear,
  }));
}

export async function listMileage(_uid: string): Promise<MileageRecord[]> {
  // The API keeps the claim per vehicle (see the mileage summary), not per journey.
  const rows = await api<JourneyDto[]>('/journeys');
  return rows.filter((j) => j.isBusiness).map((j) => ({ id: j.id, date: j.date, purpose: j.purpose, miles: j.miles, amountPence: 0, taxYear: j.taxYear }));
}

export async function addTransaction(
  _uid: string,
  transaction: NewTransaction,
  options: { clientRef?: string; confirmDuplicate?: boolean } = {},
): Promise<void> {
  await api('/transactions', {
    idempotent: true,
    body: {
      kind: transaction.kind,
      date: transaction.date,
      description: transaction.description,
      category: transaction.category,
      amount: Math.round(transaction.amountPence) / 100,
      allowable: transaction.kind === 'expense' ? transaction.allowable : undefined,
      source: transaction.source || 'LECOVA mobile',
      clientRef: options.clientRef ?? newClientRef(),
      confirmDuplicate: options.confirmDuplicate,
    },
  });
}

export async function addMileage(
  _uid: string,
  mileage: NewMileageRecord,
  options: { clientRef?: string; vehicleId?: string | null } = {},
): Promise<void> {
  await api('/journeys', {
    idempotent: true,
    body: { date: mileage.date, purpose: mileage.purpose, miles: mileage.miles, vehicleId: options.vehicleId ?? null, clientRef: options.clientRef ?? newClientRef() },
  });
}

export async function getBusinessProfile(_uid: string): Promise<BusinessProfile> {
  const me = await api<{ profile: { email: string | null }; businesses: { name: string }[] }>('/me');
  return { email: me.profile.email ?? '', businessName: me.businesses[0]?.name ?? '' };
}

export async function updateBusinessName(
  _uid: string,
  businessName: string,
): Promise<void> {
  await api('/businesses/current', { method: 'PATCH', body: { name: businessName.trim() } });
}
