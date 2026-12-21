import { useState, type FormEvent, type ReactNode } from 'react';
import { ACTIVITIES, BUSINESS_TYPES, type BusinessInput } from '@workspace/contracts';
import { LecovaMark } from '@/components/lecova-mark';
import { Field, Notice } from '@/components/kit';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { authBackend } from '@/lib/auth-backends';
import { devBypassAvailable } from '@/lib/firebase';

function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="auth-screen">
      <div className="card auth-card">
        <div className="inline"><LecovaMark /><strong style={{ letterSpacing: '.12em' }}>LECOVA</strong><span className="tag blue">Invite-only beta</span></div>
        {children}
      </div>
    </div>
  );
}

export function SignIn() {
  const auth = authBackend.configured ? authBackend : null;
  const { signInDev } = useAuth();
  const [mode, setMode] = useState<'signin' | 'create' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);

  const resend = async () => {
    if (!auth || !unconfirmed) return;
    try {
      await auth.resendVerification(unconfirmed);
      setError(null);
      setInfo('Another link is on its way.');
    } catch (err) {
      setError(auth.message(err));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!auth) {
      if (devBypassAvailable) signInDev(email.trim().toLowerCase());
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') await auth.signIn(email.trim(), password);
      else if (mode === 'create') {
        if (password.length < 8) throw Object.assign(new Error(), { code: auth.kind === 'firebase' ? 'weak-password' : 'weak_password' });
        const result = await auth.signUp(email.trim(), password);
        if (result === 'check_email') {
          setInfo(`We sent a link to ${email.trim()}. Open it to confirm your email, then sign in here.`);
          setMode('signin');
        }
      } else {
        await auth.sendPasswordReset(email.trim());
        setInfo('If an account exists for that email, a reset link is on its way.');
        setMode('signin');
      }
    } catch (err) {
      setError(auth.message(err));
      if ((err as { code?: string })?.code === 'email_not_confirmed') setUnconfirmed(email.trim());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <h1>{mode === 'create' ? 'Create your login' : mode === 'reset' ? 'Reset your password' : 'Welcome back'}</h1>
      <p className="subhead" style={{ marginBottom: 18 }}>
        {mode === 'create' ? 'Use the email address your invite was sent to. You will need to verify it before your books open.' : 'Sign in with the same account you use in the LECOVA mobile app.'}
      </p>
      {!auth && devBypassAvailable && <Notice tone="warn">Development sign-in: no password, only works against a local API with AUTH_DEV_BYPASS enabled.</Notice>}
      <form className="stack" onSubmit={submit}>
        <Field label="Email"><input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} data-testid="input-email" /></Field>
        {auth && mode !== 'reset' && (
          <Field label="Password"><input className="input" type="password" autoComplete={mode === 'create' ? 'new-password' : 'current-password'} required minLength={mode === 'create' ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} data-testid="input-password" /></Field>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {error && unconfirmed && <button type="button" className="chip" onClick={() => void resend()}>Resend confirmation link</button>}
        {info && <Notice>{info}</Notice>}
        <button className="button button-primary" disabled={busy} data-testid="button-submit-auth">{mode === 'create' ? 'Create login' : mode === 'reset' ? 'Send reset link' : 'Sign in'}</button>
      </form>
      {auth && (
        <div className="inline" style={{ marginTop: 16, fontSize: 12, justifyContent: 'space-between' }}>
          {mode !== 'signin' ? <button className="chip" onClick={() => setMode('signin')}>Back to sign in</button> : <button className="chip" onClick={() => setMode('create')} data-testid="button-mode-create">I have an invite</button>}
          {mode === 'signin' && <button className="chip" onClick={() => setMode('reset')}>Forgot password?</button>}
        </div>
      )}
      <p className="subhead" style={{ marginTop: 18, fontSize: 11 }}>LECOVA never asks for your online banking login. Bank data is added only by uploading statements you download yourself.</p>
    </Screen>
  );
}

export function NotInvited() {
  const { signOut, me, user, devEmail } = useAuth();
  return (
    <Screen>
      <h1>You're not on the beta list yet</h1>
      <p className="subhead" style={{ marginBottom: 16 }}>
        LECOVA is in a private, invite-only beta. {user?.email ?? devEmail ?? me?.profile.email} has not been invited, so no data has been stored for it. If you think this is a mistake, ask the person who invited you to check the address.
      </p>
      <button className="button button-ghost" onClick={() => void signOut()}>Sign out</button>
    </Screen>
  );
}

export function VerifyEmail() {
  const { user, signOut, refresh } = useAuth();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Screen>
      <h1>Verify your email</h1>
      <p className="subhead" style={{ marginBottom: 16 }}>We sent a link to {user?.email}. Open it, then come back and press “I've verified”.</p>
      {msg && <Notice>{msg}</Notice>}
      <div className="inline">
        <button className="button button-primary" onClick={async () => { await authBackend.reload(); await refresh(); }} data-testid="button-verified">I've verified</button>
        <button className="button button-ghost" onClick={async () => { if (user) { await authBackend.resendVerification(user.email); setMsg('Another link is on its way.'); } }}>Resend link</button>
        <button className="button button-ghost" onClick={() => void signOut()}>Sign out</button>
      </div>
    </Screen>
  );
}

