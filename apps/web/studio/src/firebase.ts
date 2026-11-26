/**
 * Firebase init for the PUBLIC policy studio only (never the extension). Order (ADR-0005/015):
 * initializeApp → initializeAppCheck(ReCaptchaEnterpriseProvider) → PublicCloudModel (which
 * calls getAI with limited-use App Check tokens lazily, at the first request).
 * Config comes ONLY from build-time env:
 *   VITE_FIREBASE_CONFIG   = JSON web config ({apiKey, projectId, appId, ...}) — public, not a secret
 *   VITE_APPCHECK_SITE_KEY = reCAPTCHA Enterprise site key — public
 *   VITE_APPCHECK_DEBUG    = 'true' (dev server only) → the SDK prints a debug token to register
 * Missing config → an honest "not configured" state; nothing is faked.
 */
import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { PublicCloudModel } from '@sd/ai-cloud';
import { CLOUD_MODEL_ID } from './deps.js';

export type StudioEnv = {
  DEV: boolean;
  VITE_FIREBASE_CONFIG?: string | undefined;
  VITE_APPCHECK_SITE_KEY?: string | undefined;
  VITE_APPCHECK_DEBUG?: string | undefined;
};

export type ParsedConfig = { ok: true; options: FirebaseOptions; siteKey: string; debug: boolean } | { ok: false; reason: string };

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
    if (typeof v === 'string' && v.length > 0 && v.length <= 200) options[k] = v;
  }
  for (const k of ['apiKey', 'projectId', 'appId'] as const) if (!options[k]) return { ok: false, reason: `VITE_FIREBASE_CONFIG lacks ${k}` };
  const siteKey = env.VITE_APPCHECK_SITE_KEY ?? '';
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(siteKey)) return { ok: false, reason: 'VITE_APPCHECK_SITE_KEY has an unexpected format' };
  // Debug provider ONLY on the dev server and only when explicitly requested. Never a hard-coded token.
  return { ok: true, options, siteKey, debug: env.DEV && env.VITE_APPCHECK_DEBUG === 'true' };
}

export type CloudStatus =
  | { state: 'not_configured'; reason: string }
  | { state: 'error'; reason: string }
  | { state: 'ready'; model: PublicCloudModel; modelId: string; projectId: string; appCheck: 'recaptcha-enterprise' | 'debug-token' };

let cached: { app: FirebaseApp; status: CloudStatus } | null = null;

export function initCloud(env: StudioEnv): CloudStatus {
  if (cached) return cached.status;
  const cfg = parseStudioEnv(env);
  if (!cfg.ok) return { state: 'not_configured', reason: cfg.reason };
  try {
    const app = initializeApp(cfg.options, { name: 'policy-studio', automaticDataCollectionEnabled: false });
    // `import.meta.env.DEV` is a build-time constant: production bundles drop this line entirely.
    if (import.meta.env.DEV && cfg.debug) (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(cfg.siteKey), isTokenAutoRefreshEnabled: true });
    const model = new PublicCloudModel({ app, model: CLOUD_MODEL_ID });
    const status: CloudStatus = { state: 'ready', model, modelId: CLOUD_MODEL_ID, projectId: cfg.options.projectId ?? '', appCheck: cfg.debug ? 'debug-token' : 'recaptcha-enterprise' };
    cached = { app, status };
    return status;
  } catch (e) {
    return { state: 'error', reason: e instanceof Error ? e.name : 'init_failed' };
  }
}
