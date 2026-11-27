/**
 * F19 (WP8b, ADR-0012): what the content script observes, and when it stops. Real Chromium, real
 * unpacked TEST build, real content.js injected by the real orchestrator; fictional fixture pages.
 * No fakes in this file.
 *
 *  1. SPA address change with an IDENTICAL DOM (history.pushState; back via popstate) after a
 *     capture → a notice whose revision differs from the capture's; the real panel shows STALE.
 *     Negative: replaceState to the same address and fragment-only changes send nothing.
 *  2. No observation before a user-initiated capture: the content script present but never asked
 *     to capture sends nothing on page mutations.
 *  3. Observation stops once no extension page receives its notices (the panel was closed): later
 *     mutations send nothing, even after a listener comes back; only a new capture resumes it.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, teardown, openFixture, capture, SHOP, type Env } from '../fixtures/pages/_support/env.js';

let e: Env;
test.beforeEach(async () => { e = await launch(); });
test.afterEach(async () => { await teardown(e); });

type Raw = { tabId: number | null; revision: string };
declare global { var __sdRawNotices: Raw[] | undefined; }

/** An extension page that records EVERY sd.revisionChanged it receives, from any tab (no filtering). */
async function rawListener(): Promise<Page> {
  const p = await e.ctx.newPage();
  await p.goto(`chrome-extension://${e.id}/test-pages/capture/capture-harness.html`);
  await p.waitForFunction(() => document.title === 'capture-harness-ready');
  await p.evaluate(() => {
    globalThis.__sdRawNotices = [];
    chrome.runtime.onMessage.addListener((m: unknown, s: chrome.runtime.MessageSender) => {
      if (typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'sd.revisionChanged') {
        globalThis.__sdRawNotices!.push({ tabId: s.tab?.id ?? null, revision: String((m as { revision?: unknown }).revision) });
      }
    });
  });
  return p;
}
const rawCount = (p: Page): Promise<number> => p.evaluate(() => globalThis.__sdRawNotices!.length);
const harnessCount = (): Promise<number> => e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.length);
const mutate = (page: Page): Promise<void> => page.evaluate(() => { window.dispatchEvent(new Event('sd-fixture-mutate')); });

test('F19: an SPA pushState to a new address with an IDENTICAL DOM sends a fresh revision; popstate back sends another; same-address and fragment-only changes send nothing', async () => {
  const { page, tabId } = await openFixture(e, 'honest-trial.html');
  const a = await capture(e, tabId);
  const n0 = await harnessCount();
  // Negative first: replaceState to the very same address, and fragment-only changes.
  await page.evaluate(() => { history.replaceState(null, '', location.href); });
  await page.evaluate(() => { history.pushState(null, '', '#section-2'); });
  await page.evaluate(() => { location.hash = 'terms'; });
  await page.waitForTimeout(2500);
  expect(await harnessCount(), 'no notice for a same-address or fragment-only change').toBe(n0);

  await page.evaluate(() => { history.pushState(null, '', '/honest-trial.html?step=review'); });
  await e.harness.waitForFunction((n) => globalThis.__sdCaptureHarness.notices.length > n, n0, { timeout: 5000 });
  const pushed = await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.at(-1));
  expect(pushed?.tabId).toBe(tabId);
  expect(pushed?.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(pushed?.revision).not.toBe(a.revision);

  const n1 = await harnessCount();
  await page.goBack(); // same-document traversal: popstate (and navigatesuccess)
  await e.harness.waitForFunction((n) => globalThis.__sdCaptureHarness.notices.length > n, n1, { timeout: 5000 });
  const back = await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.at(-1));
  expect(back?.revision).not.toBe(a.revision);
  expect(back?.revision).not.toBe(pushed?.revision);

  // The DOM never changed: a recapture has the ORIGINAL semantic revision, so only the address moved.
  const b = await capture(e, tabId);
  expect(b.revision).toBe(a.revision);
  // The notice carries nothing about the address (the query value is never sent).
  expect(JSON.stringify(await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices))).not.toContain('review');
});

test('F19: before any user-initiated capture the content script observes nothing (zero notices on mutation)', async () => {
  const raw = await rawListener();
  const { page, tabId } = await openFixture(e, 'mutating-total.html?manual=1');
  // The script is present (injected exactly as the orchestrator does) but no capture was asked for.
  await e.sw.evaluate(async (t) => { await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, files: ['content.js'] }); }, tabId);
  await mutate(page);
  await page.click('label[for="grinder"]');
  await page.evaluate(() => { history.pushState(null, '', '/mutating-total.html?manual=2'); });
  await page.waitForTimeout(2500);
  expect(await rawCount(raw)).toBe(0);
  // Positive control: after a capture the same kind of change IS reported.
  await page.evaluate(() => { history.replaceState(null, '', '/mutating-total.html?manual=1'); });
  await capture(e, tabId);
  await page.click('label[for="grinder"]');
  await raw.waitForFunction(() => globalThis.__sdRawNotices!.length > 0, undefined, { timeout: 5000 });
});

