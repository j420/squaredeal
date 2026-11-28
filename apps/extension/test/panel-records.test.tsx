// @vitest-environment jsdom
/**
 * Step 4 "Keep a record" (F17, F18, F37 thin, F42 thin) in the panel. REAL: @sd/extract adapters,
 * pure engine, PanelController, @sd/ui, @sd/records (in-memory store, deriveStatus/reconcile,
 * buildIcs, buildRequestDraft). FAKE: the capture orchestrator (synthetic fictional page) and the
 * tab target (jsdom has no chrome.*); no local model (local: null → rules only).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { EphemeralRecordStore, checkDraftGrounded, validateIcs } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';
import { ICS_FILENAME } from '../src/panel/ReceiptPanel.js';

const NOW = '2026-11-26T00:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice'; text: string };
const FULL: S[] = [
  { id: 'head', role: 'heading', text: 'Annual membership' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours. Cancellation takes effect when processing is complete.' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
const ONE_TIME: S[] = [
  { id: 'head', role: 'heading', text: 'Desk lamp' },
  { id: 'price', role: 'price', text: 'One-time payment of $49.00. This is not a subscription.' },
  { id: 'total', role: 'total', text: 'Due today: $49.00' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
const capture = (snips: S[]): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: REV1,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); });

function setup(snips: S[] = FULL) {
  const page = capture(snips);
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor });
  const records = new EphemeralRecordStore('real');
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={records} clock={() => NOW} /></StrictMode>));
  return { controller, records, el: host };
}

/** Generous: the real pipeline (digests, engine) runs alongside 35 other test files in CI. */
const WAIT = { timeout: 15_000, interval: 20 };
const text = (el: Element) => el.textContent ?? '';
const buttons = (el: Element, name: string) => [...el.querySelectorAll('button')].filter((x) => x.textContent?.trim() === name);
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = buttons(el, name)[0];
  if (!b) throw new Error(`no button ${name}; have: ${[...el.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); };
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function fill(el: Element, label: string, value: string): void {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label);
  const input = l && document.getElementById(l.htmlFor) as HTMLInputElement | null;
  if (!input) throw new Error(`no input ${label}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('no value setter');
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function checkAndSave(el: HTMLElement, c: PanelController): Promise<Element> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
  await click(button(el, 'Save a record on this device'));
  await click(button(el, 'Save the selected fields')); // F33 preview: keep the default selection
  await vi.waitFor(async () => { await flush(); expect(el.querySelector('.sd-receipt h2')).not.toBeNull(); }, WAIT);
  await vi.waitFor(async () => { await flush(); expect(text(el)).not.toContain('Working out the reminder time'); }, WAIT);
  const sec = el.querySelector('.sd-receipt');
  if (!sec) throw new Error('no receipt section');
  return sec;
}
const pills = (sec: Element) => [...sec.querySelectorAll('.sd-receipt__pills .sd-pill__word')].map((p) => p.textContent);
function fillText(el: Element, value: string): void {
  const ta = el.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  if (!ta || !setter) throw new Error('no draft textarea');
  act(() => { setter.call(ta, value); ta.dispatchEvent(new Event('input', { bubbles: true })); });
}
/** Site and plan labels as shown in "What you saw" (the draft's only label slots). */
/** The draft's label slots: the plan as shown, and "this merchant" (the panel saves the site name, not a display name). */
const shownLabels = (sec: Element): string[] => ['this merchant', sec.querySelectorAll('.sd-receipt__facts dd')[2]?.textContent ?? ''];
const ASK = 'Ask the merchant about this charge';
async function reportCharge(sec: Element, amount: string, day: string): Promise<void> {
  fill(sec, 'Amount (US dollars)', amount);
  fill(sec, 'Charge date', day);
  await click(button(sec, 'I saw a charge'));
  await vi.waitFor(async () => { await flush(); expect(text(sec)).toContain('Added to your record as your report.'); }, WAIT);
}

