/**
 * F45 Cross-Merchant Commitment Optimizer: comparability, ranking by selected criteria, unknown is
 * never ranked (never zero), and output independent of input order. Synthetic, fictional offers.
 * compare.ts is imported directly (index.ts re-export is added at merge by its owner).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { calendarDays, calendarMonths, minorOf, money, type Currency, type Fact, type Money, type Offer } from '@sd/domain';
import { compareOffers, MAX_COMPARE_OFFERS, type CompareOfferInput } from '../src/compare.js';
import { EngineInputError } from '../src/types.js';
import { C_S, caseCIntent, caseCOffer, intent, obs, offer, option, unk, usd } from './fixtures.js';

const NOW = '2026-11-26T00:00:00Z';
const eur = (n: number) => money('EUR', BigInt(n));

/** One-time box from a fictional merchant. */
const box = (id: string, price: Money, over: { qty?: number; extra?: Fact<Money>; merchant?: string } = {}): CompareOfferInput => ({
  offer: offer({
    id, scope: { merchantKey: over.merchant ?? `fictional-${id}`, observedAt: NOW, language: 'en', zone: obs('UTC', 'all times are UTC') },
    options: [option('box', {
      quantity: obs(over.qty ?? 1, over.qty === 3 ? 'three boxes' : 'one box'),
      dueNow: obs(price, `${price.currency} ${price.minor} one-time box`),
      ...(over.extra ? { extraFees: over.extra } : {}),
    })],
  }),
});
const oneBox = intent({ maxTotal: usd(3000), recurrencePolicy: 'no_auto_enrolment', quantity: { op: 'eq', n: 1 } });
const anyQty = intent({ maxTotal: usd(3000), recurrencePolicy: 'no_auto_enrolment' });

