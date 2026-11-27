/**
 * Judge walkthrough, Part 1 (web preview) + Part 2 (store alone), exactly as docs/judge-instructions.md
 * words it. Served from the built apps/web/dist with the repo's strict-CSP test server.
 */
import { test, type Page } from '@playwright/test';
import { startStoreServer, type StaticServer } from '../../tests/e2e/store-server';
import { axe, note, shot, squash, step } from './_walk';

test.use({ deviceScaleFactor: 2 });
const T = '2026-11-26T12:00Z';
let srv: StaticServer;
test.beforeAll(async () => { srv = await startStoreServer(); });
test.afterAll(async () => { await srv.close(); });

const P = (page: Page) => page.locator('#sd-preview-panel');
async function checkPage(page: Page): Promise<string> {
  await P(page).getByRole('button', { name: 'Check this page' }).click();
  await P(page).getByText(/^Read: /).first().waitFor({ timeout: 15_000 });
  return squash(await P(page).getByText(/^Read: /).first().innerText());
}
async function confirm(page: Page): Promise<void> {
  const p = P(page);
  await p.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await p.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await p.getByRole('button', { name: 'Review requirements' }).click();
  await p.getByRole('button', { name: 'Confirm requirements' }).click();
  await p.locator('.sd-crash').first().waitFor({ timeout: 15_000 });
}
const pill = async (page: Page, sel: string) => squash(await P(page).locator(sel).first().locator('.sd-card__head .sd-pill__word').first().innerText().catch(() => '(none)'));
const head = async (page: Page, sel: string) => squash(await P(page).locator(sel).first().locator('.sd-headline').first().innerText().catch(() => '(none)'));

