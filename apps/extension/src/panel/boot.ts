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
 */
import { config } from 'zod';
config({ jitless: true });

declare const __SD_DISABLE_HARDENING__: boolean; // true ONLY in the control build (harness sensitivity)

function refuse(name: string): never { throw new DOMException(`${name} is disabled in Square Deal private pages`, 'SecurityError'); }

function harden(): void {
const g = globalThis as Record<string, unknown>;
for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription']) {
  if (k in g) Object.defineProperty(globalThis, k, { value: undefined, configurable: false, writable: false });
}
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'open', { value: () => refuse('window.open'), configurable: false, writable: false });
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
    if (a && !a.href.startsWith(own) && !isOwnBlobDownload(a)) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  for (const t of ['click', 'auxclick']) document.addEventListener(t, guard, true);
}
if (typeof chrome !== 'undefined' && chrome.tabs) {
  for (const m of ['create', 'update', 'duplicate'] as const) {
    try { Object.defineProperty(chrome.tabs, m, { value: () => Promise.reject(new DOMException(`chrome.tabs.${m} is disabled`, 'SecurityError')), configurable: false, writable: false }); } catch { /* if non-configurable, lint + bundle scan remain */ }
  }
}
if (typeof chrome !== 'undefined' && chrome.windows) {
  try { Object.defineProperty(chrome.windows, 'create', { value: () => Promise.reject(new DOMException('chrome.windows.create is disabled', 'SecurityError')), configurable: false, writable: false }); } catch { /* see above */ }
}
}
if (!__SD_DISABLE_HARDENING__) harden();
