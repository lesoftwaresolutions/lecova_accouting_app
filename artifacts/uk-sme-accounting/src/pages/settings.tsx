import { useState } from 'react';
import { Link } from 'wouter';
import { ACTIVITIES, BUSINESS_TYPES, EXPENSE_CATEGORIES, INCOME_CATEGORIES, type BusinessDto } from '@workspace/contracts';
import { Bike, Bot, Calculator, FileText, Landmark, LogOut, PieChart, Play, Plus, ReceiptText, ScanLine, Truck, Users } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Field, Modal, MoneyInput, Notice, Section, StatusTag, useAction, useApi } from '@/components/kit';
import { api } from '@/lib/api';
import { canWrite, useAuth, useBusiness } from '@/lib/auth';
import { money, shortDate, todayISO } from '@/lib/format';
import { useToast } from '@/hooks/use-toast';

interface RecurringRule { id: string; kind: 'income' | 'expense'; description: string; category: string; amount: number; frequency: string; startDate: string; endDate: string | null; nextDate: string; active: boolean }
interface Invite { id: string; email: string; note: string | null; revoked: boolean; createdAt: string }

function BusinessSettings({ business }: { business: BusinessDto }) {
  const owner = business.role === 'owner';
  const [f, setF] = useState({ name: business.name, type: business.type, activities: business.activities, vatRegistered: business.vatRegistered, vatNumber: business.vatNumber ?? '', taxRegion: business.taxRegion, financialYearStartMonth: String(business.financialYearStartMonth), financialYearStartDay: String(business.financialYearStartDay), invoicePrefix: business.invoicePrefix, defaultPaymentTermsDays: String(business.defaultPaymentTermsDays), address: business.address ?? '', companyNumber: business.companyNumber ?? '' });
  const save = useAction(() => api('/businesses/current', { method: 'PATCH', body: {
    name: f.name, type: f.type, activities: f.activities, vatRegistered: f.vatRegistered, vatNumber: f.vatNumber || null, taxRegion: f.taxRegion,
    financialYearStartMonth: Number(f.financialYearStartMonth), financialYearStartDay: Number(f.financialYearStartDay), invoicePrefix: f.invoicePrefix,
    defaultPaymentTermsDays: Number(f.defaultPaymentTermsDays), address: f.address || null, companyNumber: f.companyNumber || null,
  } }), { success: 'Business settings saved' });
  return (
    <Section label="Your business" title="Business details" className="span-12">
      {!owner && <Notice>Only the business owner can change these settings.</Notice>}
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <fieldset disabled={!owner} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="form-grid">
            <Field label="Business name"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-settings-name" /></Field>
            <Field label="Business type" hint="Changing this changes which tax estimates LECOVA shows."><select className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as BusinessDto['type'] })}>{BUSINESS_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
            <Field label="Activities" full><div className="inline">{ACTIVITIES.map((a) => <label key={a.value} className="inline" style={{ fontSize: 11 }}><input type="checkbox" checked={f.activities.includes(a.value)} onChange={(e) => setF({ ...f, activities: e.target.checked ? [...f.activities, a.value] : f.activities.filter((x) => x !== a.value) })} />{a.label}</label>)}</div></Field>
            <Field label="VAT registered"><select className="select" value={f.vatRegistered ? 'yes' : 'no'} onChange={(e) => setF({ ...f, vatRegistered: e.target.value === 'yes' })}><option value="no">No</option><option value="yes">Yes</option></select></Field>
            <Field label="VAT number"><input className="input" value={f.vatNumber} disabled={!f.vatRegistered} onChange={(e) => setF({ ...f, vatNumber: e.target.value })} /></Field>
            {f.type === 'sole_trader' && <Field label="Tax region"><select className="select" value={f.taxRegion} onChange={(e) => setF({ ...f, taxRegion: e.target.value as BusinessDto['taxRegion'] })}><option value="england_wales_ni">England, Wales or Northern Ireland</option><option value="scotland">Scotland</option></select></Field>}
            {f.type === 'limited_company' && <>
              <Field label="Financial year start month"><input className="input" type="number" min={1} max={12} value={f.financialYearStartMonth} onChange={(e) => setF({ ...f, financialYearStartMonth: e.target.value })} /></Field>
              <Field label="Financial year start day"><input className="input" type="number" min={1} max={31} value={f.financialYearStartDay} onChange={(e) => setF({ ...f, financialYearStartDay: e.target.value })} /></Field>
              <Field label="Company number"><input className="input" value={f.companyNumber} onChange={(e) => setF({ ...f, companyNumber: e.target.value })} /></Field>
            </>}
            <Field label="Invoice number prefix" hint="Letters, numbers and dashes. Existing invoices keep their numbers."><input className="input" pattern="[A-Za-z0-9-]{1,12}" value={f.invoicePrefix} onChange={(e) => setF({ ...f, invoicePrefix: e.target.value })} /></Field>
            <Field label="Default payment terms (days)"><input className="input" type="number" min={0} max={365} value={f.defaultPaymentTermsDays} onChange={(e) => setF({ ...f, defaultPaymentTermsDays: e.target.value })} /></Field>
            <Field label="Business address (shown on invoices)" full><textarea value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          </div>
          {owner && <div className="form-actions"><button className="button button-primary" disabled={save.isPending} data-testid="button-save-settings">Save settings</button></div>}
        </fieldset>
      </form>
    </Section>
  );
}

