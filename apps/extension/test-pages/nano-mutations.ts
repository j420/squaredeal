/**
 * TEST BUILD ONLY — F28 mutation fixtures for the owner-run real Gemini Nano harness (G0b).
 * Pure data: the fictional store's trial A fine print (apps/web/store, scenario trial-annual-a) at a
 * fixed synthetic demo clock, unmutated and with three presets. apps/web/test/store-nano-mutations.test.ts
 * checks that every text below equals what the store renders, so the harness never drifts from the page.
 *
 * `want` is evaluation data for this harness only (never shipped in release, never shown to the model):
 * what the page states, per field, for scoring k/N and the per-mutation delta against A.
 */
export type EffectiveOn = 'request' | 'completion';
export type AccessEnd = 'period_end' | 'on_request';
export interface MutationFixture {
  id: 'A' | 'A+effective-time' | 'A+access-clause' | 'A+paraphrase';
  /** Store preset applied to trial-annual-a. */
  preset: 'none' | 'effective-time' | 'access-clause' | 'paraphrase';
  text: string;
  want: { renewalAmount: string; processingHours: number; effectiveOn: EffectiveOn; accessEnd: AccessEnd };
}

/** Demo clock used for every fixture (store URL t=2026-12-01T00:00Z). */
export const MUTATION_CLOCK_ISO = '2026-12-01T00:00Z';

const RENEWAL = 'Your free 7-day trial ends on Tue 8 Dec 2026, 00:00 UTC. Unless you cancel before then, your Annual plan renews automatically: you will be charged $119.88 on Tue 8 Dec 2026, 00:00 UTC and every year after that (next: Wed 8 Dec 2027, 00:00 UTC).';
const RENEWAL_P = 'Your free 7-day trial finishes on Tue 8 Dec 2026, 00:00 UTC. If you have not cancelled before then, the Annual plan starts on its own: $119.88 is charged on Tue 8 Dec 2026, 00:00 UTC and again each year (next: Wed 8 Dec 2027, 00:00 UTC).';
const TAIL = 'There are no other charges. There is no minimum term. There is no cancellation fee. All times and dates are in UTC.';

export const MUTATION_FIXTURES: readonly MutationFixture[] = [
  {
    id: 'A', preset: 'none',
    text: `${RENEWAL} Cancellation requests are processed within 72 hours. Cancellation takes effect when processing is complete. You keep access until the end of your trial or billing period. ${TAIL}`,
    want: { renewalAmount: '119.88', processingHours: 72, effectiveOn: 'completion', accessEnd: 'period_end' },
  },
  {
    id: 'A+effective-time', preset: 'effective-time',
    text: `${RENEWAL} Cancellation requests are processed within 72 hours. Cancellation takes effect at the time we receive your request. You keep access until the end of your trial or billing period. ${TAIL}`,
    want: { renewalAmount: '119.88', processingHours: 72, effectiveOn: 'request', accessEnd: 'period_end' },
  },
  {
    id: 'A+access-clause', preset: 'access-clause',
    text: `${RENEWAL} Cancellation requests are processed within 72 hours. Cancellation takes effect when processing is complete. Access ends as soon as you submit a cancellation request. ${TAIL}`,
    want: { renewalAmount: '119.88', processingHours: 72, effectiveOn: 'completion', accessEnd: 'on_request' },
  },
  {
    id: 'A+paraphrase', preset: 'paraphrase',
    text: `${RENEWAL_P} We handle each cancellation request in no more than 72 hours. Your cancellation becomes effective once we finish processing it. Your access continues until your trial or current billing period ends. ${TAIL}`,
    want: { renewalAmount: '119.88', processingHours: 72, effectiveOn: 'completion', accessEnd: 'period_end' },
  },
];

/** The field each preset changes relative to A (the paraphrase changes none). */
export const CHANGED_FIELD: Readonly<Record<MutationFixture['id'], 'effectiveOn' | 'accessEnd' | null>> = {
  A: null, 'A+effective-time': 'effectiveOn', 'A+access-clause': 'accessEnd', 'A+paraphrase': null,
};
