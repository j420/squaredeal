/**
 * Hackathon-scope acceptance gaps for F04, F05, F06, F07 and F09 (REVIEW_AND_PLAN §7). Synthetic
 * fictional fixtures only; expected values live here, never in src/.
 */
import { describe, expect, it } from 'vitest';
import { epochSec, minorOf, type Fact, type Money, type OfferOption, type Plan } from '@sd/domain';
import { evaluate, planExits, type PlanCandidate } from '../src/index.js';
import {
  A_NOW, B_NOW, B_REQUEST, C_S, F10_NOW, addOn, alts, caseAIntent, caseAOffer, caseBIntent, caseBOffer, caseBPlan, caseCIntent, caseCOffer,
  conflict, f10Intent, f10Offer, na, obs, ref, unk, usd,
} from './fixtures.js';

describe('F05 uncertainty groups carry their own source refs', () => {
  it('each ambiguous-B group refs exactly the wording evidence of its own reading', () => {
    const d = evaluate({ offer: caseBOffer(), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    const g = d.uncertainty?.groups ?? [];
    expect(g.map((x) => [x.cause['cancellation.effectiveOn'], x.refs])).toEqual([
      ['completion', [ref('wording completion')]],
      ['request', [ref('wording request')]],
    ]);
    // The grouped outcomes are $0 vs $119.88 (11988 minor), with the completion group's source.
    expect(g[0]?.outcomes.map((o) => o.total?.minor)).toEqual(['0', '11988']);
  });

  it('a hypothesis reading (no wording) has no refs; a group with no alternatives has none', () => {
    const d = evaluate({
      offer: caseBOffer({ effectiveOn: alts([['completion', 'completion', 'wording'], ['request', 'request', 'hypothesis']]) }),
      intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()],
    });
    const byReading = Object.fromEntries((d.uncertainty?.groups ?? []).map((x) => [x.cause['cancellation.effectiveOn'] ?? '-', x.refs]));
    expect(byReading.completion).toEqual([ref('wording completion')]);
    expect(byReading.request).toEqual([]);
    // A hypothesis candidate that carries a merchant quote is still not a source (review of b7a9ba1).
    const quoted = evaluate({
      offer: caseBOffer({ effectiveOn: { kind: 'alternatives', exhaustive: true, candidates: [
        { altId: 'completion', value: 'completion', source: 'wording', refs: [ref('wording completion')] },
        { altId: 'request', value: 'request', source: 'hypothesis', refs: [ref('cancel before your trial ends')] },
      ] } }),
      intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()],
    });
    const q = (quoted.uncertainty?.groups ?? []).find((x) => x.cause['cancellation.effectiveOn'] === 'request');
    expect(q?.interpretationEvidenced).toBe(false);
    expect(q?.refs).toEqual([]);
    const honest = evaluate({ offer: caseBOffer({ effectiveOn: obs('request') }), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    expect(honest.uncertainty?.groups.map((x) => x.refs)).toEqual([[]]);
  });
});

describe('F06 clarification ranking', () => {
  it('after effectiveOn is answered "request", the next question is exactly option:annual.quantity', () => {
    const o = { inclusivity: unk<'before' | 'at_or_before'>() };
    const i = caseBIntent({ quantity: { op: 'eq', n: 1 } });
    const before = evaluate({ offer: caseBOffer(o, { quantity: unk() }), intent: i, now: B_NOW, plans: [caseBPlan()] });
    expect(before.nextQuestion?.field).toBe('cancellation.effectiveOn');
    const after = evaluate({ offer: caseBOffer({ ...o, effectiveOn: obs('request') }, { quantity: unk() }), intent: i, now: B_NOW, plans: [caseBPlan()] });
    expect(after.nextQuestion?.field).toBe('option:annual.quantity');
    expect(after.nextQuestion?.keys).toEqual({ gating: true, decisiveAnswers: 0, spreadMinor: null, worldsResolved: 1 });
  });

  it('the same-currency spread key orders fields that tie on gating and decisive answers (non-null spreadMinor)', () => {
    // Totals: dueNow ∈ {0, 100}, extraFees ∈ {0, 1000}, plus the 11988 renewal in the completion
    // worlds with a delay ≥ 24h. Current spread 13088 − 0 = 13088. Either extraFees answer leaves a
    // spread of 12088 (reduction 1000); either dueNow answer leaves 12988 (reduction 100). Both are
    // gating with 0 decisive answers, so stable id alone would put dueNow first.
    const d = evaluate({
      offer: caseBOffer({}, { dueNow: alts([['a', usd(0), 'wording'], ['b', usd(100), 'wording']]), extraFees: alts([['a', usd(0), 'wording'], ['b', usd(1000), 'wording']]) }),
      intent: caseBIntent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(5000) }), now: B_NOW, plans: [caseBPlan()],
    });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds.every((w) => w.total !== null)).toBe(true);
    expect(d.clarifications.map((c) => [c.field, c.keys])).toEqual([
      ['cancellation.effectiveOn', { gating: true, decisiveAnswers: 2, spreadMinor: '0', worldsResolved: 24 }],
      ['option:annual.extraFees', { gating: true, decisiveAnswers: 0, spreadMinor: '1000', worldsResolved: 24 }],
      ['option:annual.dueNow', { gating: true, decisiveAnswers: 0, spreadMinor: '100', worldsResolved: 24 }],
    ]);
    expect(JSON.stringify(d.clarifications)).not.toMatch(/probab/i);
  });
});

