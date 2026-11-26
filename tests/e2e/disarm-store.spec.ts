/**
 * F32 "Untick add-on (preview)" e2e on lane D's REAL built fictional store (apps/web/dist, built by
 * `pnpm build`), served on the fixture shop origin that the TEST build names as its demo-store
 * origin, with the preselected add-on scenario (#s=trial-annual-g: "Add Priority Support —
 * $4.99/month", total $4.99). Real Chromium, real unpacked TEST extension (strict CSP + Trusted
 * Types), real content.js, real panel (opened as a full tab, ADR-004 fallback). No fakes.
 *
 * Every other hostname resolves to the ground-truth egress sink.
 */
import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { CaptureResultSchema, DisarmResultSchema, type CaptureResult } from '@sd/domain';
import { launch, teardown, openFixture, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

/** Canonical fragment (fixed demo clock): the store's own replaceState is a no-op, so the tab URL is stable. */
const SCENARIO = 'store/#s=trial-annual-g&t=2026-11-26T12%3A00Z&m=none';
const TITLE = 'Fictional demo store — Square Deal test checkout';
const LABEL = 'Add Priority Support — $4.99/month';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;

let e: Env;
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  e = await launch();
});
test.afterAll(async () => { await teardown(e); });

// ------------------------------------------------------------------------------------ helpers

type Guards = { submits: number; beforeunloads: number; clicks: number; inputs: number; changes: number; pageshows: number;
  inputsAnywhere: number; changesAnywhere: number; focus: number; keys: number; pointer: number };
/**
 * Main-world capture-phase counters on the store page: forms submitted, unload hooks, clicks,
 * focus, keyboard and pointer/mouse events, and input/change events on the add-on vs anywhere.
 */
async function installGuards(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = { submits: 0, beforeunloads: 0, clicks: 0, inputs: 0, changes: 0, pageshows: 0, inputsAnywhere: 0, changesAnywhere: 0, focus: 0, keys: 0, pointer: 0 };
    (window as unknown as { __sdGuards: typeof g }).__sdGuards = g;
    const on = (t: string, f: (ev: Event) => void): void => { window.addEventListener(t, f, true); };
    on('submit', () => { g.submits += 1; });
    window.addEventListener('beforeunload', () => { g.beforeunloads += 1; });
    window.addEventListener('pageshow', () => { g.pageshows += 1; });
    for (const t of ['click', 'auxclick', 'dblclick', 'contextmenu']) on(t, () => { g.clicks += 1; });
    // Element focus only (window focus/blur from switching to the panel tab is not page-acting).
    for (const t of ['focus', 'focusin', 'blur', 'focusout']) on(t, (ev) => { if (ev.target instanceof Element) g.focus += 1; });
    for (const t of ['keydown', 'keyup', 'keypress']) on(t, () => { g.keys += 1; });
    for (const t of ['pointerdown', 'pointerup', 'pointerover', 'pointerenter', 'mousedown', 'mouseup', 'touchstart', 'touchend']) on(t, () => { g.pointer += 1; });
    on('input', (ev) => { g.inputsAnywhere += 1; if ((ev.target as Element).id === 'addon') g.inputs += 1; });
    on('change', (ev) => { g.changesAnywhere += 1; if ((ev.target as Element).id === 'addon') g.changes += 1; });
  });
}
const guards = (page: Page): Promise<Guards> => page.evaluate(() => (window as unknown as { __sdGuards: Guards }).__sdGuards);
const pageTotal = async (page: Page): Promise<bigint> => {
  const t = (await page.getByTestId('total').innerText()).replace(/\s+/g, ' ').trim();
  const m = /^Due today \$(\d+)\.(\d{2})$/.exec(t);
  if (!m) throw new Error(`unexpected total text: ${t}`);
  return BigInt(m[1]!) * 100n + BigInt(m[2]!);
};

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function pickAndCheck(panel: Page, origin: string): Promise<void> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  const label = `${TITLE} — ${origin}`;
  await expect(select.locator('option', { hasText: label })).toHaveCount(1);
  await select.selectOption({ label });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
}

