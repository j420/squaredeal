/**
 * F37 Case File, full approve → edit → re-approve cycle in real Chromium (review WP5). Built public
 * studio served with a STRICT CSP (connect-src 'none'); cloud NOT configured, so there is no
 * generator at all: Send stays disabled in every state and no request leaves the origin. Synthetic,
 * fictional payloads only; no model reply is involved (real C3: NOT RUN, G0c owner-blocked).
 * Prerequisite: pnpm build.
 */
import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../../apps/web/dist/', import.meta.url));
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; font-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let server: Server; let origin = '';

test.beforeAll(async () => {
  expect(existsSync(join(DIST, 'studio/index.html')), 'run pnpm build first').toBe(true);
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

test('case file: approve freezes a digest, an edit invalidates it, re-approve freezes the new payload; Send disabled throughout; no egress', async ({ page }) => {
  const external: string[] = []; const cspErrors: string[] = []; const pageErrors: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith(origin)) external.push(r.url()); });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) cspErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Case File (synthetic)' }).click();
  await expect(page.getByText(/Cloud not configured/)).toBeVisible();

  // Judge-walkthrough wording: plain field names and case kind, no internal fact ids in the visible text.
  await expect(page.getByText('The charge matches the saved terms (for example, a renewal that was disclosed)')).toBeVisible();
  const mainText = (await page.locator('section[aria-labelledby="cf-case"]').innerText());
  expect(mainText).not.toMatch(/\bf_[a-z_]+\b|Case kind: consistent/);
  // Inputs are wide enough at desktop width to show the whole value; renewal terms are a fixed choice.
  const box = await page.getByLabel(/Purchase date/).boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(300);
  await expect(page.getByLabel(/Renewal terms/)).toHaveValue('renews automatically, disclosed at purchase');
  // An ISO date (the format the hint shows) is accepted and rewritten to the payload format.
  const payload = page.getByLabel('Exact payload JSON');
  await page.getByLabel(/Purchase date/).fill('2026-11-21');
  await expect(payload).toContainText('"text":"21 Nov 2026 (UTC)"');
  await page.getByLabel(/Purchase date/).fill('2026-11-20');
  await expect(payload).toContainText('"text":"20 Nov 2026 (UTC)"');
  const send = page.getByRole('button', { name: /Send approved payload/ });
  const frozen = page.getByText(/Frozen: SHA-256 [0-9a-f]{64}/);
  await expect(send).toBeDisabled();

  // 1. Approve: the exact payload is frozen under its digest.
  await page.getByRole('button', { name: 'Approve this payload' }).click();
  await expect(frozen).toBeVisible();
  const digest1 = /[0-9a-f]{64}/.exec(await frozen.innerText())?.[0];
  await expect(page.getByRole('button', { name: 'Approved', exact: true })).toBeDisabled();
  await expect(send).toBeDisabled();

  // 2. Edit a fact (consistently: both amounts, so the "consistent" kind still follows from the facts).
  await page.getByLabel(/Charge amount/).fill('$129.88');
  await page.getByLabel(/Saved recurring amount/).fill('$129.88');
  await expect(payload).toContainText('"text":"$129.88"');
  await expect(page.getByText('The payload changed since approval. Approve it again before sending.')).toBeVisible();
  await expect(frozen).toHaveCount(0);
  await expect(send).toBeDisabled();

  // 3. Re-approve: a new digest for the new exact payload.
  await page.getByRole('button', { name: 'Approve again' }).click();
  await expect(frozen).toBeVisible();
  const digest2 = /[0-9a-f]{64}/.exec(await frozen.innerText())?.[0];
  expect(digest1).toMatch(/^[0-9a-f]{64}$/);
  expect(digest2).toMatch(/^[0-9a-f]{64}$/);
  expect(digest2).not.toBe(digest1);
  await expect(send).toBeDisabled(); // no generator configured: still nothing can be sent

  // 4. Restoring the original values restores the original digest only after approving again.
  await page.getByLabel(/Charge amount/).fill('$119.88');
  await page.getByLabel(/Saved recurring amount/).fill('$119.88');
  await expect(page.getByText('The payload changed since approval. Approve it again before sending.')).toBeVisible();
  await page.getByRole('button', { name: 'Approve again' }).click();
  await expect(frozen).toContainText(digest1 ?? 'missing');

  // 5. An invalid edit cannot be approved at all.
  await page.getByLabel(/Charge date/).fill('31 Feb 2027 (UTC)');
  await expect(page.getByText(/bad_format:charge_date/)).toBeVisible();
  await expect(page.getByText('Charge date: not in the expected format. Use a day like 20 Nov 2026 (UTC), or 2026-11-20.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve again' })).toBeDisabled();
  await expect(send).toBeDisabled();

  expect(cspErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
});
