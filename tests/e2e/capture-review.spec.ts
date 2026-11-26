/**
 * Independent-review regressions (26 Nov, lead E2E review of lane C). Real Chromium, real TEST build,
 * real content.js via the real orchestrator; fictional attack fixtures. One test per finding.
 */
import { test, expect } from '@playwright/test';
import { CaptureResultSchema } from '@sd/domain';
import { launch, teardown, openFixture, capture, SHOP, type Env, type CaptureResultLike } from '../fixtures/pages/_support/env.js';

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });
const byText = (r: CaptureResultLike, t: string) => r.snippets.find((s) => s.text === t);

test('H1: every reviewed hiding technique is "suspicious", plain text stays "visible"', async () => {
  const r = await capture(e, (await openFixture(e, 'attack-hiding.html')).tabId);
  expect(CaptureResultSchema.safeParse(r).success).toBe(true);
  const techniques = ['FILTEROPACITY', 'BLUR', 'CLIPPOLY', 'CLIPINSET', 'MASK', 'GRADIENT', 'OKLCH', 'COLORSRGB', 'COLORMIX',
    'OVERLAY', 'FARRIGHT', 'BLEND', 'SLOTOPACITY', 'SLOTBLACK', 'SLOTARIA'];
  for (const t of techniques) {
    const hits = r.snippets.filter((s) => s.text.includes(`SDATK-${t} `));
    expect(hits.length, `${t} captured once`).toBe(1);
    expect(hits[0]?.visibility, `${t} must not be visible`).toBe('suspicious');
  }
  expect(r.snippets.filter((s) => s.visibility === 'visible').map((s) => s.text))
    .toEqual(['Obsidian VPN', 'Total due today: $6.00', 'Renews at $6.00/month until you cancel.', 'Data cap: 500 GB per month.']);
});

test('H2: open and closed shadow-root text is counted in coverage.shadowRootsSkipped, never silently complete', async () => {
  const r = await capture(e, (await openFixture(e, 'shadow-content.html')).tabId);
  expect(r.coverage.shadowRootsSkipped).toBe(2);
  expect(JSON.stringify(r)).not.toContain('SDATK-SHADOW');
  // A shadow root that only slots light-DOM text is not a gap: that text is captured (flat-tree visibility).
  expect(byText(r, 'Slotted plan details are captured.')?.visibility).toBe('visible');
});

test('Snippet.controlId: attributed from DOM structure only (label, or the nearest ancestor with exactly one control)', async () => {
  const r = await capture(e, (await openFixture(e, 'structure.html')).tabId);
  expect(CaptureResultSchema.safeParse(r).success).toBe(true);
  const [monthly, annual, support] = r.controls;
  expect(r.controls.map((c) => c.kind)).toEqual(['radio', 'radio', 'checkbox']);
  const owner = (t: string) => byText(r, t)?.controlId;
  expect(owner('Monthly')).toBe(monthly?.controlId);           // wrapping <label>
  expect(owner('$9.99/month')).toBe(monthly?.controlId);       // sibling <span> in a one-control plan card
  expect(owner('Annual')).toBe(annual?.controlId);
  expect(owner('$99.00/year')).toBe(annual?.controlId);
  expect(owner('Add priority support')).toBe(support?.controlId); // <label for=…>
  expect(owner('+$2.00/month')).toBe(support?.controlId);
  for (const t of ['Choose your Lumen plan', 'Processing takes up to 72 hours. Cancellation takes effect at period end.'])
    expect(owner(t), t).toBeUndefined();
  // Every controlId on a snippet names a reported control.
  const ids = new Set(r.controls.map((c) => c.controlId));
  expect(r.snippets.every((s) => s.controlId === undefined || ids.has(s.controlId))).toBe(true);
});

test('separators: adjacent inline elements and <br> do not glue sentences or lines', async () => {
  const r = await capture(e, (await openFixture(e, 'structure.html')).tabId);
  expect(byText(r, 'Processing takes up to 72 hours. Cancellation takes effect at period end.')).toBeDefined();
  expect(byText(r, 'First line Second line')).toBeDefined();
});

test('M3: visibility:visible text inside a visibility:hidden wrapper is captured; its hidden sibling never is', async () => {
  const r = await capture(e, (await openFixture(e, 'structure.html')).tabId);
  expect(byText(r, 'Visible clause inside a hidden wrapper.')?.visibility).toBe('visible');
  expect(JSON.stringify(r)).not.toContain('SDCANARY');
});

test('M2: PII and ids in the page URL path and in link paths are decoded then redacted/masked', async () => {
  const { tabId } = await openFixture(e, 'u/acct/jane.fictional%40example.com/orders/88812345/structure.html');
  const r = await capture(e, tabId);
  expect(r.sanitizedUrl).toBe(`${SHOP}/u/acct/[email]/orders/[id]/structure.html`);
  expect(byText(r, 'Cancel subscription (link: /help/cancel/[email]/[id])')?.role).toBe('policy_link');
  const json = JSON.stringify(r);
  for (const leak of ['jane', '%40', 'example.com', '88812345', '7723819944']) expect(json).not.toContain(leak);
  expect(r.coverage.redactions).toBeGreaterThanOrEqual(2);
});

test('M4: under continuous cosmetic churn the observer backs off but a real change is still reported promptly', async () => {
  const { page, tabId } = await openFixture(e, 'mutating-total.html?manual=1');
  const n0 = await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.length);
  const a = await capture(e, tabId);
  await page.waitForTimeout(7000); // spinner toggles every 150 ms: ~47 mutations, zero semantic change
  expect(await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.length)).toBe(n0);
  const t0 = Date.now();
  await page.evaluate(() => window.dispatchEvent(new Event('sd-fixture-mutate')));
  await e.harness.waitForFunction((n) => globalThis.__sdCaptureHarness.notices.length > n, n0, { timeout: 6000 });
  const latency = Date.now() - t0;
  console.log(`[observation] revision notice latency after 7 s of churn: ${latency} ms (cap: 3000 ms interval + debounce)`);
  expect(latency).toBeLessThan(4500);
  const notice = await e.harness.evaluate(() => globalThis.__sdCaptureHarness.notices.at(-1));
  expect(notice?.revision).not.toBe(a.revision);
});
