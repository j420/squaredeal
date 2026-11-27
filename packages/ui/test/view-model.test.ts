/** View-model tests over REAL engine outputs (see cases.ts). */
import { describe, expect, it } from 'vitest';
import { calendarDays, type DecisionState, type Evidence, type Offer } from '@sd/domain';
import { evaluate, reconcileExpectations } from '@sd/engine';
import {
  STATE_COPY, beforeYouPayView, clarificationView, decisionView, exitPlanView, expectationsView, fmtMoney, fmtSeconds, futureTotalsView,
  PLAN_LINE_ONLY, localLaneView, packLaneView, plainLanguageView, privacyMeterView, trueTotalView,
} from '../src/index.js';
import {
  ALL_CASES, B_NOW, ambiguousB, bannedIn, caseBIntent, caseBOffer, caseBPlan, completionB, exitC, exitCInfeasible, exitCUnresolved, honestB,
  inclusiveB, inclusivityUnknownB, mealKitA, missingPriceB, obs, registryFor, staleB, unavailableB, unknownPriceA,
} from './cases.js';
import {
  alts, intent as fxIntent, obs as fxObs, offer as fxOffer, option as fxOption, unk, usd as fxUsd,
} from '../../engine/test/fixtures.js';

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
    // WP3 (F31): today's total is unknown here, so the plan's own $0.00 line is labelled as the plan only.
    expect(rows).toContainEqual([PLAN_LINE_ONLY, '$0.00', 'in today’s charge · in the minimum']);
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
    expect(by('The renewal price and schedule')?.paraphrase).toBe('Recurring charge: $119.88 every year.'); // the quote never says the renewal is automatic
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
    expect(plainLanguageView(o).find((i) => i.key === 'option:intro.recurring')?.paraphrase).toBe('Does not renew automatically.'); // the quote says "automatic"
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
    expect(p.label).toBe('Unreviewed (candidate)');
    expect(p.identity).toBe('pk_fictional-trial v1.0.0');
    expect(p.detail).toContain('Unreviewed (candidate): an imported pack that can add test cases, not facts');
    expect(p.fingerprint).toBe('abababab');
    expect(packLaneView({ packId: 'pk_x', version: '1.0.0', trust: 'bundled-reviewed', digest: 'nope' }).fingerprint).toBe('invalid');
    for (const t of ['bundled-reviewed', 'bundled-unreviewed', 'imported-candidate'] as const) {
      const v = packLaneView({ packId: 'pk_x', version: '1.0.0', trust: t, digest: `sha256:${'ab'.repeat(32)}` });
      expect(`${v.label} ${v.detail}`).not.toMatch(/bundled-unreviewed|imported-candidate|bundled-reviewed|pk_x|candidate only|not reviewed by the owner/);
    }
    expect(packLaneView(null).label).toBe('No public pack');
  });

  it('pack lane: a bundled, unreviewed developer-authored pack never reads as reviewed, model-made, "no AI" or "hand-written"', () => {
    const base = { packId: 'pk_x', version: '1.2.0', digest: `sha256:${'ab'.repeat(32)}` };
    const p = packLaneView({ ...base, trust: 'bundled-unreviewed', provider: 'developer-authored', tooling: 'Claude Code (AI coding assistant)' });
    expect(p.label).toBe('Bundled, not yet reviewed');
    expect(p.detail).toContain('Bundled, not yet reviewed: a synthetic test pack that can add test cases, not facts');
    expect(p.detail).toContain('The pack says it is a synthetic test pack written by the project’s developers with an AI coding assistant, not produced by Square Deal’s runtime AI or by a cloud model (not yet reviewed). It does not come from your page.');
    expect(p.detail).not.toMatch(/Bundled and reviewed/);
    expect(p.tone).toBe('warning');
    // Without an AI tool named, the assistant is not claimed either way.
    expect(packLaneView({ ...base, trust: 'bundled-unreviewed', provider: 'developer-authored', tooling: 'text editor' }).detail)
      .toContain('written by the project’s developers, not produced');
    // Authorship is stated as fact only once the owner reviewed the pack.
    expect(packLaneView({ ...base, trust: 'bundled-reviewed', provider: 'developer-authored', tooling: 'Claude Code (AI coding assistant)' }).detail)
      .toContain('A synthetic test pack written by the project’s developers with an AI coding assistant. It was not produced by Square Deal’s runtime AI');
    for (const trust of ['bundled-unreviewed', 'imported-candidate'] as const) {
      const d = packLaneView({ ...base, trust, provider: 'developer-authored', tooling: 'pen and paper' }).detail;
      expect(d).toMatch(/The pack says it is a synthetic test pack/);
      expect(d).not.toMatch(/^[^.]*\. It was not produced/);
    }
    // A cloud-provider claim is only vouched for once reviewed.
    expect(packLaneView({ ...base, trust: 'bundled-reviewed', provider: 'firebase-ai-logic' }).detail).toMatch(/^Bundled and reviewed\. Proposed by a cloud model/);
    for (const trust of ['bundled-unreviewed', 'imported-candidate'] as const) {
      expect(packLaneView({ ...base, trust, provider: 'firebase-ai-logic' }).detail).toContain('The pack says it was proposed by a cloud model');
    }
    // No combination ever says "no AI" or "hand-written".
    for (const trust of ['bundled-reviewed', 'bundled-unreviewed', 'imported-candidate'] as const) {
      for (const provider of ['developer-authored', 'firebase-ai-logic', undefined] as const) {
        for (const tooling of ['Claude Code (AI coding assistant)', 'text editor', undefined]) {
          const d = packLaneView({ ...base, trust, ...(provider ? { provider } : {}), ...(tooling ? { tooling } : {}) }).detail;
          expect(d).not.toMatch(/no AI|hand-written|hand written|without AI/i);
        }
      }
    }
  });

  it('privacy meter counts from the content-free log and never claims "0 bytes"', () => {
    const v = privacyMeterView([
      { type: 'run', promptId: 'n1', source: 'on_device', ok: true, durationMs: 900, inputChars: 1200, at: 1 },
      { type: 'run', promptId: 'n1', source: 'in_cloud', ok: false, durationMs: 0, inputChars: 1200, at: 2 },
      { type: 'guard_refused', promptId: 'n1', state: 'unavailable', at: 3 },
      { type: 'egress_blocked', channel: 'img', at: 4 },
      { type: 'capability', state: 'available', at: 5 },
    ]);
    expect([v.onDeviceRuns, v.guardRefusals, v.blockedNetwork, v.discardedNonLocal]).toEqual([1, 1, 1, 1]);
    // Kinds are never merged (F39 review): blocked network attempts and discarded non-local results are separate lines.
    expect(v.lines).toEqual(['1 AI check ran on this device', '1 check stopped before any AI ran', '1 blocked network attempt', '1 answer thrown away because it didn’t come from this device', '0 AI checks stopped with no answer (too slow or an error)']);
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

// ── WP3: F04 nonmonotone, F06/F15 user report, F15 neutral expectations, F02 totals ─────────

describe('F04 non-monotone outcome (view-model breakpoint path)', () => {
  it('a fee that makes the budget verdict flip more than once yields the "no single turning point" sentence, never a turning point', () => {
    const now = '2026-11-26T00:00:00Z';
    const o = fxOffer({
      options: [fxOption('daily', {
        recurring: fxObs({ amount: fxUsd(1000), period: calendarDays(1), first: { kind: 'after_purchase', offset: calendarDays(1) } }),
        minimumTermPeriods: fxObs(2), exitFee: fxObs({ kind: 'fixed' as const, amount: fxUsd(1500) }),
      })],
      cancellation: {
        effectiveOn: fxObs<'request' | 'completion'>('completion'), processing: fxObs({ maxSec: '259200', maxClosed: true }),
        cutoff: fxObs({ kind: 'after_purchase', offset: calendarDays(1) }), inclusivity: fxObs<'before' | 'at_or_before'>('before'),
        accessEnd: fxObs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end'),
      },
    });
    const i = fxIntent({ recurrencePolicy: 'recurring_ok', maxTotal: fxUsd(2200) });
    const d = evaluate({ offer: o, intent: i, now, plans: [{ optionId: 'daily', addOnIds: [], purchaseAt: now, cancelRequestAt: '2026-11-26T12:00:00Z' }] });
    expect(d.nonMonotone.length).toBeGreaterThan(0); // precondition: the real engine reports it
    const v = decisionView({ decision: d, offer: o, intent: i });
    expect(v.breakpoint).toBe('The outcome changes more than once as processing time grows, so no single turning point is claimed.');
    // The single-threshold claim ("Turning point: …" / "Turning point (if …)") never appears.
    expect(JSON.stringify(v)).not.toMatch(/Turning point[ :(]/);
    expect(JSON.stringify(v)).not.toMatch(/global minimum|earliest possible|lowest possible/i);
    expect(bannedIn([v.headline, v.breakpoint ?? '', ...v.conditional, ...v.conflicts].join(' '))).toEqual([]);
    // Grammar: every line reads "If <condition>: …", never a dangling "If for some …".
    const lines = v.groups.flatMap((g) => g.lines.map((l) => l.sentence));
    expect(lines).toContain('If processing takes certain modeled times (such as 35 h 59 min 59 s): modeled total $25.00, including a renewal charge.');
    for (const l of lines) expect(l).not.toMatch(/^If (for|in) /);
    // No reading here, so no source is claimed for the group.
    expect(v.groups.every((g) => g.quotes.length === 0)).toBe(true);
  });
});

describe('F05 group sources', () => {
  it('ambiguous B: each reading carries its own quote from the engine refs, never the other reading’s', () => {
    const c = ambiguousB();
    const v = dv(c);
    const byCause = new Map(v.groups.map((g) => [g.cause, g.quotes.map((q) => q.quote)]));
    expect(byCause.get('If cancelling counts when you request it')).toEqual(['wording request']);
    expect(byCause.get('If cancelling only counts once the merchant has processed it')).toEqual(['wording completion']);
    for (const g of v.groups) {
      expect(g.quotes.every((q) => q.field === 'cancellation.effectiveOn' && q.fieldLabel === 'when cancelling takes effect')).toBe(true);
      // Exactly the refs the engine attached to this group.
      // (group keys are `${planId}|cancellation.effectiveOn=<altId>`)
      const src = c.decision.uncertainty?.groups.find((x) => g.key === `${x.planId}|cancellation.effectiveOn=${x.cause['cancellation.effectiveOn'] ?? ''}`);
      expect(src).toBeDefined();
      expect(g.quotes.map(({ evidenceId, quote }) => ({ evidenceId, quote }))).toEqual((src?.refs ?? []).map(({ evidenceId, quote }) => ({ evidenceId, quote })));
    }
  });
  it('a hypothesis reading (no page wording) has no quote and claims no source', () => {
    const offer = caseBOffer({ effectiveOn: alts<'request' | 'completion'>([['request', 'request', 'wording'], ['completion', 'completion', 'hypothesis']]) });
    const intent = caseBIntent();
    const d = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] });
    const v = decisionView({ decision: d, offer, intent });
    const hyp = v.groups.find((g) => g.cause === 'If cancelling only counts once the merchant has processed it');
    const worded = v.groups.find((g) => g.cause === 'If cancelling counts when you request it');
    expect(hyp?.quotes).toEqual([]);
    expect(worded?.quotes.map((q) => q.quote)).toEqual(['wording request']);
  });
});