describe('F45 compareOffers', () => {
  it('ranks two comparable USD offers by worst-case total, with evidence quotes for every figure', () => {
    const r = compareOffers({ offers: [box('shop_a', usd(2699)), box('shop_b', usd(2450))], intent: oneBox, now: NOW, criteria: { sameEntitlement: true } });
    expect(r.notComparable).toEqual([]);
    expect(r.ranked.map((x) => [x.entryId, x.rank, x.worstTotal.value.minor])).toEqual([['shop_b/box', 1, '2450'], ['shop_a/box', 2, '2699']]);
    expect(r.basis).toEqual({ currency: 'USD', purchaseAt: NOW, horizonEnd: oneBox.horizonEnd, quantity: 1, billing: 'one-time', region: 'not_stated' });
    for (const x of r.ranked) {
      expect(x.worstTotal.refs.map((f) => f.quote)).toContain(`USD ${x.worstTotal.value.minor} one-time box`);
      expect(x.dueNow.refs.length).toBeGreaterThan(0);
      expect(x.quantity.refs.map((f) => f.quote)).toEqual(['one box']);
      expect(x.billing.refs.length).toBeGreaterThan(0);
      expect(x.planBasis).toBe('fewest_changes_meeting_intent');
      expect(x.changes).toBe(0);
    }
  });

  it('a EUR offer is kept separate (no conversion), even when its number is smaller', () => {
    const r = compareOffers({ offers: [box('shop_a', usd(2699)), box('shop_eu', eur(100))], intent: oneBox, now: NOW });
    expect(r.ranked.map((x) => x.entryId)).toEqual(['shop_a/box']);
    expect(r.notComparable.map((x) => x.entryId)).toEqual(['shop_eu/box']);
    expect(r.notComparable[0]?.reasons.map((x) => x.code)).toContain('currency_differs');
    expect(r.notComparable[0]?.reasons.find((x) => x.code === 'currency_differs')?.detail).toMatch(/EUR, not USD; no conversion/);
  });

  it('an offer with an unknown fee is kept separate and never ranked cheaper (unknown is never 0)', () => {
    const cheapButUnknown = box('shop_u', usd(100), { extra: unk('shipping not shown') });
    const r = compareOffers({ offers: [box('shop_a', usd(2699)), cheapButUnknown], intent: oneBox, now: NOW });
    expect(r.ranked.map((x) => x.entryId)).toEqual(['shop_a/box']);
    const u = r.notComparable.find((x) => x.entryId === 'shop_u/box');
    expect(u?.reasons.map((x) => x.code)).toEqual(['amount_unknown', 'total_unknown']);
    expect(u?.reasons[0]?.fields).toEqual(['option:box.extraFees']);
    // Nothing in the result carries a zero or the known part as the unknown offer's total.
    expect(JSON.stringify(u)).not.toMatch(/"minor"/);
  });

  it('quantity 1 vs 3 is not comparable unless a quantity is chosen', () => {
    const offers = [box('shop_a', usd(2699)), box('shop_c', usd(6000), { qty: 3 })];
    const free = compareOffers({ offers, intent: anyQty, now: NOW });
    expect(free.ranked).toEqual([]);
    expect(free.basis.quantity).toBeNull();
    expect(free.notComparable.map((x) => [x.entryId, x.reasons.map((y) => y.code)])).toEqual([['shop_a/box', ['quantity_differs']], ['shop_c/box', ['quantity_differs']]]);
    // The intent's 'eq 1' quantity, or an explicit pin, picks the compared quantity; the other stays separate.
    const one = compareOffers({ offers, intent: oneBox, now: NOW });
    expect(one.ranked.map((x) => x.entryId)).toEqual(['shop_a/box']);
    expect(one.notComparable.map((x) => x.entryId)).toEqual(['shop_c/box']);
    const three = compareOffers({ offers, intent: anyQty, now: NOW, criteria: { basis: { quantity: 3 } } });
    expect(three.ranked.map((x) => x.entryId)).toEqual(['shop_c/box']);
  });

  it('different billing structures are not comparable unless one is chosen', () => {
    const monthly = { offer: { ...caseCOffer(obs('at_period_end', 'keep access until the trial ends')), id: 'shop_m' } };
    const r = compareOffers({ offers: [box('shop_a', usd(2699)), monthly], intent: anyQty, now: NOW });
    expect(r.ranked).toEqual([]);
    expect(r.notComparable.every((x) => x.reasons.some((y) => y.code === 'billing_differs'))).toBe(true);
    const pinned = compareOffers({ offers: [box('shop_a', usd(2699)), monthly], intent: anyQty, now: NOW, criteria: { basis: { billing: 'one-time' } } });
    expect(pinned.ranked.map((x) => x.entryId)).toEqual(['shop_a/box']);
  });

  it('selected criteria order the ranking; ties share a rank and fall back to the entry id', () => {
    // Both monthly offers model $0 in the horizon; shop_c needs one change (a cancel request), shop_x none.
    const needsCancel = { offer: { ...caseCOffer(obs('at_period_end', 'keep access until the trial ends')), id: 'shop_c' } };
    const base = caseCOffer(obs('at_period_end', 'keep access until the trial ends'));
    const later = obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase' as const, offset: calendarDays(60) } }, 'first charge after 60 days');
    const noChange = { offer: { ...base, id: 'shop_x', options: base.options.map((o) => ({ ...o, recurring: later })) } };
    const it0 = caseCIntent();
    const byTotal = compareOffers({ offers: [noChange, needsCancel], intent: it0, now: C_S, criteria: { order: ['worst_total'] } });
    expect(byTotal.notComparable).toEqual([]);
    expect(byTotal.ranked.map((x) => [x.entryId, x.rank, x.tiedWithPrevious, x.worstTotal.value.minor, x.changes])).toEqual([
      ['shop_c/trial', 1, false, '0', 1], ['shop_x/trial', 1, true, '0', 0],
    ]);
    expect(byTotal.ranked[0]?.plan.cancelRequestAt).not.toBeNull();
    expect(byTotal.ranked[0]?.changeRefs.map((f) => f.quote)).toContain('before the trial expires');
    const byChanges = compareOffers({ offers: [needsCancel, noChange], intent: it0, now: C_S });
    expect(byChanges.order).toEqual(['worst_total', 'changes']);
    expect(byChanges.ranked.map((x) => [x.entryId, x.rank])).toEqual([['shop_x/trial', 1], ['shop_c/trial', 2]]);
  });

  it('an offer with no plan meeting the intent is ranked on its as-selected total, after any number of changes', () => {
    const r = compareOffers({ offers: [box('shop_a', usd(2699)), box('shop_b', usd(3500))], intent: oneBox, now: NOW, criteria: { order: ['changes', 'worst_total'], sameEntitlement: true } });
    const b = r.ranked.find((x) => x.entryId === 'shop_b/box');
    expect(b?.planBasis).toBe('as_selected');
    expect(b?.changes).toBeNull();
    expect(r.ranked.map((x) => x.entryId)).toEqual(['shop_a/box', 'shop_b/box']);
  });

  it('a search cut short by a cap is marked search_incomplete, never "no plan meets the intent"', () => {
    const c = { offer: { ...caseCOffer(obs('at_period_end', 'keep access until the trial ends')), id: 'shop_c' } };
    const full = compareOffers({ offers: [c], intent: caseCIntent(), now: C_S });
    expect(full.ranked[0]?.changes).toBe(1);
    expect(full.ranked[0]?.searchComplete).toBe(true);
    expect(full.ranked[0]?.noPlanReason).toBeNull();
    // One candidate only: the never-cancel baseline, which renews; the cancel plan is never tried.
    const capped = compareOffers({ offers: [c], intent: caseCIntent(), now: C_S, limits: { maxCandidatePlans: 1 } });
    const r = capped.ranked[0];
    expect(r?.changes).toBeNull();
    expect(r?.searchComplete).toBe(false);
    expect(r?.noPlanReason).toBe('search_incomplete');
    expect(r?.planBasis).toBe('as_selected');
    // A complete search that finds nothing says so explicitly.
    const none = compareOffers({ offers: [box('shop_b', usd(3500))], intent: oneBox, now: NOW });
    expect([none.ranked[0]?.changes, none.ranked[0]?.searchComplete, none.ranked[0]?.noPlanReason]).toEqual([null, true, 'none_meets_intent']);
  });

  it('caller errors throw; untrusted offer content never throws', () => {
    const a = box('shop_a', usd(2699));
    expect(() => compareOffers({ offers: [a, a], intent: oneBox, now: NOW })).toThrow(EngineInputError);
    expect(() => compareOffers({ offers: Array.from({ length: MAX_COMPARE_OFFERS + 1 }, (_, i) => box(`shop_${i}`, usd(100))), intent: oneBox, now: NOW })).toThrow(EngineInputError);
    expect(() => compareOffers({ offers: [a], intent: oneBox, now: NOW, criteria: { order: ['worst_total', 'worst_total'] } })).toThrow(EngineInputError);
    const missingOption = compareOffers({ offers: [{ ...a, optionId: 'nope' }], intent: oneBox, now: NOW });
    expect(missingOption.notComparable[0]?.reasons.map((x) => x.code)).toEqual(['invalid_input']);
    const stale = box('shop_s', usd(100));
    stale.offer.scope = { ...stale.offer.scope, validTo: '2026-01-01T00:00:00Z' };
    expect(compareOffers({ offers: [stale], intent: oneBox, now: NOW }).notComparable[0]?.reasons.map((x) => x.code)).toEqual(['stale']);
  });
});

