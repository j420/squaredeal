/**
 * F37 Case File view in real Chromium, built studio, STRICT CSP (connect-src 'none'), cloud NOT
 * configured (no VITE_FIREBASE_CONFIG): the exact payload is shown, approval freezes it, an edit
 * requires re-approval, Send stays disabled (no generator), no request leaves the origin, no CSP
 * violation, axe reports no serious/critical violations. No model reply is involved here at all.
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

test('case file: exact payload, approve, edit → re-approve, Send disabled when not configured, no egress, accessible', async ({ page }) => {
  const external: string[] = []; const cspErrors: string[] = []; const pageErrors: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith(origin)) external.push(r.url()); });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) cspErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Case File (synthetic)' }).click();
  await expect(page.getByRole('heading', { name: /Case File/, level: 1 })).toBeVisible();
  await expect(page.getByText(/Cloud not configured/)).toBeVisible();
  await expect(page.getByText('Test generator (not a real model)')).toHaveCount(0);

  const payload = page.getByLabel('Exact payload JSON');
  await expect(payload).toContainText('"caseId":"syn_fitness_renewal"');
  await expect(payload).toContainText('"synthetic":true');
  const send = page.getByRole('button', { name: /Send approved payload/ });
  await expect(send).toBeDisabled();

  await page.getByRole('button', { name: 'Approve this payload' }).click();
  await expect(page.getByText(/Frozen: SHA-256 [0-9a-f]{64}/)).toBeVisible();
  await expect(send).toBeDisabled(); // no generator: nothing can be sent

  await page.getByLabel(/Charge amount/).fill('$129.88');
  // A "consistent" case whose charge no longer matches the saved amount is refused outright.
  await expect(page.getByText(/kind_contradicts_facts/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve again' })).toBeDisabled();
  await page.getByLabel(/Saved recurring amount/).fill('$129.88');
  await expect(payload).toContainText('$129.88');
  await expect(page.getByText('The payload changed since approval. Approve it again before sending.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve again' })).toBeEnabled();
  await page.getByLabel(/Charge amount/).fill('one hundred');
  await expect(page.getByText(/bad_format:charge_amount/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve again' })).toBeDisabled();

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  expect(cspErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
});

test('case file at phone width has no horizontal page scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Case File (synthetic)' }).click();
  await expect(page.getByLabel('Exact payload JSON')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
