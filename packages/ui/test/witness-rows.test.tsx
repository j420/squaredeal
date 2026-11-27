// @vitest-environment jsdom
/**
 * F01 per-witness rows: changed condition, consequence, that case's own evidence and labelled
 * assumptions, ranked by consequence. Every decision here is a real engine output (synthetic
 * fixtures); no hand-made decisions.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { evaluate } from '@sd/engine';
import type { EngineDecision } from '@sd/engine';
import {
  CrashTestCard, WITNESS_NOTE_CAPPED, WITNESS_NOTE_COMPLETE, compareWitnessRows, decisionView, witnessRowsView, type WitnessRow,
} from '../src/index.js';
import { B_NOW, ambiguousB, bannedIn, caseBIntent, caseBOffer, caseBPlan, obs, registryFor, staleB, unk } from './cases.js';
import { intent as fxIntent, offer as fxOffer, option as fxOption, usd } from '../../engine/test/fixtures.js';

afterEach(cleanup);

/** Definite max_total + recurrence + quantity conflicts together (completion-effective trial, 3 units, $10 today). */
const tripleConflict = () => {
  const offer = caseBOffer({ effectiveOn: obs('completion') }, { quantity: obs(3, 'three seats included'), dueNow: obs(usd(1000), '$10.00 due today') });
  const intent = caseBIntent({ quantity: { op: 'eq', n: 1 } });
  return { offer, intent, decision: evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] }) };
};

const SMALLEST = /\b(smallest|minimum|minimal|fewest|closest|nearest)\b/i;

