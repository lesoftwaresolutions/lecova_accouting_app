import { useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import {
  ArrowDownRight, ArrowRight, BarChart3, Check, ClipboardList,
  ExternalLink, FileCheck2, FileText, Gauge, Menu, Navigation, Plus, ReceiptText, ShieldCheck, Smartphone,
  WalletCards, X,
} from 'lucide-react';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const queryClient = new QueryClient();
const companyUrl = 'https://www.lesoftwaresolutions.com/';

const metadata: Record<string, { title: string; description: string }> = {
  '/': { title: 'LECOVA — Clear accounts. Confident business.', description: 'Smart accounting for the businesses that keep Britain moving. Meet LECOVA, accounting software for UK sole traders, freelancers and small businesses.' },
  '/features': { title: 'Features — LECOVA accounting software', description: 'See what LECOVA can do today: a clear dashboard, manual income and expense records, mileage tracking and year-end Self Assessment preparation.' },
  '/pricing': { title: 'Pricing — LECOVA', description: 'Explore LECOVA pricing: FREE — BETA for invited testers. PREMIUM — COMING SOON. No public signup or payment flows are available yet.' },
  '/download': { title: 'Download LECOVA — Coming Soon', description: 'LECOVA mobile apps for Android and iPhone are coming soon. Learn how to join the Expo Go beta test.' },
  '/about': { title: 'About LECOVA — Made for independent business', description: 'LECOVA is an independent software product from LE Software Solutions, built for the people running Britain’s small businesses.' },
  '/contact': { title: 'Contact LECOVA', description: 'Get in touch with the team behind LECOVA. Message sending is not connected yet; see the current ways to reach LE Software Solutions.' },
  '/faq': { title: 'Frequently asked questions — LECOVA', description: 'Answers about LECOVA’s current features, beta access, pricing, mobile availability and year-end preparation.' },
  '/privacy': { title: 'Privacy notice — LECOVA', description: 'Read the LECOVA website privacy notice and learn what information this public website collects.' },
  '/terms': { title: 'Terms of use — LECOVA', description: 'Terms for using the LECOVA public website and information about the software’s current beta status.' },
};

function PageMeta({ path }: { path: string }) {
  useEffect(() => {
    const page = metadata[path] ?? { title: 'LECOVA — Clear accounts. Confident business.', description: 'Smart accounting for the businesses that keep Britain moving.' };
    document.title = page.title;
    let description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!description) {
      description = document.createElement('meta');
      description.name = 'description';
      document.head.appendChild(description);
    }
    description.content = page.description;
    const ogTitle = document.querySelector<HTMLMetaElement>('meta[property="og:title"]') ?? document.createElement('meta');
    ogTitle.setAttribute('property', 'og:title');
    ogTitle.content = page.title;
    if (!ogTitle.parentNode) document.head.appendChild(ogTitle);
    const ogDescription = document.querySelector<HTMLMetaElement>('meta[property="og:description"]') ?? document.createElement('meta');
    ogDescription.setAttribute('property', 'og:description');
    ogDescription.content = page.description;
    if (!ogDescription.parentNode) document.head.appendChild(ogDescription);
    const ogType = document.querySelector<HTMLMetaElement>('meta[property="og:type"]') ?? document.createElement('meta');
    ogType.setAttribute('property', 'og:type');
    ogType.content = 'website';
    if (!ogType.parentNode) document.head.appendChild(ogType);
  }, [path]);
  return null;
}

