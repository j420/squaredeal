// @vitest-environment jsdom
/**
 * F45 "Compare saved offers" in My subscriptions. REAL: the pure engine's compareOffers over offers
 * saved with receipts in an EphemeralRecordStore (createReceiptRecord + evaluate). Synthetic
 * fictional merchants only. Nothing is fetched: fetch is replaced by a spy that fails the test.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EphemeralRecordStore, ReceiptRecordSchema, type ReceiptRecord } from '@sd/records';
import { ComparePanel, compareSaved, savedOffers } from '../src/panel/ComparePanel.js';
import { SubscriptionsLedger } from '../src/panel/SubscriptionsLedger.js';
import { COMPARE_NOW, savedRecord } from './compare-fixtures.js';

const CHEAP = 'rcpt_cmpcheap00001', DEAR = 'rcpt_cmpdear000001', EURO = 'rcpt_cmpeuro000001', FEES = 'rcpt_cmpfees000001', ONCE = 'rcpt_cmponce000001', TWIN = 'rcpt_cmptwin000001';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchSpy = vi.fn(() => { throw new Error('no network allowed'); }); vi.stubGlobal('fetch', fetchSpy); });
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.unstubAllGlobals(); expect(fetchSpy).not.toHaveBeenCalled(); });

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = (el: Element | null | undefined) => el?.textContent ?? '';
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };
/** F45: tick "the selected offers give me the same thing" (idempotent: never unticks). */
const confirmSame = async (el: Element) => {
  const l = [...el.querySelectorAll('label')].find((x) => text(x).startsWith('I checked: the selected offers give me the same thing'));
  const input = l && (document.getElementById(l.htmlFor) as HTMLInputElement | null);
  if (!input) throw new Error('no same-thing checkbox');
  if (!input.checked) await click(input);
};
const check = async (el: Element, labelStart: string) => {
  const l = [...el.querySelectorAll('label')].find((x) => text(x).startsWith(labelStart));
  const input = l && (document.getElementById(l.htmlFor) as HTMLInputElement | null);
  if (!input) throw new Error(`no checkbox ${labelStart}`);
  await click(input);
};

const recs = {
  cheap: () => savedRecord({ id: CHEAP, merchant: 'Fictional Streams', monthly: 999 }),
  dear: () => savedRecord({ id: DEAR, merchant: 'Fictional Cinema', monthly: 1499 }),
  euro: () => savedRecord({ id: EURO, merchant: 'Fictional Radio', currency: 'EUR', monthly: 899 }),
  fees: () => savedRecord({ id: FEES, merchant: 'Fictional Gym', monthly: 499, feesUnknown: true }),
  once: () => savedRecord({ id: ONCE, merchant: 'Fictional Films', billing: 'onetime', monthly: 2999 }),
  twin: () => ({ ...savedRecord({ id: CHEAP, merchant: 'Fictional Streams', monthly: 999 }), receiptId: TWIN }),
};
async function store(...rs: ReceiptRecord[]) {
  const s = new EphemeralRecordStore('real');
  for (const r of rs) await s.saveReceipt(r);
  return s;
}
async function render(s: EphemeralRecordStore, node: 'compare' | 'ledger' = 'compare') {
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode>{node === 'compare'
    ? <ComparePanel records={s} clock={() => COMPARE_NOW} reloadKey="0" />
    : <SubscriptionsLedger records={s} clock={() => COMPARE_NOW} zone="UTC" />}</StrictMode>));
  await flush();
  return host;
}

