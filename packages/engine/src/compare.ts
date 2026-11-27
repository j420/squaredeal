/**
 * F45 Cross-Merchant Commitment Optimizer (E tier): compares user-selected offers under one
 * confirmed intent. Pure and deterministic: no catalog, no fetching, no invented prices, no
 * currency conversion. Each offer is run through the same plan query as `planExits` (F24/F13);
 * only offers sharing one comparability basis (currency, purchase instant, horizon, quantity,
 * billing structure, every amount known) are ranked, and only by the caller's selected criteria.
 * Everything else lands in `notComparable` with reasons. The ranking is an ordering under modelled
 * assumptions, never a recommendation, merchant guarantee or advice.
 *
 * Not imported from ./index.js on purpose: index.ts re-exports this module, and the boundary check
 * forbids import cycles. The plan query below is the same pipeline as `planExits`.
 */
import {
  epochSec, isDeterminate, minorOf, refsOf,
  type Currency, type Duration, type EvidenceRef, type Fact, type Instant, type Intent, type Money, type Offer, type OfferOption, type Plan,
  type DecisionState,
} from '@sd/domain';
import { corePlan, guarded, makeEnv, newBudget, prepare, type Core } from './core.js';
import { addOnField, optionField } from './fields.js';
import { baselinePlan, generateCandidates } from './plan.js';
import { EngineInputError, type EngineInput, type EngineWorld, type Limits, type PlanCandidate } from './types.js';
import { canonicalRefs, cmpBig, cmpStr, planId } from './util.js';

/** Added to the assumptions only when no offer in the compared group (same quantity and billing) states a region;
 *  an offer already set aside for another reason is not consulted, so the wording names only the compared group. */
export const REGION_NOT_CHECKED = 'None of the offers compared together states a region, so region was not checked.';

/** Most offers one comparison accepts (each runs a bounded plan query). */
export const MAX_COMPARE_OFFERS = 8;

export type CompareCriterion = 'worst_total' | 'changes';
export const DEFAULT_COMPARE_ORDER: readonly CompareCriterion[] = ['worst_total', 'changes'];

/** One user-selected offer; `optionId` defaults to the option the page showed as selected. */
export type CompareOfferInput = { offer: Offer; optionId?: string };

export type CompareInput = {
  offers: readonly CompareOfferInput[];
  intent: Intent;
  /** Common purchase instant for every offer (the horizon is the intent's). */
  now: Instant;
  /** Engine limits for each offer's plan query (clamped to the hard maxima, as everywhere). */
  limits?: Partial<Limits>;
  criteria?: {
    /** Ranking keys in priority order; the entry id is always the final tie-break. */
    order?: readonly CompareCriterion[];
    /** Pin a basis dimension the selected offers disagree on. Unpinned dimensions must agree. */
    basis?: { quantity?: number | 'not_applicable'; billing?: string; region?: string };
    /**
     * The user's own confirmation that the selected options give them the same thing (plan,
     * features, included add-ons). Never inferred from text: without it, offers from different
     * merchants, plans or add-on sets are not ranked against each other (entitlement_unconfirmed).
     */
    sameEntitlement?: boolean;
  };
};

export type NotComparableCode =
  | 'invalid_input' | 'stale' | 'unavailable' | 'currency_differs' | 'amount_unknown' | 'quantity_unknown'
  | 'unsupported_terms' | 'total_unknown' | 'coverage_incomplete' | 'quantity_differs' | 'billing_differs'
  | 'region_differs' | 'region_unknown' | 'entitlement_unconfirmed' | 'assumptions_differ';
export type NotComparableReason = { code: NotComparableCode; detail: string; fields: string[] };

type EntryBase = {
  /** `${offer.id}/${optionId}`: stable, unique per comparison. */
  entryId: string;
  offerId: string;
  offerRevision: string;
  optionId: string;
  merchantKey: string;
  optionLabel: string;
};

/** A figure and the exact evidence quotes it rests on (refs are canonical and never empty when shown). */
export type Evidenced<T> = { value: T; refs: EvidenceRef[] };