const navItems = [
  { href: '/features', label: 'Features' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/about', label: 'About' },
  { href: '/faq', label: 'FAQ' },
];

function Brand() {
  return <Link href="/" className="brand" aria-label="LECOVA home" data-testid="link-brand-home">
    <span className="brand-mark" aria-hidden="true" />
    <span><span className="brand-word">LECOVA</span><span className="brand-caption">by LE Software Solutions</span></span>
  </Link>;
}

function Header() {
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [location]);
  return <>
    <div className="topline">Smart accounting for the businesses that keep Britain moving</div>
    <header className="header">
      <div className="container nav-wrap">
        <Brand />
        <nav className={`nav-links ${open ? 'open' : ''}`} aria-label="Main navigation">
          {navItems.map((item) => <Link key={item.href} href={item.href} className={location === item.href ? 'active' : ''} data-testid={`link-nav-${item.label.toLowerCase()}`}>{item.label}</Link>)}
          <Link href="/contact" data-testid="link-nav-contact">Contact</Link>
        </nav>
        <div className="nav-actions">
          <Link href="/download" className="btn btn-primary" data-testid="link-nav-download">Beta details <ArrowRight className="arrow" /></Link>
        </div>
        <button type="button" className="mobile-toggle" aria-label={open ? 'Close navigation' : 'Open navigation'} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="button-mobile-menu">
          {open ? <X size={21} /> : <Menu size={21} />}
        </button>
      </div>
    </header>
  </>;
}

function Footer() {
  return <footer className="footer">
    <div className="container">
      <div className="footer-main">
        <div className="footer-brand-col">
          <Brand />
          <p className="footer-blurb">Clear accounts. Confident business. A thoughtful accounting companion for Britain’s independent businesses.</p>
        </div>
        <div className="footer-col"><h4>Explore</h4><Link href="/features">Features</Link><Link href="/pricing">Pricing</Link><Link href="/download">Download</Link><Link href="/faq">FAQs</Link></div>
        <div className="footer-col"><h4>LECOVA</h4><Link href="/about">About LECOVA</Link><Link href="/contact">Contact</Link><a href={companyUrl} target="_blank" rel="noreferrer">LE Software Solutions <ExternalLink size={11} /></a></div>
        <div className="footer-col"><h4>Information</h4><Link href="/privacy">Privacy notice</Link><Link href="/terms">Terms of use</Link></div>
      </div>
      <div className="footer-bottom"><span>© {new Date().getFullYear()} LE Software Solutions. LECOVA is an independent software product.</span><Link href="/">LECOVA — Clear accounts. Confident business.</Link></div>
    </div>
  </footer>;
}

function SiteLayout({ children }: { children: ReactNode }) {
  return <div className="site-shell"><Header />{children}<Footer /></div>;
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}

function DashboardMock() {
  return <div className="product-stage" aria-label="Illustrative LECOVA dashboard concept">
    <div className="orbit" /><span className="stage-dot" />
    <div className="floating-note one"><span className="float-icon"><ReceiptText size={15} /></span><span><b>Expense recorded</b><small>Added to your records</small></span></div>
    <div className="floating-note two"><span className="float-icon"><Navigation size={15} /></span><span><b>Mileage, made clear</b><small>Keep your journeys together</small></span></div>
    <div className="mock-window">
      <div className="mock-bar"><span className="mock-brand">LECOVA</span><span className="mock-dots"><i /><i /><i /></span></div>
      <div className="mock-body">
        <div className="mock-welcome"><div><strong>Your business, in view.</strong><span>A clear look at your records</span></div><span className="mock-period">This tax year⌄</span></div>
        <div className="mock-metrics">
          <div className="mock-metric"><label>INCOME RECORDED</label><strong>—</strong><small>↗ View entries</small></div>
          <div className="mock-metric"><label>EXPENSES RECORDED</label><strong>—</strong><small>↗ View entries</small></div>
          <div className="mock-metric"><label>MILEAGE</label><strong>—</strong><small>↗ View journeys</small></div>
        </div>
        <div className="mock-chart">
          <div className="chart-head"><span>Income &amp; expenses</span><span>Chart preview</span></div>
          <div className="chart-area"><svg viewBox="0 0 420 110" preserveAspectRatio="none" aria-hidden="true"><path d="M0 82 C36 75 48 65 80 69 S130 42 164 53 S208 37 242 42 S284 19 320 30 S374 9 420 17" fill="none" stroke="#4f8a61" strokeWidth="3" /><path d="M0 97 C40 91 58 83 82 87 S132 75 164 82 S208 68 244 79 S292 58 321 69 S381 53 420 58" fill="none" stroke="#a7c8ab" strokeWidth="2" strokeDasharray="4 5" /></svg></div>
        </div>
        <div className="mock-rows"><div className="mock-row"><span><i className="row-icon"><Plus size={10} /></i>Latest income record</span><strong>Record</strong></div><div className="mock-row"><span><i className="row-icon"><ArrowDownRight size={10} /></i>Latest expense record</span><strong>Record</strong></div></div>
      </div>
    </div>
  </div>;
}

