import { StrictMode, useEffect, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AccountApp } from './Account';
import { isAccountHash, toAccountHash } from './account-flow';
import './store.css';

/** Checkout (default) or the fictional account page, chosen by the URL fragment (never sent). */
function Root(): ReactElement {
  const [account, setAccount] = useState(() => isAccountHash(window.location.hash));
  useEffect(() => {
    const onHash = (): void => setAccount(isAccountHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (account) {
    return <AccountApp onOpenCheckout={() => { window.history.replaceState(null, '', '#'); setAccount(false); }} />;
  }
  return <App onOpenAccount={(clockMs) => { window.history.replaceState(null, '', toAccountHash('c1', clockMs)); setAccount(true); }} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><Root /></StrictMode>);