describe('F01 witness rows (view-model)', () => {
  it('ranks definite conflicts by consequence: larger modeled charge first, non-monetary last; summaries follow the same order', () => {
    const { offer, intent, decision } = tripleConflict();
    expect(decision.state).toBe('VIOLATION_FOUND');
    expect(decision.witnesses.map((w) => w.constraintId)).toEqual(['max_total', 'recurrence', 'quantity']);
    // The budget's nearest violating case is the no-delay one ($10.00 today, no renewal); the renewal
    // case charges $119.88, so it ranks first — consequence, not engine order.
    const v = witnessRowsView(decision, offer, intent);
    expect(v.rows.map((r) => [r.constraintId, r.definite, r.charge])).toEqual([
      ['recurrence', true, { kind: 'known', money: { currency: 'USD', minor: '11988' } }],
      ['max_total', true, { kind: 'known', money: { currency: 'USD', minor: '1000' } }],
      ['quantity', true, { kind: 'none' }],
    ]);
    expect(decisionView({ decision, offer, intent }).conflicts).toEqual(v.rows.map((r) => r.consequence));
  });

  it('ranking is stable under any permutation of the engine witnesses', () => {
    const { offer, intent, decision } = tripleConflict();
    const base = JSON.stringify(witnessRowsView(decision, offer, intent));
    const ws = decision.witnesses;
    const perms = [[2, 1, 0], [1, 2, 0], [2, 0, 1], [0, 2, 1], [1, 0, 2]];
    for (const p of perms) {
      const d: EngineDecision = { ...decision, witnesses: p.map((i) => ws[i]!) };
      expect(JSON.stringify(witnessRowsView(d, offer, intent))).toBe(base);
    }
  });

  it('an unknown charge is never ranked as 0: it comes before every known amount of the same certainty', () => {
    const row = (constraintId: WitnessRow['constraintId'], charge: WitnessRow['charge'], definite = true) => ({
      key: `${constraintId}|w`, constraintId, definite, word: '', requirement: '', changed: '', consequence: '', charge, quotes: [], assumptions: [],
      metric: { edits: 0, deltaSec: '0' },
    });
    const rows = [
      row('max_total', { kind: 'known', money: { currency: 'USD', minor: '1' } }),
      row('quantity', { kind: 'none' }),
      row('max_exit_fee', { kind: 'known', money: { currency: 'EUR', minor: '99999' } }),
      row('recurrence', { kind: 'unknown' }),
      row('access', { kind: 'none' }, false),
      row('currency', { kind: 'known', money: { currency: 'USD', minor: '0' } }),
    ];
    const sorted = [...rows].sort((a, b) => compareWitnessRows(a, b, 'USD')).map((r) => r.constraintId);
    // unknown → USD $0.01 → USD $0.00 (a known zero is a real amount) → EUR (never converted) → none; conditional last.
    expect(sorted).toEqual(['recurrence', 'max_total', 'currency', 'max_exit_fee', 'quantity', 'access']);
    expect([...rows].reverse().sort((a, b) => compareWitnessRows(a, b, 'USD')).map((r) => r.constraintId)).toEqual(sorted);
  });

  it('ambiguous B: each row states the changed condition, labels its assumptions, and cites only its own reading', () => {
    const c = ambiguousB();
    const v = witnessRowsView(c.decision, c.offer, c.intent);
    expect(v.rows.length).toBeGreaterThan(0);
    expect(v.note).toBe(WITNESS_NOTE_COMPLETE);
    for (const r of v.rows) {
      expect(r.definite).toBe(false);
      expect(r.word).toBe('May conflict');
      expect(r.changed).toBe('Your plan as entered, if the merchant takes 24 h to process the cancellation.');
      expect(r.assumptions.every((a) => a.startsWith('Assumed: '))).toBe(true);
      expect(r.assumptions.join(' ')).toMatch(/not a time the merchant promised/);
      const quotes = r.quotes.map((q) => q.quote);
      expect(quotes).toContain('wording completion'); // the reading this case rests on
      expect(quotes).not.toContain('wording request'); // never the other reading's quote
      expect(quotes).toContain('then $119.88/year');
    }
  });

  it('capped enumeration: the note says cases may differ and no row or note claims the nearest/smallest change', () => {
    const c = ambiguousB();
    const d = evaluate({ offer: c.offer, intent: c.intent, now: B_NOW, plans: [caseBPlan()], limits: { maxWorldsPerPlan: 4 } });
    expect(d.coverage.gaps.some((g) => g.kind === 'cap')).toBe(true);
    const v = witnessRowsView(d, c.offer, c.intent);
    expect(v.rows.length).toBeGreaterThan(0);
    expect(v.note).toBe(WITNESS_NOTE_CAPPED);
    expect(JSON.stringify(v)).not.toMatch(SMALLEST);
    // Uncapped: the "nearest" wording is qualified by "among the cases we modeled".
    expect(witnessRowsView(c.decision, c.offer, c.intent).note).toMatch(/among the cases we modeled — not every possible case/);
  });

  it('stale decisions have no rows; an honest offer has none either', () => {
    const s = staleB();
    expect(witnessRowsView(s.decision, s.offer, s.intent)).toEqual({ rows: [], note: null });
    const offer = fxOffer({ options: [fxOption('one', { dueNow: obs(usd(500), '$5.00 today') })] });
    const intent = fxIntent({ maxTotal: usd(1000) });
    expect(witnessRowsView(evaluate({ offer, intent, now: B_NOW }), offer, intent).rows).toEqual([]);
  });
});

