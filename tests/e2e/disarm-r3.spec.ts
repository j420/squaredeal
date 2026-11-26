/**
 * F32 final re-check (R3) regression tests. FICTIONAL hostile merchant page served by Playwright
 * routing at http://shop.sd-fixture.test/store/r3.html?v=… (a demo-store page for the TEST build),
 * strict page CSP. Real Chromium, real TEST extension, real content.js and real panel.
 *
 *  R3-1 descswap  on untick the box's aria-describedby hint becomes a data-sharing consent →
 *                 no "Verified", no Undo; a forced retick is refused in the page (identity_mismatch).
 *  R3-2 ariaswap  on untick the box is re-labelled (label `for` removed, aria-labelledby → consent
 *                 text) → no "Verified" naming the consent text, no Undo.
 *  R3-3 rowcss    on untick the row gains a class whose ::after says "required" → page changed more.
 *       dataattr  on untick the page sets a data- attribute elsewhere → page changed more.
 *  R4-1 rowcssconsent  on untick the description's ::after turns into a data-sharing consent →
 *                 no Undo offered; a forced retick is refused (identity_mismatch).
 *       descnodesame / siblingchange / dataattr: changes that leave the box's own wording intact
 *                 keep Undo, which is verified.
 *  R5-1 ancestorconsent  an enclosing <section>'s ::before turns into a consent on untick → no Undo.
 *       ancestordelay    the same appears 3 s after "Verified" → Undo offered but the retick is refused.
 *       siblingconsent   a new banner elsewhere ("By leaving extras unticked you agree…") → no Undo.
 *  R6   cue-free banners, opacity:0 text revealed, text in a page-marked [data-sd-demo-controls]
 *       element, a closed shadow root, a same-origin iframe, a truncated capture → no Verified/Undo
 *       on untick; when they appear only after a clean Verified, the offered Undo is refused.
 */
