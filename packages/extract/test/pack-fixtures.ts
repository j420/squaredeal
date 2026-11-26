/**
 * Test-only fixtures for pack tests. Synthetic, fictional. The "cloud outputs" here are
 * HAND-WRITTEN FAKE MODEL OUTPUTS used to exercise the validator; they are never shown as AI.
 */
import { money, type EvidenceRef, type Fact, type Intent, type Offer, type SourceScope } from '@sd/domain';
import { PUBLIC_CORPUS } from '../../ai-cloud/src/public-corpus.js';
import { evaluate, planExits } from '../../engine/src/index.js';
import type { HintEngine } from '../src/pack/index.js';

export const FITNESS = PUBLIC_CORPUS.find((d) => d.id === 'fictional-fitness-plus-terms-v1')!;
export const MEAL = PUBLIC_CORPUS.find((d) => d.id === 'fictional-meal-box-terms-v1')!;

export const Q = {
  trial: 'Fictional Fitness Plus offers a 7-day free trial for new members.',
  renew: 'Unless cancelled, the membership renews automatically at $119.88 per year when the trial ends.',
  processing: 'Cancellation requests are processed within 72 hours of receipt.',
  effect: 'A cancellation takes effect when processing is complete.',
  access: 'Members keep access until the end of the current trial or billing period.',
  region: 'This plan is offered to customers in the United States only.',
} as const;

export const goodC1 = () => ({
  clauseFacts: [
    { key: 'cancellation.effectiveOn', value: 'completion', quote: Q.effect },
    { key: 'cancellation.processingMaxHours', value: 72, quote: Q.processing },
    { key: 'cancellation.accessEnd', value: 'at_period_end', quote: Q.access },
    { key: 'renewal.automatic', value: true, quote: Q.renew },
    { key: 'scope.region', value: 'US', quote: Q.region },
  ],
  ambiguities: [{ key: 'cancellation.effectiveOn', quote: Q.processing, note: 'Receipt and completion are different moments.' }],
});

export const cancelTiming = (over: Record<string, unknown> = {}, vars: Record<string, unknown> = {}) => ({
  template: 'cancel_timing',
  variables: { requestAnchor: 'trial_end', requestOffsetSec: '-86400', processingSec: '259200', hypothesis: null, ...vars },
  evidenceQuotes: [Q.renew, Q.processing],
  rationale: 'Request one day before the trial ends while processing takes the full stated 72 hours.',
  ...over,
});

export const scope = (over: Partial<SourceScope> = {}): SourceScope => ({ merchantKey: 'fictional-fitness-plus', region: 'US', observedAt: '2026-11-26T00:00:00Z', validTo: '2027-06-01T00:00:00Z', language: 'en', ...over });

export const NOW = '2026-11-26T00:00:00Z';
export const engine: HintEngine = { evaluate, planExits };

const ref = (quote: string): EvidenceRef => ({ evidenceId: 'ev_demo_checkout', quote });
const obs = <T>(value: T, quote: string): Fact<T> => ({ kind: 'observed', value, refs: [ref(quote)] });
const unk = <T>(): Fact<T> => ({ kind: 'unknown', missing: 'not on checkout', reason: 'not evidenced' });
const na = <T>(quote: string): Fact<T> => ({ kind: 'not_applicable', refs: [ref(quote)] });

/** Private-side synthetic checkout: price facts only; every cancellation fact unknown. */
export const fitnessOffer = (over: Partial<Offer> = {}): Offer => ({
  id: 'offer_fit', revision: 'r1', scope: { merchantKey: 'fictional-fitness-plus', region: 'US', observedAt: NOW, language: 'en', zone: obs('UTC', 'All times are shown in UTC') },
  options: [{
    id: 'annual', label: 'Annual', quantity: obs(1, 'one membership'), dueNow: obs(money('USD', 0n), '$0.00 due today'),
    fixedCharges: na('no other charges'),
    recurring: obs({ amount: money('USD', 11988n), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } } }, 'then $119.88/year after 7 days'),
    extraFees: na('taxes included'), minimumTermPeriods: na('no minimum term'), exitFee: na('no exit fee'),
  }],
  addOns: [], selectedOptionId: 'annual', optionsComplete: true,
  cancellation: { effectiveOn: unk(), processing: unk(), cutoff: obs({ kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } }, 'cancel before the trial ends'), inclusivity: obs<'before' | 'at_or_before'>('before', 'before the trial ends'), accessEnd: unk() },
  unsupported: [], evidenceIds: ['ev_demo_checkout'], ...over,
});

export const intent = (over: Partial<Intent> = {}): Intent => ({
  id: 'intent_fit', revision: 'i1', currency: 'USD', horizonEnd: '2027-06-01T00:00:00Z', maxTotal: money('USD', 0n),
  recurrencePolicy: 'no_renewal_charge', explicitlyConfirmed: true, confirmedAt: NOW, ...over,
});
