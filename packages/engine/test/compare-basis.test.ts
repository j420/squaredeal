/**
 * F45 comparability basis beyond currency/quantity/billing (WP8): region scope, entitlement
 * (different benefits are never ranked together without the user's own confirmation) and
 * comparable figure assumptions. Synthetic, fictional offers only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { obs, offer, option, intent, usd, caseCIntent, caseCOffer, C_S } from './fixtures.js';
import { REGION_NOT_CHECKED, compareOffers, type CompareOfferInput } from '../src/compare.js';
import { EngineInputError } from '../src/types.js';

const NOW = '2026-11-26T00:00:00Z';
const oneBox = intent({ maxTotal: usd(3000), recurrencePolicy: 'no_auto_enrolment', quantity: { op: 'eq', n: 1 } });
const box = (id: string, minor: number, o: { merchant?: string; region?: string; label?: string } = {}): CompareOfferInput => ({
  offer: offer({
    id,
    scope: { merchantKey: o.merchant ?? `fictional-${id}`, ...(o.region ? { region: o.region } : {}), observedAt: NOW, language: 'en', zone: obs('UTC', 'all times are UTC') },
    options: [{ ...option('box', { quantity: obs(1, 'one box'), dueNow: obs(usd(minor), `$${minor} one-time box`) }), label: o.label ?? 'One box' }],
  }),
});
const codes = (r: ReturnType<typeof compareOffers>, entry: string) => r.notComparable.find((x) => x.entryId === entry)?.reasons.map((x) => x.code);
const SAME = { sameEntitlement: true } as const;

describe('F45 region scope', () => {
  it('US vs GB (same currency) is never ranked together; a pin ranks one region only', () => {
    const offers = [box('a', 2000, { region: 'US' }), box('b', 1500, { region: 'GB' })];
    const r = compareOffers({ offers, intent: oneBox, now: NOW, criteria: SAME });
    expect(r.ranked).toEqual([]);
    expect(r.basis.region).toBeNull();
    expect(codes(r, 'a/box')).toEqual(['region_differs']);
    expect(codes(r, 'b/box')).toEqual(['region_differs']);
    expect(r.notComparable[0]?.reasons[0]?.detail).toBe('The selected offers state different regions (GB, US); choose one region to compare.');
    const us = compareOffers({ offers, intent: oneBox, now: NOW, criteria: { ...SAME, basis: { region: 'US' } } });
    expect(us.ranked.map((x) => x.entryId)).toEqual(['a/box']);
    expect(codes(us, 'b/box')).toEqual(['region_differs']);
  });

  it('a region stated by some offers only: the unstated ones are region_unknown, never assumed to match', () => {
    const r = compareOffers({ offers: [box('a', 2000, { region: 'US' }), box('b', 1500, { region: 'US' }), box('c', 100)], intent: oneBox, now: NOW, criteria: SAME });
    expect(r.basis.region).toBe('US');
    expect(r.ranked.map((x) => x.entryId)).toEqual(['b/box', 'a/box']);
    expect(codes(r, 'c/box')).toEqual(['region_unknown']);
  });

  it('no offer states a region: ranked, with the basis and an explicit assumption saying so', () => {
    const r = compareOffers({ offers: [box('a', 2000), box('b', 1500)], intent: oneBox, now: NOW, criteria: SAME });
    expect(r.basis.region).toBe('not_stated');
    expect(r.ranked.map((x) => x.entryId)).toEqual(['b/box', 'a/box']);
    expect(r.assumptions).toContain(REGION_NOT_CHECKED);
    // Either direction: a stated region removes that assumption.
    const us = compareOffers({ offers: [box('a', 2000, { region: 'US' }), box('b', 1500, { region: 'US' })], intent: oneBox, now: NOW, criteria: SAME });
    expect(us.basis.region).toBe('US');
    expect(us.assumptions).not.toContain(REGION_NOT_CHECKED);
  });

  it('review (integrator): a missing or empty revision never makes two offers share an entitlement', () => {
    const page = (id: string, rev: string | undefined, minor: number): CompareOfferInput => {
      const b = box(id, minor, { merchant: 'store.example', label: 'Fictional store' });
      const o: Record<string, unknown> = { ...b.offer, selectedOptionId: 'main', options: b.offer.options.map((x) => ({ ...x, id: 'main' })) };
      if (rev === undefined) delete o.revision; else o.revision = rev;
      return { offer: o as CompareOfferInput['offer'] };
    };
    for (const rev of ['', undefined]) {
      const r = compareOffers({ offers: [page('meal', rev, 2000), page('gym', rev, 1500)], intent: oneBox, now: NOW });
      expect(r.ranked).toEqual([]);
      expect(codes(r, 'meal/main')).toEqual(['entitlement_unconfirmed']);
      expect(codes(r, 'gym/main')).toEqual(['entitlement_unconfirmed']);
    }
  });

  it('review (integrator): the region assumption names only the compared group, not offers set aside', () => {
    const two = { ...box('c', 1, { region: 'GB' }) };
    const c: CompareOfferInput = { offer: { ...two.offer, options: two.offer.options.map((x) => ({ ...x, quantity: obs(2, 'two boxes') })) } };
    const r = compareOffers({ offers: [box('a', 2000), box('b', 1500), c], intent: oneBox, now: NOW, criteria: SAME });
    expect(codes(r, 'c/box')).toEqual(['quantity_differs']);
    expect(r.assumptions).toContain(REGION_NOT_CHECKED);
    expect(REGION_NOT_CHECKED).toMatch(/compared together/);
    expect(REGION_NOT_CHECKED).not.toMatch(/selected offer/);
  });

  it('an invalid region pin is a caller error', () => {
    expect(() => compareOffers({ offers: [box('a', 1)], intent: oneBox, now: NOW, criteria: { basis: { region: '' } } })).toThrow(EngineInputError);
  });
});

describe('F45 non-comparable benefits stay separate', () => {
  it('different merchants are not ranked without the user’s confirmation; with it they are', () => {
    const offers = [box('a', 2000), box('b', 1500)];
    const r = compareOffers({ offers, intent: oneBox, now: NOW });
    expect(r.ranked).toEqual([]);
    expect(codes(r, 'a/box')).toEqual(['entitlement_unconfirmed']);
    expect(codes(r, 'b/box')).toEqual(['entitlement_unconfirmed']);
    expect(compareOffers({ offers, intent: oneBox, now: NOW, criteria: { sameEntitlement: false } }).ranked).toEqual([]);
    expect(compareOffers({ offers, intent: oneBox, now: NOW, criteria: SAME }).ranked.map((x) => x.entryId)).toEqual(['b/box', 'a/box']);
  });

  it('the same merchant, option and add-ons (two observations of one plan) rank without confirmation; a different option label does not', () => {
    const same = [box('a', 2000, { merchant: 'fictional-one' }), box('b', 1500, { merchant: 'fictional-one' })];
    expect(compareOffers({ offers: same, intent: oneBox, now: NOW }).ranked.map((x) => x.entryId)).toEqual(['b/box', 'a/box']);
    const tiers = [box('a', 2000, { merchant: 'fictional-one', label: 'One box' }), box('b', 1500, { merchant: 'fictional-one', label: 'One box (lite)' })];
    expect(compareOffers({ offers: tiers, intent: oneBox, now: NOW }).ranked).toEqual([]);
  });

  it('review B1: same merchant host, no plan id, same option id and label, different pages → entitlement_unconfirmed', () => {
    // Single-option pages on one host compile to option 'main' with the first heading as its label.
    const page = (id: string, rev: string, minor: number): CompareOfferInput => {
      const b = box(id, minor, { merchant: 'store.example', label: 'Fictional store' });
      return { offer: { ...b.offer, revision: rev, selectedOptionId: 'main', options: b.offer.options.map((x) => ({ ...x, id: 'main' })) } };
    };
    const meal = page('meal', 'sha256:meal', 2000), gym = page('gym', 'sha256:gym', 1500);
    const r = compareOffers({ offers: [meal, gym], intent: oneBox, now: NOW });
    expect(r.ranked).toEqual([]);
    expect(codes(r, 'meal/main')).toEqual(['entitlement_unconfirmed']);
    expect(codes(r, 'gym/main')).toEqual(['entitlement_unconfirmed']);
    // The same captured page saved twice (same revision) is the same thing; an evidenced shared plan id is too.
    expect(compareOffers({ offers: [meal, page('meal2', 'sha256:meal', 2100)], intent: oneBox, now: NOW }).ranked).toHaveLength(2);
    const plan = (x: CompareOfferInput): CompareOfferInput => ({ offer: { ...x.offer, scope: { ...x.offer.scope, planId: 'basic-box' } } });
    expect(compareOffers({ offers: [plan(meal), plan(gym)], intent: oneBox, now: NOW }).ranked).toHaveLength(2);
    // Different evidenced plan ids: never the same thing without the user's confirmation.
    expect(compareOffers({ offers: [plan(meal), { offer: { ...gym.offer, scope: { ...gym.offer.scope, planId: 'gym-pass' } } }], intent: oneBox, now: NOW }).ranked).toEqual([]);
  });

  it('the confirmation is a caller-supplied boolean only (never read from page text)', () => {
    expect(() => compareOffers({ offers: [box('a', 1)], intent: oneBox, now: NOW, criteria: { sameEntitlement: 'yes' as unknown as boolean } })).toThrow(EngineInputError);
  });
});

// Explicit per-suite timeout (review): slow real-engine runs under a loaded CI worker; the global unit timeout is unchanged.
describe('F45 comparable assumptions', { timeout: 60_000 }, () => {
  it('total first: an offer with no plan meeting the intent is not ranked by total against offers whose figures meet it', () => {
    // b ($35.00) is over the $30 budget: its figure is "as selected"; a meets the intent.
    const offers = [box('a', 2699), box('b', 3500), box('c', 100)];
    const r = compareOffers({ offers: [offers[0]!, { offer: { ...offers[1]!.offer } }], intent: oneBox, now: NOW, criteria: SAME });
    expect(r.ranked.map((x) => [x.entryId, x.planBasis])).toEqual([['a/box', 'fewest_changes_meeting_intent']]);
    expect(codes(r, 'b/box')).toEqual(['assumptions_differ']);
    // Changes first: "none found" already sorts after any number of changes, so both are ranked.
    const byChanges = compareOffers({ offers: offers.slice(0, 2), intent: oneBox, now: NOW, criteria: { ...SAME, order: ['changes', 'worst_total'] } });
    expect(byChanges.ranked.map((x) => x.entryId)).toEqual(['a/box', 'b/box']);
    // Every figure "as selected" (none meets the intent): one assumption, ranked.
    const none = compareOffers({ offers: [box('b', 3500), box('d', 4000)], intent: oneBox, now: NOW, criteria: SAME });
    expect(none.ranked.map((x) => x.entryId)).toEqual(['b/box', 'd/box']);
  });

  it('changes compared: a plan search cut short is not ranked against a complete one', () => {
    const base = caseCOffer(obs('at_period_end', 'keep access until the trial ends'));
    const c = { offer: { ...base, id: 'shop_c' } };
    // Same plan plus a free optional extra: more candidate plans, so a cap of 6 cuts this search only.
    const extra = { offer: { ...base, id: 'shop_x', addOns: [{ id: 'extra', label: 'Extra', amount: obs(usd(0), 'the extra is free'), appliesTo: 'each_charge' as const, optional: obs(true, 'optional extra'), initiallySelected: false }] } };
    const full = compareOffers({ offers: [c, extra], intent: caseCIntent(), now: C_S });
    expect(full.ranked.map((x) => [x.entryId, x.searchComplete, x.changes])).toEqual([['shop_c/trial', true, 1], ['shop_x/trial', true, 1]]);
    const mixed = compareOffers({ offers: [c, extra], intent: caseCIntent(), now: C_S, limits: { maxCandidatePlans: 6 } });
    expect(mixed.ranked.map((x) => [x.entryId, x.searchComplete])).toEqual([['shop_c/trial', true]]);
    expect(codes(mixed, 'shop_x/trial')).toEqual(['assumptions_differ']);
    expect(mixed.notComparable[0]?.reasons[0]?.detail).toMatch(/plan search for this offer was cut short/);
    // Total only (changes not compared): the incomplete search does not change the question asked.
    const totalOnly = compareOffers({ offers: [c, extra], intent: caseCIntent(), now: C_S, limits: { maxCandidatePlans: 6 }, criteria: { order: ['worst_total'] } });
    expect(totalOnly.ranked).toHaveLength(2);
    // Every search cut short: one assumption shared by all, ranked.
    const capped = compareOffers({ offers: [c, extra], intent: caseCIntent(), now: C_S, limits: { maxCandidatePlans: 1 } });
    expect(capped.ranked.every((x) => !x.searchComplete)).toBe(true);
    expect(capped.ranked).toHaveLength(2);
  });
});

// Explicit per-suite timeout (review): slow real-engine runs under a loaded CI worker; the global unit timeout is unchanged.
describe('F45 order independence with the new basis dimensions (property)', { timeout: 60_000 }, () => {
  it('ranking and reasons do not depend on input order', () => {
    const arb = fc.array(fc.record({ minor: fc.integer({ min: 0, max: 5000 }), region: fc.constantFrom(undefined, 'US', 'GB'), merchant: fc.constantFrom('m1', 'm2'), same: fc.boolean() }), { minLength: 1, maxLength: 5 });
    fc.assert(fc.property(arb, fc.boolean(), (xs, confirm) => {
      const offers = xs.map((x, i) => box(`o${i}`, x.minor, { merchant: x.merchant, ...(x.region ? { region: x.region } : {}) }));
      const crit = confirm ? SAME : {};
      const a = compareOffers({ offers, intent: oneBox, now: NOW, criteria: crit });
      const b = compareOffers({ offers: [...offers].reverse(), intent: oneBox, now: NOW, criteria: crit });
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      // Ranked entries always share one region and (unless confirmed) one entitlement.
      expect(new Set(a.ranked.map((r) => offers.find((o) => `${o.offer.id}/box` === r.entryId)?.offer.scope.region ?? '-')).size).toBeLessThanOrEqual(1);
      if (!confirm) expect(new Set(a.ranked.map((r) => r.merchantKey)).size).toBeLessThanOrEqual(1);
    }), { seed: 20261127, numRuns: 150 });
  });
});
