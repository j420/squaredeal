/**
 * ADR-0010 v3: possibly-hidden text is a PAGE-LEVEL condition. Shared by the capture (counting) and
 * extraction (downgrading) so they cannot drift.
 *
 * A possibly-hidden run (or snippet) COUNTS when, after `normaliseHiddenText`, it contains a letter or
 * a digit AND its whole normalised text is not exactly one of BENIGN_HIDDEN_PHRASES. One counted run
 * anywhere on the page makes every definite fact of that page unknown.
 *
 * The allowlist is FINITE and reviewed. It exists only because these exact phrases are standard
 * accessibility text that does not change what a price or term means:
 * - skip links;
 * - new-tab or external-link hints;
 * - menu, close and search button names;
 * - loading status;
 * - required-field markers;
 * - the selection state "selected", for example `::after { content: " (selected)" }` on the
 *   chosen option. This is a control state and names no term. The fixture store uses it.
 *
 * It is matched on the WHOLE normalised text. "opens in a new tab" passes, but "opens in a new tab
 * monthly" does not. Any change to it needs an ADR-0010 review; never add a word because a page
 * "looks benign".
 */
export const BENIGN_HIDDEN_PHRASES: readonly string[] = Object.freeze([
  'skip to main content',
  'skip to content',
  'skip navigation',
  'opens in a new tab',
  'opens in a new window',
  'external link',
  'menu',
  'close',
  'open menu',
  'close menu',
  'search',
  'loading',
  'required',
  'selected',
]);
const BENIGN = new Set(BENIGN_HIDDEN_PHRASES);

/** Lower case, whitespace collapsed, leading/trailing punctuation, symbols and brackets trimmed. */
export function normaliseHiddenText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '');
}

const WORDED = /[\p{L}\p{N}]/u;

/** True when this possibly-hidden text counts for the page-level rule (has a letter or digit, not allowlisted). */
export function countsAsHiddenText(text: string): boolean {
  const n = normaliseHiddenText(text);
  return WORDED.test(n) && !BENIGN.has(n);
}