test('Part 1: core story (annual trial A)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const S = 'P1';
  await page.goto(`${srv.origin}/preview/#s=trial-annual-a&t=${T}&m=none`);
  await step(S, '0-banner', async () => ({
    banner: squash(await P(page).getByTestId('preview-banner').innerText()),
    panelHeading: squash(await P(page).getByRole('heading').first().innerText()),
    storeLeftPanelRight: await (async () => { const a = await page.locator('#pv-store-root').boundingBox(); const b = await P(page).boundingBox(); return !!(a && b && b.x >= a.x + a.width - 1); })(),
  }));
  await axe(page, 'preview-initial');
  await step(S, '1-2-check', async () => ({
    read: await checkPage(page),
    provenance: squash(await P(page).locator('.sd-provenance').innerText()),
  }));
  await step(S, '3-confirm', async () => { await confirm(page); return { ok: true }; });
  await step(S, '4-crash', async () => ({
    pill: await pill(page, '.sd-crash'), headline: await head(page, '.sd-crash'),
    conflicts: squash(await P(page).locator('.sd-crash').first().getByText(/renewal charge of/).first().innerText()),
  }));
  await shot(page, 'p1-04-preview-crash-test-trial-a', { locator: P(page).locator('.sd-crash').first() });
  await shot(page, 'p1-04b-preview-overview-1280', { fullPage: false });
  await axe(page, 'preview-after-confirm');

  // Step 5: Show on page.
  await step(S, '5-show-on-page', async () => {
    const btn = P(page).getByRole('button', { name: 'Show on page' }).first();
    const quote = squash(await P(page).locator('.sd-quote').first().innerText());
    await btn.click();
    await page.waitForTimeout(600);
    const hl = await page.evaluate(() => {
      const h = (CSS as unknown as { highlights?: Map<string, { size: number }> }).highlights;
      return h ? [...h.entries()].map(([k, v]) => `${k}:${(v as unknown as { size: number }).size}`) : 'no CSS.highlights';
    });
    const status = squash(await P(page).locator('.sd-quote').first().innerText());
    return { quote: quote.slice(0, 120), highlights: hl, quoteBlockAfter: status.slice(0, 200) };
  });
  await shot(page, 'p1-05-preview-show-on-page');

  // Step 6: FutureLab.
  const lab = P(page).locator('.sd-lab');
  const labTotal = async () => squash(await lab.locator('.sd-live .sd-lab__totals dd').first().innerText());
  const setExact = async (v: string) => { const f = lab.getByLabel('Exact time (UTC)'); await f.fill(v); await f.press('Enter'); await page.waitForTimeout(300); };
  await step(S, '6-futurelab-before-cutoff', async () => { await setExact('2026-11-28T12:00:00Z'); return { total: await labTotal() }; });
  await step(S, '6-futurelab-in-window', async () => { await setExact('2026-11-30T12:00:01Z'); return { total: await labTotal() }; });
  await step(S, '6-futurelab-after-renewal', async () => { await setExact('2026-12-03T12:00:01Z'); return { total: await labTotal() }; });
  await step(S, '6-futurelab-hour-button', async () => { await lab.getByRole('button', { name: '1 h later' }).click(); await page.waitForTimeout(300); return { time: await lab.locator('.sd-text-equivalent time').first().getAttribute('datetime'), total: await labTotal() }; });
  await step(S, '6-futurelab-day-button', async () => { await lab.getByRole('button', { name: '1 day earlier' }).click(); await page.waitForTimeout(300); return { time: await lab.locator('.sd-text-equivalent time').first().getAttribute('datetime'), total: await labTotal() }; });
  await shot(page, 'p1-06-preview-futurelab', { locator: lab });
  await step(S, '6-futurelab-outside-horizon', async () => { await setExact('2028-06-01T00:00:00Z'); return { alert: squash(await lab.getByRole('alert').innerText()) }; });
  await step(S, '6-futurelab-unparseable', async () => { await setExact('next tuesday'); return { alert: squash(await lab.getByRole('alert').innerText().catch(() => '(no alert)')) }; });
  await step(S, 'exit-plan-A', async () => ({ pill: await pill(page, '.sd-exit'), headline: await head(page, '.sd-exit') }));
  await shot(page, 'p1-06b-preview-exit-plan-trial-a', { locator: P(page).locator('.sd-exit').first() });

  // Plain-language view (after step 3).
  await step(S, 'plain-language', async () => {
    await P(page).locator('summary', { hasText: 'Plain-language view of the terms' }).first().click();
    const d = P(page).locator('details', { has: page.locator('summary', { hasText: 'Plain-language view of the terms' }) }).first();
    return { text: squash(await d.innerText()).slice(0, 1200) };
  });
  await shot(page, 'p1-plain-language-view', { locator: P(page).locator('details', { has: page.locator('summary', { hasText: 'Plain-language view of the terms' }) }).first() });

  // Pack rows "not from this page".
  await step(S, 'pack-rows', async () => ({ packSection: squash(await P(page).locator('.sd-pack-tests').first().innerText()).slice(0, 600), labels: await P(page).getByText(/not from this page/).count() }));
  await P(page).locator('.sd-pack-tests').first().scrollIntoViewIfNeeded();
  await shot(page, 'p1-pack-rows-not-from-this-page', { locator: P(page).locator('.sd-pack-tests').first() });

  // Step 8: mutation lab presets on version A (recorded, not asserted).
  for (const preset of ['paraphrase', 'effective-time', 'access-clause', 'remove-price', 'change-total']) {
    await step(S, `8-preset-${preset}`, async () => {
      const before = { crash: await pill(page, '.sd-crash'), exit: await pill(page, '.sd-exit') };
      await page.locator(`#mut-${preset}`).check();
      await P(page).getByText('Page changed — check again').first().waitFor({ timeout: 5000 });
      const showOnPageButtons = await P(page).getByRole('button', { name: 'Show on page' }).count();
      const stale = await P(page).getByText('Page changed — check again').count();
      if (preset === 'effective-time') await shot(page, 'p1-08-preview-page-changed-stale');
      await checkPage(page);
      // Requirements remain confirmed? record what is needed.
      const needConfirm = await P(page).getByRole('button', { name: 'Confirm requirements' }).count();
      if (await P(page).locator('.sd-crash').count() === 0) await confirm(page);
      const after = { crash: await pill(page, '.sd-crash'), crashHead: await head(page, '.sd-crash'), exit: await pill(page, '.sd-exit') };
      await page.locator('#mut-none').check().catch(() => undefined);
      return { before, staleMarkers: stale, showOnPageButtonsWhileStale: showOnPageButtons, needConfirmAgain: needConfirm, after };
    });
  }
  // Step 9: reset.
  await step(S, '9-reset', async () => {
    await page.getByRole('button', { name: 'Reset this scenario and the demo clock' }).click();
    await page.waitForTimeout(500);
    return { pageChanged: await P(page).getByText('Page changed — check again').count(), hash: new URL(page.url()).hash };
  });
  note(S, 'console-errors', errors);
});

