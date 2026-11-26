/**
 * Synthetic, fictional PRIVATE-SIDE inputs for the baseline-vs-cloud comparison panel: what a
 * checkout page for the same fictional merchant would show (prices only; cancellation terms
 * absent, i.e. unknown). These are INPUTS to the deterministic engine, not expected answers.
 */
import { money, type EvidenceRef, type Fact, type Intent, type Offer, type SourceScope } from '@sd/domain';

const ref = (quote: string): EvidenceRef => ({ evidenceId: 'ev_demo_checkout', quote });
const obs = <T>(value: T, quote: string): Fact<T> => ({ kind: 'observed', value, refs: [ref(quote)] });
const na = <T>(quote: string): Fact<T> => ({ kind: 'not_applicable', refs: [ref(quote)] });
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
    checkoutSummary: 'Synthetic checkout: $0.00 due today, then $119.88/year after a 7-day trial; cancel before the trial ends; all times shown in UTC. No cancellation processing or access terms shown.',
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
    checkoutSummary: 'Synthetic checkout: intro box $9.99 selected; one-time box $26.99 also shown. Follow-on boxes not shown on the checkout; all times shown in UTC.',
    offer: (now) => ({
      id: 'demo_meal', revision: 'demo-1',
      scope: { merchantKey: 'fictional-meal-box', observedAt: now, language: 'en', zone: obs('UTC', 'All times are shown in UTC') },
      options: [
        { id: 'intro', label: 'Intro box', quantity: unk(), dueNow: obs(money('USD', 999n), '$9.99 first box'), fixedCharges: unk(), recurring: unk(), extraFees: na('taxes and delivery included'), minimumTermPeriods: na('no minimum term shown'), exitFee: na('no exit fee shown') },
        { id: 'onetime', label: 'One-time box', quantity: obs(1, 'one box'), dueNow: obs(money('USD', 2699n), '$26.99 one-time box'), fixedCharges: na('no subscription'), recurring: na('no subscription'), extraFees: na('taxes and delivery included'), minimumTermPeriods: na('no subscription'), exitFee: na('no subscription') },
      ],
      addOns: [], selectedOptionId: 'intro', optionsComplete: true,
      cancellation: { effectiveOn: unk(), processing: unk(), cutoff: unk(), inclusivity: unk(), accessEnd: unk() },
      unsupported: [], evidenceIds: ['ev_demo_checkout'],
    }),
    intents: [
      { label: 'One box, at most $25', intent: (now) => ({ ...intentBase(now, 'demo_meal'), horizonEnd: plusDays(now, 90), maxTotal: money('USD', 2500n), recurrencePolicy: 'no_auto_enrolment', quantity: { op: 'eq', n: 1 } }) },
    ],
  },
];

export function scopeFor(docId: string, now: string, region: string | undefined): SourceScope | null {
  const c = DEMO_CASES.find((d) => d.docId === docId);
  if (!c) return null;
  return { merchantKey: c.merchantKey, ...(region ? { region } : {}), observedAt: now, validTo: plusDays(now, 365), language: 'en' };
}
