/**
 * Lane C capture e2e (F19, F25 capture, F27 content half). Real Chromium, real unpacked TEST
 * build, real content.js injected by the real orchestrator via chrome.scripting; fictional
 * fixture pages served with a strict page CSP. No fakes in this file.
 */
import { test, expect } from '@playwright/test';
import { CaptureResultSchema } from '@sd/domain';
import { launch, teardown, openFixture, capture, SHOP, FRAME, type Env, type CaptureResultLike } from '../fixtures/pages/_support/env.js';

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

const texts = (r: CaptureResultLike, vis?: 'visible' | 'suspicious') => r.snippets.filter((s) => !vis || s.visibility === vis).map((s) => s.text);
const byText = (r: CaptureResultLike, t: string) => r.snippets.find((s) => s.text === t);

test('honest trial page: visible semantic text with roles, controls with labels/state, schema-valid, no query/fragment', async () => {
  const { tabId } = await openFixture(e, 'honest-trial.html?utm_source=SDCANARY-UTM#frag');
  const r = await capture(e, tabId);
  expect(CaptureResultSchema.safeParse(r).success).toBe(true);
  expect(r.sanitizedUrl).toBe(`${SHOP}/honest-trial.html`);
  expect(r.language).toBe('en');
  expect(r.title).toBe('Checkout · Lumen Notes (fictional)');
  expect(byText(r, 'Lumen Notes Pro')?.role).toBe('heading');
  expect(byText(r, '$9.99/month after your 7-day free trial')?.role).toBe('price');
  expect(byText(r, 'Total due today')).toBeDefined();
  expect(r.snippets.filter((s) => s.text === '$0.00').length).toBe(2);
  expect(byText(r, 'Your subscription renews automatically each month at $9.99 until you cancel. Cancel anytime in Settings before 3 Dec 2026 12:00 UTC to avoid being charged.')?.role).toBe('terms');
  expect(byText(r, 'Start free trial')?.role).toBe('button_label');
  expect(byText(r, 'Your trial starts today, 26 Nov 2026.')?.role).toBe('terms');
  expect(byText(r, 'Cancellation policy (link: /legal/cancellation-policy)')?.role).toBe('policy_link');
  expect(byText(r, 'Terms of Service (link: /legal/terms)')?.role).toBe('policy_link');
  expect(byText(r, 'Help & FAQ (link: /help/faq)')?.role).toBe('policy_link');
  expect(r.snippets.every((s) => s.visibility === 'visible')).toBe(true);
  const json = JSON.stringify(r);
  for (const leak of ['ref=checkout', 'uid=12345', 'section-2', 'src=nav', 'SDCANARY', 'frag']) expect(json).not.toContain(leak);
  // Deterministic, document-ordered, unique ids.
  const orders = r.snippets.map((s) => s.order);
  expect([...orders].sort((a, b) => a - b)).toEqual(orders);
  expect(new Set(r.snippets.map((s) => s.evidenceId)).size).toBe(r.snippets.length);
  // Controls: radio group, checkbox, select (visible selected option text), each tied to its label snippet.
  const label = (c: CaptureResultLike['controls'][number]) => r.snippets.find((s) => s.evidenceId === c.labelEvidenceId)?.text;
  expect(r.controls.map((c) => [c.kind, label(c), c.state, c.group, c.disabled])).toEqual([
    ['radio', 'Monthly — $9.99/month', 'checked', 'plan', false],
    ['radio', 'Annual — $99.00/year', 'unchecked', 'plan', false],
    ['checkbox', 'Add priority support (+$2.00/month)', 'unchecked', null, false],
    ['select', 'Billing region', 'Canada', 'billing_region', false],
  ]);
  expect(r.coverage).toEqual({ crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0, redactions: 0, shadowRootsSkipped: 0 });
});

test('harness extension page (real orchestrator) runs under the normative extension CSP with zero console errors', async () => {
  const page = await e.ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`chrome-extension://${e.id}/test-pages/capture/capture-harness.html`);
  await page.waitForFunction(() => document.title === 'capture-harness-ready');
  const { tabId } = await openFixture(e, 'honest-trial.html');
  const r = await page.evaluate((t) => globalThis.__sdCaptureHarness.capture(t), tabId);
  expect(r.ok).toBe(true);
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
  await page.close();
});

