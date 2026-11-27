/**
 * TEST-ONLY FAKE generator standing in for PublicCloudModel. Its replies are hand-written
 * strings, labelled as fake; they are never shipped and never presented as AI in production.
 */
import type { InferenceOutcome } from '@sd/domain';
import type { Generator } from '../src/logic.js';

export function fakeGenerator(replies: Record<string, unknown | 'FAIL'>): Generator & { calls: { promptId: string; extra: unknown }[] } {
  const calls: { promptId: string; extra: unknown }[] = [];
  return {
    calls,
    async generate<T>(p: { id: string; version: string; schema: import('zod').ZodType<T> }, _doc: unknown, extra?: Record<string, unknown>): Promise<InferenceOutcome<T>> {
      calls.push({ promptId: p.id, extra });
      const r = replies[p.id];
      if (r === undefined || r === 'FAIL') return { ok: false, reason: 'sdk_error', source: 'unknown', detail: 'FakeError' };
      const v = p.schema.safeParse(r);
      if (!v.success) return { ok: false, reason: 'invalid_output', source: 'in_cloud', detail: 'schema' };
      return { ok: true, value: v.data, source: 'in_cloud', durationMs: 1, promptId: p.id, promptVersion: p.version };
    },
  };
}

export const FIT_QUOTES = {
  renew: 'Unless cancelled, the membership renews automatically at $119.88 per year when the trial ends.',
  processing: 'Cancellation requests are processed within 72 hours of receipt.',
  effect: 'A cancellation takes effect when processing is complete.',
  access: 'Members keep access until the end of the current trial or billing period.',
  trial: 'Fictional Fitness Plus offers a 7-day free trial for new members.',
} as const;

/** FAKE C1 reply: 3 derivable facts + 1 fabricated quote. */
export const FAKE_C1 = { clauseFacts: [
  { key: 'cancellation.effectiveOn', value: 'completion', quote: FIT_QUOTES.effect },
  { key: 'cancellation.processingMaxHours', value: 72, quote: FIT_QUOTES.processing },
  { key: 'cancellation.accessEnd', value: 'at_period_end', quote: FIT_QUOTES.access },
  { key: 'renewal.automatic', value: false, quote: 'The membership never renews.' },
], ambiguities: [] };

/** FAKE C2 reply: a boundary probe, an access hypothesis and an out-of-template item. */
export const FAKE_C2 = { scenarioCandidates: [
  { template: 'cancel_timing', variables: { requestAnchor: 'trial_end', requestOffsetSec: '-86400', processingSec: '259200', hypothesis: null }, evidenceQuotes: [FIT_QUOTES.renew, FIT_QUOTES.processing], rationale: 'One day before the trial ends with the full stated processing time.' },
  { template: 'cancel_timing', variables: { requestAnchor: 'trial_end', requestOffsetSec: '-172800', processingSec: null, hypothesis: { field: 'accessEnd', value: 'on_request' } }, evidenceQuotes: [FIT_QUOTES.access, FIT_QUOTES.trial], rationale: 'If access ended on request, two days early would cut access.' },
  { template: 'refund_window', variables: {}, evidenceQuotes: [FIT_QUOTES.trial], rationale: 'x' },
] };

/** FAKE C1 reply for the FAQ: verbatim FAQ sentences forced onto subscription keys (off-topic). */
export const FAKE_C1_FAQ = { clauseFacts: [
  { key: 'cancellation.processingMaxHours', value: 48, quote: 'Fictional Parcel Co ships most orders within 48 hours of payment.' },
  { key: 'renewal.automatic', value: true, quote: 'Standard delivery takes 3 to 5 business days.' },
  { key: 'cancellation.accessEnd', value: 'at_period_end', quote: 'Unused items can be returned within 30 days of delivery.' },
  { key: 'scope.region', value: 'US', quote: 'Express delivery costs $12.00 per order.' },
], ambiguities: [] };
/** FAKE C2 reply: a timing probe citing FAQ sentences that state no cancellation term. */
export const FAKE_C2_FAQ = { scenarioCandidates: [
  { template: 'cancel_timing', variables: { requestAnchor: 'purchase', requestOffsetSec: '172800', processingSec: '172800', hypothesis: null }, evidenceQuotes: ['Fictional Parcel Co ships most orders within 48 hours of payment.'], rationale: 'Two days after purchase.' },
] };
