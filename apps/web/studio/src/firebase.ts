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
import type { FirebaseApp } from 'firebase/app';
import { PublicCloudModel } from '@sd/ai-cloud';
import { CLOUD_MODEL_ID } from './deps.js';
import { CLOUD_NOT_SET_UP, initPublicAppWithAppCheck, logNotConfigured, parseStudioEnv, type StudioEnv } from '../../shared/firebase-public.js';

// Env parsing and the App Check init are shared with the D1 hybrid fixture route (apps/web/shared).
export { parseStudioEnv, type ParsedConfig, type StudioEnv } from '../../shared/firebase-public.js';

export type CloudStatus =
  | { state: 'not_configured'; reason: string }
  | { state: 'error'; reason: string }
  | { state: 'ready'; model: PublicCloudModel; modelId: string; projectId: string; appCheck: 'recaptcha-enterprise' | 'debug-token' };

let cached: { app: FirebaseApp; status: CloudStatus } | null = null;

export function initCloud(env: StudioEnv): CloudStatus {
  if (cached) return cached.status;
  const cfg = parseStudioEnv(env);
  // The page says only that cloud AI is not set up; the variable names go to the developer console.
  if (!cfg.ok) { logNotConfigured('studio', cfg.reason); return { state: 'not_configured', reason: CLOUD_NOT_SET_UP }; }
  try {
    const app = initPublicAppWithAppCheck(cfg, 'policy-studio');
    const model = new PublicCloudModel({ app, model: CLOUD_MODEL_ID });
    const status: CloudStatus = { state: 'ready', model, modelId: CLOUD_MODEL_ID, projectId: cfg.options.projectId ?? '', appCheck: cfg.debug ? 'debug-token' : 'recaptcha-enterprise' };
    cached = { app, status };
    return status;
  } catch (e) {
    return { state: 'error', reason: e instanceof Error ? e.name : 'init_failed' };
  }
}
