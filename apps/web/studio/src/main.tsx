import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { Compare } from './Compare.js';
import { initCloud, type CloudStatus } from './firebase.js';
import './studio.css';

const status = initCloud({
  DEV: import.meta.env.DEV,
  VITE_FIREBASE_CONFIG: import.meta.env.VITE_FIREBASE_CONFIG as string | undefined,
  VITE_APPCHECK_SITE_KEY: import.meta.env.VITE_APPCHECK_SITE_KEY as string | undefined,
  VITE_APPCHECK_DEBUG: import.meta.env.VITE_APPCHECK_DEBUG as string | undefined,
});

/** Two views of the public studio: the policy pipeline and the F45 offer comparison (local engine only). */
function Shell({ cloud, clock }: { cloud: CloudStatus; clock: () => number }) {
  const [view, setView] = useState<'pipeline' | 'compare'>('pipeline');
  return (
    <>
      <nav className="views" aria-label="Studio views">
        <button type="button" aria-pressed={view === 'pipeline'} onClick={() => setView('pipeline')}>Policy pipeline</button>{' '}
        <button type="button" aria-pressed={view === 'compare'} onClick={() => setView('compare')}>Compare offers</button>
      </nav>
      {view === 'pipeline' ? <App cloud={cloud} clock={clock} /> : <Compare clock={clock} />}
    </>
  );
}

const el = document.getElementById('root');
if (el) createRoot(el).render(<StrictMode><Shell cloud={status} clock={() => Date.now()} /></StrictMode>);
