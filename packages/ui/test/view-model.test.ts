/** View-model tests over REAL engine outputs (see cases.ts). */
import { describe, expect, it } from 'vitest';
import type { DecisionState, Offer } from '@sd/domain';
import {
  STATE_COPY, beforeYouPayView, clarificationView, decisionView, exitPlanView, fmtMoney, fmtSeconds, localLaneView, packLaneView,
  plainLanguageView, privacyMeterView, trueTotalView,
} from '../src/index.js';
import {
  ALL_CASES, ambiguousB, bannedIn, completionB, exitC, exitCInfeasible, exitCUnresolved, honestB, inclusiveB, inclusivityUnknownB,
  mealKitA, missingPriceB, obs, staleB, unavailableB, unknownPriceA,
} from './cases.js';

const dv = (c: ReturnType<typeof ambiguousB>) => decisionView({ decision: c.decision, offer: c.offer, intent: c.intent, exitPlan: c.exitPlan });

describe('result copy map', () => {
  it('maps every decision state to the specified plain sentence', () => {
    const expected: Record<DecisionState, string> = {
      SUPPORTED_IN_MODEL: 'Matches what you asked for — within what we could check',
      VIOLATION_FOUND: 'Conflicts with what you asked for',
      NO_SUPPORTED_PLAN: 'No plan we checked works',
      UNRESOLVED: 'Depends on something the page doesn’t say',
      STALE: 'Page changed — check again',
      UNAVAILABLE: 'Can’t check right now',
    };
    for (const [k, v] of Object.entries(expected)) expect(STATE_COPY[k as DecisionState].headline).toBe(v);
    // icon + word + shape are distinct per state (status never by colour alone)
    const shapes = Object.values(STATE_COPY).map((c) => c.shape);
    expect(new Set(shapes).size).toBe(6);
    expect(new Set(Object.values(STATE_COPY).map((c) => c.word)).size).toBe(6);
  });

  it('the banned-word checker itself catches every banned phrase and raw enum (control)', () => {
    for (const bad of ['This is safe.', 'Guaranteed refund', 'You are good to go', 'Verified by Square Deal', 'We recommend this', 'state: UNRESOLVED', 'field cancellation.effectiveOn', 'verdict VIOL']) {
      expect(bannedIn(bad).length).toBeGreaterThan(0);
    }
    expect(bannedIn('Matches what you asked for — within what we could check')).toEqual([]);
  });

  it('no view model for any real engine case contains banned words, raw enums or raw field ids', () => {
    for (const f of ALL_CASES) {
      const c = f();
      const views: unknown[] = [
        { ...dv(c), state: undefined, pill: { ...dv(c).pill, state: undefined, tone: undefined, shape: undefined }, modelNotes: undefined, quotes: undefined, chips: dv(c).chips.map((x) => x.text), conditionalLines: dv(c).conditionalLines.map((l) => l.sentence), groups: dv(c).groups.map((g) => [g.cause, g.lines.map((l) => l.sentence), g.range, g.note]) },
        trueTotalView(c.total, c.offer).components.map((x) => [x.label, x.amount, x.detail]),
        { ...trueTotalView(c.total, c.offer), components: undefined },
        c.exitPlan ? { ...exitPlanView(c.exitPlan, c.offer), state: undefined, pill: undefined, candidates: exitPlanView(c.exitPlan, c.offer).candidates.map((x) => [x.text, x.result, x.worst]), plan: exitPlanView(c.exitPlan, c.offer).plan?.text, ties: exitPlanView(c.exitPlan, c.offer).ties.map((t) => t.text) } : null,
        (() => { const v = clarificationView(c.decision, c.offer, c.intent); return v ? [v.topic, v.question, v.why, v.answers.map((a) => a.label), v.more.map((m) => [m.topic, m.question])] : null; })(),
        plainLanguageView(c.offer).map((i) => [i.topic, i.paraphrase, i.doubt]),
        beforeYouPayView({ total: c.total, offer: c.offer, decision: c.decision, exitPlan: c.exitPlan }),
      ];
      const text = JSON.stringify(views);
      expect(bannedIn(text), `${c.name}: ${text}`).toEqual([]);
    }
  });
});

