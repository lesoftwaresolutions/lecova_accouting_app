import { useState } from 'react';
import { PLATFORMS, type PlatformEarningDto, type TransactionDto } from '@workspace/contracts';
import { Download, Link2, Link2Off, Plus, Trash2 } from 'lucide-react';
import { ErrorState, EmptyState, LoadingState, PageHeading } from '@/components/app-shell';
import { Field, Modal, MoneyInput, Notice, useAction, useApi, useConfirm } from '@/components/kit';
import { ApiError, api, downloadFile, newClientRef } from '@/lib/api';
import { canWrite, useBusiness } from '@/lib/auth';
import { money, shortDate } from '@/lib/format';

const platformLabel = (p: PlatformEarningDto) => p.platformName ?? PLATFORMS.find((x) => x.value === p.platform)?.label ?? p.platform;

function EarningForm({ onClose }: { onClose: () => void }) {
  const [clientRef] = useState(newClientRef);
  const [dupe, setDupe] = useState(false);
  const [f, setF] = useState({ platform: 'uber_eats', platformName: '', periodStart: '', periodEnd: '', grossEarnings: '', tips: '0', bonuses: '0', fees: '0', adjustments: '0', refundsDeductions: '0', payout: '', payoutDate: '', notes: '' });
  const n = (v: string) => Number(v || 0);
  const expected = Math.round((n(f.grossEarnings) + n(f.tips) + n(f.bonuses) + n(f.adjustments) - n(f.fees) - n(f.refundsDeductions)) * 100) / 100;
  const save = useAction((force: boolean) => api(`/platform-earnings${force ? '?confirmDuplicate=true' : ''}`, { body: {
    platform: f.platform, platformName: f.platform === 'other' ? f.platformName || null : null, periodStart: f.periodStart, periodEnd: f.periodEnd,
    grossEarnings: n(f.grossEarnings), tips: n(f.tips), bonuses: n(f.bonuses), fees: n(f.fees), adjustments: n(f.adjustments), refundsDeductions: n(f.refundsDeductions),
    payout: n(f.payout), payoutDate: f.payoutDate || null, notes: f.notes || null, clientRef,
  } }), { success: 'Statement saved', quietErrors: ['possible_duplicate'], onSuccess: onClose });
  const submit = (force = false) => save.mutate(force, { onError: (e) => { if (e instanceof ApiError && e.code === 'possible_duplicate') setDupe(true); } });
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="form-grid">
        <Field label="Platform"><select className="select" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} data-testid="select-platform">{PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></Field>
        {f.platform === 'other' ? <Field label="Platform name"><input className="input" value={f.platformName} onChange={(e) => setF({ ...f, platformName: e.target.value })} /></Field> : <span />}
        <Field label="Statement period from"><input className="input" type="date" required value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} data-testid="input-period-start" /></Field>
        <Field label="to"><input className="input" type="date" required min={f.periodStart} value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} data-testid="input-period-end" /></Field>
        <Field label="Gross earnings (fares / delivery fees) £"><MoneyInput required value={f.grossEarnings} onChange={(v) => setF({ ...f, grossEarnings: v })} testId="input-gross" /></Field>
        <Field label="Tips £"><MoneyInput value={f.tips} onChange={(v) => setF({ ...f, tips: v })} /></Field>
        <Field label="Bonuses / incentives £"><MoneyInput value={f.bonuses} onChange={(v) => setF({ ...f, bonuses: v })} /></Field>
        <Field label="Fees or commission taken £"><MoneyInput value={f.fees} onChange={(v) => setF({ ...f, fees: v })} /></Field>
        <Field label="Adjustments £ (negative if taken off)"><MoneyInput allowNegative value={f.adjustments} onChange={(v) => setF({ ...f, adjustments: v })} /></Field>
        <Field label="Refunds or other deductions £"><MoneyInput value={f.refundsDeductions} onChange={(v) => setF({ ...f, refundsDeductions: v })} /></Field>
        <Field label="Paid to your bank £"><MoneyInput required value={f.payout} onChange={(v) => setF({ ...f, payout: v })} testId="input-payout" /></Field>
        <Field label="Payout date"><input className="input" type="date" value={f.payoutDate} onChange={(e) => setF({ ...f, payoutDate: e.target.value })} /></Field>
      </div>
      {f.payout !== '' && Math.abs(expected - n(f.payout)) >= 0.01 && <Notice tone="warn">The figures add up to {money(expected)}, but the payout is {money(n(f.payout))}. Check the statement for a line you have missed.</Notice>}
      {dupe && <Notice tone="warn">You already have a statement for this platform and period. <button type="button" className="button button-ghost button-small" onClick={() => submit(true)}>Save anyway</button></Notice>}
      <div className="form-actions"><button type="button" className="button button-ghost" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={save.isPending} data-testid="button-save-earning">Save statement</button></div>
    </form>
  );
}

