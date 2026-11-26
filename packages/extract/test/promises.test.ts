/** F03: exact-phrase promise extraction. No model; paraphrase, negation, hedges, scope, quotes and questions are skipped. */
import { describe, expect, it } from 'vitest';
import { CaptureResultSchema, checkRef, type CaptureResult, type ControlObs, type Snippet } from '@sd/domain';
import { compileOffer, extractPromises, rulesClaims } from '../src/index.js';
import { CTX, NOW, ambiguousTrial, capture, checkbox, radio, type S } from './fixtures.js';

type Sn = S & { controlId?: string };
/** Like fixtures.capture, plus an optional structural controlId per snippet. */
function cap(snips: Sn[], controls: ControlObs[] = []): CaptureResult {
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${'ab'.repeat(32)}`,
    capturedAt: NOW, language: 'en', title: 'Fictional checkout',
    snippets: snips.map((s, i): Snippet => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: s.vis ?? 'visible', order: i, ...(s.controlId ? { controlId: s.controlId } : {}) })),
    controls, coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}
async function run(c: CaptureResult) {
  const compiled = await compileOffer(rulesClaims(c)!, c, CTX);
  return { compiled, r: extractPromises(c, compiled.evidence) };
}
const BASE: Sn[] = [{ id: 'head', role: 'heading', text: 'Annual membership' }, { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' }];
const page = (snips: Sn[]) => capture([...BASE, ...snips]);
const quotes = async (text: string, vis: 'visible' | 'suspicious' = 'visible') => (await run(page([{ id: 'terms', role: 'terms', text, vis }]))).r;

describe('F03 extractPromises', () => {
  it('unconditional wording: one promise quoting the exact sentence, valid against the evidence', async () => {
    const { compiled, r } = await run(page([{ id: 'terms', role: 'terms', text: 'Your subscription renews automatically each month at $9.99 until you cancel. Cancel anytime in Settings.' }]));
    expect(r.promises).toHaveLength(1);
    const p = r.promises[0]!;
    expect(p.kind).toBe('cancel_anytime');
    expect(p.phrase).toBe('Cancel anytime');
    expect(p.ref.evidenceId).toBe('ev_terms');
    expect(p.ref.quote).toBe('Cancel anytime in Settings.');
    expect(checkRef(p.ref, new Map(compiled.evidence.map((e) => [e.id, e])))).toEqual({ ok: true, start: p.ref.start, end: p.ref.end });
  });

  it('honest-trial.html wording ("Cancel anytime … before 3 Dec 2026 12:00 UTC …") is time-scoped: skipped as hedged', async () => {
    const r = await quotes('Your subscription renews automatically each month at $9.99 until you cancel. Cancel anytime in Settings before 3 Dec 2026 12:00 UTC to avoid being charged.');
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason: 'hedged' }]);
  });

  it.each([
    ['You can cancel at any time.', 'You can cancel at any time'],
    ['Cancel at any time from your account page.', 'Cancel at any time'],
    ['Plans renew monthly. You can cancel anytime.', 'cancel anytime'],
  ])('exact phrase "%s" → promise (phrase %s)', async (text, phrase) => {
    const r = await quotes(text);
    expect(r.promises.map((p) => p.phrase)).toEqual([phrase]);
  });

  it('the existing ambiguous-trial fixture yields its promise; the offer fact for the effective time is unchanged', async () => {
    const { compiled, r } = await run(ambiguousTrial());
    expect(r.promises.map((p) => [p.ref.evidenceId, p.ref.quote])).toEqual([['ev_anytime', 'You can cancel anytime.']]);
    expect(compiled.offer.cancellation.effectiveOn).toMatchObject({ kind: 'observed', value: 'completion' });
  });

  it.each([
    'Cancel whenever you like.',
    'You are free to stop your membership at any point.',
    'You may cancel your plan at your convenience.',
    'Cancel any time.', // not one of the exact phrases ("any time" without "at")
    'Cancellation is possible anytime.',
    'Precancel anytimes are not a thing.',
  ])('paraphrase / near miss "%s" → no promise', async (text) => {
    expect((await quotes(text)).promises).toEqual([]);
  });

  it.each([
    ['You cannot cancel anytime during the minimum term.', 'negated'],
    ['You can not cancel at any time.', 'negated'],
    ['Members can’t cancel anytime.', 'negated'],
    ['You may not cancel at any time during the first year.', 'negated'],
    ['Cancel anytime is not available on annual plans.', 'negated'],
    ['Cancel anytime, except during the first 3 months.', 'hedged'],
    ['Cancel anytime unless you chose the annual plan.', 'hedged'],
    ['Cancel anytime, subject to our cancellation policy.', 'hedged'],
    ['Cancel anytime* in Settings.', 'hedged'],
    ['On the Monthly plan, you can cancel at any time.', 'hedged'],
    ['For UK customers, you can cancel at any time.', 'hedged'],
    ['You can cancel at any time in the UK.', 'hedged'],
    ['Cancel anytime — annual plans excluded.', 'hedged'],
    ['Cancel anytime (annual plans excepted).', 'hedged'],
    ['Cancel anytime within the first 14 days.', 'hedged'],
    ['Cancel anytime after the first 12 months.', 'hedged'],
    ['Cancel anytime during your trial.', 'hedged'],
    ['Cancel anytime before 3 Dec 2026 to avoid being charged.', 'hedged'],
    ['Cancel anytime before your trial ends.', 'hedged'],
    ['Can I cancel at any time?', 'question'],
    ['Customers say "cancel anytime" made them sign up.', 'quoted'],
    ['Our members love it: “You can cancel at any time.”', 'quoted'],
    ['“I love that you can cancel at any time.” — Jamie, verified customer', 'quoted'],
    ['I love that you can cancel at any time. — Jamie', 'quoted'],
  ])('"%s" → skipped (%s)', async (text, reason) => {
    const r = await quotes(text);
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason }]);
  });

  it('B1 repro: text attributed to another plan\'s radio is never tested against the selected plan', async () => {
    const c = cap([
      { id: 'head', role: 'heading', text: 'Choose a plan' },
      { id: 'lab_m', role: 'control_label', text: 'Monthly $9.99 per month', controlId: 'ctl_m' },
      { id: 'lab_a', role: 'control_label', text: 'Flex $14.99 per month', controlId: 'ctl_a' },
      { id: 'flex_terms', role: 'terms', text: 'Cancel anytime.', controlId: 'ctl_a' },
    ], [radio('m', 'lab_m', true), radio('a', 'lab_a', false)]);
    const { r } = await run(c);
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_flex_terms', reason: 'other_scope' }]);
  });

  it('the selected plan\'s own text is tested; unattributed text on a multi-plan page is unscoped; add-on text is another scope', async () => {
    const c = cap([
      { id: 'head', role: 'heading', text: 'Choose a plan' },
      { id: 'lab_m', role: 'control_label', text: 'Monthly $9.99 per month', controlId: 'ctl_m' },
      { id: 'm_terms', role: 'terms', text: 'Cancel anytime.', controlId: 'ctl_m' },
      { id: 'lab_a', role: 'control_label', text: 'Flex $14.99 per month', controlId: 'ctl_a' },
      { id: 'page_terms', role: 'terms', text: 'You can cancel at any time.' },
      { id: 'lab_x', role: 'control_label', text: 'Add support for $2.00 per month. You can cancel at any time.' },
    ], [radio('m', 'lab_m', true), radio('a', 'lab_a', false), checkbox('x', 'lab_x', false)]);
    const { r } = await run(c);
    expect(r.promises.map((p) => p.ref.evidenceId)).toEqual(['ev_m_terms']);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_page_terms', reason: 'unscoped' }, { evidenceId: 'ev_lab_x', reason: 'other_scope' }]);
  });

  it('B1 repro: a region heading scopes the sentence under it', async () => {
    const { r } = await run(cap([...BASE, { id: 'uk', role: 'heading', text: 'UK customers' }, { id: 'terms', role: 'terms', text: 'You can cancel at any time.' }]));
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason: 'hedged' }]);
  });

  it('a reviews heading marks the text under it as testimonial', async () => {
    const { r } = await run(cap([...BASE, { id: 'rv', role: 'heading', text: 'What our customers say' }, { id: 'terms', role: 'terms', text: 'You can cancel at any time.' }]));
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason: 'quoted' }]);
  });

  it('a hedge in another sentence of the same snippet does not block an unconditional sentence', async () => {
    const r = await quotes('You can cancel at any time. Refunds only apply to unused months.');
    expect(r.promises.map((p) => p.ref.quote)).toEqual(['You can cancel at any time.']);
  });

  it('possibly-hidden text is never read', async () => {
    const r = await quotes('Cancel anytime.', 'suspicious');
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason: 'hidden' }]);
  });

  it('the same sentence twice in one snippet yields two promises with distinct offsets (each validates)', async () => {
    const { compiled, r } = await run(page([{ id: 'terms', role: 'terms', text: 'Cancel anytime. Cancel anytime.' }]));
    expect(r.promises.map((p) => [p.id, p.ref.start, p.ref.end])).toEqual([['ev_terms#0', 0, 15], ['ev_terms#1', 16, 31]]);
    const reg = new Map(compiled.evidence.map((e) => [e.id, e]));
    for (const p of r.promises) expect(checkRef(p.ref, reg).ok).toBe(true);
  });

  it('deterministic: same capture and evidence → identical output', async () => {
    const c = page([{ id: 'terms', role: 'terms', text: 'You can cancel at any time. Cancel anytime in Settings.' }]);
    const { compiled, r } = await run(c);
    expect(JSON.stringify(extractPromises(c, compiled.evidence))).toBe(JSON.stringify(r));
    expect(r.promises).toHaveLength(2);
  });
});
