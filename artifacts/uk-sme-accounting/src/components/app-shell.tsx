import { type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { BarChart3, Bike, Bot, BriefcaseBusiness, Calculator, FileText, Gauge, Landmark, LogOut, PieChart, ReceiptText, ScanLine, Settings, Truck, Users, WalletCards } from 'lucide-react';
import { LecovaMark } from '@/components/lecova-mark';
import { useAuth } from '@/lib/auth';
import { currentTaxYear, taxYearLabel } from '@/lib/format';

const navItems = [
  { href: '/', label: 'Overview', icon: Gauge },
  { href: '/transactions', label: 'Transactions', icon: ReceiptText },
  { href: '/documents', label: 'Receipts & documents', icon: ScanLine },
  { href: '/imports', label: 'Bank statements', icon: Landmark },
  { href: '/invoices', label: 'Invoices', icon: FileText },
  { href: '/contacts', label: 'Contacts', icon: Users },
  { href: '/mileage', label: 'Vehicles & mileage', icon: Bike },
  { href: '/platforms', label: 'Delivery platforms', icon: Truck },
];

const workspaceItems = [
  { href: '/reports', label: 'Reports & exports', icon: PieChart },
  { href: '/self-assessment', label: 'Tax summary', icon: Calculator },
  { href: '/assistant', label: 'Assistant', icon: Bot },
  { href: '/vat', label: 'VAT', icon: BarChart3, soon: true },
  { href: '/payroll', label: 'Payroll', icon: WalletCards, soon: true },
];

const initials = (s: string) => s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || 'L';

export function AppShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { me, business, signOut, selectBusiness } = useAuth();
  const current = [...navItems, ...workspaceItems, { href: '/settings', label: 'Settings' }].find((item) => item.href === location);
  const isActive = (href: string) => href === '/' ? location === '/' : location.startsWith(href);
  const who = me?.profile.fullName || me?.profile.email || 'You';
  const isCompany = business?.type === 'limited_company';

  return (
    <div className="app-shell">
      <aside className="sidebar" data-testid="sidebar-navigation">
        <Link href="/" className="brand" data-testid="link-brand">
          <LecovaMark />
          <span className="brand-name">LECOVA</span>
        </Link>
        <p className="nav-label">Your books</p>
        <nav className="nav-stack" aria-label="Primary navigation">
          {navItems.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={`nav-item ${isActive(href) ? 'active' : ''}`} data-testid={`link-nav-${href.slice(1) || 'overview'}`}>
              <Icon /><span>{label}</span>
            </Link>
          ))}
        </nav>
        <p className="nav-label" style={{ marginTop: 22 }}>Insight</p>
        <nav className="nav-stack" aria-label="Workspace navigation">
          {workspaceItems.map(({ href, label, icon: Icon, soon }) => (
            <Link key={href} href={href} className={`nav-item ${isActive(href) ? 'active' : ''}`} data-testid={`link-nav-${href.slice(1)}`}>
              <Icon /><span>{label}</span>
              {soon && <span style={{ marginLeft: 'auto', fontSize: 10, opacity: .45 }}>Soon</span>}
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="tax-chip">
            <p>{isCompany ? 'Business' : 'Current tax year'}</p>
            <strong>{isCompany ? business?.name : taxYearLabel(currentTaxYear())}</strong>
          </div>
          {me && me.businesses.length > 1 && (
            <select className="select" style={{ width: '100%', marginBottom: 8 }} value={business?.id} onChange={(e) => selectBusiness(e.target.value)} aria-label="Switch business">
              {me.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <Link href="/settings" className="user-row" data-testid="link-settings-profile">
            <span className="avatar">{initials(who)}</span>
            <span style={{ minWidth: 0 }}><strong style={{ fontSize: 12, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{business?.name ?? 'LECOVA'}</strong><small style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{me?.profile.email}</small></span>
            <Settings style={{ marginLeft: 'auto', width: 15, opacity: .55 }} />
          </Link>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <div className="crumb"><span>LECOVA</span><span style={{ margin: '0 7px', opacity: .5 }}>/</span><strong>{current?.label ?? 'Workspace'}</strong></div>
          <div className="top-actions">
            <Link href="/settings" className="icon-button" aria-label="Open settings" data-testid="link-settings"><Settings /></Link>
            <button className="icon-button" type="button" aria-label="Sign out" title="Sign out" onClick={() => void signOut()} data-testid="button-sign-out"><LogOut /></button>
            <span className="avatar">{initials(who)}</span>
          </div>
        </header>
        {children}
      </main>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {[navItems[0], navItems[1], navItems[2], navItems[4], { href: '/settings', label: 'More', icon: Settings }].map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={isActive(href) ? 'active' : ''} data-testid={`mobile-nav-${label.toLowerCase().split(' ')[0]}`}>
            <Icon /><span>{label.split(' ')[0]}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading">
    <div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="subhead">{description}</p></div>
    {action}
  </div>;
}

export function LoadingState({ rows = 4 }: { rows?: number }) {
  return <div className="card card-pad" aria-label="Loading">
    <div className="skeleton" style={{ height: 16, width: '34%', marginBottom: 19 }} />
    {Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton" style={{ height: 43, width: `${92 - index * 7}%`, marginTop: 9 }} />)}
  </div>;
}

export function ErrorState({ message = 'We could not load this part of your books.', onRetry }: { message?: string; onRetry: () => void }) {
  return <div className="card error-state">
    <p className="eyebrow">A small roadblock</p>
    <h2>That did not load</h2>
    <p className="subhead" style={{ marginBottom: 18 }}>{message}</p>
    <button className="button button-primary" type="button" onClick={onRetry} data-testid="button-retry">Try again</button>
  </div>;
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state">
    <div className="empty-icon"><BriefcaseBusiness /></div>
    <h2>{title}</h2>
    <p>{description}</p>
    {action}
  </div>;
}