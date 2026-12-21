import { useMemo, useRef, useState } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, type ImportBatchDto, type ImportRowDto } from '@workspace/contracts';
import { ArrowLeft, CheckCheck, Download, FileUp, Trash2 } from 'lucide-react';
import { ErrorState, EmptyState, LoadingState, PageHeading } from '@/components/app-shell';
import { Notice, Section, StatusTag, useAction, useApi, useConfirm } from '@/components/kit';
import { api, downloadFile } from '@/lib/api';
import { canWrite, useBusiness } from '@/lib/auth';
import { money, shortDate } from '@/lib/format';
import { useToast } from '@/hooks/use-toast';

type Edit = Partial<Pick<ImportRowDto, 'decision' | 'kind' | 'category' | 'allowable' | 'date' | 'description'>>;
const ALL_CATEGORIES = { income: [...INCOME_CATEGORIES] as string[], expense: EXPENSE_CATEGORIES.map((c) => c.value as string) };

function BatchReview({ id, onBack }: { id: string; onBack: () => void }) {
  const business = useBusiness();
  const { toast } = useToast();
  const query = useApi<ImportBatchDto>(`/imports/${id}`);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [show, setShow] = useState<'all' | 'pending' | 'import' | 'skip' | 'issues'>('all');
  const { confirm, element } = useConfirm();
  const batch = query.data;
  const editable = canWrite(business) && batch?.status === 'review';
  const rows = useMemo(() => (batch?.rows ?? []).map((r) => ({ ...r, ...edits[r.id] })), [batch, edits]);

  const saveEdits = useAction(async () => {
    const list = Object.entries(edits).map(([rid, e]) => ({ id: rid, ...e }));
    if (list.length) await api(`/imports/${id}/rows`, { method: 'PATCH', body: { rows: list.map((r) => ({ ...r, category: r.category ?? undefined, kind: r.kind ?? undefined, allowable: r.allowable ?? undefined, date: r.date ?? undefined })) } });
    setEdits({});
  }, { success: 'Choices saved' });
  const commit = useAction(async () => {
    const list = Object.entries(edits).map(([rid, e]) => ({ id: rid, ...e }));
    if (list.length) await api(`/imports/${id}/rows`, { method: 'PATCH', body: { rows: list.map((r) => ({ ...r, category: r.category ?? undefined, kind: r.kind ?? undefined, allowable: r.allowable ?? undefined, date: r.date ?? undefined })) } });
    setEdits({});
    return api<{ created: number }>(`/imports/${id}/commit`, { method: 'POST' });
  }, { onSuccess: (r) => toast({ title: `${r.created} transaction(s) added to your books` }) });
  const discard = useAction(() => api(`/imports/${id}/discard`, { method: 'POST' }), { success: 'Import discarded', onSuccess: onBack });

  if (query.isLoading) return <LoadingState />;
  if (query.isError || !batch) return <ErrorState onRetry={() => query.refetch()} />;
  const set = (r: ImportRowDto, e: Edit) => setEdits((prev) => ({ ...prev, [r.id]: { ...prev[r.id], ...e } }));
  const counts = { pending: rows.filter((r) => r.decision === 'pending').length, import: rows.filter((r) => r.decision === 'import').length, skip: rows.filter((r) => r.decision === 'skip').length };
  const visible = rows.filter((r) => show === 'all' || (show === 'issues' ? r.issues.length > 0 || r.duplicateReason : r.decision === show));
  const markAll = (decision: 'import' | 'skip') => setEdits((prev) => { const next = { ...prev }; for (const r of rows) if (r.decision === 'pending' && !r.transactionId) next[r.id] = { ...next[r.id], decision }; return next; });

  return <>
    <button className="button button-ghost button-small" onClick={onBack} style={{ marginBottom: 12 }}><ArrowLeft /> All imports</button>
    <div className="dashboard-grid">
      <Section className="span-12" label={`${batch.sourceType.toUpperCase()} statement · ${shortDate(batch.createdAt)}`} title={batch.status === 'review' ? 'Review each line before importing' : `Import ${batch.status}`} action={<StatusTag status={batch.status} />}>
        {batch.balanceCheck && <Notice tone={batch.balanceCheck.ok ? 'info' : 'warn'}>{batch.balanceCheck.message}</Notice>}
        {batch.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
        <div className="inline" style={{ fontSize: 12 }}>
          {batch.openingBalance != null && <span className="tag">Opening {money(batch.openingBalance)}</span>}
          {batch.closingBalance != null && <span className="tag">Closing {money(batch.closingBalance)}</span>}
          <span className="tag blue">{counts.import} to import · {counts.skip} skipped · {counts.pending} undecided</span>
        </div>
        <Notice>Only lines marked “Import” are added. Lines that look like records you already have are set to “Skip” with the reason shown. Nothing changes in your books until you press “Import marked lines”.</Notice>
      </Section>
    </div>
    <div className="toolbar" style={{ marginTop: 14 }}>
      <div className="toolbar-left">
        <select className="select" value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Show rows"><option value="all">All lines</option><option value="pending">Undecided</option><option value="import">To import</option><option value="skip">Skipped</option><option value="issues">Duplicates and issues</option></select>
        {editable && <><button className="button button-ghost button-small" onClick={() => markAll('import')} data-testid="button-mark-all-import"><CheckCheck /> Import all undecided</button><button className="button button-ghost button-small" onClick={() => markAll('skip')}>Skip all undecided</button></>}
      </div>
      <div className="inline">
        <button className="button button-ghost button-small" onClick={() => void downloadFile(`/imports/${id}/export?format=csv`, `statement-${id.slice(0, 8)}.csv`)}><Download /> CSV</button>
        <button className="button button-ghost button-small" onClick={() => void downloadFile(`/imports/${id}/export?format=xlsx`, `statement-${id.slice(0, 8)}.xlsx`)}><Download /> Excel</button>
      </div>
    </div>
    <div className="card table-card"><div className="table-scroll"><table className="data-table compact"><thead><tr><th>Date</th><th>Description</th><th style={{ textAlign: 'right' }}>In</th><th style={{ textAlign: 'right' }}>Out</th><th style={{ textAlign: 'right' }}>Balance</th><th>Category</th><th>Decision</th></tr></thead><tbody>{visible.map((r) => {
      const kind = r.kind ?? (r.moneyIn ? 'income' : 'expense');
      const cats = ALL_CATEGORIES[kind];
      const done = Boolean(r.transactionId);
      return <tr key={r.id} className={r.decision === 'skip' ? 'muted' : ''} data-testid={`row-import-${r.rowIndex}`}>
        <td className="mono">{editable && !done ? <input className="input mono" type="date" value={r.date ?? ''} onChange={(e) => set(r, { date: e.target.value })} style={{ width: 140 }} /> : shortDate(r.date)}</td>
        <td><strong style={{ fontWeight: 500 }}>{r.description}</strong>
          {r.duplicateReason && <div className="expense" style={{ fontSize: 10 }}>Possible duplicate: {r.duplicateReason}</div>}
          {r.issues.map((i) => <div key={i} style={{ fontSize: 10, color: 'hsl(32 60% 35%)' }}>{i}</div>)}
          {r.confidence != null && r.confidence < 0.7 && <div style={{ fontSize: 10, opacity: .6 }}>read with {Math.round(r.confidence * 100)}% confidence</div>}
        </td>
        <td className="amount income">{r.moneyIn != null ? money(r.moneyIn) : ''}</td>
        <td className="amount expense">{r.moneyOut != null ? money(r.moneyOut) : ''}</td>
        <td className="amount">{r.balance != null ? money(r.balance) : ''}</td>
        <td>{editable && !done ? <select className="select" value={r.category ?? r.suggestedCategory ?? ''} onChange={(e) => set(r, { category: e.target.value, kind })} style={{ maxWidth: 200 }}><option value="">Choose…</option>{cats.map((c) => <option key={c}>{c}</option>)}</select> : (r.category ?? r.suggestedCategory ?? '—')}</td>
        <td>{done ? <span className="tag income">imported</span> : editable ? <select className="select" value={r.decision} onChange={(e) => set(r, { decision: e.target.value as ImportRowDto['decision'], kind, category: r.category ?? r.suggestedCategory ?? undefined })} data-testid={`select-decision-${r.rowIndex}`}><option value="pending">Undecided</option><option value="import">Import</option><option value="skip">Skip</option></select> : <StatusTag status={r.decision} />}</td>
      </tr>;
    })}</tbody></table></div></div>
    {editable && <div className="form-actions">
      <button className="button button-ghost" onClick={async () => { if (await confirm('Discard this import? No lines will be added.')) discard.mutate(undefined); }}><Trash2 /> Discard import</button>
      <button className="button button-ghost" disabled={!Object.keys(edits).length || saveEdits.isPending} onClick={() => saveEdits.mutate(undefined)}>Save choices</button>
      <button className="button button-primary" disabled={commit.isPending || (counts.import === 0)} onClick={async () => { if (await confirm(`Add ${counts.import} line(s) to your books?`)) commit.mutate(undefined); }} data-testid="button-commit-import">Import marked lines ({counts.import})</button>
    </div>}
    {element}
  </>;
}

export default function Imports() {
  const business = useBusiness();
  const writable = canWrite(business);
  const list = useApi<ImportBatchDto[]>('/imports');
  const [open, setOpen] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const upload = useAction(async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api<ImportBatchDto>('/imports', { form });
  }, { onSuccess: (b) => setOpen(b.id) });

  return <section className="content">
    <PageHeading eyebrow="Capture" title="Bank statements" description="Upload a statement you downloaded from your bank (PDF, scanned PDF, CSV or Excel). LECOVA never asks for, and never needs, your online banking login." action={writable && !open && <button className="button button-amber" onClick={() => input.current?.click()} disabled={upload.isPending} data-testid="button-upload-statement"><FileUp /> {upload.isPending ? 'Reading statement…' : 'Upload statement'}</button>} />
    <input ref={input} type="file" hidden accept=".csv,.xlsx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} data-testid="input-statement-file" />
    {upload.isPending && <Notice>Reading your statement. Scanned statements are read page by page and can take a minute.</Notice>}
    {open ? <BatchReview id={open} onBack={() => setOpen(null)} /> : list.isLoading ? <LoadingState /> : list.isError ? <ErrorState onRetry={() => list.refetch()} /> : (
      <div className="card table-card"><div className="table-scroll">{list.data?.length ? <table className="data-table"><thead><tr><th>Uploaded</th><th>Type</th><th>Lines</th><th>Balance check</th><th>Status</th><th /></tr></thead><tbody>{list.data.map((b) => <tr key={b.id}><td className="mono">{shortDate(b.createdAt)}</td><td>{b.sourceType.toUpperCase()}</td><td>{b.rowCount}</td><td>{b.balanceCheck ? (b.balanceCheck.ok ? <span className="tag income">balances agree</span> : <span className="tag expense">check needed</span>) : '—'}</td><td><StatusTag status={b.status} /></td><td><button className="button button-ghost button-small" onClick={() => setOpen(b.id)}>{b.status === 'review' ? 'Review' : 'Open'}</button></td></tr>)}</tbody></table> : <EmptyState title="No statements imported yet" description="Download a statement from your banking app or website, then upload it here to review the lines." />}</div></div>
    )}
  </section>;
}