function MatchDialog({ earning, onClose }: { earning: PlatformEarningDto; onClose: () => void }) {
  const matches = useApi<TransactionDto[]>(`/platform-earnings/${earning.id}/matches`);
  const [mismatch, setMismatch] = useState<string | null>(null);
  const rec = useAction(({ id, force }: { id: string; force: boolean }) => api(`/platform-earnings/${earning.id}/reconcile`, { body: { transactionId: id, force } }), { success: 'Matched. The bank deposit no longer counts as separate income.', quietErrors: ['amount_mismatch'], onSuccess: onClose });
  const choose = (id: string, force = false) => rec.mutate({ id, force }, { onError: (e) => { if (e instanceof ApiError && e.code === 'amount_mismatch') setMismatch(id); } });
  return (
    <Modal title="Match to bank deposit" description={`Pick the deposit for this ${money(earning.payout)} payout. Its money is then counted once, through this statement.`} onClose={onClose}>
      {matches.isLoading ? <LoadingState rows={2} /> : matches.data?.length ? <div className="stack">{matches.data.map((t) => <button key={t.id} className="card card-pad" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => choose(t.id)}><strong>{t.description}</strong><div className="inline" style={{ fontSize: 11 }}><span>{shortDate(t.date)}</span><span className="mono">{money(t.amount)}</span><span>{t.category}</span></div></button>)}</div> : <Notice>No unmatched income deposits near this payout date. Import your bank statement or add the deposit first.</Notice>}
      {mismatch && <Notice tone="warn">That deposit is a different amount from the payout. <button className="button button-ghost button-small" onClick={() => choose(mismatch, true)}>Match anyway</button></Notice>}
    </Modal>
  );
}

export default function Platforms() {
  const business = useBusiness();
  const writable = canWrite(business);
  const query = useApi<PlatformEarningDto[]>('/platform-earnings');
  const [form, setForm] = useState(false);
  const [matching, setMatching] = useState<PlatformEarningDto | null>(null);
  const { confirm, element } = useConfirm();
  const unrec = useAction((id: string) => api(`/platform-earnings/${id}/unreconcile`, { method: 'POST' }), { success: 'Unmatched' });
  const del = useAction((id: string) => api(`/platform-earnings/${id}`, { method: 'DELETE' }), { success: 'Statement deleted' });
  const rows = query.data ?? [];
  const total = rows.reduce((a, r) => ({ gross: a.gross + r.grossEarnings, tips: a.tips + r.tips, fees: a.fees + r.fees, payout: a.payout + r.payout }), { gross: 0, tips: 0, fees: 0, payout: 0 });
  const unmatched = rows.filter((r) => !r.reconciledTransactionId).length;

  return <section className="content">
    <PageHeading eyebrow="Delivery work" title="Delivery platforms" description="Record each Uber Eats, Deliveroo or Just Eat statement with gross, tips, fees and payout kept separate. Match each payout to its bank deposit so income is never counted twice." action={writable && <button className="button button-amber" onClick={() => setForm(true)} data-testid="button-new-earning"><Plus /> Add statement</button>} />
    <div className="toolbar"><div className="toolbar-left">{unmatched > 0 && <span className="tag blue">{unmatched} payout(s) not matched to a bank deposit</span>}</div><button className="button button-ghost button-small" onClick={() => void downloadFile('/exports/platform-earnings?format=csv', 'lecova-platform-earnings.csv')}><Download /> CSV</button></div>
    <Notice>Your taxable income is the gross earnings plus tips and bonuses. Platform fees are a business expense. The payout is what reached your bank: if you also import that deposit, match it here.</Notice>
    {query.isLoading ? <LoadingState /> : query.isError ? <ErrorState onRetry={() => query.refetch()} /> : <div className="card table-card"><div className="table-scroll">{rows.length ? <table className="data-table compact"><thead><tr><th>Platform</th><th>Period</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>Tips</th><th style={{ textAlign: 'right' }}>Bonus</th><th style={{ textAlign: 'right' }}>Fees</th><th style={{ textAlign: 'right' }}>Payout</th><th>Bank deposit</th><th /></tr></thead><tbody>{rows.map((r) => <tr key={r.id} data-testid={`row-earning-${r.id}`}>
      <td><strong>{platformLabel(r)}</strong></td>
      <td className="mono" style={{ fontSize: 11 }}>{shortDate(r.periodStart)} – {shortDate(r.periodEnd)}</td>
      <td className="amount">{money(r.grossEarnings)}</td><td className="amount">{money(r.tips)}</td><td className="amount">{money(r.bonuses)}</td><td className="amount expense">{money(r.fees)}</td>
      <td className="amount">{money(r.payout)}{Math.abs(r.payoutDifference) >= 0.01 && <div className="expense" style={{ fontSize: 10 }}>differs by {money(r.payoutDifference)}</div>}</td>
      <td>{r.reconciledTransactionId ? <span className="tag income">matched</span> : <span className="tag">not matched</span>}</td>
      <td><div className="row-actions">{writable && (r.reconciledTransactionId ? <button className="icon-button" title="Unmatch" aria-label="Unmatch" onClick={() => unrec.mutate(r.id)}><Link2Off /></button> : <button className="button button-ghost button-small" onClick={() => setMatching(r)} data-testid={`button-match-${r.id}`}><Link2 /> Match</button>)}{writable && <button className="icon-button" aria-label="Delete statement" onClick={async () => { if (await confirm('Delete this platform statement?')) del.mutate(r.id); }}><Trash2 /></button>}</div></td>
    </tr>)}<tr><td colSpan={2}><strong>Total</strong></td><td className="amount"><strong>{money(total.gross)}</strong></td><td className="amount">{money(total.tips)}</td><td /><td className="amount">{money(total.fees)}</td><td className="amount">{money(total.payout)}</td><td colSpan={2} /></tr></tbody></table> : <EmptyState title="No platform statements yet" description="Add your weekly or monthly statement, or upload it on the Receipts & documents page as a “Delivery platform statement”." />}</div></div>}
    {form && <Modal wide title="Add a platform statement" onClose={() => setForm(false)}><EarningForm onClose={() => setForm(false)} /></Modal>}
    {matching && <MatchDialog earning={matching} onClose={() => setMatching(null)} />}
    {element}
  </section>;
}
