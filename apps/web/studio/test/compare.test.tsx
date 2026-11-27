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
import type { ComparisonResult } from '@sd/engine';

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
/** F45: the viewer's "same thing" confirmation checkbox. */
const SAME = /^ ?I checked: the selected offers give me the same thing/;
const section = (name: RegExp) => [...host.querySelectorAll('section')].find((s) => name.test(s.querySelector('h2')?.textContent ?? ''));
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

/** Page text of the demo case an entry ("offerId/optionId") belongs to. */
const summaryOfEntry = (entry: string) => DEMO_CASES.find((c) => c.offer('2026-11-26T10:00:00Z').id === entry.split('/')[0])?.checkoutSummary ?? '';
/** EVERY evidence footnote quote occurs verbatim in the page text of the offer its figure belongs to. Returns the count checked. */
function expectAllNotesOwn(): number {
  const rows = [...host.querySelectorAll('[aria-label="Comparable offers, in order"] > li[data-entry]')].map((li) => li.getAttribute('data-entry') ?? '');
  let n = 0;
  for (const li of host.querySelectorAll('ol.notes > li')) {
    const m = /^cmp-(\d+)-/.exec(li.id);
    const entry = rows[Number(m?.[1] ?? -1)] ?? '';
    const own = summaryOfEntry(entry);
    expect(own, li.id).not.toBe('');
    const quotes = [...li.querySelectorAll('blockquote')].map((b) => b.textContent ?? '');
    expect(quotes.length, li.id).toBeGreaterThan(0);
    for (const q of quotes) { expect(own, `${li.id}: ${q}`).toContain(q); n++; }
  }
  return n;
}