/** Raw panel → content messaging from the real extension page (sender = extension origin). */
async function rawSend(panel: Page, tabId: number, msg: unknown): Promise<unknown> {
  return panel.evaluate(async ([t, m]) => {
    try { const r = await chrome.tabs.sendMessage(t, m, { frameId: 0 }); return r === undefined ? 'no-reply' : r; } catch (err) { return `rejected:${String(err).slice(0, 80)}`; }
  }, [tabId, msg] as const);
}
async function rawCapture(panel: Page, tabId: number): Promise<CaptureResult> {
  await panel.evaluate(async (t) => { await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, files: ['content.js'] }); }, tabId);
  const r = await rawSend(panel, tabId, { type: 'sd.capture', requestId: `req_${randomBytes(8).toString('hex')}` });
  return CaptureResultSchema.parse(r);
}
const addonId = (c: CaptureResult): string => {
  const label = c.snippets.find((s) => s.text === LABEL);
  const ctl = c.controls.find((x) => x.kind === 'checkbox' && x.labelEvidenceId === label?.evidenceId);
  if (!ctl) throw new Error('add-on control not captured');
  return ctl.controlId;
};
const disarmMsg = (c: CaptureResult, controlId: string, over: Record<string, unknown> = {}) => ({
  type: 'sd.disarm', requestId: `req_${randomBytes(8).toString('hex')}`, token: randomBytes(16).toString('hex'),
  op: 'untick', controlId, revision: c.revision, expected: 'checked', expiresAt: Date.now() + 20_000, ...over,
});
const reasonOf = (r: unknown): string => { const p = DisarmResultSchema.parse(r); return p.status === 'refused' ? p.reason : `performed:${p.observedState}`; };

// ------------------------------------------------------------------------------------ tests

