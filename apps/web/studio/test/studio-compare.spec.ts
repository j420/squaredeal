/**
 * F45 Compare view in real Chromium, built studio, STRICT CSP (connect-src 'none'): renders both
 * lists from the synthetic demo offers, ranks within a chosen billing group, figures link to
 * evidence, no request leaves the origin, axe reports no serious/critical violations.
 * Prerequisite: pnpm build (or `cd apps/web && npx vite build`).
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; font-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let server: Server; let origin = '';

test.beforeAll(async () => {
  test.skip(!existsSync(join(DIST, 'studio/index.html')), 'build apps/web first (npx vite build)');
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = normalize(join(DIST, url.pathname === '/' ? 'studio/index.html' : url.pathname));
    if (!path.startsWith(DIST)) { res.writeHead(403).end(); return; }
    readFile(path).then((buf) => {
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'content-security-policy': CSP, 'referrer-policy': 'no-referrer' });
      res.end(buf);
    }).catch(() => res.writeHead(404).end());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  origin = typeof a === 'object' && a ? `http://127.0.0.1:${a.port}` : '';
});
test.afterAll(async () => { await new Promise((r) => server?.close(r)); });

test('compare view: separate lists, ranking within a chosen group, linked evidence, no egress, accessible', async ({ page }) => {
  const external: string[] = []; const cspErrors: string[] = []; const pageErrors: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith(origin)) external.push(r.url()); });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) cspErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Compare offers' }).click();
  await expect(page.getByRole('heading', { name: /Compare offers/, level: 1 })).toBeVisible();
  await expect(page.getByText('Ranked by your selected criteria under modeled assumptions.')).toBeVisible();
  // F45: two different memberships are not ranked until the viewer confirms they give the same thing.
  const ranked = page.locator('[aria-label="Comparable offers, in order"] > li');
  await expect(ranked).toHaveCount(0);
  await expect(page.locator('[data-entry="demo_fitness/annual"] [data-reason="entitlement_unconfirmed"]')).toBeVisible();
  await page.getByRole('checkbox', { name: /I checked: the selected offers give me the same thing/ }).check();
  // Then the two synthetic annual memberships share one basis and are ranked by worst-case total.
  await expect(ranked).toHaveCount(2);
  await expect(ranked.nth(0)).toBeVisible();
  await expect(ranked.nth(1)).toBeVisible();
  await expect(ranked.nth(0)).toContainText('$49.00');
  await expect(ranked.nth(1)).toContainText('$119.88');
  await expect(page.locator('[aria-label="Not comparable offers"] > li')).toHaveCount(2);
  await expect(page.locator('[data-entry="demo_meal/intro"] [data-reason="amount_unknown"]')).toBeVisible();
  await expect(page.locator('[data-entry="demo_meal/onetime"] [data-reason="billing_differs"]')).toBeVisible();

  await page.getByRole('radio', { name: /One box, at most \$25/ }).check();
  await page.getByLabel('Billing structure to compare').selectOption('one-time');
  await expect(ranked).toHaveCount(1);
  await expect(ranked.first()).toContainText('$26.99');
  await page.locator('a.fig').first().click();
  await expect(page.locator('[id="cmp-0-total"]')).toContainText('$26.99 one-time box');
  await expect(page.locator('[aria-label="Not comparable offers"] > li')).toHaveCount(3);

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  expect(axe.violations.map((v) => v.id)).not.toContain('heading-order');
  expect(cspErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
});

test('compare view at phone width has no horizontal page scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Compare offers' }).click();
  await expect(page.getByText('Ranked by your selected criteria under modeled assumptions.')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
