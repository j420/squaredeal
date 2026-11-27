/**
 * F25 "Show on page" (content half). Panel → content `sd.showOnPage` (ShowOnPageRequestSchema,
 * strict) → reply `{ status }` (ShowOnPageResultSchema). Read-only and fail closed:
 *
 *  1. One fresh snapshot with the SAME function and options as capture (collect.ts). Its revision
 *     must equal the request's, else `page_changed` and nothing else happens.
 *  2. The quote must be inside the visible text of the snippet saved under `evidenceId` in that
 *     snapshot, else `not_found`.
 *  3. The quote is matched against the text nodes that same walk read as 'visible' (collect.ts
 *     visibility rules; suspicious, hidden, excluded or unread text never counts) with the shared
 *     matcher (quote-match.ts, the reviewed web-preview logic). 0 matches → `not_found`, more than
 *     one → `ambiguous`: nothing is selected or scrolled.
 *  4. Exactly one → the document Selection is set to that range and its element is scrolled to the
 *     centre. That is the ONLY effect: no CSS, no insertCSS, no DOM write (no wrapper, attribute,
 *     class or tabindex), no focus change, no event listener, no event dispatch. Selection and
 *     scrolling do not mutate the DOM (asserted by a MutationObserver in
 *     tests/e2e/panel-show-on-page.spec.ts).
 *
 * The reply carries a status only: never page text, never browser error text.
 * Every DOM call goes through a prototype method captured at load (ADR-006 clobbering safety).
 */
import { ShowOnPageResultSchema, type ShowOnPageRequest, type ShowOnPageResult, type ShowOnPageStatus } from '@sd/domain';
import { snapshot, type SnapshotOptions } from './collect.js';
import { matchQuote, quoteNeedle, type TextRun } from './quote-match.js';
import { parentElement, textData } from './dom.js';

const docCreateRange = Document.prototype.createRange;
const docGetSelection = Document.prototype.getSelection;
const rangeSetStart = Range.prototype.setStart;
const rangeSetEnd = Range.prototype.setEnd;
// F25's single selection/scroll site (the only use in src/content; the built content.js is checked
// for exactly one reference each in tests/security/content-egress.spec.ts).
// eslint-disable-next-line no-restricted-properties -- F25 single audited selection site (read-only page effect)
const selRemoveAllRanges = Selection.prototype.removeAllRanges;
// eslint-disable-next-line no-restricted-properties -- F25 single audited selection site (read-only page effect)
const selAddRange = Selection.prototype.addRange;
// eslint-disable-next-line no-restricted-properties -- F25 single audited scroll site (read-only page effect)
const elScrollIntoView = Element.prototype.scrollIntoView;

const reply = (status: ShowOnPageStatus): ShowOnPageResult => ShowOnPageResultSchema.parse({ status });

export function showOnPage(doc: Document, req: ShowOnPageRequest, opts: SnapshotOptions): ShowOnPageResult {
  const runs: TextRun<Text>[] = [];
  let lastBlock: unknown = null;
  const snap = snapshot(doc, opts, (node, block) => {
    // A whitespace-only node keeps the current block: it only separates words (never matched).
    if (block !== undefined) lastBlock = block;
    runs.push({ node, text: textData(node), block: lastBlock });
  });
  if (snap.revision !== req.revision) return reply('page_changed');
  const saved = snap.snippets.find((s) => s.evidenceId === req.evidenceId);
  const needle = quoteNeedle(req.quote);
  if (!saved || saved.visibility !== 'visible' || needle.length === 0 || !quoteNeedle(saved.text).includes(needle)) return reply('not_found');
  const found = matchQuote(runs, req.quote);
  if (found.kind !== 'unique') return reply(found.kind);
  const range = docCreateRange.call(doc);
  rangeSetStart.call(range, found.start.node, found.start.offset);
  rangeSetEnd.call(range, found.end.node, found.end.offset + 1);
  const sel = docGetSelection.call(doc);
  const el = parentElement(found.start.node);
  if (!sel || !el) return reply('not_found');
  selRemoveAllRanges.call(sel);
  selAddRange.call(sel, range);
  elScrollIntoView.call(el, { block: 'center', inline: 'nearest' });
  return reply('shown');
}