function FeatureCard({ icon, title, text, className = '', children }: { icon: ReactNode; title: string; text: string; className?: string; children?: ReactNode }) {
  return <article className={`feature-card ${className}`}>
    <span className="feature-symbol">{icon}</span><h3>{title}</h3><p>{text}</p>{children}
  </article>;
}

function Home() {
  return <>
    <PageMeta path="/" />
    <main>
      <section className="hero">
        <div className="container hero-grid">
          <div className="fade-in">
            <Eyebrow>Meet LECOVA</Eyebrow>
            <h1>Clear accounts.<br /><em>Confident business.</em></h1>
            <p className="hero-copy">Smart accounting for the businesses that keep Britain moving. A clear, considered way to keep your business records together.</p>
            <div className="hero-ctas"><Link href="/features" className="btn btn-primary" data-testid="link-home-features">Discover LECOVA <ArrowRight className="arrow" /></Link><Link href="/pricing" className="btn btn-outline" data-testid="link-home-pricing">See pricing</Link></div>
            <p className="hero-footnote">Independent software from LE Software Solutions · Currently in beta</p>
          </div>
          <DashboardMock />
        </div>
      </section>
      <section className="trustline"><div className="container trust-inner"><strong>BUILT AROUND THE WAY SMALL BUSINESSES WORK</strong><div className="trust-list"><span><Check /> Sole traders</span><span><Check /> Freelancers</span><span><Check /> Small businesses</span><span><Check /> Growing companies</span></div></div></section>
      <section className="section">
        <div className="container">
          <div className="section-heading"><p className="section-label">The essentials, made clearer</p><h2>Less time untangling records.<br />More room to run your business.</h2><p>LECOVA brings your everyday accounting essentials into one calm, organised place — without pretending the complicated parts of business disappear.</p></div>
          <div className="feature-grid">
            <FeatureCard className="large" icon={<Gauge />} title="A dashboard that brings it together" text="See the income, expenses and mileage you’ve recorded at a glance. One useful overview, built from your own entries.">
              <div className="ledger-illustration"><div className="ledger-head"><span>Recent record</span><span>Category</span><span style={{ textAlign: 'right' }}>Amount</span></div><div className="ledger-entry"><span>Business income</span><span><i className="tag">Income</i></span><b>—</b></div><div className="ledger-entry"><span>Business cost</span><span><i className="tag">Expense</i></span><b>—</b></div><div className="ledger-entry"><span>Business journey</span><span><i className="tag">Mileage</i></span><b>—</b></div></div>
            </FeatureCard>
            <FeatureCard icon={<WalletCards />} title="Income & expenses" text="Add and organise income and expense records manually, so you can keep a clearer account of what’s coming in and going out." />
            <FeatureCard icon={<Navigation />} title="Mileage records" text="Log business journeys and keep mileage information with the rest of your records." />
          </div>
          <div className="feature-inline"><Link href="/features">See all current and planned features <ArrowRight /></Link></div>
        </div>
      </section>
      <section className="section section-dark">
        <div className="container split-story">
          <div className="story-mark" aria-hidden="true">01—04</div>
          <div className="story-content">
            <p className="section-label">Ready for the year-end, not a black box</p>
            <h2>Bring your records into focus.</h2>
            <p>When it’s time to prepare for Self Assessment, LECOVA helps you review and organise the records you’ve entered. It supports your preparation — it does not submit a tax return or replace professional tax advice.</p>
            <div className="story-list"><div><FileCheck2 /> Review income and expense records in one place</div><div><ClipboardList /> Keep mileage details alongside your accounts</div><div><ShieldCheck /> Stay in control of your records and next steps</div></div>
            <div className="roadmap-strip"><div className="roadmap-item"><small>Available now</small><strong>Manual records &amp; mileage</strong></div><div className="roadmap-item"><small>In development</small><strong>Invoicing &amp; receipt OCR</strong></div><div className="roadmap-item"><small>On the roadmap</small><strong>Bank feeds &amp; more</strong></div></div>
          </div>
        </div>
      </section>
      <section className="section section-soft">
        <div className="container">
          <div className="section-heading center"><p className="section-label">A straightforward start</p><h2>Good records begin with a few simple steps.</h2><p>Keep the process practical. Add what you know, review what you’ve recorded, and decide what comes next.</p></div>
          <div className="how-grid"><article className="step"><span className="step-number">01 / RECORD</span><h3>Add the details</h3><p>Enter income, expenses and business mileage manually as your work happens.</p></article><article className="step"><span className="step-number">02 / REVIEW</span><h3>See the whole picture</h3><p>Use your dashboard and records list to keep track of what you have captured.</p></article><article className="step"><span className="step-number">03 / PREPARE</span><h3>Get organised for year-end</h3><p>Bring your records together to help prepare for Self Assessment, with professional advice where needed.</p></article></div>
        </div>
      </section>
      <section className="cta-band"><div className="container cta-inner"><div><h2>A clearer way to keep accounts.</h2><p>Explore what’s available today and what’s being built next.</p></div><Link href="/features" className="btn btn-primary" data-testid="link-home-cta">Explore LECOVA <ArrowRight className="arrow" /></Link></div></section>
    </main>
  </>;
}

