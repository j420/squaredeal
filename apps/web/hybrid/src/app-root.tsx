/** Mounts the D1 hybrid route with the build-time owner config (absent → "not configured", no call). */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { initHybrid } from './firebase.js';
import './hybrid.css';

const status = initHybrid({
  DEV: import.meta.env.DEV,
  VITE_FIREBASE_CONFIG: import.meta.env.VITE_FIREBASE_CONFIG as string | undefined,
  VITE_APPCHECK_SITE_KEY: import.meta.env.VITE_APPCHECK_SITE_KEY as string | undefined,
  VITE_APPCHECK_DEBUG: import.meta.env.VITE_APPCHECK_DEBUG as string | undefined,
});

const el = document.getElementById('root');
if (el) createRoot(el).render(<StrictMode><App status={status} clock={() => Date.now()} /></StrictMode>);
