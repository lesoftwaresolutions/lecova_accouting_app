import { useMemo, useState, type FormEvent } from 'react';
import type { ContactDto, InvoiceDto, InvoiceInput } from '@workspace/contracts';
import { Ban, Copy, Download, Eye, Pencil, Plus, PoundSterling, Send, Trash2 } from 'lucide-react';
import { ErrorState, EmptyState, LoadingState, PageHeading } from '@/components/app-shell';
import { Field, Modal, MoneyInput, Notice, StatusTag, useAction, useApi, useConfirm } from '@/components/kit';
import { api, downloadFile, openFile } from '@/lib/api';
import { canWrite, useBusiness } from '@/lib/auth';
import { addDaysISO } from '@/lib/dates';
import { money, shortDate, todayISO } from '@/lib/format';

type Line = { description: string; quantity: string; unitPrice: string; vatRate: string };
const toPence = (v: string | number) => Math.round(Number(v || 0) * 100);

function calc(lines: Line[], discount: string) {
  const nets = lines.map((l) => Math.round(Number(l.quantity || 0) * toPence(l.unitPrice)));
  const subtotal = nets.reduce((a, b) => a + b, 0);
  const disc = Math.min(toPence(discount), subtotal);
  const vat = lines.reduce((s, l, i) => s + Math.round(((nets[i] - (subtotal ? (disc * nets[i]) / subtotal : 0)) * Number(l.vatRate || 0)) / 100), 0);
  return { subtotal: subtotal / 100, discount: disc / 100, vat: vat / 100, total: (subtotal - disc + vat) / 100 };
}

function InvoiceEditor({ existing, onClose }: { existing: InvoiceDto | null; onClose: () => void }) {
  const business = useBusiness();
  const contacts = useApi<ContactDto[]>('/contacts');
  const vatDefault = business.vatRegistered ? '20' : '0';
  const [f, setF] = useState({
    clientId: existing?.clientId ?? '',
    customerName: existing?.customerName ?? '',
    customerEmail: existing?.customerEmail ?? '',
    customerAddress: existing?.customerAddress ?? '',
    issueDate: existing?.issueDate ?? todayISO(),
    dueDate: existing?.dueDate ?? addDaysISO(todayISO(), business.defaultPaymentTermsDays),
    discount: String(existing?.discount ?? 0),
    notes: existing?.notes ?? '',
  });
  const [lines, setLines] = useState<Line[]>(existing?.lineItems.map((l) => ({ description: l.description, quantity: String(l.quantity), unitPrice: String(l.unitPrice), vatRate: String(l.vatRate ?? 0) })) ?? [{ description: '', quantity: '1', unitPrice: '', vatRate: vatDefault }]);
  const totals = calc(lines, f.discount);
  const save = useAction(async () => {
    const body: InvoiceInput = {
      clientId: f.clientId || null,
      customerName: f.customerName,
      customerEmail: f.customerEmail || null,
      customerAddress: f.customerAddress || null,
      issueDate: f.issueDate,
      dueDate: f.dueDate,
      discount: Number(f.discount || 0),
      notes: f.notes || null,
      lineItems: lines.map((l) => ({ description: l.description, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice || 0), vatRate: Number(l.vatRate || 0) })),
    };
    return existing ? api<InvoiceDto>(`/invoices/${existing.id}`, { method: 'PATCH', body }) : api<InvoiceDto>('/invoices', { body });
  }, { success: existing ? 'Invoice updated' : 'Draft invoice created', onSuccess: onClose });

  const pickContact = (id: string) => {
    const c = contacts.data?.find((x) => x.id === id);
    setF({ ...f, clientId: id, customerName: c?.name ?? f.customerName, customerEmail: c?.email ?? f.customerEmail, customerAddress: c?.address ?? f.customerAddress });
  };
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(undefined); }}>
      <div className="form-grid">
        <Field label="Saved customer (optional)">
          <select className="select" value={f.clientId} onChange={(e) => pickContact(e.target.value)}>
            <option value="">Type details below</option>
            {(contacts.data ?? []).filter((c) => !c.archived && c.kind !== 'supplier').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Customer name"><input className="input" required value={f.customerName} onChange={(e) => setF({ ...f, customerName: e.target.value })} data-testid="input-invoice-customer" /></Field>
        <Field label="Customer email"><input className="input" type="email" value={f.customerEmail} onChange={(e) => setF({ ...f, customerEmail: e.target.value })} /></Field>
        <Field label="Customer address"><input className="input" value={f.customerAddress} onChange={(e) => setF({ ...f, customerAddress: e.target.value })} /></Field>
        <Field label="Issue date"><input className="input" type="date" required value={f.issueDate} onChange={(e) => setF({ ...f, issueDate: e.target.value })} /></Field>
        <Field label="Due date"><input className="input" type="date" required min={f.issueDate} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
      </div>
      <div className="table-scroll" style={{ marginTop: 14 }}>
        <table className="data-table compact lines-table" style={{ minWidth: 620 }}>
          <thead><tr><th>Description</th><th>Qty</th><th>Unit price £</th><th>VAT %</th><th style={{ textAlign: 'right' }}>Net</th><th /></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i}>
            <td><input className="input" required value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} data-testid={`input-line-description-${i}`} /></td>
            <td><input className="input mono" type="number" step="any" min="0.0001" required value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} style={{ width: 70 }} /></td>
            <td><MoneyInput required value={l.unitPrice} onChange={(v) => setLine(i, { unitPrice: v })} testId={`input-line-price-${i}`} /></td>
            <td><select className="select" value={l.vatRate} onChange={(e) => setLine(i, { vatRate: e.target.value })}><option value="0">0</option><option value="5">5</option><option value="20">20</option></select></td>
            <td className="amount">{money((Math.round(Number(l.quantity || 0) * toPence(l.unitPrice))) / 100)}</td>
            <td>{lines.length > 1 && <button type="button" className="icon-button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></button>}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <button type="button" className="button button-ghost button-small" style={{ marginTop: 8 }} onClick={() => setLines([...lines, { description: '', quantity: '1', unitPrice: '', vatRate: vatDefault }])}><Plus /> Add line</button>
      {!business.vatRegistered && lines.some((l) => Number(l.vatRate) > 0) && <Notice tone="warn">Your business is not set as VAT registered. Only charge VAT if you are registered.</Notice>}
      <div className="form-grid" style={{ marginTop: 14 }}>
        <Field label="Notes shown on the invoice (payment details, thanks)"><textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="stack">
          <Field label="Discount (£)"><MoneyInput value={f.discount} onChange={(v) => setF({ ...f, discount: v })} /></Field>
          <div className="kv"><span>Subtotal</span><span className="mono">{money(totals.subtotal)}</span>{totals.discount > 0 && <><span>Discount</span><span className="mono">−{money(totals.discount)}</span></>}<span>VAT</span><span className="mono">{money(totals.vat)}</span><span className="total">Total</span><span className="total mono" data-testid="text-invoice-total">{money(totals.total)}</span></div>
        </div>
      </div>
      <div className="form-actions">
        <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
        <button className="button button-primary" disabled={save.isPending} data-testid="button-save-invoice">{existing ? 'Save changes' : 'Create draft'}</button>
      </div>
    </form>
  );
}