test('Part 1 step 7: versions C and D via the Checkout scenario select', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const S = 'P1';
  await page.goto(`${srv.origin}/preview/#s=trial-annual-a&t=${T}&m=none`);
  await checkPage(page); await confirm(page);
  await step(S, '7-version-C', async () => {
    await page.locator('#scenario').selectOption('trial-annual-c');
    await page.waitForTimeout(400);
    const staleShown = await P(page).getByText('Page changed — check again').count();
    await checkPage(page);
    const needConfirm = await P(page).locator('.sd-crash').count() === 0;
    if (needConfirm) await confirm(page);
    return { staleShown, needConfirmAgain: needConfirm, exit: await pill(page, '.sd-exit'), exitHead: await head(page, '.sd-exit'), crash: await pill(page, '.sd-crash') };
  });
  await shot(page, 'p1-07-preview-exit-plan-depends-trial-c', { locator: P(page).locator('.sd-exit').first() });
  await step(S, '7-version-D', async () => {
    await page.locator('#scenario').selectOption('trial-annual-d');
    await page.waitForTimeout(400);
    await checkPage(page);
    if (await P(page).locator('.sd-crash').count() === 0) await confirm(page);
    const clar = squash(await P(page).locator('.sd-clarify').first().innerText().catch(() => '(no .sd-clarify)'));
    const panelText = await P(page).innerText();
    return { crash: await pill(page, '.sd-crash'), crashHead: await head(page, '.sd-crash'), fillTheGap: clar.slice(0, 500), mentions$0Renewal: /renewal charge of \$0|renews automatically at \$0/i.test(panelText) };
  });
  await shot(page, 'p1-07b-preview-trial-d-fill-the-gap', { locator: P(page).locator('.sd-clarify').first() });
});

test('Part 1: Consent Replay (trial A and meal box A)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const S = 'P1-F14';
  for (const s of ['trial-annual-a', 'mealkit-intro-a']) {
    await page.goto(`${srv.origin}/preview/#s=${s}&t=${T}&m=none`);
    await page.reload();
    await checkPage(page); await confirm(page);
    const replay = P(page).locator('.sd-replay');
    await step(S, `${s}-open`, async () => {
      await P(page).locator('summary', { hasText: 'Choose for yourself, with nothing preselected' }).click();
      const radios = replay.getByRole('radio'); const boxes = replay.getByRole('checkbox');
      const checked = (await radios.evaluateAll((r) => r.filter((x) => (x as HTMLInputElement).checked).length)) + (await boxes.evaluateAll((r) => r.filter((x) => (x as HTMLInputElement).checked).length));
      return { radios: await radios.count(), boxes: await boxes.count(), anyChecked: checked, text: squash(await replay.innerText()).slice(0, 700) };
    });
    if (s === 'mealkit-intro-a') await shot(page, 'p1-f14-preview-consent-replay-open', { locator: replay });
    await step(S, `${s}-confirm`, async () => {
      const storeBefore = await page.locator('#pv-store-root').innerText();
      await replay.getByRole('radio').last().check();
      if (await replay.getByRole('checkbox').count()) await replay.getByRole('checkbox').first().check();
      await replay.getByRole('button', { name: 'Confirm my choice' }).click();
      await page.waitForTimeout(300);
      const storeAfter = await page.locator('#pv-store-root').innerText();
      return { result: squash(await replay.innerText()).slice(0, 700), storeUnchanged: storeBefore === storeAfter, hasScore: /score/i.test(await replay.innerText()) };
    });
    if (s === 'mealkit-intro-a') await shot(page, 'p1-f14-preview-consent-replay-result', { locator: replay });
    await step(S, `${s}-skip`, async () => {
      if (await replay.getByRole('button', { name: 'Choose again' }).count()) await replay.getByRole('button', { name: 'Choose again' }).click();
      await replay.getByRole('button', { name: 'Skip this' }).click();
      return { status: squash(await replay.getByRole('status').innerText().catch(() => '(no status)')) };
    });
  }
});