export type RankedOffer = EntryBase & {
  rank: number;
  /** Equal to the previous entry on every selected criterion (ordered by entry id only). */
  tiedWithPrevious: boolean;
  /** Worst modelled total in the horizon for the compared plan (max over its worlds). */
  worstTotal: Evidenced<Money>;
  dueNow: Evidenced<Money | null>;
  quantity: Evidenced<number | 'not_applicable'>;
  billing: Evidenced<string>;
  /** Plan whose figures are shown: the fewest-change robust plan, else the as-selected plan. */
  plan: Plan;
  planBasis: 'fewest_changes_meeting_intent' | 'as_selected';
  /** Consumer edits to reach a plan that meets the intent in the model; null = none found (see noPlanReason). */
  changes: number | null;
  /**
   * False when a cap cut the candidate plan search short: a found plan may not have the fewest
   * changes, and "none found" does not mean none exists.
   */
  searchComplete: boolean;
  /** Why `changes` is null: the complete search found none, or the search was cut short. */
  noPlanReason: 'none_meets_intent' | 'search_incomplete' | null;
  /** Evidence behind the cancellation timing when the plan includes a cancellation request. */
  changeRefs: EvidenceRef[];
  state: DecisionState;
};

export type NotComparableOffer = EntryBase & { reasons: NotComparableReason[]; state: DecisionState | null };

export type CompareBasis = {
  currency: Currency;
  purchaseAt: Instant;
  horizonEnd: Instant;
  /** null = the selected offers disagree and no basis was pinned (none ranked). */
  quantity: number | 'not_applicable' | null;
  billing: string | null;
  /** The stated region compared, 'not_stated' when no selected offer states one, null when they disagree. */
  region: string | 'not_stated' | null;
};

export type ComparisonResult = {
  basis: CompareBasis;
  order: CompareCriterion[];
  ranked: RankedOffer[];
  notComparable: NotComparableOffer[];
  assumptions: string[];
};

export const COMPARE_ASSUMPTIONS: readonly string[] = [
  'Only the offers you selected are compared; nothing is fetched and no price is filled in.',
  'Offers are ranked only against offers with the same currency, purchase instant, horizon, quantity and billing structure, and only when every amount is known.',
  'The figure ranked is the worst modelled total within the horizon for the compared plan: the plan meeting your confirmed intent with the fewest changes, otherwise the plan as selected on the page.',
  'Unknown amounts are never treated as zero; an offer with any unknown amount is listed separately and never ranked.',
  'No currency conversion is performed.',
  'Offers are ranked only within one stated region; an offer that states no region is not ranked against one that does.',
  'Offers from different merchants, plans or included add-ons are ranked only after you confirm they give you the same thing; this is never inferred from the page text.',
  'Every ranked figure rests on the same kind of plan: when the first criterion is the total, an offer with no plan meeting your requirements is not ranked against offers whose figures meet them; when changes are compared, a plan search cut short is not ranked against complete ones.',
  'Modelled outcomes are not merchant guarantees, actual charge predictions or legal advice.',
];

const known = <T>(f: Fact<T>): boolean => isDeterminate(f) || f.kind === 'not_applicable';

function durationKey(d: Duration): string {
  return `${String(d.n)} ${d.unit.replace('_', ' ')}`;
}

/** Billing structure key of an option, or null when a series is not known. */
function billingOf(o: OfferOption): Evidenced<string> | null {
  const parts: string[] = [];
  const refs: EvidenceRef[] = [];
  const fx = o.fixedCharges;
  if (isDeterminate(fx)) { if (fx.value.count > 0) parts.push(`${fx.value.count} charges every ${durationKey(fx.value.period)}`); refs.push(...fx.refs); }
  else if (fx.kind === 'not_applicable') refs.push(...fx.refs);
  else return null;
  const rec = o.recurring;
  if (isDeterminate(rec)) { parts.push(`recurring every ${durationKey(rec.value.period)}`); refs.push(...rec.refs); }
  else if (rec.kind === 'not_applicable') refs.push(...rec.refs);
  else return null;
  return { value: parts.length === 0 ? 'one-time' : parts.join(', then '), refs: canonicalRefs(refs) };
}

