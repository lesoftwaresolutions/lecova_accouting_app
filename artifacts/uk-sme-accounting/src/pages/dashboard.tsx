import type { CashFlowDto, DashboardDto } from '@workspace/contracts';
import { ArrowUpRight, Bike, CircleCheck, FileText, Landmark, PoundSterling, ReceiptText, ScanLine, TrendingUp } from 'lucide-react';
import { Link } from 'wouter';
import { ErrorState, PageHeading } from '@/components/app-shell';
import { Notice, useApi } from '@/components/kit';
import { useBusiness } from '@/lib/auth';
import { addMonthsISO } from '@/lib/dates';
import { money, shortDate, taxYearLabel, todayISO } from '@/lib/format';

export default function Dashboard() {
  const business = useBusiness();
  const query = useApi<DashboardDto>('/dashboard/summary');
  const today = todayISO();
  const from = `${addMonthsISO(today, -7).slice(0, 7)}-01`;
  const cash = useApi<CashFlowDto>(`/reports/cash-flow?from=${from}&to=${today}`);
  const isCompany = business.type === 'limited_company';

  if (query.isLoading) return <section className="content"><PageHeading eyebrow="Overview" title="Your books, clearly." description="Loading your figures…" /><div className="loading-grid"><div className="skeleton wide" /><div className="skeleton tall" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div></section>;
  if (query.isError || !query.data) return <section className="content"><PageHeading eyebrow="Overview" title="Your books, clearly." description="" /><ErrorState onRetry={() => query.refetch()} /></section>;
  const d = query.data;
  const periodLabel = isCompany ? `Financial year ${shortDate(d.periodStart)} – ${shortDate(d.periodEnd)}` : `${taxYearLabel(d.taxYear)} tax year`;
  const deadlineDays = d.filingDeadline ? Math.max(0, Math.round((Date.parse(d.filingDeadline) - Date.parse(today)) / 86_400_000)) : null;
  const months = cash.data?.months ?? [];
  const maxIn = Math.max(1, ...months.map((m) => m.moneyIn));
  const empty = !d.recent.length && d.income === 0 && d.expenses === 0;

  return <section className="content">
    <PageHeading eyebrow={`${business.name} · ${periodLabel}`} title="Your books, clearly." description="Figures come from the records you have confirmed in LECOVA. Profit and tax figures are estimates." action={<div className="inline"><Link href="/documents" className="button button-ghost"><ScanLine /> Scan a receipt</Link><Link href="/transactions?new=1" className="button button-primary" data-testid="button-add-first-transaction"><ReceiptText /> Add a transaction</Link></div>} />
    {(d.pendingReview.documents > 0 || d.pendingReview.importRows > 0) && (
      <Notice tone="warn">
        Waiting for your review: {d.pendingReview.documents > 0 && <Link href="/documents" style={{ textDecoration: 'underline' }}>{d.pendingReview.documents} document(s)</Link>}
        {d.pendingReview.documents > 0 && d.pendingReview.importRows > 0 && ' and '}
        {d.pendingReview.importRows > 0 && <Link href="/imports" style={{ textDecoration: 'underline' }}>{d.pendingReview.importRows} bank statement row(s)</Link>}. They are not in your totals until confirmed.
      </Notice>
    )}
    {empty && <Notice>Your books are empty. Add a transaction, scan a receipt or import a bank statement to get started.</Notice>}
    <div className="dashboard-grid">
      <div className="card hero-card">
        <p className="eyebrow">{periodLabel}, so far</p>
        <h2>{d.profit >= 0 ? 'Here is where you stand.' : 'Costs are ahead of income so far.'}</h2>
        <p>Income less allowable costs{!isCompany && d.mileageClaimEstimate > 0 ? ' and your mileage estimate' : ''}. Keep adding records as you go and the picture stays accurate.</p>
        <div className="hero-stat"><div className="card-label">Estimated profit</div><div className="metric" data-testid="metric-profit">{money(d.profit)}</div><div style={{ color: 'hsl(var(--primary-foreground) / .54)', fontSize: 11, marginTop: 6 }}>estimate, before tax</div></div>
      </div>
      <div className="card deadline">
        {deadlineDays !== null ? <>
          <div className="card-label">Self Assessment online deadline</div>
          <div className="metric">{deadlineDays}<span style={{ fontFamily: 'var(--app-font-sans)', fontSize: 16, letterSpacing: 0 }}> days</span></div>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.min(100, Math.max(8, 100 - deadlineDays / 6.5))}%` }} /></div>
          <div className="deadline-foot"><span>{shortDate(d.filingDeadline)}</span><span>for {taxYearLabel(d.taxYear)}</span></div>
        </> : <>
          <div className="card-label">Company deadlines</div>
          <p className="subhead" style={{ marginTop: 10 }}>Corporation tax and accounts deadlines depend on your company's accounting period. Check them with Companies House and HMRC or your accountant.</p>
        </>}
      </div>
      <div className="card card-pad stat-card stat-accent span-3"><div className="card-header"><span className="card-label">Income</span><TrendingUp style={{ width: 17, color: 'hsl(var(--accent))' }} /></div><div className="metric" data-testid="metric-income">{money(d.income)}</div><div className="metric-note">business income recorded</div></div>
      <div className="card card-pad stat-card stat-blue span-3"><div className="card-header"><span className="card-label">Allowable costs</span><PoundSterling style={{ width: 17, color: 'hsl(var(--ring))' }} /></div><div className="metric" data-testid="metric-expenses">{money(d.expenses)}</div><div className="metric-note">business expenses</div></div>
      <div className="card card-pad stat-card stat-sage span-3"><div className="card-header"><span className="card-label">Business miles</span><Bike style={{ width: 17, color: 'hsl(154 28% 47%)' }} /></div><div className="metric">{d.mileageMiles.toLocaleString('en-GB')}</div><div className="metric-note">{isCompany ? 'logged this period' : `${money(d.mileageClaimEstimate)} estimated claim`}</div></div>
      <div className="card card-pad stat-card span-3"><div className="card-header"><span className="card-label">VAT threshold</span><CircleCheck style={{ width: 17, color: 'hsl(154 28% 47%)' }} /></div><div className="metric">{d.vatThreshold.percent}%</div><div className="progress-track" style={{ marginTop: 20 }}><div className="progress-fill" style={{ width: `${Math.min(100, d.vatThreshold.percent)}%`, background: 'hsl(154 28% 47%)' }} /></div><div className="metric-note">{money(d.vatThreshold.rolling12MonthTurnover)} of {money(d.vatThreshold.threshold)}, last 12 months</div></div>
      <div className="card card-pad span-4"><div className="card-header"><span className="card-label">Money owed to you</span><FileText style={{ width: 17 }} /></div><div className="metric">{money(d.outstandingInvoices.total)}</div><div className="metric-note">{d.outstandingInvoices.count} unpaid invoice(s){d.outstandingInvoices.overdueCount > 0 && <> · <span className="expense">{d.outstandingInvoices.overdueCount} overdue ({money(d.outstandingInvoices.overdueTotal)})</span></>}</div><Link href="/invoices" style={{ color: 'hsl(var(--ring))', fontSize: 11, marginTop: 10, display: 'inline-block' }}>Open invoices <ArrowUpRight style={{ width: 13, verticalAlign: 'middle' }} /></Link></div>
      <div className="card card-pad span-8">
        <div className="card-header"><div><span className="card-label">Money in by month</span><h2 style={{ marginTop: 7 }}>Cash coming in</h2></div><span className="tag blue">last {months.length || 8} months · all money in</span></div>
        {cash.isLoading ? <div className="skeleton" style={{ height: 160 }} /> : months.length ? (
          <div className="chart-wrap">{months.map((m, i) => <div className="bar-column" key={m.month} title={`${m.month}: in ${money(m.moneyIn)}, out ${money(m.moneyOut)}`}><div className={`bar ${i === months.length - 1 ? 'active' : ''}`} style={{ height: `${Math.max(2, (m.moneyIn / maxIn) * 100)}%`, animationDelay: `${i * 60}ms` }} /><span className="bar-label">{new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(`${m.month}-01T00:00:00Z`))}</span></div>)}</div>
        ) : <p className="subhead">No money in recorded yet.</p>}
      </div>
      {d.platform && (
        <div className="card card-pad span-12"><div className="card-header"><div><span className="card-label">Delivery platforms this period</span><h2 style={{ marginTop: 7 }}>Earnings, kept separate</h2></div><Link href="/platforms" style={{ color: 'hsl(var(--ring))', fontSize: 11 }}>Details <ArrowUpRight style={{ width: 13, verticalAlign: 'middle' }} /></Link></div>
          <div className="split-stats"><div><span className="card-label">Gross</span><div className="metric">{money(d.platform.gross)}</div></div><div><span className="card-label">Tips</span><div className="metric">{money(d.platform.tips)}</div></div><div><span className="card-label">Fees</span><div className="metric">{money(d.platform.fees)}</div></div><div><span className="card-label">Paid out</span><div className="metric">{money(d.platform.payouts)}</div></div></div>
        </div>
      )}
      <div className="card card-pad span-12"><div className="card-header"><div><span className="card-label">Recent activity</span><h2 style={{ marginTop: 7 }}>Latest records</h2></div><Link href="/transactions" style={{ color: 'hsl(var(--ring))', fontSize: 11 }} data-testid="link-view-transactions">View all <ArrowUpRight style={{ width: 13, verticalAlign: 'middle' }} /></Link></div>
        <div className="activity-list">{d.recent.length ? d.recent.slice(0, 6).map((item) => <div className="activity-row" key={item.id} data-testid={`activity-${item.id}`}><div className={`activity-dot ${item.kind}`}>{item.source?.startsWith('Bank') ? <Landmark style={{ width: 14 }} /> : <FileText style={{ width: 14 }} />}</div><div><strong>{item.description}</strong><small>{item.category} · {shortDate(item.date)}</small></div><span className={`activity-amount ${item.kind === 'expense' ? 'expense' : 'income'}`}>{item.kind === 'expense' ? '−' : '+'}{money(item.amount)}</span></div>) : <p className="subhead">Your next transaction will appear here.</p>}</div>
      </div>
    </div>
  </section>;
}
