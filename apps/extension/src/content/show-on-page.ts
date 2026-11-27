/**
 * F25 "Show on page" (content half). Panel → content `sd.showOnPage` (ShowOnPageRequestSchema,
 * strict) → reply `{ status }` (ShowOnPageResultSchema). Read-only and fail closed:
 *
 *  0. Top frame only (no reply from any other frame).
 *  1. One fresh snapshot with the SAME function and options as capture (collect.ts). Its revision
 *     must equal the request's, else `page_changed` and nothing else happens.
 *  2. The quote must occur exactly once, with the same token boundaries, inside the visible text of
 *     the snippet saved under `evidenceId` in that snapshot (the shared bounded matcher, not a plain
 *     substring test), else `not_found`.
 *  3. The quote is matched against the text nodes that same walk read as 'visible' (collect.ts
 *     visibility rules; suspicious, hidden, excluded or unread text never counts) with the shared
 *     matcher (quote-match.ts, the reviewed web-preview logic). 0 matches → `not_found`, more than
 *     one → `ambiguous`: nothing is selected or scrolled.
 *  4. The matched Range must not cover any non-whitespace text the snapshot did not read as visible
 *     (e.g. contenteditable or hidden text between the matched characters), else `not_found`.
 *  5. If the user's focus is in an editable field (input, textarea, contenteditable, designMode),
 *     `focus_in_field`: the caret is never taken away from the user.
 *  6. Otherwise the document Selection is set to that range and its element is scrolled to the
 *     centre. That is the ONLY effect: no CSS, no insertCSS, no DOM write (no wrapper, attribute,
 *     class or tabindex), no focus change, no event listener, no event dispatch. Selection and
 *     scrolling do not mutate the DOM (asserted by a MutationObserver in
 *     tests/e2e/panel-show-on-page.spec.ts). The Range is remembered (own-selection.ts) so F08 never
 *     reads it back as the user's own selection.
 *
 * The page CAN observe the resulting selectionchange and scroll (docs/privacy-threat-model.md).
 * The reply carries a status only: never page text, never browser error text.
 * Every DOM call goes through a prototype method or getter captured at load (ADR-006).
 */
import { ShowOnPageResultSchema, type ShowOnPageRequest, type ShowOnPageResult, type ShowOnPageStatus } from '@sd/domain';
import { snapshot, type SnapshotOptions } from './collect.js';
import { matchQuote, type TextRun } from './quote-match.js';
import { closest, inputType, isContentEditable, nodeType, parentElement, tagName, textData } from './dom.js';
import { rememberShownRange } from './own-selection.js';
import { lazyGetter } from './lazy.js';

const docCreateRange = Document.prototype.createRange;
const docGetSelection = Document.prototype.getSelection;
const docCreateTreeWalker = Document.prototype.createTreeWalker;
const rangeSetStart = Range.prototype.setStart;
const rangeSetEnd = Range.prototype.setEnd;
const rangeIntersects = Range.prototype.intersectsNode;
const twNextNode = TreeWalker.prototype.nextNode;
// Resolved lazily (lazy.ts): a renamed accessor can never stop content.js from loading.
const docActiveElement = lazyGetter<Document, Element | null>(() => globalThis.Document?.prototype, 'activeElement');
const docDesignMode = lazyGetter<Document, string>(() => globalThis.Document?.prototype, 'designMode');
const rangeCommon = lazyGetter<Range, Node>(() => globalThis.Range?.prototype, 'commonAncestorContainer');
// F25's single selection/scroll site (the only use in src/content; the built content.js is checked
// for exactly one reference each in tests/security/content-egress.spec.ts).
// eslint-disable-next-line no-restricted-properties -- F25 single audited selection site (read-only page effect)
const selRemoveAllRanges = Selection.prototype.removeAllRanges;
// eslint-disable-next-line no-restricted-properties -- F25 single audited selection site (read-only page effect)
const selAddRange = Selection.prototype.addRange;
// eslint-disable-next-line no-restricted-properties -- F25 single audited scroll site (read-only page effect)
const elScrollIntoView = Element.prototype.scrollIntoView;

