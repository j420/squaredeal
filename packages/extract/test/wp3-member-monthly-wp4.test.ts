/**
 * Round 4 (integrator decision): the definite min-term/exit-fee path is disabled; everything below
 * still holds and is now true for every page. Original round-3 note follows.
 *
 * F10 (WP3) against WP4's member-monthly-a AS THE REAL CAPTURE READS IT (wp3-wp4-real.ts, dumped from
 * the built store in real Chromium). Under the round-3 residual rule the page's other text — the
 * "Order date: …" line, "next payment <date>" in the summary, the demo banner's "no real payments" —
 * carries digits / cost words the term and fee rules did not read, so the fee and term stay unknown and
 * no in-term total is definite ("Depends"). That is the documented F10 coverage boundary, not a bug to
 * tune away. The definite $130 / $180 / $240 path is proven on a page whose every such token is read
 * (storeMemberMonthly, wp3-member-monthly.test.ts).
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX } from './fixtures.js';
import { WP4_REAL_CAPTURED_AT, wp4MemberMonthlyReal } from './wp3-wp4-real.js';

const ctx = { ...CTX, now: WP4_REAL_CAPTURED_AT };
async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, ctx)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-02-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: WP4_REAL_CAPTURED_AT };
async function decide(c: CaptureResult, at: string) {
  const offer = await compile(c);
  return evaluate({ offer, intent, now: WP4_REAL_CAPTURED_AT, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: WP4_REAL_CAPTURED_AT, cancelRequestAt: at }] });
}

describe('F10 WP4 member-monthly-a, real captured text', () => {
  it('schedule and cancellation facts are read; fee and term are stated-but-not-checked (unknown)', async () => {
    const o = await compile(wp4MemberMonthlyReal());
    const opt = o.options[0];
    expect(opt?.recurring).toMatchObject({ kind: 'observed', value: { amount: { minor: '2000' }, period: { unit: 'calendar_month', n: 1 }, first: { kind: 'after_purchase' } } });
    expect(o.cancellation.effectiveOn).toMatchObject({ kind: 'observed', value: 'request' });
    // Round 4: stated on the page, recorded as not checked (never "not stated").
    expect(opt?.exitFee).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
    expect(opt?.minimumTermPeriods).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
  });

  for (const at of ['2026-12-16T00:00:00Z', '2027-05-16T00:00:00Z', '2027-11-16T00:00:00Z']) {
    it(`request ${at}: no definite total, never SUPPORTED (the panel shows "Depends")`, async () => {
      const d = await decide(wp4MemberMonthlyReal(), at);
      expect(d.worlds.every((w) => w.total === null)).toBe(true);
      expect(d.state).toBe('UNRESOLVED');
    });
  }

  for (const preset of ['remove-price', 'change-total'] as const) {
    it(`${preset}: no definite total`, async () => {
      const d = await decide(wp4MemberMonthlyReal(preset), '2026-12-16T00:00:00Z');
      expect(d.worlds.every((w) => w.total === null)).toBe(true);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    });
  }

  it('round 4: even with every other line stripped, the fee and term are never definite', async () => {
    const c = wp4MemberMonthlyReal();
    const stripped: CaptureResult = {
      ...c,
      snippets: c.snippets.filter((s) => !/^Order date:|^Then:|^Minimum term:|no real payments|never collects|Payment details|Secure checkout|\(demo only\)|^Read the subscription terms/.test(s.text))
        .map((s) => (s.text === '$20.00/month, 12-month minimum term' ? { ...s, text: '$20.00/month' } : s)),
    };
    const o = await compile(stripped);
    expect(o.options[0]?.exitFee.kind).toBe('unknown');
    expect(o.options[0]?.minimumTermPeriods.kind).toBe('unknown');
  });
});