const featureDetails = [
  { icon: <Gauge />, title: 'Business dashboard', text: 'A snapshot of the information you have recorded, including income, expenses and mileage. It reflects your entries; it is not a forecast or an assurance of business performance.', available: true },
  { icon: <WalletCards />, title: 'Manual income & expense records', text: 'Add and manage business income and expense entries by hand. You stay in control of the information recorded in LECOVA.', available: true },
  { icon: <Navigation />, title: 'Mileage tracking', text: 'Keep a record of business journeys and the mileage details you enter, alongside your other business records.', available: true },
  { icon: <FileCheck2 />, title: 'Year-end Self Assessment preparation', text: 'Review and organise your recorded information to help prepare for Self Assessment. LECOVA does not file returns and is not a substitute for tax advice.', available: true },
  { icon: <FileText />, title: 'Complete invoicing', text: 'A fuller invoicing workflow is planned. It is not available in the current beta.', available: false },
  { icon: <ReceiptText />, title: 'Receipt OCR', text: 'Receipt image capture and optical character recognition are planned, but are not available today.', available: false },
  { icon: <BarChart3 />, title: 'Bank feeds & advanced reports', text: 'Connected bank feeds and more detailed reporting are on the roadmap. No bank connection is currently available.', available: false },
  { icon: <Smartphone />, title: 'Mobile releases', text: 'Dedicated Android and iPhone apps are planned. Both are coming soon; current beta testing uses Expo Go.', available: false },
];

function PageHero({ label, title, description, children }: { label: string; title: string; description: string; children?: ReactNode }) {
  return <section className="page-hero"><div className="container page-heading"><Eyebrow>{label}</Eyebrow><h1>{title}</h1><p>{description}</p>{children}</div></section>;
}

function Features() {
  return <><PageMeta path="/features" /><main><PageHero label="LECOVA features" title="The useful things, clearly separated." description="Here’s what LECOVA can do in its current beta — and what is still being built. No blurred lines between available and planned."><div className="hero-ctas"><Link className="btn btn-primary" href="/pricing">See beta pricing <ArrowRight className="arrow" /></Link></div></PageHero><section className="page-body"><div className="container"><div className="feature-list">{featureDetails.map((feature) => <article className={`feature-detail ${feature.available ? 'available' : 'planned'}`} key={feature.title}><span className="status-pill">{feature.available ? 'Available in beta' : 'Planned'}</span><span className="feature-symbol" style={{ display: 'flex', marginTop: 19 }}>{feature.icon}</span><h3>{feature.title}</h3><p>{feature.text}</p></article>)}</div><div className="legal-note" style={{ maxWidth: 850, marginTop: 28 }}>LECOVA is not described as HMRC-approved or Making Tax Digital compliant. Current year-end features help organise records for preparation; they do not file a return.</div></div></section></main></>;
}