describe('hero crash test (F01/F04/F05) — ambiguous trial B', () => {
  it('conditional headline is built from the actual witness, breakpoint and groups', () => {
    const v = dv(ambiguousB());
    expect(v.state).toBe('UNRESOLVED');
    expect(v.headline).toBe('Depends on something the page doesn’t say');
    expect(v.conditional).toEqual([
      'If cancelling only counts once the merchant has processed it and processing takes 24 h or longer: modeled total $119.88, including a renewal charge.',
      'If cancelling counts when you request it: modeled total $0.00.',
    ]);
    expect(v.breakpoint).toContain('if processing takes 24 h or longer (cancellation effective at 3 Dec 2026, 12:00 UTC or later), it conflicts with your budget and your renewal preference');
    expect(v.breakpoint).toContain('if it takes less than 24 h, nothing conflicts');
  });

  it('shows the latest request that is within budget in every modeled case (from planExits), and the assumption chip names the field', () => {
    const v = dv(ambiguousB());
    expect(v.latestRequest?.at).toBe('2026-11-30T11:59:59Z');
    expect(v.latestRequest?.firstFailingAfter).toBe('2026-11-30T12:00:00Z');
    expect(v.latestRequest?.from).toBe('2026-11-26T00:00:00Z');
    expect(v.latestRequest?.text).toBe('Request cancellation any time from 26 Nov 2026, 00:00 UTC up to 30 Nov 2026, 11:59:59 UTC and the modeled total is at most $0.00 in every modeled case. From 30 Nov 2026, 12:00 UTC it no longer works in every modeled case.');
    expect(v.chips.map((c) => c.text).join(' ')).toContain('more than one reading of when cancelling takes effect');
    expect(v.chips.map((c) => c.text).join(' ')).toContain('0 to 72 h');
  });

  it('groups outcomes by reading with ranges only per reading — never a sum of unrelated maxima', () => {
    const v = dv(ambiguousB());
    expect(v.groups.map((g) => g.cause)).toEqual(['If cancelling only counts once the merchant has processed it', 'If cancelling counts when you request it']);
    expect(v.groups[0]?.range).toBe('$0.00 to $119.88');
    expect(v.groups[1]?.range).toBe('$0.00 to $0.00');
    expect(v.overallRange).toBe('$0.00 to $119.88');
    expect(JSON.stringify(v)).not.toContain('$239.76'); // 2 × 119.88 would be a summed maximum
  });

  it('possible conflicts are listed as conditional, not definite', () => {
    const v = dv(ambiguousB());
    expect(v.conflicts).toEqual([]);
    expect(v.possibleConflicts).toContain('Modeled total $119.88 is over your budget of $0.00.');
  });

  it('strict vs inclusive vs unknown cutoff wording follows the engine breakpoint side', () => {
    expect(dv(inclusiveB()).conditional[0]).toContain('processing takes longer than 24 h');
    expect(dv(inclusiveB()).latestRequest?.text).toContain('up to 30 Nov 2026, 12:00 UTC');
    expect(dv(inclusiveB()).latestRequest?.text).toContain('From 30 Nov 2026, 12:00:01 UTC it no longer works');
    const u = dv(inclusivityUnknownB());
    expect(u.groups[0]?.lines.map((l) => l.sentence)).toContain('If cancelling only counts once the merchant has processed it and processing takes exactly 24 h: modeled total unknown — it depends on whether cancelling exactly at the deadline counts.');
    expect(u.groups[0]?.range).toBeNull();
    expect(u.breakpoint).toContain('At exactly 24 h the page doesn’t say which way it goes.');
  });

  it('completion-effective: definite conflict, no reading prefix', () => {
    const v = dv(completionB());
    expect(v.state).toBe('VIOLATION_FOUND');
    expect(v.conditional[0]).toBe('If processing takes 24 h or longer: modeled total $119.88, including a renewal charge.');
    expect(v.conflicts).toContain('A renewal charge of $119.88 falls on 3 Dec 2026, 12:00 UTC, inside the period you’re checking.');
  });

  it('honest trial: matches, scoped coverage note, no chips', () => {
    const v = dv(honestB());
    expect(v.state).toBe('SUPPORTED_IN_MODEL');
    expect(v.chips).toEqual([]);
    expect(v.coverageNote).toBe('Checked 1 modeled case for annual, from 26 Nov 2026, 00:00 UTC up to 1 Dec 2027, 00:00 UTC, using only the terms shown on the page.');
    expect(v.disclaimer).toContain('Not a promise by the merchant');
  });
});