// Explicit per-suite timeout (review): slow real-engine runs under a loaded CI worker; the global unit timeout is unchanged.
describe('compareSaved (pure, F45)', { timeout: 60_000 }, () => {
  const load = (rs: ReceiptRecord[]) => savedOffers(rs.map((receipt) => ({ receipt, events: [], evidence: [] })));

  it('ranks only the comparable class; other currency, unknown fees and other billing are listed with reasons', () => {
    const { usable } = load([recs.cheap(), recs.dear(), recs.euro(), recs.fees(), recs.once()]);
    const out = compareSaved(usable, recs.cheap().intent, COMPARE_NOW, ['worst_total', 'changes'], 'auto', true);
    if (!out.ok) throw new Error(out.reason);
    expect(out.result.ranked.map((r) => [r.entryId, r.rank])).toEqual([[`${CHEAP}/plan`, 1], [`${DEAR}/plan`, 2]]);
    expect(out.result.ranked.every((r) => r.worstTotal.value.currency === 'USD')).toBe(true);
    const nc = new Map(out.result.notComparable.map((x) => [x.entryId, x.reasons.map((r) => r.code)]));
    expect(nc.get(`${EURO}/plan`)).toContain('currency_differs');
    expect(nc.get(`${FEES}/plan`)).toContain('amount_unknown');
    expect(nc.get(`${ONCE}/plan`)).toEqual(['billing_differs']);
    expect(out.result.basis).toMatchObject({ currency: 'USD', purchaseAt: COMPARE_NOW });
  });

  it('billing: "auto" ranks the structure most offers share; an even split or "all must agree" ranks none', () => {
    const order = ['worst_total', 'changes'] as const;
    const three = load([recs.cheap(), recs.dear(), recs.once()]).usable;
    const auto = compareSaved(three, recs.cheap().intent, COMPARE_NOW, order, 'auto', true);
    const all = compareSaved(three, recs.cheap().intent, COMPARE_NOW, order, 'all', true);
    if (!auto.ok || !all.ok) throw new Error('compare failed');
    expect(auto.result.ranked).toHaveLength(2);
    expect(auto.billingNote).toBeNull();
    expect(all.result.ranked).toEqual([]);
    expect(all.result.notComparable.every((x) => x.reasons.some((r) => r.code === 'billing_differs'))).toBe(true);
    const split = compareSaved(load([recs.cheap(), recs.once()]).usable, recs.cheap().intent, COMPARE_NOW, order, 'auto', true);
    if (!split.ok) throw new Error('compare failed');
    expect(split.result.ranked).toEqual([]);
    expect(split.billingNote).toMatch(/split evenly between billing structures/);
    const pinned = compareSaved(load([recs.cheap(), recs.once()]).usable, recs.cheap().intent, COMPARE_NOW, order, { pin: 'one-time' }, true);
    if (!pinned.ok) throw new Error('compare failed');
    expect(pinned.result.ranked.map((r) => r.entryId)).toEqual([`${ONCE}/plan`]);
  });

  it('records saved with different horizons are re-run on ONE horizon (the chosen requirements); saved totals are never compared', () => {
    const shortH = savedRecord({ id: CHEAP, merchant: 'Fictional Streams', monthly: 999, intent: { horizonEnd: '2027-03-01T00:00:00Z' } });
    const longH = savedRecord({ id: DEAR, merchant: 'Fictional Cinema', monthly: 1499 }); // horizon 2027-11-26
    const { usable } = load([shortH, longH]);
    const a = compareSaved(usable, shortH.intent, COMPARE_NOW, ['worst_total'], 'auto', true);
    const b = compareSaved(usable, longH.intent, COMPARE_NOW, ['worst_total'], 'auto', true);
    if (!a.ok || !b.ok) throw new Error('compare failed');
    expect(a.result.basis.horizonEnd).toBe('2027-03-01T00:00:00Z');
    expect(b.result.basis.horizonEnd).toBe('2027-11-26T00:00:00Z');
    // Same offer, different horizon → a different figure: each comparison uses exactly one horizon for every offer.
    const total = (c: typeof a, id: string) => c.ok ? c.result.ranked.find((r) => r.entryId === `${id}/plan`)?.worstTotal.value.minor : null;
    expect(total(a, DEAR)).not.toBe(total(b, DEAR));
    expect(BigInt(total(a, DEAR) ?? '0')).toBeLessThan(BigInt(total(b, DEAR) ?? '0'));
  });

  it('an offer past its observed validity window is listed as stale, never ranked', () => {
    const stale = savedRecord({ id: DEAR, merchant: 'Fictional Cinema', monthly: 1499 });
    if (!stale.offer) throw new Error('no offer');
    stale.offer.scope = { ...stale.offer.scope, validTo: '2026-11-30T00:00:00Z' };
    const { usable } = load([recs.cheap(), stale]);
    const out = compareSaved(usable, recs.cheap().intent, COMPARE_NOW, ['worst_total'], 'auto', true);
    if (!out.ok) throw new Error(out.reason);
    expect(out.result.ranked.map((r) => r.entryId)).toEqual([`${CHEAP}/plan`]);
    expect(out.result.notComparable.find((x) => x.entryId === `${DEAR}/plan`)?.reasons.map((r) => r.code)).toEqual(['stale']);
  });

  it('two records of the same page are two entries (tied), never merged or dropped', () => {
    const { usable } = load([recs.cheap(), recs.twin()]);
    const out = compareSaved(usable, recs.cheap().intent, COMPARE_NOW, ['worst_total', 'changes'], 'auto', true);
    if (!out.ok) throw new Error(out.reason);
    expect(out.result.ranked.map((r) => [r.rank, r.tiedWithPrevious])).toEqual([[1, false], [1, true]]);
  });

  it('refuses fewer than two, more than eight, or a period that already ended', () => {
    const { usable } = load([recs.cheap(), recs.dear()]);
    expect(compareSaved(usable.slice(0, 1), recs.cheap().intent, COMPARE_NOW, ['worst_total'], 'auto', true)).toEqual({ ok: false, reason: 'too_few' });
    expect(compareSaved(Array.from({ length: 9 }, (_, i) => ({ ...usable[0]!, receiptId: `rcpt_many0000000${i}` })), recs.cheap().intent, COMPARE_NOW, ['worst_total'], 'auto', true)).toEqual({ ok: false, reason: 'too_many' });
    expect(compareSaved(usable, recs.cheap().intent, '2027-11-26T00:00:00Z', ['worst_total'], 'auto', true)).toEqual({ ok: false, reason: 'period_ended' });
  });

  it('records saved without an offer snapshot are listed as not comparable, never guessed', () => {
    const old = recs.dear();
    delete old.offer;
    expect(ReceiptRecordSchema.safeParse(old).success).toBe(true);
    expect(load([recs.cheap(), old])).toMatchObject({ usable: [{ receiptId: CHEAP }], unusable: [{ receiptId: DEAR, label: 'Fictional Cinema (Monthly)' }] });
  });
});