const reply = (status: ShowOnPageStatus): ShowOnPageResult => ShowOnPageResultSchema.parse({ status });
const BLANK = /^[\s\p{Cf}]*$/u;
/** Input types whose caret/typing a selection change would disturb. */
const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'hidden', 'range', 'color', 'file']);

/** The user is typing somewhere: an editable field (or a designMode page) has focus. Unreadable → true (refuse). */
function focusInField(doc: Document): boolean {
  try { return focusInFieldUnsafe(doc); } catch { return true; }
}
function focusInFieldUnsafe(doc: Document): boolean {
  if (docDesignMode(doc).toLowerCase() === 'on') return true;
  const a = docActiveElement(doc);
  if (!a) return false;
  const tag = tagName(a).toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') return !NON_TEXT_INPUTS.has(inputType(a as HTMLInputElement).toLowerCase());
  return a instanceof HTMLElement && (isContentEditable(a) || closest(a, '[contenteditable]:not([contenteditable="false" i])') !== null);
}

/** Every non-blank text node the Range touches was read as visible text by the snapshot. */
function coversOnlyRead(doc: Document, range: Range, read: ReadonlySet<Node>): boolean {
  const common = rangeCommon(range);
  if (nodeType(common) === Node.TEXT_NODE) return read.has(common);
  const w = docCreateTreeWalker.call(doc, common, NodeFilter.SHOW_TEXT);
  for (let n = twNextNode.call(w); n; n = twNextNode.call(w)) {
    if (!rangeIntersects.call(range, n) || read.has(n) || BLANK.test(textData(n as Text))) continue;
    return false;
  }
  return true;
}

/**
 * null = this frame must not answer (not the top frame). Any failure (e.g. an accessor this browser
 * does not have) replies not_found: nothing is claimed, and no selection is made after the failure.
 */
export function showOnPage(doc: Document, req: ShowOnPageRequest, opts: SnapshotOptions): ShowOnPageResult | null {
  if (globalThis.top !== globalThis.self) return null;
  try { return showUnsafe(doc, req, opts); } catch { return reply('not_found'); }
}

function showUnsafe(doc: Document, req: ShowOnPageRequest, opts: SnapshotOptions): ShowOnPageResult {
  const runs: TextRun<Text>[] = [];
  let lastBlock: unknown = null;
  const snap = snapshot(doc, opts, (node, block) => {
    // A whitespace-only node keeps the current block: it only separates words (never matched).
    if (block !== undefined) lastBlock = block;
    runs.push({ node, text: textData(node), block: lastBlock });
  });
  if (snap.revision !== req.revision) return reply('page_changed');
  const saved = snap.snippets.find((s) => s.evidenceId === req.evidenceId);
  // Bounded, unique match inside the saved snippet itself (review B1: "1 years." is not in "11 years.").
  if (!saved || saved.visibility !== 'visible' || matchQuote([{ node: 0, text: saved.text, block: 0 }], req.quote).kind !== 'unique') return reply('not_found');
  const found = matchQuote(runs, req.quote);
  if (found.kind !== 'unique') return reply(found.kind);
  const range = docCreateRange.call(doc);
  rangeSetStart.call(range, found.start.node, found.start.offset);
  rangeSetEnd.call(range, found.end.node, found.end.offset + 1);
  if (!coversOnlyRead(doc, range, new Set<Node>(runs.map((r) => r.node)))) return reply('not_found');
  const sel = docGetSelection.call(doc);
  const el = parentElement(found.start.node);
  if (!sel || !el) return reply('not_found');
  if (focusInField(doc)) return reply('focus_in_field');
  selRemoveAllRanges.call(sel);
  selAddRange.call(sel, range);
  rememberShownRange(range);
  elScrollIntoView.call(el, { block: 'center', inline: 'nearest' });
  return reply('shown');
}
