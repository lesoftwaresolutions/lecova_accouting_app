import { useState } from 'react';
import { View } from 'react-native';
import type { PlatformEarningDto, TransactionDto } from '@workspace/contracts';
import { ActionButton, BrandHeader, Card, EmptyState, ErrorState, Field, LoadingState, Notice, Page } from '@/components/lecova-ui';
import { Chips, Row, Small, Tag, isISODate, money, useApiMutation, useApiQuery } from '@/components/api-ui';
import { ApiError, api, newClientRef } from '@/lib/api';

const PLATFORMS = [
  { value: 'uber_eats', label: 'Uber Eats' },
  { value: 'deliveroo', label: 'Deliveroo' },
  { value: 'just_eat', label: 'Just Eat' },
  { value: 'other', label: 'Other' },
] as const;

function NewStatement({ onDone }: { onDone: () => void }) {
  const [clientRef] = useState(newClientRef);
  const [f, setF] = useState({ platform: 'uber_eats' as (typeof PLATFORMS)[number]['value'], periodStart: '', periodEnd: '', gross: '', tips: '0', bonuses: '0', fees: '0', adjustments: '0', payout: '', payoutDate: '' });
  const [error, setError] = useState('');
  const n = (v: string) => Number(v || 0);
  const expected = Math.round((n(f.gross) + n(f.tips) + n(f.bonuses) + n(f.adjustments) - n(f.fees)) * 100) / 100;
  const save = useApiMutation(() => api('/platform-earnings', { idempotent: true, body: {
    platform: f.platform, periodStart: f.periodStart, periodEnd: f.periodEnd, grossEarnings: n(f.gross), tips: n(f.tips), bonuses: n(f.bonuses), fees: n(f.fees), adjustments: n(f.adjustments), payout: n(f.payout), payoutDate: f.payoutDate || null, clientRef,
  } }));
  const num = (label: string, key: keyof typeof f, testID?: string) => <View style={{ flex: 1 }}><Field label={label} value={f[key]} onChangeText={(v) => setF({ ...f, [key]: v })} keyboardType="numbers-and-punctuation" testID={testID} /></View>;
  return (
    <Card>
      <Chips options={PLATFORMS} value={f.platform} onChange={(v) => setF({ ...f, platform: v })} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="From (YYYY-MM-DD)" value={f.periodStart} onChangeText={(v) => setF({ ...f, periodStart: v })} autoCapitalize="none" testID="input-platform-start" /></View>
        <View style={{ flex: 1 }}><Field label="To" value={f.periodEnd} onChangeText={(v) => setF({ ...f, periodEnd: v })} autoCapitalize="none" testID="input-platform-end" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>{num('Gross earnings £', 'gross', 'input-platform-gross')}{num('Tips £', 'tips')}</View>
      <View style={{ flexDirection: 'row', gap: 10 }}>{num('Bonuses £', 'bonuses')}{num('Fees taken £', 'fees')}</View>
      <View style={{ flexDirection: 'row', gap: 10 }}>{num('Adjustments £', 'adjustments')}{num('Paid to bank £', 'payout', 'input-platform-payout')}</View>
      <Field label="Payout date (optional)" value={f.payoutDate} onChangeText={(v) => setF({ ...f, payoutDate: v })} autoCapitalize="none" />
      {f.payout && Math.abs(expected - n(f.payout)) >= 0.01 ? <Small tone="warn">These add up to {money(expected)} but the payout is {money(n(f.payout))}. Check for a missing line.</Small> : null}
      {error ? <Notice>{error}</Notice> : null}
      <ActionButton title={save.isPending ? 'Saving…' : 'Save statement'} icon="check" disabled={save.isPending} testID="button-platform-save" onPress={async () => {
        setError('');
        if (!isISODate(f.periodStart) || !isISODate(f.periodEnd)) { setError('Enter both period dates as YYYY-MM-DD.'); return; }
        try { await save.mutateAsync(undefined); onDone(); } catch (e) { setError(e instanceof ApiError && e.code === 'possible_duplicate' ? 'A statement for this platform and period already exists.' : e instanceof Error ? e.message : 'Could not save.'); }
      }} />
      <ActionButton title="Cancel" tone="secondary" onPress={onDone} />
    </Card>
  );
}

function Match({ earning, onDone }: { earning: PlatformEarningDto; onDone: (msg: string) => void }) {
  const matches = useApiQuery<TransactionDto[]>(`/platform-earnings/${earning.id}/matches`);
  const rec = useApiMutation((id: string) => api(`/platform-earnings/${earning.id}/reconcile`, { body: { transactionId: id } }));
  if (matches.isLoading) return <LoadingState />;
  if (!matches.data?.length) return <Small>No unmatched deposits near this payout. Import your bank statement first.</Small>;
  return <View style={{ gap: 6 }}>{matches.data.map((t) => <ActionButton key={t.id} tone="secondary" title={`${t.date} · ${t.description} · ${money(t.amount)}`} onPress={async () => { try { await rec.mutateAsync(t.id); onDone('Matched: the deposit now counts once, through this statement.'); } catch (e) { onDone(e instanceof Error ? e.message : 'Could not match.'); } }} />)}</View>;
}

export default function PlatformsScreen() {
  const list = useApiQuery<PlatformEarningDto[]>('/platform-earnings');
  const [adding, setAdding] = useState(false);
  const [matching, setMatching] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  return (
    <Page refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <BrandHeader eyebrow="Delivery work" title="Platform earnings." description="Gross, tips, fees and payout kept separate. Match each payout to its bank deposit so income is never counted twice." />
      {message ? <Notice>{message}</Notice> : null}
      {adding ? <NewStatement onDone={() => setAdding(false)} /> : <ActionButton title="Add a statement" icon="plus" onPress={() => setAdding(true)} testID="button-add-statement" />}
      {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState onRetry={() => void list.refetch()} /> : list.data?.length ? list.data.map((p) => (
        <Card key={p.id} style={{ gap: 4 }}>
          <Row label={`${PLATFORMS.find((x) => x.value === p.platform)?.label ?? p.platform} · ${p.periodStart} to ${p.periodEnd}`} value={money(p.payout)} sub={`Gross ${money(p.grossEarnings)} · tips ${money(p.tips)} · fees ${money(p.fees)}`} />
          {Math.abs(p.payoutDifference) >= 0.01 ? <Small tone="warn">Payout differs from the figures by {money(p.payoutDifference)}.</Small> : null}
          {p.reconciledTransactionId ? <Tag>matched to bank deposit</Tag> : matching === p.id ? <Match earning={p} onDone={(m) => { setMessage(m); setMatching(null); }} /> : <ActionButton title="Match to bank deposit" icon="link" tone="secondary" onPress={() => setMatching(p.id)} />}
        </Card>
      )) : <EmptyState icon="truck" title="No statements yet" description="Add your weekly Uber Eats, Deliveroo or Just Eat statement." />}
    </Page>
  );
}