/** Same real engine decision; the registry says the cited evidence is the user's own note. */
function userReportRegistry(c: ReturnType<typeof honestB>): Map<string, Evidence> {
  const reg = registryFor(c.offer);
  for (const [k, e] of reg) reg.set(k, { ...e, sourceKind: 'user_report', captureMethod: 'user_report' });
  return reg;
}

describe('F06/F15 result resting on the user’s own note', () => {
  it('honest trial with user-reported evidence: chip shown, no plain "Matches" wording, engine state unchanged', () => {
    const c = honestB();
    const plain = decisionView({ decision: c.decision, offer: c.offer, intent: c.intent, registry: registryFor(c.offer) });
    expect(plain.basedOnUserReport).toBe(false);
    expect(plain.pill.word).toBe('Matches');
    const v = decisionView({ decision: c.decision, offer: c.offer, intent: c.intent, registry: userReportRegistry(c) });
    expect(v.state).toBe('SUPPORTED_IN_MODEL');
    expect(c.decision.state).toBe('SUPPORTED_IN_MODEL');
    expect(v.basedOnUserReport).toBe(true);
    expect(v.chips.map((x) => x.text)).toContain('Based on your note, not the merchant’s page');
    expect(v.pill.word).toBe('Matches what you told us');
    expect(v.headline).toBe('Matches what you told us — within what we could check');
    expect(v.headline).not.toMatch(/what you asked for/);
  });
  it('a non-matching state keeps its own word but still shows the chip; stale shows neither', () => {
    const c = completionB();
    const v = decisionView({ decision: c.decision, offer: c.offer, intent: c.intent, registry: userReportRegistry(c) });
    expect(v.pill.word).toBe('Conflicts');
    expect(v.chips[0]?.text).toBe('Based on your note, not the merchant’s page');
    const s = staleB();
    const sv = decisionView({ decision: s.decision, offer: s.offer, intent: s.intent, registry: userReportRegistry(s) });
    expect(sv.basedOnUserReport).toBe(false);
    expect(sv.chips).toEqual([]);
  });
});

