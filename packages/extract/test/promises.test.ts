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
    // WP3 (F03): "Cancel whenever you like." and "Cancel any time." are now reviewed variants (see wp3-promises.test.ts).
    'You are free to stop your membership at any point.',
    'You may cancel your plan at your convenience.',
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

  // ── re-review B: scope anywhere on the page (fail closed for page-level text) ──────────────
  const T = (text: string, role: Sn['role'] = 'terms'): Sn => ({ id: 'terms', role, text });
  it.each([
    ['heading two levels up', [{ id: 'reg', role: 'heading', text: 'UK customers' }, { id: 'sub', role: 'heading', text: 'Cancelling' }, T('You can cancel at any time.')]],
    ['region heading, other text, then a neutral heading', [{ id: 'reg', role: 'heading', text: 'Offer for UK residents' }, { id: 'x', role: 'terms', text: 'Membership renews yearly.' }, { id: 'sub', role: 'heading', text: 'Your membership' }, T('You can cancel at any time.')]],
    ['notice AFTER the text', [T('You can cancel at any time.'), { id: 'n', role: 'notice', text: 'Offer available to UK residents only.' }]],
    ['region label with role other', [{ id: 'lbl', role: 'other', text: 'UK residents:' }, T('You can cancel at any time.')]],
    ['reviews two levels up', [{ id: 'rv', role: 'heading', text: 'What people are saying' }, { id: 'sub', role: 'heading', text: 'Jamie' }, T('Cancel anytime, it was so easy!', 'other')]],
    ['testimonials heading after the text', [T('You can cancel at any time.'), { id: 'rv', role: 'heading', text: 'Testimonials' }]],
  ] as [string, Sn[]][])('%s → skipped as unscoped', async (_n, snips) => {
    const { r } = await run(cap([...BASE, ...snips]));
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason: 'unscoped' }]);
  });

  it('a reviews heading directly above, without quotation marks ("Happy members") → quoted', async () => {
    const { r } = await run(cap([...BASE, { id: 'rv', role: 'heading', text: 'Happy members' }, T('I love that I can cancel anytime.', 'other')]));
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason: 'quoted' }]);
  });

  it('plan cards without radios (two recurring prices): page-level text is unscoped', async () => {
    const { r } = await run(cap([
      { id: 'head', role: 'heading', text: 'Plans' }, { id: 'c1', role: 'price', text: 'Basic $9.99 per month.' }, { id: 'c2', role: 'price', text: 'Flex $14.99 per month.' }, T('Cancel anytime.'),
    ]));
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason: 'unscoped' }]);
  });

  it('the selected plan\'s own card text is unscoped when a page-wide audience/region notice exists; a plan named "UK Basic" alone is fine', async () => {
    const page2 = (label: string, notice: Sn | null) => cap([
      { id: 'head', role: 'heading', text: 'Choose a plan' },
      { id: 'lab_m', role: 'control_label', text: label, controlId: 'ctl_m' },
      { id: 'm_terms', role: 'terms', text: 'Cancel anytime.', controlId: 'ctl_m' },
      { id: 'lab_a', role: 'control_label', text: 'Flex $14.99 per month', controlId: 'ctl_a' },
      ...(notice ? [notice] : []),
    ], [radio('m', 'lab_m', true), radio('a', 'lab_a', false)]);
    for (const text of ['Offer available to UK residents only.', 'Offer for business accounts.']) {
      const { r } = await run(page2('Basic $9.99 per month', { id: 'n', role: 'notice', text }));
      expect(r.promises, text).toEqual([]);
      expect(r.skipped, text).toEqual([{ evidenceId: 'ev_m_terms', reason: 'unscoped' }]);
    }
    const plain = await run(page2('UK Basic $9.99 per month', null));
    expect(plain.r.promises.map((p) => p.ref.evidenceId)).toEqual(['ev_m_terms']);
    const withNotice = await run(page2('UK Basic $9.99 per month', { id: 'n', role: 'notice', text: 'Offer available to UK residents only.' }));
    expect(withNotice.r.promises).toEqual([]);
  });

  it('still extracted: one plan with an optional add-on price; a single radio with page-level text; the selected card\'s own text', async () => {
    const addOn = await run(cap([...BASE, { id: 'lab_x', role: 'control_label', text: 'Add support for $2.00 per month' }, T('You can cancel at any time.')], [checkbox('x', 'lab_x', false)]));
    expect(addOn.r.promises.map((p) => p.ref.evidenceId)).toEqual(['ev_terms']);
    const single = await run(cap([{ id: 'head', role: 'heading', text: 'Plan' }, { id: 'lab_m', role: 'control_label', text: 'Monthly $9.99 per month', controlId: 'ctl_m' }, T('Cancel anytime.')], [radio('m', 'lab_m', true)]));
    expect(single.r.promises.map((p) => p.ref.evidenceId)).toEqual(['ev_terms']);
    const card = await run(cap([
      { id: 'head', role: 'heading', text: 'Choose a plan' },
      { id: 'lab_m', role: 'control_label', text: 'Monthly $9.99 per month', controlId: 'ctl_m' },
      { id: 'm_terms', role: 'terms', text: 'Cancel anytime.', controlId: 'ctl_m' },
      { id: 'lab_a', role: 'control_label', text: 'Flex $14.99 per month', controlId: 'ctl_a' },
    ], [radio('m', 'lab_m', true), radio('a', 'lab_a', false)]));
    expect(card.r.promises.map((p) => p.ref.evidenceId)).toEqual(['ev_m_terms']);
    // "accounts"/"orders" are not an audience on their own (demo banner); only "for … accounts" scopes.
    const banner = await run(cap([...BASE, { id: 'bn', role: 'notice', text: 'Fictional demo store — no real payments, no real accounts.' }, T('You can cancel at any time.')]));
    expect(banner.r.promises.map((p) => p.ref.evidenceId)).toEqual(['ev_terms']);
    const forAccounts = await run(cap([...BASE, { id: 'bn', role: 'notice', text: 'Offer for business accounts.' }, T('You can cancel at any time.')]));
    expect(forAccounts.r.promises).toEqual([]);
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
// ── final review, blocker 2: qualified accounts/orders and the promise's own snippet ─────────
describe('F03 extractPromises: final-review leaks are skipped, honest wording still extracts', () => {
  const T2 = (text: string, role: Sn['role'] = 'terms'): Sn => ({ id: 'terms', role, text });
  const Y = 'You can cancel at any time.';
  it.each([
    ['Business accounts only (same snippet)', [T2('Business accounts only. Cancel anytime.')]],
    ['Business accounts only (heading)', [{ id: 'h', role: 'heading', text: 'Business accounts only' }, T2(Y)]],
    ['Accounts in the UK (heading)', [{ id: 'h', role: 'heading', text: 'Accounts in the UK' }, T2(Y)]],
    ['Accounts in Britain (heading)', [{ id: 'h', role: 'heading', text: 'Accounts in Britain' }, T2(Y)]],
    ['Orders shipped to Scotland (notice)', [{ id: 'h', role: 'notice', text: 'Orders shipped to Scotland' }, T2(Y)]],
    ['Enterprise accounts can cancel anytime', [T2('Enterprise accounts can cancel anytime.')]],
    ['New accounts (heading)', [{ id: 'h', role: 'heading', text: 'New accounts' }, T2(Y)]],
    ['accounts opened after … (same snippet)', [T2('Cancel anytime. Applies to accounts opened after 1 Jan 2026.')]],
    ['Residents of Scotland (heading)', [{ id: 'h', role: 'heading', text: 'Residents of Scotland' }, T2(Y)]],
    ['region in another terms snippet', [T2(Y), { id: 'el', role: 'terms', text: 'Available to UK residents only.' }]],
    ['region in a price snippet', [{ id: 'pr2', role: 'price', text: 'Price shown for Canada.' }, T2(Y)]],
    ['audience in the promise\'s own snippet', [T2('Offer valid for students. Cancel anytime.')]],
    ['What people are saying (heading directly above)', [{ id: 'rv', role: 'heading', text: 'What people are saying' }, T2('Cancel anytime, it was so easy!', 'other')]],
  ] as [string, Sn[]][])('%s → no promise', async (_n, snips) => {
    const { r } = await run(cap([...BASE, ...snips]));
    expect(r.promises).toEqual([]);
    expect(r.skipped.length).toBeGreaterThan(0);
  });

  it('still extracted: selected card text, selected label, a selected "UK" label, a single radio, honest page-level wording; the demo banner does not block', async () => {
    const plans = (extra: Sn[], mLabel = 'Monthly $9.99 per month') => cap([
      { id: 'head', role: 'heading', text: 'Choose a plan' },
      { id: 'lab_m', role: 'control_label', text: mLabel, controlId: 'ctl_m' },
      { id: 'lab_a', role: 'control_label', text: 'Flex $14.99 per month', controlId: 'ctl_a' },
      ...extra,
    ], [radio('m', 'lab_m', true), radio('a', 'lab_a', false)]);
    const ids = async (c: CaptureResult) => (await run(c)).r.promises.map((p) => p.ref.evidenceId);
    expect(await ids(plans([{ id: 'm_terms', role: 'terms', text: 'Cancel anytime.', controlId: 'ctl_m' }]))).toEqual(['ev_m_terms']);
    expect(await ids(plans([], 'Monthly $9.99 per month. Cancel anytime.'))).toEqual(['ev_lab_m']);
    expect(await ids(plans([{ id: 'm_terms', role: 'terms', text: 'Cancel anytime.', controlId: 'ctl_m' }], 'UK Monthly $9.99 per month'))).toEqual(['ev_m_terms']);
    expect(await ids(cap([{ id: 'head', role: 'heading', text: 'Plan' }, { id: 'lab_m', role: 'control_label', text: 'Monthly $9.99 per month', controlId: 'ctl_m' }, T2('Cancel anytime.')], [radio('m', 'lab_m', true)]))).toEqual(['ev_terms']);
    expect(await ids(cap([...BASE, T2(Y)]))).toEqual(['ev_terms']);
    expect(await ids(cap([...BASE, { id: 'bn', role: 'notice', text: 'Fictional demo store — no real payments, no real accounts.' }, T2(Y)]))).toEqual(['ev_terms']);
  });
});
