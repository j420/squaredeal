/**
 * F19 × F08 (WP2): which revision notices the panel controller should see.
 *
 * The content script reports `pageLeftRevision(lastCaptured)` on pagehide. F19 requires a check
 * that is IN FLIGHT when the page goes away to be discarded (it is forwarded, and the controller
 * marks the run interrupted). A FINISHED result is kept: F08's Evidence Hunter relies on the user
 * opening another page of the site in the same tab while the checkout result stays usable
 * (controller.applySelection: "another address → combined … only while the checkout result is not
 * STALE"). Every other notice (a real content change) is always forwarded.
 * Pure; unit-tested in apps/extension/test/page-left-filter.test.ts.
 */
import type { PanelState } from './controller.js';
import { pageLeftRevision } from '../content/page-left.js';

export function forwardRevisionNotice(revision: string, acceptedRevision: string | null, phase: PanelState['phase']): boolean {
  const pageLeft = acceptedRevision !== null && revision === pageLeftRevision(acceptedRevision);
  if (!pageLeft) return true;
  return phase === 'capturing' || phase === 'extracting';
}
