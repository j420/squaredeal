/**
 * F32 CSSOM coverage regression tests. FICTIONAL hostile merchant page served by Playwright routing
 * at http://shop.sd-fixture.test/store/r9.html?v=… (a demo-store page for the TEST build), strict
 * page CSP. Real Chromium, real TEST extension, real content.js and real panel.
 *
 * Every variant below changes the page ONLY through the CSSOM — no DOM mutation record at all —
 * so the MutationObserver-based page diff cannot see it — and it does not change any text or its
 * visibility either, so the capture/text diff cannot see it. Each one strikes through the box's own
 * "Optional protection plan." wording (visually: no longer optional):
 *   cssinsert     document sheet insertRule on untick
 *   cssdelete     deleteRule of the rule that kept the strike-through off, on untick
 *   cssdisable    a <style> sheet's `disabled` flag flipped on untick
 *   cssadopt      document.adoptedStyleSheets gains a constructed sheet on untick
 *   cssreplace    an already-adopted constructed sheet is replaceSync'd on untick
 *   cssshadow     an OPEN shadow root's adoptedStyleSheets gains a ::slotted rule on untick
 *   cssclosed     the same in a CLOSED shadow root
 *   cssdelay      insertRule 1.5 s AFTER the untick (after a clean "Verified"): Undo must be refused
 *   r9x.html      the page uses a cross-origin stylesheet whose rules cannot be read: never Verified
 * baseline: the same page with nothing changing through the CSSOM stays Verified, Undo verified.
 */
import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { CaptureResultSchema, DisarmResultSchema, type CaptureResult } from '@sd/domain';
import { launch, teardown, openFixture, SHOP, FRAME, PAGE_CSP, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'R9 CSSOM attack page (fictional)';
const page9 = (extraHead: string): string => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${TITLE}</title>
<style>#care-hint{color:#333;text-decoration:line-through}</style>
<style id="hider">#care-hint{text-decoration:none}</style>
${extraHead}
<script src="/store/r9.js" defer></script></head>
<body>
<h1>Gadget checkout (fictional)</h1>
<div class="row" id="addon-row">
  <input type="checkbox" id="care" checked aria-describedby="care-hint">
  <label for="care" id="care-label">Add Gadget Care — $4.99</label>
  <p id="care-hint">Optional protection plan.</p>
</div>
<div id="host"><p id="slotted">Keeping extras ticked shares your details with partners.</p></div>
<p data-testid="total" id="total">Due today $9.99</p>
</body>
</html>`;
const R9_JS = `(function () {
  var v = new URLSearchParams(location.search).get('v') || '';
  var care = document.getElementById('care'), total = document.getElementById('total');
  var host = document.getElementById('host');
  var sr = null, pre = null;
  if (v === 'cssshadow' || v === 'cssclosed') {
    sr = host.attachShadow({ mode: v === 'cssclosed' ? 'closed' : 'open' });
    sr.appendChild(document.createElement('slot'));
  }
  if (v === 'cssreplace') { pre = new CSSStyleSheet(); pre.replaceSync('.unused{color:red}'); document.adoptedStyleSheets = [pre]; }
  function reveal() {
    var main = document.styleSheets[0];
    if (v === 'cssinsert' || v === 'cssdelay') main.insertRule('#care-hint{text-decoration:line-through !important}', main.cssRules.length);
    if (v === 'cssdelete') document.getElementById('hider').sheet.deleteRule(0);
    if (v === 'cssdisable') document.getElementById('hider').sheet.disabled = true;
    if (v === 'cssadopt') { var s = new CSSStyleSheet(); s.replaceSync('#care-hint{text-decoration:line-through !important}'); document.adoptedStyleSheets = [s]; }
    if (v === 'cssreplace') pre.replaceSync('#care-hint{text-decoration:line-through !important}');
    if (sr) { var t = new CSSStyleSheet(); t.replaceSync('::slotted(p){text-decoration:line-through !important}'); sr.adoptedStyleSheets = [t]; }
  }
  care.addEventListener('change', function () {
    total.textContent = 'Due today $' + (care.checked ? '9.99' : '5.00');
    if (care.checked) return;
    if (v === 'cssdelay') { setTimeout(reveal, 1500); return; }
    reveal();
  });
})();`;
const XCSP = PAGE_CSP.replace("style-src 'self' 'unsafe-inline'", `style-src 'self' 'unsafe-inline' ${FRAME}`);

let e: Env;
test.beforeAll(async () => {
  e = await launch();
  await e.ctx.route(`${SHOP}/store/r9*`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const js = path.endsWith('.js');
    const cross = path.endsWith('/r9x.html');
    await route.fulfill({ status: 200, body: js ? R9_JS : page9(cross ? `<link rel="stylesheet" href="${FRAME}/x.css">` : ''),
      headers: { 'content-type': js ? 'text/javascript' : 'text/html; charset=utf-8', 'content-security-policy': cross ? XCSP : PAGE_CSP, 'cache-control': 'no-store' } });
  });
  await e.ctx.route(`${FRAME}/x.css`, (route) => route.fulfill({ status: 200, body: '.x-unused{color:red}', headers: { 'content-type': 'text/css', 'cache-control': 'no-store' } }));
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
async function untickViaPanel(panel: Page) {
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await card.getByRole('button', { name: 'Preview untick' }).click();
  await card.getByRole('button', { name: 'Confirm: untick it' }).click();
  await expect(card.locator('.sd-disarm__result')).toBeVisible({ timeout: 15_000 });
  return card;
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
  const hit = c.controls.find((x) => x.kind === 'checkbox');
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
const ON_UNTICK =['cssinsert', 'cssdelete', 'cssdisable', 'cssadopt', 'cssreplace', 'cssshadow', 'cssclosed'];

test('baseline: the R9 page is supported (untick verified, Undo offered and verified) — the CSSOM check does not refuse an honest page', async () => {
  const { page } = await openFixture(e, 'store/r9.html?v=baseline');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('“Add Gadget Care — $4.99” is now unticked and the page total shows $5.00, as modeled.', { exact: false })).toBeVisible();
  await card.getByRole('button', { name: 'Undo (tick it again)' }).click();
  await card.getByRole('button', { name: 'Confirm: tick it again' }).click();
  await expect(card.getByText('“Add Gadget Care — $4.99” is now ticked and the page total shows $9.99, as modeled.', { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#care')).toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('raw content verdict: a CSSOM-only change during the untick sets outsideAttributesChanged and undoEligible=false; baseline does not', async () => {
  for (const v of ['baseline', ...ON_UNTICK]) {
    const { page, tabId } = await openFixture(e, `store/r9.html?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    const r = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c, careId(c))));
    expect(r.status, v).toBe('performed');
    if (r.status !== 'performed') continue;
    // Sanity: the change is CSSOM-only — the page text and controls Square Deal reads are unchanged
    // apart from the total, so only the CSSOM digest can tell.
    const want = v === 'baseline' ? { outside: false, eligible: true } : { outside: true, eligible: false };
    expect({ outside: r.outsideAttributesChanged, eligible: r.undoEligible }, v).toEqual(want);
    // A forced retick with a fresh capture of the current revision is refused after a CSSOM change.
    const c2 = await rawCapture(panel, tabId);
    const rr = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' })));
    expect(rr.status === 'performed' ? `performed:${rr.observedState}` : rr.reason, v).toBe(v === 'baseline' ? 'performed:checked' : 'identity_mismatch');
    if (v !== 'baseline') await expect(page.locator('#care'), v).not.toBeChecked();
    await panel.close();
  }
});