describe('unknown is never $0', () => {
  it('missing renewal price: total "unknown", no numeric maximum, no $0 scenario', () => {
    const c = missingPriceB();
    const v = dv(c);
    expect(v.conditional).toEqual(['As the page reads: modeled total unknown — it depends on the renewal price and schedule.']);
    expect(v.groups[0]?.range).toBeNull();
    expect(v.overallRange).toBeNull();
    expect(v.unknowns).toEqual(['the renewal price and schedule']);
    expect(trueTotalView(c.total, c.offer).projected).toBe('unknown');
  });

  it('one-time option with unknown shipping: due now and minimum are "unknown", not $26.99 or $0', () => {
    const c = unknownPriceA();
    const t = trueTotalView(c.total, c.offer);
    expect([t.dueNow, t.minimum, t.projected]).toEqual(['unknown', 'unknown', 'unknown']);
    expect(t.unknowns).toEqual(['shipping, tax and other fees (onetime)']);
    expect(fmtMoney(null)).toBe('unknown');
  });
});

describe('SP-6: "What makes up this total" never puts an unknown component in today’s charge', () => {
  it('unknown renewal (engine inDueNow = "may be due now") → "may be part of …"; the known $0.00 due-now stays in today’s charge', () => {
    const c = missingPriceB();
    const rows = trueTotalView(c.total, c.offer).components.map((x) => [x.label, x.amount, x.detail]);
    expect(rows).toContainEqual(['Renewal charge (avoidable only by cancelling in time)', 'unknown', 'may be part of today’s charge · may be part of the minimum']);
    expect(rows).toContainEqual(['Due now', '$0.00', 'in today’s charge · in the minimum']);
    for (const [, amount, detail] of rows) if (amount === 'unknown') expect(detail).not.toMatch(/(^|· )in today’s charge/);
  });
  it('known components keep the definite wording when the engine computed today’s charge', () => {
    const t = trueTotalView(mealKitA().total, mealKitA().offer);
    expect(t.components.map((x) => x.detail)).toEqual(['in today’s charge · in the minimum', '2 times · in the minimum']);
  });
});

describe('meal kit A (F12/F31)', () => {
  it('true total 999 + 2×2999 = $69.97 and definite conflicts in plain words', () => {
    const c = mealKitA();
    const t = trueTotalView(c.total, c.offer);
    expect([t.dueNow, t.minimum, t.projected]).toEqual(['$9.99', '$69.97', '$69.97']);
    expect(t.horizonLabel).toBe('Counted from 26 Nov 2026, 00:00 UTC up to 1 Jan 2027, 00:00 UTC (that moment not included).');
    const v = dv(c);
    expect(v.conflicts).toEqual(['Modeled total $69.97 is over your budget of $25.00.', 'This option includes 3; you asked for exactly 1.']);
  });

  it('before-you-pay never calls mandatory follow-on charges cancellable', () => {
    const c = mealKitA();
    const b = beforeYouPayView({ total: c.total, offer: c.offer, decision: c.decision });
    expect(b.statements).toEqual([
      'Today you pay $9.99.',
      'You also commit to 2 more charges of $29.99, every 7 days.',
      'The follow-on charges are mandatory; cancelling isn’t modeled as avoiding them.',
    ]);
    expect(b.cost).toBe('$69.97 if you don’t cancel, up to 1 Jan 2027, 00:00 UTC.');
  });
});

