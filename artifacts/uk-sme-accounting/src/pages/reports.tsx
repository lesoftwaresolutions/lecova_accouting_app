import { Fragment, useState } from 'react';
import type { CashFlowDto, ProfitAndLossDto } from '@workspace/contracts';
import { Download, Printer } from 'lucide-react';
import { ErrorState, LoadingState, PageHeading } from '@/components/app-shell';
import { NotesList, Section, useApi } from '@/components/kit';
import { downloadFile } from '@/lib/api';
import { useBusiness } from '@/lib/auth';
import { currentTaxYear, money, recentTaxYears, shortDate, taxYearLabel, todayISO } from '@/lib/format';

export default function Reports() {
  const business = useBusiness();
  const isCompany = business.type === 'limited_company';
  const [mode, setMode] = useState<'taxYear' | 'custom' | 'default'>(isCompany ? 'default' : 'taxYear');
  const [taxYear, setTaxYear] = useState(currentTaxYear());
  const [from, setFrom] = useState(`${todayISO().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayISO());
  const qs = mode === 'taxYear' ? `taxYear=${taxYear}` : mode === 'custom' ? `from=${from}&to=${to}` : '';
  const pnl = useApi<ProfitAndLossDto>(`/reports/profit-and-loss?${qs}`);
  const cash = useApi<CashFlowDto>(`/reports/cash-flow?${qs}`);
  const exportLink = (dataset: string, format: 'csv' | 'xlsx') => () => void downloadFile(`/exports/${dataset}?format=${format}&${qs}`, `lecova-${dataset}.${format}`);

  return <section className="content">
    <PageHeading eyebrow="Insight" title="Reports & exports" description="Profit and loss and cash flow from your confirmed records. Export them for your own files or your accountant." action={<button className="button button-ghost" onClick={() => window.print()}><Printer /> Print</button>} />
    <div className="toolbar">
      <div className="toolbar-left">
        <select className="select" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label="Period type">
          {isCompany && <option value="default">Current financial year</option>}
          <option value="taxYear">Tax year (6 April – 5 April)</option>
          <option value="custom">Custom dates</option>
        </select>
        {mode === 'taxYear' && <select className="select" value={taxYear} onChange={(e) => setTaxYear(e.target.value)} aria-label="Tax year">{recentTaxYears(6).map((y) => <option key={y} value={y}>{taxYearLabel(y)}</option>)}</select>}
        {mode === 'custom' && <><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" /><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To" /></>}
      </div>
    </div>
    <div className="dashboard-grid">
      <Section className="span-7" label={pnl.data ? `${shortDate(pnl.data.from)} – ${shortDate(pnl.data.to)} · ${pnl.data.basis}` : 'Profit and loss'} title="Profit and loss" action={<div className="inline"><button className="button button-ghost button-small" onClick={exportLink('profit-and-loss', 'csv')}><Download /> CSV</button><button className="button button-ghost button-small" onClick={exportLink('profit-and-loss', 'xlsx')}><Download /> Excel</button></div>}>
        {pnl.isLoading ? <LoadingState /> : pnl.isError || !pnl.data ? <ErrorState onRetry={() => pnl.refetch()} /> : <>
          <div className="kv" data-testid="pnl-table">
            <strong style={{ gridColumn: '1 / -1', marginTop: 4 }}>Income</strong>
            {pnl.data.income.map((l) => <Fragment key={l.label}><span>{l.label}</span><span className="mono">{money(l.amount)}</span></Fragment>)}
            <span className="total">Total income</span><span className="total mono" data-testid="pnl-income">{money(pnl.data.totalIncome)}</span>
            <strong style={{ gridColumn: '1 / -1', marginTop: 12 }}>Allowable expenses</strong>
            {pnl.data.expenses.map((l) => <Fragment key={l.label}><span>{l.label}</span><span className="mono">{money(l.amount)}</span></Fragment>)}
            {pnl.data.mileageClaimEstimate > 0 && <><span>Mileage at HMRC simplified rates (estimate)</span><span className="mono">{money(pnl.data.mileageClaimEstimate)}</span></>}
            <span className="total">Total allowable expenses</span><span className="total mono">{money(pnl.data.totalAllowableExpenses + pnl.data.mileageClaimEstimate)}</span>
            <span className="total" style={{ fontSize: 14 }}>Net profit (estimate)</span><span className="total mono" style={{ fontSize: 14 }} data-testid="pnl-profit">{money(pnl.data.netProfit)}</span>
            {pnl.data.disallowedExpenses > 0 && <><span style={{ opacity: .7 }}>Recorded but not allowable</span><span className="mono" style={{ opacity: .7 }}>{money(pnl.data.disallowedExpenses)}</span></>}
          </div>
          <NotesList notes={pnl.data.notes} />
        </>}
      </Section>
      <Section className="span-5" label="Money actually in and out" title="Cash flow">
        {cash.isLoading ? <LoadingState /> : cash.isError || !cash.data ? <ErrorState onRetry={() => cash.refetch()} /> : <>
          <table className="data-table compact" style={{ minWidth: 0 }}><thead><tr><th>Month</th><th style={{ textAlign: 'right' }}>In</th><th style={{ textAlign: 'right' }}>Out</th><th style={{ textAlign: 'right' }}>Net</th></tr></thead><tbody>{cash.data.months.map((m) => <tr key={m.month}><td className="mono">{m.month}</td><td className="amount income">{money(m.moneyIn)}</td><td className="amount expense">{money(m.moneyOut)}</td><td className="amount">{money(m.net)}</td></tr>)}<tr><td><strong>Total</strong></td><td className="amount"><strong>{money(cash.data.totalIn)}</strong></td><td className="amount"><strong>{money(cash.data.totalOut)}</strong></td><td className="amount"><strong>{money(cash.data.net)}</strong></td></tr></tbody></table>
          <NotesList notes={cash.data.notes} />
        </>}
      </Section>
      <Section className="span-12" label="Your data" title="Exports">
        <div className="inline">
          {[['transactions', 'Transactions'], ['mileage', 'Mileage log'], ['invoices', 'Invoices'], ['platform-earnings', 'Platform earnings'], ['profit-and-loss', 'Profit and loss']].map(([d, label]) => (
            <span key={d} className="inline card card-pad" style={{ padding: 10 }}><strong style={{ fontSize: 12 }}>{label}</strong><button className="button button-ghost button-small" onClick={exportLink(d, 'csv')}>CSV</button><button className="button button-ghost button-small" onClick={exportLink(d, 'xlsx')}>Excel</button></span>
          ))}
        </div>
        <p className="subhead" style={{ marginTop: 10, fontSize: 11 }}>Exports use the period selected above. Spreadsheet cells that start with =, +, - or @ are prefixed so they cannot run as formulas.</p>
      </Section>
    </div>
  </section>;
}
