/**
 * Synthetic, fictional PRIVATE-SIDE inputs for the baseline-vs-cloud comparison panel: what a
 * checkout page for the same fictional merchant would show (prices only; cancellation terms
 * absent, i.e. unknown). These are INPUTS to the deterministic engine, not expected answers.
 */
import { money, type EvidenceRef, type Fact, type Intent, type Offer, type SourceScope } from '@sd/domain';

const ref = (quote: string, evidenceId = 'ev_demo_checkout'): EvidenceRef => ({ evidenceId, quote });
const obs = <T>(value: T, quote: string, evidenceId?: string): Fact<T> => ({ kind: 'observed', value, refs: [ref(quote, evidenceId)] });
const na = <T>(quote: string, evidenceId?: string): Fact<T> => ({ kind: 'not_applicable', refs: [ref(quote, evidenceId)] });
const MEAL = 'ev_demo_checkout_meal';
const unk = <T>(): Fact<T> => ({ kind: 'unknown', missing: 'not on the checkout page', reason: 'not evidenced' });

export type DemoCase = {
  docId: string;
  merchantKey: string;
  checkoutSummary: string;
  offer: (now: string) => Offer;
  intents: { label: string; intent: (now: string) => Intent }[];
};

const plusDays = (now: string, d: number): string => new Date(Date.parse(now) + d * 86400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

const intentBase = (now: string, id: string): Pick<Intent, 'id' | 'revision' | 'currency' | 'explicitlyConfirmed' | 'confirmedAt'> =>
  ({ id, revision: 'demo-1', currency: 'USD', explicitlyConfirmed: true, confirmedAt: now });

export const DEMO_CASES: readonly DemoCase[] = [
  {
    docId: 'fictional-fitness-plus-terms-v1',
    merchantKey: 'fictional-fitness-plus',
    checkoutSummary: 'Synthetic checkout for a fictional store (not a real offer and not a merchant guarantee): one membership; $0.00 due today, then $119.88/year after your 7-day trial; no other charges listed; taxes included; no minimum term; no exit fee; cancel before the trial ends. All times are shown in UTC. No cancellation processing or access terms shown.',
    offer: (now) => ({
      id: 'demo_fitness', revision: 'demo-1',
      scope: { merchantKey: 'fictional-fitness-plus', region: 'US', observedAt: now, language: 'en', zone: obs('UTC', 'All times are shown in UTC') },
      options: [{
        id: 'annual', label: 'Annual membership', quantity: obs(1, 'one membership'), dueNow: obs(money('USD', 0n), '$0.00 due today'),
        fixedCharges: na('no other charges listed'),
        recurring: obs({ amount: money('USD', 11988n), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } } }, 'then $119.88/year after your 7-day trial'),
        extraFees: na('taxes included'), minimumTermPeriods: na('no minimum term'), exitFee: na('no exit fee'),
      }],
      addOns: [], selectedOptionId: 'annual', optionsComplete: true,
      cancellation: {
        effectiveOn: unk(), processing: unk(),
        cutoff: obs({ kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } }, 'cancel before the trial ends'),
        inclusivity: obs<'before' | 'at_or_before'>('before', 'before the trial ends'),
        accessEnd: unk(),
      },
      unsupported: [], evidenceIds: ['ev_demo_checkout'],
    }),
    intents: [
      { label: 'Try it free, never pay ($0 budget, no renewal charge)', intent: (now) => ({ ...intentBase(now, 'demo_free'), horizonEnd: plusDays(now, 180), maxTotal: money('USD', 0n), recurrencePolicy: 'no_renewal_charge' }) },
      { label: 'Same, and keep access through the 7-day trial', intent: (now) => ({ ...intentBase(now, 'demo_access'), horizonEnd: plusDays(now, 180), maxTotal: money('USD', 0n), recurrencePolicy: 'no_renewal_charge', accessUntil: plusDays(now, 7) }) },
    ],
  },
  {
    docId: 'fictional-meal-box-terms-v1',
    merchantKey: 'fictional-meal-box',
    checkoutSummary: 'Synthetic checkout for a fictional store (not a real offer and not a merchant guarantee): intro box selected, $9.99 first box; one-time box also shown: one box, $26.99 one-time box, no subscription. Both: taxes and delivery included; no minimum term shown; no exit fee shown. Follow-on boxes and the intro box quantity are not shown on the checkout. All times are shown in UTC.',
    offer: (now) => ({
      id: 'demo_meal', revision: 'demo-1',
      scope: { merchantKey: 'fictional-meal-box', observedAt: now, language: 'en', zone: obs('UTC', 'All times are shown in UTC', MEAL) },
      options: [
        { id: 'intro', label: 'Intro box', quantity: unk(), dueNow: obs(money('USD', 999n), '$9.99 first box', MEAL), fixedCharges: unk(), recurring: unk(), extraFees: na('taxes and delivery included', MEAL), minimumTermPeriods: na('no minimum term shown', MEAL), exitFee: na('no exit fee shown', MEAL) },
        { id: 'onetime', label: 'One-time box', quantity: obs(1, 'one box', MEAL), dueNow: obs(money('USD', 2699n), '$26.99 one-time box', MEAL), fixedCharges: na('no subscription', MEAL), recurring: na('no subscription', MEAL), extraFees: na('taxes and delivery included', MEAL), minimumTermPeriods: na('no subscription', MEAL), exitFee: na('no subscription', MEAL) },
      ],
      addOns: [], selectedOptionId: 'intro', optionsComplete: true,
      cancellation: { effectiveOn: unk(), processing: unk(), cutoff: unk(), inclusivity: unk(), accessEnd: unk() },
      unsupported: [], evidenceIds: [MEAL],
    }),
    intents: [
      { label: 'One box, at most $25', intent: (now) => ({ ...intentBase(now, 'demo_meal'), horizonEnd: plusDays(now, 90), maxTotal: money('USD', 2500n), recurrencePolicy: 'no_auto_enrolment', quantity: { op: 'eq', n: 1 } }) },
    ],
  },
  {
    // Checkout-only synthetic case (no public policy document in the corpus): a second fictional
    // annual membership, so the Compare view (F45) has two offers on one basis. Every quote below
    // occurs verbatim in checkoutSummary.
    docId: 'fictional-fitness-basic-checkout-v1',
    merchantKey: 'fictional-fitness-basic',
    checkoutSummary: 'Synthetic checkout for a fictional store (not a real offer and not a merchant guarantee): one membership; $49.00 due today for your first year; renews at $79.00/year after one year; no free trial; taxes included; no minimum term; no exit fee; cancel before renewal; all times are shown in UTC. Cancellation processing and access terms are not shown.',
    offer: (now) => ({
      id: 'demo_fitness_basic', revision: 'demo-1',
      scope: { merchantKey: 'fictional-fitness-basic', region: 'US', observedAt: now, language: 'en', zone: obs('UTC', 'all times are shown in UTC', 'ev_demo_checkout_basic') },
      options: [{
        id: 'annual', label: 'Annual membership (basic)', quantity: obs(1, 'one membership', 'ev_demo_checkout_basic'),
        dueNow: obs(money('USD', 4900n), '$49.00 due today for your first year', 'ev_demo_checkout_basic'),
        fixedCharges: na('no free trial', 'ev_demo_checkout_basic'),
        recurring: obs({ amount: money('USD', 7900n), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: { unit: 'calendar_year', n: 1 } } }, 'renews at $79.00/year after one year', 'ev_demo_checkout_basic'),
        extraFees: na('taxes included', 'ev_demo_checkout_basic'), minimumTermPeriods: na('no minimum term', 'ev_demo_checkout_basic'), exitFee: na('no exit fee', 'ev_demo_checkout_basic'),
      }],
      addOns: [], selectedOptionId: 'annual', optionsComplete: true,
      cancellation: {
        effectiveOn: unk(), processing: unk(),
        cutoff: obs({ kind: 'after_purchase', offset: { unit: 'calendar_year', n: 1 } }, 'cancel before renewal', 'ev_demo_checkout_basic'),
        inclusivity: obs<'before' | 'at_or_before'>('before', 'cancel before renewal', 'ev_demo_checkout_basic'),
        accessEnd: unk(),
      },
      unsupported: [], evidenceIds: ['ev_demo_checkout_basic'],
    }),
    intents: [],
  },
];

export function scopeFor(docId: string, now: string, region: string | undefined): SourceScope | null {
  const c = DEMO_CASES.find((d) => d.docId === docId);
  if (!c) return null;
  return { merchantKey: c.merchantKey, ...(region ? { region } : {}), observedAt: now, validTo: plusDays(now, 365), language: 'en' };
}
