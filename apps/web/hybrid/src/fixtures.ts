/**
 * The ONLY inputs the D1 hybrid route can send to a model: fixed, fictional, synthetic checkout
 * captures bundled with this page (same wording as the fictional store, apps/web/store, with fixed
 * dates). No real merchant, person or page; no page capture; no free text. Each is selected by its
 * id and its exact serialized model payload is checked against the build-time SHA-256 allowlist
 * (allowlist.ts) before any model call.
 *
 * INPUT ONLY: this file holds no expected answers, outcomes or grading labels. Everything shown as a
 * result is computed at runtime by @sd/extract rules, the validator and the pure engine, or comes
 * from a real model response.
 */
import { CaptureResultSchema, IntentSchema, type CaptureResult, type ControlObs, type Instant, type Intent, type Snippet } from '@sd/domain';

export type HybridFixture = {
  id: string;
  title: string;
  /** Neutral description of the page variant (what was edited), never what result to expect. */
  variant: string;
  capture: CaptureResult;
  /** Fixed synthetic intent, used only by the local engine; it is never sent to a model. */
  intent: Intent;
  /** Fixed demo clock for every computation on this fixture. */
  now: Instant;
  /** The modelled cancellation request (null = no cancellation in the modelled plan). */
  cancelRequestAt: Instant | null;
};

/** Fixed demo clock: every fixture is "captured" and evaluated at this instant. */
export const FIXTURE_NOW: Instant = '2026-11-26T12:00:00Z';
const ORIGIN = 'https://fixtures.square-deal.invalid';

type S = { id: string; role: Snippet['role']; text: string; controlId?: string };
const ctl = (id: string, kind: 'radio' | 'checkbox', labelId: string, checked: boolean, group: string | null): ControlObs =>
  ({ controlId: `ctl_${id}`, kind, labelEvidenceId: `ev_${labelId}`, state: checked ? 'checked' : 'unchecked', disabled: false, group });

function capture(path: string, title: string, revisionByte: string, snips: readonly S[], controls: ControlObs[]): CaptureResult {
  return CaptureResultSchema.parse({
    type: 'sd.captureResult',
    requestId: `req_fixture${revisionByte}`,
    sanitizedUrl: `${ORIGIN}${path}`,
    // A fixed fixture revision id (these fixtures are not captured from a DOM).
    revision: `sha256:${revisionByte.repeat(32)}`,
    capturedAt: FIXTURE_NOW,
    language: 'en',
    title,
    snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i, ...(s.controlId ? { controlId: s.controlId } : {}) })),
    controls,
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}

const ZONE = 'All times and dates are in UTC.';
const STATEMENTS = 'There are no other charges. There is no minimum term. There is no cancellation fee.';

type TrialWording = { renewal: string; processing: string; effective: string; access: string };
const ORIGINAL: TrialWording = {
  renewal: 'Your free 7-day trial ends on 3 Dec 2026. Unless you cancel before then, your Annual plan renews automatically: you will be charged $119.88 on 3 Dec 2026 and every year after that (next: 3 Dec 2027).',
  processing: 'Cancellation requests are processed within 72 hours.',
  effective: 'Cancellation takes effect when processing is complete.',
  access: 'You keep access until the end of your trial or billing period.',
};

function fitness(revisionByte: string, w: TrialWording): CaptureResult {
  const fine = [w.renewal, w.processing, w.effective, w.access, STATEMENTS, ZONE].join(' ');
  return capture('/fitness-plus/checkout', 'Fictional Fitness Plus — checkout', revisionByte, [
    { id: 'merchant', role: 'heading', text: 'Fictional Fitness Plus' },
    { id: 'title', role: 'heading', text: 'Fictional Fitness Plus membership' },
    { id: 'tagline', role: 'other', text: 'Unlimited guided workouts. Start with a 7-day free trial.' },
    { id: 'plans_h', role: 'heading', text: 'Choose your plan' },
    { id: 'annual', role: 'control_label', text: 'Annual' },
    { id: 'annual_price', role: 'price', text: '7-day free trial, then $119.88/year', controlId: 'ctl_plan-annual' },
    { id: 'monthly', role: 'control_label', text: 'Monthly' },
    { id: 'monthly_price', role: 'price', text: '7-day free trial, then $12.99/month', controlId: 'ctl_plan-monthly' },
    { id: 'addon', role: 'control_label', text: 'Add Priority Support — $4.99/month' },
    { id: 'addon_hint', role: 'notice', text: 'Optional. Billed today and every month until removed.', controlId: 'ctl_addon' },
    { id: 'due', role: 'total', text: 'Due today $0.00' },
    { id: 'sum_trial', role: 'other', text: '7 days, ends 3 Dec 2026' },
    { id: 'sum_after', role: 'other', text: '$119.88 per year, first charge 3 Dec 2026' },
    { id: 'fine', role: 'terms', text: fine },
    { id: 'terms_prices', role: 'terms', text: 'Prices are in US dollars (USD): Annual $119.88 per year; Monthly $12.99 per month; Priority Support $4.99 per month.' },
    { id: 'store_note', role: 'notice', text: 'This is a fictional company on a demo page. No real products, payments or accounts exist.' },
  ], [
    ctl('plan-annual', 'radio', 'annual', true, 'plan'),
    ctl('plan-monthly', 'radio', 'monthly', false, 'plan'),
    ctl('addon', 'checkbox', 'addon', false, null),
  ]);
}

