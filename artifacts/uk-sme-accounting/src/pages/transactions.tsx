import { useMemo, useState } from 'react';
import { useSearch } from 'wouter';
import type { TransactionDto } from '@workspace/contracts';
import { ArrowDownLeft, ArrowUpRight, Download, Paperclip, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { ErrorState, EmptyState, LoadingState, PageHeading } from '@/components/app-shell';
import { Modal, useAction, useApi, useConfirm } from '@/components/kit';
import { TransactionForm } from '@/components/transaction-form';
import { api, downloadFile, openFile } from '@/lib/api';
import { canWrite, useBusiness } from '@/lib/auth';
import { currentTaxYear, money, recentTaxYears, shortDate, taxYearLabel, todayISO } from '@/lib/format';

export default function Transactions() {
  const business = useBusiness();
  const params = new URLSearchParams(useSearch());
  const [taxYear, setTaxYear] = useState(currentTaxYear());
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | 'income' | 'expense'>('all');
  const [editing, setEditing] = useState<TransactionDto | null | 'new'>(params.get('new') ? 'new' : null);
  const query = useApi<TransactionDto[]>(`/transactions?${taxYear === 'all' ? '' : `taxYear=${taxYear}&`}limit=2000`);
  const { confirm, element: confirmEl } = useConfirm();
  const del = useAction((id: string) => api(`/transactions/${id}`, { method: 'DELETE' }), { success: 'Transaction deleted' });
  const writable = canWrite(business);

  const filtered = useMemo(() => (query.data ?? []).filter((t) => (kind === 'all' || t.kind === kind) && `${t.description} ${t.category} ${t.notes ?? ''}`.toLowerCase().includes(search.toLowerCase())), [query.data, kind, search]);
  const totals = useMemo(() => filtered.reduce((acc, t) => { if (t.kind === 'income') acc.in += t.amount; else acc.out += t.amount; return acc; }, { in: 0, out: 0 }), [filtered]);

  const exportQs = taxYear === 'all' ? `&from=2000-01-01&to=${todayISO()}` : `&taxYear=${taxYear}`;
  return <section className="content">
    <PageHeading eyebrow="Your books" title="Transactions" description="Money in and money out. Deleted records are kept in the audit trail but leave your totals." action={writable && <button className="button button-amber" type="button" onClick={() => setEditing('new')} data-testid="button-new-transaction"><Plus /> New transaction</button>} />
    <div className="toolbar">
      <div className="toolbar-left">
        <div className="search"><Search /><input className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search description or category" aria-label="Search transactions" data-testid="input-search-transactions" /></div>
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Filter transaction type" data-testid="select-transaction-kind"><option value="all">All types</option><option value="income">Income only</option><option value="expense">Expenses only</option></select>
        <select className="select" value={taxYear} onChange={(e) => setTaxYear(e.target.value)} aria-label="Tax year" data-testid="select-tax-year">
          {recentTaxYears(6).map((y) => <option key={y} value={y}>Tax year {taxYearLabel(y)}</option>)}
          <option value="all">All dates</option>
        </select>
      </div>
      <div className="inline">
        <span className="tag blue">{filtered.length} records · in {money(totals.in)} · out {money(totals.out)}</span>
        <button className="button button-ghost button-small" onClick={() => void downloadFile(`/exports/transactions?format=csv${exportQs}`, `lecova-transactions-${taxYear}.csv`)}><Download /> CSV</button>
        <button className="button button-ghost button-small" onClick={() => void downloadFile(`/exports/transactions?format=xlsx${exportQs}`, `lecova-transactions-${taxYear}.xlsx`)}><Download /> Excel</button>
      </div>
    </div>
    {query.isLoading ? <LoadingState /> : query.isError ? <ErrorState onRetry={() => query.refetch()} /> : <div className="card table-card"><div className="table-scroll">{filtered.length ? <table className="data-table"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Type</th><th>Tax</th><th style={{ textAlign: 'right' }}>Amount</th><th /></tr></thead><tbody>{filtered.map((t) => <tr key={t.id} data-testid={`row-transaction-${t.id}`} className={t.excludedFromTotals ? 'muted' : ''}>
      <td className="mono">{shortDate(t.date)}</td>
      <td><strong>{t.description}</strong><div style={{ color: 'hsl(var(--muted-foreground))', fontSize: 10, marginTop: 3 }}>{t.source || 'Added in LECOVA'}{t.excludedFromTotals && ` · ${t.exclusionReason ?? 'excluded from totals'}`}</div></td>
      <td>{t.category}</td>
      <td><span className={`tag ${t.kind}`}>{t.kind === 'income' ? <ArrowDownLeft /> : <ArrowUpRight />}{t.kind}</span></td>
      <td>{t.kind === 'expense' ? <span className="tag">{t.allowable ? (t.businessUsePercent < 100 ? `Allowable ${t.businessUsePercent}%` : 'Allowable') : 'Not allowable'}</span> : <span style={{ color: 'hsl(var(--muted-foreground))' }}>{t.vatAmount ? `VAT ${money(t.vatAmount)}` : '—'}</span>}</td>
      <td className={`amount ${t.kind}`}>{t.kind === 'expense' ? '−' : '+'}{money(t.amount)}</td>
      <td><div className="row-actions">
        {t.documentId && <button className="icon-button" title="View attached document" aria-label="View attached document" onClick={() => void openFile(`/documents/${t.documentId}/file`)}><Paperclip /></button>}
        {writable && <button className="icon-button" title="Edit" aria-label="Edit transaction" onClick={() => setEditing(t)} data-testid={`button-edit-${t.id}`}><Pencil /></button>}
        {writable && <button className="icon-button" title="Delete" aria-label="Delete transaction" onClick={async () => { if (await confirm(`Delete “${t.description}” (${money(t.amount)})?`)) del.mutate(t.id); }} data-testid={`button-delete-${t.id}`}><Trash2 /></button>}
      </div></td>
    </tr>)}</tbody></table> : <EmptyState title={search ? 'No matching transactions' : 'Nothing recorded for this period'} description={search ? 'Try a different description, category or filter.' : 'Add income and expenses as they happen, scan a receipt, or import a bank statement.'} action={!search && writable ? <button className="button button-primary" onClick={() => setEditing('new')} data-testid="button-empty-add-transaction"><Plus /> Add a transaction</button> : undefined} />}</div></div>}
    {editing && <Modal wide title={editing === 'new' ? 'New transaction' : 'Edit transaction'} eyebrow="Keep the trail clear" onClose={() => setEditing(null)}>
      <TransactionForm existing={editing === 'new' ? null : editing} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
    </Modal>}
    {confirmEl}
  </section>;
}