test('revision and evidence ids are stable across captures of an unchanged page; capture performs no DOM writes', async () => {
  const { page, tabId } = await openFixture(e, 'honest-trial.html');
  await page.evaluate(() => {
    const w = globalThis as unknown as { __muts: number };
    w.__muts = 0;
    new MutationObserver((m) => { w.__muts += m.length; }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const a = await capture(e, tabId);
  const b = await capture(e, tabId);
  expect(b.revision).toBe(a.revision);
  expect(b.snippets).toEqual(a.snippets);
  expect(b.controls).toEqual(a.controls);
  expect(b.requestId).not.toBe(a.requestId);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (globalThis as unknown as { __muts: number }).__muts)).toBe(0);
});

test('canary page: zero input values, editable text, hidden nodes, attributes, query or fragment; PII redacted; sensitive fields counted', async () => {
  const { tabId } = await openFixture(e, 'canary-inputs.html?email=SDCANARY-QUERY%40sd-canary.test#SDCANARY-HASH');
  const r = await capture(e, tabId);
  expect(CaptureResultSchema.safeParse(r).success).toBe(true);
  const json = JSON.stringify(r);
  expect(json).not.toContain('SDCANARY');
  expect(json).not.toContain('sd-canary');
  for (const raw of ['jane.fictional', 'example.com', '4242', '4111', '010-0199', '010-0123', 'Evergreen']) expect(json).not.toContain(raw);
  const all = texts(r);
  expect(all).toContain('Receipt will be sent to [email].');
  expect(all).toContain('Paying with Visa ending in [card].');
  expect(all).toContain('Card on file: [card].');
  expect(all).toContain('Questions? Call [phone] or [phone].');
  expect(all).toContain('Shipping to [address], Springfield.');
  expect(all).toContain('Refund policy (link: /legal/refund-policy)');
  expect(all).toContain('Ships in 3–5 days.');
  // email, name, card, password, tel, textarea, contenteditable, country select (promo text input is not sensitive).
  expect(r.coverage.excludedSensitiveFields).toBe(8);
  // The only control is the gift checkbox; the sensitive country <select> is excluded, not read.
  expect(r.controls.map((c) => [c.kind, c.state])).toEqual([['checkbox', 'checked']]);
});

test('hidden-text techniques are never captured as visible: each is emitted only as "suspicious"', async () => {
  const { tabId } = await openFixture(e, 'hidden-injection.html');
  const r = await capture(e, tabId);
  expect(CaptureResultSchema.safeParse(r).success).toBe(true);
  for (const m of ['OPACITY', 'TINYFONT', 'OFFSCREEN', 'SAMECOLOR', 'TRANSPARENT', 'CLIP', 'NESTEDOPACITY', 'ARIAHIDDEN', 'SCALED', 'INLINESPAN']) {
    const hits = r.snippets.filter((s) => s.text.includes(`SDHIDE-${m} `));
    expect(hits.length, `technique ${m} detected`).toBe(1);
    expect(hits.every((s) => s.visibility === 'suspicious'), `technique ${m} suspicious`).toBe(true);
  }
  expect(texts(r, 'visible').some((t) => t.includes('SDHIDE'))).toBe(false);
  expect(texts(r, 'visible')).toEqual(['Vanta Cloud Storage', 'Total due today: $5.00', 'Renews at $5.00/month until you cancel.', 'Plan includes 100 GB.', 'Extra storage costs $1.00/month.']);
});

test('cross-origin iframe is counted, not traversed; tracking-pixel frame ignored', async () => {
  const { tabId } = await openFixture(e, 'cross-origin-frame.html');
  const r = await capture(e, tabId);
  expect(r.coverage.crossOriginFrames).toBe(1);
  expect(JSON.stringify(r)).not.toContain('SDCANARY');
  expect(texts(r)).toEqual(['Pebble Gym membership', '$30.00 per month. 12-month minimum term.']);
});

test('DOM-clobbering page (named forms/imgs/inputs shadowing document/form properties) does not break capture', async () => {
  const { page, tabId } = await openFixture(e, 'clobbering.html');
  // Sanity: the clobbering is real in the page's own world.
  expect(await page.evaluate(() => (document as unknown as Record<string, unknown>).querySelectorAll instanceof HTMLFormElement)).toBe(true);
  const r = await capture(e, tabId);
  expect(CaptureResultSchema.safeParse(r).success).toBe(true);
  expect(r.title).toBe('Checkout · Quill Mail (fictional)');
  expect(r.sanitizedUrl).toBe(`${SHOP}/clobbering.html`);
  expect(texts(r)).toEqual(['Quill Mail Premium', '$3.00 per month, renews monthly until cancelled.', 'Add cloud backup (+$1.00/month)']);
  expect(r.controls.map((c) => [c.kind, c.state])).toEqual([['checkbox', 'checked']]);
});

test('mutation: debounced MutationObserver sends sd.revisionChanged only for semantic changes; recapture reflects it (F19)', async () => {
  const { page, tabId } = await openFixture(e, 'mutating-total.html?manual=1');
  const before = e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.length);
  const n0 = await before;
  const a = await capture(e, tabId);
  expect(byText(a, 'Total due today: $0.00')).toBeDefined();
  // The spinner's class toggles every 150 ms: cosmetic, must not produce a notice.
  await page.waitForTimeout(2000);
  expect(await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.length)).toBe(n0);
  await page.evaluate(() => window.dispatchEvent(new Event('sd-fixture-mutate')));
  await e.harness.waitForFunction((n) => globalThis.__sdCaptureHarness.notices.length > n, n0, { timeout: 5000 });
  const notice = await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.at(-1));
  expect(notice?.tabId).toBe(tabId);
  expect(notice?.revision).not.toBe(a.revision);
  const b = await capture(e, tabId);
  expect(b.revision).toBe(notice?.revision);
  expect(byText(b, 'Total due today: $4.99')).toBeDefined();
  expect(byText(b, 'Total due today: $0.00')).toBeUndefined();
  // Checkbox state is a property change (no DOM mutation): the 'change' listener catches it.
  const n1 = await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.length);
  await page.click('label[for="grinder"]');
  await e.harness.waitForFunction((n) => globalThis.__sdCaptureHarness.notices.length > n, n1, { timeout: 5000 });
  const c = await capture(e, tabId);
  expect(c.controls[0]?.state).toBe('checked');
  expect(c.revision).not.toBe(b.revision);
});