describe('F45 Compare view', () => {
  it('default view: ranks the two synthetic annual memberships by worst-case total; meal boxes are not comparable, with reasons', async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    const text = host.textContent ?? '';
    expect(text).toContain('Ranked by your selected criteria under modeled assumptions.');
    expect(host.querySelector('textarea, input[type="text"], [contenteditable]')).toBeNull();
    // F45: two different memberships are not ranked against each other until the viewer confirms they give the same thing.
    expect(section(/^Comparable offers$/)?.querySelectorAll('li[data-entry]').length).toBe(0);
    expect([...(section(/^Not comparable$/)?.querySelectorAll('[data-entry="demo_fitness/annual"] [data-reason]') ?? [])].map((r) => r.getAttribute('data-reason'))).toEqual(['entitlement_unconfirmed']);
    await check(SAME);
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
    expect(items[0]?.textContent).toContain('the price that repeats');
    expect(items[0]?.textContent).not.toMatch(/recurring charge|follow-on|fixedCharges|recurring\b(?! every)/);
    expect(items[0]?.textContent).not.toMatch(/\$0\.00|\$9\.99/); // unknown is never shown as a number
    expect(items[1]?.textContent).toContain('Different billing structure');
    expectFiguresLinked();
    expect(bannedIn(text)).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("every evidence quote shown occurs in its own offer's page text; each total's quotes are not in the other offer's", async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    await check(SAME);
    const ranked = [...(section(/^Comparable offers$/)?.querySelectorAll('li[data-entry]') ?? [])];
    expect(ranked.map((li) => li.getAttribute('data-entry'))).toEqual(['demo_fitness_basic/annual', 'demo_fitness/annual']);
    // All footnotes (total, due now, quantity, billing) for both ranked offers.
    expect(host.querySelectorAll('ol.notes > li')).toHaveLength(8);
    expect(expectAllNotesOwn()).toBeGreaterThanOrEqual(8);
    ranked.forEach((li, i) => {
      const quotes = [...(host.querySelector(`[id="cmp-${i}-total"]`)?.querySelectorAll('blockquote') ?? [])].map((b) => b.textContent ?? '');
      const other = summaryOfEntry(ranked[1 - i]?.getAttribute('data-entry') ?? '');
      for (const q of quotes) expect(other, q).not.toContain(q);
    });
    // Same invariant after switching intent and group.
    await check(/One box, at most \$25/);
    await choose(/Billing structure to compare/, 'one-time');
    expect(expectAllNotesOwn()).toBeGreaterThanOrEqual(4);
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

  it('judge copy: human names only (no slugs), no "page" wording, h2 under the h1', async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    await check(SAME);
    const t = host.textContent ?? '';
    expect(t).not.toMatch(/fictional-[a-z]/);
    expect(t).toContain('Fictional Fitness Plus — Annual membership');
    expect(t).not.toMatch(/selected on the page/i);
    expect([...host.querySelectorAll('h1, h2, h3, h4')].map((h) => h.tagName)).toEqual(['H1', 'H2', 'H2', 'H2']);
  });

  it('deselecting offers updates both lists; a tie in billing structures ranks nothing', async () => {
    await act(async () => root.render(<Compare clock={clock} />));
    await check(/Fictional Meal Box — Intro box/);
    await check(/Fictional Fitness Plus — Annual membership/);
    // Left: basic annual and one-time box, one each: no most common structure, nothing ranked.
    expect(section(/^Comparable offers$/)?.textContent).toContain('nothing is ranked');
    expect(section(/^Not comparable$/)?.querySelectorAll('[data-reason="billing_differs"]').length).toBe(2);
    expect(host.querySelector('[data-note="tie"]')?.textContent).toBe('The selected offers are split evenly between billing structures (one-time; recurring every 1 calendar year), so the default picks no group. Choose one under "Billing structure to compare".');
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
      changes: 0 as number | null, changeRefs: [], searchComplete: true, noPlanReason: null as 'none_meets_intent' | 'search_incomplete' | null, state: 'SUPPORTED_IN_MODEL' as const,
    });
    const result: ComparisonResult = {
      basis: { currency: 'USD', purchaseAt: '2026-11-26T10:00:00Z', horizonEnd: '2027-02-24T10:00:00Z', quantity: 1, billing: 'one-time', region: 'not_stated' },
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
    // Region basis (review): not stated → says so; a stated region is named.
    expect(t).toContain('region not stated by any offer compared together (not checked)');
    expect(t).toContain('Different currency: Amounts are in EUR, not USD; no conversion is made. (the price due today)');
    expect(expectFiguresLinked().length).toBe(12);
    expect(bannedIn(t)).toEqual([]);
    await act(async () => root.render(<ComparisonView result={{ ...result, basis: { ...result.basis, region: 'GB' } }} />));
    expect(host.textContent ?? '').toContain('region GB.');
    expect(host.textContent ?? '').not.toContain('not checked)');
  });

  it('ComparisonView: "search cut short" and "no plan meets your intent" read differently', async () => {
    const ev = [{ evidenceId: 'ev_demo_checkout', quote: 'q' }];
    const base = {
      offerRevision: 'r', optionId: 'box', optionLabel: 'Box', tiedWithPrevious: false,
      worstTotal: { value: money('USD', 100n), refs: ev }, dueNow: { value: money('USD', 100n), refs: ev }, quantity: { value: 1, refs: ev }, billing: { value: 'one-time', refs: ev },
      plan: { optionId: 'box', addOnIds: [], purchaseAt: '2026-11-26T10:00:00Z', cancelRequestAt: null }, planBasis: 'as_selected' as const,
      changes: null, changeRefs: [], state: 'UNRESOLVED' as const,
    };
    const result: ComparisonResult = {
      basis: { currency: 'USD', purchaseAt: '2026-11-26T10:00:00Z', horizonEnd: '2027-02-24T10:00:00Z', quantity: 1, billing: 'one-time', region: 'not_stated' },
      order: ['worst_total', 'changes'],
      ranked: [
        { ...base, entryId: 'a/box', offerId: 'a', merchantKey: 'fictional-a', rank: 1, searchComplete: false, noPlanReason: 'search_incomplete' },
        { ...base, entryId: 'b/box', offerId: 'b', merchantKey: 'fictional-b', rank: 2, searchComplete: true, noPlanReason: 'none_meets_intent' },
      ],
      notComparable: [], assumptions: [],
    };
    await act(async () => root.render(<ComparisonView result={result} />));
    const a = host.querySelector('[data-entry="a/box"]');
    const b = host.querySelector('[data-entry="b/box"]');
    expect(a?.querySelector('[data-changes]')?.getAttribute('data-changes')).toBe('search_incomplete');
    expect(a?.textContent).toContain('not settled (search cut short)');
    expect(a?.textContent).toContain('cut short by a limit before a plan meeting your intent was found; one may still exist');
    expect(a?.textContent).not.toContain('no plan meeting your intent found');
    expect(b?.querySelector('[data-changes]')?.getAttribute('data-changes')).toBe('none_meets_intent');
    expect(b?.textContent).toContain('no plan meeting your intent found');
    expect(b?.textContent).toContain('the complete plan search found no plan meeting your intent');
    expect(b?.textContent).not.toContain('cut short');
    expect(bannedIn(host.textContent ?? '')).toEqual([]);
  });

  it('the banned-phrase checker catches the phrases it guards (control)', () => {
    for (const bad of ['Best deal!', 'We recommend this', 'option:intro.recurring', 'UNRESOLVED', 'the cheapest offer', 'quantity_differs']) expect(bannedIn(bad).length).toBeGreaterThan(0);
  });
});