function Recurring({ writable }: { writable: boolean }) {
  const { toast } = useToast();
  const rules = useApi<RecurringRule[]>('/recurring');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ kind: 'expense', description: '', category: 'Phone, internet & office costs', amount: '', frequency: 'monthly', startDate: todayISO(), endDate: '' });
  const create = useAction(() => api('/recurring', { body: { ...f, amount: Number(f.amount), endDate: f.endDate || null } }), { success: 'Recurring item saved', onSuccess: () => setOpen(false) });
  const toggle = useAction((r: RecurringRule) => api(`/recurring/${r.id}`, { method: 'PATCH', body: { active: !r.active } }));
  const run = useAction(() => api<{ created: unknown[] }>('/recurring/run', { method: 'POST' }), { onSuccess: (r) => toast({ title: r.created.length ? `${r.created.length} transaction(s) added` : 'Nothing due right now' }) });
  const cats = f.kind === 'expense' ? EXPENSE_CATEGORIES.map((c) => c.value as string) : [...INCOME_CATEGORIES];
  return (
    <Section label="Automation" title="Recurring income and expenses" className="span-12" action={writable && <div className="inline"><button className="button button-ghost button-small" onClick={() => run.mutate(undefined)} disabled={run.isPending}><Play /> Add items now due</button><button className="button button-ghost button-small" onClick={() => setOpen(true)}><Plus /> New</button></div>}>
      <p className="subhead" style={{ marginBottom: 10 }}>Items are only added when you press “Add items now due”, so nothing appears in your books without you knowing. Each date is added once, however often you press it.</p>
      {rules.data?.length ? <table className="data-table compact"><thead><tr><th>Description</th><th>Category</th><th>Every</th><th>Next</th><th style={{ textAlign: 'right' }}>Amount</th><th /></tr></thead><tbody>{rules.data.map((r) => <tr key={r.id} className={r.active ? '' : 'muted'}><td><strong>{r.description}</strong> <span className={`tag ${r.kind}`}>{r.kind}</span></td><td>{r.category}</td><td>{r.frequency}</td><td className="mono">{r.active ? shortDate(r.nextDate) : 'ended'}</td><td className="amount">{money(r.amount)}</td><td>{writable && <button className="button button-ghost button-small" onClick={() => toggle.mutate(r)}>{r.active ? 'Pause' : 'Resume'}</button>}</td></tr>)}</tbody></table> : <p className="subhead">No recurring items.</p>}
      {open && <Modal title="New recurring item" onClose={() => setOpen(false)}>
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
          <div className="form-grid">
            <Field label="Type"><select className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, category: e.target.value === 'income' ? 'Sales' : 'Phone, internet & office costs' })}><option value="expense">Expense</option><option value="income">Income</option></select></Field>
            <Field label="Every"><select className="select" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}><option value="weekly">Week</option><option value="monthly">Month</option><option value="quarterly">Quarter</option><option value="yearly">Year</option></select></Field>
            <Field label="Description" full><input className="input" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <Field label="Category"><select className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{cats.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Amount (£)"><MoneyInput required value={f.amount} onChange={(v) => setF({ ...f, amount: v })} /></Field>
            <Field label="First date"><input className="input" type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
            <Field label="Last date (optional)"><input className="input" type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
          </div>
          <div className="form-actions"><button type="button" className="button button-ghost" onClick={() => setOpen(false)}>Cancel</button><button className="button button-primary" disabled={create.isPending}>Save</button></div>
        </form>
      </Modal>}
    </Section>
  );
}

