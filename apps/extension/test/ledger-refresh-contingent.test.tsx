// @vitest-environment jsdom
/**
 * F38 Refresh and F46 contingent figures in "My subscriptions" (component level). REAL: @sd/records
 * ledger/portfolio over an EphemeralRecordStore, saved decisions from the real pure engine.
 * Synthetic fictional data only.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Instant } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { CANCEL_REPORTED_NOTE, SubscriptionsLedger, contingentWords } from '../src/panel/SubscriptionsLedger.js';
import { charge, evt, variant } from '../../../packages/records/test/ledger-fixtures.js';
import { contingentReceipt } from '../../../packages/records/test/contingent-fixtures.js';

const A = 'rcpt_wp6aaaaaaa01', B = 'rcpt_wp6bbbbbbb01', C = 'rcpt_wp6ccccccc01';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = (el: Element | null | undefined) => el?.textContent ?? '';
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };
const record = (el: Element, id: string) => el.querySelector(`section[data-currency="USD"] li[data-receipt-id="${id}"]`);
const dd = (rec: Element | null, term: string): string => {
  const dt = [...(rec?.querySelectorAll('dt') ?? [])].find((x) => text(x).startsWith(term));
  return text(dt?.nextElementSibling);
};

async function render(store: EphemeralRecordStore, clock: () => Instant) {
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><SubscriptionsLedger records={store} clock={clock} zone="UTC" /></StrictMode>));
  await flush();
  return host;
}

describe('F38 Refresh', () => {
  it('re-reads the clock and the store: a passed deadline and a charge added elsewhere show only after Refresh', async () => {
    const store = new EphemeralRecordStore('real');
    await store.saveReceipt(variant({ id: A, label: 'Fictional Streams', cutoffAt: '2026-12-12T12:00:00Z' }));
    let now: Instant = '2026-12-10T00:00:00Z';
    const el = await render(store, () => now);
    expect(text(el)).toContain('Figures as of');
    expect(dd(record(el, A), 'Cancellation deadline in the saved terms')).not.toContain('already passed');
    expect(text(el.querySelector('ol'))).toContain('Fictional Streams');

    // Time passes and a charge is reported through another view of the same store (no version bump).
    now = '2026-12-13T00:00:00Z';
    await store.appendEvent(charge(A, '2026-12-11T10:00:00Z', 999));
    await flush();
    expect(dd(record(el, A), 'Charges you recorded')).toBe('none recorded'); // nothing polled in the background
    await click(button(el, 'Refresh'));
    expect(dd(record(el, A), 'Cancellation deadline in the saved terms')).toContain('already passed');
    expect(dd(record(el, A), 'Charges you recorded')).toBe('$9.99');
    expect(text(el)).toContain('Upcoming cancellation deadlines');
    expect(text(el.querySelector('ol'))).not.toContain('Fictional Streams'); // passed deadlines leave the upcoming list
  });
});

describe('F46 possible charges per record', () => {
  it('each record shows its own range from $0; nothing is added into a joint maximum', async () => {
    const store = new EphemeralRecordStore('real');
    await store.saveReceipt({ ...contingentReceipt(A), merchantLabel: 'Fictional Streams' });
    await store.saveReceipt({ ...contingentReceipt(B), merchantLabel: 'Fictional Gym' });
    await store.saveReceipt(variant({ id: C, label: 'Fictional Radio' }));
    // Feb 2027: both contingent receipts have one possible $14.99 renewal.
    const el = await render(store, () => '2027-02-01T00:00:00Z');
    const want = 'between $0.00 and $14.99 (one possible charge, each depending on something the page left open; some saved terms were unclear, so this is not an upper limit)';
    expect(dd(record(el, A), 'Possible charges named in the saved terms')).toBe(want);
    expect(dd(record(el, B), 'Possible charges named in the saved terms')).toBe(want);
    expect(dd(record(el, C), 'Possible charges named in the saved terms')).toBe('none in the saved terms');
    const usd = el.querySelector('section[data-currency="USD"]');
    expect(text(usd)).not.toContain('$29.98');
    expect(text(usd)).toContain('possible charges are shown per record and are not added up');
    for (const t of [...(usd?.querySelectorAll('.sd-ledger__total') ?? [])]) expect(text(t)).not.toMatch(/14\.99|29\.98/);
  });

  it('contingentWords: unknown stays unknown, none is not $0', () => {
    expect(contingentWords(null)).toBe('none');
    expect(contingentWords({ currency: 'USD', kind: 'unknown', reasons: ['possible_charge_amount_unknown'] })).toBe('unknown (a possible charge had no stated amount)');
    expect(contingentWords({ currency: 'USD', kind: 'range', lo: { currency: 'USD', minor: '0' }, hi: { currency: 'USD', minor: '0' }, count: 0, complete: false }))
      .toBe('none named in the saved terms (some saved terms were unclear, so this is not an upper limit)');
    expect(contingentWords({ currency: 'USD', kind: 'range', lo: { currency: 'USD', minor: '0' }, hi: { currency: 'USD', minor: '2998' }, count: 2, complete: true }))
      .toBe('between $0.00 and $29.98 (up to 2 possible charges, each depending on something the page left open)');
  });
});

describe('judge walkthrough fixes', () => {
  it('a reported cancellation confirmation keeps the deadline listed, clearly marked (never silently removed)', async () => {
    const store = new EphemeralRecordStore('real');
    await store.saveReceipt(variant({ id: A, label: 'Fictional Streams', cutoffAt: '2027-01-10T12:00:00Z' }));
    await store.saveReceipt(variant({ id: B, label: 'Fictional Gym', cutoffAt: '2027-01-20T12:00:00Z' }));
    await store.appendEvent(evt(A, { eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2026-12-05T00:00:00Z' }));
    const el = await render(store, () => '2026-12-10T00:00:00Z');
    const items = [...el.querySelectorAll('section.sd-ledger > ol > li')];
    expect(items).toHaveLength(2);
    const streams = items.find((li) => text(li).includes('Fictional Streams'));
    const gym = items.find((li) => text(li).includes('Fictional Gym'));
    expect(text(streams)).toContain(CANCEL_REPORTED_NOTE);
    expect(text(gym)).not.toContain('You reported a cancellation');
    expect(dd(record(el, A), 'Cancellation deadline in the saved terms')).toContain('this reminder may no longer be needed');
    expect(CANCEL_REPORTED_NOTE).not.toMatch(/\bcancell?ed\b/i);
  });

  it('a save after the panel opened re-reads the clock (version bump): the new record is judged at the current time', async () => {
    const store = new EphemeralRecordStore('real');
    let now: Instant = '2026-12-10T00:00:00Z';
    host = document.createElement('main');
    document.body.append(host);
    const r = createRoot(host);
    root = r;
    const el = host;
    act(() => r.render(<StrictMode><SubscriptionsLedger records={store} clock={() => now} zone="UTC" version={0} /></StrictMode>));
    await flush();
    now = '2027-01-11T00:00:00Z';
    await store.saveReceipt(variant({ id: A, label: 'Fictional Streams', cutoffAt: '2027-01-10T12:00:00Z' }));
    act(() => r.render(<StrictMode><SubscriptionsLedger records={store} clock={() => now} zone="UTC" version={1} /></StrictMode>));
    await flush();
    expect(dd(record(el, A), 'Cancellation deadline in the saved terms')).toContain('already passed');
    expect(text(el)).toContain('January 2027');
  });
});
