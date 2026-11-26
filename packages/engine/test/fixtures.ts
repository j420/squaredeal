/**
 * Synthetic, fictional fixtures (test-only). Expected oracle answers live in the *.test.ts files,
 * never in src/.
 */
import {
  calendarDays, calendarMonths, money, seconds,
  type Cancellation, type EvidenceRef, type Fact, type Intent, type Offer, type OfferAddOn, type OfferOption,
} from '@sd/domain';

export const ref = (quote: string, evidenceId = 'ev_checkout'): EvidenceRef => ({ evidenceId, quote });
export const obs = <T>(value: T, quote = 'stated on page'): Fact<T> => ({ kind: 'observed', value, refs: [ref(quote)] });
export const na = <T>(quote = 'not applicable per page'): Fact<T> => ({ kind: 'not_applicable', refs: [ref(quote)] });
export const unk = <T>(missing = 'not stated'): Fact<T> => ({ kind: 'unknown', missing, reason: 'not evidenced' });
export const conflict = <T>(): Fact<T> => ({ kind: 'conflict', refs: [ref('says A'), ref('says B', 'ev_help')], reason: 'checkout and help page disagree' });
export const alts = <T>(cands: [string, T, 'wording' | 'hypothesis'][], exhaustive = true): Fact<T> => ({
  kind: 'alternatives', exhaustive, candidates: cands.map(([altId, value, source]) => ({ altId, value, source, refs: source === 'wording' ? [ref(`wording ${altId}`)] : [] })),
});
export const usd = (minor: number | bigint) => money('USD', BigInt(minor));

/** Fictional H fixtures intend UTC: the zone is an observed fact (G1 review FR-2/MT-1). */
export const utcZone: Fact<string> = { kind: 'observed', value: 'UTC', refs: [ref('all times are UTC', 'ev_policy')] };
export const scope = { merchantKey: 'fictional-store', observedAt: '2026-11-26T00:00:00Z', language: 'en', zone: utcZone } as const;

export const unknownCancellation = (): Cancellation => ({
  effectiveOn: unk(), processing: unk(), cutoff: unk(), inclusivity: unk(), accessEnd: unk(),
});

export function option(id: string, over: Partial<OfferOption> = {}): OfferOption {
  return {
    id, label: id, quantity: obs(1), dueNow: obs(usd(0)), fixedCharges: na(), recurring: na(), extraFees: na('taxes and delivery included'),
    minimumTermPeriods: na(), exitFee: na(), ...over,
  };
}

export function offer(over: Partial<Offer> & Pick<Offer, 'options'>): Offer {
  return {
    id: 'offer_1', revision: 'rev1', scope: { ...scope }, addOns: [], selectedOptionId: over.options[0]?.id ?? 'x', optionsComplete: true,
    cancellation: unknownCancellation(), unsupported: [], evidenceIds: ['ev_checkout'], ...over,
  };
}

export function intent(over: Partial<Intent> = {}): Intent {
  return {
    id: 'intent_1', revision: 'i1', currency: 'USD', horizonEnd: '2027-01-01T00:00:00Z', recurrencePolicy: 'no_renewal_charge',
    explicitlyConfirmed: true, confirmedAt: '2026-11-26T00:00:00Z', ...over,
  };
}

// ── Case A: meal kit ───────────────────────────────────────────────────────────────────────
export const A_NOW = '2026-11-26T00:00:00Z';
export const caseAIntro = (): OfferOption => option('intro', {
  quantity: obs(3, 'three boxes'),
  dueNow: obs(usd(999), '$9.99 first box'),
  fixedCharges: obs({ amount: usd(2999), count: 2, period: calendarDays(7), first: { kind: 'after_purchase', offset: calendarDays(7) } }, 'two more deliveries at $29.99'),
  recurring: na('plan ends after the third delivery'),
});
export const caseAOneTime = (over: Partial<OfferOption> = {}): OfferOption => option('onetime', {
  quantity: obs(1, 'one box'), dueNow: obs(usd(2699), '$26.99 one-time'), extraFees: na('taxes and delivery included'), ...over,
});
export const caseAOffer = (over: Partial<Offer> = {}): Offer => offer({ options: [caseAIntro(), caseAOneTime()], selectedOptionId: 'intro', ...over });
export const caseAIntent = (maxMinor = 2500): Intent => intent({ maxTotal: usd(maxMinor), quantity: { op: 'eq', n: 1 } });

