/** F03: exact-phrase promise extraction. No model; paraphrase, negation, hedges and questions are skipped. */
import { describe, expect, it } from 'vitest';
import { checkRef } from '@sd/domain';
import { compileOffer, extractPromises, rulesClaims } from '../src/index.js';
import { CTX, ambiguousTrial, capture, type S } from './fixtures.js';

async function evidenceOf(snips: S[]) {
  const c = capture([{ id: 'head', role: 'heading', text: 'Annual membership' }, { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' }, ...snips]);
  return (await compileOffer(rulesClaims(c)!, c, CTX)).evidence;
}
const quotes = async (text: string, vis: 'visible' | 'suspicious' = 'visible') => extractPromises(await evidenceOf([{ id: 'terms', role: 'terms', text, vis }]));

describe('F03 extractPromises', () => {
  it('honest-trial.html wording: one cancel-anytime promise quoting the exact sentence, valid against the evidence', async () => {
    const ev = await evidenceOf([{ id: 'terms', role: 'terms', text: 'Your subscription renews automatically each month at $9.99 until you cancel. Cancel anytime in Settings before 3 Dec 2026 12:00 UTC to avoid being charged.' }]);
    const r = extractPromises(ev);
    expect(r.promises).toHaveLength(1);
    const p = r.promises[0]!;
    expect(p.kind).toBe('cancel_anytime');
    expect(p.phrase).toBe('Cancel anytime');
    expect(p.ref.evidenceId).toBe('ev_terms');
    expect(p.ref.quote).toBe('Cancel anytime in Settings before 3 Dec 2026 12:00 UTC to avoid being charged.');
    expect(checkRef(p.ref, new Map(ev.map((e) => [e.id, e])))).toEqual({ ok: true, start: p.ref.start, end: p.ref.end });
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
    const c = ambiguousTrial();
    const compiled = await compileOffer(rulesClaims(c)!, c, CTX);
    const r = extractPromises(compiled.evidence);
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
    ['Can I cancel at any time?', 'question'],
  ])('"%s" → skipped (%s)', async (text, reason) => {
    const r = await quotes(text);
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([{ evidenceId: 'ev_terms', reason }]);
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
    const ev = await evidenceOf([{ id: 'terms', role: 'terms', text: 'Cancel anytime. Cancel anytime.' }]);
    const r = extractPromises(ev);
    expect(r.promises.map((p) => [p.id, p.ref.start, p.ref.end])).toEqual([['ev_terms#0', 0, 15], ['ev_terms#1', 16, 31]]);
    const reg = new Map(ev.map((e) => [e.id, e]));
    for (const p of r.promises) expect(checkRef(p.ref, reg).ok).toBe(true);
  });

  it('deterministic: same evidence → identical output', async () => {
    const ev = await evidenceOf([{ id: 'terms', role: 'terms', text: 'You can cancel at any time. Cancel anytime in Settings.' }]);
    expect(JSON.stringify(extractPromises(ev))).toBe(JSON.stringify(extractPromises(ev)));
    expect(extractPromises(ev).promises).toHaveLength(2);
  });
});