/** Every money amount the selected option and add-ons evidence, with its field. */
function amountsOf(offer: Offer, o: OfferOption): { field: string; m: Money }[] {
  const out: { field: string; m: Money }[] = [];
  const push = (field: string, f: Fact<unknown>, pick: (v: never) => Money | null) => {
    if (f.kind === 'observed' || f.kind === 'derived') { const m = pick(f.value as never); if (m) out.push({ field, m }); }
    else if (f.kind === 'alternatives') for (const c of f.candidates) { const m = pick(c.value as never); if (m) out.push({ field, m }); }
  };
  push(optionField(o.id, 'dueNow'), o.dueNow, (v: Money) => v);
  push(optionField(o.id, 'extraFees'), o.extraFees, (v: Money) => v);
  push(optionField(o.id, 'fixedCharges'), o.fixedCharges, (v: { amount: Money }) => v.amount);
  push(optionField(o.id, 'recurring'), o.recurring, (v: { amount: Money }) => v.amount);
  push(optionField(o.id, 'exitFee'), o.exitFee, (v: { kind: string; amount?: Money }) => (v.kind === 'fixed' && v.amount ? v.amount : null));
  for (const a of offer.addOns) push(addOnField(a.id, 'amount'), a.amount, (v: Money) => v);
  return out;
}

/** Fields whose amount (or whether it is charged) is not known for this option. */
function unknownAmountFields(offer: Offer, o: OfferOption): string[] {
  const out: string[] = [];
  if (!known(o.dueNow)) out.push(optionField(o.id, 'dueNow'));
  if (!known(o.extraFees)) out.push(optionField(o.id, 'extraFees'));
  if (!known(o.fixedCharges)) out.push(optionField(o.id, 'fixedCharges'));
  if (!known(o.recurring)) out.push(optionField(o.id, 'recurring'));
  const mt = o.minimumTermPeriods;
  const hasTerm = !(mt.kind === 'not_applicable' || (isDeterminate(mt) && mt.value === 0));
  if (!known(mt)) out.push(optionField(o.id, 'minimumTermPeriods'));
  if (hasTerm && !known(o.exitFee)) out.push(optionField(o.id, 'exitFee'));
  for (const a of offer.addOns) {
    const zeroOrAbsent = a.amount.kind === 'not_applicable' || (isDeterminate(a.amount) && minorOf(a.amount.value) === 0n);
    if (zeroOrAbsent) continue;
    const mayApply = a.initiallySelected || !isDeterminate(a.optional) || !a.optional.value;
    if (!mayApply) continue;
    if (!isDeterminate(a.optional)) out.push(addOnField(a.id, 'optional'));
    if (!known(a.amount)) out.push(addOnField(a.id, 'amount'));
  }
  return out.sort(cmpStr);
}

type Assessed =
  | { ok: true; base: EntryBase; key: { quantity: Evidenced<number | 'not_applicable'>; billing: Evidenced<string>; region: string | 'not_stated'; entitlement: string }; row: Omit<RankedOffer, keyof EntryBase | 'rank' | 'tiedWithPrevious'> }
  | { ok: false; out: NotComparableOffer };

/** Same pipeline as planExits (index.ts), on the call's own budget. */
function runPlanQuery(offer: Offer, intent: Intent, now: Instant, limits: Partial<Limits> | undefined): { state: DecisionState; core: Core | null; searchComplete: boolean } {
  const input: EngineInput = { offer, intent, now, clarify: false, ...(limits ? { limits } : {}) };
  return guarded(() => {
    const budget = newBudget(input);
    prepare(input, budget);
    const t = epochSec(now);
    const { validTo, validFrom } = offer.scope;
    if ((validTo !== undefined && epochSec(validTo) < t) || (validFrom !== undefined && epochSec(validFrom) > t)) return { state: 'STALE', core: null, searchComplete: true };
    const env = makeEnv(input, offer, budget);
    const cand = generateCandidates(env, now, false);
    const core = corePlan(env, cand.plans, baselinePlan(offer, now), cand.gaps, cand.blockedToggleGaps);
    return { state: core.state, core, searchComplete: !cand.gaps.some((g) => g.kind === 'cap') };
  });
}

