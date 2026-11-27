/**
 * F21 "Irrelevant FAQ rejected": a public shipping FAQ with no subscription terms, put through
 * C1 → C2 → the real validator with a labelled FAKE generator (test-only, not real inference) whose
 * replies are plausible but off-topic, yields zero accepted items, no pack and nothing to export.
 */
import { describe, expect, it } from 'vitest';
import { PUBLIC_CORPUS } from '@sd/ai-cloud';
import { assemblePack, packExportFile, runC1, runC2 } from '../src/logic.js';
import { documentHasPolicyTerms } from '../src/deps.js';
import { FAKE_C1_FAQ, FAKE_C2_FAQ, fakeGenerator } from './fake-generator.js';

const FAQ = PUBLIC_CORPUS.find((d) => d.id === 'fictional-parcel-shipping-faq-v1')!;
const FIT = PUBLIC_CORPUS[0]!;
const clock = () => Date.parse('2026-11-26T10:00:00Z');
const NOW = '2026-11-26T10:00:00Z';

describe('F21 irrelevant public document (fake adapter, not real inference)', () => {
  it('the FAQ is allowlisted, synthetic and states no subscription terms', () => {
    expect(FAQ).toBeDefined();
    expect(FAQ.title).toMatch(/synthetic/);
    expect(FAQ.text).not.toMatch(/subscri|renew|cancel|trial|membership/i);
  });

  it('every off-topic item is rejected; no pack is assembled; export is refused', async () => {
    const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1_FAQ, C2_generateTestCandidates: FAKE_C2_FAQ });
    const c1 = await runC1(gen, 'gemini-3.5-flash-lite', FAQ, clock);
    expect(c1.validation!.accepted).toEqual([]);
    expect(c1.validation!.facts.every((f) => !f.ok)).toBe(true);
    const c2 = await runC2(gen, 'gemini-3.5-flash-lite', FAQ, c1.validation!.accepted, clock);
    expect(c2.validation!.accepted).toEqual([]);
    const p = await assemblePack(FAQ, c1, c2, NOW);
    expect(p).toEqual({ ok: false, issues: ['no_relevant_terms'] });
    expect(packExportFile(p)).toEqual({ ok: false, reason: 'not_built' });
    // Before C2 has run, relevance is not decided: neutral 'no_validated_terms', still no pack.
    const early = await assemblePack(FAQ, c1, null, NOW);
    expect(early).toEqual({ ok: false, issues: ['no_validated_terms'] });
    expect(packExportFile(early)).toEqual({ ok: false, reason: 'not_built' });
  });

  it('relevance lexicon (keyword heuristic): every PUBLIC_CORPUS doc has its expected relevance', () => {
    const expected: Record<string, boolean> = {
      'fictional-fitness-plus-terms-v1': true, 'fictional-meal-box-terms-v1': true, 'fictional-parcel-shipping-faq-v1': false,
    };
    expect(PUBLIC_CORPUS.map((d) => d.id).sort()).toEqual(Object.keys(expected).sort()); // a new doc must declare its relevance here
    for (const d of PUBLIC_CORPUS) expect(documentHasPolicyTerms(d.text), d.id).toBe(expected[d.id]);
  });

  it('integrator: each stem alone makes text relevant; fullwidth, soft-hyphen and zero-width forms cannot hide one', async () => {
    const { RELEVANCE_STEMS } = await import('../src/deps.js');
    const one: Record<string, string> = {
      subscri: 'Subscribers get early access.', membership: 'Gym membership is monthly.', plan: 'Pick a plan.', recurring: 'Recurring charges apply.',
      billed: 'You are billed yearly.', billing: 'Billing happens on the 1st.', renew: 'It renews each year.', 'auto-renew': 'Plans auto-renew.',
      cancel: 'You can cancel anytime.', unsubscrib: 'Unsubscribe in settings.', terminat: 'Termination is free.', trial: 'Start a free trial.',
    };
    for (const stem of RELEVANCE_STEMS) expect(one[stem], `test string for stem ${stem}`).toBeDefined();
    for (const t of Object.values(one)) expect(documentHasPolicyTerms(t), t).toBe(true);
    for (const t of ['Ｓｕｂｓｃｒｉｐｔｉｏｎ terms.', 'Sub\u00ADscription terms.', 'Re\u200Bnewal is automatic.', 'You may resubscribe later.', 'Nonrenewal notice.'])
      expect(documentHasPolicyTerms(t), JSON.stringify(t)).toBe(true);
  });

  it('relevance lexicon: paraphrased subscription terms → relevant; generic or shipping text with broad words → not', () => {
    for (const t of [
      'Your plan continues every month until you stop it.',
      'You are billed each year on the date you joined.',
      'Recurring charges apply after the free trial.',
      'You may terminate the agreement at any time.',
      'To unsubscribe, use the link in your account page.',
      'Memberships auto-renew unless switched off.',
    ]) expect(documentHasPolicyTerms(t), t).toBe(true);
    for (const t of [
      FAQ.text,
      'Only available to customers in selected regions. Items are sold as seen.', // broad scope.region words do not count
      'See the explanation of our planet-friendly packaging. Orders are processed within 2 days.',
      'Industrial parcels and recancelled-free returns ship within 2 days.', // a stem inside a word does not count
    ]) expect(documentHasPolicyTerms(t), t).toBe(false);
  });

  it('blocking review: FIT (a real subscription-terms doc) is never "not relevant" — (a) C1 returns no facts, (b) C1 cites real sentences under wrong keys (all quote_off_topic)', async () => {
    expect(documentHasPolicyTerms(FIT.text)).toBe(true);
    expect(documentHasPolicyTerms(FAQ.text)).toBe(false);
    const cases = {
      a: { clauseFacts: [], ambiguities: [] },
      b: { clauseFacts: [
        { key: 'cancellation.accessEnd', value: 'at_period_end', quote: 'Cancellation requests are processed within 72 hours of receipt.' },
        { key: 'scope.region', value: 'US', quote: 'A cancellation takes effect when processing is complete.' },
      ], ambiguities: [] },
    };
    for (const [name, c1Reply] of Object.entries(cases)) {
      const gen = fakeGenerator({ C1_interpretPublicPolicy: c1Reply, C2_generateTestCandidates: { scenarioCandidates: [] } });
      const c1 = await runC1(gen, 'gemini-3.5-flash-lite', FIT, clock);
      expect(c1.validation!.accepted, name).toEqual([]);
      if (name === 'b') expect(c1.validation!.facts.every((f) => !f.ok && f.reasons.every((r) => r === 'quote_off_topic')), name).toBe(true);
      const c2 = await runC2(gen, 'gemini-3.5-flash-lite', FIT, [], clock);
      const p = await assemblePack(FIT, c1, c2, NOW);
      expect(p, name).toEqual({ ok: false, issues: ['no_validated_terms'] });
      expect(packExportFile(p)).toEqual({ ok: false, reason: 'not_built' });
    }
  });

  it('review: a RELEVANT document whose C1 quotes are made up is "no_validated_terms", never "not relevant"; no export', async () => {
    const gen = fakeGenerator({
      C1_interpretPublicPolicy: { clauseFacts: [
        { key: 'renewal.automatic', value: true, quote: 'The membership renews automatically every single month forever.' },
        { key: 'cancellation.processingMaxHours', value: 72, quote: 'Cancellations are processed within 72 hours of receipt by our team.' },
      ], ambiguities: [] },
      C2_generateTestCandidates: { scenarioCandidates: [] },
    });
    const c1 = await runC1(gen, 'gemini-3.5-flash-lite', FIT, clock);
    expect(c1.validation!.accepted).toEqual([]);
    expect(c1.validation!.facts.flatMap((f) => f.reasons)).toContain('quote_not_found');
    const c2 = await runC2(gen, 'gemini-3.5-flash-lite', FIT, [], clock);
    const p = await assemblePack(FIT, c1, c2, NOW);
    expect(p).toEqual({ ok: false, issues: ['no_validated_terms'] });
    expect(packExportFile(p)).toEqual({ ok: false, reason: 'not_built' });
  });

  it('control: a relevant document with zero C1 facts but accepted C2 candidates is not refused as irrelevant', async () => {
    const gen = fakeGenerator({
      C1_interpretPublicPolicy: { clauseFacts: [], ambiguities: [] },
      C2_generateTestCandidates: { scenarioCandidates: [{ template: 'cancel_timing', variables: { requestAnchor: 'trial_end', requestOffsetSec: '-86400', processingSec: '259200', hypothesis: null }, evidenceQuotes: ['Unless cancelled, the membership renews automatically at $119.88 per year when the trial ends.', 'Cancellation requests are processed within 72 hours of receipt.'], rationale: 'One day before the trial ends.' }] },
    });
    const c1 = await runC1(gen, 'gemini-3.5-flash-lite', FIT, clock);
    const c2 = await runC2(gen, 'gemini-3.5-flash-lite', FIT, [], clock);
    expect(c2.validation!.accepted.length).toBe(1);
    const p = await assemblePack(FIT, c1, c2, NOW);
    expect(p.ok ? [] : p.issues).not.toContain('no_relevant_terms');
  });
});