// ── Properties (fixed seed) ─────────────────────────────────────────────────────────────────
type Spec = { cur: Currency; minor: number; qty: 1 | 3; fee: 'none' | 'known' | 'unknown'; monthly: boolean };
const specArb: fc.Arbitrary<Spec> = fc.record({
  cur: fc.constantFrom<Currency>('USD', 'USD', 'EUR'), minor: fc.integer({ min: 0, max: 5000 }), qty: fc.constantFrom<1 | 3>(1, 3),
  fee: fc.constantFrom<Spec['fee']>('none', 'known', 'unknown'), monthly: fc.boolean(),
});
function build(i: number, s: Spec): CompareOfferInput {
  const m = money(s.cur, BigInt(s.minor));
  const extra: Fact<Money> = s.fee === 'none' ? { kind: 'not_applicable', refs: [{ evidenceId: 'ev_gen', quote: 'included' }] }
    : s.fee === 'known' ? obs(money(s.cur, 499n), 'shipping 4.99') : unk('shipping');
  const b = box(`gen_${i}`, m, { qty: s.qty, extra });
  if (!s.monthly) return b;
  const o = b.offer;
  return { offer: { ...o, options: o.options.map((x) => ({ ...x, recurring: obs({ amount: m, period: calendarMonths(1), first: { kind: 'after_purchase' as const, offset: calendarDays(30) } }, 'then monthly') })) } as Offer };
}
const SEED = 20261126;