function meal(): CaptureResult {
  const commitment = 'The intro plan includes three deliveries: your first box at $9.99 and two further boxes at $29.99 each. Boxes ship every 2 weeks: 29 Nov 2026, 13 Dec 2026 and 27 Dec 2026.';
  const obligation = 'The two further boxes are required and cannot be cancelled. Each is charged on its ship date. The plan ends after the third box.';
  const oneTime = 'The one-time box is a single delivery for $26.99, shipped on 29 Nov 2026.';
  const shipping = 'Prices include taxes and delivery.';
  return capture('/meal-box/checkout', 'Fictional Meal Box — checkout', 'd4', [
    { id: 'title', role: 'heading', text: 'Fictional Meal Box — dinner kits' },
    { id: 'plans_h', role: 'heading', text: 'Choose your plan' },
    { id: 'intro', role: 'control_label', text: 'Intro plan' },
    { id: 'intro_price', role: 'price', text: '$9.99 for your first box, then 2 boxes at $29.99 each', controlId: 'ctl_plan-intro' },
    { id: 'onetime', role: 'control_label', text: 'One-time box' },
    { id: 'onetime_price', role: 'price', text: '$26.99, one box', controlId: 'ctl_plan-one-time' },
    { id: 'addon', role: 'control_label', text: 'Add Dessert pack — $3.49 one time' },
    { id: 'addon_hint', role: 'notice', text: 'Optional. Added to your first box and charged today.', controlId: 'ctl_addon' },
    { id: 'info', role: 'other', text: 'Taxes and delivery Included' },
    { id: 'due', role: 'total', text: 'Due today $9.99' },
    { id: 'fine', role: 'terms', text: [commitment, obligation, oneTime, shipping, 'There are no other charges.', ZONE].join(' ') },
    { id: 'store_note', role: 'notice', text: 'This is a fictional company on a demo page. No real products, payments or accounts exist.' },
  ], [
    ctl('plan-intro', 'radio', 'intro', true, 'plan'),
    ctl('plan-one-time', 'radio', 'onetime', false, 'plan'),
    ctl('addon', 'checkbox', 'addon', false, null),
  ]);
}

const intent = (id: string, over: Partial<Intent>): Intent => IntentSchema.parse({
  id, revision: 'fixture-1', currency: 'USD', horizonEnd: '2027-11-26T12:00:00Z', recurrencePolicy: 'no_renewal_charge',
  explicitlyConfirmed: true, confirmedAt: FIXTURE_NOW, ...over,
});
const NO_RENEWAL = intent('intent_fixture_no_renewal', {});
/** Modelled request: 1 Dec 2026 12:00 UTC, two days before the stated trial end. */
const CANCEL_AT: Instant = '2026-12-01T12:00:00Z';

export const HYBRID_FIXTURES: readonly HybridFixture[] = [
  { id: 'fitness-annual-original', title: 'Fictional Fitness Plus — Annual trial', variant: 'Original page wording', capture: fitness('a1', ORIGINAL), intent: NO_RENEWAL, now: FIXTURE_NOW, cancelRequestAt: CANCEL_AT },
  {
    id: 'fitness-annual-effective-time', title: 'Fictional Fitness Plus — Annual trial', variant: 'Cancellation effective-time wording changed',
    capture: fitness('b2', { ...ORIGINAL, effective: 'Cancellation takes effect at the time we receive your request.' }), intent: NO_RENEWAL, now: FIXTURE_NOW, cancelRequestAt: CANCEL_AT,
  },
  {
    id: 'fitness-annual-paraphrase', title: 'Fictional Fitness Plus — Annual trial', variant: 'Terms paraphrased (same meaning)',
    capture: fitness('c3', {
      renewal: 'Your free 7-day trial finishes on 3 Dec 2026. If you have not cancelled before then, the Annual plan starts on its own: $119.88 is charged on 3 Dec 2026 and again each year (next: 3 Dec 2027).',
      processing: 'We handle each cancellation request in no more than 72 hours.',
      effective: 'Your cancellation becomes effective once we finish processing it.',
      access: 'Your access continues until your trial or current billing period ends.',
    }), intent: NO_RENEWAL, now: FIXTURE_NOW, cancelRequestAt: CANCEL_AT,
  },
  {
    id: 'meal-box-intro', title: 'Fictional Meal Box — Intro plan', variant: 'Original page wording', capture: meal(),
    intent: intent('intent_fixture_meal', { recurrencePolicy: 'recurring_ok', horizonEnd: '2027-01-31T00:00:00Z', maxTotal: { currency: 'USD', minor: '5000' } }),
    now: FIXTURE_NOW, cancelRequestAt: null,
  },
];

export const fixtureById = (id: string): HybridFixture | undefined => HYBRID_FIXTURES.find((f) => f.id === id);