describe('exit plan C (F07/F09)', () => {
  it('feasible: earliest robust plan, latest request S+96h−1s, tie reported', () => {
    const c = exitC();
    const v = exitPlanView(c.exitPlan ?? c.decision, c.offer);
    expect(v.state).toBe('SUPPORTED_IN_MODEL');
    expect(v.plan?.text).toBe('Buy the option shown and request cancellation right after buying (1 Dec 2026, 00:00 UTC).');
    expect(v.ties.map((t) => t.text)).toContain('Buy the option shown and request cancellation at 4 Dec 2026, 23:59:59 UTC.');
    expect(v.latest?.text).toBe('Request cancellation any time from 1 Dec 2026, 00:00 UTC up to 4 Dec 2026, 23:59:59 UTC and the modeled total is at most $0.00 in every modeled case. From 5 Dec 2026, 00:00 UTC it no longer works in every modeled case.');
  });

  it('infeasible (access ends on request): reason given, budget never suggested to change', () => {
    const c = exitCInfeasible();
    const v = exitPlanView(c.exitPlan ?? c.decision, c.offer);
    expect(v.state).toBe('NO_SUPPORTED_PLAN');
    expect(v.plan).toBeNull();
    // Never a union of constraints across different plans (review item 11).
    expect(v.reasons[0]).toBe('Each plan we checked conflicts with at least one of your requirements in some modeled case. The table shows which.');
    expect(v.candidates.find((c) => c.text.includes('right after buying'))?.result).toBe('Conflicts with the date you need access until');
    expect(JSON.stringify(v)).not.toMatch(/raise|increase|higher budget|more budget|spend more/i);
  });

  it('unresolved (access end unknown): accessEnd is the next question with three plain answers', () => {
    const c = exitCUnresolved();
    const e = c.exitPlan;
    expect(e?.state).toBe('UNRESOLVED');
    const q = e ? clarificationView(e, c.offer, c.intent) : null;
    expect(q?.topic).toBe('When access ends after cancelling');
    expect(q?.question).toBe('After cancelling, does access end immediately, when cancellation completes, or at the end of the current paid or trial period?');
    expect(q?.answers.map((a) => a.label)).toEqual([
      'Access ends as soon as you request cancellation', 'Access ends when the cancellation is processed', 'Access lasts until the end of the period you are in',
    ]);
    expect(q?.why).toContain('3 possible answers would settle the result.');
  });
});

describe('clarification (F06)', () => {
  it('ambiguous B asks about when cancelling takes effect, with why it matters and no probabilities', () => {
    const c = ambiguousB();
    const q = clarificationView(c.decision, c.offer, c.intent);
    expect(q?.field).toBe('cancellation.effectiveOn');
    expect(q?.question).toBe('Does cancellation take effect when you submit the request, or only when the merchant completes it?');
    expect(q?.why[0]).toBe('Your result depends on this.');
    expect(JSON.stringify(q)).not.toMatch(/probab|%|likely/i);
  });
  it('no question for stale or unavailable results', () => {
    expect(clarificationView(staleB().decision)).toBeNull();
    expect(clarificationView(unavailableB().decision)).toBeNull();
  });
});

describe('stale / unavailable', () => {
  it('show no outcomes, no latest-request claim and no chips', () => {
    for (const c of [staleB(), unavailableB()]) {
      const v = dv(c);
      expect(v.groups).toEqual([]);
      expect(v.conditional).toEqual([]);
      expect(v.latestRequest).toBeNull();
      expect(v.chips).toEqual([]);
    }
    expect(dv(staleB()).headline).toBe('Page changed — check again');
    expect(beforeYouPayView({ total: staleB().total, offer: staleB().offer, decision: staleB().decision, exitPlan: staleB().exitPlan }).staleText).toContain('changed');
  });
});

