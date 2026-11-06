import { useGetDashboard } from '@workspace/api-client-react';
import { ArrowUpRight, Bike, CalendarDays, CircleCheck, FileText, PoundSterling, ReceiptText, TrendingUp } from 'lucide-react';
import { Link } from 'wouter';
import { ErrorState, LoadingState, PageHeading } from '@/components/app-shell';

const money = (value = 0) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 2 }).format(value);
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(value));

export default function Dashboard() {
  const query = useGetDashboard();
  if (query.isLoading) return <section className="content"><PageHeading eyebrow="2025 / 26 tax year · sample data" title="Your books, clearly." description="Illustrative rider account. These figures are examples, not live financial records." /><div className="loading-grid"><div className="skeleton wide" /><div className="skeleton tall" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div></section>;
  if (query.isError || !query.data) return <section className="content"><PageHeading eyebrow="2025 / 26 tax year · sample data" title="Your books, clearly." description="Illustrative rider account. These figures are examples, not live financial records." /><ErrorState onRetry={() => query.refetch()} /></section>;
  const data = query.data;
  const activity = data.recentActivity ?? [];
  const turnover = data.turnover ?? 0;
  const expenses = data.expenses ?? 0;
  const profit = data.profit ?? turnover - expenses;
  const vatProgress = data.vatProgress ?? 0;
  const chart = [0.3, 0.46, 0.38, 0.68, 0.52, 0.75, 0.63, 0.91];
  return <section className="content">
    <PageHeading eyebrow={`${data.taxYear} tax year · sample data`} title="Your books, clearly." description="Illustrative rider account. These figures are examples, not live financial records." action={<Link href="/transactions" className="button button-primary" data-testid="button-add-first-transaction"><ReceiptText /> Add a transaction</Link>} />
    <div className="dashboard-grid">
      <div className="card hero-card">
        <p className="eyebrow">Your tax year, in plain English</p>
        <h2>Every pound has a place. You are on track.</h2>
        <p>Turnover minus allowable costs gives you the clearest view of the profit HMRC cares about. Keep logging as you go and tax time will feel much smaller.</p>
        <div className="hero-stat"><div className="card-label">Estimated profit</div><div className="metric">{money(profit)}</div><div style={{ color: 'hsl(var(--primary-foreground) / .54)', fontSize: 11, marginTop: 6 }}>after recorded expenses</div></div>
      </div>
      <div className="card deadline">
        <div className="card-label">Self Assessment deadline</div>
        <div className="metric">{data.deadlineDays ?? 0}<span style={{ fontFamily: 'var(--app-font-sans)', fontSize: 16, letterSpacing: 0 }}> days</span></div>
        <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.min(100, Math.max(8, 100 - (data.deadlineDays ?? 0) / 3.7))}%` }} /></div>
        <div className="deadline-foot"><span>31 January 2027</span><span>Online filing</span></div>
      </div>
      <div className="card card-pad stat-card stat-accent span-3"><div className="card-header"><span className="card-label">Turnover</span><TrendingUp style={{ width: 17, color: 'hsl(var(--accent))' }} /></div><div className="metric">{money(turnover)}</div><div className="metric-note">income recorded this year</div></div>
      <div className="card card-pad stat-card stat-blue span-3"><div className="card-header"><span className="card-label">Allowable costs</span><PoundSterling style={{ width: 17, color: 'hsl(var(--ring))' }} /></div><div className="metric">{money(expenses)}</div><div className="metric-note">deductible expenses</div></div>
      <div className="card card-pad stat-card stat-sage span-3"><div className="card-header"><span className="card-label">Miles logged</span><Bike style={{ width: 17, color: 'hsl(154 28% 47%)' }} /></div><div className="metric">{(data.mileageMiles ?? 0).toLocaleString('en-GB')}</div><div className="metric-note">{money(data.mileageClaim)} claim at HMRC rates</div></div>
      <div className="card card-pad stat-card span-3"><div className="card-header"><span className="card-label">VAT threshold</span><CircleCheck style={{ width: 17, color: 'hsl(154 28% 47%)' }} /></div><div className="metric">{vatProgress}%</div><div className="progress-track" style={{ marginTop: 20 }}><div className="progress-fill" style={{ width: `${vatProgress}%`, background: 'hsl(154 28% 47%)' }} /></div><div className="metric-note">of £90,000 registration threshold</div></div>
      <div className="card card-pad span-7"><div className="card-header"><div><span className="card-label">Income rhythm</span><h2 style={{ marginTop: 7 }}>A steady road ahead</h2></div><span className="tag blue">last 8 months</span></div><div className="chart-wrap">{chart.map((height, index) => <div className="bar-column" key={index}><div className={`bar ${index === 7 ? 'active' : ''}`} style={{ height: `${height * 100}%`, animationDelay: `${index * 60}ms` }} /><span className="bar-label">{['Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'][index]}</span></div>)}</div></div>
      <div className="card card-pad span-5"><div className="card-header"><div><span className="card-label">Recent activity</span><h2 style={{ marginTop: 7 }}>The latest miles</h2></div><Link href="/transactions" style={{ color: 'hsl(var(--ring))', fontSize: 11 }} data-testid="link-view-transactions">View all <ArrowUpRight style={{ width: 13, verticalAlign: 'middle' }} /></Link></div><div className="activity-list">{activity.length ? activity.slice(0, 4).map((item) => <div className="activity-row" key={item.id} data-testid={`activity-${item.id}`}><div className={`activity-dot ${item.kind}`}><FileText style={{ width: 14 }} /></div><div><strong>{item.label}</strong><small>{item.detail} · {dateLabel(item.date)}</small></div><span className={`activity-amount ${item.kind === 'expense' ? 'expense' : 'income'}`}>{item.kind === 'expense' ? '−' : '+'}{money(item.amount)}</span></div>) : <p className="subhead">Your next transaction will appear here.</p>}</div></div>
    </div>
  </section>;
}