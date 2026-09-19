import { ArrowLeft, Compass } from 'lucide-react';
import { Link } from 'wouter';

export default function NotFound() {
  return <div className="content" style={{ minHeight: 'calc(100dvh - 71px)', display: 'grid', placeItems: 'center' }}><div className="card card-pad" style={{ width: 'min(520px, 100%)', textAlign: 'center' }}><div className="empty-icon" style={{ margin: '0 auto 18px' }}><Compass /></div><p className="eyebrow">Off the map</p><h1>That page is not on this route.</h1><p className="subhead" style={{ marginBottom: 22 }}>The books are still safe. Head back to your overview and pick up where you left off.</p><Link className="button button-primary" href="/" data-testid="link-not-found-home"><ArrowLeft /> Back to overview</Link></div></div>;
}