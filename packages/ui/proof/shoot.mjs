// Dev-only: screenshots + axe + CSP-violation check of the preview build (serve the build dir on 127.0.0.1:8765 first).
// Usage: node packages/ui/proof/shoot.mjs <outDir>
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const reqRoot = createRequire(new URL("../../../package.json", import.meta.url));
const { AxeBuilder } = reqRoot('@axe-core/playwright');
(async () => {
  const out = process.argv[2];
  const browser = await chromium.launch();
  const report = [];
  for (const [kase, width, theme] of [['ambiguous', 320, 'light'], ['ambiguous', 480, 'dark'], ['mealkit', 400, 'light'], ['missing', 360, 'dark'], ['exit', 480, 'light']]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: theme, timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => { document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI)); });
    await page.goto(`http://127.0.0.1:8765/index.html?case=${kase}&theme=${theme}`);
    await page.waitForSelector('.sd-flow');
    // open every <details> so axe and the screenshot cover hidden content too
    await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const axe = await new AxeBuilder({ page }).analyze();
    const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
    const all = axe.violations.map((v) => `${v.id}:${v.impact}(${v.nodes.length})`);
    await page.screenshot({ path: `${out}/${kase}-${width}-${theme}.png`, fullPage: true });
    report.push({ kase, width, theme, horizontalOverflowPx: overflow, axeSerious: serious, axeAll: all, errors });
    await ctx.close();
  }
  // interaction: answer the clarification → engine re-runs → state changes
  const ctx = await browser.newContext({ viewport: { width: 400, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/index.html?case=ambiguous');
  const before = await page.locator('.sd-crash .sd-pill__word').textContent();
  await page.getByRole('button', { name: 'Cancelling counts when you request it' }).click();
  const after = await page.locator('.sd-crash .sd-pill__word').textContent();
  await page.getByLabel('Exact time (UTC)').fill('2026-12-03T12:00:01Z');
  await page.getByRole('button', { name: 'Set time' }).click();
  const lab = await page.locator('.sd-lab [aria-live]').textContent();
  report.push({ interaction: { before, afterAnswer: after, futureLabAfterCutoff: lab } });
  await browser.close();
  console.log(JSON.stringify(report, null, 1));
})();
