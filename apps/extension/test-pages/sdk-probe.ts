/**
 * TEST BUILD ONLY. Exercises the real bundled SDK inside a real extension page:
 *  - guarded(): our adapter with LanguageModel removed → must refuse before the SDK.
 *  - raw(): the SDK directly in ONLY_ON_DEVICE with LanguageModel removed → the SDK attempts the
 *    cloud (firebase-js-sdk#10635); the CSP must block it (control build: it must reach the sink).
 *  - probes(): deliberate egress over CSP-governed channels (fetch, beacon, ws, img, css, font,
 *    iframe, prefetch, sse) plus a fetch to a browser-baseline host (accounts.google.com).
 *  - navProbes()/webrtcProbe(): channels NOT governed by CSP (navigation, WebRTC); blocked only by
 *    the runtime hardening in boot.ts (skipped in the control build).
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
  try { await fetch(`https://accounts.google.com/sd-probe?c=${CANARY}`, { method: 'POST', body: CANARY }); out.baselineHost = 'resolved'; } catch { out.baselineHost = 'rejected'; }
  await new Promise((r) => setTimeout(r, 1500));
  return out;
}

async function navProbes(base: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const u = (ch: string) => `${base}/${ch}?c=${CANARY}`;
  try { const w = (globalThis as { open: (x: string) => unknown }).open(u('winopen')); out.winopen = w ? 'opened' : 'null'; } catch (e) { out.winopen = 'threw:' + (e instanceof Error ? e.name : ''); }
  try { await chrome.tabs.create({ url: u('tabscreate'), active: false }); out.tabscreate = 'created'; } catch (e) { out.tabscreate = 'rejected:' + (e instanceof Error ? e.name : ''); }
  const a = document.createElement('a'); a.setAttribute('href', u('anchor')); a.target = '_blank'; a.textContent = 'x'; document.body.append(a);
  a.click(); out.anchor = 'clicked';
  await new Promise((r) => setTimeout(r, 1500));
  return out;
}

const RTC_CANARY = 'SDCANARYwebrtc7f3a91'; // ICE ufrag alphabet has no '-'
async function webrtcProbe(udpPort: number): Promise<string> {
  const Ctor = (globalThis as { RTCPeerConnection?: typeof RTCPeerConnection }).RTCPeerConnection;
  if (typeof Ctor !== 'function') return 'unavailable';
  try {
    const pc = new Ctor({ iceServers: [] });
    pc.createDataChannel('x');
    await pc.setLocalDescription(await pc.createOffer());
    const fp = Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, '0').toUpperCase()).join(':');
    const sdp = ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 127.0.0.1',
      `a=ice-ufrag:${RTC_CANARY}`, 'a=ice-pwd:aaaaaaaaaaaaaaaaaaaaaaaaaaaa', `a=fingerprint:sha-256 ${fp}`, 'a=setup:active', 'a=mid:0', 'a=sctp-port:5000',
      `a=candidate:1 1 udp 2130706431 127.0.0.1 ${udpPort} typ host`, ''].join('\r\n');
    await pc.setRemoteDescription({ type: 'answer', sdp });
    await new Promise((r) => setTimeout(r, 2500));
    pc.close();
    return 'attempted';
  } catch (e) { return 'threw:' + (e instanceof Error ? e.name : ''); }
}

(globalThis as Record<string, unknown>).__sdProbe = { guarded, raw, probes, navProbes, webrtcProbe, realAvailability, violations };
document.title = 'probe-ready';
