import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { api, apiMode, newClientRef } from '@/lib/api';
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

function requireDatabase(): Firestore {
  if (!db) {
    throw new Error('Firebase is not configured for this app yet.');
  }
  return db;
}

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
 * The legacy (Firestore) records have no vehicle type, so car/van rates are
 * used; the shared API applies the right rule per vehicle type instead.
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

function userCollection(uid: string, collectionName: 'transactions' | 'mileage') {
  return collection(requireDatabase(), 'users', uid, collectionName);
}

export async function listTransactions(uid: string): Promise<TransactionRecord[]> {
  if (apiMode) {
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
  const result = await getDocs(
    query(userCollection(uid, 'transactions'), orderBy('date', 'desc')),
  );
  return result.docs.map(
    (item) => ({ id: item.id, ...item.data() }) as TransactionRecord,
  );
}

export async function listMileage(uid: string): Promise<MileageRecord[]> {
  if (apiMode) {
    // The API keeps the claim per vehicle (see the mileage summary), not per journey.
    const rows = await api<JourneyDto[]>('/journeys');
    return rows.filter((j) => j.isBusiness).map((j) => ({ id: j.id, date: j.date, purpose: j.purpose, miles: j.miles, amountPence: 0, taxYear: j.taxYear }));
  }
  const result = await getDocs(
    query(userCollection(uid, 'mileage'), orderBy('date', 'desc')),
  );
  return result.docs.map(
    (item) => ({ id: item.id, ...item.data() }) as MileageRecord,
  );
}

export async function addTransaction(
  uid: string,
  transaction: NewTransaction,
  options: { clientRef?: string; confirmDuplicate?: boolean } = {},
): Promise<void> {
  if (apiMode) {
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
    return;
  }
  await addDoc(userCollection(uid, 'transactions'), {
    ...transaction,
    amountPence: Math.round(transaction.amountPence),
    createdAt: serverTimestamp(),
  });
}

export async function addMileage(
  uid: string,
  mileage: NewMileageRecord,
  options: { clientRef?: string; vehicleId?: string | null } = {},
): Promise<void> {
  if (apiMode) {
    await api('/journeys', {
      idempotent: true,
      body: { date: mileage.date, purpose: mileage.purpose, miles: mileage.miles, vehicleId: options.vehicleId ?? null, clientRef: options.clientRef ?? newClientRef() },
    });
    return;
  }
  await addDoc(userCollection(uid, 'mileage'), {
    ...mileage,
    amountPence: Math.round(mileage.amountPence),
    createdAt: serverTimestamp(),
  });
}

export async function getBusinessProfile(uid: string): Promise<BusinessProfile> {
  if (apiMode) {
    const me = await api<{ profile: { email: string | null }; businesses: { name: string }[] }>('/me');
    return { email: me.profile.email ?? '', businessName: me.businesses[0]?.name ?? '' };
  }
  const profile = await getDoc(doc(requireDatabase(), 'users', uid));
  if (!profile.exists()) {
    return { email: '', businessName: '' };
  }
  const data = profile.data();
  return {
    email: typeof data.email === 'string' ? data.email : '',
    businessName: typeof data.businessName === 'string' ? data.businessName : '',
  };
}

export async function updateBusinessName(
  uid: string,
  businessName: string,
): Promise<void> {
  if (apiMode) {
    await api('/businesses/current', { method: 'PATCH', body: { name: businessName.trim() } });
    return;
  }
  await updateDoc(doc(requireDatabase(), 'users', uid), {
    businessName: businessName.trim(),
    updatedAt: serverTimestamp(),
  });
}
