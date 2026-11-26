import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { initCloud } from './firebase.js';
import './studio.css';

const status = initCloud({
  DEV: import.meta.env.DEV,
  VITE_FIREBASE_CONFIG: import.meta.env.VITE_FIREBASE_CONFIG as string | undefined,
  VITE_APPCHECK_SITE_KEY: import.meta.env.VITE_APPCHECK_SITE_KEY as string | undefined,
  VITE_APPCHECK_DEBUG: import.meta.env.VITE_APPCHECK_DEBUG as string | undefined,
});
const el = document.getElementById('root');
if (el) createRoot(el).render(<StrictMode><App cloud={status} clock={() => Date.now()} /></StrictMode>);
