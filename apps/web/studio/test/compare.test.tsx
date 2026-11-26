/**
 * F45 Compare view (jsdom). Uses only the fixed synthetic offers from demo.ts and the real engine
 * (no fake answers): comparable and not-comparable lists render separately, with reasons; every
 * figure links to an evidence quote; copy passes the banned-phrase checks; no request is made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { money } from '@sd/domain';
import { Compare, ComparisonView } from '../src/Compare.js';
import { DEMO_CASES } from '../src/demo.js';
import type { ComparisonResult } from '../../../../packages/engine/src/compare.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Same lists as packages/ui/test/cases.ts (REVIEW §4), plus the F45 copy bans. */
const BANNED_PHRASES = ['safe', 'guaranteed', 'good to go', 'verified by square deal', 'we recommend', 'best deal', 'recommend', 'you should', 'we advise', 'our advice'];
const RAW = [/SUPPORTED_IN_MODEL|VIOLATION_FOUND|NO_SUPPORTED_PLAN|UNRESOLVED|UNAVAILABLE|\bSTALE\b/, /\boption:[a-z]/, /\bcancellation\.[a-z]/, /\baddon:[a-z]/,
  /\b(SAT|VIOL|UNK)\b/, /\bintent\.[a-z]/i, /\boffer\.[a-z]/i, /\bcalendar_/, /\bbest\b/i, /\bcheapest\b/i, /_(differs|unknown|input|terms)\b/];
function bannedIn(text: string): string[] {
  const lower = text.toLowerCase();
  return [...BANNED_PHRASES.filter((b) => lower.includes(b)), ...RAW.filter((r) => r.test(text)).map(String)];
}

let host: HTMLDivElement; let root: Root;
const fetchSpy = vi.fn();
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); vi.stubGlobal('fetch', fetchSpy); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); fetchSpy.mockReset(); });

