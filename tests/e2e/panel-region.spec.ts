/**
 * F21 (review #5): the user's region, chosen in the requirements form, never leaves the device.
 * Real Chromium, real unpacked TEST build (strict extension CSP + Trusted Types), real content
 * script, real @sd/extract rules, real pure engine and the bundled pack. No model runs.
 *
 * After the region is picked and the check confirmed: no request from any page in the browser
 * context carries it (URL or body), the TCP/UDP egress sink sees nothing with it, and the panel page
 * itself makes no network request at all. Fictional merchant and synthetic text only.
 */
import { test, expect, type Request } from '@playwright/test';
import { launch, teardown, openFixture, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
/** What the region could look like on the wire: its name, or a field carrying its code. */
const REGION_WIRE = /Ireland|"region"\s*:|region=|\bregion\b.{0,8}\bIE\b/i;

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

test('F21: a region picked in the requirements form is used locally only — no request, sink hit or panel fetch carries it', async () => {
  await openFixture(e, FIXTURE);
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });

  const requests: { url: string; body: string; panel: boolean }[] = [];
  const onRequest = (r: Request): void => { requests.push({ url: r.url(), body: r.postData() ?? '', panel: r.frame().page() === panel }); };
  e.ctx.on('request', onRequest);
  const hitsBefore = e.sink.hits.length;
  const udpBefore = e.sink.udp.length;

  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByLabel('Your region (optional)').selectOption('IE');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await expect(panel.getByText('Your region: Ireland. Used only on this device, to decide whether a public policy pack applies.')).toBeVisible();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
  // Re-check the page with the region confirmed (a fresh capture + engine run).
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible({ timeout: 15_000 });
  await panel.waitForTimeout(500);
  e.ctx.off('request', onRequest);

  expect(requests.filter((r) => REGION_WIRE.test(r.url) || REGION_WIRE.test(r.body)).map((r) => r.url)).toEqual([]);
  expect(requests.filter((r) => r.panel && !r.url.startsWith(`chrome-extension://${e.id}/`)).map((r) => r.url)).toEqual([]);
  const hits = e.sink.hits.slice(hitsBefore);
  expect(hits.filter((h) => REGION_WIRE.test(h.bytes.toString('latin1'))).map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(hits.filter((h) => h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h))).map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.slice(udpBefore).filter((u) => REGION_WIRE.test(u.bytes.toString('latin1')))).toEqual([]);
  expect(errors).toEqual([]);
  await panel.close();
});

test('control: the same detectors DO see a region sent from a web page (so a clean result above is meaningful)', async () => {
  // about:blank has no CSP (fixture pages do), so this request really leaves the page.
  const page = await e.ctx.newPage();
  const requests: { url: string; body: string }[] = [];
  const onRequest = (r: Request): void => { requests.push({ url: r.url(), body: r.postData() ?? '' }); };
  e.ctx.on('request', onRequest);
  const hitsBefore = e.sink.hits.length;
  await page.evaluate(() => { const img = new Image(); img.src = 'http://region-control.sd-canary.test/collect?region=IE'; document.body.append(img); });
  await expect.poll(() => e.sink.hits.slice(hitsBefore).filter((h) => REGION_WIRE.test(h.bytes.toString('latin1'))).length, { timeout: 10_000 }).toBeGreaterThan(0);
  e.ctx.off('request', onRequest);
  expect(requests.filter((r) => REGION_WIRE.test(r.url) || REGION_WIRE.test(r.body)).length).toBeGreaterThan(0);
  await page.close();
});
