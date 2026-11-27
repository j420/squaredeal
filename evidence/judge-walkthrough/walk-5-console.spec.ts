/** Console errors on studio and /hybrid/ without axe injected (separates page errors from the axe script). */
import { test } from '@playwright/test';
import { startStoreServer } from '../../tests/e2e/store-server';
import { note } from './_walk';

test('console errors without axe', async ({ page }) => {
  const srv = await startStoreServer();
  for (const path of ['/studio/', '/hybrid/', '/preview/', '/store/']) {
    const errors: string[] = [];
    const onC = (m: { type: () => string; text: () => string }) => { if (m.type() === 'error') errors.push(m.text()); };
    page.on('console', onC);
    await page.goto(`${srv.origin}${path}`);
    await page.waitForTimeout(800);
    note('console', path, errors);
    page.off('console', onC);
  }
  await srv.close();
});
