/** F19 (WP2): the revisions the content script reports when the captured document goes away or its address changes. */
import { sha256Hex } from './digest.js';

/**
 * F19: the revision reported when the captured document goes away. Keyed to the revision it
 * replaces and domain-separated from snapshot revisions (those hash canonical JSON, which starts
 * with "{"), so it can never equal a capture's revision and never matches a later document's
 * capture: a late notice from the old page can only make the panel re-check, never vouch for it.
 */
export function pageLeftRevision(lastRevision: string): string {
  return `sha256:${sha256Hex(`sd.pageLeft\0${lastRevision}`)}`;
}

/**
 * F19 (WP8b, ADR-0012): the revision reported when the captured document's address (path or
 * query; never the fragment) changes without a semantic change to its visible text — an SPA
 * `history.pushState`/`replaceState`, or back/forward inside the same document. Domain-separated
 * from snapshot and page-left revisions, keyed to the last captured revision and a per-document
 * counter (never the URL itself, so nothing about the new address is sent), so every address
 * change yields a fresh value that can never equal a capture's revision: the panel marks the
 * shown result STALE and the user has to check again.
 */
export function urlChangedRevision(lastRevision: string, change: number): string {
  if (!Number.isSafeInteger(change) || change < 1) throw new RangeError('change must be a positive integer');
  return `sha256:${sha256Hex(`sd.urlChanged\0${lastRevision}\0${change}`)}`;
}