describe('F07 exit before entry — recurrencePolicy recurring_ok', () => {
  it('Case C with renewals allowed and room in the budget: the robust plan keeps the subscription (cancelRequestAt null)', () => {
    const budget = usd(5000);
    const d = planExits({ offer: caseCOffer(obs('at_period_end')), intent: caseCIntent({ recurrencePolicy: 'recurring_ok', maxTotal: budget }), now: C_S });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const rec = d.planSearch?.recommended;
    expect(rec?.cancelRequestAt).toBeNull();
    const c = d.planSearch?.candidates.find((x) => x.plan === rec || JSON.stringify(x.plan) === JSON.stringify(rec));
    expect(c?.robust).toBe(true);
    expect(c?.edits).toBe(0);
    expect(c?.worstTotal).toEqual(usd(999));
    expect(minorOf(c?.worstTotal ?? usd(10n ** 9n)) <= minorOf(budget)).toBe(true);
    for (const w of d.worlds.filter((x) => x.plan.cancelRequestAt === null)) {
      expect(Object.values(w.constraints).every((k) => k.verdict === 'SAT')).toBe(true);
      expect(w.total).toEqual(usd(999));
    }
  });

  it('recurring_ok with a $0 budget still needs a cancellation (the budget is never relaxed)', () => {
    const d = planExits({ offer: caseCOffer(obs('at_period_end')), intent: caseCIntent({ recurrencePolicy: 'recurring_ok' }), now: C_S });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.planSearch?.recommended?.cancelRequestAt).not.toBeNull();
    expect(d.planSearch?.candidates.find((x) => x.plan.cancelRequestAt === null)?.violated).toEqual(['max_total']);
  });
});

describe('F09 decision rescue with an optional evidenced add-on', () => {
  const worstKey = (m: Money | null): bigint => (m === null ? 1n << 62n : minorOf(m));
  const cancelKey = (p: Plan): bigint => (p.cancelRequestAt === null ? 1n << 62n : epochSec(p.cancelRequestAt));
  const pid = (p: Plan): string => `${p.optionId}+[${[...p.addOnIds].sort().join(',')}]@${p.purchaseAt}>${p.cancelRequestAt ?? 'never'}`;
  const run = () => planExits({
    offer: { ...caseCOffer(obs('at_period_end')), addOns: [addOn('gift', { initiallySelected: false })] },
    intent: caseCIntent({ maxTotal: usd(500), accessUntil: '2026-12-03T00:00:00Z' }), now: C_S,
  });

  it('the recommendation is a 1-edit plan (cancel only); robust 2-edit plans (add gift + cancel) are never tied', () => {
    const d = run();
    const ps = d.planSearch;
    if (!ps) throw new Error('no plan search');
    const cand = (p: Plan): PlanCandidate | undefined => ps.candidates.find((c) => c.planId === pid(p));
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const rec = ps.recommended;
    if (!rec) throw new Error('no recommendation');
    expect(cand(rec)?.edits).toBe(1);
    expect(rec.addOnIds).toEqual([]);
    expect(rec.cancelRequestAt).toBe(C_S);
    // 2-edit plans with the $5 add-on fit the $5 budget and are robust, yet are not ties.
    const twoEdit = ps.candidates.filter((c) => c.robust && c.edits === 2);
    expect(twoEdit.length).toBeGreaterThan(0);
    expect(twoEdit.every((c) => c.plan.addOnIds.includes('gift'))).toBe(true);
    for (const t of ps.ties) expect(cand(t)?.edits).toBe(1);
    expect(ps.ties.some((t) => t.addOnIds.includes('gift'))).toBe(false);
    // Every tied plan keeps access to the requirement and costs the same worst total.
    expect(ps.ties.map((t) => t.cancelRequestAt)).toEqual(['2026-12-03T00:00:00Z', '2026-12-04T23:59:59Z']);
    for (const t of ps.ties) expect(cand(t)?.worstTotal).toEqual(cand(rec)?.worstTotal);
  });

  it('ties are ordered by (worst total, earliest cancel, plan id) and are exactly the robust plans tied on (edits, worst total)', () => {
    const d = run();
    const ps = d.planSearch;
    if (!ps?.recommended) throw new Error('no recommendation');
    const best = ps.candidates.find((c) => c.planId === pid(ps.recommended as Plan));
    if (!best) throw new Error('recommended plan is not a candidate');
    const expected = ps.candidates
      .filter((c) => c.robust && c.edits === best.edits && worstKey(c.worstTotal) === worstKey(best.worstTotal))
      .sort((a, b) => {
        const w = worstKey(a.worstTotal) - worstKey(b.worstTotal);
        if (w !== 0n) return w < 0n ? -1 : 1;
        const c = cancelKey(a.plan) - cancelKey(b.plan);
        if (c !== 0n) return c < 0n ? -1 : 1;
        return a.planId < b.planId ? -1 : a.planId > b.planId ? 1 : 0;
      })
      .map((c) => c.planId);
    expect([ps.recommended, ...ps.ties].map(pid)).toEqual(expected);
    expect(expected.length).toBe(3);
  });
});

