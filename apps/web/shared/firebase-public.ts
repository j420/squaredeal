/**
 * Shared Firebase + App Check initialisation for the PUBLIC hosted pages only (policy studio and
 * the D1 hybrid fixture route). Never imported by the extension (dependency-cruiser
 * `extension-no-web`, `extension-no-cloud`). Order (ADR-0005/015): initializeApp →
 * initializeAppCheck(ReCaptchaEnterpriseProvider) → the caller's model (which calls getAI with
 * limited-use App Check tokens lazily, at the first request).
 * Config comes ONLY from build-time env:
 *   VITE_FIREBASE_CONFIG   = JSON web config ({apiKey, projectId, appId, ...}) — public, not a secret
 *   VITE_APPCHECK_SITE_KEY = reCAPTCHA Enterprise site key — public
 *   VITE_APPCHECK_DEBUG    = 'true' (dev server only) → the SDK prints a debug token to register
 * Missing config → an honest "not configured" state; nothing is faked.
 */
import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';

export type StudioEnv = {
  DEV: boolean;
  VITE_FIREBASE_CONFIG?: string | undefined;
  VITE_APPCHECK_SITE_KEY?: string | undefined;
  VITE_APPCHECK_DEBUG?: string | undefined;
};

export type ParsedConfig = { ok: true; options: FirebaseOptions; siteKey: string; debug: boolean } | { ok: false; reason: string };

/**
 * What a visitor is told when this build has no owner cloud configuration. Build-time variable
 * names are developer detail: they go to `console.info` (notConfiguredDetail), never into the page.
 */
export const CLOUD_NOT_SET_UP = 'Cloud AI isn’t set up for this copy of the site';

/** Developer note for a missing/invalid config: names the build-time variables only, never values. */
export function logNotConfigured(page: string, detail: string): void {
  console.info(`[Square Deal ${page}] ${CLOUD_NOT_SET_UP}: ${detail}. Set VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY at build time (see docs).`);
}

const ALLOWED_KEYS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'] as const;

/** Pure: validate env. Never echoes values (they are public, but logs stay clean anyway). */
export function parseStudioEnv(env: StudioEnv): ParsedConfig {
  const missing: string[] = [];
  if (!env.VITE_FIREBASE_CONFIG) missing.push('VITE_FIREBASE_CONFIG');
  if (!env.VITE_APPCHECK_SITE_KEY) missing.push('VITE_APPCHECK_SITE_KEY');
  if (missing.length > 0) return { ok: false, reason: `missing ${missing.join(' and ')}` };
  let raw: unknown;
  try { raw = JSON.parse(env.VITE_FIREBASE_CONFIG ?? ''); } catch { return { ok: false, reason: 'VITE_FIREBASE_CONFIG is not valid JSON' }; }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'VITE_FIREBASE_CONFIG must be a JSON object' };
  const rec = raw as Record<string, unknown>;
  const options: Record<string, string> = {};
  for (const k of ALLOWED_KEYS) {
    const v = rec[k];
    if (typeof v !== 'string' || v.length === 0) continue;
    // Printable ASCII only: a pasted invisible or non-Latin-1 character (seen on the owner's Windows
    // build) otherwise surfaces much later as "Failed to execute 'append' on 'Headers'" inside the SDK.
    // Names the field, never the value.
    if (v.length > 200 || !/^[\x21-\x7E]+$/.test(v)) return { ok: false, reason: `VITE_FIREBASE_CONFIG field ${k} has unexpected characters (printable ASCII only; re-type it)` };
    options[k] = v;
  }
  for (const k of ['apiKey', 'projectId', 'appId'] as const) if (!options[k]) return { ok: false, reason: `VITE_FIREBASE_CONFIG lacks ${k}` };
  const siteKey = env.VITE_APPCHECK_SITE_KEY ?? '';
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(siteKey)) return { ok: false, reason: 'VITE_APPCHECK_SITE_KEY has an unexpected format' };
  // Debug provider ONLY on the dev server and only when explicitly requested. Never a hard-coded token.
  return { ok: true, options, siteKey, debug: env.DEV && env.VITE_APPCHECK_DEBUG === 'true' };
}

/**
 * initializeApp under a page-specific name, then App Check with the reCAPTCHA Enterprise provider.
 * Makes no model call. Throws on SDK init failure (the caller maps it to an honest error state).
 */
export function initPublicAppWithAppCheck(cfg: Extract<ParsedConfig, { ok: true }>, appName: string): FirebaseApp {
  const app = initializeApp(cfg.options, { name: appName, automaticDataCollectionEnabled: false });
  // `import.meta.env.DEV` is a build-time constant: production bundles drop this line entirely.
  if (import.meta.env.DEV && cfg.debug) (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(cfg.siteKey), isTokenAutoRefreshEnabled: true });
  return app;
}