test('F19: once no extension page receives its notices (panel closed), observation stops until the next capture', async () => {
  const { page, tabId } = await openFixture(e, 'mutating-total.html?manual=1');
  await capture(e, tabId);
  // Control: while a listener exists, a change is reported.
  const n0 = await harnessCount();
  await page.click('label[for="grinder"]');
  await e.harness.waitForFunction((n) => globalThis.__sdCaptureHarness.notices.length > n, n0, { timeout: 5000 });

  // Close every extension page: the next notice has no receiving end.
  await e.harness.close();
  await mutate(page); // rejected send → the content script stops observing
  await page.waitForTimeout(2500);

  // A listener comes back, but nothing was captured since: further changes must send nothing.
  const raw = await rawListener();
  await page.click('label[for="grinder"]');
  await page.evaluate(() => { history.pushState(null, '', '/mutating-total.html?manual=3'); });
  await page.waitForTimeout(3000);
  expect(await rawCount(raw), 'observation must have stopped when the notice went unheard').toBe(0);

  // Only a new user-initiated capture resumes it.
  e.harness = raw;
  await page.evaluate(() => { history.replaceState(null, '', '/mutating-total.html?manual=1'); });
  await capture(e, tabId);
  const before = await rawCount(raw);
  await page.click('label[for="grinder"]');
  await raw.waitForFunction((n) => globalThis.__sdRawNotices!.length > n, before, { timeout: 5000 });
  expect(page.url().startsWith(SHOP)).toBe(true);
});

type ObsLog = { observe: number; disconnect: number; add: string[]; remove: string[] };
/**
 * Review (WP8b): prove the observer is really torn down, not just that notices stop. A recorder runs
 * in the content script's ISOLATED world before content.js is injected and wraps the prototype
 * methods content.js calls at call time (MutationObserver observe/disconnect, EventTarget
 * add/removeEventListener). Test-only instrumentation; the page's MAIN world is untouched.
 */
async function installRecorder(tabId: number): Promise<void> {
  await e.sw.evaluate(async (t) => {
    await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, world: 'ISOLATED', func: () => {
      const g = globalThis as { __sdObsLog?: ObsLogT };
      type ObsLogT = { observe: number; disconnect: number; add: string[]; remove: string[] };
      if (g.__sdObsLog) return;
      const log: ObsLogT = { observe: 0, disconnect: 0, add: [], remove: [] };
      g.__sdObsLog = log;
      const mo = MutationObserver.prototype;
      const obs = mo.observe, disc = mo.disconnect;
      mo.observe = function (this: MutationObserver, ...a: Parameters<MutationObserver['observe']>) { log.observe++; return obs.apply(this, a); };
      mo.disconnect = function (this: MutationObserver) { log.disconnect++; return disc.call(this); };
      const et = EventTarget.prototype;
      const add = et.addEventListener, rem = et.removeEventListener;
      et.addEventListener = function (this: EventTarget, type: string, ...r: [EventListenerOrEventListenerObject | null, (boolean | AddEventListenerOptions)?]) { log.add.push(type); return add.call(this, type, ...r); };
      et.removeEventListener = function (this: EventTarget, type: string, ...r: [EventListenerOrEventListenerObject | null, (boolean | EventListenerOptions)?]) { log.remove.push(type); return rem.call(this, type, ...r); };
    } });
  }, tabId);
}
const readRecorder = (tabId: number): Promise<ObsLog> => e.sw.evaluate(async (t) => {
  const [r] = await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, world: 'ISOLATED', func: () => (globalThis as { __sdObsLog?: unknown }).__sdObsLog ?? null });
  return r?.result as ObsLog;
}, tabId);

test('F19 (review): after an unheard notice the MutationObserver is disconnected and the change/popstate/navigatesuccess listeners are removed', async () => {
  const { page, tabId } = await openFixture(e, 'mutating-total.html?manual=1');
  await installRecorder(tabId);
  await capture(e, tabId);
  const started = await readRecorder(tabId);
  expect(started.observe).toBeGreaterThanOrEqual(1);
  for (const t of ['change', 'popstate', 'navigatesuccess']) expect(started.add, `listener ${t} added on capture`).toContain(t);
  const disc0 = started.disconnect;
  const rem0 = started.remove.length;

  await e.harness.close(); // no extension page left: the next notice is rejected
  await mutate(page);
  await page.waitForTimeout(2500);
  const after = await readRecorder(tabId);
  expect(after.disconnect, 'observer disconnected after the rejected send').toBeGreaterThan(disc0);
  const removed = after.remove.slice(rem0);
  for (const t of ['change', 'popstate', 'navigatesuccess']) expect(removed, `listener ${t} removed after the rejected send`).toContain(t);
});
