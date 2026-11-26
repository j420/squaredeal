/**
 * Preview entry. Order matters: Zod jitless is set first (no imports), then the app — which pulls
 * in zod/@sd/domain — is loaded with a dynamic import so no schema is built before the setting.
 * The dynamic import loads a same-origin chunk only (script-src 'self').
 */
import './jitless.js';

void import('./app.js');