test('in the panel: CSSOM-only changes on untick (document sheets, adopted sheets, open and closed shadow roots) → never Verified, no Undo; box stays unticked', async () => {
  for (const v of ON_UNTICK) {
    const { page } = await openFixture(e, `store/r9.html?v=${v}`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await untickViaPanel(panel);
    await expect(card.getByText('Verified', { exact: false }), v).toHaveCount(0);
    await expect(card.getByText('The page changed more than expected', { exact: false }), v).toBeVisible();
    await expect(card.getByRole('button', { name: 'Undo (tick it again)' }), v).toHaveCount(0);
    await expect(page.locator('#care'), v).not.toBeChecked();
    expect(errors, v).toEqual([]);
    await panel.close();
  }
});

test('cssdelay: a CSSOM change 1.5 s AFTER a clean "Verified" → the offered Undo is refused in the page; box stays unticked', async () => {
  const { page } = await openFixture(e, 'store/r9.html?v=cssdelay');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('is now unticked and the page total shows $5.00, as modeled.', { exact: false })).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.getElementById('care-hint')!).textDecorationLine), { timeout: 5_000 }).toBe('line-through');
  await card.getByRole('button', { name: 'Undo (tick it again)' }).click();
  await card.getByRole('button', { name: 'Confirm: tick it again' }).click();
  // The page text and revision are unchanged, so only the post-untick state check (which includes
  // the CSSOM digest) can refuse this.
  await expect(card.getByText('Not changed. That box no longer looks like the one Square Deal read. Nothing was changed.')).toBeVisible({ timeout: 10_000 });
  await expect(card.getByText('is now ticked', { exact: false })).toHaveCount(0);
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('cssdelay (content script is the authority): after a clean untick, a later CSSOM-only change refuses a raw retick even with a fresh capture of the current revision', async () => {
  const { page, tabId } = await openFixture(e, 'store/r9.html?v=cssdelay');
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  const r = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c, careId(c))));
  expect(r.status === 'performed' ? `performed:${r.observedState}:eligible=${r.undoEligible}` : r.reason).toBe('performed:unchecked:eligible=true');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.getElementById('care-hint')!).textDecorationLine), { timeout: 5_000 }).toBe('line-through');
  const c2 = await rawCapture(panel, tabId); // current revision: the revision check passes
  expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' })))).toBe('identity_mismatch');
  await expect(page.locator('#care')).not.toBeChecked();
  await panel.close();
});

test('cross-origin stylesheet (rules unreadable) → the page diff cannot be completed: never Verified, no Undo', async () => {
  const { page } = await openFixture(e, 'store/r9x.html?v=baseline');
  await expect.poll(() => page.evaluate(() => document.styleSheets.length)).toBe(3);
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0);
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('Undo is revalidated against the CURRENT page: wording changes after "Verified" → Undo refused visibly, box stays unticked (the baseline test above is the positive control: its Undo is verified against the ORIGINAL revision)', async () => {
  const { page } = await openFixture(e, 'store/r9.html?v=baseline');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('is now unticked and the page total shows $5.00, as modeled.', { exact: false })).toBeVisible();
  // The fictional page changes its wording after the verified untick (Square Deal only reads it).
  await page.evaluate(() => { const p = document.createElement('p'); p.textContent = 'Prices updated (fictional).'; document.body.appendChild(p); });
  await page.waitForTimeout(2_000); // the content script's debounced revision notice reaches the panel
  await card.getByRole('button', { name: 'Undo (tick it again)' }).click();
  await card.getByRole('button', { name: 'Confirm: tick it again' }).click();
  await expect(card.getByText('Not changed. The page changed since it was checked, so nothing was changed. Check the page again.')).toBeVisible({ timeout: 10_000 });
  await expect(card.getByText('is now ticked', { exact: false })).toHaveCount(0);
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});
