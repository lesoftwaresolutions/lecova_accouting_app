import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { AlertTriangle, Info, X } from 'lucide-react';
import { ApiError, api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

/** react-query wrapper around the LECOVA API, keyed by path. */
export function useApi<T>(path: string | null, key?: QueryKey) {
  return useQuery({ queryKey: key ?? [path], queryFn: () => api<T>(path!), enabled: Boolean(path) });
}

/** Mutation that shows API errors as a toast and refreshes all data on success. */
export function useAction<TVars, TResult = unknown>(fn: (vars: TVars) => Promise<TResult>, opts: { success?: string; onSuccess?: (r: TResult) => void; quietErrors?: string[] } = {}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      qc.invalidateQueries();
      if (opts.success) toast({ title: opts.success });
      opts.onSuccess?.(r);
    },
    onError: (e) => {
      if (e instanceof ApiError && opts.quietErrors?.includes(e.code)) return;
      toast({ title: 'That did not work', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    },
  });
}

export function Modal({ title, eyebrow, description, onClose, children, wide }: { title: string; eyebrow?: string; description?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => e.currentTarget === e.target && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-heading">
          <div>
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            <h2>{title}</h2>
            {description && <p className="subhead">{description}</p>}
          </div>
          <button className="close" type="button" onClick={onClose} aria-label="Close dialog"><X /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, full, hint }: { label: string; children: ReactNode; full?: boolean; hint?: string }) {
  return (
    <label className={`field ${full ? 'full' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }) {
  const Icon = tone === 'info' ? Info : AlertTriangle;
  return <div className={`notice notice-${tone}`}><Icon /><div>{children}</div></div>;
}

export function NotesList({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return <Notice><ul className="notes-list">{notes.map((n) => <li key={n}>{n}</li>)}</ul></Notice>;
}

export function MoneyInput({ value, onChange, required, allowNegative, id, testId }: { value: string; onChange: (v: string) => void; required?: boolean; allowNegative?: boolean; id?: string; testId?: string }) {
  return <input id={id} className="input mono" inputMode="decimal" type="number" step="0.01" min={allowNegative ? undefined : '0'} required={required} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />;
}

export function StatusTag({ status }: { status: string }) {
  const cls: Record<string, string> = { paid: 'income', confirmed: 'income', imported: 'income', overdue: 'expense', failed: 'expense', needs_review: 'blue', review: 'blue', part_paid: 'blue', sent: 'blue' };
  return <span className={`tag ${cls[status] ?? ''}`}>{status.replaceAll('_', ' ')}</span>;
}

export function useConfirm() {
  const [pending, setPending] = useState<{ message: string; resolve: (ok: boolean) => void } | null>(null);
  const confirm = (message: string) => new Promise<boolean>((resolve) => setPending({ message, resolve }));
  const element = pending ? (
    <Modal title="Please confirm" onClose={() => { pending.resolve(false); setPending(null); }}>
      <p className="subhead">{pending.message}</p>
      <div className="form-actions">
        <button className="button button-ghost" type="button" onClick={() => { pending.resolve(false); setPending(null); }}>Cancel</button>
        <button className="button button-primary" type="button" data-testid="button-confirm" onClick={() => { pending.resolve(true); setPending(null); }}>Confirm</button>
      </div>
    </Modal>
  ) : null;
  return { confirm, element };
}

export function Section({ title, label, action, children, className = 'span-12' }: { title: string; label?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`card card-pad ${className}`}>
      <div className="card-header">
        <div>{label && <span className="card-label">{label}</span>}<h2 style={{ marginTop: label ? 7 : 0 }}>{title}</h2></div>
        {action}
      </div>
      {children}
    </div>
  );
}