function Pricing() {
  return <><PageMeta path="/pricing" /><main><PageHero label="Pricing" title="Start with the beta. Keep it simple." description="LECOVA is being shaped in the open. The beta is free for invited testers; public signup is not available yet. A premium plan is planned, with details to follow. No payment flows are available."></PageHero><section className="page-body"><div className="container"><div className="pricing-grid"><article className="price-card featured"><span className="price-status">FREE — BETA</span><h2>LECOVA Beta</h2><p>The current invite-only beta is free. Access is shared with invited testers, not through public signup.</p><div className="price-amount">FREE</div><span className="price-caption">For invited beta testers</span><ul className="check-list"><li><Check /> Dashboard overview of your recorded information</li><li><Check /> Manual income and expense records</li><li><Check /> Business mileage records</li><li><Check /> Year-end Self Assessment preparation support</li></ul><Link href="/download" className="btn btn-primary">View beta details <ArrowRight className="arrow" /></Link></article><article className="price-card"><span className="price-status" style={{ background: '#eff1ed', color: '#727f75' }}>PREMIUM — COMING SOON</span><h2>LECOVA Premium</h2><p>Additional capabilities are planned for a future release. What’s included and how it will be priced have not yet been announced.</p><div className="price-amount" style={{ color: '#6d7b70' }}>COMING SOON</div><span className="price-caption">No subscription available today</span><ul className="check-list"><li><Check /> Planned features will be announced when confirmed</li><li><Check /> Pricing details are not available yet</li><li><Check /> No payments or commitments are taken</li></ul><Link href="/contact" className="btn btn-outline">Ask a question <ArrowRight className="arrow" /></Link></article></div><p className="pricing-note">The beta is provided for evaluation and may change. Do not rely on LECOVA as your only record-keeping or tax-preparation method. LECOVA does not provide tax advice or file tax returns.</p></div></section></main></>;
}

function Download() {
  return <><PageMeta path="/download" /><main><PageHero label="Get LECOVA" title="Your pocket-sized accounts are on the way." description="Dedicated LECOVA apps for Android and iPhone are not released yet. Both are coming soon."></PageHero><section className="page-body"><div className="container"><div className="download-grid"><article className="download-card"><span className="device-mark"><Smartphone /></span><h2>Android</h2><p>A dedicated Android release is planned, but is not available to download today.</p><span className="soon-label">Coming Soon</span><button className="btn btn-outline" type="button" disabled aria-disabled="true" data-testid="button-android-coming-soon">Android app · Coming Soon</button></article><article className="download-card"><span className="device-mark"><Smartphone /></span><h2>iPhone</h2><p>A dedicated iPhone release is planned, but is not available to download today.</p><span className="soon-label">Coming Soon</span><button className="btn btn-outline" type="button" disabled aria-disabled="true" data-testid="button-iphone-coming-soon">iPhone app · Coming Soon</button></article></div><div className="beta-panel"><div><h3>Trying the beta with Expo Go</h3><p>Beta testing currently takes place through Expo Go. Access is shared with invited testers when available; there is no public app-store listing or download link yet.</p></div><span className="beta-badge">BETA ACCESS</span></div></div></section></main></>;
}

function About() {
  return <><PageMeta path="/about" /><main><PageHero label="About LECOVA" title="A clearer view of your business." description="LECOVA is an independent software product from LE Software Solutions, built around the everyday realities of running a small business."></PageHero><section className="page-body"><div className="container about-grid"><aside className="about-aside"><Brand /><p>Independent software. A distinct name. A practical purpose: help business owners keep their accounts clearer and their records more organised.</p></aside><div className="about-copy"><p className="section-label">A product with a point of view</p><h2>Built for the people doing the work.</h2><p>Sole traders, freelancers, small businesses and growing companies all have their own way of working. LECOVA is being developed to make core record-keeping feel more approachable, without making promises about what it cannot do.</p><p>The beta currently supports a dashboard, manual income and expense records, mileage tracking and year-end Self Assessment preparation. Invoicing, receipt OCR, bank feeds, advanced reports and dedicated mobile releases are planned — not available yet.</p><p>LE Software Solutions works across websites, digital marketing, SEO, analytics, apps and branding. LECOVA is one of its independently named software products.</p><a className="company-link" href={companyUrl} target="_blank" rel="noreferrer">Visit LE Software Solutions <ExternalLink /></a></div></div></section></main></>;
}

