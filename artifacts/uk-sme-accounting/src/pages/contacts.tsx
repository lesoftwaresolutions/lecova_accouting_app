import { useState } from 'react';
import type { ContactDto } from '@workspace/contracts';
import { Archive, ArchiveRestore, Pencil, Plus, Search } from 'lucide-react';
import { ErrorState, EmptyState, LoadingState, PageHeading } from '@/components/app-shell';
import { Field, Modal, useAction, useApi } from '@/components/kit';
import { api } from '@/lib/api';
import { canWrite, useBusiness } from '@/lib/auth';

function ContactForm({ existing, onClose }: { existing: ContactDto | null; onClose: () => void }) {
  const [f, setF] = useState({ name: existing?.name ?? '', kind: existing?.kind ?? 'customer', email: existing?.email ?? '', phone: existing?.phone ?? '', address: existing?.address ?? '', vatNumber: existing?.vatNumber ?? '', notes: existing?.notes ?? '' });
  const save = useAction(() => {
    const body = { ...f, email: f.email || null, phone: f.phone || null, address: f.address || null, vatNumber: f.vatNumber || null, notes: f.notes || null };
    return existing ? api(`/contacts/${existing.id}`, { method: 'PATCH', body }) : api('/contacts', { body });
  }, { success: 'Contact saved', onSuccess: onClose });
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <div className="form-grid">
        <Field label="Name"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-contact-name" /></Field>
        <Field label="Type"><select className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ContactDto['kind'] })}><option value="customer">Customer</option><option value="supplier">Supplier</option><option value="both">Both</option></select></Field>
        <Field label="Email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Address" full><textarea value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="VAT number"><input className="input" value={f.vatNumber} onChange={(e) => setF({ ...f, vatNumber: e.target.value })} /></Field>
        <Field label="Notes"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div className="form-actions"><button type="button" className="button button-ghost" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={save.isPending} data-testid="button-save-contact">Save</button></div>
    </form>
  );
}

export default function Contacts() {
  const business = useBusiness();
  const writable = canWrite(business);
  const query = useApi<ContactDto[]>('/contacts');
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<ContactDto | 'new' | null>(null);
  const archive = useAction((c: ContactDto) => api(`/contacts/${c.id}`, { method: 'PATCH', body: { archived: !c.archived } }));
  const list = (query.data ?? []).filter((c) => (showArchived || !c.archived) && `${c.name} ${c.email ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  return <section className="content">
    <PageHeading eyebrow="Your books" title="Contacts" description="Customers and suppliers you invoice or buy from. Archived contacts stay linked to old records." action={writable && <button className="button button-amber" onClick={() => setEditing('new')} data-testid="button-new-contact"><Plus /> New contact</button>} />
    <div className="toolbar"><div className="toolbar-left"><div className="search"><Search /><input className="input" placeholder="Search contacts" value={search} onChange={(e) => setSearch(e.target.value)} /></div><label className="inline" style={{ fontSize: 12 }}><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label></div></div>
    {query.isLoading ? <LoadingState /> : query.isError ? <ErrorState onRetry={() => query.refetch()} /> : <div className="card table-card"><div className="table-scroll">{list.length ? <table className="data-table"><thead><tr><th>Name</th><th>Type</th><th>Email</th><th>Phone</th><th /></tr></thead><tbody>{list.map((c) => <tr key={c.id} className={c.archived ? 'muted' : ''}><td><strong>{c.name}</strong>{c.vatNumber && <div style={{ fontSize: 10, opacity: .6 }}>VAT {c.vatNumber}</div>}</td><td><span className="tag">{c.kind}</span></td><td>{c.email ?? '—'}</td><td>{c.phone ?? '—'}</td><td><div className="row-actions">{writable && <><button className="icon-button" aria-label="Edit contact" onClick={() => setEditing(c)}><Pencil /></button><button className="icon-button" aria-label={c.archived ? 'Restore contact' : 'Archive contact'} title={c.archived ? 'Restore' : 'Archive'} onClick={() => archive.mutate(c)}>{c.archived ? <ArchiveRestore /> : <Archive />}</button></>}</div></td></tr>)}</tbody></table> : <EmptyState title="No contacts yet" description="Save customers once and reuse their details on every invoice." action={writable ? <button className="button button-primary" onClick={() => setEditing('new')}><Plus /> Add a contact</button> : undefined} />}</div></div>}
    {editing && <Modal title={editing === 'new' ? 'New contact' : `Edit ${editing.name}`} onClose={() => setEditing(null)}><ContactForm existing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /></Modal>}
  </section>;
}