const clock = () => Date.parse('2026-11-26T10:00:00Z');
const section = (name: RegExp) => [...host.querySelectorAll('section')].find((s) => name.test(s.querySelector('h3')?.textContent ?? ''));
const check = async (label: RegExp) => {
  const l = [...host.querySelectorAll('label')].find((x) => label.test(x.textContent ?? ''));
  const i = l?.querySelector('input');
  if (!i) throw new Error(`no input ${String(label)}`);
  await act(async () => { i.click(); });
};
const choose = async (label: RegExp, value: string) => {
  const l = [...host.querySelectorAll('label')].find((x) => label.test(x.textContent ?? ''));
  const s = l?.querySelector('select');
  if (!s) throw new Error(`no select ${String(label)}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(s, value);
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
/** Every figure is a link to a footnote that exists and holds at least one quote. */
function expectFiguresLinked() {
  const figs = [...host.querySelectorAll<HTMLAnchorElement>('a.fig')];
  for (const a of figs) {
    const id = a.getAttribute('href')?.slice(1) ?? '';
    const note = host.querySelector(`[id="${id}"]`);
    expect(note, id).not.toBeNull();
    expect(note?.querySelectorAll('blockquote').length ?? 0).toBeGreaterThan(0);
  }
  return figs;
}

describe('F45 Compare view', () => {
  it('default view: ranks the two synthetic annual memberships by worst-case total; meal boxes are not comparable, with reasons', async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    const text = host.textContent ?? '';
    expect(text).toContain('Ranked by your selected criteria under modeled assumptions.');
    expect(host.querySelector('textarea, input[type="text"], [contenteditable]')).toBeNull();
    const ranked = [...(section(/^Comparable offers$/)?.querySelectorAll('li[data-entry]') ?? [])];
    expect(ranked.map((li) => li.getAttribute('data-entry'))).toEqual(['demo_fitness_basic/annual', 'demo_fitness/annual']);
    expect(ranked[0]?.textContent).toContain('Position 1');
    expect(ranked[0]?.querySelector('a.fig')?.textContent).toBe('$49.00');
    expect(ranked[1]?.textContent).toContain('Position 2');
    expect(ranked[1]?.querySelector('a.fig')?.textContent).toBe('$119.88');
    expect(section(/^Comparable offers$/)?.textContent).toContain('billing recurring every 1 calendar year');
    const items = [...(section(/^Not comparable$/)?.querySelectorAll('li[data-entry]') ?? [])];
    expect(items.map((li) => li.getAttribute('data-entry'))).toEqual(['demo_meal/intro', 'demo_meal/onetime']);
    const reasons = (li: Element | undefined) => [...(li?.querySelectorAll('[data-reason]') ?? [])].map((r) => r.getAttribute('data-reason'));
    expect(reasons(items[0])).toEqual(['amount_unknown', 'quantity_unknown', 'total_unknown']);
    expect(reasons(items[1])).toEqual(['billing_differs']);
    expect(items[0]?.textContent).toContain('An amount is not known');
    expect(items[0]?.textContent).toContain('recurring charge');
    expect(items[0]?.textContent).not.toMatch(/\$0\.00|\$9\.99/); // unknown is never shown as a number
    expect(items[1]?.textContent).toContain('Different billing structure');
    expectFiguresLinked();
    expect(bannedIn(text)).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("each ranked total's evidence quotes occur in that offer's own synthetic checkout text, not the other's", async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    const summaryOf = (merchantKey: string) => DEMO_CASES.find((c) => c.merchantKey === merchantKey)?.checkoutSummary ?? '';
    const ranked = [...(section(/^Comparable offers$/)?.querySelectorAll('li[data-entry]') ?? [])];
    expect(ranked).toHaveLength(2);
    const merchants = ['fictional-fitness-basic', 'fictional-fitness-plus'];
    ranked.forEach((li, i) => {
      const href = li.querySelector('a.fig')?.getAttribute('href') ?? '';
      expect(href).toBe(`#cmp-${i}-total`);
      const quotes = [...(host.querySelector(`[id="${href.slice(1)}"]`)?.querySelectorAll('blockquote') ?? [])].map((b) => b.textContent ?? '');
      expect(quotes.length).toBeGreaterThan(0);
      const own = summaryOf(merchants[i] ?? '');
      const other = summaryOf(merchants[1 - i] ?? '');
      for (const q of quotes) { expect(own, q).toContain(q); expect(other, q).not.toContain(q); }
    });
    // The new case is visibly fictional and claims no merchant promise.
    expect(summaryOf('fictional-fitness-basic')).toMatch(/fictional store \(not a real offer and not a merchant guarantee\)/);
  });

  it('choosing a billing structure ranks within that group; every figure links to its evidence quote', async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    await check(/One box, at most \$25/);
    await choose(/Billing structure to compare/, 'one-time');
    const ranked = section(/^Comparable offers$/);
    const li = [...(ranked?.querySelectorAll('li[data-entry]') ?? [])];
    expect(li.map((x) => x.getAttribute('data-entry'))).toEqual(['demo_meal/onetime']);
    expect(li[0]?.textContent).toContain('$26.99');
    expect(ranked?.textContent).toContain('nothing to rank it against');
    const figs = expectFiguresLinked();
    expect(figs.map((a) => a.textContent)).toEqual(['$26.99', '$26.99', '1', 'one-time']);
    expect(section(/^Evidence behind each figure$/)?.textContent).toContain('$26.99 one-time box');
    const nc = section(/^Not comparable$/);
    expect(nc?.querySelector('[data-entry="demo_fitness/annual"] [data-reason="billing_differs"]')?.textContent).toContain('Different billing structure');
    expect(bannedIn(host.textContent ?? '')).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('deselecting offers updates both lists; a tie in billing structures ranks nothing', async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    await check(/fictional-meal-box · Intro box/);
    await check(/fictional-fitness-plus · Annual membership/);
    // Left: basic annual and one-time box, one each: no most common structure, nothing ranked.
    expect(section(/^Comparable offers$/)?.textContent).toContain('nothing is ranked');
    expect(section(/^Not comparable$/)?.querySelectorAll('[data-reason="billing_differs"]').length).toBe(2);
    await check(/One-time box/);
    expect(section(/^Comparable offers$/)?.querySelectorAll('li[data-entry]').length).toBe(1);
    expect(section(/^Not comparable$/)?.textContent).toContain('Every selected offer is in the comparable group.');
    await check(/Annual membership \(basic\)/);
    expect(host.textContent).toContain('Select at least one offer.');
  });

  it('ComparisonView: a multi-offer ranking shows positions, ties and linked figures; copy is clean', async () => {
    // A rendered engine-shaped result (rendering test only; engine outcomes are tested in packages/engine).
    const ev = (q: string) => [{ evidenceId: 'ev_demo_checkout', quote: q }];
    const row = (id: string, minor: bigint, rank: number, tied: boolean) => ({
      entryId: `${id}/box`, offerId: id, offerRevision: 'r', optionId: 'box', merchantKey: `fictional-${id}`, optionLabel: 'Box', rank, tiedWithPrevious: tied,
      worstTotal: { value: money('USD', minor), refs: ev(`${id} price`) }, dueNow: { value: money('USD', minor), refs: ev(`${id} price`) },
      quantity: { value: 1, refs: ev('one box') }, billing: { value: 'one-time', refs: ev('no subscription') },
      plan: { optionId: 'box', addOnIds: [], purchaseAt: '2026-11-26T10:00:00Z', cancelRequestAt: null }, planBasis: 'fewest_changes_meeting_intent' as const,
      changes: 0, changeRefs: [], state: 'SUPPORTED_IN_MODEL' as const,
    });
    const result: ComparisonResult = {
      basis: { currency: 'USD', purchaseAt: '2026-11-26T10:00:00Z', horizonEnd: '2027-02-24T10:00:00Z', quantity: 1, billing: 'one-time' },
      order: ['worst_total', 'changes'],
      ranked: [row('a', 2450n, 1, false), row('b', 2450n, 1, true), row('c', 2699n, 3, false)],
      notComparable: [{ entryId: 'eu/box', offerId: 'eu', offerRevision: 'r', optionId: 'box', merchantKey: 'fictional-eu', optionLabel: 'Box', state: null,
        reasons: [{ code: 'currency_differs', detail: 'Amounts are in EUR, not USD; no conversion is made.', fields: ['option:box.dueNow'] }] }],
      assumptions: ['Unknown amounts are never treated as zero.'],
    };
    await act(async () => root.render(<ComparisonView result={result} />));
    const t = host.textContent ?? '';
    expect(t).toContain('Position 1');
    expect(t).toContain('Tied at position 1');
    expect(t).toContain('Position 3');
    expect(t).toContain('Different currency: Amounts are in EUR, not USD; no conversion is made. (price due now)');
    expect(expectFiguresLinked().length).toBe(12);
    expect(bannedIn(t)).toEqual([]);
  });

  it('the banned-phrase checker catches the phrases it guards (control)', () => {
    for (const bad of ['Best deal!', 'We recommend this', 'option:intro.recurring', 'UNRESOLVED', 'the cheapest offer', 'quantity_differs']) expect(bannedIn(bad).length).toBeGreaterThan(0);
  });
});
