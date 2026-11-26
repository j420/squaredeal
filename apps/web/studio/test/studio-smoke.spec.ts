/**
 * Real Chromium, built studio, served with a STRICT CSP (no 'unsafe-inline', connect-src 'none').
 * Not-configured state: page renders, no CSP violations, no request leaves the origin, no free
 * text input, axe reports no serious/critical violations, stepper works at phone width.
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

test('not configured: honest state under strict CSP, no egress, accessible', async ({ page }) => {
  const external: string[] = []; const cspErrors: string[] = []; const pageErrors: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith(origin)) external.push(r.url()); });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) cspErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/`);
  await expect(page.getByRole('status')).toContainText('Cloud not configured');
  await expect(page.getByRole('button', { name: /interpret policy/ })).toBeDisabled();
  await expect(page.locator('.badge-cloud')).toHaveCount(0);
  await expect(page.locator('textarea, input[type="text"], [contenteditable="true"]')).toHaveCount(0);
  await expect(page.getByRole('radio')).toHaveCount(2);
  await page.getByRole('radio', { name: /Meal Box/ }).check();
  await expect(page.getByLabel('Document text (read-only)')).toContainText('$9.99 for the first box');
  const axe = await new AxeBuilder({ page }).analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  expect(serious).toEqual([]);
  expect(cspErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
});

test('phone width: columns collapse to a stepper', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/`);
  await expect(page.getByRole('heading', { name: '1. Public terms' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '4. Pack' })).toBeHidden();
  await page.getByRole('button', { name: '4. Pack' }).click();
  await expect(page.getByRole('heading', { name: '4. Pack' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '1. Public terms' })).toBeHidden();
});
