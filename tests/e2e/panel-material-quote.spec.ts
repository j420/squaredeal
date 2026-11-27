/**
 * F25 (triage 2026-11-27): clicking a MATERIAL result opens its exact quote, in the REAL extension
 * panel. Real Chromium, real unpacked TEST build (strict CSP + Trusted Types), real content script,
 * lane D's real built fictional store (scenario trial-annual-a). No fakes, synthetic content only.
 *
 * From the crash card's "What conflicts" line about the renewal charge (not from a quote list
 * elsewhere): "See the wording" reveals exactly the quote the engine used for that line, and its
 * "Show on page" selects exactly that text on the store, with zero DOM mutations or focus changes.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const RENEWAL = 'then $119.88/year';
const T = Math.floor(Date.now() / 60_000) * 60_000;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const STORE_PATH = `/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`;
const HORIZON = utcMinute(T + 395 * 86_400_000);
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
type Watch = { mutations: string[]; focus: string[] };
declare global { var __sdWatchMq: Watch | undefined; }

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

test('F25: the renewal conflict line → See the wording → Show on page selects exactly its quote on the store; zero DOM mutations/focus/egress', async () => {
  const sinkBefore = e.sink.hits.length;
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
  const store = await e.ctx.newPage();
  await store.setViewportSize({ width: 1000, height: 500 });
  await store.goto(`${SHOP}${STORE_PATH}`);
  await store.waitForSelector('[data-sd-demo-controls]');
  await store.evaluate(() => {
    const w: Watch = { mutations: [], focus: [] };
    globalThis.__sdWatchMq = w;
    const outsideDemo = (n: Node): boolean => { const el = n instanceof Element ? n : n.parentElement; return !el?.closest('[data-sd-demo-controls]'); };
    new MutationObserver((rs) => { for (const r of rs) if (outsideDemo(r.target)) w.mutations.push(`${r.type}:${r.attributeName ?? ''}:${(r.target as Element).nodeName}`); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    for (const t of ['focus', 'focusin', 'blur', 'focusout']) window.addEventListener(t, (ev) => { if (ev.target instanceof Element) w.focus.push(`${t}:${ev.target.nodeName}`); }, true);
  });

  const panel: Page = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(HORIZON);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  const crash = panel.locator('.sd-crash').first();
  await expect(crash.locator('.sd-card__head .sd-pill__word')).toHaveText('Conflicts');

  // The material line itself, under "What conflicts" in the crash card.
  const list = crash.locator('h4.sd-subhead', { hasText: /^What conflicts$/ }).locator('xpath=following-sibling::ul[1]');
  const line = list.locator(':scope > li', { hasText: /^A renewal charge of \$119\.88 falls on / });
  await expect(line).toHaveCount(1);
  await expect(line.locator('details.sd-wording')).not.toHaveAttribute('open', ''); // collapsed until the user asks
  const htmlBefore = await store.evaluate(() => document.body.outerHTML);
  await line.locator('summary', { hasText: 'See the wording' }).click();
  // Exactly the quotes the engine used for THIS charge (amount/period, trial, start), nothing else.
  const shown = await line.locator('.sd-quote blockquote').allTextContents();
  console.log(`[observation] wording behind the renewal line: ${JSON.stringify(shown)}`);
  expect(shown).toContain(`“${RENEWAL}”`);
  expect(shown.every((q) => /119\.88|trial/i.test(q))).toBe(true);
  expect(shown.some((q) => /due today|\$0\.00/.test(q))).toBe(false); // the budget line's other charge is not cited here
  const fig = line.locator('.sd-quote').filter({ has: panel.locator('blockquote', { hasText: `“${RENEWAL}”` }) });
  await expect(fig).toHaveCount(1);
  await fig.getByRole('button', { name: 'Show on page' }).click();
  await expect(panel.getByTestId('show-on-page-status')).toHaveText('Selected on the page.');
  expect(await store.evaluate(() => document.getSelection()?.toString() ?? '')).toBe(RENEWAL);
  await panel.waitForTimeout(1000);
  await expect(panel.getByText('Page changed — check again')).toHaveCount(0);

  const w = await store.evaluate(() => globalThis.__sdWatchMq ?? { mutations: ['watch missing'], focus: [] });
  expect(w.mutations).toEqual([]);
  expect(w.focus).toEqual([]);
  expect(await store.evaluate(() => document.body.outerHTML)).toBe(htmlBefore);

  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);
  const leaks = e.sink.hits.slice(sinkBefore).map((h) => ({ host: hostOf(h), first: h.first, text: h.bytes.toString('latin1') }))
    .filter((h) => FORBIDDEN_HOST.test(h.host) || h.text.includes('119.88') || h.text.includes('Fictional'));
  expect(leaks.map((h) => `${h.host} ${h.first}`)).toEqual([]);
  expect(errors).toEqual([]);
  await panel.close();
});
