import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { AssistantAnswerDto } from '@workspace/contracts';
import { ActionButton, BrandHeader, Card, Field, FormPage, Notice } from '@/components/lecova-ui';
import { Row, Small, Tag, money, useApiMutation } from '@/components/api-ui';
import { api } from '@/lib/api';
import { useColors } from '@/hooks/useColors';

const STARTERS = ['How much income did I make this month?', 'What were my biggest expenses this year?', 'Which invoices are overdue?', 'What were my delivery earnings this tax year?', 'Roughly how much tax might I owe this year?'];

export default function AssistantScreen() {
  const colors = useColors();
  const [q, setQ] = useState('');
  const [log, setLog] = useState<{ q: string; a: AssistantAnswerDto }[]>([]);
  const [error, setError] = useState('');
  const ask = useApiMutation((question: string) => api<AssistantAnswerDto>('/assistant/ask', { body: { question } }));
  const send = async (text: string) => {
    if (text.trim().length < 2) return;
    setError('');
    setQ('');
    try { const a = await ask.mutateAsync(text.trim()); setLog((l) => [{ q: text.trim(), a }, ...l]); } catch (e) { setError(e instanceof Error ? e.message : 'Could not answer.'); }
  };
  return (
    <FormPage>
      <BrandHeader eyebrow="Insight" title="Ask about your books." description="Answers come only from your confirmed records. The assistant cannot change data, give tax advice or file anything with HMRC." />
      <Card>
        <Field label="Your question" value={q} onChangeText={setQ} placeholder="e.g. How much did I spend on fuel in July?" onSubmitEditing={() => void send(q)} returnKeyType="send" testID="input-assistant" />
        <ActionButton title={ask.isPending ? 'Working it out…' : 'Ask'} icon="send" disabled={ask.isPending} onPress={() => void send(q)} testID="button-assistant-ask" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {(log[0]?.a.suggestions.length ? log[0].a.suggestions : STARTERS).slice(0, 4).map((s) => (
            <Pressable key={s} accessibilityRole="button" onPress={() => void send(s)} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 6 }}>
              <Text style={{ fontSize: 11, color: colors.foreground, fontFamily: 'DMSans_500Medium' }}>{s}</Text>
            </Pressable>
          ))}
        </View>
      </Card>
      {error ? <Notice>{error}</Notice> : null}
      {log.map(({ q: question, a }, i) => (
        <Card key={log.length - i} style={{ gap: 6 }}>
          <Small tone="muted">{question}</Small>
          <Text style={{ color: colors.foreground, fontFamily: 'DMSans_400Regular', fontSize: 14, lineHeight: 20 }}>{a.answer}</Text>
          {a.figures.map((f) => <Row key={f.label} label={f.label} value={money(f.amount)} right={f.status === 'estimate' ? <Tag>estimate</Tag> : undefined} />)}
          {a.period ? <Small tone="muted">Records from {a.period.from} to {a.period.to}.</Small> : null}
          {a.dataNotes.map((n) => <Small key={n} tone="muted">{n}</Small>)}
        </Card>
      ))}
    </FormPage>
  );
}
