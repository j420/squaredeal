/** F18 oracle D, F16/F34 narrow. Expected answers are test-only. */
import { describe, expect, it } from 'vitest';
import { calendarMonths, money } from '@sd/domain';
import { ReceiptRecordSchema, driftCheck, reconcile, reconcileAll, type ObservedCharge, type PlanPriceSnapshot } from '../src/index.js';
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
    // Review WP5 (fail closed on the consistent side): 18:30 UTC is the modeled day in UTC but not in
    // UTC−12, and the merchant zone is not evidenced → neither "same day" nor "different day".
    const r = reconcile(charge(1499, '2027-02-26T18:30:00Z'), noZone);
    expect(r.modelConsistency).toBe('unresolved');
    expect(r.reasons).toContain('zone_not_evidenced_day_differs');
    // A whole-day observation that contains the modeled instant holds in every zone → consistent.
    const day = reconcile({ ...charge(1499, null), at: { precision: 'date', ymd: '2027-02-26', zone: 'UTC' } }, noZone);
    expect([day.modelConsistency, day.reasons]).toEqual(['consistent', ['matched_modeled_charge']]);
    // With the zone evidenced, the same instant is the modeled day → consistent (unchanged).
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro).modelConsistency).toBe('consistent');
  });

  it('review WP5: multi-zone consistency — consistent only if the window holds in every candidate zone', () => {
    const noZone = receiptFor('intro', { zone: 'missing' });
    const modeled = noZone.decision.worlds[0]?.cashflows.find((c) => c.id.endsWith('recurring#0'))?.at;
    expect(modeled).toBe('2027-02-26T10:00:00Z');
    // 10:00 UTC itself lies in the modeled day in every zone.
    expect(reconcile(charge(1499, '2027-02-26T10:00:00Z'), noZone).modelConsistency).toBe('consistent');
    // 23:00 UTC the day before is the modeled day in UTC−12 (23:30 the same day: in UTC+14), not in UTC → unresolved.
    for (const t of ['2027-02-25T23:00:00Z', '2027-02-26T23:30:00Z']) {
      const r = reconcile(charge(1499, t), noZone);
      expect([r.modelConsistency, r.reasons.includes('zone_not_evidenced_day_differs')], t).toEqual(['unresolved', true]);
    }
    // Two days away is outside the modeled day in every zone → not explained (coverage gap keeps it unresolved).
    const far = reconcile(charge(1499, '2027-02-28T12:00:00Z'), noZone);
    expect(far.modelConsistency).toBe('unresolved');
    expect(far.reasons).not.toContain('zone_not_evidenced_day_differs');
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
  it('F16: an unmatched region remains unresolved (saved region vs page region stated, missing or different)', () => {
    const us = receiptFor('intro', { region: 'US' });
    expect(us.scope.region).toBe('US'); // carried from the checked offer's stated scope at save time
    expect(intro.scope.region).toBeUndefined(); // not stated → not invented
    const changed = (region?: string | null): PlanPriceSnapshot => ({ ...snap(1799, '2027-03-01T00:00:00Z'), ...(region === undefined ? {} : { region }) });
    // Same region: compared as before (a real change is still detected).
    expect(driftCheck(changed('US'), us).verdict).toBe('price_change_detected');
    // Saved terms are region-scoped and the page states none → unresolved, never compared.
    expect(driftCheck(changed(null), us)).toMatchObject({ verdict: 'unresolved', reasons: ['region_unknown'] });
    expect(driftCheck(changed(), us)).toMatchObject({ verdict: 'unresolved', reasons: ['region_unknown'] });
    // Different region → unresolved (a GB price is not a change to US terms).
    expect(driftCheck(changed('GB'), us)).toMatchObject({ verdict: 'unresolved', reasons: ['different_region'] });
    // The page states a region and the saved record did not → cannot be matched.
    expect(driftCheck(changed('GB'), intro)).toMatchObject({ verdict: 'unresolved', reasons: ['saved_region_unknown'] });
    // Neither stated → unchanged behaviour.
    expect(driftCheck(changed(null), intro).verdict).toBe('price_change_detected');
  });
  it('F16: a stored region survives the schema round trip and a malformed one is refused', () => {
    const us = receiptFor('intro', { region: 'US' });
    expect(ReceiptRecordSchema.parse(JSON.parse(JSON.stringify(us, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)))).scope.region).toBe('US');
    expect(ReceiptRecordSchema.safeParse({ ...intro, scope: { ...intro.scope, region: '' } }).success).toBe(false);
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

describe('review WP5: an effective cancellation is an input to reconciliation (F18/F17)', () => {
  const intro = receiptFor('intro');
  const known = (at: string) => ({ kind: 'known' as const, at, provenance: 'user_report' as const });

  it('a renewal-amount charge after a reported effective cancellation is a clarification candidate, never "matches terms"', () => {
    const r = reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro, new Set(), known('2027-02-20T00:00:00Z'));
    expect([r.modelConsistency, r.reasons, r.matched]).toEqual(['discrepancy', ['after_reported_cancellation', 'no_modeled_charge_matches'], []]);
    // Without the cancellation the same charge matches the disclosed renewal.
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro).modelConsistency).toBe('consistent');
  });

  it('a charge before the cancellation still matches; same-day order matters (instant precision)', () => {
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro, new Set(), known('2027-03-10T00:00:00Z')).modelConsistency).toBe('consistent');
    // cancellation at 08:00, modeled renewal 10:00: an observed 18:30 charge is after it → not explained …
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro, new Set(), known('2027-02-26T08:00:00Z')).reasons).toContain('after_reported_cancellation');
    // … an observed 07:00 charge happened before the cancellation → explained by the renewal.
    expect(reconcile(charge(1499, '2027-02-26T07:00:00Z'), intro, new Set(), known('2027-02-26T08:00:00Z')).modelConsistency).toBe('consistent');
  });

  it('a modeled charge before the cancellation can still explain a charge observed after it (no false claim)', () => {
    const r = reconcile(charge(999, '2026-12-26T12:00:00Z'), intro, new Set(), known('2026-12-26T11:00:00Z'));
    // the fixed $9.99 charge is modeled at 10:00, before the 11:00 cancellation
    expect(r.modelConsistency).toBe('consistent');
  });

  it('an effective cancellation of unknown time: no later modeled charge explains anything (unresolved); the purchase charge still does', () => {
    const r = reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro, new Set(), { kind: 'unknown' });
    expect([r.modelConsistency, r.reasons]).toEqual(['unresolved', ['cancel_effective_time_unknown']]);
    expect(reconcile(charge(999, '2026-11-26T12:00:00Z'), intro, new Set(), { kind: 'unknown' }).modelConsistency).toBe('consistent');
  });

  it('a cancellation known only to the day: a modeled charge on that day is unresolved (order unknown), after it is not explained', () => {
    const day = { kind: 'known' as const, at: '2027-02-26T00:00:00Z', until: '2027-02-27T00:00:00Z', provenance: 'user_report' as const };
    const same = reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro, new Set(), day);
    expect([same.modelConsistency, same.reasons]).toEqual(['unresolved', ['same_day_as_reported_cancellation']]);
    const before = { ...day, at: '2027-02-25T00:00:00Z', until: '2027-02-26T00:00:00Z' };
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro, new Set(), before).reasons).toContain('after_reported_cancellation');
    const after = { ...day, at: '2027-02-27T00:00:00Z', until: '2027-02-28T00:00:00Z' };
    expect(reconcile(charge(1499, '2027-02-26T18:30:00Z'), intro, new Set(), after).modelConsistency).toBe('consistent');
  });

  it('other amounts, currencies, merchants are unaffected by the cancellation input (still unresolved for their own reasons)', () => {
    const c = known('2027-02-20T00:00:00Z');
    expect(reconcile({ ...charge(1499, '2027-02-26T18:30:00Z'), amount: money('EUR', 1499n) }, intro, new Set(), c).reasons).toEqual(['currency_mismatch_not_converted']);
    expect(reconcile({ ...charge(1499, '2027-02-26T18:30:00Z'), merchantKey: 'other-shop' }, intro, new Set(), c).reasons).toEqual(['different_merchant']);
  });
});