function PaymentDialog({ invoice, onClose }: { invoice: InvoiceDto; onClose: () => void }) {
  const outstanding = Math.round((invoice.total - invoice.amountPaid) * 100) / 100;
  const [paidAt, setPaidAt] = useState(todayISO());
  const [amount, setAmount] = useState(String(outstanding));
  const [recordIncome, setRecordIncome] = useState(true);
  const pay = useAction(() => api(`/invoices/${invoice.id}/payments`, { body: { paidAt, amount: Number(amount), recordIncome } }), { success: 'Payment recorded', onSuccess: onClose });
  return (
    <Modal title={`Record payment for ${invoice.invoiceNumber}`} description={`${money(outstanding)} outstanding of ${money(invoice.total)}.`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); pay.mutate(undefined); }}>
        <div className="form-grid">
          <Field label="Date received"><input className="input" type="date" required value={paidAt} onChange={(e) => setPaidAt(e.target.value)} /></Field>
          <Field label="Amount (£)"><MoneyInput required value={amount} onChange={setAmount} testId="input-payment-amount" /></Field>
        </div>
        <label className="inline" style={{ fontSize: 12, marginTop: 12 }}><input type="checkbox" checked={recordIncome} onChange={(e) => setRecordIncome(e.target.checked)} /> Add this payment to my income</label>
        {!recordIncome && <Notice>Untick only if you have already recorded this money as income (for example from a bank import), so it is not counted twice.</Notice>}
        <div className="form-actions"><button type="button" className="button button-ghost" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={pay.isPending} data-testid="button-confirm-payment">Record payment</button></div>
      </form>
    </Modal>
  );
}

