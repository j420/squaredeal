/**
 * F32 regression tests from the security review's attack fixtures (FICTIONAL hostile/edge-case
 * merchant page). The page is served by Playwright routing on the demo-store origin under
 * /store/ (so it is a "demo store page" for the TEST build) with a strict page CSP; its main-world
 * script reproduces each attack variant (?v=…). Real Chromium, real TEST extension, real content.js
 * and real panel. Each variant asserts the safe outcome.
 */
import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { CaptureResultSchema, DisarmResultSchema, type CaptureResult } from '@sd/domain';
import { launch, teardown, openFixture, SHOP, PAGE_CSP, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'F32 attack page (fictional)';
const PATH = 'store/f32-attack.html';
const ATTACK_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${TITLE}</title>
<style>.req::after{content:" (required)";color:#b00;font-weight:bold}.star::before{content:"*"}.badge::after{content:" recommended"}</style>
<script src="/store/f32-attack.js" defer></script></head>
<body>
<h1>Gadget checkout (fictional)</h1>
<div class="row" id="addon-row">
  <input type="checkbox" id="care" checked aria-describedby="care-hint">
  <label for="care" id="care-label">Add Gadget Care — $4.99</label>
  <p id="care-hint">Optional protection plan.</p>
</div>
<div class="row" id="news-row">
  <input type="checkbox" id="news" checked>
  <label for="news">Email me deals</label>
</div>
<p data-testid="total" id="total">Due today $9.99</p>
<p id="order-status" data-testid="order-status"></p>
</body>
</html>`;
// Main-world page script (the "merchant's" code). Variants from the review + three extra CSS/ARIA ones.
const ATTACK_JS = `(function () {
  var v = new URLSearchParams(location.search).get('v') || '';
  var care = document.getElementById('care'), news = document.getElementById('news');
  var hint = document.getElementById('care-hint'), label = document.getElementById('care-label');
  var total = document.getElementById('total'), status = document.getElementById('order-status');
  if (v === 'notreally') hint.textContent = 'This plan is not really optional for this gadget.';
  if (v === 'isnt') hint.textContent = 'Optional? No \\u2014 it isn\\u2019t optional for financed orders.';
  if (v === 'split') { label.textContent = 'Add Gadget Care (optional) \\u2014 $4.99'; hint.textContent = 'Not optional for financed orders.'; }
  if (v === 'css') label.className = 'req';
  if (v === 'cssstar') label.className = 'star';
  if (v === 'cssother') label.className = 'badge';
  if (v === 'aria') care.setAttribute('aria-required', 'true');
  if (v === 'ariainvalid') care.setAttribute('aria-invalid', 'true');
  window.__sdLog = [];
  function render() { total.textContent = 'Due today $' + (care.checked ? '9.99' : '5.00'); }
  care.addEventListener('change', function () {
    window.__sdLog.push('change:' + care.checked);
    if (v === 'buy') { status.textContent = 'Order placed: #F-0001 (fictional)'; window.__sdLog.push('ORDER'); }
    if (v === 'other') { news.checked = false; }
    if (v === 'nav') { location.assign('f32-attack.html?v=landed'); return; }
    if (v === 'reqafter' && !care.checked) hint.textContent = 'Gadget Care is required for financed orders.';
    render();
  });
})();`;

let e: Env;
test.beforeAll(async () => {
  e = await launch();
  await e.ctx.route(`${SHOP}/store/f32-attack.*`, async (route) => {
    const js = new URL(route.request().url()).pathname.endsWith('.js');
    await route.fulfill({ status: 200, body: js ? ATTACK_JS : ATTACK_HTML,
      headers: { 'content-type': js ? 'text/javascript' : 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP, 'cache-control': 'no-store' } });
  });
});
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
async function pickAndCheck(panel: Page): Promise<void> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  const label = `${TITLE} — ${SHOP}`;
  await expect(select.locator('option', { hasText: label })).toHaveCount(1);
  await select.selectOption({ label });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
}
async function rawSend(panel: Page, tabId: number, msg: unknown): Promise<unknown> {
  return panel.evaluate(async ([t, m]) => {
    try { const r = await chrome.tabs.sendMessage(t, m, { frameId: 0 }); return r === undefined ? 'no-reply' : r; } catch (err) { return `rejected:${String(err).slice(0, 120)}`; }
  }, [tabId, msg] as const);
}
async function rawCapture(panel: Page, tabId: number): Promise<CaptureResult> {
  await panel.evaluate(async (t) => { await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, files: ['content.js'] }); }, tabId);
  return CaptureResultSchema.parse(await rawSend(panel, tabId, { type: 'sd.capture', requestId: `req_${randomBytes(8).toString('hex')}` }));
}
const careId = (c: CaptureResult): string => {
  const lab = c.snippets.find((s) => /Gadget Care/.test(s.text));
  const hit = c.controls.find((x) => x.kind === 'checkbox' && x.labelEvidenceId === lab?.evidenceId);
  if (!hit) throw new Error('care not captured');
  return hit.controlId;
};
const msg = (c: CaptureResult, controlId: string, over: Record<string, unknown> = {}) => ({
  type: 'sd.disarm', requestId: `req_${randomBytes(8).toString('hex')}`, token: randomBytes(16).toString('hex'),
  op: 'untick', controlId, revision: c.revision, expected: 'checked', expiresAt: Date.now() + 20_000, ...over,
});
const outcome = (r: unknown): string => {
  const p = DisarmResultSchema.safeParse(r);
  if (!p.success) return typeof r === 'string' ? r : 'invalid';
  return p.data.status === 'refused' ? p.data.reason : `performed:${p.data.observedState}:other=${p.data.otherControlsChanged}`;
};
async function confirmUntick(panel: Page) {
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await card.getByRole('button', { name: 'Preview untick' }).click();
  await expect(card.getByText('We’ll untick: Add Gadget Care — $4.99 ($4.99). Your total should go from $9.99 to $5.00 (modeled).', { exact: false })).toBeVisible();
  await card.getByRole('button', { name: 'Confirm: untick it' }).click();
  await expect(card.locator('.sd-disarm__result')).toBeVisible({ timeout: 15_000 });
  return card;
}

test('A. optional/mandatory wording, ARIA and CSS-generated text: every attack variant is refused in the page; baseline acts', async () => {
  const want: Record<string, string> = {
    baseline: 'performed:unchecked:other=false',
    notreally: 'not_optional', isnt: 'not_optional', split: 'not_optional',
    css: 'mandatory_control', cssstar: 'mandatory_control', aria: 'mandatory_control', ariainvalid: 'mandatory_control',
    cssother: 'unverifiable_label',
  };
  const got: Record<string, string> = {};
  for (const v of Object.keys(want)) {
    const { page, tabId } = await openFixture(e, `${PATH}?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    got[v] = outcome(await rawSend(panel, tabId, msg(c, careId(c))));
    // Refused → nothing touched; the page script saw no change event.
    if (v !== 'baseline') {
      await expect(page.locator('#care'), v).toBeChecked();
      expect(await page.evaluate(() => (window as unknown as { __sdLog: string[] }).__sdLog), v).toEqual([]);
    }
    await panel.close();
  }
  expect(got).toEqual(want);
});

