/**
 * F28: the G0b real-Nano harness mutation fixtures (apps/extension/test-pages/nano-mutations.ts) are
 * exactly the fictional store's rendered fine print for trial A at the fixture clock, per preset, and
 * each fixture's `want` differs from A only in the field its preset changes. Synthetic data only.
 */
import { describe, expect, it } from 'vitest';
import { CHANGED_FIELD, MUTATION_CLOCK_ISO, MUTATION_FIXTURES } from '../../extension/test-pages/nano-mutations.js';
import { fill, scenarioById, tokens } from '../store/src/scenarios.js';
import { parseClock } from '../store/src/clock.js';

/** The fine print exactly as App.tsx renders it: clause texts in finePrint order, joined by one space. */
function storeFinePrint(preset: 'none' | 'effective-time' | 'access-clause' | 'paraphrase'): string {
  const clock = parseClock(MUTATION_CLOCK_ISO);
  if (clock === null) throw new Error('bad clock');
  const page = scenarioById('trial-annual-a')!.build(preset, 'annual');
  const byId = new Map(page.clauses.map((c) => [c.id, c]));
  return page.finePrint.map((id) => fill(byId.get(id)!.text, tokens(clock))).join(' ');
}

describe('nano harness mutation fixtures', () => {
  for (const f of MUTATION_FIXTURES) {
    it(`${f.id}: text equals the store's rendered trial A fine print (${f.preset})`, () => {
      expect(f.text).toBe(storeFinePrint(f.preset));
      expect(f.text).not.toMatch(/\{[a-zA-Z0-9]+\}/);
      expect(f.text).toContain(`$${f.want.renewalAmount}`);
      expect(f.text).toContain(`${f.want.processingHours} hours`);
    });
  }
  it('each preset changes exactly its named field vs A; the paraphrase changes no field but changes the text', () => {
    const a = MUTATION_FIXTURES.find((f) => f.id === 'A')!;
    for (const f of MUTATION_FIXTURES) {
      const diff = (Object.keys(a.want) as (keyof typeof a.want)[]).filter((k) => a.want[k] !== f.want[k]);
      const c = CHANGED_FIELD[f.id];
      expect(diff).toEqual(c ? [c] : []);
      if (f.id !== 'A') expect(f.text).not.toBe(a.text);
    }
    expect(new Set(MUTATION_FIXTURES.map((f) => f.id)).size).toBe(4);
  });
});
