/**
 * F10 store page content (apps/web/store/src/scenarios-extra.ts): structural checks only — every
 * clause referenced exists, shared sentences are identical to scenarios.ts, amounts are cents, and
 * each preset changes exactly the wording it names. No engine outcomes here.
 */
import { describe, expect, it } from 'vitest';
import { EXTRA_CHARGES_STATEMENT, EXTRA_SCENARIOS, EXTRA_STORE_NOTE, EXTRA_ZONE_SENTENCE } from '../store/src/scenarios-extra.js';
import { SCENARIOS, STATEMENTS, ZONE_SENTENCE, fill, tokens } from '../store/src/scenarios.js';

const CLOCK = Date.UTC(2026, 11, 1, 0, 0);
const s = EXTRA_SCENARIOS[0]!;

describe('member-monthly-a page content', () => {
  it('shares the exact store sentences with scenarios.ts and does not reuse an existing id', () => {
    expect(EXTRA_ZONE_SENTENCE).toBe(ZONE_SENTENCE);
    expect(EXTRA_CHARGES_STATEMENT).toBe(STATEMENTS.charges);
    const trialA = SCENARIOS.find((x) => x.id === 'trial-annual-a')!.build('none', 'annual');
    expect(trialA.terms.flatMap((t) => t.notes)).toContain(EXTRA_STORE_NOTE);
    // Registered once (the integrator patch adds EXTRA_SCENARIOS to SCENARIOS); never a duplicate id.
    expect(SCENARIOS.filter((x) => x.id === s.id).length).toBeLessThanOrEqual(1);
    expect(s.label).toMatch(/^Fictional (Fitness Plus|Meal Box|Stream Box) — [a-z ]+, version [A-I]$/);
  });
  for (const m of s.mutations) {
    it(`${m}: every referenced clause exists, all tokens are filled, $20.00 = 2000 cents today`, () => {
      const p = s.build(m, s.defaultPlanId);
      const ids = new Set(p.clauses.map((c) => c.id));
      for (const id of [...p.finePrint, ...p.terms.flatMap((t) => t.clauseIds)]) expect(ids.has(id), id).toBe(true);
      const text = [...p.clauses.map((c) => c.text), ...p.planSummary.map((l) => l.value)].map((t) => fill(t, tokens(CLOCK))).join(' ');
      expect(text).not.toMatch(/\{[a-zA-Z0-9]+\}/);
      expect(p.plans).toHaveLength(1);
      expect(p.plans[0]!.todayCents).toBe(2000n);
      expect(p.clauses.find((c) => c.id === 'term')!.text).toMatch(/12 months/);
      // A strict cancellation deadline is stated in every preset (cancel BEFORE the next billing date).
      expect(p.clauses.find((c) => c.id === 'deadline')!.text).toMatch(/cancel before your next billing date/i);
      expect(p.finePrint).toContain('deadline');
      if (m === 'remove-price') expect(text).not.toMatch(/\$20\.00/);
      else expect(p.clauses.find((c) => c.id === 'billing')!.text).toContain('$20.00');
      // "No other charges" only where it is true for the page shown.
      expect(ids.has('charges')).toBe(m === 'none' || m === 'paraphrase');
      expect(p.fee?.cents ?? null).toBe(m === 'change-total' ? 199n : null);
    });
  }
  it('the first payment date and the next payment are calendar dates from the demo clock', () => {
    const p = s.build('none', 'monthly');
    expect(fill(p.clauses[0]!.text, tokens(CLOCK))).toContain('charged today (Tue 1 Dec 2026, 00:00 UTC) and then on the same day each month (next: Fri 1 Jan 2027, 00:00 UTC)');
  });
});