describe('F01 witness charge: unknown is never $0 (review)', () => {
  it('real engine: a max_total violation whose total is unknown (known part already over budget) is "unknown" and ranks ahead of the definite known-amount row', () => {
    const offer = caseBOffer({ effectiveOn: obs('completion') }, { dueNow: obs(usd(500), '$5.00 today'), extraFees: unk('shipping') });
    const intent = caseBIntent();
    const d = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] });
    const w = d.worlds.find((x) => x.worldId === d.witnesses.find((y) => y.constraintId === 'max_total')?.worldId);
    expect(w?.total).toBeNull();
    expect(w?.lowerBound).toEqual(usd(500));
    const rows = witnessRowsView(d, offer, intent).rows;
    expect(rows.map((r) => [r.constraintId, r.definite, r.charge.kind])).toEqual([['max_total', true, 'unknown'], ['recurrence', true, 'known']]);
    expect(JSON.stringify(rows[0]?.charge)).not.toMatch(/"minor"/);
  });

  // The engine never reports a recurrence or exit-fee VIOLATION with an unknown amount (those verdicts
  // are UNK), so these two branches start from a real decision with ONE labelled world edit each.
  it('recurrence witness whose renewal charge is uncertain → "unknown", ahead of a known-amount row', () => {
    const offer = caseBOffer({ effectiveOn: obs('completion') }, { dueNow: obs(usd(500), '$5.00 today') });
    const intent = caseBIntent();
    const real = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] });
    const wid = real.witnesses.find((y) => y.constraintId === 'recurrence')?.worldId;
    const d: EngineDecision = { ...real, worlds: real.worlds.map((w) => (w.worldId === wid ? { ...w, uncertainCharges: [{ id: `${w.worldId}/recurring#1`, at: w.plan.purchaseAt, amount: null, label: 'Renewal', dependsOn: ['option:annual.recurring'] }] } : w)) };
    const rows = witnessRowsView(d, offer, intent).rows;
    expect(rows.find((r) => r.constraintId === 'recurrence')?.charge).toEqual({ kind: 'unknown' });
    expect(rows[0]?.constraintId).toBe('recurrence');
  });

  it('exit-fee witness whose fee is unknown → "unknown", never $0', () => {
    const offer = caseBOffer({ effectiveOn: obs('request') }, { exitFee: obs({ kind: 'fixed', amount: usd(5000) }, 'a $50 early-exit fee'), minimumTermPeriods: obs(2, 'two-year minimum term') });
    const intent = caseBIntent({ maxExitFee: usd(1000), maxTotal: usd(100000) });
    const real = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] });
    const x = real.witnesses.find((y) => y.constraintId === 'max_exit_fee');
    expect(x).toBeDefined();
    const d: EngineDecision = { ...real, worlds: real.worlds.map((w) => (w.worldId === x?.worldId ? { ...w, exitFee: { kind: 'unknown', dependsOn: ['option:annual.exitFee'] } } : w)) };
    expect(witnessRowsView(real, offer, intent).rows.find((r) => r.constraintId === 'max_exit_fee')?.charge).toEqual({ kind: 'known', money: usd(5000) });
    expect(witnessRowsView(d, offer, intent).rows.find((r) => r.constraintId === 'max_exit_fee')?.charge).toEqual({ kind: 'unknown' });
  });
});

describe('F01 witness rows (CrashTestCard, jsdom)', () => {
  it('ambiguous B: every row renders its own quote with Show on page; assumptions are a labelled list', () => {
    const c = ambiguousB();
    const show = vi.fn();
    render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={registryFor(c.offer)} currentRevision="rev1" onShowOnPage={show} />);
    const list = screen.getByRole('list', { name: 'Conflicting cases, most consequential first' });
    const items = within(list).getAllByRole('listitem').filter((li) => li.classList.contains('sd-witness'));
    expect(items.length).toBe(witnessRowsView(c.decision, c.offer, c.intent).rows.length);
    for (const li of items) {
      expect(li.textContent).toContain('What changes from your plan: Your plan as entered, if the merchant takes 24 h');
      expect(within(li).getByRole('list', { name: 'Assumptions in this case' }).textContent).toMatch(/^Assumed: /);
      const quotes = [...li.querySelectorAll('blockquote, q')].map((q) => q.textContent ?? '').join(' | ');
      expect(quotes).toContain('wording completion');
      expect(quotes).not.toContain('wording request');
      const btns = within(li).getAllByRole('button', { name: 'Show on page' });
      expect(btns.length).toBeGreaterThan(0);
      fireEvent.click(btns[0]!);
    }
    expect(show).toHaveBeenCalledTimes(items.length);
    expect(bannedIn(list.textContent ?? '')).toEqual([]);
  });

  it('a quote whose evidence is missing from the registry gets no Show on page button in its row', () => {
    const c = ambiguousB();
    render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={new Map()} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    const list = screen.getByRole('list', { name: 'Conflicting cases, most consequential first' });
    expect(within(list).queryAllByRole('button', { name: 'Show on page' })).toEqual([]);
  });
});
