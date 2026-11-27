/**
 * Possibly-hidden text next to cited text (ADR-0010, addendum to the ADR-006 visibility verdict).
 *
 * Suspicious text is never a premise (checkCite). But dropping it must never make an outcome MORE
 * definite: "then $119.88 per year" + an imperceptible "for the first year only." must not be read
 * as an unqualified annual renewal, when the same qualifier in visible text makes the price unknown.
 *
 * A visible snippet is SHADOWED when it carries capture `block` (its rendered block mixes visible and
 * possibly-hidden text) or `nearHidden` (one of its visible runs has a possibly-hidden letter-bearing
 * run as its nearest letter-bearing neighbour in the page's document-order run sequence). Both are
 * set by the capture BEFORE the bounded selection, so a lone flag counts even when the caps dropped
 * the hidden partner. A capture that carries run data (`coverage.possiblyHiddenRuns`) is trusted
 * as is: no snippet-level guessing is added on top.
 *
 * FALLBACK, only for captures without run data (older captures, synthetic fixtures): a snippet-level
 * neighbour check over the captured snippets in order, with letter-free text, policy-link duplicates
 * and hidden runs of a worded mixed block transparent; the edge of a worded mixed block; and long
 * same-role chunk runs treated as one block.
 * Every offer fact whose evidence refs touch a shadowed snippet is downgraded: observed / derived /
 * not_applicable / alternatives → unknown; conflict and unknown stay as they are. Nothing is dropped
 * silently: the downgraded fact keeps its field name in `missing` and says why, and the compiler
 * reports `hidden_text_next_to_cited_text` in `unsupported`. Pure; no DOM, IO or model.
 */
import { HIDDEN_NEXT_TO_CITED_REASON, MAX_SNIPPET_CHARS, type CaptureResult, type EvidenceRef, type Fact, type Offer, type OfferAddOn, type OfferOption } from '@sd/domain';

export { HIDDEN_NEXT_TO_CITED_REASON };
export const HIDDEN_NEXT_TO_CITED = 'hidden_text_next_to_cited_text';

/** Letter-free runs (digits, icons, separators, footnote marks ¹ † *) cannot carry a qualifier on their own. */
const CARRIES_WORDS = /\p{L}/u;

/** Evidence ids of visible snippets that have possibly-hidden text in their block or next to them. */
export function shadowedEvidence(capture: Pick<CaptureResult, 'snippets'> & { readonly coverage?: { readonly possiblyHiddenRuns?: number | undefined } }): ReadonlySet<string> {
  if (capture.coverage?.possiblyHiddenRuns !== undefined) {
    // Run data present: the capture's flags are authoritative.
    const out = new Set<string>();
    for (const s of capture.snippets) if (s.visibility === 'visible' && (s.block !== undefined || s.nearHidden === true)) out.add(s.evidenceId);
    return out;
  }
  return fallbackShadowed(capture.snippets);
}