describe('F04 cancelRequestAt breakpoint on the inclusive and unknown side', () => {
  const withIncl = (incl: Fact<'before' | 'at_or_before'>) => {
    const b = caseCOffer(obs('at_period_end'));
    return planExits({ offer: { ...b, cancellation: { ...b.cancellation, inclusivity: incl } }, intent: caseCIntent(), now: C_S });
  };

  it('at_or_before: r + 72h ≤ E is robust, so the latest request is S+96h and the flip is closed at S+96h+1s', () => {
    const d = withIncl(obs('at_or_before'));
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const lr = d.planSearch?.latestRobustRequestAt.find((x) => x.optionId === 'trial' && x.addOnIds.length === 0);
    expect(lr).toMatchObject({ at: '2026-12-05T00:00:00Z', firstFailingAfter: '2026-12-05T00:00:01Z', searchComplete: true });
    expect(d.breakpoints.filter((b) => b.param === 'cancelRequestAt')).toEqual([{
      planId: 'trial+[]@2026-12-01T00:00:00Z>2026-12-05T00:00:01Z', interpretation: {}, param: 'cancelRequestAt', constraintId: 'robust',
      threshold: '2026-12-05T00:00:01Z', at: '2026-12-05T00:00:01Z', side: 'closed', below: 'SAT', above: 'VIOL',
    }]);
  });

  it('unknown inclusivity: UNK exactly at S+96h, a violation from S+96h+1s → one record with side "unknown"', () => {
    const d = withIncl(unk<'before' | 'at_or_before'>());
    const lr = d.planSearch?.latestRobustRequestAt.find((x) => x.optionId === 'trial' && x.addOnIds.length === 0);
    expect(lr).toMatchObject({ at: '2026-12-04T23:59:59Z', firstFailingAfter: '2026-12-05T00:00:00Z' });
    const at = (t: string) => d.planSearch?.candidates.find((c) => c.plan.cancelRequestAt === t && c.plan.addOnIds.length === 0);
    expect(at('2026-12-05T00:00:00Z')).toMatchObject({ robust: false, violated: [] });
    expect(at('2026-12-05T00:00:00Z')?.unresolved).toEqual(expect.arrayContaining(['recurrence']));
    expect(at('2026-12-05T00:00:01Z')?.violated).toEqual(expect.arrayContaining(['recurrence']));
    expect(d.breakpoints.filter((b) => b.param === 'cancelRequestAt')).toEqual([{
      planId: 'trial+[]@2026-12-01T00:00:00Z>2026-12-05T00:00:00Z', interpretation: {}, param: 'cancelRequestAt', constraintId: 'robust',
      threshold: '2026-12-05T00:00:00Z', at: '2026-12-05T00:00:00Z', side: 'unknown', below: 'SAT', above: 'VIOL',
    }]);
    // Never SUPPORTED at the equality instant: a verify query there is UNRESOLVED.
    const b = caseCOffer(obs('at_period_end'));
    const v = evaluate({ offer: { ...b, cancellation: { ...b.cancellation, inclusivity: unk() } }, intent: caseCIntent(), now: C_S, plans: [{ optionId: 'trial', addOnIds: [], purchaseAt: C_S, cancelRequestAt: '2026-12-05T00:00:00Z' }] });
    expect(v.state).toBe('UNRESOLVED');
  });
});

