import { describe, expect, it } from 'vitest';
import { deriveStatus } from '../src/index.js';
import { PURCHASE, RID, ev, receiptFor, usd } from './fixtures.js';

describe('F17 event-sourced status', () => {
  it('no events → DRAFT; offer/selection only → still DRAFT', () => {
    expect(deriveStatus([]).flags).toEqual(['DRAFT']);
    expect(deriveStatus([ev({ eventType: 'OFFER_OBSERVED' }), ev({ eventType: 'SELECTION_VERIFIED' })]).flags).toEqual(['DRAFT']);
  });

  it("'request received' keeps the cancellation open: CANCEL_REQUESTED, never effective", () => {
    const s = deriveStatus([
      ev({ eventType: 'CONFIRMATION_OBSERVED', occurredAt: PURCHASE }),
      ev({ eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2027-01-10T09:00:00Z' }),
    ]);
    expect(s.flags).toContain('CANCEL_REQUESTED');
    expect(s.flags).toContain('ACTIVE_OBSERVED');
    expect(s.flags).not.toContain('CANCEL_EFFECTIVE_OBSERVED');
    expect(s.cancelEffectiveAt).toBeNull();
  });

  it('only CANCEL_EFFECTIVE_OBSERVED advances completion; user_report is labelled', () => {
    const eff = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-11T09:00:00Z', source: 'user_report' });
    const s = deriveStatus([ev({ eventType: 'CONFIRMATION_OBSERVED', occurredAt: PURCHASE }), ev({ eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2027-01-10T09:00:00Z' }), eff]);
    expect(s.flags).toEqual(['CANCEL_EFFECTIVE_OBSERVED']);
    expect(s.cancelEffectiveAt).toBe('2027-01-11T09:00:00Z');
    expect(s.timeline.find((t) => t.event.id === eff.id)?.provenance).toBe('user_report');
  });

  it('simulated events are excluded from real receipts (and admitted only in demo mode)', () => {
    const sim = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-11T09:00:00Z', source: 'simulated' });
    const real = deriveStatus([sim]);
    expect(real.flags).not.toContain('CANCEL_EFFECTIVE_OBSERVED');
    expect(real.warnings).toContainEqual({ kind: 'simulated_excluded', id: sim.id });
    expect(deriveStatus([sim], { mode: 'demo' }).flags).toContain('CANCEL_EFFECTIVE_OBSERVED');
  });

  it('duplicates (same dedupeKey, same content) collapse; same key with different content is a reviewable conflict', () => {
    const a = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T12:00:00Z', amount: usd(999), dedupeKey: 'stmt-1' });
    const dup = { ...a, id: 'evt_dupl00001', observedAt: '2026-12-02T00:00:00Z' };
    const s = deriveStatus([a, dup, a]);
    expect(s.timeline).toHaveLength(1);
    expect(s.warnings).toEqual([]);
    const other = { ...dup, amount: usd(1499) };
    const c = deriveStatus([a, other]);
    expect(c.timeline.map((t) => t.event.id)).toEqual([a.id]);
    expect(c.warnings).toContainEqual({ kind: 'dedupe_conflict', dedupeKey: 'stmt-1', keptId: a.id, otherIds: [other.id] });
    expect(c.flags).toContain('NEEDS_EVIDENCE');
  });

  it('corrections append and supersede (never overwrite); the original stays visible', () => {
    const wrong = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-11T09:00:00Z', observedAt: '2027-01-11T10:00:00Z' });
    const fixed = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-12T09:00:00Z', observedAt: '2027-01-12T10:00:00Z', supersedes: wrong.id });
    const s = deriveStatus([fixed, wrong]);
    expect(s.cancelEffectiveAt).toBe('2027-01-12T09:00:00Z');
    expect(s.timeline.map((t) => [t.event.id, t.supersededBy])).toEqual([[wrong.id, fixed.id], [fixed.id, null]]);
    // Withdrawal: CORRECTION_RECORDED superseding the effective event re-opens the cancellation.
    const withdraw = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-01-13T00:00:00Z', supersedes: fixed.id });
    const req = ev({ eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2027-01-10T09:00:00Z' });
    const w = deriveStatus([wrong, fixed, withdraw, req]);
    expect(w.flags).toContain('CANCEL_REQUESTED');
    expect(w.flags).not.toContain('CANCEL_EFFECTIVE_OBSERVED');
  });

  it('a correction recorded before its target, or of an unknown event, is not applied and needs evidence', () => {
    const target = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T12:00:00Z', amount: usd(999), observedAt: '2027-01-05T00:00:00Z' });
    const early = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-01-01T00:00:00Z', supersedes: target.id });
    const dangling = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-01-06T00:00:00Z', supersedes: 'evt_doesnotexist' });
    const s = deriveStatus([target, early, dangling]);
    expect(s.timeline.find((t) => t.event.id === target.id)?.supersededBy).toBeNull();
    expect(s.warnings.map((w) => w.kind).sort()).toEqual(['dangling_supersedes', 'invalid_supersedes_order']);
    expect(s.flags).toContain('NEEDS_EVIDENCE');
  });

  it('out-of-order events are sorted by occurredAt; unknown times are a separate group, never interleaved', () => {
    const late = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T12:00:00Z', amount: usd(1499), observedAt: '2027-02-27T00:00:00Z' });
    const early = ev({ eventType: 'CONFIRMATION_OBSERVED', occurredAt: PURCHASE, observedAt: '2027-03-01T00:00:00Z' });
    const unknownT = ev({ eventType: 'REFUND_OBSERVED', occurredAt: null, amount: usd(100), observedAt: '2026-12-01T00:00:00Z' });
    const s = deriveStatus([late, unknownT, early]);
    expect(s.timeline.map((t) => t.event.id)).toEqual([early.id, late.id]);
    expect(s.timeUnknown.map((t) => t.event.id)).toEqual([unknownT.id]);
  });

  it('an effective cancellation with unknown time, or two conflicting effective times, needs evidence', () => {
    const s = deriveStatus([ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: null })]);
    expect(s.flags).toEqual(['CANCEL_EFFECTIVE_OBSERVED', 'NEEDS_EVIDENCE']);
    const c = deriveStatus([ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-11T09:00:00Z' }), ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-14T09:00:00Z' })]);
    expect(c.cancelEffectiveAt).toBeNull();
    expect(c.flags).toContain('NEEDS_EVIDENCE');
  });

  it('invalid and foreign-receipt events are not trusted', () => {
    const r = receiptFor('intro');
    const foreign = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T12:00:00Z', amount: usd(999) }, 'rcpt_someotherreceipt');
    const s = deriveStatus([{ nonsense: true }, foreign], { receipt: r });
    expect(s.timeline).toEqual([]);
    expect(s.warnings).toEqual(expect.arrayContaining([{ kind: 'invalid_event', count: 1 }, { kind: 'foreign_receipt', id: foreign.id }]));
  });

  it('with the receipt: disclosed renewal → RENEWAL_OBSERVED; unexplained → DISCREPANCY_CANDIDATE; refunded → RESOLVED_OBSERVED; cancelled AND charged coexist', () => {
    const r = receiptFor('intro');
    const ren = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T15:00:00Z', amount: usd(1499), planLabel: 'Plus monthly' });
    const s = deriveStatus([ev({ eventType: 'CONFIRMATION_OBSERVED', occurredAt: PURCHASE }), ren], { receipt: r });
    expect(s.flags).toEqual(['ACTIVE_OBSERVED', 'RENEWAL_OBSERVED']);
    expect(s.timeline.find((t) => t.event.id === ren.id)?.reconciliation?.modelConsistency).toBe('consistent');
    // $14.99 in month 2 (while $9.99 was disclosed) is not explained by the saved model.
    const early = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T15:00:00Z', amount: usd(1499), planLabel: 'Plus monthly' });
    const eff = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2026-12-20T00:00:00Z' });
    const d = deriveStatus([early, eff], { receipt: r });
    expect(d.flags).toEqual(['CANCEL_EFFECTIVE_OBSERVED', 'DISCREPANCY_CANDIDATE']);
    const refund = ev({ eventType: 'REFUND_OBSERVED', occurredAt: '2027-01-02T00:00:00Z', amount: usd(1499) });
    expect(deriveStatus([early, refund], { receipt: r }).flags).toEqual(['ACTIVE_OBSERVED', 'RESOLVED_OBSERVED']);
  });

  it('RID fixture sanity', () => { expect(receiptFor('intro').receiptId).toBe(RID); });
});