function Invites() {
  const invites = useApi<Invite[]>('/admin/invites');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const add = useAction(() => api('/admin/invites', { body: { email, note: note || null } }), { success: 'Invite added. Ask them to create a login with this email.', onSuccess: () => { setEmail(''); setNote(''); } });
  const revoke = useAction((id: string) => api(`/admin/invites/${id}/revoke`, { method: 'POST' }), { success: 'Invite revoked' });
  return (
    <Section label="Beta administrator" title="Invite list" className="span-12">
      <p className="subhead" style={{ marginBottom: 10 }}>Only these email addresses can use LECOVA. Adding someone does not send an email; tell them yourself. Revoking blocks access immediately but keeps their data.</p>
      <form className="inline" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }} style={{ marginBottom: 12 }}>
        <input className="input" type="email" required placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email to invite" data-testid="input-invite-email" />
        <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        <button className="button button-primary" disabled={add.isPending}>Add invite</button>
      </form>
      {invites.data?.length ? <table className="data-table compact"><thead><tr><th>Email</th><th>Note</th><th>Added</th><th>Status</th><th /></tr></thead><tbody>{invites.data.map((i) => <tr key={i.id} className={i.revoked ? 'muted' : ''}><td>{i.email}</td><td>{i.note ?? ''}</td><td className="mono">{shortDate(i.createdAt)}</td><td><StatusTag status={i.revoked ? 'revoked' : 'active'} /></td><td>{!i.revoked && <button className="button button-ghost button-small" onClick={() => revoke.mutate(i.id)}>Revoke</button>}</td></tr>)}</tbody></table> : <p className="subhead">No invites yet.</p>}
    </Section>
  );
}

const ALL_LINKS = [
  { href: '/transactions', label: 'Transactions', icon: ReceiptText }, { href: '/documents', label: 'Receipts & documents', icon: ScanLine },
  { href: '/imports', label: 'Bank statements', icon: Landmark }, { href: '/invoices', label: 'Invoices', icon: FileText },
  { href: '/contacts', label: 'Contacts', icon: Users }, { href: '/mileage', label: 'Vehicles & mileage', icon: Bike },
  { href: '/platforms', label: 'Delivery platforms', icon: Truck }, { href: '/reports', label: 'Reports & exports', icon: PieChart },
  { href: '/self-assessment', label: 'Tax summary', icon: Calculator }, { href: '/assistant', label: 'Assistant', icon: Bot },
];

export default function Settings() {
  const business = useBusiness();
  const { me, isAdmin, signOut } = useAuth();
  return <section className="content">
    <PageHeading eyebrow="Workspace" title="Settings" description="Your business details, recurring items and account." />
    <div className="dashboard-grid">
      <div className="card card-pad span-12 mobile-more"><div className="inline">{ALL_LINKS.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className="chip"><Icon style={{ width: 12, verticalAlign: 'middle' }} /> {label}</Link>)}</div></div>
      <BusinessSettings key={business.id} business={business} />
      <Recurring writable={canWrite(business)} />
      <Section label="Account" title="Your login" className="span-12" action={<button className="button button-ghost button-small" onClick={() => void signOut()} data-testid="button-settings-sign-out"><LogOut /> Sign out</button>}>
        <div className="kv"><span>Email</span><span>{me?.profile.email}</span><span>Your role in {business.name}</span><span>{business.role}</span></div>
        <p className="subhead" style={{ marginTop: 10, fontSize: 11 }}>Your password is managed by Firebase Authentication, the same login as the LECOVA mobile app. LECOVA never stores bank passwords. The beta is free; no payment details are collected.</p>
      </Section>
      {isAdmin && <Invites />}
    </div>
  </section>;
}