// Explicit per-suite timeout (review): slow real-engine runs under a loaded CI worker; the global unit timeout is unchanged.
describe('F45 properties', { timeout: 60_000 }, () => {
  it('output is independent of input order', () => {
    fc.assert(fc.property(fc.array(specArb, { minLength: 1, maxLength: 5 }), fc.boolean(), fc.integer({ min: 0, max: 1_000_000 }), (specs, eqIntent, salt) => {
      const offers = specs.map((s, i) => build(i, s));
      const shuffled = [...offers].map((o, i) => ({ o, k: (i * 7919 + salt) % 104729 })).sort((a, b) => a.k - b.k).map((x) => x.o);
      const it0 = eqIntent ? oneBox : anyQty;
      const a = compareOffers({ offers, intent: it0, now: NOW });
      const b = compareOffers({ offers: shuffled, intent: it0, now: NOW });
      const c = compareOffers({ offers: [...offers].reverse(), intent: it0, now: NOW });
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      expect(JSON.stringify(c)).toBe(JSON.stringify(a));
    }), { seed: SEED, numRuns: 60 });
  }, 20_000);

  it('unknown is never 0: offers with an unknown amount or another currency are never ranked; ranked totals are ≥ the known due-now', () => {
    fc.assert(fc.property(fc.array(specArb, { minLength: 1, maxLength: 5 }), (specs) => {
      const r = compareOffers({ offers: specs.map((s, i) => build(i, s)), intent: oneBox, now: NOW });
      expect(r.ranked.length + r.notComparable.length).toBe(specs.length);
      for (const x of r.ranked) {
        const s = specs[Number(x.offerId.slice(4))];
        expect(s?.fee).not.toBe('unknown');
        expect(s?.cur).toBe('USD');
        expect(minorOf(x.worstTotal.value)).toBeGreaterThanOrEqual(BigInt(s?.minor ?? 0) + (s?.fee === 'known' ? 499n : 0n));
        expect(x.worstTotal.refs.length).toBeGreaterThan(0);
      }
      for (const x of r.notComparable) expect(x.reasons.length).toBeGreaterThan(0);
      // Ranked order respects the criterion.
      for (let i = 1; i < r.ranked.length; i++) {
        const p = r.ranked[i - 1], q = r.ranked[i];
        if (p && q) expect(minorOf(p.worstTotal.value) <= minorOf(q.worstTotal.value)).toBe(true);
      }
    }), { seed: SEED, numRuns: 60 });
  }, 20_000);

  it('replacing a known fee with unknown never moves an offer into the ranking', () => {
    fc.assert(fc.property(fc.array(specArb, { minLength: 1, maxLength: 4 }), fc.nat(), (specs, k) => {
      const i = k % specs.length;
      const before = compareOffers({ offers: specs.map((s, j) => build(j, s)), intent: oneBox, now: NOW });
      const weaker = specs.map((s, j) => (j === i ? { ...s, fee: 'unknown' as const } : s));
      const after = compareOffers({ offers: weaker.map((s, j) => build(j, s)), intent: oneBox, now: NOW });
      expect(after.ranked.some((x) => x.offerId === `gen_${i}`)).toBe(false);
      // Other offers may become rankable (the weakened offer no longer splits the basis), but
      // offers ranked both times keep their relative order.
      const both = before.ranked.map((x) => x.entryId).filter((id) => after.ranked.some((y) => y.entryId === id));
      expect(after.ranked.map((x) => x.entryId).filter((id) => both.includes(id))).toEqual(both);
    }), { seed: SEED, numRuns: 40 });
  }, 20_000);
});
