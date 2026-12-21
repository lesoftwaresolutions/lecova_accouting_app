import { useEffect, useRef, useState, type DragEvent } from 'react';
import { DOCUMENT_KINDS, EXPENSE_CATEGORIES, INCOME_CATEGORIES, PAYMENT_METHODS, type DocumentDto, type DuplicateWarning, type VehicleDto } from '@workspace/contracts';
import { Link } from 'wouter';
import { Camera, Eye, FileUp, RefreshCw, Trash2 } from 'lucide-react';
import { ErrorState, EmptyState, LoadingState, PageHeading } from '@/components/app-shell';
import { Field, Modal, MoneyInput, Notice, StatusTag, useAction, useApi, useConfirm } from '@/components/kit';
import { paymentLabel } from '@/components/transaction-form';
import { ApiError, api, apiBlob, openFile } from '@/lib/api';
import { canWrite, useBusiness } from '@/lib/auth';
import { money, numberOrNull, shortDate, todayISO } from '@/lib/format';
import { useToast } from '@/hooks/use-toast';

const kindLabel: Record<string, string> = { receipt: 'Receipt', purchase_invoice: 'Purchase invoice', bank_statement: 'Bank statement', platform_statement: 'Delivery platform statement', vehicle: 'Vehicle document', other: 'Other document' };
const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf';

