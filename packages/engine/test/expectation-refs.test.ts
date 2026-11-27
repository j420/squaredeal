/**
 * F15 + F25: each expectation check carries the exact evidence refs it rests on, collected
 * deterministically from the deciding worlds (synthetic fixtures only).
 */
import { describe, expect, it } from 'vitest';
import { evaluate, reconcileExpectations, type ExpectationCheck } from '../src/index.js';
import {
  A_NOW, B_NOW, caseAIntent, caseAOffer, caseBIntent, caseBOffer, caseBPlan, obs, scope,
} from './fixtures.js';

const quotes = (c: ExpectationCheck | undefined): string[] => (c?.refs ?? []).map((r) => r.quote);
const row = (xs: ExpectationCheck[], id: ExpectationCheck['constraintId']) => xs.find((x) => x.constraintId === id);

describe('F15 expectation refs (engine)', () => {
  it('a recurrence mismatch cites the renewal clause and the cancellation timing it rests on — never unrelated facts', () => {
    const d = evaluate({ offer: caseBOffer({ effectiveOn: obs('completion', 'cancellation is effective once processed') }), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    expect(d.state).toBe('VIOLATION_FOUND');
    const checks = reconcileExpectations(d);
    const rec = row(checks, 'recurrence');
    expect(rec?.status).toBe('mismatch');
    expect(quotes(rec)).toEqual(expect.arrayContaining(['then $119.88/year', 'cancellation is effective once processed', 'may take up to 72 hours', 'cancel before your trial ends']));
    // The renewal verdict does not rest on today's price or on access wording.
    expect(quotes(rec)).not.toContain('$0.00 due today');
    expect(quotes(rec)).not.toContain('keep access until the trial ends');
  });

  it('a quantity mismatch cites the option quantity quote only', () => {
    const d = evaluate({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW });
    const q = row(reconcileExpectations(d), 'quantity');
    expect(q?.status).toBe('mismatch');
    expect(quotes(q)).toEqual(['three boxes']);
  });

  it('a consistent row cites the evidence of every relevant world (honest request-effective trial)', () => {
    const d = evaluate({ offer: caseBOffer({ effectiveOn: obs('request', 'cancellation is effective when you request it') }), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const rec = row(reconcileExpectations(d), 'recurrence');
    expect(rec?.status).toBe('consistent');
    expect(quotes(rec)).toEqual(expect.arrayContaining(['cancellation is effective when you request it', 'cancel before your trial ends']));
  });

  it('an uncertain row that is uncertain only through coverage (unevidenced time zone, every world met) cites nothing', () => {
    const noZone = { ...caseBOffer({ effectiveOn: obs('request') }), scope: { merchantKey: scope.merchantKey, observedAt: scope.observedAt, language: 'en' } };
    const d = evaluate({ offer: noZone, intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    expect(d.coverage.complete).toBe(false);
    const rec = row(reconcileExpectations(d), 'recurrence');
    expect(rec?.status).toBe('uncertain');
    expect(d.worlds.every((w) => w.constraints.recurrence.verdict === 'SAT')).toBe(true);
    expect(rec?.refs).toEqual([]);
  });

  it('refs are canonical: deduplicated and sorted, identical across runs', () => {
    const run = () => reconcileExpectations(evaluate({ offer: caseBOffer(), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] }));
    const a = run();
    expect(JSON.stringify(a)).toBe(JSON.stringify(run()));
    for (const c of a) {
      const keys = c.refs.map((r) => JSON.stringify([r.evidenceId, r.quote, r.start ?? null, r.end ?? null]));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
