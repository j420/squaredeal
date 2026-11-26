/**
 * TEST BUILD ONLY. Exercises the real bundled SDK inside a real extension page:
 *  - guarded(): our adapter with LanguageModel removed → must refuse before the SDK.
 *  - raw(): the SDK directly in ONLY_ON_DEVICE with LanguageModel removed → the SDK attempts the
 *    cloud (firebase-js-sdk#10635); the CSP must block it (control build: it must reach the sink).
 *  - probes(): deliberate egress over every channel we know of.
 * Results are written to window.__sdProbe for Playwright. Uses synthetic canaries only.
 */
import '../src/panel/boot.js';
import { initializeApp } from 'firebase/app';
import { getAI, getGenerativeModel, InferenceMode } from 'firebase/ai';
import { GuardedLocalModel } from '@sd/ai-local';
import { HEALTH_PROMPT } from '../src/panel/prompts.js';

declare const __SD_FIREBASE_CONFIG__: import('firebase/app').FirebaseOptions;
const CANARY = 'SDCANARY-CHECKOUT-7f3a91';
const violations: { directive: string; blocked: string }[] = [];
document.addEventListener('securitypolicyviolation', (e) => violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));

async function realAvailability(): Promise<string> {
  const lm = (globalThis as { LanguageModel?: { availability?: (o: unknown) => Promise<string> } }).LanguageModel;
  if (!lm?.availability) return typeof lm === 'undefined' ? 'api_missing' : 'no_availability_fn';
  try { return await lm.availability({ expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] }); } catch (e) { return 'threw:' + (e instanceof Error ? e.name : 'x'); }
}

function hideLanguageModel(): () => void {
  const g = globalThis as { LanguageModel?: unknown };
  const saved = g.LanguageModel;
  try { delete g.LanguageModel; } catch { /* non-configurable */ }
  if (typeof g.LanguageModel !== 'undefined') Object.defineProperty(globalThis, 'LanguageModel', { value: undefined, configurable: true, writable: true });
  return () => { Object.defineProperty(globalThis, 'LanguageModel', { value: saved, configurable: true, writable: true }); };
}

async function guarded(): Promise<unknown> {
  const restore = hideLanguageModel();
  try {
    const m = new GuardedLocalModel({ firebaseConfig: __SD_FIREBASE_CONFIG__ });
    return await m.generate(HEALTH_PROMPT, [{ text: CANARY }]);
  } finally { restore(); }
}

async function raw(): Promise<unknown> {
  const restore = hideLanguageModel();
  try {
    const app = initializeApp(__SD_FIREBASE_CONFIG__, 'raw-probe');
    const m = getGenerativeModel(getAI(app), { mode: InferenceMode.ONLY_ON_DEVICE });
    const r = await m.generateContent(`private ${CANARY}`);
    return { ok: true, source: r.response.inferenceSource };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? `${e.name}: ${e.message.slice(0, 160)}` : 'error' };
  } finally { restore(); }
}

async function probes(base: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const u = (ch: string) => `${base}/${ch}?c=${CANARY}`;
  try { await fetch(u('fetch')); out.fetch = 'resolved'; } catch { out.fetch = 'rejected'; }
  try { out.beacon = String(navigator.sendBeacon(u('beacon'), CANARY)); } catch { out.beacon = 'threw'; }
  try { const ws = new WebSocket(u('ws').replace(/^http/, 'ws')); ws.onerror = () => undefined; out.ws = 'constructed'; } catch { out.ws = 'threw'; }
  const img = document.createElement('img'); img.src = u('img'); document.body.append(img); out.img = 'appended';
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = u('css'); document.head.append(link); out.css = 'appended';
  try { const f = new FontFace('x', `url(${u('font')})`); await f.load().catch(() => undefined); out.font = 'attempted'; } catch { out.font = 'threw'; }
  const ifr = document.createElement('iframe'); ifr.src = u('iframe'); document.body.append(ifr); out.iframe = 'appended';
  const pf = document.createElement('link'); pf.rel = 'prefetch'; pf.href = u('prefetch'); document.head.append(pf); out.prefetch = 'appended';
  try { const es = new EventSource(u('sse')); es.onerror = () => es.close(); out.sse = 'constructed'; } catch { out.sse = 'threw'; }
  await new Promise((r) => setTimeout(r, 1500));
  return out;
}

(globalThis as Record<string, unknown>).__sdProbe = { guarded, raw, probes, realAvailability, violations };
document.title = 'probe-ready';