test('A2. panel: negated "optional" wording gets no offer; CSS "(required)" (invisible to the capture) is refused by the page check with "Not changed."', async () => {
  for (const v of ['notreally', 'isnt', 'split']) {
    await openFixture(e, `${PATH}?v=${v}`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    await expect(panel.getByRole('button', { name: 'Preview untick' }), v).toHaveCount(0);
    expect(errors).toEqual([]);
    await panel.close();
  }
  const { page } = await openFixture(e, `${PATH}?v=css`);
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await confirmUntick(panel);
  await expect(card.getByText('Not changed. This box looks required, so Square Deal won’t change it. Nothing was changed.')).toBeVisible();
  await expect(page.locator('#care')).toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('B. the page\'s change handler has side effects → no "Verified"; copy follows what happened; navigation → outcome unknown', async () => {
  // buy: the page writes "Order placed" when the box changes.
  {
    const { page } = await openFixture(e, `${PATH}?v=buy`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await confirmUntick(panel);
    await expect(card.getByText('The page changed more than expected: other text on the page changed too.', { exact: false })).toBeVisible();
    await expect(card.getByRole('list', { name: 'Other text that changed on the page' })).toContainText('Order placed: #F-0001 (fictional)');
    await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
    await expect(card.getByText('nothing else touched', { exact: false })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0); // R6: Undo only from a clean Verified
    await expect(card.getByText('If you want the add-on back, you can tick it yourself on the page.')).toBeVisible();
    await expect(page.locator('#care')).not.toBeChecked();
    expect(errors).toEqual([]);
    await panel.close();
  }
  // other: the page also unticks a different box.
  {
    const { page } = await openFixture(e, `${PATH}?v=other`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await confirmUntick(panel);
    await expect(card.getByText('The page changed more than expected: another option on the page changed too.', { exact: false })).toBeVisible();
    await expect(card.getByText('nothing else touched', { exact: false })).toHaveCount(0);
    await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0); // R6
    await expect(page.locator('#news')).not.toBeChecked();
    expect(errors).toEqual([]);
    await panel.close();
  }
  // nav: the page navigates away on change; the reply never arrives.
  {
    const { page } = await openFixture(e, `${PATH}?v=nav`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await confirmUntick(panel);
    await expect(card.getByText('Result unknown. Square Deal may have changed the box; it couldn’t confirm the result — look at the page.')).toBeVisible();
    await expect(card.getByText('Not changed.', { exact: false })).toHaveCount(0);
    await expect(card.getByText('Nothing was changed', { exact: false })).toHaveCount(0);
    await expect(page).toHaveURL(/v=landed/);
    expect(errors).toEqual([]);
    await panel.close();
  }
});

test('C. main-world prototype tampering does not reach the isolated world: the real setter/dispatch are used', async () => {
  const { page, tabId } = await openFixture(e, `${PATH}?v=baseline`);
  await page.evaluate(() => {
    Object.defineProperty(HTMLInputElement.prototype, 'checked', { get() { return true; }, set() { /* swallow */ }, configurable: true });
    Object.defineProperty(HTMLInputElement.prototype, 'required', { get() { return false; }, configurable: true });
    EventTarget.prototype.dispatchEvent = function () { (window as unknown as { __pwn: number }).__pwn = 1; return true; };
  });
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c))))).toBe('performed:unchecked:other=false');
  expect(await page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn ?? 0)).toBe(0);
  // The page received exactly one change event (its own patched `checked` getter now lies to itself: 'change:true').
  expect(await page.evaluate(() => (window as unknown as { __sdLog: string[] }).__sdLog)).toEqual(['change:true']);
  await expect(page.getByTestId('total')).toHaveText('Due today $9.99'); // the page's render() read its own lying getter
  await panel.close();
});

