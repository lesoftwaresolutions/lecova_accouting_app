import { useMemo, useState, type FormEvent } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, PAYMENT_METHODS, type DuplicateWarning, type TransactionDto, type VehicleDto, type ContactDto } from '@workspace/contracts';
import { ApiError, api, newClientRef } from '@/lib/api';
import { money, numberOrNull, shortDate, todayISO } from '@/lib/format';
import { Field, MoneyInput, Notice, useAction, useApi } from './kit';

export const paymentLabel = (p: string) => p.replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase());

interface Props {
  existing?: TransactionDto | null;
  initial?: Partial<TransactionDto>;
  onDone: (t: TransactionDto) => void;
  onCancel: () => void;
}

export function TransactionForm({ existing, initial, onDone, onCancel }: Props) {
  const seed = existing ?? initial ?? {};
  const vehicles = useApi<VehicleDto[]>('/vehicles');
  const contacts = useApi<ContactDto[]>('/contacts');
  const [clientRef] = useState(newClientRef);
  const [dupe, setDupe] = useState<DuplicateWarning | null>(null);
  const [f, setF] = useState({
    kind: (seed.kind ?? 'expense') as 'income' | 'expense',
    date: seed.date ?? todayISO(),
    description: seed.description ?? '',
    category: seed.category ?? 'Vehicle fuel and charging',
    amount: seed.amount != null ? String(seed.amount) : '',
    vatAmount: seed.vatAmount != null ? String(seed.vatAmount) : '',
    allowable: seed.allowable ?? true,
    allowableTouched: Boolean(existing),
    businessUsePercent: String(seed.businessUsePercent ?? 100),
    paymentMethod: seed.paymentMethod ?? '',
    vehicleId: seed.vehicleId ?? '',
    contactId: seed.contactId ?? '',
    notes: seed.notes ?? '',
  });
  const categories = useMemo(() => (f.kind === 'expense' ? EXPENSE_CATEGORIES.map((c) => c.value as string) : [...INCOME_CATEGORIES]), [f.kind]);
  const set = (patch: Partial<typeof f>) => setF((prev) => {
    const next = { ...prev, ...patch };
    if (patch.kind && !(patch.kind === 'expense' ? EXPENSE_CATEGORIES.map((c) => c.value as string) : [...INCOME_CATEGORIES]).includes(next.category)) {
      next.category = patch.kind === 'expense' ? 'Other allowable costs' : 'Sales';
    }
    if ((patch.category || patch.kind) && !prev.allowableTouched && next.kind === 'expense') {
      next.allowable = EXPENSE_CATEGORIES.find((c) => c.value === next.category)?.allowable ?? true;
    }
    return next;
  });

  const save = useAction(async (confirmDuplicate: boolean) => {
    const body = {
      kind: f.kind,
      date: f.date,
      description: f.description,
      category: f.category,
      amount: Number(f.amount),
      vatAmount: numberOrNull(f.vatAmount),
      allowable: f.kind === 'expense' ? f.allowable : undefined,
      businessUsePercent: f.kind === 'expense' ? Number(f.businessUsePercent) : undefined,
      paymentMethod: f.paymentMethod || null,
      vehicleId: f.vehicleId || null,
      contactId: f.contactId || null,
      notes: f.notes || null,
    };
    if (existing) return api<TransactionDto>(`/transactions/${existing.id}`, { method: 'PATCH', body });
    return api<TransactionDto>('/transactions', { body: { ...body, clientRef, confirmDuplicate } });
  }, {
    success: existing ? 'Transaction updated' : 'Transaction saved',
    quietErrors: ['possible_duplicate'],
    onSuccess: onDone,
  });

  const submit = (e: FormEvent, confirmDuplicate = false) => {
    e.preventDefault();
    save.mutate(confirmDuplicate, {
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'possible_duplicate') setDupe({ error: 'possible_duplicate', message: err.message, ...(err.details as { matches: DuplicateWarning['matches'] }) });
      },
    });
  };

  return (
    <form onSubmit={(e) => submit(e)}>
      <div className="form-grid">
        <Field label="Type">
          <select className="select" value={f.kind} onChange={(e) => set({ kind: e.target.value as 'income' | 'expense' })} data-testid="select-new-transaction-kind">
            <option value="expense">Expense (money out)</option>
            <option value="income">Income (money in)</option>
          </select>
        </Field>
        <Field label="Date"><input className="input" type="date" required value={f.date} onChange={(e) => set({ date: e.target.value })} data-testid="input-transaction-date" /></Field>
        <Field label="Description" full><input className="input" required maxLength={240} placeholder="e.g. Fuel for delivery round" value={f.description} onChange={(e) => set({ description: e.target.value })} data-testid="input-transaction-description" /></Field>
        <Field label="Category">
          <select className="select" value={f.category} onChange={(e) => set({ category: e.target.value })} data-testid="select-transaction-category">
            {!categories.includes(f.category) && <option value={f.category}>{f.category}</option>}
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Amount including VAT (£)"><MoneyInput required value={f.amount} onChange={(v) => set({ amount: v })} testId="input-transaction-amount" /></Field>
        <Field label="VAT included (£)" hint="Leave blank if there is no VAT or you are not sure."><MoneyInput value={f.vatAmount} onChange={(v) => set({ vatAmount: v })} /></Field>
        <Field label="Paid by">
          <select className="select" value={f.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value })}>
            <option value="">Not recorded</option>
            {PAYMENT_METHODS.map((p) => <option key={p} value={p}>{paymentLabel(p)}</option>)}
          </select>
        </Field>
        {f.kind === 'expense' && <>
          <Field label="Business use %" hint="For costs that are partly personal, e.g. a phone used 60% for work."><input className="input" type="number" min={0} max={100} value={f.businessUsePercent} onChange={(e) => set({ businessUsePercent: e.target.value })} /></Field>
          <Field label="Vehicle (optional)">
            <select className="select" value={f.vehicleId} onChange={(e) => set({ vehicleId: e.target.value })}>
              <option value="">None</option>
              {(vehicles.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </Field>
        </>}
        <Field label={f.kind === 'income' ? 'Customer (optional)' : 'Supplier (optional)'}>
          <select className="select" value={f.contactId} onChange={(e) => set({ contactId: e.target.value })}>
            <option value="">None</option>
            {(contacts.data ?? []).filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Notes" full><textarea maxLength={1000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
        {f.kind === 'expense' && (
          <label className="inline full" style={{ fontSize: 12, gridColumn: '1 / -1' }}>
            <input type="checkbox" checked={f.allowable} onChange={(e) => set({ allowable: e.target.checked, allowableTouched: true })} data-testid="checkbox-allowable" />
            Allowable for tax {EXPENSE_CATEGORIES.find((c) => c.value === f.category)?.allowable === false && <span className="tag expense">usually not allowable</span>}
          </label>
        )}
      </div>
      {dupe && (
        <Notice tone="warn">
          <strong>This looks like something you have already recorded.</strong>
          <ul className="notes-list">{dupe.matches.map((m) => <li key={m.id}>{shortDate(m.date)} · {m.description} · {money(m.amount)}</li>)}</ul>
          <div className="inline" style={{ marginTop: 8 }}>
            <button type="button" className="button button-ghost button-small" onClick={onCancel}>Don't save</button>
            <button type="button" className="button button-primary button-small" onClick={(e) => submit(e as unknown as FormEvent, true)} data-testid="button-save-anyway">Save anyway</button>
          </div>
        </Notice>
      )}
      <div className="form-actions">
        <button type="button" className="button button-ghost" onClick={onCancel}>Cancel</button>
        <button className="button button-primary" disabled={save.isPending} data-testid="button-save-transaction">{save.isPending ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}
