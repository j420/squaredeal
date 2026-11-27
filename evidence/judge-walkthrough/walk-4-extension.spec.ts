/**
 * Judge walkthrough, Part 4 (extension TEST build, unpacked, real Chromium). Uses the repo's own
 * fixture env (tests/fixtures/pages/_support/env.ts): the built store is served on the fictional
 * origin http://shop.sd-fixture.test, every other host maps to a local sink, and the panel is opened
 * as a tab (Playwright cannot open the side panel). Panel viewport 400 px wide (side-panel width).
 */
import { test, chromium, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSink } from '../../tests/security/sink.js';
import { teardown, openFixture as openFixture0, startFixtureServer, prepareExtension, resolverArgs, SHOP, type Env } from '../../tests/fixtures/pages/_support/env.js';
import { axe, note, shot, squash, step } from './_walk';

const T = '2026-11-26T12:00Z';
const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
let e: Env;
/** Same as env.ts launch(), plus deviceScaleFactor 2 and a 400 px default viewport (side-panel width). */
async function launch(): Promise<Env> {
  const sink = await startSink();
  const fixtures = await startFixtureServer();
  const ext = prepareExtension();
  const profile = mkdtempSync(join(tmpdir(), 'sd-judge-profile-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, deviceScaleFactor: 2, viewport: { width: 400, height: 900 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...resolverArgs(fixtures.port, sink.port)],
  });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 10_000 });
  const id = new URL(sw.url()).host;
  const harness = await ctx.newPage();
  await harness.goto(`chrome-extension://${id}/test-pages/capture/capture-harness.html`);
  await harness.waitForFunction(() => document.title === 'capture-harness-ready');
  return { ctx, sw, id, fixtures, sink, profile, ext, harness };
}
/** Store/fixture tabs at desktop width; the panel tab stays at 400 px. */
async function openFixture(env: Env, path: string): Promise<{ page: Page; tabId: number }> {
  const r = await openFixture0(env, path);
  await r.page.setViewportSize({ width: 1280, height: 900 });
  return r;
}
test.beforeAll(async () => { e = await launch(); e.ctx.setDefaultTimeout(8_000); });
test.afterAll(async () => { note('ext', 'sink-hits', e.sink.hits.length); await teardown(e); });

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const ctx = e.ctx;
  const panel = await ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await panel.getByRole('heading', { level: 1, name: 'Square Deal' }).waitFor();
  return { panel, errors };
}
async function pick(panel: Page, tabId: number): Promise<string> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  const option = select.locator(`option[value="${tabId}"]`);
  for (let i = 0; i < 30 && (await option.count()) === 0; i++) { await panel.getByRole('button', { name: 'Refresh tab list' }).click(); await panel.waitForTimeout(100); }
  await select.selectOption(String(tabId));
  return squash(await option.innerText());
}
async function check(panel: Page): Promise<string> {
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await panel.getByText(/^Read: /).first().waitFor({ timeout: 15_000 });
  return squash(await panel.getByText(/^Read: /).first().innerText());
}
async function confirm(panel: Page, accessUntil?: string): Promise<void> {
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  if (accessUntil) await panel.getByLabel('I need access until (UTC, optional)').fill(accessUntil);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await panel.locator('.sd-crash').first().waitFor({ timeout: 15_000 });
}
const pill = async (p: Page, sel: string) => squash(await p.locator(sel).first().locator('.sd-card__head .sd-pill__word').first().innerText().catch(() => '(none)'));
const head = async (p: Page, sel: string) => squash(await p.locator(sel).first().locator('.sd-headline').first().innerText().catch(() => '(none)'));
const sectionByHeading = (p: Page, name: string | RegExp) => p.locator('section, details, article, div.sd-card').filter({ has: p.getByRole('heading', { name }) }).last();

