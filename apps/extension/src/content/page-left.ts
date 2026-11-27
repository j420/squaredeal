/** F19 (WP2): the revision the content script reports when the captured document goes away. */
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
