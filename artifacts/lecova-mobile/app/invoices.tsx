import { useState } from 'react';
import { View } from 'react-native';
import type { InvoiceDto } from '@workspace/contracts';
import { ActionButton, BrandHeader, Card, EmptyState, ErrorState, Field, LoadingState, Notice, Page } from '@/components/lecova-ui';
import { Row, Small, Tag, isISODate, money, todayISO, useApiMutation, useApiQuery } from '@/components/api-ui';
import { api } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function NewInvoice({ onDone }: { onDone: () => void }) {
  const { business } = useAuth();
  const [f, setF] = useState({ customerName: '', customerEmail: '', description: '', quantity: '1', unitPrice: '', vatRate: business?.vatRegistered ? '20' : '0', dueDays: String(business?.defaultPaymentTermsDays ?? 30), issueDate: todayISO() });
  const [error, setError] = useState('');
  const create = useApiMutation(() => api('/invoices', { body: {
    customerName: f.customerName, customerEmail: f.customerEmail || null, issueDate: f.issueDate, dueDate: addDays(f.issueDate, Number(f.dueDays) || 0),
    lineItems: [{ description: f.description, quantity: Number(f.quantity), unitPrice: Number(f.unitPrice), vatRate: Number(f.vatRate) || 0 }],
  } }));
  return (
    <Card>
      <Field label="Customer name" value={f.customerName} onChangeText={(v) => setF({ ...f, customerName: v })} testID="input-invoice-customer" />
      <Field label="Customer email (optional)" value={f.customerEmail} onChangeText={(v) => setF({ ...f, customerEmail: v })} keyboardType="email-address" autoCapitalize="none" />
      <Field label="What you did" value={f.description} onChangeText={(v) => setF({ ...f, description: v })} testID="input-invoice-line" />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="Quantity" value={f.quantity} onChangeText={(v) => setF({ ...f, quantity: v })} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Price each (£)" value={f.unitPrice} onChangeText={(v) => setF({ ...f, unitPrice: v })} keyboardType="decimal-pad" testID="input-invoice-price" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="VAT %" value={f.vatRate} onChangeText={(v) => setF({ ...f, vatRate: v })} keyboardType="number-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Due in (days)" value={f.dueDays} onChangeText={(v) => setF({ ...f, dueDays: v })} keyboardType="number-pad" /></View>
      </View>
      <Field label="Issue date (YYYY-MM-DD)" value={f.issueDate} onChangeText={(v) => setF({ ...f, issueDate: v })} autoCapitalize="none" />
      <Small>Need more lines or a discount? Create the invoice on the web app, or duplicate one you made there.</Small>
      {error ? <Notice>{error}</Notice> : null}
      <ActionButton title={create.isPending ? 'Creating…' : 'Create draft invoice'} icon="check" disabled={create.isPending} testID="button-invoice-create" onPress={async () => {
        setError('');
        if (!f.customerName.trim() || !f.description.trim() || !(Number(f.unitPrice) >= 0) || !isISODate(f.issueDate)) { setError('Fill in the customer, description, price and date.'); return; }
        try { await create.mutateAsync(undefined); onDone(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not create the invoice.'); }
      }} />
      <ActionButton title="Cancel" tone="secondary" onPress={onDone} />
    </Card>
  );
}

export default function InvoicesScreen() {
  const list = useApiQuery<InvoiceDto[]>('/invoices');
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const act = useApiMutation(({ id, action, body }: { id: string; action: string; body?: unknown }) => api(`/invoices/${id}/${action}`, { method: 'POST', body }));
  const run = async (id: string, action: string, done: string, body?: unknown) => {
    setMessage('');
    try { await act.mutateAsync({ id, action, body }); setMessage(done); } catch (e) { setMessage(e instanceof Error ? e.message : 'That did not work.'); }
  };
  return (
    <Page refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <BrandHeader eyebrow="Money owed to you" title="Invoices." description="Create and track invoices. Download the PDF from the web app to send it; LECOVA does not email invoices yet." />
      {message ? <Notice>{message}</Notice> : null}
      {creating ? <NewInvoice onDone={() => setCreating(false)} /> : <ActionButton title="New invoice" icon="plus" onPress={() => setCreating(true)} testID="button-new-invoice" />}
      {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState onRetry={() => void list.refetch()} /> : list.data?.length ? list.data.map((i) => (
        <Card key={i.id} style={{ gap: 6 }}>
          <Row label={`${i.invoiceNumber} · ${i.customerName ?? ''}`} sub={`Due ${i.dueDate} · paid ${money(i.amountPaid)}`} value={money(i.total)} onPress={() => setOpen(open === i.id ? null : i.id)} />
          <Tag>{i.displayStatus.replace('_', ' ')}</Tag>
          {open === i.id ? (
            <View style={{ gap: 8 }}>
              {i.lineItems.map((l, n) => <Small key={n}>{l.quantity} × {l.description} at {money(l.unitPrice)}{l.vatRate ? ` + ${l.vatRate}% VAT` : ''}</Small>)}
              <ActionButton title="Duplicate as new draft" icon="copy" tone="secondary" onPress={() => void run(i.id, 'duplicate', 'Copied as a new draft. The original is unchanged.')} />
              {i.status === 'draft' ? <ActionButton title="Mark as sent" icon="send" tone="secondary" onPress={() => void run(i.id, 'mark-sent', 'Marked as sent.')} /> : null}
              {['sent', 'overdue', 'part_paid'].includes(i.displayStatus) ? <ActionButton title={`Mark paid today (${money(i.total - i.amountPaid)})`} icon="check-circle" onPress={() => void run(i.id, 'payments', 'Payment recorded and added to your income.', { paidAt: todayISO() })} testID={`button-paid-${i.invoiceNumber}`} /> : null}
            </View>
          ) : null}
        </Card>
      )) : <EmptyState icon="file-text" title="No invoices yet" description="Create your first invoice. Numbers are issued automatically and never reused." />}
    </Page>
  );
}
