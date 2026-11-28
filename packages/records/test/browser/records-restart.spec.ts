/**
 * G4 / F33 real-browser proof: real Chrome (Playwright's Chromium, channel 'chromium'), the real
 * unpacked TEST extension build, real IndexedDB + WebCrypto under the production CSP.
 *
 * Flow: save a synthetic receipt → CLOSE the browser → RELAUNCH the persistent context with the
 * SAME user-data-dir → decrypt + verify → tamper / wrong key / AAD swap / truncation must be
 * rejected → plaintext canary scan of every IndexedDB value → crypto-erase.
 *
 * Requires the test build to include test-pages/records-harness.html (see docs/lanes/records-report.md).
 * Network: every hostname resolves to NOTFOUND, so the run is hermetic.
 */
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

type Api = Record<'save' | 'verify' | 'tamper' | 'scan' | 'cleanup', () => Promise<Record<string, unknown>>>;
declare global { var __sdRecords: Api; }

const EXT = resolve('apps/extension/dist/test');

async function launch(dir: string): Promise<{ ctx: BrowserContext; id: string }> {
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
  });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 10_000 });
  return { ctx, id: new URL(sw.url()).host };
}
/** Console errors / page errors on harness pages (Chrome logs CSP violations as console errors). */
const pageErrors: string[] = [];
async function harness(ctx: BrowserContext, id: string): Promise<Page> {
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`chrome-extension://${id}/test-pages/records-harness.html`);
  await page.waitForFunction(() => document.title === 'records-ready');
  return page;
}

test('records survive a real browser restart; tampering, wrong key, AAD swap and truncation are rejected', async () => {
  test.skip(!existsSync(join(EXT, 'test-pages/records-harness.html')), 'test build lacks records-harness (lead: add it to build.mjs test inputs)');
  expect(JSON.parse(readFileSync(join(EXT, 'build-info.json'), 'utf8')).variant).toBe('test');
  const dir = mkdtempSync(join(tmpdir(), 'sd-records-'));
  try {
    // Session 1: save.
    let { ctx, id } = await launch(dir);
    const firstId = id;
    let page = await harness(ctx, id);
    const saved = await page.evaluate(() => globalThis.__sdRecords.save());
    console.log('[records] save', JSON.stringify(saved));
    expect(saved).toMatchObject({
      phase: 'save', persistence: 'encrypted', appended: ['appended', 'appended'], simulatedEventIntoRealStore: 'simulated_rejected',
      key: { type: 'secret', extractable: false, algorithm: 'AES-GCM', length: 256, usages: ['decrypt', 'encrypt'] },
    });
    await ctx.close();

    // Session 2: relaunch with the same profile directory.
    ({ ctx, id } = await launch(dir));
    expect(id).toBe(firstId); // same unpacked extension → same origin → same IndexedDB
    page = await harness(ctx, id);
    const verified = await page.evaluate(() => globalThis.__sdRecords.verify());
    console.log('[records] verify-after-restart', JSON.stringify(verified));
    expect(verified).toMatchObject({ phase: 'verify', decryptOk: true, receiptMatchesExpected: true, eventsMatch: true, receiptDigest: saved.receiptDigest });
    expect(verified.flags).toEqual(['ACTIVE_OBSERVED', 'RENEWAL_OBSERVED']);

    const scan = await page.evaluate(() => globalThis.__sdRecords.scan());
    console.log('[records] scan', JSON.stringify(scan));
    expect(scan.sensitivityHits).toEqual(['heads.ct']); // the scan does see plaintext when present
    expect(scan.canaryHits).toEqual([]);
    expect(scan.values as number).toBeGreaterThan(20);

    const tampered = await page.evaluate(() => globalThis.__sdRecords.tamper());
    console.log('[records] tamper', JSON.stringify(tampered));
    expect(tampered).toEqual({
      phase: 'tamper', baseline: 'accepted', modifiedCiphertext: 'decrypt_failed', wrongKey: 'decrypt_failed', rightKeyDirect: 'accepted',
      aadSwap: 'decrypt_failed', truncatedChain: 'integrity', restored: 'accepted',
    });

    const cleaned = await page.evaluate(() => globalThis.__sdRecords.cleanup());
    console.log('[records] cleanup', JSON.stringify(cleaned));
    expect(cleaned).toEqual({ phase: 'cleanup', privateDbPresent: false });
    await ctx.close();

    // Session 3: after crypto-erase and restart, nothing is left to decrypt.
    ({ ctx, id } = await launch(dir));
    page = await harness(ctx, id);
    const after = await page.evaluate(() => globalThis.__sdRecords.verify());
    console.log('[records] verify-after-erase', JSON.stringify(after));
    expect(after).toEqual({ phase: 'verify', decryptOk: false, error: 'not_found' });
    await page.evaluate(() => globalThis.__sdRecords.cleanup());
    console.log('[records] browser', ctx.browser()?.version() ?? 'persistent-context', 'page errors:', pageErrors.length);
    await ctx.close();
    expect(pageErrors).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