function worstWorld(worlds: EngineWorld[]): EngineWorld | null {
  let worst: EngineWorld | null = null;
  for (const w of worlds) {
    if (w.total === null) return null;
    if (worst?.total && worst.total.currency !== w.total.currency) return null;
    if (worst === null || worst.total === null) { worst = w; continue; }
    const c = cmpBig(minorOf(w.total), minorOf(worst.total));
    if (c > 0 || (c === 0 && cmpStr(w.worldId, worst.worldId) < 0)) worst = w;
  }
  return worst;
}

function assess(item: CompareOfferInput, intent: Intent, now: Instant, limits: Partial<Limits> | undefined): Assessed {
  const optionId = item.optionId ?? item.offer.selectedOptionId;
  const o = item.offer.options.find((x) => x.id === optionId);
  const base: EntryBase = {
    entryId: `${item.offer.id}/${optionId}`, offerId: item.offer.id, offerRevision: item.offer.revision, optionId,
    merchantKey: item.offer.scope.merchantKey, optionLabel: o?.label ?? optionId,
  };
  const fail = (reasons: NotComparableReason[], state: DecisionState | null = null): Assessed =>
    ({ ok: false, out: { ...base, reasons: [...reasons].sort((a, b) => cmpStr(a.code, b.code)), state } });
  if (!o) return fail([{ code: 'invalid_input', detail: 'The selected option is not on this offer.', fields: [] }]);
  const offer: Offer = { ...item.offer, selectedOptionId: o.id };

  // Evidence-level reasons first: they hold whatever the engine says.
  const reasons: NotComparableReason[] = [];
  const foreign = amountsOf(offer, o).filter((a) => a.m.currency !== intent.currency);
  if (foreign.length > 0) {
    const cs = [...new Set(foreign.map((a) => a.m.currency))].sort(cmpStr);
    reasons.push({ code: 'currency_differs', detail: `Amounts are in ${cs.join(', ')}, not ${intent.currency}; no conversion is made.`, fields: [...new Set(foreign.map((a) => a.field))].sort(cmpStr) });
  }
  const unknownFields = unknownAmountFields(offer, o);
  if (unknownFields.length > 0) reasons.push({ code: 'amount_unknown', detail: 'Some amounts or whether they are charged are not known; unknown is not zero.', fields: unknownFields });
  const q = o.quantity;
  if (!known(q)) reasons.push({ code: 'quantity_unknown', detail: 'The quantity is not known.', fields: [optionField(o.id, 'quantity')] });
  if (offer.unsupported.length > 0) reasons.push({ code: 'unsupported_terms', detail: 'The offer has terms outside the model.', fields: [...offer.unsupported].sort(cmpStr) });

  let run: { state: DecisionState; core: Core | null; searchComplete: boolean };
  try { run = runPlanQuery(offer, intent, now, limits); } catch (e) {
    if (!(e instanceof EngineInputError)) throw e;
    return fail([...reasons, { code: 'invalid_input', detail: 'The offer or intent failed validation.', fields: [...e.issues].sort(cmpStr).slice(0, 8) }]);
  }
  if (run.state === 'STALE') return fail([...reasons, { code: 'stale', detail: 'The offer is outside its observed validity window.', fields: [] }], 'STALE');
  const core = run.core;
  const search = core?.planSearch;
  if (!core || !search) return fail([...reasons, { code: 'unavailable', detail: 'No modelled result is available.', fields: [] }], run.state);

  const candOf = (p: Plan): PlanCandidate | undefined => search.candidates.find((c) => c.planId === planId(p));
  const recommended = search.recommended ? candOf(search.recommended) ?? null : null;
  const compared = recommended ?? candOf(search.baseline) ?? null;
  const worlds = compared ? core.worlds.filter((w) => w.planId === compared.planId) : [];
  const worst = compared && compared.worstTotal !== null ? worstWorld(worlds) : null;
  if (!compared || !worst?.total) reasons.push({ code: 'total_unknown', detail: 'The worst modelled total in the horizon is not known.', fields: [] });
  else if (!compared.coverageComplete) reasons.push({ code: 'coverage_incomplete', detail: 'The modelled total rests on terms that are not evidenced.', fields: [] });
  const billing = billingOf(o);
  if (reasons.length > 0 || !compared || !worst?.total || !billing || !known(q)) return fail(reasons.length > 0 ? reasons : [{ code: 'total_unknown', detail: 'The worst modelled total in the horizon is not known.', fields: [] }], run.state);

  const totalRefs = canonicalRefs(worst.cashflows.flatMap((c) => c.refs));
  const changeRefs = compared.plan.cancelRequestAt === null ? [] : canonicalRefs([
    ...refsOf(offer.cancellation.cutoff), ...refsOf(offer.cancellation.effectiveOn), ...refsOf(offer.cancellation.processing),
    ...refsOf(offer.cancellation.inclusivity), ...refsOf(offer.cancellation.accessEnd),
  ]);
  return {
    ok: true, base,
    key: {
      quantity: { value: isDeterminate(q) ? q.value : 'not_applicable', refs: canonicalRefs(refsOf(q)) }, billing,
      region: offer.scope.region ?? 'not_stated',
      // Same thing for the consumer (review B1, fail closed): an evidenced plan id is shared, or both come
      // from the same captured page (same capture revision); then the same option and included add-ons.
      // A missing plan id never matches another missing plan id (the host alone is not a product).
      entitlement: JSON.stringify([offer.scope.merchantKey, offer.scope.planId !== undefined ? `plan:${offer.scope.planId}` : typeof offer.revision === 'string' && offer.revision.length > 0 ? `page:${offer.revision}` : `offer:${offer.id}`, o.id, o.label, [...compared.plan.addOnIds].sort(cmpStr)]),
    },
    row: {
      worstTotal: { value: worst.total, refs: totalRefs },
      dueNow: { value: isDeterminate(o.dueNow) ? o.dueNow.value : null, refs: canonicalRefs(refsOf(o.dueNow)) },
      quantity: { value: isDeterminate(q) ? q.value : 'not_applicable', refs: canonicalRefs(refsOf(q)) },
      billing,
      plan: compared.plan,
      planBasis: recommended ? 'fewest_changes_meeting_intent' : 'as_selected',
      changes: recommended ? recommended.edits : null,
      searchComplete: run.searchComplete,
      noPlanReason: recommended ? null : run.searchComplete ? 'none_meets_intent' : 'search_incomplete',
      changeRefs,
      state: run.state,
    },
  };
}