describe('exit fee without a minimum term (F03 review defect: unknown is not zero)', () => {
  // Request-effective trial with "no minimum term" evidenced (option default) and a timely request.
  const run = (exitFee: OfferOption['exitFee'], i = {}, over: Partial<OfferOption> = {}) => evaluate({
    offer: caseBOffer({ effectiveOn: obs('request') }, { exitFee, ...over }), intent: caseBIntent(i), now: B_NOW, plans: [caseBPlan(B_REQUEST)],
  });

  it('repro: minimum term not applicable + exit fee unknown → UNRESOLVED (was SUPPORTED_IN_MODEL), total null', () => {
    const d = run(unk('cancellation fee'));
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'option:annual.exitFee' });
    expect(d.missing).toContain('option:annual.exitFee');
    expect(d.worlds.map((w) => w.total)).toEqual([null]);
    expect(d.worlds[0]?.exitFee).toEqual({ kind: 'unknown', dependsOn: ['option:annual.exitFee'] });
    // A conflicting fee is likewise never SUPPORTED.
    expect(run(conflict()).state).toBe('UNRESOLVED');
    // A fraction of remaining term charges with no term has no evidenced base: unknown, never 0.
    const frac = run(obs({ kind: 'remaining_fraction' as const, num: 1, den: 2 }));
    expect(frac.state).toBe('UNRESOLVED');
    expect(frac.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'option:annual.exitFee' });
  });

  it('observed $50 fee, no term, $10 limit → UNRESOLVED (trigger not evidenced): fee 0..5000, max_exit_fee UNK, total null', () => {
    const fee = obs({ kind: 'fixed' as const, amount: usd(5000) }, '$50 cancellation fee');
    const d = run(fee, { maxExitFee: usd(1000), maxTotal: usd(10000) });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.witnesses.some((x) => x.definite)).toBe(false);
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'option:annual.exitFee' });
    const w = d.worlds[0];
    expect(w?.exitFee).toEqual({ kind: 'range', lo: usd(0), hi: usd(5000), at: B_REQUEST, inHorizon: true, dependsOn: ['option:annual.exitFee'] });
    expect(w?.constraints.max_exit_fee.verdict).toBe('UNK');
    expect(w?.total).toBeNull();
    expect(w?.totalUnknowns).toContain('option:annual.exitFee');
    expect(w?.uncertainCharges.map((c) => [c.id, c.label, c.dependsOn])).toEqual([['exit_fee', 'Exit fee (trigger not evidenced)', ['option:annual.exitFee']]]);
    // Never charged as a definite flow, and never counted as zero.
    expect(w?.cashflows.some((c) => c.kind === 'fee')).toBe(false);
    expect(w?.constraints.max_total.verdict).toBe('UNK');
    // An evidenced 0-period term behaves the same.
    expect(run(fee, { maxExitFee: usd(1000) }, { minimumTermPeriods: obs(0) }).state).toBe('UNRESOLVED');
  });

  it('observed fee ≤ the exit-fee limit, no term: max_exit_fee SAT, yet the total still has the fee gap', () => {
    const d = run(obs({ kind: 'fixed' as const, amount: usd(500) }, '$5 cancellation fee'), { maxExitFee: usd(1000), maxTotal: usd(10000) });
    const w = d.worlds[0];
    expect(w?.constraints.max_exit_fee.verdict).toBe('SAT');
    expect(w?.total).toBeNull();
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'option:annual.exitFee' });
    expect(d.state).toBe('UNRESOLVED');
  });

  it('exit fee evidenced not applicable stays SUPPORTED_IN_MODEL with complete coverage', () => {
    const d = run(na('no cancellation fee'));
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.coverage).toEqual({ complete: true, gaps: [] });
    expect(d.worlds[0]?.total).toEqual(usd(0));
  });

  it('a cancelling plan on a non-recurring option also accounts for the exit fee', () => {
    const o = caseAOffer({ selectedOptionId: 'onetime' });
    const withFee = { ...o, options: o.options.map((x) => (x.id === 'onetime' ? { ...x, exitFee: unk<never>('fee') } : x)) };
    const plan = [{ optionId: 'onetime', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: '2026-11-27T00:00:00Z' }];
    // (Case A has no cancellation evidence, so both are UNRESOLVED; only the fee field differs.)
    expect(evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW, plans: plan }).missing).not.toContain('option:onetime.exitFee');
    const d = evaluate({ offer: withFee, intent: caseAIntent(3000), now: A_NOW, plans: plan });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.missing).toContain('option:onetime.exitFee');
  });

  it('F10 minimum-term oracle unchanged: $130 / $180 / $240', () => {
    const total = (cancelAt: string) => evaluate({ offer: f10Offer(), intent: f10Intent(), now: F10_NOW, plans: [{ optionId: 'monthly', addOnIds: [], purchaseAt: F10_NOW, cancelRequestAt: cancelAt }] }).worlds[0]?.total;
    expect(total('2027-01-16T00:00:00Z')).toEqual(usd(13000));
    expect(total('2027-06-16T00:00:00Z')).toEqual(usd(18000));
    expect(total('2027-12-16T00:00:00Z')).toEqual(usd(24000));
  });
});