/** Snippet-level fallback for captures WITHOUT run data. */
function fallbackShadowed(all: CaptureResult['snippets']): ReadonlySet<string> {
  const seen = new Set<string>();
  const snippets = all.filter((s) => (seen.has(s.evidenceId) ? false : (seen.add(s.evidenceId), true)))
    .sort((a, b) => a.order - b.order || (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0));
  type Sn = (typeof snippets)[number];
  const hidden = (s: Sn | undefined): boolean => s !== undefined && s.visibility !== 'visible';
  const worded = (s: Sn): boolean => CARRIES_WORDS.test(s.text) && s.role !== 'policy_link';
  // Mixed blocks (capture `block`) whose VISIBLE part carries a letter or digit. Only their hidden runs
  // are transparent: a mixed block whose visible part is only '.', '*' … counts as wholly hidden.
  const wordedMix = new Set<number>();
  for (const s of snippets) if (s.block !== undefined && !hidden(s) && CARRIES_WORDS.test(s.text)) wordedMix.add(s.block);
  const inWordedMix = (s: Sn): boolean => hidden(s) && s.block !== undefined && wordedMix.has(s.block);
  // Neighbour chain: worded visible text and wholly hidden blocks. Transparent (left out), so inserting
  // one never removes a neighbour: symbol-only text (hidden or visible), policy-link duplicates, and
  // hidden runs of a worded mixed block (they qualify their own block only).
  const chain = snippets.filter((s) => worded(s) && !inWordedMix(s));
  const out = new Set<string>();
  // The capture's own linkage is authoritative even when the bounded selection dropped the hidden
  // partner: a visible snippet carrying `block` (its block mixes hidden text) or `nearHidden`.
  for (const s of snippets) if (!hidden(s) && (s.block !== undefined || s.nearHidden === true)) out.add(s.evidenceId);
  chain.forEach((s, i) => {
    if (!hidden(s) && (hidden(chain[i - 1]) || hidden(chain[i + 1]))) out.add(s.evidenceId);
  });
  // A hidden run at the edge of a worded mixed block (its first or last worded snippet) also shadows the
  // nearest worded visible snippet OUTSIDE that block, in that direction.
  const members = new Map<number, number[]>();
  snippets.forEach((s, i) => { if (s.block !== undefined && worded(s)) members.set(s.block, [...(members.get(s.block) ?? []), i]); });
  const edgeOut = (from: number, step: 1 | -1, block: number): void => {
    for (let j = from; j >= 0 && j < snippets.length; j += step) {
      const o = snippets[j] as Sn;
      if (o.block === block || hidden(o) || !worded(o)) continue;
      out.add(o.evidenceId); return;
    }
  };
  for (const [block, idx] of members) {
    if (!wordedMix.has(block)) continue;
    const first = idx[0] as number; const last = idx[idx.length - 1] as number;
    if (hidden(snippets[first])) edgeOut(first - 1, -1, block);
    if (hidden(snippets[last])) edgeOut(last + 1, 1, block);
  }
  // One rendered block longer than MAX_SNIPPET_CHARS is split into consecutive visible snippets of one
  // role, each but the last at least half the limit long. Without capture flags (fallback), a shadow
  // on one such chunk reaches every visible snippet of that run, so a price in an earlier chunk is not
  // left definite. Hidden snippets are left out first, so adding hidden text never splits a run; two
  // long paragraphs of one role in a row are treated as one block (fail-closed).
  const vis = snippets.filter((s) => !hidden(s));
  const continues = (a: Sn, b: Sn | undefined): boolean => b !== undefined && a.role === b.role && a.role !== 'policy_link'
    && a.text.length >= Math.floor(MAX_SNIPPET_CHARS / 2) - 1;
  for (let i = 0; i < vis.length;) {
    let j = i; while (continues(vis[j] as Sn, vis[j + 1])) j += 1;
    const run = vis.slice(i, j + 1);
    if (run.length > 1 && run.some((s) => out.has(s.evidenceId))) for (const s of run) out.add(s.evidenceId);
    i = j + 1;
  }
  return out;
}

function refsTouch(refs: readonly EvidenceRef[], shadowed: ReadonlySet<string>): boolean {
  return refs.some((r) => shadowed.has(r.evidenceId));
}

/** One fact, downgraded to unknown when a definite state rests on shadowed evidence. */
export function degradeFact<T>(f: Fact<T>, missing: string, shadowed: ReadonlySet<string>): Fact<T> {
  switch (f.kind) {
    case 'observed': case 'derived': case 'not_applicable':
      return refsTouch(f.refs, shadowed) ? { kind: 'unknown', missing: missing.slice(0, 64), reason: HIDDEN_NEXT_TO_CITED_REASON } : f;
    case 'alternatives':
      return f.candidates.some((c) => refsTouch(c.refs, shadowed)) ? { kind: 'unknown', missing: missing.slice(0, 64), reason: HIDDEN_NEXT_TO_CITED_REASON } : f;
    case 'conflict': case 'unknown':
      return f; // already not definite; a conflict keeps its refs on both sides
  }
}

/** Every fact of the offer, downgraded where needed. `changed` = at least one fact was downgraded. */
export function degradeShadowedFacts(offer: Offer, shadowed: ReadonlySet<string>): { offer: Offer; changed: boolean } {
  if (shadowed.size === 0) return { offer, changed: false };
  let changed = false;
  const d = <T>(f: Fact<T>, missing: string): Fact<T> => { const g = degradeFact(f, missing, shadowed); if (g !== f) changed = true; return g; };
  const options: OfferOption[] = offer.options.map((o) => ({
    ...o,
    quantity: d(o.quantity, 'quantity'), dueNow: d(o.dueNow, 'dueNow'), fixedCharges: d(o.fixedCharges, 'fixedCharges'),
    recurring: d(o.recurring, 'recurring'), extraFees: d(o.extraFees, 'extraFees'),
    minimumTermPeriods: d(o.minimumTermPeriods, 'minimumTermPeriods'), exitFee: d(o.exitFee, 'exitFee'),
  }));
  const addOns: OfferAddOn[] = offer.addOns.map((a) => ({ ...a, amount: d(a.amount, `addon:${a.id}.amount`), optional: d(a.optional, `addon:${a.id}.optional`) }));
  const c = offer.cancellation;
  const cancellation = {
    effectiveOn: d(c.effectiveOn, 'cancellation.effectiveOn'), processing: d(c.processing, 'cancellation.processing'),
    cutoff: d(c.cutoff, 'cancellation.cutoff'), inclusivity: d(c.inclusivity, 'cancellation.inclusivity'), accessEnd: d(c.accessEnd, 'cancellation.accessEnd'),
  };
  const scope = offer.scope.zone ? { ...offer.scope, zone: d(offer.scope.zone, 'scope.zone') } : offer.scope;
  return { offer: { ...offer, options, addOns, cancellation, scope }, changed };
}
