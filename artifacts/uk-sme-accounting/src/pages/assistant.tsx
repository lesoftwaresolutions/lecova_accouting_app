import { useState, type FormEvent } from 'react';
import type { AssistantAnswerDto } from '@workspace/contracts';
import { Bot, Send } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Notice, useAction } from '@/components/kit';
import { api } from '@/lib/api';
import { money, shortDate } from '@/lib/format';

const STARTERS = [
  'How much income did I make this month?',
  'What were my biggest expenses this year?',
  'How much did I spend on fuel this month?',
  'Which invoices are overdue?',
  'Compare this month with last month',
  'What were my delivery earnings this tax year?',
  'How many business miles have I logged?',
  'Roughly how much tax might I owe this year?',
  'How close am I to the VAT threshold?',
];

export default function Assistant() {
  const [question, setQuestion] = useState('');
  const [log, setLog] = useState<{ q: string; a: AssistantAnswerDto }[]>([]);
  const ask = useAction((q: string) => api<AssistantAnswerDto>('/assistant/ask', { body: { question: q } }), {});
  const send = (q: string) => {
    const text = q.trim();
    if (text.length < 2) return;
    setQuestion('');
    ask.mutate(text, { onSuccess: (a) => setLog((prev) => [...prev, { q: text, a }]) });
  };
  const suggestions = log.at(-1)?.a.suggestions?.length ? log.at(-1)!.a.suggestions : STARTERS;

  return <section className="content">
    <PageHeading eyebrow="Insight" title="Ask about your books" description="Answers are worked out from your own confirmed records in LECOVA. The assistant cannot change your data, give tax advice or file anything with HMRC." />
    <Notice>Every figure shown is calculated from your records, with the dates used. “Estimate” means it involves a rule or assumption, such as mileage rates or tax bands. If something is missing from your books, the answer will be missing it too.</Notice>
    <div className="card card-pad" style={{ maxWidth: 860 }}>
      <div className="chat-log" aria-live="polite">
        {log.length === 0 && <div className="chat-a"><Bot style={{ width: 16, verticalAlign: 'middle', marginRight: 6 }} />Ask me about your income, expenses, invoices, mileage, platform earnings or a rough tax estimate.</div>}
        {log.map(({ q, a }, i) => <div key={i} className="stack">
          <div className="chat-q">{q}</div>
          <div className="chat-a" data-testid={`assistant-answer-${i}`}>
            <p style={{ margin: 0 }}>{a.answer}</p>
            {a.figures.length > 0 && <div className="kv" style={{ marginTop: 10 }}>{a.figures.map((f) => <div key={f.label} style={{ display: 'contents' }}><span>{f.label} {f.status === 'estimate' && <span className="tag blue">estimate</span>}</span><span className="mono">{money(f.amount)}</span></div>)}</div>}
            {a.period && <p className="subhead" style={{ fontSize: 10, marginTop: 8 }}>Records from {shortDate(a.period.from)} to {shortDate(a.period.to)} ({a.period.label}).</p>}
            {a.dataNotes.length > 0 && <ul className="notes-list" style={{ fontSize: 11, marginTop: 6, opacity: .8 }}>{a.dataNotes.map((n) => <li key={n}>{n}</li>)}</ul>}
          </div>
        </div>)}
        {ask.isPending && <div className="chat-a"><span className="skeleton" style={{ display: 'block', height: 14, width: 180 }} /></div>}
      </div>
      <div className="inline" style={{ marginBottom: 12 }}>{suggestions.slice(0, 6).map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>
      <form className="inline" onSubmit={(e: FormEvent) => { e.preventDefault(); send(question); }}>
        <input className="input" style={{ flex: 1, minWidth: 200 }} maxLength={500} placeholder="Ask a question about your books" value={question} onChange={(e) => setQuestion(e.target.value)} aria-label="Question" data-testid="input-assistant-question" />
        <button className="button button-primary" disabled={ask.isPending || question.trim().length < 2} data-testid="button-ask"><Send /> Ask</button>
      </form>
    </div>
  </section>;
}
