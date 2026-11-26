import { describe, expect, it } from 'vitest';
import { parseStudioEnv } from '../src/firebase.js';

const CFG = JSON.stringify({ apiKey: 'AIza-public-test-value', projectId: 'sd-synthetic', appId: '1:2:web:3', measurementId: 'G-IGNORED' });
const KEY = '6Lc_synthetic_site_key_0001';

describe('parseStudioEnv', () => {
  it('reports exactly which variables are missing (never their values) → honest disabled state', () => {
    expect(parseStudioEnv({ DEV: false })).toEqual({ ok: false, reason: 'missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY' });
    expect(parseStudioEnv({ DEV: false, VITE_FIREBASE_CONFIG: CFG })).toEqual({ ok: false, reason: 'missing VITE_APPCHECK_SITE_KEY' });
    expect(parseStudioEnv({ DEV: false, VITE_FIREBASE_CONFIG: '{not json', VITE_APPCHECK_SITE_KEY: KEY })).toMatchObject({ ok: false, reason: 'VITE_FIREBASE_CONFIG is not valid JSON' });
    expect(parseStudioEnv({ DEV: false, VITE_FIREBASE_CONFIG: JSON.stringify({ apiKey: 'a' }), VITE_APPCHECK_SITE_KEY: KEY })).toMatchObject({ ok: false, reason: 'VITE_FIREBASE_CONFIG lacks projectId' });
  });
  it('keeps only allowlisted web-config keys (no analytics measurementId)', () => {
    const r = parseStudioEnv({ DEV: false, VITE_FIREBASE_CONFIG: CFG, VITE_APPCHECK_SITE_KEY: KEY });
    expect(r).toEqual({ ok: true, options: { apiKey: 'AIza-public-test-value', projectId: 'sd-synthetic', appId: '1:2:web:3' }, siteKey: KEY, debug: false });
  });
  it('enables the App Check debug provider only on the dev server and only when explicitly requested', () => {
    const base = { VITE_FIREBASE_CONFIG: CFG, VITE_APPCHECK_SITE_KEY: KEY };
    expect(parseStudioEnv({ ...base, DEV: false, VITE_APPCHECK_DEBUG: 'true' })).toMatchObject({ debug: false });
    expect(parseStudioEnv({ ...base, DEV: true })).toMatchObject({ debug: false });
    expect(parseStudioEnv({ ...base, DEV: true, VITE_APPCHECK_DEBUG: 'true' })).toMatchObject({ debug: true });
  });
});
