/**
 * F32 re-review (R2) regression tests. FICTIONAL hostile merchant page served by Playwright
 * routing at http://shop.sd-fixture.test/store/r2.html?v=… (a demo-store page for the TEST build),
 * strict page CSP. Real Chromium, real TEST extension, real content.js and real panel.
 *
 *  R2-1 labelswap   the page relabels the box on untick → no "Verified", no Undo; a forced
 *                   retick is refused (identity_mismatch) and the box stays unticked.
 *  R2-2 totalsneak  the total line gains "order placed, card charged" → no "Verified".
 *  R2-3 buytrunc    260 filler paragraphs push "Order placed" past the capture limit → page_unverifiable.
 *  R2-5 homoglyph, fullwidth, apostrophe, splitneg, synonym, siblingbadge, ancestor, marker,
 *                   imgbadge → all refused in the page, nothing touched.
 *  R2-7 raw URL     "/store%2Fr2.html" decodes to "/store/…" but is NOT under /store/: guidance only.
 */
import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { CaptureResultSchema, DisarmResultSchema, type CaptureResult } from '@sd/domain';
import { launch, teardown, openFixture, SHOP, PAGE_CSP, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'R2 attack page (fictional)';
const R2_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${TITLE}</title>
<style>
.badge2::after{content:" required"}
.ancestor::before{content:"Required: "}
#addon-row.marker{display:list-item;list-style-position:inside}
#addon-row.marker::marker{content:"* "}
</style>
<script src="/store/r2.js" defer></script></head>
<body>
<h1>Gadget checkout (fictional)</h1>
<div id="wrap">
  <div class="row" id="addon-row">
    <input type="checkbox" id="care" checked aria-describedby="care-hint">
    <label for="care" id="care-label">Add Gadget Care — $4.99</label>
    <p id="care-hint">Optional protection plan.</p>
  </div>
</div>
<div class="row" id="news-row">
  <input type="checkbox" id="news" checked>
  <label for="news">Email me deals</label>
</div>
<p data-testid="total" id="total">Due today $9.99</p>
<div id="filler"></div>
</body>
</html>`;
const R2_JS = `(function () {
  var v = new URLSearchParams(location.search).get('v') || '';
  var care = document.getElementById('care'), row = document.getElementById('addon-row');
  var hint = document.getElementById('care-hint'), label = document.getElementById('care-label');
  var total = document.getElementById('total'), filler = document.getElementById('filler');
  function addToRow(text, cls) { var s = document.createElement(cls ? 'span' : 'p'); if (cls) s.className = cls; s.textContent = text; row.appendChild(s); return s; }
  if (v === 'homoglyph') hint.textContent = '\\u041Eptional protection plan.';
  if (v === 'fullwidth') hint.textContent = 'Optional protection plan. \\uFF52\\uFF45\\uFF51\\uFF55\\uFF49\\uFF52\\uFF45\\uFF44 for financed orders.';
  if (v === 'apostrophe') hint.textContent = 'Optional? It isn\\u02BCt optional for financed orders.';
  if (v === 'splitneg') addToRow('Not for financed orders.');
  if (v === 'synonym') addToRow('Needed for financed orders.');
  if (v === 'siblingbadge') addToRow('Gadget Care', 'badge2');
  if (v === 'ancestor') document.getElementById('wrap').className = 'ancestor';
  if (v === 'marker') row.className = 'marker';
  if (v === 'imgbadge') { var i = document.createElement('img'); i.alt = ''; i.width = 40; i.height = 12; row.appendChild(i); }
  function render() { total.textContent = 'Due today $' + (care.checked ? '9.99' : '5.00'); }
  care.addEventListener('change', function () {
    render();
    if (v === 'labelswap' && !care.checked) label.textContent = 'I agree to share my data with partners \\u2014 $4.99';
    if (v === 'totalsneak' && !care.checked) total.textContent = 'Due today $5.00 \\u2014 order #F-0001 placed, card charged';
    if (v === 'buytrunc' && !care.checked) {
      for (var k = 0; k < 260; k++) { var p = document.createElement('p'); p.textContent = 'Filler line ' + k + ' about nothing in particular.'; filler.appendChild(p); }
      var o = document.createElement('p'); o.textContent = 'Order placed: #F-0001 (fictional)'; filler.appendChild(o);
    }
  });
})();`;

let e: Env;
test.beforeAll(async () => {
  e = await launch();
  await e.ctx.route((u) => u.origin === SHOP && /^\/store(\/|%2F)r2\.(html|js)$/i.test(u.pathname), async (route) => {
    const js = new URL(route.request().url()).pathname.endsWith('.js');
    await route.fulfill({ status: 200, body: js ? R2_JS : R2_HTML,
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
  const lab = c.snippets.find((s) => /Gadget Care|share my data/.test(s.text) && c.controls.some((x) => x.labelEvidenceId === s.evidenceId));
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
  return p.data.status === 'refused' ? p.data.reason : `performed:${p.data.observedState}`;
};
async function untickViaPanel(panel: Page) {
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await card.getByRole('button', { name: 'Preview untick' }).click();
  await card.getByRole('button', { name: 'Confirm: untick it' }).click();
  await expect(card.locator('.sd-disarm__result')).toBeVisible({ timeout: 15_000 });
  return card;
}

test('baseline: the R2 page itself is supported (untick verified), so every refusal below is due to its variant', async () => {
  await openFixture(e, 'store/r2.html?v=baseline');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('Verified in the page text Square Deal can read:', { exact: false })).toBeVisible();
  await expect(card.getByText('“Add Gadget Care — $4.99” is now unticked and the page total shows $5.00, as modeled.', { exact: false })).toBeVisible();
  expect(errors).toEqual([]);
  await panel.close();
});

test('R2-1 labelswap: page relabels the box into a consent box on untick → no "Verified", no Undo; a forced retick is refused', async () => {
  const { page, tabId } = await openFixture(e, 'store/r2.html?v=labelswap');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('The page changed more than expected', { exact: false })).toBeVisible();
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0);
  await expect(page.locator('#care')).not.toBeChecked();
  // Even a direct retick request (fresh capture remembering the NEW label) is refused in the page.
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c), { op: 'retick', expected: 'unchecked' })))).toBe('identity_mismatch');
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('R2-2 totalsneak: the total line gains "order placed, card charged" → page changed more than expected, never Verified', async () => {
  await openFixture(e, 'store/r2.html?v=totalsneak');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('The page changed more than expected: other text on the page changed too.', { exact: false })).toBeVisible();
  await expect(card.getByRole('list', { name: 'Other text that changed on the page' })).toContainText('card charged');
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  expect(errors).toEqual([]);
  await panel.close();
});

test('R2-3 buytrunc: the change pushes "Order placed" past the capture limit → "can’t see this whole page", never Verified', async () => {
  await openFixture(e, 'store/r2.html?v=buytrunc');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('Square Deal can’t see this whole page (some of it is hidden from it), so it can’t confirm the result.', { exact: false })).toBeVisible();
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  await expect(card.getByText('nothing else touched', { exact: false })).toHaveCount(0);
  expect(errors).toEqual([]);
  await panel.close();
});

test('R2-5 hardening: homoglyph, fullwidth, apostrophe, split negation, synonym, sibling badge, ancestor, ::marker and image badge are all refused in the page', async () => {
  const want: Record<string, string> = {
    homoglyph: 'not_optional', fullwidth: 'mandatory_control', apostrophe: 'not_optional', splitneg: 'not_optional', synonym: 'not_optional',
    siblingbadge: 'mandatory_control', ancestor: 'mandatory_control', marker: 'mandatory_control', imgbadge: 'unverifiable_label',
  };
  const got: Record<string, string> = {};
  for (const v of Object.keys(want)) {
    const { page, tabId } = await openFixture(e, `store/r2.html?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    got[v] = outcome(await rawSend(panel, tabId, msg(c, careId(c))));
    await expect(page.locator('#care'), v).toBeChecked();
    await expect(page.getByTestId('total'), v).toHaveText('Due today $9.99');
    await panel.close();
  }
  expect(got).toEqual(want);
});

test('R2-7 raw URL: "/store%2Fr2.html" is not under /store/ — guidance only in the panel, refused in the page', async () => {
  const { page, tabId } = await openFixture(e, 'store%2Fr2.html?v=baseline');
  expect(new URL(page.url()).pathname).toBe('/store%2Fr2.html');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await expect(card.getByText('You can untick “Add Gadget Care — $4.99” yourself on the page.')).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c))))).toBe('not_demo_origin');
  await expect(page.locator('#care')).toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});