/** After following a password reset link (Supabase): choose the new password here. */
export function SetNewPassword() {
  const { finishRecovery, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError('Choose a password of at least 8 characters.');
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      await authBackend.setNewPassword(password);
      finishRecovery();
    } catch (err) {
      setError(authBackend.message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen>
      <h1>Choose a new password</h1>
      <p className="subhead" style={{ marginBottom: 18 }}>Use at least 8 characters. You will stay signed in on this device.</p>
      <form className="stack" onSubmit={submit}>
        <Field label="New password"><input className="input" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} data-testid="input-new-password" /></Field>
        <Field label="Type it again"><input className="input" type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="input-confirm-password" /></Field>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="inline">
          <button className="button button-primary" disabled={busy} data-testid="button-save-password">Save password</button>
          <button type="button" className="button button-ghost" onClick={() => void signOut()}>Cancel</button>
        </div>
      </form>
    </Screen>
  );
}

export function Onboarding() {
  const { refresh, signOut, selectBusiness } = useAuth();
  const [form, setForm] = useState({ name: '', type: 'sole_trader' as BusinessInput['type'], activities: [] as string[], vatRegistered: false, vatNumber: '', taxRegion: 'england_wales_ni' as const, fyMonth: '4', fyDay: '1' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: BusinessInput = {
        name: form.name,
        type: form.type,
        activities: form.activities,
        vatRegistered: form.vatRegistered,
        vatNumber: form.vatRegistered ? form.vatNumber || null : null,
        taxRegion: form.taxRegion,
        ...(form.type === 'limited_company' ? { financialYearStartMonth: Number(form.fyMonth), financialYearStartDay: Number(form.fyDay) } : {}),
      } as BusinessInput;
      const created = await api<{ id: string }>('/businesses', { body });
      selectBusiness(created.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen>
      <h1>Set up your business</h1>
      <p className="subhead" style={{ marginBottom: 16 }}>This decides which tax rules LECOVA uses for estimates. You can change it later in Settings.</p>
      <form className="stack" onSubmit={submit}>
        <Field label="Business or trading name"><input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="input-business-name" /></Field>
        <Field label="Business type">
          <select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as BusinessInput['type'] })} data-testid="select-business-type">
            {BUSINESS_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        {form.type === 'limited_company' && (
          <div className="form-grid">
            <Field label="Financial year starts (month)"><input className="input" type="number" min={1} max={12} value={form.fyMonth} onChange={(e) => setForm({ ...form, fyMonth: e.target.value })} /></Field>
            <Field label="Day"><input className="input" type="number" min={1} max={31} value={form.fyDay} onChange={(e) => setForm({ ...form, fyDay: e.target.value })} /></Field>
          </div>
        )}
        <Field label="What do you do? (choose any)">
          <div className="inline">
            {ACTIVITIES.map((a) => (
              <button type="button" key={a.value} className="chip" style={form.activities.includes(a.value) ? { background: 'hsl(var(--secondary))', borderColor: 'hsl(var(--ring))' } : undefined}
                onClick={() => setForm({ ...form, activities: form.activities.includes(a.value) ? form.activities.filter((x) => x !== a.value) : [...form.activities, a.value] })}>
                {a.label}
              </button>
            ))}
          </div>
        </Field>
        <label className="inline" style={{ fontSize: 12 }}><input type="checkbox" checked={form.vatRegistered} onChange={(e) => setForm({ ...form, vatRegistered: e.target.checked })} /> VAT registered</label>
        {form.vatRegistered && <Field label="VAT number (optional)"><input className="input" value={form.vatNumber} onChange={(e) => setForm({ ...form, vatNumber: e.target.value })} /></Field>}
        {form.type === 'sole_trader' && (
          <Field label="Where do you live for tax?" hint="Scottish income tax bands are different; LECOVA cannot estimate them yet.">
            <select className="select" value={form.taxRegion} onChange={(e) => setForm({ ...form, taxRegion: e.target.value as 'england_wales_ni' })}>
              <option value="england_wales_ni">England, Wales or Northern Ireland</option>
              <option value="scotland">Scotland</option>
            </select>
          </Field>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <button className="button button-primary" disabled={busy} data-testid="button-create-business">Create my books</button>
        <button type="button" className="button button-ghost" onClick={() => void signOut()}>Sign out</button>
      </form>
    </Screen>
  );
}

export function Unconfigured() {
  return (
    <Screen>
      <h1>Sign-in is not configured</h1>
      <p className="subhead">{authBackend.kind === 'supabase'
        ? 'This build has no Supabase configuration. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (the public anon key, never the service-role key) and rebuild.'
        : 'This build has no Firebase web configuration. Set the EXPO_PUBLIC_FIREBASE_* (or VITE_FIREBASE_*) variables, including the API key, and rebuild.'}</p>
    </Screen>
  );
}

export function StatusScreen({ title, message, action }: { title: string; message: string; action?: ReactNode }) {
  return <Screen><h1>{title}</h1><p className="subhead" style={{ marginBottom: 16 }}>{message}</p>{action}</Screen>;
}
