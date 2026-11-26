/** F18 oracle D, F16/F34 narrow. Expected answers are test-only. */
import { describe, expect, it } from 'vitest';
import { calendarMonths, money } from '@sd/domain';
import { driftCheck, reconcile, reconcileAll, type ObservedCharge, type PlanPriceSnapshot } from '../src/index.js';
import { PURCHASE, ev, obs, receiptFor, ref, unk, usd } from './fixtures.js';

const at = (iso: string) => ({ precision: 'instant' as const, at: iso, zone: 'UTC' });
const charge = (minor: number, when: string | null, planId: string | null = 'plus_monthly'): ObservedCharge => ({
  amount: usd(minor), at: when === null ? null : at(when), merchantKey: 'fictional-streams', planId,
});

describe('F18 oracle D: (modelConsistency, intentConsistency) pair', () => {
  const intro = receiptFor('intro');

  it('disclosed rise: $14.99 during the disclosed period → consistent (recurring#0), intent SAT', () => {
    const r = reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro);
    expect(r.modelConsistency).toBe('consistent');
    expect(r.intentConsistency).toBe('SAT');
    expect(r.matched.map((m) => [m.cashflowId, m.kind, m.certain])).toEqual([['recurring#0', 'recurring', true]]);
  });

  it('the pair is never merged: user intended no renewal charge → consistent with the model, VIOL for the intent', () => {
    const noRenewal = receiptFor('intro', { intent: { recurrencePolicy: 'no_renewal_charge' } });
    const r = reconcile(charge(1499, '2027-02-26T18:30:00Z'), noRenewal);
    expect([r.modelConsistency, r.intentConsistency]).toEqual(['consistent', 'VIOL']);
  });

  it('date-only observation in the receipt zone matches the modeled day; zone unknown → unresolved', () => {
    const r = reconcile({ ...charge(1499, null), at: { precision: 'date', ymd: '2027-02-26', zone: 'UTC' } }, intro);
    expect(r.modelConsistency).toBe('consistent');
    const noZone = reconcile({ ...charge(1499, null), at: { precision: 'date', ymd: '2027-02-26', zone: null } }, intro);
    expect([noZone.modelConsistency, noZone.reasons]).toEqual(['unresolved', ['date_zone_unknown']]);
  });

  it('one-time charged again: discrepancy candidate once the purchase charge is accounted for', () => {
    const one = receiptFor('onetime');
    const res = reconcileAll([
      ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-11-26T11:00:00Z', amount: usd(1499), planLabel: 'Film pass' }, one.receiptId),
      ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T11:00:00Z', amount: usd(1499), planLabel: 'Film pass' }, one.receiptId),
    ], one);
    expect([...res.values()].map((r) => r.modelConsistency)).toEqual(['consistent', 'discrepancy']);
  });

  it('one-time charged again with an evidenced posting delay → discrepancy even without the first observation', () => {
    const one = receiptFor('onetime', { postingDelay: { kind: 'evidenced', maxSec: String(3 * 86400), refs: [ref('Charges appear within 3 days')] } });
    const r = reconcile(charge(1499, '2026-12-26T11:00:00Z', 'film_once'), one);
    expect([r.modelConsistency, r.intentConsistency, r.reasons]).toEqual(['discrepancy', 'UNK', ['no_modeled_charge_matches']]);
    // ... but a charge 2 days after purchase is within the evidenced window → consistent.
    expect(reconcile(charge(1499, '2026-11-28T11:00:00Z', 'film_once'), one).modelConsistency).toBe('consistent');
  });

  it('a later same-amount charge with NO evidenced posting delay is unresolved (could be late posting), never a discrepancy', () => {
    const one = receiptFor('onetime');
    const r = reconcile(charge(1499, '2026-12-26T11:00:00Z', 'film_once'), one);
    expect([r.modelConsistency, r.reasons]).toEqual(['unresolved', ['possible_late_posting_delay_not_evidenced']]);
  });

  it('different plan → unresolved; unknown plan → unresolved; other merchant → unresolved', () => {
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z', 'premium_yearly'), intro).reasons).toEqual(['different_plan']);
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z', null), intro).reasons).toEqual(['plan_unknown']);
    expect(reconcile({ ...charge(1499, '2027-02-26T18:30:00Z'), merchantKey: 'other-shop' }, intro).reasons).toEqual(['different_merchant']);
  });

  it('unknown date → unresolved; unknown amount → unresolved', () => {
    const r = reconcile(charge(1499, null), intro);
    expect([r.modelConsistency, r.intentConsistency, r.reasons]).toEqual(['unresolved', 'UNK', ['date_unknown']]);
    expect(reconcile({ ...charge(1499, '2027-02-26T18:30:00Z'), amount: null }, intro).reasons).toEqual(['amount_unknown']);
  });

  it('currency mismatch → unresolved, never converted', () => {
    const r = reconcile({ ...charge(1499, '2027-02-26T18:30:00Z'), amount: money('EUR', 1499n) }, intro);
    expect([r.modelConsistency, r.reasons]).toEqual(['unresolved', ['currency_mismatch_not_converted']]);
  });

  it('amount is matched exactly (no tolerance): $14.98 on the renewal day is a discrepancy candidate', () => {
    expect(reconcile(charge(1498, '2027-02-26T18:30:00Z'), intro).modelConsistency).toBe('discrepancy');
  });

  it('$14.99 in month 2 (disclosed price was $9.99) → discrepancy candidate; $9.99 that day → consistent', () => {
    expect(reconcile(charge(1499, '2026-12-26T12:00:00Z'), intro).modelConsistency).toBe('discrepancy');
    expect(reconcile(charge(999, '2026-12-26T12:00:00Z'), intro).modelConsistency).toBe('consistent');
  });

  it('saved decision without an evidenced merchant zone (coverage gap) → unresolved, never a discrepancy', () => {
    const noZone = receiptFor('intro', { zone: 'missing' });
    expect(noZone.decision.coverageComplete).toBe(false);
    expect(reconcile(charge(1498, '2027-02-26T18:30:00Z'), noZone)).toMatchObject({ modelConsistency: 'unresolved', reasons: ['model_coverage_incomplete'] });
    // a same-day exact match is still consistent with the saved model
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z'), noZone).modelConsistency).toBe('consistent');
  });

  it('outside the saved horizon → unresolved, not discrepancy', () => {
    expect(reconcile(charge(2000, '2028-01-05T00:00:00Z'), intro).reasons).toContain('outside_saved_horizon');
    const before = reconcile(charge(2000, '2026-11-20T00:00:00Z'), intro);
    expect([before.modelConsistency, before.reasons]).toEqual(['unresolved', ['outside_saved_horizon']]);
  });

  it('a budget lower bound makes an unexplained charge a definite intent VIOL (model side stays a candidate)', () => {
    const tight = receiptFor('onetime', { intent: { maxTotal: usd(2000) } });
    const res = reconcileAll([
      ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-11-26T11:00:00Z', amount: usd(1499), planLabel: 'Film pass' }, tight.receiptId),
      ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T11:00:00Z', amount: usd(1499), planLabel: 'Film pass' }, tight.receiptId),
    ], tight);
    expect([...res.values()].map((r) => [r.modelConsistency, r.intentConsistency])).toEqual([['consistent', 'SAT'], ['discrepancy', 'VIOL']]);
  });

  it('one modeled charge cannot explain two observations (duplicate charge on renewal day)', () => {
    const e1 = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T10:00:00Z', amount: usd(1499), planLabel: 'Plus monthly' });
    const e2 = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T10:05:00Z', amount: usd(1499), planLabel: 'Plus monthly' });
    const res = reconcileAll([e2, e1], intro);
    expect(res.get(e1.id)?.modelConsistency).toBe('consistent');
    expect(res.get(e2.id)?.modelConsistency).toBe('discrepancy');
  });

  it('cancellation with unknown processing: the renewal is a *possible* modeled charge → consistent but not certain; other amounts unresolved', () => {
    const cancel = {
      effectiveOn: obs('completion' as const, 'Cancellation is complete once processed'),
      processing: unk<{ maxSec: string; maxClosed: boolean }>(),
      cutoff: obs({ kind: 'after_purchase' as const, offset: calendarMonths(3) }, 'cancel before your first full-price month'),
      inclusivity: obs('before' as const, 'before'),
      accessEnd: unk<'on_request' | 'on_completion' | 'at_period_end'>(),
    };
    const r = receiptFor('intro', { cancel, plan: { optionId: 'plus_monthly', addOnIds: [], purchaseAt: PURCHASE, cancelRequestAt: '2027-02-20T10:00:00Z' } });
    expect(r.decision.worlds.some((w) => w.uncertainCharges.length > 0)).toBe(true);
    const m = reconcile(charge(1499, '2027-02-26T12:00:00Z'), r);
    expect(m.modelConsistency).toBe('consistent');
    expect(m.reasons).toEqual(['matched_possible_charge']);
    expect(m.matched.every((x) => !x.certain)).toBe(true);
    // An unexplained amount cannot be a definite discrepancy while the model has unknowns.
    expect(reconcile(charge(2222, '2027-02-26T12:00:00Z'), r).modelConsistency).toBe('unresolved');
  });
});

