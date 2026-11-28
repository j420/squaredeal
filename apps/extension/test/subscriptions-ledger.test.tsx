// @vitest-environment jsdom
/**
 * F38/F46 "My subscriptions" component on its own (mounted in App.tsx; see panel-ledger.test.tsx). REAL: @sd/records ledger and
 * portfolio over an EphemeralRecordStore, with saved decisions from the real pure engine
 * (records test fixtures). Synthetic fictional data only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EphemeralRecordStore } from '@sd/records';
import { SubscriptionsLedger, observedWords } from '../src/panel/SubscriptionsLedger.js';
import { charge, evt, variant } from '../../../packages/records/test/ledger-fixtures.js';

const NOW = '2026-12-10T00:00:00Z';
const A = 'rcpt_uiaaaaaaaa01', B = 'rcpt_uibbbbbbbb01', E = 'rcpt_uieeeeeeee01';

/** REVIEW §4 banned assurance phrases, raw states and raw engine ids (as in packages/ui/test/cases.ts). */
const BANNED = ['safe', 'guaranteed', 'good to go', 'verified by square deal', 'we recommend'];
const RAW = [/\b(SUPPORTED_IN_MODEL|VIOLATION_FOUND|NO_SUPPORTED_PLAN|UNRESOLVED|STALE|UNAVAILABLE)\b/, /\b(SAT|VIOL|UNK)\b/, /\b[a-z]+_[a-z_]+\b/, /\brcpt_/, /\bevt_/];
/** Merchant-side status claims the ledger must never make. */
const STATUS_CLAIMS = /\b(cancelled|canceled|is active|active subscription|subscription active|renewed|merchant confirmed|confirmed by the merchant|account status|refund approved)\b/i;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = (el: Element | null | undefined) => el?.textContent ?? '';
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}; have: ${[...el.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };

async function render(store: EphemeralRecordStore, onOpen?: (id: string) => void) {
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><SubscriptionsLedger records={store} clock={() => NOW} zone="UTC" onOpen={onOpen} /></StrictMode>));
  await flush();
  return host;
}