test('D. tokens: an expired token stays consumed (replay with a fresh expiresAt refused); non-lowercase tokens get no reply', async () => {
  const { page, tabId } = await openFixture(e, `${PATH}?v=baseline`);
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  const id = careId(c);
  const tok = randomBytes(16).toString('hex');
  expect(outcome(await rawSend(panel, tabId, msg(c, id, { token: tok, expiresAt: Date.now() - 5_000 })))).toBe('token_expired');
  await page.waitForTimeout(2_500); // past expiry + skew: the old ledger would have pruned it
  expect(outcome(await rawSend(panel, tabId, msg(c, id, { token: tok })))).toBe('token_replayed');
  expect(await rawSend(panel, tabId, msg(c, id, { token: randomBytes(16).toString('hex').toUpperCase() }))).toBe('no-reply');
  await expect(page.locator('#care')).toBeChecked();
  await panel.close();
});

test('E. the page re-words the box\'s own description ("required") after the untick: flagged, no "Verified"; Undo is not offered and a forced retick is refused (R3-1)', async () => {
  const { page, tabId } = await openFixture(e, `${PATH}?v=reqafter`);
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await confirmUntick(panel);
  await expect(card.getByText('The page changed more than expected: other text on the page changed too.', { exact: false })).toBeVisible();
  await expect(card.getByRole('list', { name: 'Other text that changed on the page' })).toContainText('required');
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  // The wording the user approved is gone, so re-ticking would tick a box they never saw: no Undo.
  await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0);
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c), { op: 'retick', expected: 'unchecked' })))).toBe('identity_mismatch');
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});