test('preview → confirm: the add-on is unticked, the page total drops by exactly the add-on amount and the panel verifies it; Undo restores it; no click, submit, navigation, egress or console error', async () => {
  const sinkBefore = e.sink.hits.length;
  const reqBefore = e.fixtures.requests.length;
  const { page } = await openFixture(e, SCENARIO);
  await expect(page.locator('#addon')).toBeChecked();
  await installGuards(page);
  const navigations: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });
  page.on('load', () => navigations.push('load'));
  const urlBefore = page.url();
  const before = await pageTotal(page);
  expect(before).toBe(499n);

  const { panel, errors } = await openPanel();
  await pickAndCheck(panel, SHOP);
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await expect(card.getByText(`Optional add-on ticked: “${LABEL}”.`)).toBeVisible();
  await expect(card.getByText('Demo store only.', { exact: false })).toBeVisible();

  // Step 1: preview only. Nothing on the page changes.
  await card.getByRole('button', { name: 'Preview untick' }).click();
  await expect(card.getByText(`We’ll untick: ${LABEL} ($4.99). Your total should go from $4.99 to $0.00 (modeled). We won’t press Buy.`)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('#addon')).toBeChecked();
  expect((await guards(page)).changes).toBe(0);

  // Step 2: explicit confirm → one change, observed and verified to the cent.
  await card.getByRole('button', { name: 'Confirm: untick it' }).click();
  await expect(card.getByText('Verified in the page text Square Deal can read:', { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(card.getByText(`“${LABEL}” is now unticked and the page total shows $0.00, as modeled.`, { exact: false })).toBeVisible();
  await expect(page.locator('#addon')).not.toBeChecked();
  const after = await pageTotal(page);
  expect(before - after).toBe(499n); // exactly the add-on amount
  await expect(page.locator('.summary')).not.toContainText('Priority Support');
  const g1 = await guards(page);
  // Exactly one input + one change, both on the add-on; no focus, click, submit, key or pointer event at all.
  expect(g1).toMatchObject({ submits: 0, beforeunloads: 0, clicks: 0, inputs: 1, changes: 1, inputsAnywhere: 1, changesAnywhere: 1, focus: 0, keys: 0, pointer: 0 });
  const shots = process.env.SD_PANEL_SHOTS;
  if (shots) await panel.screenshot({ path: `${shots}/disarm-verified.png`, fullPage: true });

  // Undo: a separate preview + confirm with a new token, re-verified.
  await card.getByRole('button', { name: 'Undo (tick it again)' }).click();
  await expect(card.getByText(`We’ll tick again: ${LABEL} ($4.99). Your total should go from $0.00 to $4.99 (modeled). We won’t press Buy.`)).toBeVisible();
  await card.getByRole('button', { name: 'Confirm: tick it again' }).click();
  await expect(card.getByText(`“${LABEL}” is now ticked and the page total shows $4.99, as modeled.`, { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#addon')).toBeChecked();
  expect(await pageTotal(page)).toBe(499n);
  const g2 = await guards(page);
  expect(g2).toMatchObject({ submits: 0, beforeunloads: 0, clicks: 0, inputs: 2, changes: 2, inputsAnywhere: 2, changesAnywhere: 2, focus: 0, keys: 0, pointer: 0, pageshows: 0 });

  // No navigation of the store tab, no order attempted.
  expect(page.url()).toBe(urlBefore);
  expect(navigations).toEqual([]);
  await expect(page.getByTestId('order-status')).toHaveText('');

  await panel.waitForTimeout(1000);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  const bad = e.sink.hits.slice(sinkBefore).filter((h) => FORBIDDEN_HOST.test(hostOf(h)) || h.bytes.toString('latin1').includes('Priority Support'));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  // The merchant origin saw only the page load itself (HTML + bundled assets).
  const extra = e.fixtures.requests.slice(reqBefore).filter((r) => !/^shop\.sd-fixture\.test\/(store\/|assets\/[A-Za-z0-9_.-]+)$/.test(r));
  expect(extra).toEqual([]);
  await panel.close();
});

test('a replayed token is refused by the content script and changes nothing', async () => {
  const { page, tabId } = await openFixture(e, SCENARIO);
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  const msg = disarmMsg(c, addonId(c));
  expect(reasonOf(await rawSend(panel, tabId, msg))).toBe('performed:unchecked');
  await expect(page.locator('#addon')).not.toBeChecked();
  await expect(page.getByTestId('total')).toHaveText('Due today $0.00');
  // Restore the box by hand, then replay the identical (still unexpired) request.
  await page.locator('#addon').check();
  await expect(page.getByTestId('total')).toHaveText('Due today $4.99');
  expect(reasonOf(await rawSend(panel, tabId, msg))).toBe('token_replayed');
  await expect(page.locator('#addon')).toBeChecked();
  await expect(page.getByTestId('total')).toHaveText('Due today $4.99');
  await panel.close();
});

test('page mutated between preview and confirm → refused as STALE; nothing changed (panel UI and content script)', async () => {
  const { page, tabId } = await openFixture(e, SCENARIO);
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel, SHOP);
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await card.getByRole('button', { name: 'Preview untick' }).click();
  await expect(card.getByText('We’ll untick:', { exact: false })).toBeVisible();
  // The merchant page changes (mutation lab paraphrases the terms) after the preview.
  await page.locator('#mut-paraphrase').check();
  await card.getByRole('button', { name: 'Confirm: untick it' }).click();
  await expect(card.getByText('The page changed since it was checked, so nothing was changed. Check the page again.')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#addon')).toBeChecked();
  await expect(page.getByTestId('total')).toHaveText('Due today $4.99');

  // Content-script half, deterministically: an old-revision request is refused there too.
  const c = await rawCapture(panel, tabId);
  await page.locator('#mut-effective-time').check();
  await page.waitForTimeout(300);
  expect(reasonOf(await rawSend(panel, tabId, disarmMsg(c, addonId(c))))).toBe('stale_revision');
  await expect(page.locator('#addon')).toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('the store served on a NON-demo origin: guidance text only in the panel, and the content script refuses', async () => {
  const { page, tabId } = await openFixture(e, SCENARIO, FRAME);
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel, FRAME);
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await expect(card.getByText(`You can untick “${LABEL}” yourself on the page.`)).toBeVisible();
  await expect(card.getByText('Square Deal only changes boxes on its fictional demo store.', { exact: false })).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  // A forged, otherwise valid request is refused in the page too.
  const c = await rawCapture(panel, tabId);
  expect(reasonOf(await rawSend(panel, tabId, disarmMsg(c, addonId(c))))).toBe('not_demo_origin');
  await expect(page.locator('#addon')).toBeChecked();
  await expect(page.getByTestId('total')).toHaveText('Due today $4.99');
  expect(errors).toEqual([]);
  await panel.close();
});

test('content script refuses unsupported targets and malformed/over-scoped requests on the demo store', async () => {
  const { page, tabId } = await openFixture(e, SCENARIO);
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  const id = addonId(c);
  const radio = c.controls.find((x) => x.kind === 'radio');
  expect(radio).toBeDefined();
  const outcomes = {
    radio: reasonOf(await rawSend(panel, tabId, disarmMsg(c, radio!.controlId))),
    unknown: reasonOf(await rawSend(panel, tabId, disarmMsg(c, 'ctl_000000000000000000000000'))),
    retickNotOurs: reasonOf(await rawSend(panel, tabId, disarmMsg(c, id, { op: 'retick', expected: 'unchecked' }))),
    expired: reasonOf(await rawSend(panel, tabId, disarmMsg(c, id, { expiresAt: Date.now() - 1 }))),
    tooLong: reasonOf(await rawSend(panel, tabId, disarmMsg(c, id, { expiresAt: Date.now() + 10 * 60_000 }))),
    // Schema-invalid requests get NO reply at all (and so cannot act).
    opMismatch: await rawSend(panel, tabId, disarmMsg(c, id, { op: 'untick', expected: 'unchecked' })),
    extraKey: await rawSend(panel, tabId, { ...disarmMsg(c, id), selector: '#addon' }),
    withMoney: await rawSend(panel, tabId, { ...disarmMsg(c, id), maxTotal: 100 }),
    shortToken: await rawSend(panel, tabId, disarmMsg(c, id, { token: 'abc' })),
  };
  expect(outcomes).toEqual({
    radio: 'not_checkbox', unknown: 'unknown_control', retickNotOurs: 'unexpected_state', expired: 'token_expired', tooLong: 'token_expired',
    opMismatch: 'no-reply', extraKey: 'no-reply', withMoney: 'no-reply', shortToken: 'no-reply',
  });
  // Retick of a box Square Deal did not untick: the box is unticked by the USER, not us.
  await page.locator('#addon').uncheck();
  await expect(page.getByTestId('total')).toHaveText('Due today $0.00');
  const c2 = await rawCapture(panel, tabId);
  expect(reasonOf(await rawSend(panel, tabId, disarmMsg(c2, addonId(c2), { op: 'retick', expected: 'unchecked' })))).toBe('not_undoable');
  await expect(page.locator('#addon')).not.toBeChecked();
  // An unticked box cannot be "unticked" (expected value mismatch).
  expect(reasonOf(await rawSend(panel, tabId, disarmMsg(c2, addonId(c2))))).toBe('unexpected_state');
  await panel.close();
});

test('two concurrent requests are serialized: the first acts, the second sees a changed page and is refused', async () => {
  const { page, tabId } = await openFixture(e, SCENARIO);
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  const [a, b] = await Promise.all([rawSend(panel, tabId, disarmMsg(c, addonId(c))), rawSend(panel, tabId, disarmMsg(c, addonId(c)))]);
  expect([reasonOf(a), reasonOf(b)]).toEqual(['performed:unchecked', 'stale_revision']);
  await expect(page.getByTestId('total')).toHaveText('Due today $0.00');
  await panel.close();
});

test('page does not follow the change: copy follows the reason; no Undo after any mismatch (R6)', async () => {
  const expected = {
    // The box IS unticked (our change took effect) but the store never updated its total.
    swallow: { copy: 'The page total isn’t what Square Deal modeled.', undo: 0 }, // R6: Undo only from a clean Verified
    // The page put the box back: our change did not stick.
    retick: { copy: 'Page didn’t change as expected; nothing else touched.', undo: 0 },
  } as const;
  for (const hostile of ['swallow', 'retick'] as const) {
    const { page } = await openFixture(e, SCENARIO);
    // Main-world page behaviour (the merchant's own script), installed after load.
    await page.evaluate((mode) => {
      window.addEventListener('change', (ev) => {
        const t = ev.target as HTMLInputElement;
        if (t.id !== 'addon') return;
        ev.stopImmediatePropagation(); // the store never hears about it → its total does not change
        if (mode === 'retick') t.checked = true;
      }, true);
    }, hostile);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel, SHOP);
    const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
    await card.getByRole('button', { name: 'Preview untick' }).click();
    await card.getByRole('button', { name: 'Confirm: untick it' }).click();
    await expect(card.getByText(expected[hostile].copy, { exact: false })).toBeVisible({ timeout: 10_000 });
    await expect(card.getByText('Modeled total $0.00; the page shows $4.99.', { exact: false })).toBeVisible();
    await expect(card.getByText('Verified in the page text Square Deal can read:', { exact: false })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(expected[hostile].undo);
    if (hostile === 'swallow') await expect(card.getByText('nothing else touched', { exact: false })).toHaveCount(0);
    await expect(page.getByTestId('total')).toHaveText('Due today $4.99');
    expect(errors, hostile).toEqual([]);
    await panel.close();
  }
});
