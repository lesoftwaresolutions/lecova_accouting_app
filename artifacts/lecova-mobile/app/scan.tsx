import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Image, Text } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import type { DocumentDto, DuplicateWarning } from '@workspace/contracts';
import { ActionButton, BrandHeader, Card, Field, FormPage, LoadingState, Notice } from '@/components/lecova-ui';
import { Chips, Small, isISODate, money, todayISO, useApiMutation } from '@/components/api-ui';
import { ApiError, api, uploadFile, type PickedFile } from '@/lib/api';
import { supabaseMode } from '@/lib/supabase';
import { useColors } from '@/hooks/useColors';

const KINDS = [
  { value: 'receipt', label: 'Receipt' },
  { value: 'purchase_invoice', label: 'Supplier invoice' },
  { value: 'platform_statement', label: 'Platform statement' },
] as const;

/**
 * Photograph or pick a receipt, have it read (no paid AI), then check and
 * confirm. API-server mode: the server reads it. Supabase mode: it is read on
 * this phone by the bundled reader and the image goes to the business's
 * private storage. Either way LECOVA does not save it to the gallery or storage.
 */
export default function ScanScreen() {
  const colors = useColors();
  const router = useRouter();
  const [kind, setKind] = useState<(typeof KINDS)[number]['value']>('receipt');
  const [preview, setPreview] = useState<string | null>(null);
  const [doc, setDoc] = useState<DocumentDto | null>(null);
  const [error, setError] = useState('');
  const [f, setF] = useState({ date: todayISO(), supplier: '', description: '', category: 'Other allowable costs', amount: '', vat: '' });
  const [dupe, setDupe] = useState<DuplicateWarning['matches'] | null>(null);

  const upload = useApiMutation((file: PickedFile) => uploadFile<DocumentDto>('/documents', file, { kind }));
  const confirm = useApiMutation((confirmDuplicate: boolean) => api(`/documents/${doc!.id}/confirm`, { body: {
    date: f.date, supplier: f.supplier || null, description: f.description || f.supplier || 'Receipt', category: f.category,
    amount: Number(f.amount), vatAmount: f.vat ? Number(f.vat) : null, confirmDuplicate,
  } }));

  const handle = async (file: PickedFile) => {
    setError('');
    setPreview(file.type.startsWith('image/') ? file.uri : null);
    try {
      const d = await upload.mutateAsync(file);
      setDoc(d);
      const x = d.extraction;
      setF({ date: x?.date ?? todayISO(), supplier: x?.supplier ?? '', description: x?.description ?? x?.supplier ?? '', category: x?.suggestedCategory ?? 'Other allowable costs', amount: x?.gross != null ? String(x.gross) : '', vat: x?.vat != null ? String(x.vat) : '' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.');
    }
  };

  const fromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { setError('Allow camera access in Settings to photograph receipts, or choose a photo instead.'); return; }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, exif: false });
    if (!r.canceled && r.assets[0]) handle({ uri: r.assets[0].uri, name: r.assets[0].fileName ?? `receipt-${Date.now()}.jpg`, type: r.assets[0].mimeType ?? 'image/jpeg' });
  };
  const fromLibrary = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, exif: false });
    if (!r.canceled && r.assets[0]) handle({ uri: r.assets[0].uri, name: r.assets[0].fileName ?? `receipt-${Date.now()}.jpg`, type: r.assets[0].mimeType ?? 'image/jpeg' });
  };
  const fromFiles = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false });
    if (!r.canceled && r.assets[0]) handle({ uri: r.assets[0].uri, name: r.assets[0].name, type: r.assets[0].mimeType ?? 'application/pdf' });
  };

  const save = async (force = false) => {
    setError('');
    if (!isISODate(f.date)) { setError('Enter the date as YYYY-MM-DD.'); return; }
    if (!(Number(f.amount) > 0)) { setError('Enter the total paid.'); return; }
    try {
      await confirm.mutateAsync(force);
      router.back();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'possible_duplicate') setDupe((e.details as { matches: DuplicateWarning['matches'] }).matches);
      else setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };

  return (
    <FormPage>
      <BrandHeader eyebrow="Capture" title={doc ? 'Check and confirm.' : 'Scan a receipt.'} description={doc ? 'Nothing is added to your books until you confirm. Correct anything that was misread.' : supabaseMode ? 'Lay the receipt flat in good light. LECOVA reads it on this phone, saves the image to your private storage and waits for you to check.' : 'Lay the receipt flat in good light. LECOVA reads it on its own server and waits for you to check.'} />
      {!doc && (
        <Card>
          <Chips options={KINDS} value={kind} onChange={setKind} />
          {upload.isPending ? <LoadingState label="Reading your document…" /> : <>
            <ActionButton title="Take a photo" icon="camera" onPress={fromCamera} testID="button-scan-camera" />
            <ActionButton title="Choose from photos" icon="image" tone="secondary" onPress={fromLibrary} />
            <ActionButton title="Choose a PDF or file" icon="file" tone="secondary" onPress={fromFiles} testID="button-scan-file" />
          </>}
        </Card>
      )}
      {error ? <Notice>{error}</Notice> : null}
      {doc && (
        <Card>
          {preview ? <Image source={{ uri: preview }} style={{ width: '100%', height: 220, borderRadius: 10 }} resizeMode="contain" accessibilityLabel="Your receipt" /> : null}
          {doc.duplicateOf ? <Notice>You have uploaded this exact file before.</Notice> : null}
          {doc.extractionError ? <Notice>Automatic reading did not work: {doc.extractionError} You can still type the details.</Notice> : null}
          {doc.extraction?.warnings.map((w) => <Small key={w} tone="warn">{w}</Small>)}
          {doc.extraction ? <Small tone="muted">Read {doc.extraction.method === 'pdf_text' ? 'from the PDF' : 'by OCR'} with {Math.round(doc.extraction.confidence * 100)}% confidence{doc.extraction.net != null ? ` · net ${money(doc.extraction.net)}` : ''}.</Small> : null}
          {doc.kind === 'platform_statement' ? <Notice>Platform statements are saved from the Delivery platforms screen, where gross, tips, fees and payout are kept separate.</Notice> : <>
            <Field label="Date (YYYY-MM-DD)" value={f.date} onChangeText={(v) => setF({ ...f, date: v })} autoCapitalize="none" testID="input-scan-date" />
            <Field label="Supplier" value={f.supplier} onChangeText={(v) => setF({ ...f, supplier: v })} />
            <Field label="Description" value={f.description} onChangeText={(v) => setF({ ...f, description: v })} testID="input-scan-description" />
            <Field label="Category" value={f.category} onChangeText={(v) => setF({ ...f, category: v })} />
            <Field label="Total paid (£)" value={f.amount} onChangeText={(v) => setF({ ...f, amount: v })} keyboardType="decimal-pad" testID="input-scan-amount" />
            <Field label="VAT included (£)" value={f.vat} onChangeText={(v) => setF({ ...f, vat: v })} keyboardType="decimal-pad" />
            {dupe ? <Card style={{ backgroundColor: colors.secondary }}><Text style={{ fontFamily: 'DMSans_600SemiBold', color: colors.foreground }}>You may already have this:</Text>{dupe.map((m) => <Small key={m.id}>{m.date} · {m.description} · {money(m.amount)}</Small>)}<ActionButton title="Save anyway" tone="secondary" onPress={() => void save(true)} /></Card> : null}
            <ActionButton title={confirm.isPending ? 'Saving…' : 'Confirm and save'} icon="check" disabled={confirm.isPending} onPress={() => void save()} testID="button-scan-confirm" />
          </>}
          <ActionButton title="Do this later" tone="secondary" onPress={() => router.back()} />
        </Card>
      )}
    </FormPage>
  );
}
