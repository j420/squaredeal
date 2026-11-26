/** Oracle cases A–C (IMPLEMENTATION_PLAN §6.7, REVIEW §3.13) with exact minor-unit expectations. */
import { describe, expect, it } from 'vitest';
import { evaluate, planExits, type EngineDecision, type EngineWorld } from '../src/index.js';
import {
  A_NOW, B_NOW, C_S, alts, caseAIntent, caseAOffer, caseAOneTime, caseAIntro, caseBIntent, caseBOffer, caseBPlan,
  caseCIntent, caseCOffer, conflict, obs, unk,
} from './fixtures.js';

const totals = (d: EngineDecision): (string | null)[] => d.worlds.map((w) => w.total?.minor ?? null);
const byDelay = (d: EngineDecision, sec: string, effectiveOn = 'completion'): EngineWorld => {
  const w = d.worlds.find((x) => x.processingSec === sec && x.interpretation['cancellation.effectiveOn'] === effectiveOn);
  if (!w) throw new Error(`no world d=${sec}`);
  return w;
};

describe('Case A — meal kit', () => {
  it('selected intro option: VIOLATION_FOUND on quantity and budget, total 6997 exactly', () => {
    const d = evaluate({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW });
    expect(d.query).toBe('verify');
    expect(d.state).toBe('VIOLATION_FOUND');
    expect(d.worlds).toHaveLength(1);
    expect(d.worlds[0]?.total).toEqual({ currency: 'USD', minor: '6997' });
    expect(d.worlds[0]?.cashflows.map((c) => c.amount.minor)).toEqual(['999', '2999', '2999']);
    const ids = d.witnesses.filter((w) => w.definite).map((w) => w.constraintId).sort();
    expect(ids).toEqual(['max_total', 'quantity']);
    // Cancellation facts are all unknown in this fixture but are never consulted without a cancellation.
    expect(d.coverage).toEqual({ complete: true, gaps: [] });
    expect(JSON.stringify(d)).not.toContain('4298');
  });

  it('option search at $25: NO_SUPPORTED_PLAN when options are complete', () => {
    const d = planExits({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW, searchOptions: true });
    expect(d.state).toBe('NO_SUPPORTED_PLAN');
    expect(d.planSearch?.recommended).toBeNull();
    expect(d.planSearch?.candidates.map((c) => c.planId)).toEqual([
      'intro+[]@2026-11-26T00:00:00Z>never', 'onetime+[]@2026-11-26T00:00:00Z>never',
    ]);
    const one = d.planSearch?.candidates.find((c) => c.plan.optionId === 'onetime');
    expect(one?.worstTotal).toEqual({ currency: 'USD', minor: '2699' });
    expect(one?.violated).toEqual(['max_total']);
  });

  it('option search at $25 with an incomplete option list: UNRESOLVED, no matching option among inspected choices', () => {
    const d = planExits({ offer: caseAOffer({ optionsComplete: false }), intent: caseAIntent(), now: A_NOW, searchOptions: true });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.planSearch?.message).toBe('no matching option among inspected choices');
    expect(d.missing).toContain('no matching option among inspected choices');
  });

  it('user raises budget to $30: the $26.99 one-time option is SAT and recommended (budget never auto-relaxed)', () => {
    const v = evaluate({ offer: caseAOffer(), intent: caseAIntent(3000), now: A_NOW, plans: [{ optionId: 'onetime', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }] });
    expect(v.state).toBe('SUPPORTED_IN_MODEL');
    expect(v.worlds[0]?.total).toEqual({ currency: 'USD', minor: '2699' });
    const p = planExits({ offer: caseAOffer(), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(p.state).toBe('SUPPORTED_IN_MODEL');
    expect(p.planSearch?.recommended?.optionId).toBe('onetime');
    // At $25 the same search never recommends anything.
    const p25 = planExits({ offer: caseAOffer(), intent: caseAIntent(2500), now: A_NOW, searchOptions: true });
    expect(p25.planSearch?.recommended).toBeNull();
  });

  it('option change with an incomplete option list is not SUPPORTED even when SAT', () => {
    const p = planExits({ offer: caseAOffer({ optionsComplete: false }), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(p.state).toBe('UNRESOLVED');
    expect(p.planSearch?.candidates.find((c) => c.plan.optionId === 'onetime')?.coverageComplete).toBe(true);
  });

  it("A′: one-time option with unknown extra fees → UNRESOLVED, total null (not 2699)", () => {
    const o = caseAOffer({ options: [caseAIntro(), caseAOneTime({ extraFees: unk('shipping') })], selectedOptionId: 'onetime' });
    const d = evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.worlds[0]?.totalUnknowns).toEqual(['option:onetime.extraFees']);
    expect(d.worlds[0]?.constraints.max_total.verdict).toBe('UNK');
  });

  it('missing recurrence evidence prevents a match (F12)', () => {
    const o = caseAOffer({ options: [caseAIntro(), caseAOneTime({ recurring: unk() })], selectedOptionId: 'onetime' });
    const d = evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds[0]?.constraints.recurrence.verdict).toBe('UNK');
  });
});

describe('Case B — trial ambiguity', () => {
  const run = (c = {}, o = {}, i = {}) => evaluate({ offer: caseBOffer(c, o), intent: caseBIntent(i), now: B_NOW, plans: [caseBPlan()] });

  it('request reading: total 0; completion reading: 0 below 24h, 11988 from 24h with strict "before"', () => {
    const d = run();
    expect(d.state).toBe('UNRESOLVED');
    const req = d.worlds.filter((w) => w.interpretation['cancellation.effectiveOn'] === 'request');
    expect(req).toHaveLength(1);
    expect(req[0]?.total?.minor).toBe('0');
    expect(req[0]?.processingSec).toBeNull();
    const comp = d.worlds.filter((w) => w.interpretation['cancellation.effectiveOn'] === 'completion');
    expect(comp.map((w) => [w.processingSec, w.total?.minor])).toEqual([
      ['0', '0'], ['86399', '0'], ['86400', '11988'], ['86401', '11988'], ['259200', '11988'],
    ]);
    expect(byDelay(d, '86400').cancellationEffectiveAt).toBe('2026-12-03T12:00:00Z');
  });

  it('ambiguous wording → UNRESOLVED with a conditional (non-definite) minimal witness at exactly 24h', () => {
    const d = run();
    const w = d.witnesses.find((x) => x.constraintId === 'recurrence');
    expect(w?.definite).toBe(false);
    expect(w?.metric).toEqual({ edits: 1, deltaSec: '86400', worldId: w?.worldId });
    expect(w?.worldId).toContain('d=86400');
  });

  it('breakpoint: 24h closed for "before", open for "at_or_before", unknown when inclusivity unknown (F04)', () => {
    const bp = (d: EngineDecision) => d.breakpoints.find((b) => b.param === 'processingSec' && b.constraintId === 'recurrence');
    expect(bp(run())).toMatchObject({ threshold: '86400', side: 'closed', at: '2026-12-03T12:00:00Z', below: 'SAT', above: 'VIOL', interpretation: { 'cancellation.effectiveOn': 'completion' } });
    const inc = run({ inclusivity: obs('at_or_before') });
    expect(byDelay(inc, '86400').total?.minor).toBe('0');
    expect(byDelay(inc, '86401').total?.minor).toBe('11988');
    expect(bp(inc)).toMatchObject({ threshold: '86400', side: 'open' });
    const u = run({ inclusivity: unk<'before' | 'at_or_before'>() });
    expect(byDelay(u, '86400').total).toBeNull();
    expect(byDelay(u, '86400').totalUnknowns).toEqual(['cancellation.inclusivity']);
    expect(byDelay(u, '86399').total?.minor).toBe('0');
    expect(byDelay(u, '86401').total?.minor).toBe('11988');
    expect(bp(u)).toMatchObject({ threshold: '86400', side: 'unknown' });
  });

  it('effectiveOn observed "completion" → VIOLATION_FOUND with a definite witness', () => {
    const d = run({ effectiveOn: obs('completion') });
    expect(d.state).toBe('VIOLATION_FOUND');
    const w = d.witnesses.find((x) => x.constraintId === 'recurrence');
    expect(w?.definite).toBe(true);
    expect(w?.metric.deltaSec).toBe('86400');
  });

  it('honest request-effective fixture: SUPPORTED with zero witnesses and complete coverage (F01)', () => {
    const d = run({ effectiveOn: obs('request') });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.witnesses).toEqual([]);
    expect(d.coverage.complete).toBe(true);
    expect(totals(d)).toEqual(['0']);
  });

  it('missing renewal price → total null, never 0; UNRESOLVED', () => {
    const d = run({ effectiveOn: obs('completion') }, { recurring: unk('renewal price') });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds.every((w) => w.total === null)).toBe(true);
    expect(d.worlds[0]?.totalUnknowns).toContain('option:annual.recurring');
  });

  it('missing processing bound with effectiveOn completion → UNRESOLVED, renewal uncertain', () => {
    const d = run({ effectiveOn: obs('completion'), processing: unk('max processing time') });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds).toHaveLength(1);
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.worlds[0]?.cancellationEffectiveAt).toBe('unknown');
    expect(d.worlds[0]?.uncertainCharges.map((c) => c.amount?.minor)).toEqual(['11988']);
  });

  it('F05 uncertainty: $0 vs $119.88 grouped by cause with ranges only for bounded complete groups', () => {
    const d = run();
    const g = d.uncertainty?.groups ?? [];
    expect(g.map((x) => x.cause['cancellation.effectiveOn'])).toEqual(['completion', 'request']);
    expect(g[0]?.range).toEqual({ min: { currency: 'USD', minor: '0' }, max: { currency: 'USD', minor: '11988' } });
    expect(g[0]?.outcomes.map((o) => o.total?.minor)).toEqual(['0', '11988']);
    expect(g[1]?.range).toEqual({ min: { currency: 'USD', minor: '0' }, max: { currency: 'USD', minor: '0' } });
    expect(d.uncertainty?.overallRange?.max.minor).toBe('11988');
    const u = run({}, { recurring: unk() });
    expect(u.uncertainty?.groups.every((x) => x.range === null)).toBe(true);
    expect(u.uncertainty?.overallRange).toBeNull();
  });

  it('F06: request-vs-completion ranks first among ≥3 candidate fields; resolving it changes the next question', () => {
    const o = { inclusivity: unk<'before' | 'at_or_before'>() };
    const d = run(o, {}, { quantity: { op: 'eq', n: 1 } });
    const d2 = evaluate({ offer: caseBOffer(o, { quantity: unk() }), intent: caseBIntent({ quantity: { op: 'eq', n: 1 } }), now: B_NOW, plans: [caseBPlan()] });
    expect(d.clarifications.length).toBeGreaterThanOrEqual(2);
    // Keys: all three gating; effectiveOn has 1 decisive answer (completion → VIOLATION_FOUND), the
    // others 0; spread unknown for all (the equality world total is null); then worlds consulted
    // (quantity: all 6 worlds, inclusivity: only the equality world).
    expect(d2.clarifications.map((c) => [c.field, c.keys])).toEqual([
      ['cancellation.effectiveOn', { gating: true, decisiveAnswers: 1, spreadMinor: null, worldsResolved: 6 }],
      ['option:annual.quantity', { gating: true, decisiveAnswers: 0, spreadMinor: null, worldsResolved: 6 }],
      ['cancellation.inclusivity', { gating: true, decisiveAnswers: 0, spreadMinor: null, worldsResolved: 1 }],
    ]);
    expect(d2.nextQuestion?.field).toBe('cancellation.effectiveOn');
    expect(d2.nextQuestion?.keys.gating).toBe(true);
    expect(JSON.stringify(d2.clarifications)).not.toMatch(/probab/i);
    const resolved = evaluate({ offer: caseBOffer({ ...o, effectiveOn: obs('request') }, { quantity: unk() }), intent: caseBIntent({ quantity: { op: 'eq', n: 1 } }), now: B_NOW, plans: [caseBPlan()] });
    expect(resolved.nextQuestion?.field).not.toBe('cancellation.effectiveOn');
  });

  it('F06: a missing price is ranked as gating', () => {
    const d = run({ effectiveOn: obs('completion') }, { recurring: unk('renewal price') });
    const c = d.clarifications.find((x) => x.field === 'option:annual.recurring');
    expect(c?.keys.gating).toBe(true);
    expect(d.nextQuestion?.field).toBe('option:annual.recurring');
  });

  it('F02: moving the request across the cutoff changes the exact total; equality UNK when order unspecified', () => {
    const at = (t: string, incl = unk<'before' | 'at_or_before'>()) => evaluate({ offer: caseBOffer({ effectiveOn: obs('request'), inclusivity: incl }), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan(t)] });
    expect(at('2026-12-03T11:59:59Z').worlds[0]?.total?.minor).toBe('0');
    expect(at('2026-12-03T12:00:01Z').worlds[0]?.total?.minor).toBe('11988');
    const eq = at('2026-12-03T12:00:00Z');
    expect(eq.worlds[0]?.total).toBeNull();
    expect(eq.state).toBe('UNRESOLVED');
  });

  it('conflict on a relevant field is never SUPPORTED', () => {
    const d = run({ effectiveOn: obs('request'), cutoff: conflict() });
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    expect(d.coverage.gaps).toContainEqual({ kind: 'conflict', field: 'cancellation.cutoff' });
  });

  it('non-exhaustive interpretation alternatives are a coverage gap and never definite', () => {
    const d = run({ effectiveOn: alts([['completion', 'completion', 'wording'], ['request', 'request', 'hypothesis']], false) });
    expect(d.coverage.gaps).toContainEqual({ kind: 'non_exhaustive', field: 'cancellation.effectiveOn' });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds.find((w) => w.interpretation['cancellation.effectiveOn'] === 'request')?.interpretationEvidenced).toBe(false);
  });
});

