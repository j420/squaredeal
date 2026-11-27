/** F31 WP3: the plan's due-now row never reads as today's total when that total is unknown; no "Known minimum: unknown". Real engine, synthetic fixtures. */
import { describe, expect, it } from 'vitest';
import { trueTotal } from '@sd/engine';
import { PLAN_LINE_ONLY, beforeYouPayView, trueTotalView } from '../src/index.js';
import { A_NOW, addOn, caseAIntent, caseAOffer, unk } from '../../engine/test/fixtures.js';

describe('F31 plan line vs unknown due-now headline', () => {
  it('preselected add-on with an unknown price: headline unknown, the plan row is labelled as the plan only', () => {
    const offer = caseAOffer({ addOns: [addOn('dessert', { label: 'Dessert pack', amount: unk('add-on price') })] });
    const t = trueTotal({ offer, intent: caseAIntent(3000), now: A_NOW });
    expect(t.dueNow).toBeNull();
    const v = trueTotalView(t, offer);
    expect(v.dueNow).toBe('unknown');
    const row = v.components.find((c) => c.key === 'option:intro.dueNow');
    expect(row).toMatchObject({ label: PLAN_LINE_ONLY, amount: '$9.99' });
    expect(v.components.some((c) => c.label === 'Due now')).toBe(false);
  });

  it('known due-now total: the row keeps its plain label', () => {
    const t = trueTotal({ offer: caseAOffer(), intent: caseAIntent(3000), now: A_NOW });
    expect(t.dueNow).not.toBeNull();
    expect(trueTotalView(t, caseAOffer()).components.find((c) => c.key === 'option:intro.dueNow')?.label).toBe('Due now');
  });

  it('Before you pay: with no computed minimum the cost line names no minimum (never "Known minimum: unknown")', () => {
    const offer = caseAOffer({ addOns: [addOn('dessert', { label: 'Dessert pack', amount: unk('add-on price') })] });
    const t = trueTotal({ offer, intent: caseAIntent(3000), now: A_NOW });
    const b = beforeYouPayView({ total: t, offer });
    if (t.minimumCommitted === null) {
      expect(b.cost).toBe('Unknown — some charges aren’t stated clearly. No total or minimum is shown.');
    }
    expect(b.cost ?? '').not.toMatch(/Known minimum: unknown/);
  });
});
