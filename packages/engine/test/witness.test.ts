/**
 * F01/F04 witness metric and tie-break (pure engine). Synthetic fictional fixtures only.
 * The witness for a constraint is the enumerated violating world with the lexicographically
 * smallest (edits, deltaSec, worldId); these tests pin each component of that order.
 */
import { describe, expect, it } from 'vitest';
import { evaluate, type EngineDecision } from '../src/index.js';
import { B_NOW, alts, caseBCancellation, caseBOffer, intent, obs, offer, option, usd } from './fixtures.js';

const verify = (o: ReturnType<typeof caseBOffer>, cancelRequestAt: string | null): EngineDecision =>
  evaluate({ offer: o, intent: intent({ horizonEnd: '2027-06-01T00:00:00Z' }), now: B_NOW, plans: [{ optionId: o.selectedOptionId, addOnIds: [], purchaseAt: B_NOW, cancelRequestAt }] });

describe('F04 witness metric: fewest edits, then time distance, then world id', () => {
  it('a smaller processing delay wins over a lexicographically earlier world id (deltaSec before worldId)', () => {
    // Completion-effective: delays 86400, 86401 and 259200 all violate (edits 1 each). By world id
    // alone "d=259200" sorts before "d=86400"; the metric must still pick the 24 h world.
    const d = verify(caseBOffer({ effectiveOn: obs('completion') }), '2026-12-02T12:00:00Z');
    const viol = d.worlds.filter((w) => w.constraints.recurrence.verdict === 'VIOL').map((w) => w.worldId).sort();
    expect(viol[0]).toContain('d=259200');
    const w = d.witnesses.find((x) => x.constraintId === 'recurrence');
    expect(w?.worldId).toContain('d=86400');
    expect(w?.metric).toEqual({ edits: 1, deltaSec: '86400', worldId: w?.worldId });
  });

  it('a world needing no assumed delay (0 edits) wins over a delayed one', () => {
    // Cancelling after the renewal: every delay violates, including d=0 (no processing-delay edit).
    const d = verify(caseBOffer({ effectiveOn: obs('request') }), '2026-12-04T00:00:00Z');
    const w = d.witnesses.find((x) => x.constraintId === 'recurrence');
    expect(w?.definite).toBe(true);
    expect(w?.metric).toEqual({ edits: 0, deltaSec: '0', worldId: w?.worldId });
    expect(w?.worldId).toMatch(/\|d=(0|-)$/);
  });

  it('equal (edits, deltaSec): the smaller world id wins, independent of the order readings are listed in', () => {
    // No cancellation: both readings of today's price renew (edits 0, deltaSec 0) — an exact metric tie.
    const mk = (order: 'lo-hi' | 'hi-lo') => offer({
      options: [option('annual', {
        dueNow: order === 'lo-hi'
          ? alts([['lo', usd(0), 'wording'], ['hi', usd(100), 'wording']])
          : alts([['hi', usd(100), 'wording'], ['lo', usd(0), 'wording']]),
        recurring: caseBOffer().options[0]!.recurring,
      })],
      cancellation: caseBCancellation(),
    });
    const a = verify(mk('lo-hi'), null);
    const b = verify(mk('hi-lo'), null);
    const tied = a.worlds.filter((w) => w.constraints.recurrence.verdict === 'VIOL');
    expect(tied.length).toBeGreaterThanOrEqual(2);
    const smallest = tied.map((w) => w.worldId).sort()[0];
    const wa = a.witnesses.find((x) => x.constraintId === 'recurrence');
    const wb = b.witnesses.find((x) => x.constraintId === 'recurrence');
    expect(wa?.metric).toEqual({ edits: 0, deltaSec: '0', worldId: smallest });
    expect(wa?.worldId).toBe(smallest);
    expect(wb).toEqual(wa);
  });
});