async function seeded() {
  const store = new EphemeralRecordStore('real');
  await store.saveReceipt(variant({ id: A, label: 'Fictional Streams', cutoffAt: '2027-01-10T12:00:00Z' }));
  await store.saveReceipt(variant({ id: B, label: 'Fictional Gym', cutoffAt: '2027-01-12T12:00:00Z' }));
  await store.saveReceipt(variant({ id: E, label: 'Fictional Radio', currency: 'EUR', cutoffAt: 'unknown' }));
  await store.appendEvent(charge(A, '2026-12-26T10:00:00Z', 999));
  await store.appendEvent(charge(B, null, 1499)); // date unknown
  await store.appendEvent(charge(E, '2026-12-26T10:00:00Z', 999, 'EUR'));
  await store.appendEvent(evt(A, { eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2026-12-03T00:00:00Z' }));
  return store;
}

const section = (el: Element, c: string) => el.querySelector(`section[data-currency="${c}"]`);
const record = (el: Element | null, id: string) => el?.querySelector(`li[data-receipt-id="${id}"]`) ?? null;

describe('SubscriptionsLedger (F38/F46)', () => {
  it('keeps currencies in separate sections, each with its own totals', async () => {
    const el = await render(await seeded());
    expect([...el.querySelectorAll('section[data-currency]')].map((s) => s.getAttribute('data-currency'))).toEqual(['EUR', 'USD']);
    const eur = section(el, 'EUR');
    expect(text(eur)).toContain('EUR 9.99');
    expect(text(eur)).not.toContain('$');
    expect(record(eur, A)).toBeNull();
    expect(record(section(el, 'USD'), E)).toBeNull();
  });

  it('renders unknowns as "unknown", never $0', async () => {
    const el = await render(await seeded());
    const usd = section(el, 'USD');
    const total = usd?.querySelector('.sd-ledger__total');
    expect(text(total)).toMatch(/Charges you recorded in December 2026 \(UTC\), all records: unknown/);
    expect(text(total)).not.toMatch(/\$0/);
    const gym = record(usd, B);
    expect(text(gym)).toMatch(/Charges you recorded, in December 2026 \(UTC\)unknown \(a charge you reported has no date/);
    expect(text(gym)).not.toMatch(/recorded, in December 2026 \(UTC\)\$0/);
    // Unknown cutoff: worded, and listed as possibly close to the others.
    const radio = record(section(el, 'EUR'), E);
    expect(text(radio)).toMatch(/Cancellation deadline in the saved termsunknown \(the saved page did not state one\)/);
    expect(text(el)).toContain('Deadline unknown for: Fictional Radio');
  });

  it('highlights two cutoffs within 72 hours of each other', async () => {
    const el = await render(await seeded());
    const flagged = [...el.querySelectorAll('li[data-overlap="true"]')].map((li) => text(li));
    expect(flagged).toHaveLength(2);
    expect(flagged.every((t) => t.includes('Within 72 hours of another deadline'))).toBe(true);
    expect(text(record(section(el, 'USD'), A))).toContain('Close to another deadline: Fictional Gym');
  });

  it('shows the next known charge and the per-record modeled figure (never added across records)', async () => {
    const el = await render(await seeded());
    const streams = record(section(el, 'USD'), A);
    expect(text(streams)).toMatch(/Next charge in the saved terms\$9\.99 on 26 Dec 2026, 10:00 UTC/);
    expect(text(streams)).toMatch(/By the saved terms, in December 2026 \(UTC\)\$9\.99/);
    expect(text(section(el, 'USD'))).not.toContain('$19.98');
  });

  it('yearly view recomputes the period', async () => {
    const el = await render(await seeded());
    await click(button(el, 'Yearly'));
    expect(text(el)).toContain('2026 (UTC)');
    expect(text(record(section(el, 'USD'), A))).toMatch(/By the saved terms, in 2026 \(UTC\)\$19\.98/);
    await click(button(el, 'Later'));
    expect(text(record(section(el, 'USD'), A))).toMatch(/By the saved terms, in 2027 \(UTC\)unknown \(this period goes past/);
  });

  it('F46 horizon partition: the yearly view splits recorded charges by month per currency; unknown stays unknown', async () => {
    const store = new EphemeralRecordStore('real');
    await store.saveReceipt(variant({ id: A, label: 'Fictional Streams' }));
    await store.saveReceipt(variant({ id: B, label: 'Fictional Gym' }));
    await store.saveReceipt(variant({ id: E, label: 'Fictional Radio', currency: 'EUR' }));
    await store.appendEvent(charge(A, '2026-11-03T10:00:00Z', 999));
    await store.appendEvent(charge(B, '2026-11-30T23:59:59Z', 1499));
    await store.appendEvent(charge(A, '2026-12-01T00:00:00Z', 999));
    await store.appendEvent(charge(E, '2026-12-02T00:00:00Z', 500, 'EUR'));
    await store.appendEvent(evt(B, { eventType: 'REFUND_OBSERVED', occurredAt: '2026-12-05T00:00:00Z', amount: { currency: 'USD', minor: '1499' } }));
    const el = await render(store);
    expect(el.querySelector('.sd-ledger__months')).toBeNull(); // monthly view: no split
    await click(button(el, 'Yearly'));
    const row = (c: string, m: string) => [...(section(el, c)?.querySelectorAll(`tr[data-month="${m}"] td`) ?? [])].map((td) => td.textContent);
    expect(section(el, 'USD')?.querySelectorAll('tr[data-month]')).toHaveLength(12);
    expect(row('USD', '2026-11')).toEqual(['$24.98', 'none recorded']);
    expect(row('USD', '2026-12')).toEqual(['$9.99', '$14.99']);
    expect(row('USD', '2026-01')).toEqual(['none recorded', 'none recorded']);
    expect(row('EUR', '2026-12')).toEqual(['EUR 5.00', 'none recorded']);
    expect(row('EUR', '2026-11')).toEqual(['none recorded', 'none recorded']);
    expect(text(section(el, 'USD'))).toContain('Charges you recorded in 2026 (UTC), all records: $34.97');
    // An amount-unknown report in October: October is unknown (in every currency), November stays known.
    await act(async () => { await store.appendEvent(charge(A, '2026-10-09T00:00:00Z', null)); });
    await click(button(el, 'Refresh'));
    expect(row('USD', '2026-10')).toEqual(['unknown', 'none recorded']);
    expect(row('EUR', '2026-10')).toEqual(['unknown', 'none recorded']);
    expect(row('USD', '2026-11')).toEqual(['$24.98', 'none recorded']);
    expect(text(section(el, 'USD'))).toMatch(/all records: unknown/);
  });

  it('"Show this record" opens exactly that saved record (only when the host offers it)', async () => {
    const store = await seeded();
    const opened: string[] = [];
    const el = await render(store, (id) => opened.push(id));
    await click(button(record(section(el, 'USD'), B)!, 'Show this record'));
    expect(opened).toEqual([B]);
    act(() => root?.unmount()); host?.remove();
    const el2 = await render(store);
    expect([...el2.querySelectorAll('button')].some((b) => b.textContent === 'Show this record')).toBe(false);
  });

  it('delete asks first, calls the store, and re-renders with recalculated figures', async () => {
    const store = await seeded();
    const del = vi.spyOn(store, 'deleteReceipt');
    const el = await render(store);
    const gym = record(section(el, 'USD'), B);
    if (!gym) throw new Error('no gym record');
    await click(button(gym, 'Delete this record'));
    expect(del).not.toHaveBeenCalled();
    await click(button(gym, 'Keep'));
    expect(del).not.toHaveBeenCalled();
    await click(button(record(section(el, 'USD'), B) as Element, 'Delete this record'));
    await click(button(record(section(el, 'USD'), B) as Element, 'Delete permanently'));
    expect(del).toHaveBeenCalledWith(B);
    expect(await store.listReceiptIds()).not.toContain(B);
    expect(record(section(el, 'USD'), B)).toBeNull();
    // The unknown-date charge left with the record: the USD total is known again, and the overlap is gone.
    expect(text(section(el, 'USD')?.querySelector('.sd-ledger__total'))).toMatch(/all records: \$9\.99$/);
    expect(el.querySelectorAll('li[data-overlap="true"]')).toHaveLength(0);
    expect(text(el)).toContain('The record was deleted from this device.');
  });

  it('currency filter shows one section', async () => {
    const el = await render(await seeded());
    const select = el.querySelector('select') as HTMLSelectElement;
    await act(async () => { select.value = 'EUR'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect([...el.querySelectorAll('section[data-currency]')].map((s) => s.getAttribute('data-currency'))).toEqual(['EUR']);
  });

  it('makes no merchant-side status claims, follows the banned-copy rules, and labels reports as reports', async () => {
    const el = await render(await seeded());
    const t = text(el);
    expect(t).not.toMatch(STATUS_CLAIMS);
    expect(BANNED.filter((b) => t.toLowerCase().includes(b))).toEqual([]);
    expect(RAW.filter((r) => r.test(t)).map(String)).toEqual([]);
    expect(t).toContain('You reported a cancellation request.');
    expect(t).toContain('Square Deal has not checked anything with the merchants.');
    expect(t).toContain('These records are kept only until the panel closes.');
  });

  it('review WP5 b: an unreadable record has a two-click delete control that calls the store', async () => {
    const store = await seeded();
    const BAD = 'rcpt_uibroken0001';
    const ids = new Set([BAD]);
    const list = store.listReceiptIds.bind(store), load = store.loadReceipt.bind(store), drop = store.deleteReceipt.bind(store);
    vi.spyOn(store, 'listReceiptIds').mockImplementation(async () => [...(await list()), ...ids].sort());
    vi.spyOn(store, 'loadReceipt').mockImplementation(async (id: string) => { if (ids.has(id)) throw new Error('integrity'); return load(id); });
    const del = vi.spyOn(store, 'deleteReceipt').mockImplementation(async (id: string) => { ids.delete(id); await drop(id); });
    const el = await render(store);
    expect(text(el)).toContain('One saved record could not be read, so every total below is unknown.');
    expect(text(el)).not.toContain(BAD);
    expect(text(section(el, 'EUR')?.querySelector('.sd-ledger__total'))).toMatch(/all records: unknown/);
    const item = () => el.querySelector('li.sd-ledger__unreadable');
    expect(text(item())).toContain('Unreadable record 1');
    await click(button(item() as Element, 'Delete this record'));
    expect(del).not.toHaveBeenCalled();
    await click(button(item() as Element, 'Keep'));
    expect(del).not.toHaveBeenCalled();
    await click(button(item() as Element, 'Delete this record'));
    await click(button(item() as Element, 'Delete permanently'));
    expect(del).toHaveBeenCalledWith(BAD);
    expect(item()).toBeNull();
    expect(text(el)).not.toContain('could not be read');
    expect(text(section(el, 'EUR')?.querySelector('.sd-ledger__total'))).toMatch(/all records: EUR 9\.99$/);
  });

  it('review WP5 a: a charge with no amount blanks every currency total, with the reason', async () => {
    const store = await seeded();
    await store.appendEvent(charge(A, '2026-12-06T00:00:00Z', null));
    const el = await render(store);
    for (const c of ['EUR', 'USD']) {
      const total = text(section(el, c)?.querySelector('.sd-ledger__total'));
      expect(total).toMatch(/all records: unknown/);
      expect(total).not.toMatch(/\$0|EUR 0/);
    }
    expect(text(el)).toContain('its currency is unknown too');
  });

  it('empty store', async () => {
    const el = await render(new EphemeralRecordStore('real'));
    expect(text(el)).toContain('No saved records yet.');
  });
});

describe('observedWords: zero reports vs reports that sum to zero', () => {
  const base = { currency: 'USD' as const, refunded: { currency: 'USD' as const, minor: '0' }, refundCount: 0, unknown: [] };
  it('no reports → "none recorded", never $0.00', () => {
    expect(observedWords(null)).toBe('none recorded');
    expect(observedWords({ ...base, charged: { currency: 'USD', minor: '0' }, chargeCount: 0 })).toBe('none recorded');
  });
  it('reports that sum to zero → $0.00; otherwise the sum', () => {
    expect(observedWords({ ...base, charged: { currency: 'USD', minor: '0' }, chargeCount: 1 })).toBe('$0.00');
    expect(observedWords({ ...base, charged: { currency: 'USD', minor: '500' }, chargeCount: 1 })).toBe('$5.00');
  });
});