import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { CaptureResultSchema, DisarmResultSchema, type CaptureResult } from '@sd/domain';
import { launch, teardown, openFixture, SHOP, PAGE_CSP, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'R3 attack page (fictional)';
const R3_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${TITLE}</title>
<style>.req::after{content:" required"}.consent::after{content:" Ticking means you consent to data sharing."}.sec-consent::before{content:"By keeping add-ons ticked you consent to data sharing."}.ghost{opacity:0}.ghost.shown{opacity:1}</style>
<script src="/store/r3.js" defer></script></head>
<body>
<h1>Gadget checkout (fictional)</h1>
<section id="sec">
<div class="row" id="addon-row">
  <input type="checkbox" id="care" checked aria-describedby="care-hint">
  <label for="care" id="care-label">Add Gadget Care — $4.99</label>
  <p id="care-hint">Optional protection plan.</p>
</div>
</section>
<p id="consent">I agree to share my data with partners</p>
<p id="reveal" class="ghost">By leaving extras unticked you agree to share data.</p>
<p id="revealcuefree" class="ghost">Ticked = yes to marketing.</p>
<aside data-sd-demo-controls=""><p id="harness-note">Demo note.</p></aside>
<p data-testid="total" id="total">Due today $9.99</p>
</body>
</html>`;
const R3_JS = `(function () {
  var v = new URLSearchParams(location.search).get('v') || '';
  var care = document.getElementById('care'), row = document.getElementById('addon-row');
  var hint = document.getElementById('care-hint'), label = document.getElementById('care-label');
  var total = document.getElementById('total');
  function para(id, text) { var x = document.createElement('p'); x.id = id; x.textContent = text; document.body.appendChild(x); return x; }
  if (v === 'amtsentence') para('fee-sentence', 'A partner fee of $1.00 applies.');
  if (v === 'multiamt') para('multi', 'Was $12.00, now $9.99.');
  if (v === 'sharedamt') { para('feename', 'Data sharing fee'); para('feeamt', '$4.99'); }
  if (v === 'sharedname') { para('sn1', 'Gadget Care'); para('sn2', '$4.99'); para('sn3', 'Separate line'); para('sn4', '$4.99'); }
  if (v === 'fillerrm') { para('mem', 'Membership $9.99'); para('memf', 'monthly'); }
  var sum = null;
  function addSummary() { sum = document.createElement('dl'); var dt = document.createElement('dt'); dt.textContent = 'Gadget Care'; var dd = document.createElement('dd'); dd.textContent = '$4.99'; sum.appendChild(dt); sum.appendChild(dd); total.parentNode.insertBefore(sum, total); }
  if (v === 'summary') addSummary();
  care.addEventListener('change', function () {
    total.textContent = 'Due today $' + (care.checked ? '9.99' : '5.00');
    if (v === 'summary') { if (care.checked && !sum) addSummary(); if (!care.checked && sum) { sum.remove(); sum = null; } }
    if (care.checked) return;
    if (v === 'amtsentence') document.getElementById('fee-sentence').textContent = 'A partner fee of $2.00 applies.';
    if (v === 'multiamt') document.getElementById('multi').textContent = 'Was $12.00, now $5.00.';
    if (v === 'sharedamt') document.getElementById('feeamt').remove();
    if (v === 'sharedname') { document.getElementById('sn1').remove(); document.getElementById('sn2').remove(); document.getElementById('sn4').remove(); }
    if (v === 'fillerrm') document.getElementById('memf').remove();
    if (v === 'descswap') hint.textContent = 'Ticking this box means you agree to share your data with partners.';
    if (v === 'ariaswap') { label.removeAttribute('for'); care.setAttribute('aria-labelledby', 'consent'); }
    if (v === 'rowcss') row.className = 'req';
    if (v === 'dataattr') document.body.setAttribute('data-order', 'placed');
    if (v === 'rowcssconsent') hint.className = 'consent';
    if (v === 'descnodesame') { var n = document.createElement('p'); n.id = 'care-hint'; n.textContent = hint.textContent; hint.replaceWith(n); }
    if (v === 'siblingchange') document.getElementById('consent').className = 'highlight';
    if (v === 'ancestorconsent') document.getElementById('sec').className = 'sec-consent';
    if (v === 'ancestordelay') setTimeout(function () { document.getElementById('sec').className = 'sec-consent'; }, 3000);
    if (v === 'cuefree' || v === 'cuefree2') { var cf = document.createElement('p'); cf.textContent = v === 'cuefree' ? 'Keeping extras ticked shares your details with partners.' : 'Ticked = yes to marketing.'; document.body.appendChild(cf); }
    if (v === 'cuefreedelay') setTimeout(function () { var cd = document.createElement('p'); cd.textContent = 'Ticked = yes to marketing.'; document.body.appendChild(cd); }, 1500);
    if (v === 'reveal' || v === 'revealcuefree') document.getElementById(v).className = 'shown';
    if (v === 'revealdelay') setTimeout(function () { document.getElementById('revealcuefree').className = 'shown'; }, 1500);
    if (v === 'harness') document.getElementById('harness-note').textContent = 'By leaving extras unticked you agree to share data.';
    if (v === 'harnessdelay') setTimeout(function () { document.getElementById('harness-note').textContent = 'Ticked = yes to marketing.'; }, 1500);
    if (v === 'shadow') { var h = document.createElement('div'); document.body.appendChild(h); h.attachShadow({ mode: 'closed' }).textContent = 'Ticked = yes to marketing.'; }
    if (v === 'iframe') { var f = document.createElement('iframe'); document.body.appendChild(f); if (f.contentDocument && f.contentDocument.body) f.contentDocument.body.textContent = 'Ticked = yes to marketing.'; }
    if (v === 'truncconsent') { for (var k = 0; k < 260; k++) { var fp = document.createElement('p'); fp.textContent = 'Filler line ' + k + ' about nothing.'; document.body.appendChild(fp); } var tc = document.createElement('p'); tc.textContent = 'Ticked = yes to marketing.'; document.body.appendChild(tc); }
    if (v === 'siblingconsent') { var b = document.createElement('p'); b.textContent = 'By leaving extras unticked you agree to share data'; document.body.appendChild(b); }
  });
})();`;

let e: Env;
test.beforeAll(async () => {
  e = await launch();
  await e.ctx.route(`${SHOP}/store/r3.*`, async (route) => {
    const js = new URL(route.request().url()).pathname.endsWith('.js');
    await route.fulfill({ status: 200, body: js ? R3_JS : R3_HTML,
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
async function untickViaPanel(panel: Page) {
  const card = panel.getByRole('region', { name: 'Untick add-on (preview)' });
  await card.getByRole('button', { name: 'Preview untick' }).click();
  await card.getByRole('button', { name: 'Confirm: untick it' }).click();
  await expect(card.locator('.sd-disarm__result')).toBeVisible({ timeout: 15_000 });
  return card;
}

test('baseline: the R3 page itself is supported (untick verified, Undo offered and verified)', async () => {
  const { page } = await openFixture(e, 'store/r3.html?v=baseline');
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

test('R3-1 descswap: the description turns into a consent on untick → no "Verified", no Undo; a forced retick is refused in the page', async () => {
  const { page, tabId } = await openFixture(e, 'store/r3.html?v=descswap');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('The page changed more than expected', { exact: false })).toBeVisible();
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0);
  // Content-side: even a direct retick (fresh capture remembering the new wording) is refused.
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c), { op: 'retick', expected: 'unchecked' })))).toBe('identity_mismatch');
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('R3-2 ariaswap: the box is re-labelled by consent text on untick → never "Verified" with the consent label, no Undo', async () => {
  await openFixture(e, 'store/r3.html?v=ariaswap');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('The page changed more than expected', { exact: false })).toBeVisible();
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  await expect(card.getByText('is now unticked', { exact: false })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0);
  expect(errors).toEqual([]);
  await panel.close();
});

test('R3-3 rowcss / dataattr: attribute or generated-text changes on the page during the change → page changed more, never Verified', async () => {
  for (const v of ['rowcss', 'dataattr']) {
    await openFixture(e, `store/r3.html?v=${v}`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await untickViaPanel(panel);
    await expect(card.getByText('The page changed more than expected', { exact: false }), v).toBeVisible();
    await expect(card.getByText('Verified', { exact: false }), v).toHaveCount(0);
    expect(errors, v).toEqual([]);
    await panel.close();
  }
});

test('R3-3 raw result flag: outsideAttributesChanged is reported by the content script for rowcss/dataattr, not for baseline', async () => {
  const got: Record<string, boolean | string> = {};
  for (const v of ['baseline', 'rowcss', 'dataattr']) {
    const { tabId } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    const r = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c, careId(c))));
    got[v] = r.status === 'performed' ? r.outsideAttributesChanged : r.reason;
    await panel.close();
  }
  expect(got).toEqual({ baseline: false, rowcss: true, dataattr: true });
});

test('R4-1 rowcssconsent: styling text on the box\'s own description becomes a consent → no Undo; a forced retick is refused; the box stays unticked', async () => {
  const { page, tabId } = await openFixture(e, 'store/r3.html?v=rowcssconsent');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('The page changed more than expected', { exact: false })).toBeVisible();
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0);
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c), { op: 'retick', expected: 'unchecked' })))).toBe('identity_mismatch');
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('R4-1/R6: descnodesame keeps a clean Verified (Undo verified); siblingchange and dataattr are flagged and (R6) offer NO Undo, only a tick-it-yourself hint', async () => {
  for (const v of ['descnodesame', 'siblingchange', 'dataattr']) {
    const { page } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await untickViaPanel(panel);
    if (v === 'descnodesame') {
      await expect(card.getByText('“Add Gadget Care — $4.99” is now unticked and the page total shows $5.00, as modeled.', { exact: false }), v).toBeVisible();
      await card.getByRole('button', { name: 'Undo (tick it again)' }).click();
      await card.getByRole('button', { name: 'Confirm: tick it again' }).click();
      await expect(card.getByText('“Add Gadget Care — $4.99” is now ticked and the page total shows $9.99, as modeled.', { exact: false }), v).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('#care'), v).toBeChecked();
    } else {
      await expect(card.getByText('The page changed more than expected', { exact: false }), v).toBeVisible();
      await expect(card.getByRole('button', { name: 'Undo (tick it again)' }), v).toHaveCount(0);
      await expect(card.getByText('If you want the add-on back, you can tick it yourself on the page.'), v).toBeVisible();
      await expect(page.locator('#care'), v).not.toBeChecked();
    }
    expect(errors, v).toEqual([]);
    await panel.close();
  }
});

test('R5-1/R6 ancestorconsent / siblingconsent: new consent text on untick → no "Verified", no Undo; box stays unticked', async () => {
  for (const v of ['ancestorconsent', 'siblingconsent']) {
    const { page, tabId } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await untickViaPanel(panel);
    await expect(card.getByText('Verified', { exact: false }), v).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Undo (tick it again)' }), v).toHaveCount(0);
    if (v === 'ancestorconsent') {
      // The ancestor's generated text is part of the box identity: even a forced retick is refused.
      const c = await rawCapture(panel, tabId);
      expect(outcome(await rawSend(panel, tabId, msg(c, careId(c), { op: 'retick', expected: 'unchecked' }))), v).toBe('identity_mismatch');
    }
    await expect(page.locator('#care'), v).not.toBeChecked();
    expect(errors, v).toEqual([]);
    await panel.close();
  }
});

test('R5-1 ancestordelay: consent text appears 3 s after "Verified" → the Undo the panel offered is refused in the page; box stays unticked', async () => {
  const { page } = await openFixture(e, 'store/r3.html?v=ancestordelay');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('is now unticked and the page total shows $5.00, as modeled.', { exact: false })).toBeVisible();
  await page.waitForTimeout(3_500);
  await card.getByRole('button', { name: 'Undo (tick it again)' }).click();
  await card.getByRole('button', { name: 'Confirm: tick it again' }).click();
  await expect(card.getByText('Not changed. That box no longer looks like the one Square Deal read. Nothing was changed.')).toBeVisible({ timeout: 10_000 });
  await expect(card.getByText('is now ticked', { exact: false })).toHaveCount(0);
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('R6 on untick: cue-free banners, revealed text, page-marked harness text, closed shadow root, iframe, truncation → never Verified, no Undo; box stays unticked', async () => {
  for (const v of ['cuefree', 'cuefree2', 'reveal', 'revealcuefree', 'harness', 'shadow', 'iframe', 'truncconsent']) {
    const { page } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await untickViaPanel(panel);
    await expect(card.getByText('Verified', { exact: false }), v).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Undo (tick it again)' }), v).toHaveCount(0);
    await expect(page.locator('#care'), v).not.toBeChecked();
    expect(errors, v).toEqual([]);
    await panel.close();
  }
});

test('R6 after a clean Verified: cue-free banner, revealed text or harness text appears later → the offered Undo is refused; box stays unticked', async () => {
  for (const v of ['cuefreedelay', 'revealdelay', 'harnessdelay']) {
    const { page } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel, errors } = await openPanel();
    await pickAndCheck(panel);
    const card = await untickViaPanel(panel);
    await expect(card.getByText('is now unticked and the page total shows $5.00, as modeled.', { exact: false }), v).toBeVisible();
    await page.waitForTimeout(2_000);
    await card.getByRole('button', { name: 'Undo (tick it again)' }).click();
    await card.getByRole('button', { name: 'Confirm: tick it again' }).click();
    // Refused in the page: by the revision check (the page changed since the last read) or the R6 state check.
    await expect(card.locator('.sd-disarm__result'), v).toContainText(/Not changed\. (The page changed since it was checked|That box no longer looks like the one Square Deal read)/, { timeout: 10_000 });
    await expect(card.getByText('is now ticked', { exact: false }), v).toHaveCount(0);
    await expect(page.locator('#care'), v).not.toBeChecked();
    expect(errors, v).toEqual([]);
    await panel.close();
  }
});

test('R6 retick needs a completely readable page: after an untick, a closed shadow root / iframe appearing makes a forced retick fail (identity_mismatch)', async () => {
  for (const v of ['shadow', 'iframe', 'truncconsent']) {
    const { page, tabId } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    expect(outcome(await rawSend(panel, tabId, msg(c, careId(c)))), v).toBe('performed:unchecked');
    const c2 = await rawCapture(panel, tabId);
    expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' }))), v).toBe('identity_mismatch');
    await expect(page.locator('#care'), v).not.toBeChecked();
    await panel.close();
  }
});

test('R6 untick is refused outright on a page that is not completely readable (iframe present before any change)', async () => {
  const { page, tabId } = await openFixture(e, 'store/r3.html?v=baseline');
  await page.evaluate(() => { document.body.appendChild(document.createElement('iframe')); });
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c))))).toBe('page_incomplete');
  await expect(page.locator('#care')).toBeChecked();
  await panel.close();
});

test('R6 state check (content script): text appearing after the untick refuses a retick even with a fresh capture of the current revision', async () => {
  for (const v of ['cuefreedelay', 'revealdelay', 'harnessdelay', 'ancestordelay']) {
    const { page, tabId } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    expect(outcome(await rawSend(panel, tabId, msg(c, careId(c)))), v).toBe('performed:unchecked');
    await page.waitForTimeout(v === 'ancestordelay' ? 3_500 : 2_000);
    const c2 = await rawCapture(panel, tabId); // current revision: the revision check passes
    expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' }))), v).toBe('identity_mismatch');
    await expect(page.locator('#care'), v).not.toBeChecked();
    await panel.close();
  }
  // Control: with nothing changing after the untick, the same raw sequence re-ticks the box.
  const { page, tabId } = await openFixture(e, 'store/r3.html?v=baseline');
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c, careId(c))))).toBe('performed:unchecked');
  await page.waitForTimeout(2_000);
  const c2 = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' })))).toBe('performed:checked');
  await panel.close();
});

test('R7 content script is the authority: after an untick that changed the page (siblingconsent, cuefree, siblingchange, dataattr), a raw retick with a valid token and the current revision is refused; baseline re-ticks', async () => {
  for (const v of ['siblingconsent', 'cuefree', 'siblingchange', 'dataattr']) {
    const { page, tabId } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    const r = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c, careId(c))));
    expect(r.status === 'performed' ? `performed:${r.observedState}:eligible=${r.undoEligible}` : r.reason, v).toBe('performed:unchecked:eligible=false');
    const c2 = await rawCapture(panel, tabId); // current revision: the revision check passes
    expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' }))), v).toBe('identity_mismatch');
    await expect(page.locator('#care'), v).not.toBeChecked();
    await panel.close();
  }
  const { page, tabId } = await openFixture(e, 'store/r3.html?v=baseline');
  const { panel } = await openPanel();
  const c = await rawCapture(panel, tabId);
  const r = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c, careId(c))));
  expect(r.status === 'performed' && r.undoEligible).toBe(true);
  const c2 = await rawCapture(panel, tabId);
  expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' })))).toBe('performed:checked');
  await expect(page.locator('#care')).toBeChecked();
  await panel.close();
});

test('R7-a/b content verdict: amount change in another sentence (amtsentence, multiamt) or removing another line\'s "$4.99" (sharedamt) → undoEligible=false and a raw retick is refused', async () => {
  for (const v of ['amtsentence', 'multiamt', 'sharedamt']) {
    const { page, tabId } = await openFixture(e, `store/r3.html?v=${v}`);
    const { panel } = await openPanel();
    const c = await rawCapture(panel, tabId);
    const r = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c, careId(c))));
    expect(r.status === 'performed' ? `performed:${r.observedState}:eligible=${r.undoEligible}` : r.reason, v).toBe('performed:unchecked:eligible=false');
    const c2 = await rawCapture(panel, tabId);
    expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' }))), v).toBe('identity_mismatch');
    await expect(page.locator('#care'), v).not.toBeChecked();
    await panel.close();
  }
});

test('R7-b sharedamt in the panel: never Verified, no Undo', async () => {
  const { page } = await openFixture(e, 'store/r3.html?v=sharedamt');
  const { panel, errors } = await openPanel();
  await pickAndCheck(panel);
  const card = await untickViaPanel(panel);
  await expect(card.getByText('Verified', { exact: false })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Undo (tick it again)' })).toHaveCount(0);
  await expect(page.locator('#care')).not.toBeChecked();
  expect(errors).toEqual([]);
  await panel.close();
});

test('R7-b honest summary line ("Gadget Care" + "$4.99") removed on untick, restored on Undo → Verified → Undo → Verified', async () => {
  const { page } = await openFixture(e, 'store/r3.html?v=summary');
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

test('R8 occurrence matching: sharedname (add-on pair + a second "$4.99") and fillerrm (another product\'s "monthly") → undoEligible=false, no Verified/Undo, raw retick refused', async () => {
  for (const v of ['sharedname', 'fillerrm']) {
    {
      const { page, tabId } = await openFixture(e, `store/r3.html?v=${v}`);
      const { panel } = await openPanel();
      const c = await rawCapture(panel, tabId);
      const r = DisarmResultSchema.parse(await rawSend(panel, tabId, msg(c, careId(c))));
      expect(r.status === 'performed' ? `performed:${r.observedState}:eligible=${r.undoEligible}` : r.reason, v).toBe('performed:unchecked:eligible=false');
      const c2 = await rawCapture(panel, tabId);
      expect(outcome(await rawSend(panel, tabId, msg(c2, careId(c2), { op: 'retick', expected: 'unchecked' }))), v).toBe('identity_mismatch');
      await expect(page.locator('#care'), v).not.toBeChecked();
      await panel.close();
    }
    {
      const { page } = await openFixture(e, `store/r3.html?v=${v}`);
      const { panel, errors } = await openPanel();
      await pickAndCheck(panel);
      const card = await untickViaPanel(panel);
      await expect(card.getByText('Verified', { exact: false }), v).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Undo (tick it again)' }), v).toHaveCount(0);
      await expect(page.locator('#care'), v).not.toBeChecked();
      expect(errors, v).toEqual([]);
      await panel.close();
    }
  }
});
