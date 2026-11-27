/**
 * WP1 F21/F23: user-approved pack file import in the REAL extension panel. Real Chromium, real
 * unpacked TEST build (strict extension CSP + Trusted Types + boot.ts guard), real content script,
 * real @sd/extract rules, real pure engine, the shared importer. Pack files: the studio export pinned
 * at evidence/WP1 (built from FAKE C1/C2 replies — fake adapter, not real inference — by the real
 * studio validator and pack builder), the synthetic fixture pack, and tampered copies.
 * The import adds no permission and makes no request: it is checked against the egress sink.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, readFileSync } from 'node:fs';
import { launch, teardown, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';
import { packDigest } from '../../packages/extract/src/pack/build';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const STUDIO_EXPORT = 'evidence/WP1/studio-export-fake-adapter.candidate.json';
const FIXTURE = 'apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function openStore(hash: string): Promise<Page> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#${hash}`);
  await store.waitForSelector('[data-sd-demo-controls]');
  return store;
}
async function checkAndConfirm(panel: Page, opts: { accessUntil?: string } = {}): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  if (opts.accessUntil) await panel.getByLabel('I need access until (UTC, optional)').fill(opts.accessUntil);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
}
async function pick(panel: Page, name: string, buffer: Buffer): Promise<void> {
  const summary = panel.locator('summary', { hasText: 'Policy pack: use a pack file (optional)' });
  if (!(await panel.getByLabel('Pack file (JSON, up to 256 KB)').isVisible())) await summary.click();
  await panel.getByLabel('Pack file (JSON, up to 256 KB)').setInputFiles({ name, mimeType: 'application/json', buffer });
}
const status = (panel: Page) => panel.getByTestId('pack-import-status');
function assertNoEgress(): void {
  const bad = e.sink.hits.filter((h) => h.bytes.toString('latin1').includes('SDCANARY') || h.bytes.toString('latin1').includes('Brightline') || h.bytes.toString('latin1').includes('pk_') || FORBIDDEN_HOST.test(hostOf(h)));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
}

test.describe('panel pack import (F21/F23)', () => {
  test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first');

  test('studio export (fake adapter, not real inference) → panel import: imported candidate for another merchant, so nothing from it is applied on the store; zero egress; axe clean', async () => {
    const T = Math.floor(Date.now() / 60_000) * 60_000;
    const store = await openStore(`s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
    const { panel, errors } = await openPanel();
    const fetchesBefore = e.fixtures.requests.length;
    await pick(panel, 'pk_fictional-fitness-plus-terms-v1-0.1.0.candidate.json', readFileSync(STUDIO_EXPORT));
    await expect(status(panel)).toContainText('Using imported pack (candidate, not reviewed): pk_fictional-fitness-plus-terms-v1 v0.1.0');
    await expect(status(panel)).toContainText('For merchantfictional-fitness-plus');
    await expect(status(panel)).toContainText('Keptin this panel’s memory only, until it closes');
    // Importing made no request of any kind (fixture server and egress sink).
    expect(e.fixtures.requests.length).toBe(fetchesBefore);
    await checkAndConfirm(panel);
    await expect(status(panel)).toContainText('Not used on this page: it is for a different merchant, plan or region.');
    await expect(panel.locator('.sd-crash .sd-pack-tests')).toHaveCount(0);
    await expect(panel.locator('.sd-provenance')).toContainText('No public pack');
    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);
    await panel.waitForTimeout(500);
    expect(errors).toEqual([]);
    assertNoEgress();
    await panel.close();
    await store.close();
  });

  test('fixture pack file → its tests run on the store as an imported candidate (downgraded from the bundled pack), never definite; Stop restores the bundled pack', async () => {
    const T = Math.floor(Date.now() / 60_000) * 60_000;
    const store = await openStore(`s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
    const { panel, errors } = await openPanel();
    await checkAndConfirm(panel, { accessUntil: utcMinute(T + 6 * 86_400_000) });
    const sec = panel.locator('.sd-crash .sd-pack-tests');
    await expect(sec.getByRole('heading', { name: 'Extra tests from a bundled test pack (not yet reviewed by the owner)' })).toBeVisible();
    await pick(panel, 'brightline.json', readFileSync(FIXTURE));
    await expect(status(panel)).toContainText('Using imported pack (candidate, not reviewed): pk_sd-fixture-shop-brightline v1.2.0');
    await expect(sec.getByRole('heading', { name: 'Extra tests from an imported pack (candidate only)' })).toBeVisible();
    await expect(sec).toContainText('No result from this pack is definite.');
    await expect(sec).not.toContainText('in every reading of this test');
    await expect(panel.locator('.sd-provenance')).toContainText('Imported');
    await panel.getByRole('button', { name: 'Stop using this pack' }).click();
    await expect(sec.getByRole('heading', { name: 'Extra tests from a bundled test pack (not yet reviewed by the owner)' })).toBeVisible();
    await panel.waitForTimeout(500);
    expect(errors).toEqual([]);
    assertNoEgress();
    await panel.close();
    await store.close();
  });

  test('UI negatives: tampered, oversize, forged review (re-signed) and not-JSON files', async () => {
    const { panel, errors } = await openPanel();
    const text = readFileSync(FIXTURE, 'utf8');
    await pick(panel, 'edited.json', Buffer.from(text.replace('within 72 hours', 'within 24 hours')));
    await expect(status(panel)).toContainText('Not used: edited.json failed the checks. Nothing changed.');
    await expect(status(panel)).toContainText('Codes: digest_mismatch');
    await pick(panel, 'big.json', Buffer.alloc(256 * 1024 + 1, 0x20));
    await expect(status(panel)).toContainText('the file is larger than 256 KB');
    await pick(panel, 'notes.json', Buffer.from('not a pack'));
    await expect(status(panel)).toContainText('the file is not a pack (not valid JSON text)');
    const raw = JSON.parse(text) as Record<string, unknown>;
    delete raw['digest'];
    raw['reviewState'] = 'reviewed';
    const signed = { ...raw, digest: await packDigest(raw as never) };
    await pick(panel, 'forged.json', Buffer.from(JSON.stringify(signed)));
    await expect(status(panel)).toContainText('Using imported pack (candidate, not reviewed)');
    await expect(status(panel)).toContainText('The file says it is “reviewed”. That is ignored');
    await panel.waitForTimeout(300);
    expect(errors).toEqual([]);
    assertNoEgress();
    await panel.close();
  });
});
