/**
 * Must be the first import of every extension page.
 *
 * 1. Zod jitless: otherwise Zod probes `Function("")`, which our CSP blocks and logs.
 * 2. Egress hardening for channels the CSP does NOT govern (verified by independent review,
 *    26 Nov): top-level/new-window navigation (window.open, chrome.tabs.create/update, anchor
 *    clicks) and WebRTC (STUN/ICE over UDP). Square Deal's private pages never need any of them,
 *    so they are disabled here as defence in depth against our own bugs or a compromised
 *    dependency. `location.*` assignment cannot be intercepted at runtime; it is lint-banned and
 *    bundle-scanned instead (see privacy-threat-model.md T13).
 * 3. F39: blocked network attempts on THIS page feed the privacy meter (see below).
 */
import { config } from 'zod';
config({ jitless: true });

declare const __SD_DISABLE_HARDENING__: boolean; // true ONLY in the control build (harness sensitivity)

/**
 * F39 blocked-attempt log. Installed here (the first import) so an attempt before the panel's log
 * exists is not lost; buffered until main.tsx subscribes. Content-free by construction: an event is
 * a fixed channel name and a time. It NEVER holds blockedURI, sample, sourceFile, a link target or
 * any other field that can carry a URL or page text.
 */
export type EgressBlockedEvent = { type: 'egress_blocked'; channel: string; at: number };
/** Fixed channel names for attempts the runtime hardening refuses (no URL, no target). */
export type HardeningChannel = 'window.open' | 'link' | 'chrome.tabs.create' | 'chrome.tabs.update' | 'chrome.tabs.duplicate' | 'chrome.windows.create' | 'webrtc';
/**
 * CSP directives whose violation means a NETWORK fetch was refused (the fetch directives present in
 * apps/extension/csp.mjs, plus default-src as their fallback). Every other directive (script-src,
 * style-src, require-trusted-types-for, …) is a code/style policy, not egress, and is not counted.
 */
export const NETWORK_DIRECTIVES: ReadonlySet<string> = new Set(['connect-src', 'img-src', 'font-src', 'media-src', 'frame-src', 'form-action', 'manifest-src', 'worker-src', 'default-src']);

/** The directive if the event is a trusted violation of a network directive; otherwise null (not counted). */
export function violationChannel(e: Event): string | null {
  if (!e.isTrusted) return null; // a page script can dispatch synthetic violations; only the browser's count
  const d = (e as Partial<SecurityPolicyViolationEvent>).effectiveDirective;
  return typeof d === 'string' && NETWORK_DIRECTIVES.has(d) ? d : null;
}

const EARLY_MAX = 200;
const early: EgressBlockedEvent[] = [];
let egressSink: ((e: EgressBlockedEvent) => void) | null = null;
const now = (): number => (typeof performance !== 'undefined' ? Math.round(performance.now()) : 0);
function record(channel: string): void {
  const ev: EgressBlockedEvent = { type: 'egress_blocked', channel, at: now() };
  if (egressSink) egressSink(ev); else if (early.length < EARLY_MAX) early.push(ev);
}
/** Route blocked attempts (including any buffered since boot) to `push`. One subscriber per page. */
export function onEgressBlocked(push: (e: EgressBlockedEvent) => void): void {
  egressSink = push;
  for (const ev of early.splice(0)) push(ev);
}
if (typeof document !== 'undefined') {
  document.addEventListener('securitypolicyviolation', (e) => { const c = violationChannel(e); if (c !== null) record(c); });
}

function refuse(name: string, channel: HardeningChannel): never {
  record(channel);
  throw new DOMException(`${name} is disabled in Square Deal private pages`, 'SecurityError');
}

function harden(): void {
const g = globalThis as Record<string, unknown>;
// A constructor that refuses (and is counted) rather than `undefined`, so a use is an observable attempt.
const noRtc = function RTCPeerConnection(): never { return refuse('RTCPeerConnection', 'webrtc'); };
if ('RTCPeerConnection' in g) Object.defineProperty(globalThis, 'RTCPeerConnection', { value: noRtc, configurable: false, writable: false });
if ('webkitRTCPeerConnection' in g) Object.defineProperty(globalThis, 'webkitRTCPeerConnection', { value: noRtc, configurable: false, writable: false });
for (const k of ['RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription']) {
  if (k in g) Object.defineProperty(globalThis, k, { value: undefined, configurable: false, writable: false });
}
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'open', { value: () => refuse('window.open', 'window.open'), configurable: false, writable: false });
  // Any click/auxclick/keyboard activation on a link to a non-extension URL is cancelled.
  // Single exception: a local file download — an anchor with a non-empty `download` attribute
  // whose href is a blob: URL minted by THIS origin (e.g. the calendar reminder). Such a blob is
  // in-memory data of this page; no foreign-origin blob, no navigation, nothing else.
  const own = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('') : 'chrome-extension://';
  const ownBlob = location.origin && location.origin !== 'null' ? `blob:${location.origin}/` : null;
  const isOwnBlobDownload = (a: HTMLAnchorElement | HTMLAreaElement): boolean =>
    ownBlob !== null && (a.getAttribute('download') ?? '').trim() !== '' && a.href.startsWith(ownBlob);
  const guard = (e: Event): void => {
    const a = (e.target as Element | null)?.closest?.('a[href], area[href]') as HTMLAnchorElement | HTMLAreaElement | null;
    if (a && !a.href.startsWith(own) && !isOwnBlobDownload(a)) { e.preventDefault(); e.stopImmediatePropagation(); record('link'); }
  };
  for (const t of ['click', 'auxclick']) document.addEventListener(t, guard, true);
}
if (typeof chrome !== 'undefined' && chrome.tabs) {
  for (const m of ['create', 'update', 'duplicate'] as const) {
    try { Object.defineProperty(chrome.tabs, m, { value: () => { record(`chrome.tabs.${m}`); return Promise.reject(new DOMException(`chrome.tabs.${m} is disabled`, 'SecurityError')); }, configurable: false, writable: false }); } catch { /* if non-configurable, lint + bundle scan remain */ }
  }
}
if (typeof chrome !== 'undefined' && chrome.windows) {
  try { Object.defineProperty(chrome.windows, 'create', { value: () => { record('chrome.windows.create'); return Promise.reject(new DOMException('chrome.windows.create is disabled', 'SecurityError')); }, configurable: false, writable: false }); } catch { /* see above */ }
}
}
if (!__SD_DISABLE_HARDENING__) harden();
