/**
 * F32 "Untick add-on (preview)" — pure panel-side model. No DOM, no chrome.*, no network.
 *
 *  planDisarm(capture)   decides what the panel may offer for a capture:
 *     - not a build-time demo-store page (origin + /store/ path) → guidance only;
 *     - demo store → at most ONE candidate: a reported checkbox that is checked, enabled, has a
 *       visible label with exactly one USD amount, is classified 'optional' by the SAME shared
 *       rules the content script enforces (@sd/domain classifyOptional), and a page with exactly
 *       one visible "Due today" total. Modeled new total in exact integer cents.
 *  verifyObserved(...)   compares the content script's fresh capture with the modeled total to the
 *                        cent, the observed control value, other controls, and every other page
 *                        text: only the add-on's own line items and the total may change.
 *
 * The panel is advisory; the content script decides (content/action-guard.ts).
 */
import {
  classifyOptional, formatMoney, isDemoStorePage, minorOf, money, parseAmountEnUS, unconsumedLines, type LineKind,
  type CaptureResult, type DisarmOp, type DisarmRefusal, type DisarmResult, type Money,
} from '@sd/domain';

const AMOUNT_RE = /(?:US\$|\$|USD\s?)\d[\d,]*(?:\.\d+)?/g;
const TOTAL_LABEL_RE = /^(due today|total due today|amount due today|total due|you pay today|pay today|today's total|total today)\b/i;
const AMOUNT_ONLY_RE = /^\s*(US\$|\$|USD\s?)\d[\d,]*(\.\d+)?\s*$/;
/** A whole-snippet total: exactly "<total label>[:] <amount>", nothing else (e.g. "Due today: $4.99"). */
const TOTAL_EXACT_RE = /^(due today|total due today|amount due today|total due|you pay today|pay today|today's total|total today)\s*:?\s*(US\$|\$|USD\s?)\d[\d,]*(\.\d+)?$/i;
const maskAmounts = (t: string): string => t.replace(AMOUNT_RE, '\u00A4');

/** Exactly one USD amount in `text`, else null. */
export function singleAmount(text: string): Money | null {
  const hits = text.match(AMOUNT_RE) ?? [];
  if (hits.length !== 1 || !hits[0]) return null;
  return parseAmountEnUS(hits[0], 'USD');
}

/** The page's one visible "due today" total, from a single snippet or a label + amount pair. */
export function dueTodayTotal(c: CaptureResult): { amount: Money; evidenceIds: string[] } | null {
  const vis = c.snippets.filter((s) => s.visibility === 'visible').sort((a, b) => a.order - b.order);
  const found: { amount: Money; evidenceIds: string[] }[] = [];
  vis.forEach((s, i) => {
    if (!TOTAL_LABEL_RE.test(s.text)) return;
    const own = singleAmount(s.text);
    if (own) {
      // Only an exact "<label> <amount>" line is a total; "Due today $5.00 — order placed" is not.
      if (TOTAL_EXACT_RE.test(s.text.trim())) found.push({ amount: own, evidenceIds: [s.evidenceId] });
      else found.push({ amount: own, evidenceIds: [] }); // counts as a (disqualifying) competing total
      return;
    }
    if ((s.text.match(AMOUNT_RE) ?? []).length > 0) return; // several amounts: ambiguous
    const next = vis[i + 1];
    if (next && next.order === s.order + 1 && AMOUNT_ONLY_RE.test(next.text)) {
      const a = singleAmount(next.text);
      if (a) found.push({ amount: a, evidenceIds: [s.evidenceId, next.evidenceId] });
    }
  });
  const one = found.length === 1 ? found[0] ?? null : null;
  return one && one.evidenceIds.length > 0 ? one : null;
}

export type DisarmCandidate = {
  controlId: string; revision: string; label: string; amount: Money; totalBefore: Money; totalAfter: Money;
};
export type DisarmPlan =
  | { kind: 'none' }
  | { kind: 'guidance'; labels: string[] }
  | { kind: 'unsupported'; reason: 'several_addons' | 'no_total' | 'no_amount' | 'page_incomplete' }
  | { kind: 'candidate'; candidate: DisarmCandidate };

/** Shared wording verdict for one control in a capture (preview approximation of the content check). */
export function wordingFor(c: CaptureResult, controlId: string): ReturnType<typeof classifyOptional> {
  const ctl = c.controls.find((x) => x.controlId === controlId);
  const label = ctl ? c.snippets.find((s) => s.evidenceId === ctl.labelEvidenceId) : undefined;
  if (!ctl || !label || label.visibility !== 'visible') return 'unknown';
  const mine = c.snippets.filter((s) => s.visibility === 'visible' && s.controlId === controlId && s.evidenceId !== label.evidenceId);
  const next = mine.find((s) => s.order === label.order + 1);
  return classifyOptional({
    label: label.text, description: next ? [next.text] : [],
    attributed: mine.filter((s) => s !== next).map((s) => s.text),
  });
}

function checkedOptionalBoxes(c: CaptureResult): { controlId: string; label: string }[] {
  const byId = new Map(c.snippets.map((s) => [s.evidenceId, s]));
  const out: { controlId: string; label: string }[] = [];
  for (const ctl of c.controls) {
    if (ctl.kind !== 'checkbox' || ctl.state !== 'checked' || ctl.disabled) continue;
    const label = byId.get(ctl.labelEvidenceId);
    if (!label || label.visibility !== 'visible') continue;
    if (wordingFor(c, ctl.controlId) !== 'optional') continue;
    out.push({ controlId: ctl.controlId, label: label.text });
  }
  return out;
}

/** Square Deal cannot see the whole page: truncated, shadow-DOM text skipped, or cross-origin frames. */
export function captureIncomplete(c: CaptureResult): boolean {
  return c.coverage.truncated || (c.coverage.shadowRootsSkipped ?? 0) > 0 || c.coverage.crossOriginFrames > 0;
}

/**
 * `rawUrl`: the tab's RAW URL (not the capture's sanitized, percent-decoded path). The page is a
 * demo store page only if BOTH the raw URL and the capture's URL say so (same rule as content.js).
 */
export function planDisarm(c: CaptureResult, demoOrigins: readonly string[], rawUrl: string | null = null): DisarmPlan {
  const boxes = checkedOptionalBoxes(c);
  if (boxes.length === 0) return { kind: 'none' };
  const demo = rawUrl !== null && isDemoStorePage(rawUrl, demoOrigins) && isDemoStorePage(c.sanitizedUrl, demoOrigins);
  if (!demo) return { kind: 'guidance', labels: boxes.map((b) => b.label) };
  if (captureIncomplete(c)) return { kind: 'unsupported', reason: 'page_incomplete' };
  if (boxes.length !== 1 || !boxes[0]) return { kind: 'unsupported', reason: 'several_addons' };
  const box = boxes[0];
  const amount = singleAmount(box.label);
  if (!amount) return { kind: 'unsupported', reason: 'no_amount' };
  const total = dueTodayTotal(c);
  if (!total) return { kind: 'unsupported', reason: 'no_total' };
  const after = minorOf(total.amount) - minorOf(amount);
  if (after < 0n) return { kind: 'unsupported', reason: 'no_total' };
  return {
    kind: 'candidate',
    candidate: { controlId: box.controlId, revision: c.revision, label: box.label, amount, totalBefore: total.amount, totalAfter: money('USD', after) },
  };
}

/** Modeled totals for an op on a candidate (retick is the exact inverse of untick). */
export function modeled(c: DisarmCandidate, op: DisarmOp): { from: Money; to: Money } {
  return op === 'untick' ? { from: c.totalBefore, to: c.totalAfter } : { from: c.totalAfter, to: c.totalBefore };
}

export type MismatchWhy = 'value_unchanged' | 'total_differs' | 'total_unreadable' | 'other_controls_changed' | 'page_changed_more' | 'control_lost' | 'page_unverifiable' | 'not_restored';
export type Verification =
  | { kind: 'verified'; observedTotal: Money; afterControlId: string; after: CaptureResult; afterLabel: string }
  | { kind: 'mismatch'; observedTotal: Money | null; why: MismatchWhy;
      /** Square Deal's change did take effect (the box now has the target value): Undo is offered. */
      changed: boolean; afterControlId: string | null; after: CaptureResult;
      /** For 'page_changed_more': up to 3 of the unexpected page texts (page text stays in the panel). */
      unexpected: string[];
      /** The control's own label, description or attributed text is different after the change (never offer Undo then). */
      labelChanged: boolean };

const multiset = (xs: string[]): Map<string, number> => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return m; };
function minus(a: Map<string, number>, b: Map<string, number>): string[] {
  const out: string[] = [];
  for (const [k, n] of a) for (let i = (b.get(k) ?? 0); i < n; i++) out.push(k);
  return out;
}
const wordsOf = (t: string): string[] => t.toLowerCase().replace(AMOUNT_RE, ' ').replace(/\b(today|now|due|each|per|month|year|monthly|yearly)\b/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Page texts that changed between `before` and `after` other than the total's own snippets and
 * the add-on's own line items (a text that is part of the add-on label, e.g. "Priority Support",
 * or the add-on amount alone, e.g. "$4.99 today"). Untick may only REMOVE such line items,
 * retick may only ADD them. Anything else (an "Order placed" message, a hint turning into
 * "required", a changed label) is an unexpected change.
 */
export function unexpectedTextChanges(c: DisarmCandidate, op: DisarmOp, before: CaptureResult, after: CaptureResult): string[] {
  const key = (s: CaptureResult['snippets'][number]): string => `${s.visibility}\u0000${s.text}`;
  const totalOf = (x: CaptureResult) => {
    const t = dueTodayTotal(x);
    const ids = new Set(t?.evidenceIds ?? []);
    return { ids, masked: x.snippets.filter((s) => ids.has(s.evidenceId)).sort((p, q) => p.order - q.order).map((s) => maskAmounts(s.text)).join('\u0001') };
  };
  const tB = totalOf(before), tA = totalOf(after);
  // The total's snippets are excluded only if, with the amount masked, they read exactly the same.
  const sameTotalShape = tB.ids.size > 0 && tB.masked === tA.masked;
  const tb = sameTotalShape ? tB.ids : new Set<string>(), ta = sameTotalShape ? tA.ids : new Set<string>();
  const b = multiset(before.snippets.filter((s) => !tb.has(s.evidenceId)).map(key));
  const a = multiset(after.snippets.filter((s) => !ta.has(s.evidenceId)).map(key));
  const removed = minus(b, a), added = minus(a, b);
  const labelWords = new Set(wordsOf(c.label));
  /** "<name>[:|—|-] [<add-on amount>] [today|due today|now]" → the name part, or null if not that shape. */
  const parseLine = (text: string): { name: string[]; amount: boolean } | null => {
    const amt = singleAmount(text);
    if (amt === null) return (text.match(AMOUNT_RE) ?? []).length > 0 ? null : { name: wordsOf(text), amount: false };
    if (amt.minor !== c.amount.minor) return null;
    const m = /^(.*?)\s*(?:US\$|\$|USD\s?)\d[\d,]*(?:\.\d+)?(?:\s+(?:today|due today|now))?$/i.exec(text.trim());
    return m ? { name: wordsOf((m[1] ?? '').replace(/\s*[:\u2014\u2013-]\s*$/, '')), amount: true } : null;
  };
  const isNameLine = (text: string): boolean => {
    const l = parseLine(text);
    return l !== null && l.name.length > 0 && l.name.every((w) => labelWords.has(w)); // e.g. "Priority Support"
  };
  // Things that APPEARED on an untick (or vanished on a retick) are always unexpected.
  const wrongWay = op === 'untick' ? added : removed;
  if (wrongWay.length > 0) return wrongWay.map((k) => k.split('\u0000')[1] ?? '');
  // R8: what went away must be exactly ONE contiguous add-on block, matched occurrence by occurrence.
  const seqOf = (x: CaptureResult, skip: Set<string>): string[] =>
    [...x.snippets].filter((sn) => !skip.has(sn.evidenceId)).sort((p, q) => p.order - q.order).map(key);
  const longer = op === 'untick' ? seqOf(before, tb) : seqOf(after, ta);
  const shorter = op === 'untick' ? seqOf(after, ta) : seqOf(before, tb);
  const kind = (k: string): LineKind => {
    const [vis, text = ''] = k.split('\u0000');
    if (vis !== 'visible') return 'other';
    const l = parseLine(text);
    if (l === null) return 'other';
    if (l.name.length > 0) return isNameLine(text) ? 'name' : 'other';
    return l.amount ? 'amount' : 'filler';
  };
  return unconsumedLines(longer, shorter, kind).map((k) => k.split('\u0000')[1] ?? '');
}

/**
 * Exact-cents comparison of what the page shows AFTER the change with the modeled total.
 * `originRevision` (retick/Undo only): the semantic revision of the page as Square Deal FIRST read
 * it, captured before the untick preview. An Undo is "Verified" only if the page is back to exactly
 * that revision; anything else is 'not_restored' (the box may be ticked, but the page is not as read).
 */
export function verifyObserved(c: DisarmCandidate, op: DisarmOp, r: Extract<DisarmResult, { status: 'performed' }>, before: CaptureResult, originRevision: string | null = null): Verification {
  const observed = dueTodayTotal(r.after)?.amount ?? null;
  const want = op === 'untick' ? 'unchecked' : 'checked';
  const afterCtl = r.afterControlId ? r.after.controls.find((x) => x.controlId === r.afterControlId) : undefined;
  const changed = r.observedState === want && afterCtl?.state === want;
  const labelOf = (x: CaptureResult, id: string | null): string | null => {
    const ctl = id ? x.controls.find((k) => k.controlId === id) : undefined;
    return ctl ? x.snippets.find((s) => s.evidenceId === ctl.labelEvidenceId)?.text ?? null : null;
  };
  const beforeLabel = labelOf(before, c.controlId) ?? c.label;
  const afterLabel = labelOf(r.after, r.afterControlId);
  // Everything captured ABOUT the control (attributed snippets incl. its description), before vs after.
  const ctxOf = (x: CaptureResult, id: string | null): string =>
    JSON.stringify(id ? x.snippets.filter((s) => s.controlId === id).map((s) => `${s.visibility}:${s.text}`).sort() : []);
  const contextChanged = ctxOf(before, c.controlId) !== ctxOf(r.after, r.afterControlId);
  // R4-1: styling text on the box's own row/label/description counts as part of its wording.
  const labelChanged = (afterLabel !== null && afterLabel !== beforeLabel) || contextChanged || r.rowPresentationChanged;
  const mismatch = (why: MismatchWhy, unexpected: string[] = []): Verification => ({
    kind: 'mismatch', observedTotal: observed, why, changed, afterControlId: r.afterControlId, after: r.after,
    unexpected: unexpected.slice(0, 3).map((t) => t.slice(0, 120)), labelChanged: labelChanged || (afterLabel === null && changed),
  });
  // What Square Deal cannot see, it cannot verify.
  if (captureIncomplete(before) || captureIncomplete(r.after)) return mismatch('page_unverifiable');
  // R6: parts of the page the capture does not read changed during the change.
  if (r.hiddenAreasChanged) return mismatch('page_changed_more', ['(parts of the page Square Deal’s capture doesn’t read changed)']);
  // Side effects first (so the copy never claims "nothing else" when something else changed).
  if (r.otherControlsChanged) return mismatch('other_controls_changed');
  const extra = unexpectedTextChanges(c, op, before, r.after);
  if (extra.length > 0) return mismatch('page_changed_more', extra);
  if (r.outsideAttributesChanged) return mismatch('page_changed_more', ['(the page changed attributes or styling text on the page)']);
  if (!r.afterControlId || !afterCtl) return mismatch(r.observedState === want ? 'control_lost' : 'value_unchanged');
  // The box's own label or description is not what the user approved: never "Verified" (R3-2).
  if (labelChanged) return mismatch('page_changed_more', [`(the box’s own label or description changed${afterLabel && afterLabel !== beforeLabel ? `: “${afterLabel}”` : ''})`]);
  if (!changed) return mismatch('value_unchanged');
  if (!observed) return mismatch('total_unreadable');
  const target = modeled(c, op).to;
  if (observed.currency !== target.currency || observed.minor !== target.minor) return mismatch('total_differs');
  if (op === 'retick' && (originRevision === null || r.after.revision !== originRevision)) return mismatch('not_restored');
  return { kind: 'verified', observedTotal: observed, afterControlId: r.afterControlId, after: r.after, afterLabel: afterLabel ?? beforeLabel };
}

/** Failure copy chosen by the reason: never claims "nothing else" when something else changed. */
export function mismatchCopy(why: MismatchWhy): string {
  switch (why) {
    case 'value_unchanged': return 'Page didn’t change as expected; nothing else touched.';
    case 'page_unverifiable': return 'Square Deal can’t see this whole page (some of it is hidden from it), so it can’t confirm the result. It changed only this one box — look at the page before you continue.';
    case 'control_lost': return 'The box is no longer where Square Deal read it, so the result can’t be confirmed. Square Deal changed only that one box — look at the page.';
    case 'other_controls_changed': return 'The page changed more than expected: another option on the page changed too. Square Deal changed only this one box — look at the page before you continue.';
    case 'page_changed_more': return 'The page changed more than expected: other text on the page changed too. Square Deal changed only this one box — look at the page before you continue.';
    case 'total_differs': return 'The page total isn’t what Square Deal modeled. Square Deal changed only this one box — look at the page before you continue.';
    case 'total_unreadable': return 'Square Deal couldn’t read one clear total after the change. It changed only this one box — look at the page.';
    case 'not_restored': return 'The box is ticked again, but the page isn’t back to exactly how Square Deal first read it. Square Deal changed only this one box — look at the page before you continue.';
  }
}

export const OUTCOME_UNKNOWN_COPY = 'Square Deal may have changed the box; it couldn’t confirm the result — look at the page.';

/** Fixed copy for refusals where NOTHING was sent or the content script refused (nothing touched). */
export const REFUSAL_COPY: Readonly<Record<DisarmRefusal | 'token_unknown_or_used' | 'invalid_request' | 'no_tab' | 'stale_panel', string>> = {
  token_replayed: 'This approval was already used. Nothing was changed.',
  token_unknown_or_used: 'This approval was already used. Nothing was changed.',
  token_expired: 'This approval expired (it lasts 30 seconds). Nothing was changed.',
  invalid_request: 'Square Deal couldn’t build a valid request. Nothing was changed.',
  no_tab: 'Square Deal couldn’t reach the page it checked. Nothing was changed. Check the page again.',
  not_demo_origin: 'Square Deal only changes boxes on its fictional demo store. Nothing was changed.',
  stale_revision: 'The page changed since it was checked, so nothing was changed. Check the page again.',
  stale_panel: 'The page changed since it was checked, so nothing was changed. Check the page again.',
  not_captured: 'Square Deal hasn’t read this exact page yet. Check the page again. Nothing was changed.',
  unknown_control: 'That box isn’t on the page any more. Nothing was changed.',
  identity_mismatch: 'That box no longer looks like the one Square Deal read. Nothing was changed.',
  ambiguous_control: 'More than one box matches, so Square Deal won’t guess. Nothing was changed.',
  not_checkbox: 'Only simple checkboxes are supported. Nothing was changed.',
  not_optional: 'The page doesn’t clearly say this box is optional. Nothing was changed.',
  mandatory_control: 'This box looks required, so Square Deal won’t change it. Nothing was changed.',
  disabled: 'That box is disabled on the page. Nothing was changed.',
  unexpected_state: 'That box isn’t in the state Square Deal expected. Nothing was changed.',
  unsupported_context: 'That box sits inside a form or button Square Deal won’t touch. Nothing was changed.',
  not_undoable: 'Square Deal can only undo a box it unticked itself. Nothing was changed.',
  page_incomplete: 'Square Deal can’t read this whole page (frames, hidden or cut-off parts), so it won’t change anything. Nothing was changed.',
  unverifiable_label: 'The page adds styling text to this box that Square Deal can’t check. Nothing was changed.',
};

export const fmt = (m: Money): string => formatMoney(m);