function useBlobUrl(path: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let revoked = false;
    let made: string | null = null;
    apiBlob(path).then((b) => { if (!revoked) { made = URL.createObjectURL(b); setUrl(made); } }).catch(() => setUrl(null));
    return () => { revoked = true; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  return url;
}

function CameraCapture({ onCapture, onClose }: { onCapture: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } })
      .then((s) => { stream = s; if (video.current) { video.current.srcObject = s; void video.current.play(); } })
      .catch(() => setError('Camera not available. Allow camera access or upload a photo instead.'));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);
  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    c.toBlob((b) => b && onCapture(new File([b], `receipt-${Date.now()}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', 0.92);
  };
  return (
    <Modal title="Photograph a receipt" description="Lay it flat in good light, fill the frame, and keep it sharp." onClose={onClose}>
      {error ? <Notice tone="error">{error}</Notice> : <video ref={video} playsInline muted style={{ width: '100%', borderRadius: 10, background: '#000' }} />}
      <div className="form-actions"><button className="button button-ghost" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={Boolean(error)} onClick={snap} data-testid="button-snap">Take photo</button></div>
    </Modal>
  );
}

function Review({ doc, onClose }: { doc: DocumentDto; onClose: () => void }) {
  const business = useBusiness();
  const writable = canWrite(business) && doc.status !== 'confirmed';
  const vehicles = useApi<VehicleDto[]>('/vehicles');
  const fileUrl = useBlobUrl(`/documents/${doc.id}/file`);
  const x = doc.extraction;
  const isIncome = doc.kind === 'platform_statement';
  const [f, setF] = useState({
    kind: (isIncome ? 'income' : 'expense') as 'income' | 'expense',
    date: x?.date ?? todayISO(),
    supplier: x?.supplier ?? '',
    description: x?.description ?? x?.supplier ?? '',
    category: x?.suggestedCategory ?? 'Other allowable costs',
    amount: x?.gross != null ? String(x.gross) : '',
    vatAmount: x?.vat != null ? String(x.vat) : '',
    paymentMethod: '',
    vehicleId: '',
    businessUsePercent: '100',
  });
  const p = x?.platform;
  const [pf, setPf] = useState({ platform: p?.platform ?? 'other', periodStart: p?.periodStart ?? '', periodEnd: p?.periodEnd ?? '', grossEarnings: String(p?.grossEarnings ?? ''), tips: String(p?.tips ?? 0), bonuses: String(p?.bonuses ?? 0), fees: String(p?.fees ?? 0), adjustments: String(p?.adjustments ?? 0), payout: String(p?.payout ?? ''), payoutDate: '' });
  const [dupe, setDupe] = useState<DuplicateWarning | null>(null);

  const confirmTxn = useAction((confirmDuplicate: boolean) => api(`/documents/${doc.id}/confirm`, { body: {
    kind: f.kind, date: f.date, description: f.description || f.supplier || 'Receipt', supplier: f.supplier || null, category: f.category,
    amount: Number(f.amount), vatAmount: numberOrNull(f.vatAmount), paymentMethod: f.paymentMethod || null, vehicleId: f.vehicleId || null,
    businessUsePercent: Number(f.businessUsePercent), confirmDuplicate,
  } }), { success: 'Saved to your books', quietErrors: ['possible_duplicate'], onSuccess: onClose });
  const savePlatform = useAction(() => api('/platform-earnings', { body: {
    platform: pf.platform, periodStart: pf.periodStart, periodEnd: pf.periodEnd, grossEarnings: Number(pf.grossEarnings || 0), tips: Number(pf.tips || 0), bonuses: Number(pf.bonuses || 0), fees: Number(pf.fees || 0), adjustments: Number(pf.adjustments || 0), payout: Number(pf.payout || 0), payoutDate: pf.payoutDate || null, documentId: doc.id,
  } }), { success: 'Platform earnings saved', onSuccess: onClose });
  const submit = (confirmDuplicate = false) => confirmTxn.mutate(confirmDuplicate, { onError: (e) => { if (e instanceof ApiError && e.code === 'possible_duplicate') setDupe({ error: 'possible_duplicate', message: e.message, ...(e.details as { matches: DuplicateWarning['matches'] }) }); } });
  const categories = f.kind === 'expense' ? EXPENSE_CATEGORIES.map((c) => c.value as string) : [...INCOME_CATEGORIES];

  return (
    <Modal wide title={doc.status === 'confirmed' ? 'Saved document' : 'Check and confirm'} eyebrow={`${kindLabel[doc.kind]} · ${doc.filename}`} description={doc.status === 'confirmed' ? 'This document is linked to a record in your books.' : 'Nothing is added to your books until you confirm. Correct anything that was misread.'} onClose={onClose}>
      <div className="review-grid">
        <div>
          {fileUrl ? (doc.mimeType === 'application/pdf' ? <iframe title="Document preview" src={fileUrl} style={{ width: '100%', height: 440, border: '1px solid hsl(var(--border))', borderRadius: 8 }} /> : <img className="preview-img" src={fileUrl} alt="Uploaded document" />) : <div className="skeleton" style={{ height: 300 }} />}
          {x && <details style={{ marginTop: 10 }}><summary style={{ fontSize: 11, cursor: 'pointer' }}>Text LECOVA read ({x.method === 'pdf_text' ? 'from the PDF' : 'by OCR'}, {Math.round(x.confidence * 100)}% confidence)</summary><div className="ocr-text">{x.text || '(no text found)'}</div></details>}
        </div>
        <div>
          {doc.extractionError && <Notice tone="warn">Automatic reading did not work: {doc.extractionError} You can still enter the details yourself.</Notice>}
          {x?.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
          {x && x.confidence < 0.6 && x.method !== 'pdf_text' && <Notice tone="warn">Low reading confidence. Check every field carefully.</Notice>}
          {isIncome && p ? (
            <form onSubmit={(e) => { e.preventDefault(); savePlatform.mutate(undefined); }}>
              {p.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
              <div className="form-grid">
                <Field label="Platform"><select className="select" value={pf.platform} onChange={(e) => setPf({ ...pf, platform: e.target.value as typeof pf.platform })}><option value="uber_eats">Uber Eats</option><option value="deliveroo">Deliveroo</option><option value="just_eat">Just Eat</option><option value="other">Other</option></select></Field>
                <Field label="Payout date"><input className="input" type="date" value={pf.payoutDate} onChange={(e) => setPf({ ...pf, payoutDate: e.target.value })} /></Field>
                <Field label="Period start"><input className="input" type="date" required value={pf.periodStart} onChange={(e) => setPf({ ...pf, periodStart: e.target.value })} /></Field>
                <Field label="Period end"><input className="input" type="date" required value={pf.periodEnd} onChange={(e) => setPf({ ...pf, periodEnd: e.target.value })} /></Field>
                <Field label="Gross earnings (£)"><MoneyInput required value={pf.grossEarnings} onChange={(v) => setPf({ ...pf, grossEarnings: v })} /></Field>
                <Field label="Tips (£)"><MoneyInput value={pf.tips} onChange={(v) => setPf({ ...pf, tips: v })} /></Field>
                <Field label="Bonuses (£)"><MoneyInput value={pf.bonuses} onChange={(v) => setPf({ ...pf, bonuses: v })} /></Field>
                <Field label="Fees deducted (£)"><MoneyInput value={pf.fees} onChange={(v) => setPf({ ...pf, fees: v })} /></Field>
                <Field label="Adjustments (£, can be negative)"><MoneyInput allowNegative value={pf.adjustments} onChange={(v) => setPf({ ...pf, adjustments: v })} /></Field>
                <Field label="Paid to you (£)"><MoneyInput required value={pf.payout} onChange={(v) => setPf({ ...pf, payout: v })} /></Field>
              </div>
              {writable && <div className="form-actions"><button type="button" className="button button-ghost" onClick={onClose}>Later</button><button className="button button-primary" disabled={savePlatform.isPending}>Save platform earnings</button></div>}
            </form>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <div className="form-grid">
                <Field label="Type"><select className="select" value={f.kind} disabled={!writable} onChange={(e) => setF({ ...f, kind: e.target.value as 'income' | 'expense', category: e.target.value === 'income' ? 'Sales' : 'Other allowable costs' })}><option value="expense">Expense</option><option value="income">Income</option></select></Field>
                <Field label="Date"><input className="input" type="date" required disabled={!writable} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} data-testid="input-review-date" /></Field>
                <Field label="Supplier"><input className="input" disabled={!writable} value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} data-testid="input-review-supplier" /></Field>
                <Field label="Description"><input className="input" required disabled={!writable} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="input-review-description" /></Field>
                <Field label="Category"><select className="select" disabled={!writable} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{!categories.includes(f.category) && <option>{f.category}</option>}{categories.map((c) => <option key={c}>{c}</option>)}</select></Field>
                <Field label="Total paid (£)"><MoneyInput required value={f.amount} onChange={(v) => setF({ ...f, amount: v })} testId="input-review-amount" /></Field>
                <Field label="VAT (£)" hint={x?.net != null ? `Net read as ${money(x.net)}${x.vatRate ? ` at ${x.vatRate}%` : ''}` : undefined}><MoneyInput value={f.vatAmount} onChange={(v) => setF({ ...f, vatAmount: v })} /></Field>
                <Field label="Paid by"><select className="select" disabled={!writable} value={f.paymentMethod} onChange={(e) => setF({ ...f, paymentMethod: e.target.value })}><option value="">Not recorded</option>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{paymentLabel(m)}</option>)}</select></Field>
                {f.kind === 'expense' && <>
                  <Field label="Vehicle"><select className="select" disabled={!writable} value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}><option value="">None</option>{(vehicles.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
                  <Field label="Business use %"><input className="input" type="number" min={0} max={100} disabled={!writable} value={f.businessUsePercent} onChange={(e) => setF({ ...f, businessUsePercent: e.target.value })} /></Field>
                </>}
              </div>
              {x?.currency && x.currency !== 'GBP' && <Notice tone="warn">This receipt seems to be in {x.currency}. Enter the amount in pounds as it appeared on your bank or card statement.</Notice>}
              {dupe && <Notice tone="warn"><strong>You may already have this in your books:</strong><ul className="notes-list">{dupe.matches.map((m) => <li key={m.id}>{shortDate(m.date)} · {m.description} · {money(m.amount)}</li>)}</ul><div className="inline" style={{ marginTop: 8 }}><button type="button" className="button button-primary button-small" onClick={() => submit(true)}>Save anyway</button></div></Notice>}
              {writable && <div className="form-actions"><button type="button" className="button button-ghost" onClick={onClose}>Later</button><button className="button button-primary" disabled={confirmTxn.isPending} data-testid="button-confirm-document">Confirm and save</button></div>}
            </form>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default function Documents() {
  const business = useBusiness();
  const writable = canWrite(business);
  const { toast } = useToast();
  const query = useApi<DocumentDto[]>('/documents');
  const [kind, setKind] = useState<string>('receipt');
  const [reviewing, setReviewing] = useState<DocumentDto | null>(null);
  const [camera, setCamera] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState('active');
  const { confirm, element } = useConfirm();
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useAction(async (file: File) => {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    return api<DocumentDto>('/documents', { form });
  }, { onSuccess: (doc) => {
    if (doc.duplicateOf) toast({ title: 'Already uploaded', description: 'This exact file is already in LECOVA, so it was not processed again.' });
    setReviewing(doc);
  } });
  const discard = useAction((id: string) => api(`/documents/${id}/discard`, { method: 'POST' }), { success: 'Document discarded' });
  const reprocess = useAction((id: string) => api<DocumentDto>(`/documents/${id}/reprocess`, { method: 'POST' }), { onSuccess: setReviewing });

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) { toast({ title: 'File too large', description: 'The limit is 15 MB.', variant: 'destructive' }); return; }
    upload.mutate(file);
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); };
  const docs = (query.data ?? []).filter((d) => d.kind !== 'bank_statement' && (filter === 'all' || (filter === 'active' ? d.status !== 'discarded' : d.status === filter)));
  const waiting = (query.data ?? []).filter((d) => d.status === 'needs_review' || d.status === 'failed').length;

  return <section className="content">
    <PageHeading eyebrow="Capture" title="Receipts & documents" description="Upload or photograph receipts, invoices and platform statements. LECOVA reads them on its own server (no paid AI service) and waits for you to check before saving." />
    {writable && (
      <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop} style={{ marginBottom: 18 }}>
        <div className="inline" style={{ justifyContent: 'center', marginBottom: 12 }}>
          <Field label="This is a"><select className="select" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="select-document-kind">{DOCUMENT_KINDS.filter((k) => k !== 'bank_statement').map((k) => <option key={k} value={k}>{kindLabel[k]}</option>)}</select></Field>
        </div>
        <div className="inline" style={{ justifyContent: 'center' }}>
          <button className="button button-primary" onClick={() => fileInput.current?.click()} disabled={upload.isPending} data-testid="button-upload-document"><FileUp /> {upload.isPending ? 'Reading…' : 'Choose file'}</button>
          <button className="button button-ghost" onClick={() => setCamera(true)} disabled={upload.isPending}><Camera /> Use camera</button>
        </div>
        <input ref={fileInput} type="file" accept={ACCEPT} capture="environment" hidden onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }} data-testid="input-document-file" />
        <p className="subhead" style={{ marginTop: 10, fontSize: 11 }}>JPEG, PNG, WebP or PDF up to 15 MB, or drag a file here. Reading a photo takes a few seconds. Bank statements go in <Link href="/imports" style={{ textDecoration: 'underline' }}>Bank statements</Link>.</p>
      </div>
    )}
    <div className="toolbar"><div className="toolbar-left"><select className="select" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter documents"><option value="active">Current</option><option value="needs_review">Waiting for review</option><option value="confirmed">Confirmed</option><option value="failed">Could not be read</option><option value="discarded">Discarded</option><option value="all">All</option></select></div>{waiting > 0 && <span className="tag blue">{waiting} waiting for review</span>}</div>
    {query.isLoading ? <LoadingState /> : query.isError ? <ErrorState onRetry={() => query.refetch()} /> : <div className="card table-card"><div className="table-scroll">{docs.length ? <table className="data-table"><thead><tr><th>Uploaded</th><th>Document</th><th>Read as</th><th>Status</th><th /></tr></thead><tbody>{docs.map((d) => <tr key={d.id} data-testid={`row-document-${d.id}`}>
      <td className="mono">{shortDate(d.createdAt)}</td>
      <td><strong>{d.extraction?.supplier ?? d.filename}</strong><div style={{ fontSize: 10, opacity: .6 }}>{kindLabel[d.kind]} · {d.filename}</div></td>
      <td>{d.extraction?.gross != null ? <span className="mono">{money(d.extraction.gross)}{d.extraction.date ? ` · ${shortDate(d.extraction.date)}` : ''}</span> : <span style={{ opacity: .5 }}>—</span>}</td>
      <td><StatusTag status={d.status} /></td>
      <td><div className="row-actions">
        <button className="button button-ghost button-small" onClick={() => setReviewing(d)} data-testid={`button-review-${d.id}`}>{d.status === 'needs_review' || d.status === 'failed' ? 'Review' : 'Open'}</button>
        <button className="icon-button" aria-label="View original" title="View original" onClick={() => void openFile(`/documents/${d.id}/file`)}><Eye /></button>
        {writable && d.status !== 'confirmed' && <button className="icon-button" aria-label="Read again" title="Read again" onClick={() => reprocess.mutate(d.id)}><RefreshCw /></button>}
        {writable && d.status !== 'confirmed' && d.status !== 'discarded' && <button className="icon-button" aria-label="Discard" title="Discard" onClick={async () => { if (await confirm('Discard this document? It will not be added to your books.')) discard.mutate(d.id); }}><Trash2 /></button>}
      </div></td>
    </tr>)}</tbody></table> : <EmptyState title="No documents yet" description="Snap your next receipt. LECOVA keeps the original with the record for your files." />}</div></div>}
    {camera && <CameraCapture onClose={() => setCamera(false)} onCapture={(file) => { setCamera(false); upload.mutate(file); }} />}
    {reviewing && <Review key={reviewing.id} doc={reviewing} onClose={() => setReviewing(null)} />}
    {element}
  </section>;
}