test('4c core story on the store (fixture origin), steps 1–7, plus panel cards', async () => {
  const S = '4c';
  const { page: store, tabId } = await openFixture(e, `store/#s=trial-annual-a&t=${T}&m=none`);
  const { panel, errors } = await openPanel();
  await step(S, '0-initial-panel', async () => ({ text: squash(await panel.locator('body').innerText()).slice(0, 1500) }));
  await shot(panel, 'p4-00-panel-initial-400');
  await axe(panel, 'panel-initial');
  await step(S, '2-tab-to-check', async () => ({ option: await pick(panel, tabId) }));
  await step(S, '3-on-device-ai-offer', async () => ({
    setUp: await panel.getByRole('button', { name: /Set up on-device AI/ }).count(),
    modelLines: (await panel.getByText(/on-device|Gemini Nano|can’t run|cannot run/i).allInnerTexts()).map(squash).slice(0, 6),
  }));
  await step(S, '4-check', async () => ({ read: await check(panel), provenance: squash(await panel.locator('.sd-provenance').innerText()) }));
  await step(S, '5-confirm', async () => { await confirm(panel); return { ok: true }; });
  await step(S, '6-crash', async () => ({ crash: await pill(panel, '.sd-crash'), crashHead: await head(panel, '.sd-crash'), exit: await pill(panel, '.sd-exit'), exitHead: await head(panel, '.sd-exit'), futureLab: await panel.locator('.sd-lab').count() }));
  await shot(panel, 'p4-06-panel-crash-test-trial-a', { locator: panel.locator('.sd-crash').first() });
  await step(S, '6-futurelab', async () => {
    const lab = panel.locator('.sd-lab'); const f = lab.getByLabel('Exact time (UTC)');
    const out: Record<string, string> = {};
    for (const v of ['2026-11-28T12:00:00Z', '2026-11-30T12:00:01Z', '2026-12-03T12:00:01Z']) { await f.fill(v); await f.press('Enter'); await panel.waitForTimeout(300); out[v] = squash(await lab.locator('.sd-live .sd-lab__totals dd').first().innerText()); }
    return out;
  });
  await step(S, 'pack-tests-on-fixture-origin', async () => ({ heading: squash(await panel.locator('.sd-pack-tests').first().getByRole('heading').first().innerText().catch(() => '(no pack section)')), notFromThisPage: await panel.getByText(/not from this page/).count() }));
  if (await panel.locator('.sd-pack-tests').count()) await shot(panel, 'p4-06b-panel-pack-rows-not-from-this-page', { locator: panel.locator('.sd-pack-tests').first() });
  await step(S, 'before-you-pay', async () => ({ text: squash(await sectionByHeading(panel, 'Before you pay').innerText()).slice(0, 600) }));
  { const b = sectionByHeading(panel, 'Before you pay'); if (await b.count()) await shot(panel, 'p4-panel-before-you-pay', { locator: b }); }
  await step(S, 'privacy-meter', async () => ({ text: squash(await panel.locator('section, div').filter({ hasText: /^Private mode/ }).last().innerText().catch(async () => (await panel.getByText(/Private mode/).first().locator('xpath=..').innerText()))).slice(0, 600) }));
  { const m = panel.getByText(/Private mode — this session/).first().locator('xpath=ancestor::*[self::section or self::aside or self::details][1]'); if (await m.count()) await shot(panel, 'p4-panel-privacy-meter', { locator: m }); }
  await step(S, 'prominence-card-store', async () => {
    const card = panel.getByTestId('prominence');
    if (!(await card.count())) return { card: 'not shown' };
    if (!(await card.evaluate((d) => (d as HTMLDetailsElement).open))) await card.locator('summary').click();
    return { text: squash(await card.innerText()).slice(0, 900) };
  });
  await step(S, '6-fill-the-gap', async () => ({ text: squash(await panel.locator('.sd-clarify').first().innerText().catch(() => '(none)')).slice(0, 300) }));
  await step(S, '7-show-on-page', async () => {
    const before = await store.evaluate(() => scrollY);
    await panel.getByRole('button', { name: 'Show on page' }).nth(1).click();
    await panel.waitForTimeout(800);
    const sel = await store.evaluate(() => String(getSelection()));
    const status = (await panel.locator('[role=status]').allInnerTexts()).map(squash).filter(Boolean).slice(0, 4);
    return { selection: sel, scrollBefore: before, scrollAfter: await store.evaluate(() => scrollY), status };
  });
  await step(S, 'consent-replay-in-panel', async () => {
    const s = panel.locator('summary', { hasText: 'Choose for yourself, with nothing preselected' });
    const n = await s.count();
    if (!n) return { mounted: false };
    await s.click();
    const r = panel.locator('.sd-replay'); await r.getByRole('radio').first().check();
    await r.getByRole('button', { name: 'Confirm my choice' }).click();
    return { mounted: true, result: squash(await r.getByRole('status').first().innerText().catch(() => '')) };
  });
  await axe(panel, 'panel-after-confirm');
  await shot(panel, 'p4-panel-full-trial-a', { fullPage: true });
  await step(S, 'layout-400', async () => panel.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: innerWidth, overflowing: [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 10).map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className)}`) })));
  await panel.setViewportSize({ width: 360, height: 900 });
  await step(S, 'layout-360', async () => panel.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: innerWidth, overflowing: [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 10).map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className)}`) })));
  await panel.setViewportSize({ width: 400, height: 900 });
  // Mutation-lab step 8 (Part 1 wording) in the extension, plus the access-date variant.
  for (const [preset, access] of [['effective-time', undefined], ['access-clause', undefined], ['access-clause', '2026-12-02T12:00']] as const) {
    await step(S, `mutation-${preset}${access ? '-with-access-date' : ''}`, async () => {
      await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${T}&m=none`); await store.reload();
      await check(panel); await panel.getByRole('button', { name: 'Change requirements' }).click().catch(() => undefined);
      await confirm(panel, access);
      const base = { crash: await head(panel, '.sd-crash'), exit: await head(panel, '.sd-exit'), latest: squash(await panel.locator('.sd-exit .sd-latest').first().innerText().catch(() => '')).slice(0, 90) };
      await store.locator(`#mut-${preset}`).check();
      await panel.getByText('Page changed — check again').first().waitFor({ timeout: 8000 }).catch(() => undefined);
      await check(panel);
      if (await panel.locator('.sd-crash').count() === 0) await confirm(panel, access);
      const after = { crash: await head(panel, '.sd-crash'), exit: await head(panel, '.sd-exit'), latest: squash(await panel.locator('.sd-exit .sd-latest').first().innerText().catch(() => '')).slice(0, 90) };
      return { base, after, changed: JSON.stringify(base) !== JSON.stringify(after) };
    });
  }
  note(S, 'console-errors', errors);
  await panel.close();
});