const qKey = (q: number | 'not_applicable'): string => (q === 'not_applicable' ? 'not_applicable' : String(q));

function cmpBy(order: readonly CompareCriterion[]) {
  return (a: RankedOffer, b: RankedOffer): number => {
    for (const c of order) {
      const d = c === 'worst_total'
        ? cmpBig(minorOf(a.worstTotal.value), minorOf(b.worstTotal.value))
        // No plan meeting the intent (null) sorts after any number of changes.
        : a.changes === b.changes ? 0 : a.changes === null ? 1 : b.changes === null ? -1 : a.changes - b.changes;
      if (d !== 0) return d;
    }
    return 0;
  };
}

/**
 * Compare user-selected offers under one confirmed intent. Throws EngineInputError for caller
 * errors (too many offers, duplicate entries, unknown criteria); untrusted offer content never
 * throws and lands in `notComparable` instead. Output is independent of input order.
 */
export function compareOffers(input: CompareInput): ComparisonResult {
  const issues: string[] = [];
  if (input.offers.length > MAX_COMPARE_OFFERS) issues.push(`at most ${MAX_COMPARE_OFFERS} offers can be compared`);
  const order = [...(input.criteria?.order ?? DEFAULT_COMPARE_ORDER)];
  if (order.some((c) => c !== 'worst_total' && c !== 'changes') || new Set(order).size !== order.length) issues.push('criteria.order must list distinct known criteria');
  const ids = input.offers.map((x) => `${x.offer.id}/${x.optionId ?? x.offer.selectedOptionId}`);
  if (new Set(ids).size !== ids.length) issues.push('each offer/option may be selected once');
  const pin = input.criteria?.basis;
  if (pin?.quantity !== undefined && pin.quantity !== 'not_applicable' && !(Number.isInteger(pin.quantity) && pin.quantity >= 0)) issues.push('criteria.basis.quantity must be a non-negative integer');
  if (pin?.region !== undefined && !(typeof pin.region === 'string' && pin.region.length > 0 && pin.region.length <= 16)) issues.push('criteria.basis.region must be a region code of 1–16 characters');
  const sameEntitlement = input.criteria?.sameEntitlement;
  if (sameEntitlement !== undefined && typeof sameEntitlement !== 'boolean') issues.push('criteria.sameEntitlement must be a boolean');
  if (issues.length > 0) throw new EngineInputError(issues);

  const items = [...input.offers].sort((a, b) => cmpStr(`${a.offer.id}/${a.optionId ?? a.offer.selectedOptionId}`, `${b.offer.id}/${b.optionId ?? b.offer.selectedOptionId}`));
  const assessed = items.map((it) => assess(it, input.intent, input.now, input.limits));
  const notComparable: NotComparableOffer[] = [];
  const eligible: Extract<Assessed, { ok: true }>[] = [];
  for (const a of assessed) { if (a.ok) eligible.push(a); else notComparable.push(a.out); }

  // Basis: the intent's currency and horizon; quantity from the pin, else an 'eq' intent quantity,
  // else the value every eligible offer shares; billing from the pin, else the shared value.
  const intentQ = input.intent.quantity?.op === 'eq' ? input.intent.quantity.n : undefined;
  const qs = [...new Set(eligible.map((e) => qKey(e.key.quantity.value)))].sort(cmpStr);
  const bs = [...new Set(eligible.map((e) => e.key.billing.value))].sort(cmpStr);
  const quantity: number | 'not_applicable' | null = pin?.quantity ?? intentQ ?? (qs.length <= 1 ? (eligible[0]?.key.quantity.value ?? null) : null);
  const billing: string | null = pin?.billing ?? (bs.length <= 1 ? (eligible[0]?.key.billing.value ?? null) : null);
  const candidates: { e: (typeof eligible)[number]; reasons: NotComparableReason[] }[] = [];
  for (const e of eligible) {
    const reasons: NotComparableReason[] = [];
    const eq = qKey(e.key.quantity.value);
    if (quantity === null) reasons.push({ code: 'quantity_differs', detail: `The selected offers differ in quantity (${qs.join(', ')}); choose one quantity to compare.`, fields: [optionField(e.base.optionId, 'quantity')] });
    else if (eq !== qKey(quantity)) reasons.push({ code: 'quantity_differs', detail: `Quantity ${eq} differs from the compared quantity ${qKey(quantity)}.`, fields: [optionField(e.base.optionId, 'quantity')] });
    if (billing === null) reasons.push({ code: 'billing_differs', detail: `The selected offers differ in billing (${bs.join('; ')}); choose one billing structure to compare.`, fields: [] });
    else if (e.key.billing.value !== billing) reasons.push({ code: 'billing_differs', detail: `Billing "${e.key.billing.value}" differs from the compared billing "${billing}".`, fields: [] });
    candidates.push({ e, reasons });
  }
  // Region, within the group that shares quantity and billing: a pin, else the one stated region
  // every stating offer shares ('not_stated' when none states one; null when they disagree).
  const group = candidates.filter((c) => c.reasons.length === 0);
  const stated = [...new Set(group.map((c) => c.e.key.region).filter((r) => r !== 'not_stated'))].sort(cmpStr);
  const region: string | 'not_stated' | null = pin?.region ?? (stated.length === 0 ? 'not_stated' : stated.length === 1 ? (stated[0] ?? null) : null);
  for (const { e, reasons } of group) {
    const er = e.key.region;
    if (region === null) {
      reasons.push(er === 'not_stated'
        ? { code: 'region_unknown', detail: `This offer states no region; the others state different regions (${stated.join(', ')}).`, fields: [] }
        : { code: 'region_differs', detail: `The selected offers state different regions (${stated.join(', ')}); choose one region to compare.`, fields: [] });
    } else if (er !== region) {
      reasons.push(er === 'not_stated'
        ? { code: 'region_unknown', detail: `This offer states no region, so it cannot be ranked against offers for region ${region}.`, fields: [] }
        : { code: 'region_differs', detail: `Region ${er} differs from the compared region ${region === 'not_stated' ? '(none stated)' : region}.`, fields: [] });
    }
  }

  // Entitlement: offers that may give the consumer different things are ranked together only on the user's confirmation.
  const open = candidates.filter((c) => c.reasons.length === 0);
  if (sameEntitlement !== true && new Set(open.map((c) => c.e.key.entitlement)).size > 1) {
    for (const c of open) c.reasons.push({ code: 'entitlement_unconfirmed', detail: 'These offers come from different merchants, plans or included add-ons and may not give you the same thing. Confirm they do to rank them.', fields: [] });
  }
  // Comparable assumptions: every ranked figure must answer the same question.
  const still = candidates.filter((c) => c.reasons.length === 0);
  if (order[0] === 'worst_total' && new Set(still.map((c) => c.e.row.planBasis)).size > 1) {
    for (const c of still) if (c.e.row.planBasis === 'as_selected') c.reasons.push({ code: 'assumptions_differ', detail: 'No plan meets your requirements for this offer, so its figure is for the plan as selected; it is not ranked by total against figures that meet your requirements.', fields: [] });
  }
  const left = candidates.filter((c) => c.reasons.length === 0);
  if (order.includes('changes') && new Set(left.map((c) => c.e.row.searchComplete)).size > 1) {
    for (const c of left) if (!c.e.row.searchComplete) c.reasons.push({ code: 'assumptions_differ', detail: 'The plan search for this offer was cut short, so its figures may not be for the plan with the fewest changes; it is not ranked against complete searches.', fields: [] });
  }

  const ranked: RankedOffer[] = [];
  for (const { e, reasons } of candidates) {
    if (reasons.length > 0) notComparable.push({ ...e.base, reasons: reasons.sort((a, b) => cmpStr(a.code, b.code)), state: e.row.state });
    else ranked.push({ ...e.base, ...e.row, rank: 0, tiedWithPrevious: false });
  }

  const cmp = cmpBy(order);
  ranked.sort((a, b) => cmp(a, b) || cmpStr(a.entryId, b.entryId));
  ranked.forEach((r, i) => {
    const prev = ranked[i - 1];
    r.tiedWithPrevious = prev !== undefined && cmp(prev, r) === 0;
    r.rank = r.tiedWithPrevious && prev ? prev.rank : i + 1;
  });
  notComparable.sort((a, b) => cmpStr(a.entryId, b.entryId));
  return {
    basis: { currency: input.intent.currency, purchaseAt: input.now, horizonEnd: input.intent.horizonEnd, quantity, billing, region },
    order, ranked, notComparable,
    // Region is enforced only when an offer states one; say so when none of the compared group did.
    assumptions: [...COMPARE_ASSUMPTIONS, ...(region === 'not_stated' ? [REGION_NOT_CHECKED] : [])],
  };
}
