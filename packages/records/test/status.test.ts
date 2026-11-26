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
    // Review M-5: both versions stay visible, both marked as conflicting.
    expect(c.timeline.map((t) => [t.event.id, t.conflict])).toEqual([[a.id, true], [other.id, true]]);
    expect(c.warnings).toContainEqual({ kind: 'dedupe_conflict', dedupeKey: 'stmt-1', keptId: a.id, otherIds: [other.id] });
    expect(c.flags).toContain('NEEDS_EVIDENCE');
  });

  it('corrections append and supersede (never overwrite); the original stays visible', () => {
    const wrong = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-11T09:00:00Z', observedAt: '2027-01-11T10:00:00Z' });
    const fixed = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-12T09:00:00Z', observedAt: '2027-01-12T10:00:00Z', supersedes: wrong.id });
    const s = deriveStatus([fixed, wrong]);
    expect(s.cancelEffectiveAt).toBe('2027-01-12T09:00:00Z');
    expect(s.timeline.map((t) => [t.event.id, t.supersededBy])).toEqual([[wrong.id, fixed.id], [fixed.id, null]]);
    // Withdrawing the replacement restores what it replaced (review M-1: chains resolve) …
    const withdraw = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-01-13T00:00:00Z', supersedes: fixed.id });
    const req = ev({ eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2027-01-10T09:00:00Z' });
    const w = deriveStatus([wrong, fixed, withdraw, req]);
    expect(w.cancelEffectiveAt).toBe('2027-01-11T09:00:00Z');
    expect(w.timeline.find((t) => t.event.id === wrong.id)?.supersededBy).toBeNull();
    // … and withdrawing the original as well re-opens the cancellation.
    const withdrawAll = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-01-14T00:00:00Z', supersedes: wrong.id });
    const w2 = deriveStatus([wrong, fixed, withdraw, req, withdrawAll]);
    expect(w2.flags).toContain('CANCEL_REQUESTED');
    expect(w2.flags).not.toContain('CANCEL_EFFECTIVE_OBSERVED');
  });

  it('review M-1: a correction withdrawing a correction restores the original (E, C1⊃E, C2⊃C1 → E in effect)', () => {
    const e = ev({ eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2027-01-10T09:00:00Z', observedAt: '2027-01-10T10:00:00Z' });
    const c1 = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-01-11T00:00:00Z', supersedes: e.id });
    const c2 = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-01-12T00:00:00Z', supersedes: c1.id });
    expect(deriveStatus([e, c1]).flags).toEqual(['DRAFT']);
    expect(deriveStatus([e, c1, c2]).flags).toEqual(['CANCEL_REQUESTED']);
    // replace a charge, then withdraw the replacement → the original charge is back
    const r = receiptFor('intro');
    const ch = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T12:00:00Z', amount: usd(1499), planLabel: 'Plus monthly', observedAt: '2027-02-27T00:00:00Z' });
    const rep = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T12:00:00Z', amount: usd(999), planLabel: 'Plus monthly', observedAt: '2027-02-28T00:00:00Z', supersedes: ch.id });
    const wd = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-03-01T00:00:00Z', supersedes: rep.id });
    const s3 = deriveStatus([ch, rep, wd], { receipt: r });
    expect(s3.flags).toEqual(['ACTIVE_OBSERVED', 'RENEWAL_OBSERVED']);
  });

  it('review M-5: conflicting versions under one dedupeKey support no renewal/discrepancy claim', () => {
    const r = receiptFor('intro');
    const a = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T12:00:00Z', amount: usd(1499), planLabel: 'Plus monthly', dedupeKey: 'stmt-9' });
    const b = { ...a, id: 'evt_conflictb001', observedAt: '2027-03-02T00:00:00Z', amount: usd(2499) };
    const s2 = deriveStatus([a, b], { receipt: r });
    expect(s2.flags).toEqual(['NEEDS_EVIDENCE']);
    expect(s2.timeline.every((t) => t.conflict && t.reconciliation === null)).toBe(true);
  });

  it('review L-5: a user report superseding an observation is flagged', () => {
    const o = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T12:00:00Z', amount: usd(1499), observedAt: '2027-02-27T00:00:00Z' });
    const u = ev({ eventType: 'CORRECTION_RECORDED', observedAt: '2027-02-28T00:00:00Z', supersedes: o.id, source: 'user_report' });
    expect(deriveStatus([o, u]).warnings).toContainEqual({ kind: 'user_report_overrides_observation', id: u.id, target: o.id });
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
