import type { CashFlowDto, ProfitAndLossDto } from '@workspace/contracts';
import { BrandHeader, Card, ErrorState, LoadingState, Notice, Page } from '@/components/lecova-ui';
import { Row, Small, money, useApiQuery } from '@/components/api-ui';
import { useAuth } from '@/providers/auth-provider';
import { currentTaxYear, formatTaxYear } from '@/lib/finance';

export default function ReportsScreen() {
  const { business } = useAuth();
  const isCompany = business?.type === 'limited_company';
  const qs = isCompany ? '' : `taxYear=${currentTaxYear()}`;
  const pnl = useApiQuery<ProfitAndLossDto>(`/reports/profit-and-loss?${qs}`);
  const cash = useApiQuery<CashFlowDto>(`/reports/cash-flow?${qs}`);
  return (
    <Page refreshing={pnl.isRefetching} onRefresh={() => { void pnl.refetch(); void cash.refetch(); }}>
      <BrandHeader eyebrow="Insight" title="Reports." description={isCompany ? 'Current financial year, from your confirmed records.' : `${formatTaxYear(currentTaxYear())} tax year, from your confirmed records.`} />
      {pnl.isLoading ? <LoadingState /> : pnl.isError || !pnl.data ? <ErrorState onRetry={() => void pnl.refetch()} /> : (
        <Card>
          <Row label="Profit and loss" sub={`${pnl.data.from} to ${pnl.data.to} · ${pnl.data.basis}`} strong />
          {pnl.data.income.map((l) => <Row key={l.label} label={l.label} value={money(l.amount)} />)}
          <Row label="Total income" value={money(pnl.data.totalIncome)} strong />
          {pnl.data.expenses.map((l) => <Row key={l.label} label={l.label} value={money(l.amount)} />)}
          {pnl.data.mileageClaimEstimate > 0 ? <Row label="Mileage (estimate)" value={money(pnl.data.mileageClaimEstimate)} /> : null}
          <Row label="Net profit (estimate)" value={money(pnl.data.netProfit)} strong />
          {pnl.data.notes.map((n) => <Small key={n} tone="muted">{n}</Small>)}
        </Card>
      )}
      {cash.data ? (
        <Card>
          <Row label="Cash flow" strong />
          {cash.data.months.map((m) => <Row key={m.month} label={m.month} sub={`in ${money(m.moneyIn)} · out ${money(m.moneyOut)}`} value={money(m.net)} />)}
          <Row label="Net movement" value={money(cash.data.net)} strong />
        </Card>
      ) : null}
      <Notice>CSV and Excel exports are on the web app (Reports & exports), so files are not saved on your phone.</Notice>
    </Page>
  );
}
