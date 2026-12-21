import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import type { ImportBatchDto, ImportRowDto } from '@workspace/contracts';
import { ActionButton, BrandHeader, Card, EmptyState, ErrorState, LoadingState, Notice, Page } from '@/components/lecova-ui';
import { Row, Small, Tag, money, useApiMutation, useApiQuery } from '@/components/api-ui';
import { api, uploadFile } from '@/lib/api';
import { useColors } from '@/hooks/useColors';

function Review({ id, onBack }: { id: string; onBack: () => void }) {
  const colors = useColors();
  const batch = useApiQuery<ImportBatchDto>(`/imports/${id}`);
  const decide = useApiMutation((rows: { id: string; decision: ImportRowDto['decision']; kind?: 'income' | 'expense'; category?: string }[]) => api(`/imports/${id}/rows`, { method: 'PATCH', body: { rows } }));
  const commit = useApiMutation(() => api<{ created: number }>(`/imports/${id}/commit`, { method: 'POST' }));
  const [done, setDone] = useState<number | null>(null);
  if (batch.isLoading) return <LoadingState />;
  if (batch.isError || !batch.data) return <ErrorState onRetry={() => void batch.refetch()} />;
  const b = batch.data;
  const rows = b.rows ?? [];
  const toImport = rows.filter((r) => r.decision === 'import' && !r.transactionId).length;
  const set = (r: ImportRowDto, decision: ImportRowDto['decision']) => {
    const kind = r.kind ?? (r.moneyIn ? 'income' : 'expense');
    decide.mutate([{ id: r.id, decision, kind, category: r.category ?? r.suggestedCategory ?? (kind === 'income' ? 'Other business income' : 'Other allowable costs') }]);
  };
  return (
    <>
      <ActionButton title="All statements" icon="arrow-left" tone="secondary" onPress={onBack} />
      {b.balanceCheck ? <Notice>{b.balanceCheck.message}</Notice> : null}
      {b.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
      {done !== null ? <Notice>{done} transaction(s) added to your books.</Notice> : null}
      <Small>Tap Import or Skip on each line. Likely duplicates are already set to Skip. Nothing is added until you press the button at the bottom.</Small>
      {rows.map((r) => (
        <Card key={r.id} style={{ gap: 6, opacity: r.decision === 'skip' ? 0.6 : 1 }}>
          <Row label={r.description} sub={`${r.date ?? 'no date'}${r.suggestedCategory ? ` · ${r.suggestedCategory}` : ''}`} value={r.moneyIn != null ? `+${money(r.moneyIn)}` : r.moneyOut != null ? `−${money(r.moneyOut)}` : ''} />
          {r.duplicateReason ? <Small tone="warn">Possible duplicate: {r.duplicateReason}</Small> : null}
          {r.issues.map((i) => <Small key={i} tone="warn">{i}</Small>)}
          {r.transactionId ? <Tag>imported</Tag> : b.status === 'review' ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {(['import', 'skip'] as const).map((d) => (
                <Pressable key={d} accessibilityRole="button" onPress={() => set(r, d)} style={{ flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center', backgroundColor: r.decision === d ? colors.primary : colors.secondary }} testID={`button-row-${d}-${r.rowIndex}`}>
                  <Text style={{ color: r.decision === d ? colors.primaryForeground : colors.secondaryForeground, fontFamily: 'DMSans_700Bold', fontSize: 12, textTransform: 'capitalize' }}>{d}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </Card>
      ))}
      {b.status === 'review' ? <ActionButton title={commit.isPending ? 'Importing…' : `Import ${toImport} line(s)`} icon="check" disabled={!toImport || commit.isPending} onPress={async () => setDone((await commit.mutateAsync(undefined)).created)} testID="button-import-commit" /> : null}
    </>
  );
}

export default function ImportScreen() {
  const list = useApiQuery<ImportBatchDto[]>('/imports');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const upload = useApiMutation(async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'text/csv', 'text/comma-separated-values', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '*/*'], copyToCacheDirectory: true });
    if (r.canceled || !r.assets[0]) return null;
    const a = r.assets[0];
    return uploadFile<ImportBatchDto>('/imports', { uri: a.uri, name: a.name, type: a.mimeType ?? 'application/octet-stream' });
  });
  return (
    <Page refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <BrandHeader eyebrow="Capture" title="Bank statements." description="Upload a statement you downloaded from your bank: PDF, scanned PDF, CSV or Excel. LECOVA never asks for your online banking login." />
      {error ? <Notice>{error}</Notice> : null}
      {open ? <Review id={open} onBack={() => setOpen(null)} /> : <>
        <ActionButton title={upload.isPending ? 'Reading statement…' : 'Upload a statement'} icon="upload" disabled={upload.isPending} testID="button-upload-statement" onPress={async () => {
          setError('');
          try { const b = await upload.mutateAsync(undefined); if (b) setOpen(b.id); } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed.'); }
        }} />
        {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState onRetry={() => void list.refetch()} /> : list.data?.length ? list.data.map((b) => (
          <Card key={b.id}><Row label={`${b.sourceType.toUpperCase()} statement · ${b.rowCount} lines`} sub={`${b.createdAt.slice(0, 10)} · ${b.status}${b.balanceCheck ? (b.balanceCheck.ok ? ' · balances agree' : ' · check needed') : ''}`} onPress={() => setOpen(b.id)} /></Card>
        )) : <EmptyState icon="file-text" title="No statements yet" description="Download a statement from your banking app, then upload it here to review each line." />}
      </>}
    </Page>
  );
}