describe('panel step 4: saved record, user reports, reconciliation, reminder, draft', { timeout: 30_000 }, () => {
  it('save → "What you saw" snapshot and an empty timeline (nothing reported yet)', async () => {
    const { el, controller, records } = setup();
    const sec = await checkAndSave(el, controller);
    expect(text(sec)).toContain('What you saw');
    expect(text(sec)).toContain('Locked when you saved it');
    expect(text(sec)).toContain('Plan');
    expect(text(sec)).toContain('store.example.test');
    expect(text(sec)).toContain('Due at purchase: $0.00');
    expect(text(sec)).toContain('Repeating charge: $119.88 every year');
    expect(text(sec)).toContain('“Cancel before your trial ends to avoid being charged”'.slice(1, -1));
    expect(pills(sec)).toEqual(['Nothing recorded since saving']);
    const [rid] = await records.listReceiptIds();
    expect((await records.loadReceipt(rid ?? '')).events).toEqual([]);
  });

  it('user-reported cancellation request → "Cancel requested (not yet confirmed)", never "cancelled"; stored as user_report', async () => {
    const { el, controller, records } = setup();
    const sec = await checkAndSave(el, controller);
    fill(sec, 'When it happened (optional)', '2026-11-27');
    await click(button(sec, 'I requested cancellation'));
    await vi.waitFor(async () => { await flush(); expect(pills(sec)).toEqual(['Cancel requested (not yet confirmed)']); }, WAIT);
    expect(text(sec)).toContain('27 Nov 2026 (UTC) — You reported: you requested cancellation');
    expect(text(sec)).not.toMatch(/\bcancell?ed\b/i);
    const [rid] = await records.listReceiptIds();
    const evs = (await records.loadReceipt(rid ?? '')).events;
    expect(evs.map((e) => [e.eventType, e.source, e.occurredAt])).toEqual([['CANCEL_REQUEST_OBSERVED', 'user_report', '2026-11-27T00:00:00Z']]);
    // A user-reported confirmation (no date given) advances it, still labelled as a report.
    await click(button(sec, 'I saw a cancellation confirmation'));
    await vi.waitFor(async () => { await flush(); expect(pills(sec)).toContain('You reported a cancellation confirmation'); }, WAIT);
    expect(pills(sec)).not.toContain('Cancel requested (not yet confirmed)');
    expect(pills(sec)).not.toContain('Cancellation confirmation seen on a page');
    expect(text(sec)).toContain('Date not given');
    // Review WP5: the same report again collapses (one entry, the store says duplicate).
    await click(button(sec, 'I saw a cancellation confirmation'));
    await vi.waitFor(async () => { await flush(); expect(text(sec)).toContain('You already reported this. Your record is unchanged.'); }, WAIT);
    expect((await records.loadReceipt(rid ?? '')).events.filter((e) => e.eventType === 'CANCEL_EFFECTIVE_OBSERVED')).toHaveLength(1);
    expect(sec.querySelectorAll('[data-event-kind="CANCEL_EFFECTIVE_OBSERVED"]')).toHaveLength(1);
    expect(text(sec)).toContain('Everything below is what you reported.');
    expect(text(sec)).not.toMatch(/\bcancell?ed\b/i);
  });

  it('charge matching the disclosed renewal → "matches terms"; "Ask the merchant" gives a confirm-only draft and a false claim cannot be approved', async () => {
    const { el, controller } = setup();
    const sec = await checkAndSave(el, controller);
    await reportCharge(sec, '119.88', '2026-12-03');
    expect(pills(sec)).toEqual(['Charge seen: matches terms']);
    expect(text(sec)).toContain('Compared with the terms you saved: this matches');
    // The saved intent said $0 budget / no renewal charge: the second statement says so, separately.
    expect(text(sec)).toContain('Compared with what you asked for: it doesn’t fit');
    expect(text(sec)).not.toMatch(/fraud|scam|illegal|overcharg/i);
    // Review WP5 (F37): the consistent path. The disclosed renewal never becomes a claim.
    await click(button(sec, ASK));
    const ta = sec.querySelector('textarea');
    if (!ta) throw new Error('no draft');
    expect(ta.value).toContain('I noticed a charge of $119.88 on 3 Dec 2026 (UTC). It appears to match the terms I saved at purchase.');
    expect(ta.value).toContain('Could you please confirm that this charge relates to the plan "Annual membership"');
    // A bare site name is not a merchant display name: the draft says "this merchant".
    expect(ta.value).toContain('I am writing about the plan "Annual membership" that I bought from this merchant on 26 Nov 2026 (UTC).');
    expect(ta.value).not.toContain('store.example.test');
    expect(ta.value).not.toMatch(/doesn't match|never|not disclosed|without|unauthori[sz]ed|refund/i);
    expect(button(sec, 'Copy').disabled).toBe(true);
    fillText(sec, `${ta.value}\nYou never disclosed the renewal.`);
    await flush();
    expect(button(sec, 'Approve this text').disabled).toBe(true);
    expect(text(sec)).toContain('This text can’t be approved');
    expect(button(sec, 'Copy').disabled).toBe(true);
    await click(button(sec, 'Start again'));
    await flush();
    expect(button(sec, 'Approve this text').disabled).toBe(false);
  });

  it('review WP5: a charge after a reported effective cancellation is never "matches terms"', async () => {
    const { el, controller } = setup();
    const sec = await checkAndSave(el, controller);
    fill(sec, 'When it happened (optional)', '2026-12-01');
    await click(button(sec, 'I saw a cancellation confirmation'));
    await vi.waitFor(async () => { await flush(); expect(pills(sec)).toContain('You reported a cancellation confirmation'); }, WAIT);
    await reportCharge(sec, '119.88', '2026-12-03');
    expect(pills(sec)).not.toContain('Charge seen: matches terms');
    expect(text(sec)).toContain('it is dated after the cancellation confirmation you reported');
    await click(button(sec, ASK));
    expect(sec.querySelector('textarea')?.value).not.toContain('It appears to match the terms I saved at purchase.');
  });

  it('review WP5: the saved cancellation deadline is shown (same arithmetic as the reminder)', async () => {
    const { el, controller } = setup();
    const sec = await checkAndSave(el, controller);
    expect(text(sec)).toContain('Cancellation deadline by the saved terms: 3 Dec 2026, 00:00 UTC');
    expect(text(sec)).toContain('Latest time a cancellation request should still count: 29 Nov 2026, 23:59:59 UTC');
    expect(text(sec)).toContain('the merchant has not confirmed it');
  });

  it('one-time purchase charged again → "doesn\'t match what you saved" + a grounded, read-only draft with Copy', async () => {
    const { el, controller } = setup(ONE_TIME);
    const sec = await checkAndSave(el, controller);
    expect(text(sec)).toContain('Repeating charge: none (the page said so)');
    await reportCharge(sec, '49.00', '2026-11-26'); // the purchase charge itself
    expect(pills(sec)).toEqual(['Charge seen: matches terms']);
    expect(buttons(sec, ASK)).toHaveLength(1);
    await reportCharge(sec, '49.00', '2026-11-29'); // the same one-time amount again, three days later
    expect(pills(sec)).toEqual(['Charge seen: matches terms', "Charge seen: doesn't match what you saved"]);
    expect(text(sec)).toContain('this doesn\'t match what you saved — no charge in the terms you saved has this amount on this day');
    expect(text(sec)).toContain('That alone doesn’t show anything is wrong');
    expect(text(sec)).not.toMatch(/fraud|scam|illegal|overcharg|double.?charg/i);
    const second = buttons(sec, ASK)[1];
    if (!second) throw new Error('no second draft button');
    await click(second);
    const ta = sec.querySelector('textarea');
    if (!ta) throw new Error('no draft');
    expect(ta.readOnly).toBe(false); // editable until approved
    const draft = ta.value;
    expect(draft).toContain('I noticed a charge of $49.00 on 29 Nov 2026 (UTC). It doesn\'t match what I saved');
    expect(draft).not.toMatch(/https?:|www\.|@/);
    // Every amount and date in the draft is one of the grounded facts (purchase day, the reported
    // charge, the saved quotes shown in "What you saw").
    const quotes = [...sec.querySelectorAll('q')].map((q) => q.textContent ?? '');
    const facts = ['26 Nov 2026 (UTC)', '$49.00', '29 Nov 2026 (UTC)', ...quotes];
    const amounts = draft.match(/\$[\d,]+(\.\d+)?/g) ?? [];
    const dates = draft.match(/\d{1,2} [A-Z][a-z]{2} \d{4}/g) ?? [];
    expect(amounts.length).toBeGreaterThan(0);
    for (const a of amounts) expect(facts.some((f) => f.includes(a))).toBe(true);
    expect(dates.sort()).toEqual(['26 Nov 2026', '29 Nov 2026']);
    expect(checkDraftGrounded(draft, { strings: facts, labels: shownLabels(sec) }).ok).toBe(true);
    // F37 approve → freeze → edit → re-approve. Copy only for the approved text.
    expect(button(sec, 'Copy').disabled).toBe(true);
    expect(text(sec)).toContain('Not approved yet.');
    await click(button(sec, 'Approve this text'));
    await vi.waitFor(async () => { await flush(); expect(text(sec)).toContain('Approved and frozen.'); }, WAIT);
    // F25: the SHA-256 shown is a fingerprint of the exact approved text, never presented as proof of authorship or authenticity.
    expect(text(sec)).toMatch(/Copy gives exactly this text \(SHA-256 [0-9a-f]{16}…\)/);
    // The F33 observation disclaimer ('It is not independently authenticated …') is a NEGATION and must stay;
    // every other sentence of the record section must make no authenticity claim.
    const claims = text(sec).replace(/It is not independently authenticated and is not a merchant record\./g, '');
    expect(text(sec)).toContain('It is not independently authenticated');
    expect(claims).not.toMatch(/\b(verif\w*|authentic\w*|signed|signature|certif\w*|genuine)\b/i);
    expect(ta.readOnly).toBe(true);
    expect(button(sec, 'Copy').disabled).toBe(false);
    await click(button(sec, 'Edit text'));
    expect(ta.readOnly).toBe(false);
    const edited = draft.replace('\n\nThank you.', '');
    fillText(sec, edited);
    await flush();
    expect(text(sec)).toContain('Changed since you approved it. Approve it again to copy.');
    expect(button(sec, 'Copy').disabled).toBe(true);
    await click(button(sec, 'Approve again')); // removing a template line keeps only grounded text
    await vi.waitFor(async () => { await flush(); expect(button(sec, 'Copy').disabled).toBe(false); }, WAIT);
    // Copy: clipboard written inside the click.
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await click(button(sec, 'Copy'));
    await flush();
    expect(writeText).toHaveBeenCalledWith(edited);
    expect(text(sec)).toContain('Copied.');
    // No clipboard API → the text is selected instead.
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await click(button(sec, 'Copy'));
    expect(text(sec)).toContain('The text is selected');
    expect(document.activeElement).toBe(ta);
    // No reminder for a one-time purchase without a cancellation deadline.
    expect(buttons(sec, 'Download calendar reminder (.ics)')).toHaveLength(0);
  });

  it('trial page: an unexplained charge stays "can\'t be matched yet" because the page left terms unclear (fail closed)', async () => {
    const { el, controller } = setup();
    const sec = await checkAndSave(el, controller);
    await reportCharge(sec, '5.00', '2026-11-29');
    expect(pills(sec)).toEqual(["Charge seen: can't be matched yet"]);
    expect(text(sec)).toContain('Square Deal can\'t tell yet');
    expect(buttons(sec, ASK)).toHaveLength(1);
    await click(button(sec, ASK));
    expect(sec.querySelector('textarea')?.value).toContain('I could not match it to the purchase I saved');
  });

  it('a charge before the saved purchase → can\'t be matched yet (fail closed), draft available, no accusation', async () => {
    const { el, controller } = setup();
    const sec = await checkAndSave(el, controller);
    await reportCharge(sec, '5.00', '2026-11-20');
    expect(pills(sec)).toContain("Charge seen: can't be matched yet");
    expect(text(sec)).toContain('the date is before the saved purchase time');
    expect(buttons(sec, ASK)).toHaveLength(1);
  });

  it('invalid amount is refused with a plain reason and nothing is recorded', async () => {
    const { el, controller, records } = setup();
    const sec = await checkAndSave(el, controller);
    fill(sec, 'Amount (US dollars)', '5,00');
    fill(sec, 'Charge date', '2026-11-29');
    await click(button(sec, 'I saw a charge'));
    expect(text(sec)).toContain('Enter the charge amount in US dollars');
    const [rid] = await records.listReceiptIds();
    expect((await records.loadReceipt(rid ?? '')).events).toEqual([]);
  });

  it('calendar reminder: download produces an ICS that passes buildIcs validation', async () => {
    const { el, controller } = setup();
    const sec = await checkAndSave(el, controller);
    // cutoff = purchase + 7 days (2026-12-03T00:00Z), strictly before, minus 72 h processing, minus 1 day buffer.
    expect(text(sec)).toContain('Reminder: 28 Nov 2026, 23:59:59 UTC');
    const blobs: Blob[] = [];
    const created = vi.fn((b: Blob) => { blobs.push(b); return `blob:${location.origin}/00000000-0000-4000-8000-000000000001`; });
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    // Observe the real anchor click (attached to the document, as the boot.ts guard requires).
    let clicked: HTMLAnchorElement | null = null;
    let attached = false;
    const onClick = (e: Event): void => {
      if (e.target instanceof HTMLAnchorElement) { clicked = e.target; attached = document.contains(e.target); e.preventDefault(); }
    };
    document.addEventListener('click', onClick, true);
    await click(button(sec, 'Download calendar reminder (.ics)'));
    document.removeEventListener('click', onClick, true);
    expect(attached).toBe(true);
    expect(created).toHaveBeenCalledTimes(1);
    const a = clicked as HTMLAnchorElement | null;
    expect(a?.getAttribute('download')).toBe(ICS_FILENAME);
    expect(a?.href.startsWith(`blob:${location.origin}/`)).toBe(true);
    const blob = blobs[0];
    if (!blob) throw new Error('no blob');
    expect(blob.type).toBe('text/calendar');
    const ics = await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsText(blob); });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART:20261128T235959Z\r\n');
    expect(validateIcs(ics).ok).toBe(true);
    expect(sec.querySelector('a')).toBeNull(); // the temporary anchor is removed
  });

  it('no cancellation deadline on the page → no reminder button, the reason in plain words', async () => {
    const snips = FULL.map((s) => (s.id === 'renew' ? { ...s, text: 'Your membership renews automatically each year.' } : s));
    const { el, controller } = setup(snips);
    const sec = await checkAndSave(el, controller);
    expect(buttons(sec, 'Download calendar reminder (.ics)')).toHaveLength(0);
    expect(text(sec)).toContain('The page you saved didn’t state a cancellation deadline');
  });

  it('no processing time on the page → no reminder button, the reason in plain words', async () => {
    const { el, controller } = setup(FULL.filter((s) => s.id !== 'proc'));
    const sec = await checkAndSave(el, controller);
    expect(buttons(sec, 'Download calendar reminder (.ics)')).toHaveLength(0);
    expect(text(sec)).toContain('didn’t say how long a cancellation takes to process');
  });

  it('merchant zone not stated → mismatching charge stays unresolved (never a discrepancy); reminder uses the earliest cutoff over all zones', async () => {
    const { el, controller } = setup(FULL.filter((s) => s.id !== 'tz'));
    const sec = await checkAndSave(el, controller);
    // A whole-day offset gives the same instant in every fixed-offset zone, so a reminder exists.
    expect(buttons(sec, 'Download calendar reminder (.ics)')).toHaveLength(1);
    await reportCharge(sec, '5.00', '2026-11-29');
    expect(pills(sec)).not.toContain("Charge seen: doesn't match what you saved");
    expect(pills(sec)).toContain("Charge seen: can't be matched yet");
    expect(text(sec)).toContain('the saved page left some terms unclear');
  });
});