test('4c step 8 Promise Tests in the panel', async () => {
  const { panel } = await openPanel();
  for (const s of ['stream-monthly-b', 'stream-monthly-c', 'stream-monthly-a']) {
    const { tabId } = await openFixture(e, `store/#s=${s}&t=${T}&m=none`);
    await pick(panel, tabId);
    await check(panel);
    if (await panel.locator('.sd-crash').count() === 0) await confirm(panel);
    await step('4c', `8-${s}`, async () => ({
      verdicts: (await panel.locator('.sd-promises .sd-promise-case').allInnerTexts()).map((t) => squash(t).slice(0, 60)),
      empty: squash(await panel.locator('.sd-promises').innerText().catch(() => '(no card)')).slice(0, 200),
    }));
  }
  await panel.close();
});

test('4c steps 9–11: records, My subscriptions, Escape Hatch; 4d Drift Watch', async () => {
  const S = '4c';
  const { page: store, tabId } = await openFixture(e, `store/#s=trial-annual-a&t=${T}&m=none`);
  const { panel, errors } = await openPanel();
  await pick(panel, tabId); await check(panel); await confirm(panel);
  const rec = panel.getByRole('region', { name: 'Your record' });
  await step(S, '9-save', async () => { await panel.getByRole('button', { name: 'Save a record on this device' }).click(); return { text: squash(await rec.innerText()).slice(0, 600) }; });
  await step(S, '9-requested', async () => { await rec.getByRole('button', { name: 'I requested cancellation' }).click(); return { status: (await rec.getByText(/Cancel requested|effective/i).allInnerTexts()).map(squash).slice(0, 4) }; });
  await step(S, '9-confirmation', async () => { await rec.getByRole('button', { name: 'I saw a cancellation confirmation' }).click(); return { status: (await rec.getByText(/cancel/i).allInnerTexts()).map(squash).slice(0, 5) }; });
  await step(S, '9-charge', async () => {
    await rec.getByLabel('Amount (US dollars)').fill('119.88'); await rec.getByLabel('Charge date').fill('2026-12-03');
    await rec.getByRole('button', { name: 'I saw a charge' }).click();
    return { lines: (await rec.getByText(/Charge seen|Compared with/).allInnerTexts()).map(squash).slice(0, 4) };
  });
  await step(S, '9-ask-merchant-before-mismatch', async () => ({ askButton: await rec.getByRole('button', { name: 'Ask the merchant' }).count() }));
  await step(S, '9-charge-mismatch', async () => {
    await rec.getByLabel('Amount (US dollars)').fill('5.00'); await rec.getByLabel('Charge date').fill('2026-11-29');
    await rec.getByRole('button', { name: 'I saw a charge' }).click();
    return { lines: (await rec.getByText(/Charge seen/).allInnerTexts()).map(squash).slice(0, 4) };
  });
  await step(S, '9-ask-merchant', async () => { await rec.getByRole('button', { name: 'Ask the merchant' }).click(); return { draft: squash(await rec.getByLabel('Message you can copy (Square Deal does not send it)').inputValue()).slice(0, 300) }; });
  await step(S, '9-ics', async () => {
    const [dl] = await Promise.all([panel.waitForEvent('download', { timeout: 5000 }), rec.getByRole('button', { name: 'Download calendar reminder (.ics)' }).click()]);
    return { file: dl.suggestedFilename() };
  });
  await shot(panel, 'p4-09-panel-record', { locator: rec });
  await step(S, '10-my-subscriptions', async () => {
    const card = sectionByHeading(panel, /My subscriptions/);
    return { text: squash(await card.innerText()).slice(0, 600) };
  });
  { const c = sectionByHeading(panel, /My subscriptions/); if (await c.count()) await shot(panel, 'p4-10-panel-my-subscriptions', { locator: c }); }
  await step(S, '10-delete-two-step', async () => {
    const del = panel.getByRole('button', { name: 'Delete this record' });
    const n = await del.count(); if (!n) return { deleteButton: 0 };
    await del.first().click();
    const choices = (await panel.getByRole('button', { name: /Delete permanently|Keep/ }).allInnerTexts()).map(squash);
    await panel.getByRole('button', { name: 'Keep' }).first().click();
    return { deleteButton: n, secondStep: choices };
  });
  // 4d Drift Watch, before the Escape Hatch moves the store tab.
  await step('4d', 'drift-before-edit', async () => {
    const b = panel.getByRole('button', { name: 'Check this page again for changes' });
    const n = await b.count(); if (!n) return { button: 0 };
    await b.click(); await panel.waitForTimeout(1500);
    return { text: (await rec.getByText(/consistent|change detected/i).allInnerTexts()).map(squash).slice(0, 3) };
  });
  await step('4d', 'drift-after-price-edit', async () => {
    await store.locator('#edit-clause').selectOption('renewal');
    await store.locator('#edit-text').fill('Your free 7-day trial ends on Thu 3 Dec 2026, 12:00 UTC. Unless you cancel before then, your Annual plan renews automatically: you will be charged $139.88 on Thu 3 Dec 2026, 12:00 UTC and every year after that.');
    await store.getByRole('button', { name: 'Apply edit to the page' }).click();
    await panel.waitForTimeout(800);
    await panel.getByRole('button', { name: 'Check this page again for changes' }).click(); await panel.waitForTimeout(1500);
    return { text: (await rec.getByText(/consistent|change detected|changed/i).allInnerTexts()).map(squash).slice(0, 4) };
  });
  await shot(panel, 'p4d-panel-drift-watch', { locator: rec });
  // Step 11: Escape Hatch.
  await store.getByRole('button', { name: 'Undo free edit' }).click().catch(() => undefined);
  await step(S, '11-open-account', async () => { await store.getByRole('button', { name: 'Open the fictional account page (cancellation flow)' }).click(); return { h1: squash(await store.locator('h1').innerText()) }; });
  const hatch = panel.locator('details.sd-panel__escape');
  await step(S, '11-summary-label', async () => ({ summary: squash(await hatch.locator('summary').innerText()) }));
  const read = async () => {
    if (!(await hatch.evaluate((x) => (x as HTMLDetailsElement).open))) await hatch.locator('summary').click();
    await hatch.getByRole('button', { name: 'Read this screen' }).click();
    await panel.waitForTimeout(1500);
    return { screen: squash(await store.locator('h1').innerText()), panel: squash(await hatch.innerText()).replace(/^.*?What this screen appears to be/, '').slice(0, 450), buttons: (await hatch.getByRole('button').allInnerTexts()).map(squash) };
  };
  await step(S, '11-c1', read);
  await shot(panel, 'p4-11-panel-escape-hatch-c1', { locator: hatch });
  for (const label of ['Cancel plan', 'Continue to cancel', 'Confirm cancellation']) {
    await step(S, `11-after-${label}`, async () => { await store.bringToFront(); await store.getByRole('button', { name: label }).click(); await store.waitForTimeout(300); await panel.bringToFront(); return read(); });
  }
  await step(S, '11-add-request', async () => {
    const b = hatch.getByRole('button', { name: 'Add to my record: I requested cancellation' });
    const n = await b.count(); if (n) await b.click();
    return { offered: n, after: squash(await hatch.innerText()).slice(-250) };
  });
  await shot(panel, 'p4-11b-panel-escape-hatch-request-received', { locator: hatch });
  await step(S, '11-next-screen-button', async () => ({ storeButtons: (await store.locator('main').getByRole('button').allInnerTexts()).map(squash) }));
  await step(S, '11-checkout-screen-unknown', async () => {
    await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${T}&m=none`); await store.reload();
    return read();
  });
  note(S, 'console-errors-records', errors);
  await panel.close();
});

test('4d Disarm (version G) and Evidence Hunter on version C', async () => {
  const { page: store, tabId } = await openFixture(e, `store/#s=trial-annual-g&t=${T}&m=none`);
  const { panel } = await openPanel();
  await pick(panel, tabId); await check(panel); await confirm(panel);
  await step('4d', 'disarm', async () => {
    const pv = panel.getByRole('button', { name: /Preview untick/ });
    const n = await pv.count(); if (!n) return { preview: 0, buttons: (await panel.getByRole('button').allInnerTexts()).map(squash) };
    await pv.first().click(); await panel.waitForTimeout(500);
    await panel.getByRole('button', { name: /Confirm: untick it/ }).click(); await panel.waitForTimeout(1500);
    const undo = await panel.getByRole('button', { name: /Undo \(tick it again\)/ }).count();
    const storeChecked = await store.locator('input[type=checkbox]').first().isChecked();
    return { preview: n, undoOffered: undo, storeAddonCheckedAfter: storeChecked, status: (await panel.locator('[role=status]').allInnerTexts()).map(squash).filter((t) => /untick|total|verified/i.test(t)).slice(0, 3) };
  });
  await shot(panel, 'p4d-panel-disarm');
  await step('4d', 'prominence-g', async () => ({ card: await panel.getByTestId('prominence').count() }));
  // Evidence Hunter on version C.
  const c = await openFixture(e, `store/#s=trial-annual-c&t=${T}&m=none`);
  await pick(panel, c.tabId); await check(panel);
  if (await panel.locator('.sd-crash').count() === 0) await confirm(panel);
  await step('4d', 'evidence-hunter', async () => {
    const card = sectionByHeading(panel, /Find it in the merchant/);
    const n = await card.count();
    return { card: n, text: n ? squash(await card.innerText()).slice(0, 400) : '' };
  });
  await panel.close();
});

test('Prominence card and hidden qualifier ("Can’t rely on") on fixture pages', async () => {
  for (const [file, title, name] of [
    ['prominence-buried.html', null, 'p4-panel-prominence-card'],
    ['panel-hidden-qualifier.html', 'Checkout · Brightline Annual, hidden qualifier (fictional)', 'p4-panel-hidden-qualifier-cant-rely-on'],
  ] as const) {
    const { tabId } = await openFixture(e, file);
    const { panel } = await openPanel();
    await pick(panel, tabId); await check(panel);
    if (file.startsWith('prominence')) {
      const card = panel.getByTestId('prominence');
      await step('4c', 'prominence-buried', async () => { if (!(await card.evaluate((d) => (d as HTMLDetailsElement).open))) await card.locator('summary').click(); await panel.waitForTimeout(2000); return { text: squash(await card.innerText()).slice(0, 1600) }; });
      await shot(panel, name, { locator: card });
      await axe(panel, 'panel-prominence-open');
    } else {
      await confirm(panel);
      await step('4c', 'hidden-qualifier', async () => ({ title, crash: await head(panel, '.sd-crash'), cantRely: (await panel.getByText(/Can’t rely on/).allInnerTexts()).map(squash).slice(0, 4) }));
      const target = panel.getByText(/Can’t rely on the renewal price and schedule/).first();
      await target.scrollIntoViewIfNeeded();
      await shot(panel, name, { locator: panel.locator('.sd-crash').first() });
      await shot(panel, `${name}-viewport`);
    }
    await panel.close();
  }
});