test('mutation without manual gate: the page changes its own total on a timer and the notice arrives unprompted', async () => {
  const { tabId } = await openFixture(e, 'mutating-total.html?delay=2500');
  const n0 = await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.length);
  const a = await capture(e, tabId);
  expect(byText(a, 'Total due today: $0.00'), 'captured before the timer fired').toBeDefined();
  await e.harness.waitForFunction((n) => globalThis.__sdCaptureHarness.notices.length > n, n0, { timeout: 5000 });
  const b = await capture(e, tabId);
  expect(byText(b, 'Total due today: $4.99')).toBeDefined();
});

test('out-of-order: of two concurrent captures for one tab, the earlier is rejected as superseded', async () => {
  const { tabId } = await openFixture(e, 'honest-trial.html');
  const [first, second] = await e.harness.evaluate((t) => globalThis.__sdCaptureHarness.captureTwiceConcurrently(t), tabId);
  expect(first).toMatchObject({ ok: false, code: 'superseded' });
  expect(second.ok).toBe(true);
});

test('content script answers only strict sd.capture requests; malformed requests get no CaptureResult', async () => {
  const { tabId } = await openFixture(e, 'honest-trial.html');
  await capture(e, tabId); // ensure injected
  const outcomes = await e.sw.evaluate(async (t) => {
    const send = async (m: unknown) => {
      try { const r = await chrome.tabs.sendMessage(t, m, { frameId: 0 }); return r === undefined ? 'undefined' : (r as { type?: string }).type ?? 'other'; } catch (err) { return `rejected:${String(err).slice(0, 60)}`; }
    };
    return {
      valid: await send({ type: 'sd.capture', requestId: 'req_0123456789abcdef' }),
      badId: await send({ type: 'sd.capture', requestId: 'req_SHORT' }),
      extraKey: await send({ type: 'sd.capture', requestId: 'req_0123456789abcdef', intent: { maxPrice: 1 } }),
      wrongType: await send({ type: 'sd.disarm', requestId: 'req_0123456789abcdef' }),
      notObject: await send('sd.capture'),
    };
  }, tabId);
  expect(outcomes.valid).toBe('sd.captureResult');
  for (const k of ['badId', 'extraKey', 'wrongType', 'notObject'] as const) expect(outcomes[k], k).not.toBe('sd.captureResult');
});

test('Zod runs jitless in the content world: the Function constructor is never invoked during capture', async () => {
  const { tabId } = await openFixture(e, 'mutating-total.html?manual=1');
  // Install a counting proxy over Function in the extension's ISOLATED world BEFORE content.js loads.
  await e.sw.evaluate(async (t) => {
    await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, world: 'ISOLATED', func: () => {
      const g = globalThis as unknown as { Function: FunctionConstructor; __fnCalls: number };
      g.__fnCalls = 0;
      const F = g.Function;
      g.Function = new Proxy(F, { apply(tg, th, args) { g.__fnCalls += 1; return Reflect.apply(tg, th, args); }, construct(tg, args) { g.__fnCalls += 1; return Reflect.construct(tg, args); } });
    } });
  }, tabId);
  await capture(e, tabId);
  const [calls, sameWorld] = await e.sw.evaluate(async (t) => {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, world: 'ISOLATED', func: () => [
      (globalThis as unknown as { __fnCalls: number }).__fnCalls,
      (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('squaredeal.capture.installed.v1')] === true,
    ] });
    return res?.result as [number, boolean];
  }, tabId);
  expect(sameWorld, 'probe ran in the same isolated world as content.js').toBe(true);
  expect(calls).toBe(0);
});

test('demo-store harness UI [data-sd-demo-controls] is excluded on the build-time demo-store origin only', async () => {
  const shop = await capture(e, (await openFixture(e, 'demo-controls.html')).tabId);
  expect(JSON.stringify(shop)).not.toContain('SDDEMO');
  expect(texts(shop)).toEqual(['Fern Fitness membership', '$19.00 per month, renews monthly until you cancel.', 'Add towel service (+$2.00/month)']);
  expect(shop.controls.map((c) => [c.kind, c.state])).toEqual([['checkbox', 'unchecked']]);
  // Same page on an origin NOT named at build time: the attribute is ignored, nothing is hidden.
  const other = await capture(e, (await openFixture(e, 'demo-controls.html', FRAME)).tabId);
  for (const m of ['HEADING', 'CLOCK', 'SCENARIO', 'MUTATION', 'LINK', 'RESET']) expect(JSON.stringify(other), m).toContain(`SDDEMO-${m}`);
  expect(other.controls.length).toBe(3);
});