export default function Invoices() {
  const business = useBusiness();
  const writable = canWrite(business);
  const query = useApi<InvoiceDto[]>('/invoices');
  const [status, setStatus] = useState('all');
  const [editing, setEditing] = useState<InvoiceDto | 'new' | null>(null);
  const [paying, setPaying] = useState<InvoiceDto | null>(null);
  const { confirm, element } = useConfirm();
  const duplicate = useAction((id: string) => api<InvoiceDto>(`/invoices/${id}/duplicate`, { method: 'POST' }), { success: 'Copied as a new draft. The original is unchanged.' });
  const markSent = useAction((id: string) => api(`/invoices/${id}/mark-sent`, { method: 'POST' }), { success: 'Marked as sent' });
  const voidInv = useAction((id: string) => api(`/invoices/${id}/void`, { method: 'POST' }), { success: 'Invoice voided' });
  const list = useMemo(() => (query.data ?? []).filter((i) => status === 'all' || i.displayStatus === status), [query.data, status]);
  const outstanding = (query.data ?? []).filter((i) => ['sent', 'overdue', 'part_paid'].includes(i.displayStatus)).reduce((s, i) => s + i.total - i.amountPaid, 0);

  return <section className="content">
    <PageHeading eyebrow="Money owed to you" title="Invoices" description="Create, copy and track invoices. LECOVA makes the PDF; you send it yourself (LECOVA does not email invoices yet)." action={writable && <button className="button button-amber" onClick={() => setEditing('new')} data-testid="button-new-invoice"><Plus /> New invoice</button>} />
    <div className="toolbar">
      <div className="toolbar-left">
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          {['all', 'draft', 'sent', 'overdue', 'part_paid', 'paid', 'void'].map((s) => <option key={s} value={s}>{s === 'all' ? 'All invoices' : s.replace('_', ' ')}</option>)}
        </select>
      </div>
      <div className="inline"><span className="tag blue">{money(outstanding)} outstanding</span><button className="button button-ghost button-small" onClick={() => void downloadFile('/exports/invoices?format=csv', 'lecova-invoices.csv')}><Download /> CSV</button></div>
    </div>
    {query.isLoading ? <LoadingState /> : query.isError ? <ErrorState onRetry={() => query.refetch()} /> : <div className="card table-card"><div className="table-scroll">{list.length ? <table className="data-table"><thead><tr><th>Number</th><th>Customer</th><th>Issued</th><th>Due</th><th>Status</th><th style={{ textAlign: 'right' }}>Total</th><th style={{ textAlign: 'right' }}>Paid</th><th /></tr></thead><tbody>{list.map((i) => <tr key={i.id} data-testid={`row-invoice-${i.id}`}>
      <td className="mono"><strong>{i.invoiceNumber}</strong></td>
      <td>{i.customerName}</td>
      <td className="mono">{shortDate(i.issueDate)}</td>
      <td className="mono">{shortDate(i.dueDate)}</td>
      <td><StatusTag status={i.displayStatus} /></td>
      <td className="amount">{money(i.total)}</td>
      <td className="amount">{money(i.amountPaid)}</td>
      <td><div className="row-actions">
        <button className="icon-button" title="View PDF" aria-label="View PDF" onClick={() => void openFile(`/invoices/${i.id}/pdf`)}><Eye /></button>
        <button className="icon-button" title="Download PDF" aria-label="Download PDF" onClick={() => void downloadFile(`/invoices/${i.id}/pdf`, `${i.invoiceNumber}.pdf`)}><Download /></button>
        {writable && <>
          {(i.status === 'draft' || (i.status === 'sent' && i.amountPaid === 0)) && <button className="icon-button" title="Edit" aria-label="Edit invoice" onClick={() => setEditing(i)}><Pencil /></button>}
          <button className="icon-button" title="Duplicate as new draft" aria-label="Duplicate invoice" onClick={() => duplicate.mutate(i.id)} data-testid={`button-duplicate-${i.id}`}><Copy /></button>
          {i.status === 'draft' && <button className="icon-button" title="Mark as sent" aria-label="Mark as sent" onClick={() => markSent.mutate(i.id)}><Send /></button>}
          {['sent', 'overdue', 'part_paid'].includes(i.displayStatus) && <button className="icon-button" title="Record payment" aria-label="Record payment" onClick={() => setPaying(i)} data-testid={`button-pay-${i.id}`}><PoundSterling /></button>}
          {i.amountPaid === 0 && i.status !== 'void' && <button className="icon-button" title="Void" aria-label="Void invoice" onClick={async () => { if (await confirm(`Void ${i.invoiceNumber}? It stays on record with its number but no longer counts as owed.`)) voidInv.mutate(i.id); }}><Ban /></button>}
        </>}
      </div></td>
    </tr>)}</tbody></table> : <EmptyState title="No invoices here yet" description="Create an invoice in a minute. Numbers are issued automatically and never reused." action={writable ? <button className="button button-primary" onClick={() => setEditing('new')} data-testid="button-invoice-get-started"><Plus /> Create first invoice</button> : undefined} />}</div></div>}
    {editing && <Modal wide title={editing === 'new' ? 'New invoice' : `Edit ${editing.invoiceNumber}`} eyebrow={editing === 'new' ? `Next number: ${business.invoicePrefix}-${String(business.nextInvoiceNumber).padStart(4, '0')}` : undefined} onClose={() => setEditing(null)}><InvoiceEditor existing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /></Modal>}
    {paying && <PaymentDialog invoice={paying} onClose={() => setPaying(null)} />}
    {element}
  </section>;
}