function Contact() {
  return <><PageMeta path="/contact" /><main><PageHero label="Contact" title="A note to the people behind LECOVA." description="Questions, ideas or a useful observation? We’d like to hear what matters to your business."></PageHero><section className="page-body"><div className="container contact-grid"><div className="contact-copy"><p className="section-label">Let’s talk</p><h2>Good products start by listening.</h2><p>This contact form is a design preview only. Message sending is not connected yet, and submitting information here will not deliver it to the LECOVA team.</p><p>For other enquiries, visit LE Software Solutions’ website to find the company’s current contact options.</p><a className="company-link" href={companyUrl} target="_blank" rel="noreferrer">LE Software Solutions website <ExternalLink /></a></div><form className="contact-form" onSubmit={(event) => event.preventDefault()}><div className="field"><label htmlFor="contact-name">Your name</label><input id="contact-name" name="name" type="text" placeholder="Name" data-testid="input-contact-name" /></div><div className="field"><label htmlFor="contact-email">Email address</label><input id="contact-email" name="email" type="email" placeholder="you@yourbusiness.co.uk" data-testid="input-contact-email" /></div><div className="field"><label htmlFor="contact-message">Your message</label><textarea id="contact-message" name="message" placeholder="What would you like to ask?" data-testid="input-contact-message" /></div><div className="form-notice" role="note">Message sending is not connected yet. This form will not send or store your message.</div><button type="submit" className="btn btn-primary form-submit" disabled aria-disabled="true" data-testid="button-contact-send">Sending not available</button></form></div></section></main></>;
}

const faqs = [
  { q: 'What is LECOVA?', a: 'LECOVA is an independent accounting software product from LE Software Solutions for UK sole traders, freelancers, small businesses and growing companies. It is currently in beta.' },
  { q: 'What can I use in the beta today?', a: 'The current app includes a dashboard, manual income and expense records, mileage tracking, and tools to help organise records for year-end Self Assessment preparation.' },
  { q: 'Does LECOVA submit my Self Assessment tax return?', a: 'No. LECOVA can help you review and organise information you have recorded, but it does not submit a tax return and does not replace professional tax advice.' },
  { q: 'Is LECOVA HMRC-approved or MTD-compatible?', a: 'We make no claim that LECOVA is HMRC-approved or Making Tax Digital compliant. Please check official guidance and use an appropriate service for your filing obligations.' },
  { q: 'Can I create invoices or scan receipts?', a: 'Complete invoicing and receipt OCR are planned features. Neither is available in the current beta.' },
  { q: 'Can I connect my bank account?', a: 'No. Bank feeds are planned, but a bank connection is not available today.' },
  { q: 'When can I download the mobile apps?', a: 'Dedicated Android and iPhone releases are both coming soon. Beta testing currently uses Expo Go with access shared to invited testers; there are no public app-store links.' },
  { q: 'How much does LECOVA cost?', a: 'The current offer is FREE — BETA. PREMIUM — COMING SOON. Premium features and pricing have not been announced, and no payment flows are available.' },
  { q: 'Is the contact form working?', a: 'No. Message sending is not connected yet. The form is clearly marked as unavailable; use the LE Software Solutions website for current company contact options.' },
];

function FAQ() {
  const [open, setOpen] = useState<number | null>(0);
  return <><PageMeta path="/faq" /><main><PageHero label="Frequently asked questions" title="A few straight answers." description="The important details about what LECOVA is, what’s available, and what’s still to come."></PageHero><section className="page-body"><div className="container"><div className="faq-list">{faqs.map((item, index) => <div className="faq-item" key={item.q}><button type="button" className="faq-question" aria-expanded={open === index} aria-controls={`faq-answer-${index}`} onClick={() => setOpen(open === index ? null : index)} data-testid={`button-faq-${index}`}><span>{item.q}</span><Plus /></button>{open === index && <div className="faq-answer" id={`faq-answer-${index}`}>{item.a}</div>}</div>)}</div><p style={{ color: '#718078', fontSize: 12, marginTop: 26 }}>Still wondering? <Link className="company-link" href="/contact">See contact options <ArrowRight /></Link></p></div></section></main></>;
}