describe('F16/F34 Drift Watch (narrow)', () => {
  const intro = receiptFor('intro');
  const snap = (minor: number, when: string, planId: string | null = 'plus_monthly'): PlanPriceSnapshot => ({
    merchantKey: 'fictional-streams', planId, observedAt: when, period: calendarMonths(1),
    price: { kind: 'observed', value: usd(minor), refs: [ref('current price per month', 'ev_account')] },
  });
  it('undisclosed: saved $9.99/month intro, later capture shows $14.99/month during the intro → price change detected', () => {
    const d = driftCheck(snap(1499, '2026-12-30T00:00:00Z'), intro);
    expect(d.verdict).toBe('price_change_detected');
    expect(d.saved?.amount).toEqual(usd(999));
  });
  it('disclosed scheduled increase: $14.99 after the intro → consistent (disclosed_scheduled_change); $9.99 during intro → unchanged', () => {
    expect(driftCheck(snap(1499, '2027-03-01T00:00:00Z'), intro).verdict).toBe('disclosed_scheduled_change');
    expect(driftCheck(snap(999, '2026-12-30T00:00:00Z'), intro).verdict).toBe('unchanged');
  });
  it('a rise beyond the disclosed price after the intro is detected', () => {
    expect(driftCheck(snap(1799, '2027-03-01T00:00:00Z'), intro).verdict).toBe('price_change_detected');
  });
  it('unknown applicability → unresolved (unknown plan, other plan, other period, currency, non-determinate price)', () => {
    expect(driftCheck(snap(1499, '2027-03-01T00:00:00Z', null), intro).reasons).toEqual(['plan_unknown']);
    expect(driftCheck(snap(1499, '2027-03-01T00:00:00Z', 'family'), intro).reasons).toEqual(['different_plan']);
    expect(driftCheck({ ...snap(1499, '2027-03-01T00:00:00Z'), period: { unit: 'calendar_year', n: 1 } }, intro).verdict).toBe('unresolved');
    expect(driftCheck({ ...snap(1499, '2027-03-01T00:00:00Z'), price: { kind: 'observed', value: money('GBP', 1499n), refs: [ref('x')] } }, intro).reasons).toEqual(['currency_mismatch_not_converted']);
    expect(driftCheck({ ...snap(1499, '2027-03-01T00:00:00Z'), price: { kind: 'unknown', missing: 'price', reason: 'not shown' } }, intro).verdict).toBe('unresolved');
  });
  it('review M-2: observed billing period unknown ("$149.90 billed yearly" captured without period) → unresolved, not a price change', () => {
    const d = driftCheck({ ...snap(14990, '2027-03-01T00:00:00Z'), period: null }, intro);
    expect([d.verdict, d.reasons]).toEqual(['unresolved', ['observed_period_unknown']]);
  });
  it('review H-1: without an evidenced zone, a snapshot inside the zone-dependent price-change window is unresolved', () => {
    const base = { ...intro, purchaseAt: '2026-03-30T22:00:00Z' };
    const unev = { ...base, decision: { ...base.decision, zoneEvidenced: false } };
    // recurring starts +3 months: 29 Jun 22:00Z (UTC+14…+2) … 30 Jun 22:00Z (UTC); 30 Jun 10:00Z is inside
    expect(driftCheck(snap(1499, '2026-06-30T10:00:00Z'), unev).reasons).toEqual(['zone_unknown_near_saved_price_change']);
    expect(driftCheck(snap(1499, '2026-07-01T00:00:00Z'), unev).verdict).toBe('disclosed_scheduled_change');
    const ev = { ...base, decision: { ...base.decision, zone: 'UTC', zoneEvidenced: true } };
    expect(driftCheck(snap(999, '2026-06-30T10:00:00Z'), ev).verdict).toBe('unchanged');
  });
  it('saved terms with unknown recurrence → unresolved', () => {
    const weak = { ...intro, terms: { ...intro.terms, recurring: { kind: 'unknown' as const, missing: 'renewal price', reason: 'not stated' } } };
    expect(driftCheck(snap(1499, '2027-03-01T00:00:00Z'), weak).verdict).toBe('unresolved');
  });
});