const INTENT_WORDS = /\b(misled|mislead\w*|hid|hidden|hide|trick\w*|deceptive|deceiv\w*|scam\w*)\b/i;

describe('F15 expectation rows', () => {
  it('renewal preference is "Unclear" when the recurrence is unknown', () => {
    const offer = caseBOffer({ effectiveOn: obs('completion') }, { recurring: unk('renewal terms') });
    const intent = caseBIntent();
    const d = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] });
    const rows = expectationsView(reconcileExpectations(d), intent, d.state, registryFor(offer));
    const r = rows.find((x) => x.key === 'recurrence');
    expect(r?.word).toBe('Unclear');
    expect(r?.status).toBe('uncertain');
    expect(r?.text).toBe('Whether your renewal preference holds depends on terms that are unclear or unresolved.');
  });
  it('never contains intent-attributing words in any real case (control: the pattern catches them)', () => {
    expect(INTENT_WORDS.test('The merchant hid the fee')).toBe(true);
    for (const f of ALL_CASES) {
      const c = f();
      const rows = expectationsView(reconcileExpectations(c.decision), c.intent, c.decision.state);
      for (const r of rows) expect(`${r.requirement} ${r.word} ${r.text}`).not.toMatch(INTENT_WORDS);
    }
  });
});

describe('F02 future totals', () => {
  it('explicit half-open UTC horizon, due now from the true total, exact modeled total at the chosen time', () => {
    const c = honestB();
    const t = futureTotalsView({ purchaseAt: B_NOW, horizonEnd: c.intent.horizonEnd, requestAt: '2026-12-02T12:00:00Z', result: c.decision, total: c.total, offer: c.offer });
    expect(t.horizon).toBe('From 26 Nov 2026, 00:00 UTC up to 1 Dec 2027, 00:00 UTC (that moment not included). Times are UTC.');
    expect(t.dueNow).toBe('$0.00');
    expect(t.projectedLabel).toBe('Modeled total if you request cancellation at 2 Dec 2026, 12:00 UTC, up to 1 Dec 2027, 00:00 UTC');
    expect(t.projected).toBe('$0.00');
  });
  it('missing renewal price: projected is unknown, never a number; no result → not checked', () => {
    const c = missingPriceB();
    const t = futureTotalsView({ purchaseAt: B_NOW, horizonEnd: c.intent.horizonEnd, requestAt: null, result: c.decision, total: c.total, offer: c.offer });
    expect(t.projected).toMatch(/^unknown/);
    expect(t.projected).not.toMatch(/\$/);
    expect(futureTotalsView({ purchaseAt: B_NOW, horizonEnd: c.intent.horizonEnd, requestAt: null }).projected).toBe('not checked');
    expect(futureTotalsView({ purchaseAt: B_NOW, horizonEnd: c.intent.horizonEnd, requestAt: null }).dueNow).toBeNull();
  });
});