function Privacy() {
  return <><PageMeta path="/privacy" /><main><PageHero label="Privacy notice" title="Your information deserves clarity." description="This notice explains the limited information involved when you visit the public LECOVA marketing website."></PageHero><section className="page-body"><div className="container legal-copy"><div className="legal-note">This page concerns the public marketing website. It is not a complete privacy notice for use of the LECOVA accounting application. Application data handling should be described separately before the product is offered for general use.</div><h2>Website use</h2><p>This website provides information about LECOVA and LE Software Solutions. Like most websites, the hosting environment may process technical request information such as your IP address, browser details and pages requested for security, diagnostics and delivery. The precise logs and retention periods depend on the website hosting configuration.</p><h2>Contact information</h2><p>The contact form displayed on this site is not connected to a message delivery service. It is disabled and does not send or store a message. Do not enter personal or sensitive information into a form unless a working submission service and its privacy information are provided.</p><h2>Cookies and analytics</h2><p>This site does not describe any analytics or advertising trackers as active. If optional cookies or analytics are introduced, this notice should be updated with details and appropriate controls before they are enabled.</p><h2>Third-party websites</h2><p>Links to LE Software Solutions and other external websites are subject to those sites’ own privacy practices. Please review their notices when you visit.</p><h2>Changes and questions</h2><p>This notice may be updated as the website and product develop. For current company contact options, visit <a className="company-link" href={companyUrl} target="_blank" rel="noreferrer">LE Software Solutions <ExternalLink /></a>.</p></div></section></main></>;
}

function Terms() {
  return <><PageMeta path="/terms" /><main><PageHero label="Terms of use" title="Clear terms for a work in progress." description="These terms apply to your use of the public LECOVA marketing website."></PageHero><section className="page-body"><div className="container legal-copy"><div className="legal-note">LECOVA is currently in beta. These website terms are not a substitute for separate application terms, which should be provided before general product use.</div><h2>Website information</h2><p>This website provides general information about LECOVA and its planned direction. We take care to describe current and planned capabilities separately, but product information may change as development continues.</p><h2>Not accounting or tax advice</h2><p>Website content and the LECOVA product are not professional accounting, legal or tax advice. The current year-end tools may help organise records for Self Assessment preparation; LECOVA does not file tax returns. You are responsible for checking your records and meeting your obligations. Seek advice from an appropriately qualified professional when needed.</p><h2>Beta status and availability</h2><p>The software is in beta and may change, be unavailable or contain defects. Dedicated Android and iPhone apps, complete invoicing, receipt OCR, bank feeds and advanced reports are planned and are not currently available. No payment flow is offered on this website.</p><h2>Intellectual property and links</h2><p>LECOVA and its site content are associated with LE Software Solutions. External links are offered for convenience; we do not control external websites or their content.</p><h2>Contact</h2><p>Message sending on the contact form is not connected. For current contact options, visit <a className="company-link" href={companyUrl} target="_blank" rel="noreferrer">LE Software Solutions <ExternalLink /></a>.</p></div></section></main></>;
}

function NotFoundPage() {
  return <><PageMeta path="/not-found" /><main className="not-found"><div><p className="section-label">Page not found</p><h1>That page has wandered off.</h1><p>The address may have changed, or the page may not exist.</p><Link href="/" className="btn btn-primary">Back to LECOVA <ArrowRight className="arrow" /></Link></div></main></>;
}

function Router() {
  return <RoutedErrorBoundary><SiteLayout><Switch>
    <Route path="/" component={Home} />
    <Route path="/features" component={Features} />
    <Route path="/pricing" component={Pricing} />
    <Route path="/download" component={Download} />
    <Route path="/about" component={About} />
    <Route path="/contact" component={Contact} />
    <Route path="/faq" component={FAQ} />
    <Route path="/privacy" component={Privacy} />
    <Route path="/terms" component={Terms} />
    <Route component={NotFoundPage} />
  </Switch></SiteLayout></RoutedErrorBoundary>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><Router /></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
