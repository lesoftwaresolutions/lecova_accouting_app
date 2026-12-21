import { Fragment, useState } from 'react';
import type { TaxSummaryDto } from '@workspace/contracts';
import { CheckCircle2, Info, Printer } from 'lucide-react';
import { ErrorState, LoadingState, PageHeading } from '@/components/app-shell';
import { NotesList, Notice, Section, useApi } from '@/components/kit';
import { useBusiness } from '@/lib/auth';
import { currentTaxYear, money, recentTaxYears, shortDate, taxYearLabel } from '@/lib/format';

export default function SelfAssessment() {
  const business = useBusiness();
  const isCompany = business.type === 'limited_company';
  const [taxYear, setTaxYear] = useState(currentTaxYear());
  const query = useApi<TaxSummaryDto>(`/reports/tax-summary?taxYear=${taxYear}`);
  const d = query.data;
  const maxExpense = Math.max(1, ...(d?.expensesByGroup ?? []).map((e) => e.amount));

  return <section className="content">
    <PageHeading eyebrow={isCompany ? 'Company tax' : 'Self Assessment'} title={isCompany ? 'Corporation tax estimate' : 'Tax summary'} description={isCompany ? 'Your company profit for the financial year and a rough corporation tax estimate.' : 'Your self-employment figures grouped under the expense headings used on the Self Assessment self-employment pages, with a rough tax estimate.'} action={<button className="button button-ghost" onClick={() => window.print()} data-testid="button-download-sa-pdf"><Printer /> Print / save as PDF</button>} />
    <div className="toolbar"><div className="toolbar-left"><select className="select" value={taxYear} onChange={(e) => setTaxYear(e.target.value)} aria-label="Tax year" data-testid="select-sa-tax-year">{recentTaxYears(6).map((y) => <option key={y} value={y}>{isCompany ? `Financial year starting in ${taxYearLabel(y)}` : `Tax year ${taxYearLabel(y)}`}</option>)}</select></div></div>
    {query.isLoading ? <LoadingState rows={5} /> : query.isError || !d ? <ErrorState onRetry={() => query.refetch()} /> : <>
      <Notice tone="warn">{d.disclaimer}</Notice>
      <div className="statement-hero"><div className="statement-intro"><p className="eyebrow">For your review</p><h2>{isCompany ? `${shortDate(d.periodStart)} – ${shortDate(d.periodEnd)}` : `${taxYearLabel(d.taxYear)} so far`}</h2><p>Figures come from records you have confirmed. Check them, then use them to complete your return yourself or pass them to your accountant.</p><div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 25, color: 'hsl(var(--primary-foreground) / .7)', fontSize: 11 }}><CheckCircle2 style={{ width: 16, color: 'hsl(var(--accent))' }} /> Period: {shortDate(d.periodStart)} — {shortDate(d.periodEnd)}{d.filingDeadline && ` · online filing deadline ${shortDate(d.filingDeadline)}`}</div></div><div className="profit-box"><small>{isCompany ? 'Profit before corporation tax (estimate)' : 'Net profit (estimate)'}</small><div className="metric" data-testid="text-net-profit">{money(d.netProfit)}</div><small>Turnover {money(d.turnover)} less allowable expenses {money(d.allowableExpenses)}</small></div></div>
      <div className="dashboard-grid">
        <Section className="span-6" label="Expenses by heading" title="Where your allowable costs go">
          <div className="bar-breakdown">{d.expensesByGroup.length ? d.expensesByGroup.map((item) => <div className="breakdown-row" key={item.label}><div className="breakdown-meta"><span>{item.label}</span><span>{money(item.amount)}</span></div><div className="progress-track"><div className="progress-fill" style={{ width: `${Math.round((item.amount / maxExpense) * 100)}%`, background: 'hsl(var(--ring))' }} /></div></div>) : <p className="subhead">No allowable expenses recorded for this period.</p>}</div>
          {!isCompany && d.mileage.estimatedClaim > 0 && <div className="hmrc-note" style={{ marginTop: 14 }}><Info style={{ width: 14, verticalAlign: 'middle', marginRight: 5 }} /> Includes {money(d.mileage.estimatedClaim)} for {d.mileage.businessMiles.toLocaleString('en-GB')} business miles at HMRC simplified rates.</div>}
        </Section>
        <Section className="span-6" label="Rough estimate, not your bill" title={d.estimate.label}>
          {d.estimate.available ? <div className="kv">{d.estimate.lines.map((l) => <Fragment key={l.label}><span>{l.label}</span><span className="mono">{money(l.amount)}</span></Fragment>)}<span className="total">Estimated total</span><span className="total mono" data-testid="text-tax-estimate">{money(d.estimate.total)}</span></div> : <Notice>An estimate is not available for this business.</Notice>}
          <NotesList notes={d.estimate.assumptions} />
        </Section>
        {d.mileage.notes.length > 0 && <Section className="span-12" label="Mileage" title="Notes on vehicles"><NotesList notes={d.mileage.notes} /></Section>}
      </div>
    </>}
  </section>;
}
