/**
 * Capture port for the hosted web preview (IMPLEMENTATION_PLAN §7.2(c)).
 *
 * Uses the extension content script's OWN snapshot function (apps/extension/src/content/collect.ts),
 * imported rather than copied, so the preview reads the page exactly as the extension would and
 * picks up every capture fix. Differences from the extension, all deliberate:
 *  - Same document: the fictional store and this panel share one page. Everything that is not the
 *    store's checkout (the store's demo controls, this preview's panel and its top strip) carries
 *    `[data-sd-demo-controls]`, and this page's own origin is passed as the demo-store origin, so
 *    `snapshot()` skips those subtrees. What remains is the store region.
 *  - Revision changes: a MutationObserver on the document, filtered to mutations inside the store
 *    root and outside excluded subtrees, debounced, then a fresh snapshot revision is compared
 *    (same semantic revision as the extension's content script).
 *  - Time: the store's demo clock (URL fragment `t=`) is "now", so page dates and engine dates agree.
 *
 * No network, no storage, no messaging: everything stays in this document's memory.
 */
import type { CaptureResult, Instant } from '@sd/domain';
import { CaptureResultSchema } from '@sd/domain';
import { DEMO_CONTROLS_ATTR, snapshot } from '../../../extension/src/content/collect.js';
import type { CapturePort } from '../../../extension/src/panel/controller.js';
import { parseHash } from '../../store/src/state.js';

/** Attribute that marks preview chrome (panel, top strip) as outside the captured store region. */
export const EXCLUDED_ATTR = DEMO_CONTROLS_ATTR;
export const STORE_ROOT_ID = 'pv-store-root';
const DEBOUNCE_MS = 250;

/** Fixed copy (never browser error text). */
export const CAPTURE_FAILED = 'the preview could not read the fictional store on this page';

function ownOrigin(doc: Document): string {
  try { return new URL(doc.URL).origin; } catch { return 'null'; }
}

/** The store's demo clock (minute precision, UTC), as an engine Instant. */
export function demoClockInstant(doc: Document = document, nowMs: number = Date.now()): Instant {
  const ms = parseHash(new URL(doc.URL).hash, nowMs).clockMs;
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

function requestId(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return `req_${[...a].map((b) => (b % 36).toString(36)).join('')}`;
}

function isExcluded(node: Node): boolean {
  const el = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  return el !== null && el.closest(`[${EXCLUDED_ATTR}]`) !== null;
}

export function previewCapturePort(doc: Document = document, clock: () => Instant = () => demoClockInstant(doc)): CapturePort {
  const opts = { demoStoreOrigins: [ownOrigin(doc)] };
  let lastRevision: string | null = null;
  return {
    async capture(): Promise<CaptureResult> {
      const snap = snapshot(doc, opts);
      const result: CaptureResult = {
        type: 'sd.captureResult', requestId: requestId(), sanitizedUrl: snap.sanitizedUrl, revision: snap.revision,
        capturedAt: clock(), language: snap.language, title: snap.title, snippets: snap.snippets, controls: snap.controls,
        coverage: snap.coverage,
      };
      const checked = CaptureResultSchema.safeParse(result);
      if (!checked.success) throw new Error(CAPTURE_FAILED); // fail closed, as the extension does
      lastRevision = checked.data.revision;
      return checked.data;
    },
    onRevisionChanged(cb: (revision: string) => void): () => void {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const recheck = (): void => {
        timer = null;
        if (lastRevision === null) return; // nothing checked yet
        const rev = snapshot(doc, opts).revision;
        if (rev === lastRevision) return;
        lastRevision = rev;
        cb(rev);
      };
      const schedule = (): void => { if (timer) clearTimeout(timer); timer = setTimeout(recheck, DEBOUNCE_MS); };
      const inStore = (n: Node): boolean => {
        const root = doc.getElementById(STORE_ROOT_ID);
        return root !== null && root.contains(n) && !isExcluded(n);
      };
      const observer = new MutationObserver((records) => { if (records.some((r) => inStore(r.target))) schedule(); });
      observer.observe(doc.documentElement, { subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'inert', 'open', 'checked', 'selected', 'disabled', 'lang'] });
      // Checkbox/radio/select state is a property change that MutationObserver cannot see.
      const onChange = (e: Event): void => { if (e.target instanceof Node && inStore(e.target)) schedule(); };
      doc.addEventListener('change', onChange, true);
      return () => { observer.disconnect(); doc.removeEventListener('change', onChange, true); if (timer) clearTimeout(timer); };
    },
  };
}
