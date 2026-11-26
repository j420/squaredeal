/**
 * Capture on lane D's REAL built fictional store (apps/web/dist/store, built by `pnpm build`), served
 * on the fixture shop origin, which the TEST content build names as a demo-store origin. Guards the
 * demo against the fail-closed visibility rules over-flagging real checkout text.
 */
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { CaptureResultSchema } from '@sd/domain';
import { launch, teardown, openFixture, capture, type Env } from '../fixtures/pages/_support/env.js';

let e: Env;
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  e = await launch();
});
test.afterAll(async () => { await teardown(e); });

for (const viewport of [{ width: 1280, height: 800 }, { width: 600, height: 900 }]) {
  test(`store checkout at ${viewport.width}px: visible text, plan prices attributed to their radios, demo UI excluded`, async () => {
    const { page, tabId } = await openFixture(e, 'store/');
    await page.setViewportSize(viewport);
    await page.waitForSelector('[data-sd-demo-controls]');
    const demoPhrases = await page.evaluate(() => {
      const root = document.querySelector('[data-sd-demo-controls]');
      return (root?.textContent ?? '').split(/\n+/).map((s) => s.trim()).filter((s) => s.length >= 12);
    });
    const r = await capture(e, tabId);
    expect(CaptureResultSchema.safeParse(r).success).toBe(true);
    // Demo harness UI is never captured on the demo-store origin.
    expect(demoPhrases.length).toBeGreaterThan(0);
    for (const p of demoPhrases) expect(r.snippets.some((s) => s.text.includes(p)), `demo text leaked: ${p}`).toBe(false);
    // Real checkout text is visible; the only suspicious snippet is the screen-reader-only legend.
    expect(r.snippets.filter((s) => s.visibility === 'suspicious').map((s) => s.text)).toEqual(['Plan']);
    expect(r.coverage.shadowRootsSkipped).toBe(0);
    expect(r.coverage.truncated).toBe(false);
    // Every plan-price snippet in the plan cards belongs to exactly the radio of its card.
    const radios = r.controls.filter((c) => c.kind === 'radio');
    expect(radios.length).toBeGreaterThanOrEqual(2);
    for (const radio of radios) {
      const label = r.snippets.find((s) => s.evidenceId === radio.labelEvidenceId);
      expect(label?.controlId, `label of ${label?.text}`).toBe(radio.controlId);
      const priced = r.snippets.filter((s) => s.controlId === radio.controlId && /\$\d/.test(s.text));
      expect(priced.length, `price for ${label?.text}`).toBeGreaterThanOrEqual(1);
    }
    // Order-summary text (outside any one-control container) is not attributed.
    const summary = r.snippets.find((s) => s.text === 'Order summary');
    expect(summary?.controlId).toBeUndefined();
  });
}