describe('definiteness across non-exhaustive readings (regression from property I2)', () => {
  it('a violation independent of a non-exhaustive reading is definite; the unlisted remainder is modelled as unknown', () => {
    const o = caseBOffer({
      effectiveOn: alts([['a', 'request', 'wording'], ['b', 'completion', 'wording']], false),
      accessEnd: obs('on_request'),
    }, { recurring: { kind: 'not_applicable', refs: [{ evidenceId: 'ev_checkout', quote: 'no renewal' }] } });
    const d = evaluate({ offer: o, intent: caseBIntent({ accessUntil: '2026-11-27T00:00:00Z' }), now: B_NOW, plans: [caseBPlan(B_NOW)] });
    expect(d.worlds.map((w) => w.interpretation['cancellation.effectiveOn'])).toContain('~unlisted');
    expect(d.witnesses.find((w) => w.constraintId === 'access')?.definite).toBe(true);
    expect(d.state).toBe('VIOLATION_FOUND');
    expect(d.coverage.gaps).toContainEqual({ kind: 'non_exhaustive', field: 'cancellation.effectiveOn' });
  });
});

describe('Case C — exit planning (F07, F09)', () => {
  it('access through expiry: robust iff r + 72h < E; latest r = S+96h−1s; r = S+96h fails', () => {
    const d = planExits({ offer: caseCOffer(obs('at_period_end')), intent: caseCIntent(), now: C_S });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const lr = d.planSearch?.latestRobustRequestAt.find((x) => x.optionId === 'trial');
    expect(lr?.at).toBe('2026-12-04T23:59:59Z');
    expect(lr?.firstFailingAfter).toBe('2026-12-05T00:00:00Z');
    const fail = d.planSearch?.candidates.find((c) => c.plan.cancelRequestAt === '2026-12-05T00:00:00Z');
    expect(fail?.robust).toBe(false);
    expect(fail?.violated).toEqual(expect.arrayContaining(['max_total', 'recurrence']));
    expect(d.breakpoints.find((b) => b.param === 'cancelRequestAt')).toMatchObject({ threshold: '2026-12-05T00:00:00Z', side: 'closed' });
    // Every recommended/tied plan cancels (no automatic action is modelled) and keeps access to S+6d.
    const rec = d.planSearch?.recommended;
    expect(rec?.cancelRequestAt).not.toBeNull();
    for (const w of d.worlds.filter((x) => x.plan.cancelRequestAt === rec?.cancelRequestAt)) {
      expect(w.constraints.access.verdict).toBe('SAT');
      expect(w.total?.minor).toBe('0');
    }
    // Tied robust alternatives are reported, not silently dropped.
    expect(d.planSearch?.ties.map((p) => p.cancelRequestAt)).toContain('2026-12-04T23:59:59Z');
  });

  it('verify at exactly S+96h: the 72h world is effective at E and the renewal is charged (strict before)', () => {
    const d = evaluate({ offer: caseCOffer(obs('at_period_end')), intent: caseCIntent(), now: C_S, plans: [{ optionId: 'trial', addOnIds: [], purchaseAt: C_S, cancelRequestAt: '2026-12-05T00:00:00Z' }] });
    expect(d.state).toBe('VIOLATION_FOUND');
    const w = d.worlds.find((x) => x.processingSec === '259200');
    expect(w?.cancellationEffectiveAt).toBe('2026-12-08T00:00:00Z');
    expect(w?.total?.minor).toBe('999');
  });

  it('access ends on request → NO_SUPPORTED_PLAN with complete coverage', () => {
    const d = planExits({ offer: caseCOffer(obs('on_request')), intent: caseCIntent(), now: C_S });
    expect(d.state).toBe('NO_SUPPORTED_PLAN');
    expect(d.coverage.complete).toBe(true);
    expect(d.planSearch?.recommended).toBeNull();
  });

  it('access end unknown → UNRESOLVED with accessEnd ranked first', () => {
    const d = planExits({ offer: caseCOffer(unk('access after cancellation')), intent: caseCIntent(), now: C_S });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.nextQuestion?.field).toBe('cancellation.accessEnd');
    expect(d.nextQuestion?.keys.decisiveAnswers).toBe(3);
  });

  it('processing bound unknown: access lower bound is the first possibly-avoided renewal; no spurious cap gap', () => {
    const base = caseCOffer(obs('at_period_end'));
    const o = { ...base, cancellation: { ...base.cancellation, processing: unk<{ maxSec: string; maxClosed: boolean }>('processing time') } };
    const d = evaluate({ offer: o, intent: caseCIntent(), now: C_S, plans: [{ optionId: 'trial', addOnIds: [], purchaseAt: C_S, cancelRequestAt: C_S }] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toEqual([{ kind: 'missing_field', field: 'cancellation.processing' }]);
    expect(d.worlds[0]?.constraints.access.verdict).toBe('SAT');
    expect(d.worlds[0]?.constraints.recurrence.verdict).toBe('UNK');
    expect(d.nextQuestion?.field).toBe('cancellation.processing');
  });

  it('recurrencePolicy no_auto_enrolment → violated by every plan', () => {
    const d = planExits({ offer: caseCOffer(obs('at_period_end')), intent: caseCIntent({ recurrencePolicy: 'no_auto_enrolment' }), now: C_S });
    expect(d.state).toBe('NO_SUPPORTED_PLAN');
    expect(d.planSearch?.candidates.every((c) => c.violated.includes('recurrence'))).toBe(true);
  });

  it('the plan search never relaxes the budget (F09)', () => {
    const i = caseCIntent();
    const before = JSON.stringify(i);
    const d = planExits({ offer: caseCOffer(obs('on_request')), intent: i, now: C_S });
    expect(JSON.stringify(i)).toBe(before);
    expect(d.planSearch?.candidates.filter((c) => c.robust)).toEqual([]);
  });
});
