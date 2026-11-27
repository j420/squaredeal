/**
 * F19 × F08 (WP2, WP8b): what the panel does with each revision notice.
 *
 * The content script reports `pageLeftRevision(lastCaptured)` on pagehide. F19 requires a check
 * that is IN FLIGHT when the page goes away to be discarded (it is forwarded, and the controller
 * marks the run interrupted). A FINISHED result is kept: F08's Evidence Hunter relies on the user
 * opening another page of the site in the same tab while the checkout result stays usable
 * (controller.applySelection: "another address → combined … only while the checkout result is not
 * STALE"). Kept is not the same as current: the result is then marked UNOBSERVED (WP8b, ADR-0012),
 * so the panel says it is no longer being watched instead of leaving it silently "current".
 * Every other notice (a real content change, an address change) is always forwarded.
 * Pure; unit-tested in apps/extension/test/page-left-filter.test.ts.
 */
import type { PanelState } from './controller.js';
import { pageLeftRevision } from '../content/page-left.js';

export type RevisionNoticeAction = 'forward' | 'mark_unobserved' | 'drop';

export function revisionNoticeAction(revision: string, acceptedRevision: string | null, phase: PanelState['phase']): RevisionNoticeAction {
  const pageLeft = acceptedRevision !== null && revision === pageLeftRevision(acceptedRevision);
  if (!pageLeft) return 'forward';
  if (phase === 'capturing' || phase === 'extracting') return 'forward';
  if (phase === 'ready' || phase === 'stale') return 'mark_unobserved';
  return 'drop';
}

export function forwardRevisionNotice(revision: string, acceptedRevision: string | null, phase: PanelState['phase']): boolean {
  return revisionNoticeAction(revision, acceptedRevision, phase) === 'forward';
}
