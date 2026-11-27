/**
 * TEST BUILD ONLY — real-Chromium harness for "My subscriptions" (F38), "Compare saved offers"
 * (F45) and the portfolio (F46). The real panel can only create USD records (its forms are USD), so
 * this page seeds the SAME in-memory EphemeralRecordStore the panel uses with fictional synthetic
 * receipts (decisions from the real pure engine) in USD and EUR, then mounts the REAL
 * SubscriptionsLedger component under the production extension CSP + Trusted Types + boot.ts guard.
 * Driven by tests/e2e/panel-ledger.spec.ts. Nothing persisted, nothing sent.
 *
 * The clock is explicit: `globalThis.__sdHarnessNow` (an ISO instant) is read whenever the view
 * reads the clock (at mount and on Refresh), so the spec can move time without waiting.
 */
import '../src/panel/boot.js';
import { StrictMode, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Instant } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import '@sd/ui/ui.css';
import '../src/panel/panel.css';
import { SubscriptionsLedger } from '../src/panel/SubscriptionsLedger.js';
import { savedRecord } from '../test/compare-fixtures.js';
import { charge } from '../../../packages/records/test/ledger-fixtures.js';

declare global { var __sdHarnessNow: Instant; }
globalThis.__sdHarnessNow = '2026-12-10T00:00:00Z';

const IDS = {
  streams: 'rcpt_hlstreams00001', cinema: 'rcpt_hlcinema000001', radio: 'rcpt_hlradio0000001', gym: 'rcpt_hlgym000000001',
} as const;

async function main(): Promise<void> {
  const store = new EphemeralRecordStore('real');
  // Saved 2026-11-26; monthly renewals from 2026-12-26; the cutoff is 3 months after purchase (2027-02-26).
  await store.saveReceipt(savedRecord({ id: IDS.streams, merchant: 'Fictional Streams', monthly: 999 }));
  await store.saveReceipt(savedRecord({ id: IDS.cinema, merchant: 'Fictional Cinema', monthly: 1499 }));
  await store.saveReceipt(savedRecord({ id: IDS.radio, merchant: 'Fictional Radio', currency: 'EUR', monthly: 899 }));
  await store.saveReceipt(savedRecord({ id: IDS.gym, merchant: 'Fictional Gym', monthly: 499, feesUnknown: true }));
  const dup = charge(IDS.streams, '2026-12-03T10:00:00Z', 999);
  const appended = [
    await store.appendEvent(dup),
    await store.appendEvent(dup), // the same report twice
    await store.appendEvent({ ...dup, id: 'evt_hldup00000001' }), // a copy under another id, same content and key
    await store.appendEvent(charge(IDS.cinema, '2026-12-04T10:00:00Z', 1499)),
    await store.appendEvent(charge(IDS.radio, '2026-12-05T10:00:00Z', 899, 'EUR')),
    await store.appendEvent(charge(IDS.gym, null, 499)), // date not given
  ];
  const seed = document.getElementById('seed');
  if (seed) seed.textContent = JSON.stringify({ appended }, null, 1); // breakable at panel width
  const root = document.getElementById('root');
  if (!root) throw new Error('harness root missing');
  createRoot(root).render(createElement(StrictMode, null, createElement(SubscriptionsLedger, { records: store, clock: () => globalThis.__sdHarnessNow, zone: 'UTC' })));
  document.title = 'ledger-ready';
}

void main();
