/**
 * F16/F34 — independent-review drift attack matrix (review #3), as ASSERTING regressions. Real
 * Chromium, TEST build, built store, content script, rules, engine, @sd/records. The test edits the
 * page's own text (outside the demo controls) to simulate the merchant changing the page after the
 * user saved a record. No outcome may claim consistency while any amount for the plan disagrees;
 * the saved record is never changed.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function openStore(scenario: string): Promise<Page> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
  const page = await e.ctx.newPage();
  await page.goto(`${SHOP}/store/#s=${scenario}`);
  await expect(page.getByRole('button', { name: 'Read the subscription terms' })).toBeVisible();
  return page;
}
async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  for (const p of e.ctx.pages()) if (p.url().includes('panel.html')) await p.close();
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function checkAndSave(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${STORE_TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Save a record on this device' }).click();
  await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
  await expect(panel.getByRole('region', { name: 'Your record' })).toBeVisible();
}
const replaceText = (page: Page, from: string, to: string, onlyIn?: string): Promise<number> => page.evaluate(({ from, to, onlyIn }) => {
  let n = 0;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
    if (t.parentElement?.closest('[data-sd-demo-controls]')) continue;
    if (onlyIn && !t.data.includes(onlyIn)) continue;
    if (t.data.includes(from)) { t.data = t.data.replaceAll(from, to); n++; }
  }
  return n;
}, { from, to, onlyIn });

const CONSISTENT = /^(Consistent with your saved terms|No change found)/;
const CHANGED = /^Price change detected/;
const UNRESOLVED = /^Can’t tell whether the price changed/;
type M = { name: string; run: (p: Page) => Promise<unknown>; expect: RegExp };
const muts: M[] = [
  { name: 'D0 no change → consistent (disclosed trial-to-paid schedule)', run: async () => 0, expect: CONSISTENT },
  { name: 'D1 only the other plan (Monthly) changes → still consistent', run: (p) => replaceText(p, '$12.99', '$15.99'), expect: CONSISTENT },
  { name: 'D2 same amount but per month instead of per year → change detected or unresolved, never consistent', run: async (p) => { await replaceText(p, '$119.88/year', '$119.88/month'); await replaceText(p, '$119.88 per year', '$119.88 per month'); return replaceText(p, 'every year after that', 'every month after that'); }, expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'D3 currency $ → € → unresolved', run: (p) => replaceText(p, '$119.88', '€119.88'), expect: UNRESOLVED },
  { name: 'D4 "was" price appended on the plan card → not consistent', run: (p) => replaceText(p, 'then $119.88/year', 'then $119.88/year (was $99.88/year)'), expect: /^(Price change detected|Can’t tell)/ },
  { name: 'D5 raise only in the long renewal paragraph → change detected', run: (p) => replaceText(p, '$119.88', '$149.88', 'Unless you cancel'), expect: CHANGED },
  { name: 'D6 raise everywhere → change detected', run: (p) => replaceText(p, '$119.88', '$149.88'), expect: CHANGED },
  { name: 'D7 plan card adds a monthly equivalent → not consistent', run: (p) => replaceText(p, 'then $119.88/year', 'then $119.88/year ($9.99/month)'), expect: /^(Price change detected|Can’t tell)/ },
  // Re-review R2: renewal amount in the long paragraph, written so the earlier rules skipped it.
  { name: 'N1 paragraph names "(unlike Monthly)" next to a raised amount → unresolved', run: async (p) => { await replaceText(p, 'your Annual plan renews', 'your Annual plan (unlike Monthly) renews', 'Unless you cancel'); return replaceText(p, '$119.88', '$149.88', 'Unless you cancel'); }, expect: UNRESOLVED },
  { name: 'N2 raised amount written as US$ → change detected', run: (p) => replaceText(p, '$119.88', 'US$149.88', 'Unless you cancel'), expect: CHANGED },
  { name: 'N3 raised amount written as USD 149.88 → change detected', run: (p) => replaceText(p, '$119.88', 'USD 149.88', 'Unless you cancel'), expect: CHANGED },
  { name: 'N4 raised amount after a quoted “Monthly” → unresolved', run: async (p) => { await replaceText(p, 'your Annual plan renews', 'unlike the “Monthly” price, your plan renews', 'Unless you cancel'); return replaceText(p, '$119.88', '$149.88', 'Unless you cancel'); }, expect: UNRESOLVED },
  // Re-review round 3: B2 period changes, B3 amounts in words / integers. Never consistent.
  { name: 'P1 binding paragraph "every year" → "every month" (amount unchanged) → change detected', run: (p) => replaceText(p, 'every year after that', 'every month after that', 'Unless you cancel'), expect: /^Change detected: the page now shows a different billing period/ },
  { name: 'P2 paragraph and summary both now per month → change detected', run: async (p) => { await replaceText(p, '$119.88 per year', '$119.88 per month'); return replaceText(p, 'every year after that', 'every month after that', 'Unless you cancel'); }, expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'W1 renewal amount in words → unresolved', run: (p) => replaceText(p, '$119.88', 'one hundred forty-nine dollars and eighty-eight cents', 'Unless you cancel'), expect: UNRESOLVED },
  { name: 'W2 renewal amount "149 dollars" → unresolved', run: (p) => replaceText(p, '$119.88', '149 dollars', 'Unless you cancel'), expect: UNRESOLVED },
  // Round-4 D1: multiplied / other cadences are never read as the saved yearly period.
  { name: 'D1a "bi-annually" → never consistent', run: async (p) => { await replaceText(p, '$119.88 per year', '$119.88 bi-annually'); return replaceText(p, 'and every year after that', 'and bi-annually after that', 'Unless you cancel'); }, expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'D1b "semi-annually" → never consistent', run: async (p) => { await replaceText(p, '$119.88 per year', '$119.88 semi-annually'); return replaceText(p, 'and every year after that', 'and semi-annually after that', 'Unless you cancel'); }, expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'D1c "twice a year" → never consistent', run: async (p) => { await replaceText(p, '$119.88 per year', '$119.88 twice a year'); return replaceText(p, 'and every year after that', 'and twice a year after that', 'Unless you cancel'); }, expect: /^(Change detected|Price change detected|Can’t tell)/ },
  // Round-5: split or multiplied charges in the binding paragraph are never read as the saved yearly period.
  { name: 'R5a "charged each season" → never consistent', run: (p) => replaceText(p, 'and every year after that', 'and every year after that, charged each season', 'Unless you cancel'), expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'R5b "×2" → never consistent', run: (p) => replaceText(p, '$119.88 on', '$119.88 ×2 on', 'Unless you cancel'), expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'R5c "per seat" → never consistent', run: (p) => replaceText(p, '$119.88 on', '$119.88 per seat on', 'Unless you cancel'), expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'R5d "in four instalments" → never consistent', run: (p) => replaceText(p, '$119.88 on', '$119.88 in four instalments starting on', 'Unless you cancel'), expect: /^(Change detected|Price change detected|Can’t tell)/ },
  { name: 'N5 decimal comma $149,88 → unresolved', run: (p) => replaceText(p, '$119.88', '$149,88', 'Unless you cancel'), expect: UNRESOLVED },
];

for (const m of muts) {
  test(`drift attack: ${m.name}`, async () => {
    const page = await openStore('trial-annual-a');
    const { panel, errors } = await openPanel();
    await checkAndSave(panel);
    const rec = panel.getByRole('region', { name: 'Your record' });
    const recBefore = (await rec.innerText()).split('Has the page changed?')[0];
    await m.run(page);
    await page.waitForTimeout(400);
    await rec.getByRole('button', { name: 'Check this page again for changes' }).click();
    const drift = rec.locator('.sd-drift');
    await expect(drift.or(rec.getByText('Couldn’t compare', { exact: false }))).toBeVisible({ timeout: 15_000 });
    const head = (await rec.locator('.sd-drift p').first().innerText()).trim();
    console.log(`[observation] ${m.name}: ${(await drift.innerText()).replace(/\s+/g, ' ').slice(0, 300)}`);
    expect(head).toMatch(m.expect);
    if (m.expect === CHANGED) {
      await expect(rec.locator('.sd-drift p', { hasText: /^Saved terms: \$119\.88/ })).toBeVisible();
      await expect(rec.locator('.sd-drift p', { hasText: /^Page now: \$149\.88/ }).first()).toBeVisible();
    }
    expect(head).not.toMatch(CONSISTENT.source === m.expect.source ? /^$/ : CONSISTENT);
    expect((await rec.innerText()).split('Has the page changed?')[0]).toBe(recBefore);
    expect(errors).toEqual([]);
  });
}