describe('plain-language view (F30)', () => {
  it('restates typed facts only when every number is in the quote and negation agrees; otherwise quote only', () => {
    const items = plainLanguageView(ambiguousB().offer);
    const by = (topic: string) => items.find((i) => i.topic === topic);
    expect(by('The renewal price and schedule')?.paraphrase).toBe('Renews automatically at $119.88 every year.');
    expect(by('How long a cancellation takes to process')?.paraphrase).toBe('A cancellation can take up to 72 h to process.');
    expect(by('When cancelling takes effect')?.paraphrase).toBeNull(); // ambiguous wording
    expect(by('The cancellation deadline')?.paraphrase).toBeNull(); // date not in the quote
    expect(by('The renewal price and schedule')?.quotes.map((q) => q.quote)).toEqual(['then $119.88/year']);
  });

  it('negation mismatch → quote only (meal kit "plan ends after the third delivery")', () => {
    const items = plainLanguageView(mealKitA().offer);
    const rec = items.find((i) => i.key === 'option:intro.recurring');
    expect(rec?.paraphrase).toBeNull();
    expect(rec?.doubt).toContain('flip the meaning');
  });

  it('negation present on both sides → restatement shown', () => {
    const base = mealKitA().offer;
    const o: Offer = { ...base, options: base.options.map((x) => (x.id === 'intro' ? { ...x, recurring: { kind: 'not_applicable', refs: [{ evidenceId: 'ev_checkout', quote: 'no automatic renewal' }] } } : x)) };
    expect(plainLanguageView(o).find((i) => i.key === 'option:intro.recurring')?.paraphrase).toBe('Does not renew.');
    const obsQ = plainLanguageView({ ...o, cancellation: { ...o.cancellation, effectiveOn: obs('request', 'effective when you request it') } });
    expect(obsQ.find((i) => i.key === 'cancellation.effectiveOn')?.paraphrase).toBe('Cancelling counts when you request it.');
  });
});

describe('provenance lanes (F40/F23) and privacy meter (F39)', () => {
  it('device label only for an on_device source; cloud never gets it; contradictory metadata is "Unknown source"', () => {
    expect(localLaneView({ kind: 'inference', outcome: { ok: true, source: 'on_device', durationMs: 812 } }).label).toBe('Gemini Nano on this device');
    const cloud = localLaneView({ kind: 'inference', outcome: { ok: true, source: 'in_cloud' } });
    expect(cloud.label).not.toMatch(/device/i);
    expect(cloud.tone).toBe('warning');
    expect(localLaneView({ kind: 'inference', outcome: { ok: true, source: 'unknown' } }).label).toBe('Unknown source');
    expect(localLaneView({ kind: 'inference', outcome: { ok: true, source: 'unavailable' } }).label).toBe('Unknown source');
    expect(localLaneView({ kind: 'inference', outcome: { ok: false, source: 'unavailable', reason: 'capability_missing' } }).label).toBe('On-device AI unavailable');
    expect(localLaneView({ kind: 'rules' }).label).toBe('Rules only');
    expect(localLaneView(null).label).toBe('Not run yet');
  });

  it('pack lane shows id, version, trust from provenance and a short fingerprint (never "verified")', () => {
    const p = packLaneView({ packId: 'pk_fictional-trial', version: '1.0.0', trust: 'imported-candidate', digest: `sha256:${'ab'.repeat(32)}` });
    expect(p.label).toBe('pk_fictional-trial v1.0.0');
    expect(p.detail).toContain('candidate only');
    expect(p.fingerprint).toBe('sha256:abababababab…');
    expect(packLaneView({ packId: 'pk_x', version: '1.0.0', trust: 'bundled-reviewed', digest: 'nope' }).fingerprint).toBe('invalid fingerprint');
    expect(packLaneView(null).label).toBe('No public pack');
  });

  it('privacy meter counts from the content-free log and never claims "0 bytes"', () => {
    const v = privacyMeterView([
      { type: 'run', promptId: 'n1', source: 'on_device', ok: true, durationMs: 900, inputChars: 1200, at: 1 },
      { type: 'run', promptId: 'n1', source: 'in_cloud', ok: false, durationMs: 0, inputChars: 1200, at: 2 },
      { type: 'guard_refused', promptId: 'n1', state: 'unavailable', at: 3 },
      { type: 'egress_blocked', channel: 'img', at: 4 },
      { type: 'capability', state: 'available', at: 5 },
    ]);
    expect([v.onDeviceRuns, v.guardRefusals, v.blockedAttempts]).toEqual([1, 1, 2]);
    expect(v.lines).toEqual(['1 on-device AI run', '1 run refused before the model started', '2 blocked or discarded attempts']);
    expect(JSON.stringify(v)).not.toMatch(/0 bytes|zero bytes/i);
  });
});

describe('format', () => {
  it('durations are exact', () => {
    expect(fmtSeconds('86400')).toBe('24 h');
    expect(fmtSeconds('259200')).toBe('72 h');
    expect(fmtSeconds('90061')).toBe('25 h 1 min 1 s');
    expect(fmtSeconds('0')).toBe('0 s');
  });
});