// Explicit per-suite timeout (review): slow real-engine runs under a loaded CI worker; the global unit timeout is unchanged.
describe('ComparePanel (F45)', { timeout: 60_000 }, () => {
  it('shows ranked and not-comparable offers in words; no converted or invented price', async () => {
    const el = await render(await store(recs.cheap(), recs.dear(), recs.euro(), recs.fees(), recs.once()));
    for (const l of ['Fictional Streams', 'Fictional Cinema', 'Fictional Radio', 'Fictional Gym', 'Fictional Films']) await check(el, l);
    await confirmSame(el);
    await click(button(el, 'Compare selected'));
    const ranked = el.querySelectorAll('li.sd-compare__ranked');
    expect([...ranked].map((li) => text(li.querySelector('p')))).toEqual(['Position 1 — Fictional Streams (Monthly)', 'Position 2 — Fictional Cinema (Monthly)']);
    expect(text(ranked[0])).toContain('the page said: “$9.99/month, billed monthly”'.replace(/[“”]/g, '')); // quote shown with the figure
    const not = (rid: string) => text(el.querySelector(`li.sd-compare__not[data-entry="${rid}/plan"]`));
    expect(not(EURO)).toMatch(/Different currency: Amounts are in EUR, not USD; no conversion is made\./);
    expect(not(FEES)).toMatch(/An amount is not known: .*unknown is not zero\..*\(shipping or tax\)/);
    expect(not(FEES)).not.toMatch(/\$0\.00/);
    expect(not(ONCE)).toMatch(/Different billing structure/);
    expect(text(el)).toContain('Compared in USD only (nothing is converted)');
    const rankedText = [...ranked].map(text).join(' ');
    expect(rankedText).not.toMatch(/EUR|€|Fictional Radio|Fictional Gym|Fictional Films/);
    expect(text(el)).not.toMatch(/\b(we recommend|best deal|safe|guaranteed)\b/i);
    expect(text(el)).not.toMatch(/rcpt_|\b[a-z]+_[a-z_]+\b/); // no raw ids or engine codes in the words
  });

  it('the requirements can come from another selected record (EUR): then only EUR offers can rank', async () => {
    const el = await render(await store(recs.cheap(), recs.euro()));
    await check(el, 'Fictional Streams');
    await check(el, 'Fictional Radio');
    const sel = el.querySelector('select') as HTMLSelectElement;
    await act(async () => { sel.value = EURO; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await confirmSame(el);
    await click(button(el, 'Compare selected'));
    expect(text(el)).toContain('Compared in EUR only');
    // Region basis (review): saved extension offers never carry a region, and the panel says so.
    expect(text(el)).toContain('None of the offers compared together states a region, so region was not checked.');
    expect([...el.querySelectorAll('li.sd-compare__ranked')].map((li) => li.getAttribute('data-entry'))).toEqual([`${EURO}/plan`]);
    expect(text(el.querySelector(`li.sd-compare__not[data-entry="${CHEAP}/plan"]`))).toContain('Amounts are in USD, not EUR; no conversion is made.');
    expect(text(el)).toContain('Only one offer is comparable; there is nothing to rank it against.');
  });

  it('when nothing is comparable for other reasons, no billing claim is made', async () => {
    const el = await render(await store(recs.fees(), { ...recs.fees(), receiptId: 'rcpt_cmpfees000002' }));
    for (const b of [...el.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[]) await click(b);
    await confirmSame(el);
    await click(button(el, 'Compare selected'));
    expect(el.querySelectorAll('li.sd-compare__ranked')).toHaveLength(0);
    expect(el.querySelectorAll('li.sd-compare__not')).toHaveLength(2);
    expect(text(el)).toContain('nothing is ranked');
    expect(text(el)).not.toContain('bill differently');
  });

  it('fewer than two saved offers: no compare button; changing the selection clears an old result', async () => {
    const one = await render(await store(recs.cheap()));
    expect(text(one)).toContain('Save at least two offers to compare them.');
    expect([...one.querySelectorAll('button')].map(text)).not.toContain('Compare selected');
    act(() => root?.unmount()); host?.remove();
    const el = await render(await store(recs.cheap(), recs.dear()));
    await confirmSame(el);
    await click(button(el, 'Compare selected'));
    expect(text(el)).toContain('Select at least two saved offers to compare.');
    await check(el, 'Fictional Streams');
    await check(el, 'Fictional Cinema');
    await confirmSame(el);
    await click(button(el, 'Compare selected'));
    expect(el.querySelectorAll('li.sd-compare__ranked')).toHaveLength(2);
    await check(el, 'Fictional Cinema');
    expect(el.querySelectorAll('li.sd-compare__ranked')).toHaveLength(0);
  });

  it('is mounted inside My subscriptions; deleting a record there removes it from the comparison', async () => {
    const s = await store(recs.cheap(), recs.dear(), recs.fees());
    const el = await render(s, 'ledger');
    const cmp = el.querySelector('section.sd-compare')!;
    expect(cmp).not.toBeNull();
    await check(cmp, 'Fictional Streams');
    await check(cmp, 'Fictional Cinema');
    await confirmSame(cmp);
    await click(button(cmp, 'Compare selected'));
    expect(cmp.querySelectorAll('li.sd-compare__ranked')).toHaveLength(2);
    const row = el.querySelector(`li[data-receipt-id="${DEAR}"]`)!;
    await click(button(row, 'Delete this record'));
    await click(button(el, 'Delete permanently'));
    await flush();
    const cmp2 = el.querySelector('section.sd-compare')!;
    expect(cmp2.querySelectorAll('li.sd-compare__ranked')).toHaveLength(0); // old result cleared
    expect(text(cmp2)).not.toContain('Fictional Cinema');
    expect(await s.listReceiptIds()).toEqual([CHEAP, FEES].sort());
  });
});

// Explicit per-suite timeout (review): slow real-engine runs under a loaded CI worker; the global unit timeout is unchanged.
describe('review follow-ups (F45)', { timeout: 60_000 }, () => {
  it('different merchants are never ranked until the user confirms they give the same thing; the confirmation resets when the selection changes', async () => {
    const el = await render(await store(recs.cheap(), recs.dear(), recs.once()));
    await check(el, 'Fictional Streams');
    await check(el, 'Fictional Cinema');
    await click(button(el, 'Compare selected'));
    expect(el.querySelectorAll('li.sd-compare__ranked')).toHaveLength(0);
    for (const rid of [CHEAP, DEAR]) {
      const li = el.querySelector(`li.sd-compare__not[data-entry="${rid}/plan"]`);
      expect(li?.querySelector('[data-reason]')?.getAttribute('data-reason')).toBe('entitlement_unconfirmed');
      expect(text(li)).toContain('May not give you the same thing: These offers come from different merchants, plans or included add-ons');
    }
    await confirmSame(el);
    await click(button(el, 'Compare selected'));
    expect(el.querySelectorAll('li.sd-compare__ranked')).toHaveLength(2);
    // Changing the selection clears the confirmation: it covered only the offers it was given for.
    await check(el, 'Fictional Films');
    const box = [...el.querySelectorAll('label')].find((l) => text(l).startsWith('I checked: the selected offers give me the same thing'));
    expect((document.getElementById(box?.htmlFor ?? '') as HTMLInputElement).checked).toBe(false);
  });

  it('no hidden billing pin: a pin whose offer is deselected falls back to "auto" in the selector AND in the comparison', async () => {
    const el = await render(await store(recs.cheap(), recs.dear(), recs.once()));
    for (const l of ['Fictional Streams', 'Fictional Cinema', 'Fictional Films']) await check(el, l);
    const billing = [...el.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'pin:one-time')) as HTMLSelectElement;
    await act(async () => { billing.value = 'pin:one-time'; billing.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    await check(el, 'Fictional Films'); // deselect the only one-time offer
    const after = [...el.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'auto')) as HTMLSelectElement;
    expect(after.value).toBe('auto');
    await confirmSame(el);
    await click(button(el, 'Compare selected'));
    expect(text(el)).not.toContain('billed as “one-time”');
    expect(text(el)).toContain('Only offers billed as “recurring every 1 calendar month” are ranked.');
    expect([...el.querySelectorAll('li.sd-compare__ranked')].map((li) => li.getAttribute('data-entry'))).toEqual([`${CHEAP}/plan`, `${DEAR}/plan`]);
  });

  it('records without a usable snapshot are listed as not comparable with the reason (not saved / too large / mismatch)', async () => {
    const old = recs.dear(); delete old.offer;
    const big = { ...recs.fees() }; delete big.offer; big.offerOmitted = 'too_large' as const;
    const tampered = structuredClone(recs.euro());
    if (tampered.offer) tampered.offer.scope = { ...tampered.offer.scope, merchantKey: 'another-merchant' };
    expect(ReceiptRecordSchema.safeParse(tampered).success).toBe(true); // still a readable record for My subscriptions
    const el = await render(await store(recs.cheap(), recs.once(), old, big, tampered));
    const items = [...el.querySelectorAll('li[data-unusable]')].map((li) => [li.getAttribute('data-unusable'), text(li)]);
    expect(items).toEqual([
      ['not_saved', 'Fictional Cinema (Monthly): it was saved without the page details needed to compare'],
      ['mismatch', 'Fictional Radio (Monthly): the saved page details do not match the record’s own saved terms, so they are not used'],
      ['too_large', 'Fictional Gym (Monthly): the page details were too large to keep with the record, so they were not saved'],
    ]);
    // Only records with a usable snapshot can be selected.
    const labels = [...el.querySelectorAll('fieldset label')].map(text);
    expect(labels.some((l) => l.startsWith('Fictional Streams'))).toBe(true);
    expect(labels.some((l) => /Fictional (Cinema|Radio|Gym)/.test(l))).toBe(false);
  });
});
