import { StrictMode, useEffect, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AccountApp } from './Account';
import { isAccountHash, toAccountHash } from './account-flow';
import { InvoiceApp } from './Invoice';
import { isInvoiceHash } from './invoice-model';
import './store.css';

/** Checkout (default) or the fictional account page, chosen by the URL fragment (never sent). */
function Root(): ReactElement {
  // The route follows the fragment on every hashchange (same-document navigation included).
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHash = (): void => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const account = isAccountHash(hash);
  const setAccount = (on: boolean): void => setHash(on ? window.location.hash : '');
  if (isInvoiceHash(hash)) return <InvoiceApp onOpenCheckout={() => { window.history.replaceState(null, '', '#'); setHash(''); }} />;
  if (account) {
    return <AccountApp onOpenCheckout={() => { window.history.replaceState(null, '', '#'); setAccount(false); }} />;
  }
  return <App onOpenAccount={(clockMs) => { window.history.replaceState(null, '', toAccountHash('c1', clockMs)); setAccount(true); }} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><Root /></StrictMode>);
