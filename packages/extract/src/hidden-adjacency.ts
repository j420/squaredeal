/**
 * Possibly-hidden text next to cited text (ADR-0010, addendum to the ADR-006 visibility verdict).
 *
 * Suspicious text is never a premise (checkCite). But dropping it must never make an outcome MORE
 * definite: "then $119.88 per year" + an imperceptible "for the first year only." must not be read
 * as an unqualified annual renewal, when the same qualifier in visible text makes the price unknown.
 *
 * A visible snippet is SHADOWED when a suspicious snippet that carries a letter or digit is
 *  - in the same rendered text block (capture `block`, present only on blocks that mix both), or
 *  - a whole possibly-hidden block (no `block` linkage) that is its immediate neighbour in document
 *    order (the previous or next snippet, skipping hidden runs that belong to another mixed block).
 * Hidden text inside a mixed block qualifies that block only; a wholly hidden block may qualify the
 * text on either side of it.
 * Every offer fact whose evidence refs touch a shadowed snippet is downgraded: observed / derived /
 * not_applicable / alternatives → unknown; conflict and unknown stay as they are. Nothing is dropped
 * silently: the downgraded fact keeps its field name in `missing` and says why, and the compiler
 * reports `hidden_text_next_to_cited_text` in `unsupported`. Pure; no DOM, IO or model.
 */
import { HIDDEN_NEXT_TO_CITED_REASON, type CaptureResult, type EvidenceRef, type Fact, type Offer, type OfferAddOn, type OfferOption } from '@sd/domain';

export { HIDDEN_NEXT_TO_CITED_REASON };
export const HIDDEN_NEXT_TO_CITED = 'hidden_text_next_to_cited_text';

/** Symbol-only runs (icons, separators, a lone "*") cannot carry a qualifier on their own. */
const CARRIES_WORDS = /[\p{L}\p{N}]/u;

/** Evidence ids of visible snippets that have possibly-hidden text in their block or next to them. */
export function shadowedEvidence(capture: Pick<CaptureResult, 'snippets'>): ReadonlySet<string> {
  const seen = new Set<string>();
  // Symbol-only suspicious runs are transparent: left out entirely, so one placed between cited text
  // and a worded hidden run cannot hide that run from the neighbour check (monotonicity).
  const snippets = capture.snippets.filter((s) => (seen.has(s.evidenceId) ? false : (seen.add(s.evidenceId), true)))
    .filter((s) => s.visibility === 'visible' || CARRIES_WORDS.test(s.text))
    .sort((a, b) => a.order - b.order || (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0));
  const hidden = (s: (typeof snippets)[number] | undefined): boolean => s !== undefined && s.visibility !== 'visible';
  // Mixed blocks only (defensive: a `block` with no visible text in it links nothing).
  const visibleBlocks = new Set(snippets.filter((s) => !hidden(s) && s.block !== undefined).map((s) => s.block));
  const hiddenBlocks = new Set(snippets.filter((s) => hidden(s) && s.block !== undefined && visibleBlocks.has(s.block)).map((s) => s.block));
  // Neighbour chain: visible text and wholly hidden blocks. A hidden run linked to a mixed block is
  // transparent here (it qualifies its own block only), so inserting one never removes a neighbour.
  const chain = snippets.filter((s) => !(hidden(s) && hiddenBlocks.has(s.block)));
  const out = new Set<string>();
  chain.forEach((s, i) => {
    if (s.visibility !== 'visible') return;
    if (hidden(chain[i - 1]) || hidden(chain[i + 1]) || (s.block !== undefined && hiddenBlocks.has(s.block))) out.add(s.evidenceId);
  });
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
