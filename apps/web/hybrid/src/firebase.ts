/**
 * Firebase init for the D1 hybrid fixture route: the same env parsing and the same
 * initializeApp → App Check (reCAPTCHA Enterprise) order as the policy studio (apps/web/shared),
 * then HybridFixtureModel (PREFER_ON_DEVICE / ONLY_IN_CLOUD on build-time-allowlisted fixtures).
 * Missing owner config → "not configured": no Firebase app, no App Check, no model, no request.
 */
import { CLOUD_MODEL_ID, HybridFixtureModel } from '@sd/ai-cloud';
import { CLOUD_NOT_SET_UP, initPublicAppWithAppCheck, logNotConfigured, parseStudioEnv, type StudioEnv } from '../../shared/firebase-public.js';
import { HYBRID_FIXTURE_ALLOWLIST } from './allowlist.js';

export type HybridStatus =
  | { state: 'not_configured'; reason: string }
  | { state: 'error'; reason: string }
  | { state: 'ready'; model: HybridFixtureModel; modelId: string; appCheck: 'recaptcha-enterprise' | 'debug-token' };

let cached: HybridStatus | null = null;

export function initHybrid(env: StudioEnv): HybridStatus {
  if (cached) return cached;
  const cfg = parseStudioEnv(env);
  // The page says only that cloud AI is not set up; the variable names go to the developer console.
  if (!cfg.ok) { logNotConfigured('hybrid', cfg.reason); return { state: 'not_configured', reason: CLOUD_NOT_SET_UP }; }
  try {
    const app = initPublicAppWithAppCheck(cfg, 'hybrid-fixture-route');
    // The adapter receives only the payload digests; it re-checks every input before the SDK.
    const allowlist = Object.fromEntries(Object.entries(HYBRID_FIXTURE_ALLOWLIST).map(([id, e]) => [id, e.payload]));
    const model = new HybridFixtureModel({ app, model: CLOUD_MODEL_ID, allowlist });
    cached = { state: 'ready', model, modelId: CLOUD_MODEL_ID, appCheck: cfg.debug ? 'debug-token' : 'recaptcha-enterprise' };
    return cached;
  } catch (e) {
    return { state: 'error', reason: e instanceof Error ? e.name : 'init_failed' };
  }
}