// ── Case B: trial ambiguity ────────────────────────────────────────────────────────────────
export const B_NOW = '2026-11-26T00:00:00Z';
export const B_RENEWAL = '2026-12-03T12:00:00Z';
export const B_REQUEST = '2026-12-02T12:00:00Z';
export const caseBOption = (over: Partial<OfferOption> = {}): OfferOption => option('annual', {
  dueNow: obs(usd(0), '$0.00 due today'),
  recurring: obs({ amount: usd(11988), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'absolute', at: B_RENEWAL } }, 'then $119.88/year'),
  ...over,
});
export const caseBCancellation = (over: Partial<Cancellation> = {}): Cancellation => ({
  effectiveOn: alts<'request' | 'completion'>([['request', 'request', 'wording'], ['completion', 'completion', 'wording']]),
  processing: obs({ maxSec: '259200', maxClosed: true }, 'may take up to 72 hours'),
  cutoff: obs({ kind: 'absolute', at: B_RENEWAL }, 'cancel before your trial ends'),
  inclusivity: obs<'before' | 'at_or_before'>('before', 'before your trial ends'),
  accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', 'keep access until the trial ends'),
  ...over,
});
export const caseBOffer = (c: Partial<Cancellation> = {}, o: Partial<OfferOption> = {}): Offer => offer({ options: [caseBOption(o)], cancellation: caseBCancellation(c) });
export const caseBIntent = (over: Partial<Intent> = {}): Intent => intent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', ...over });
export const caseBPlan = (cancelRequestAt: string | null = B_REQUEST) => ({ optionId: 'annual', addOnIds: [], purchaseAt: B_NOW, cancelRequestAt });

// ── Case C: exit planning ──────────────────────────────────────────────────────────────────
export const C_S = '2026-12-01T00:00:00Z';
export const caseCOffer = (accessEnd: Fact<'on_request' | 'on_completion' | 'at_period_end'>): Offer => offer({
  options: [option('trial', {
    dueNow: obs(usd(0), 'free for 7 days'),
    recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarDays(7) } }, 'then $9.99/month'),
  })],
  cancellation: {
    effectiveOn: obs<'request' | 'completion'>('completion', 'cancellation is effective once processed'),
    processing: obs({ maxSec: '259200', maxClosed: true }, 'processing takes up to 72 hours'),
    cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }, 'before the trial expires'),
    inclusivity: obs<'before' | 'at_or_before'>('before', 'before the trial expires'),
    accessEnd,
  },
});
export const caseCIntent = (over: Partial<Intent> = {}): Intent => intent({ accessUntil: '2026-12-07T00:00:00Z', maxTotal: usd(0), confirmedAt: C_S, ...over });

// ── F10: minimum term with remaining-fraction exit fee ─────────────────────────────────────
export const F10_NOW = '2027-01-01T00:00:00Z';
export const f10Offer = (over: Partial<OfferOption> = {}): Offer => offer({
  options: [option('monthly', {
    dueNow: na('first month billed as the first monthly charge'),
    recurring: obs({ amount: usd(2000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }, '$20/month billed in advance'),
    minimumTermPeriods: obs(12, '12-month minimum term'),
    exitFee: obs({ kind: 'remaining_fraction' as const, num: 1, den: 2 }, '50% of the remaining monthly charges'),
    ...over,
  })],
  cancellation: {
    effectiveOn: obs<'request' | 'completion'>('request', 'effective when requested'),
    processing: obs({ maxSec: '0', maxClosed: true }, 'immediately'),
    cutoff: obs({ kind: 'after_purchase', offset: seconds(0) }, 'before the next billing date'),
    inclusivity: obs<'before' | 'at_or_before'>('before', 'before the next billing date'),
    accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', 'until the end of the paid month'),
  },
});
export const f10Intent = (): Intent => intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2028-02-01T00:00:00Z', confirmedAt: F10_NOW });

export const addOn = (id: string, over: Partial<OfferAddOn> = {}): OfferAddOn => ({
  id, label: id, amount: obs(usd(500), '$5 gift wrap'), appliesTo: 'due_now', optional: obs(true, 'optional'), initiallySelected: true, ...over,
});