test('Part 1: Promise Tests (stream B and C)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const S = 'P1-F03';
  for (const s of ['stream-monthly-b', 'stream-monthly-c', 'stream-monthly-a']) {
    await page.goto(`${srv.origin}/preview/#s=${s}&t=${T}&m=none`);
    await page.reload();
    await checkPage(page); await confirm(page);
    await step(S, s, async () => {
      const card = P(page).locator('.sd-promises');
      const heading = squash(await card.getByRole('heading').first().innerText());
      const verdicts = (await card.locator('.sd-promise-case').allInnerTexts()).map((t) => squash(t).slice(0, 260));
      return { heading, verdicts };
    });
    if (s === 'stream-monthly-c') await shot(page, 'p1-f03-preview-promise-tests-stream-c', { locator: P(page).locator('.sd-promises') });
  }
});

test('Part 1: narrow screen (390px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${srv.origin}/preview/#s=trial-annual-a&t=${T}&m=none`);
  await step('P1-narrow', 'go-to-panel', async () => {
    const b = page.getByRole('button', { name: 'Go to the Square Deal panel' });
    const n = await b.count();
    if (n) await b.click();
    await page.waitForTimeout(400);
    const pb = await P(page).boundingBox();
    const sw = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: innerWidth }));
    return { buttonFound: n, panelTop: pb?.y, ...sw };
  });
  await checkPage(page); await confirm(page);
  await step('P1-narrow', 'overflow-after-confirm', async () => page.evaluate(() => {
    const over = [...document.querySelectorAll('#sd-preview-panel *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map((el) => `${el.tagName.toLowerCase()}.${(el as HTMLElement).className}`);
    return { scrollW: document.documentElement.scrollWidth, innerW: innerWidth, overflowing: over };
  }));
  await P(page).locator('.sd-crash').first().scrollIntoViewIfNeeded();
  await shot(page, 'p1-narrow-390-crash-test');
});

test('Part 2: the store alone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const S = 'P2';
  await page.goto(`${srv.origin}/store/#s=trial-annual-a&t=${T}&m=none`);
  await shot(page, 'p2-store-checkout-trial-a', { fullPage: true });
  await axe(page, 'store-checkout');
  await step(S, 'scenarios', async () => ({ count: await page.locator('#scenario option').count(), labels: await page.locator('#scenario option').allInnerTexts() }));
  await step(S, 'start-free-trial', async () => {
    const b = page.getByRole('button', { name: /Start free trial/ });
    await b.click(); await page.waitForTimeout(300);
    return { notice: squash(await page.getByRole('status').allInnerTexts().then((x) => x.join(' | '))).slice(0, 300), url: page.url() };
  });
  await step(S, 'open-account-button', async () => {
    const b = page.getByRole('button', { name: 'Open the fictional account page (cancellation flow)' });
    const n = await b.count(); if (n) await b.click(); await page.waitForTimeout(300);
    return { found: n, h1: squash(await page.locator('h1').first().innerText()), hash: new URL(page.url()).hash };
  });
  await page.goto(`${srv.origin}/store/#v=account&c=c1&t=${T}`);
  await page.reload();
  const flow: unknown[] = [];
  await step(S, 'account-flow', async () => {
    flow.push({ h1: squash(await page.locator('h1').innerText()) });
    for (const label of ['Cancel plan', 'Continue to cancel', 'Confirm cancellation']) {
      const b = page.getByRole('button', { name: label });
      const n = await b.count(); if (n) await b.first().click(); await page.waitForTimeout(250);
      flow.push({ clicked: label, found: n, h1: squash(await page.locator('h1').innerText()) });
    }
    return flow;
  });
  await shot(page, 'p2-store-account-flow-screen');
  await axe(page, 'store-account');
  await step(S, 'back-to-checkout', async () => {
    const b = page.getByRole('button', { name: 'Back to the fictional checkout' });
    const n = await b.count(); if (n) await b.click(); await page.waitForTimeout(250);
    return { found: n, h1: squash(await page.locator('h1').first().innerText()) };
  });
});
