import { type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { BarChart3, Bike, BriefcaseBusiness, Calculator, FileText, Gauge, Menu, ReceiptText, Settings, WalletCards } from 'lucide-react';
import { LecovaMark } from '@/components/lecova-mark';

const navItems = [
  { href: '/', label: 'Overview', icon: Gauge },
  { href: '/transactions', label: 'Transactions', icon: ReceiptText },
  { href: '/mileage', label: 'Mileage log', icon: Bike },
  { href: '/self-assessment', label: 'Self Assessment', icon: Calculator },
];

const workspaceItems = [
  { href: '/invoices', label: 'Invoices', icon: FileText },
  { href: '/vat', label: 'VAT', icon: BarChart3 },
  { href: '/payroll', label: 'Payroll', icon: WalletCards },
];

export function AppShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const current = [...navItems, ...workspaceItems].find((item) => item.href === location);
  const isActive = (href: string) => href === '/' ? location === '/' : location.startsWith(href);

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
            <Link key={href} href={href} className={`nav-item ${isActive(href) ? 'active' : ''}`} data-testid={`link-nav-${label.toLowerCase().replaceAll(' ', '-')}`}>
              <Icon /><span>{label}</span>
            </Link>
          ))}
        </nav>
        <p className="nav-label" style={{ marginTop: 28 }}>Workspace</p>
        <nav className="nav-stack" aria-label="Workspace navigation">
          {workspaceItems.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={`nav-item ${isActive(href) ? 'active' : ''}`} data-testid={`link-nav-${label.toLowerCase()}`}>
              <Icon /><span>{label}</span>
              {label !== 'Invoices' && <span style={{ marginLeft: 'auto', fontSize: 10, opacity: .45 }}>Soon</span>}
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="tax-chip">
            <p>Current tax year</p>
            <strong>2025 / 26</strong>
          </div>
          <Link href="/settings" className="user-row" data-testid="link-settings-profile">
            <span className="avatar">RE</span>
            <span><strong style={{ fontSize: 12 }}>Rider example</strong><small>Illustrative account</small></span>
            <Settings style={{ marginLeft: 'auto', width: 15, opacity: .55 }} />
          </Link>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <div className="crumb"><span>LECOVA</span><span style={{ margin: '0 7px', opacity: .5 }}>/</span><strong>{current?.label ?? 'Workspace'}</strong></div>
          <div className="top-actions">
            <button className="icon-button" type="button" aria-label="Open menu" data-testid="button-open-menu"><Menu /></button>
            <Link href="/settings" className="icon-button" aria-label="Open settings" data-testid="link-settings"><Settings /></Link>
            <span className="avatar">RE</span>
          </div>
        </header>
        {children}
      </main>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {[...navItems.slice(0, 3), { href: '/self-assessment', label: 'SA', icon: Calculator }, { href: '/settings', label: 'Settings', icon: Settings }].map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={isActive(href) ? 'active' : ''} data-testid={`mobile-nav-${label.toLowerCase().replaceAll(' ', '-')}`}>
            <Icon /><span>{label}</span>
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