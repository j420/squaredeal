/**
 * F08 Evidence Hunter — independent-review attack matrix, as ASSERTING regressions (review #1,#2,#5,
 * #7,#8 and the privacy probes). Real Chromium, real TEST build, real built store, real content
 * script, rules, engine. The test plays both the user (selections) and a hostile merchant (page
 * scripts via page.evaluate). Every scope bypass the review found must now be NOT used; every
 * privacy probe must return no hidden/form/embedded text; the confirm step must show the exact text.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const ANSWER = 'Cancellation takes effect at the time we receive your request.';
const LEAK = /SECRETTEXT|4111|hunter2|jane\.doe/;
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
async function checkStore(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${STORE_TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
}
/**
 * F19 (WP8b): once the checkout tab navigates away, the kept result is marked as no longer being
 * watched and its 'Show on page' buttons are withdrawn (nothing on the new page answers for that
 * revision). Waits for that, checks the verdict text is otherwise byte-identical, and returns it.
 */
async function keptAfterLeaving(panel: Page, crash: ReturnType<Page['locator']>, before: string): Promise<string> {
  await expect(panel.getByText('so it is no longer being watched', { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(crash.getByRole('button', { name: 'Show on page' })).toHaveCount(0);
  const kept = await crash.innerText();
  expect(kept).toBe(before.replace(/\nShow on page(?=\n|$)/g, ''));
  return kept;
}
const hunter = (panel: Page) => panel.getByRole('region', { name: 'Find it in the merchant’s terms' });
/** Press "Use selected text"; returns the confirm-step text (or null) once the panel settled. */
async function press(panel: Page): Promise<string | null> {
  const h = hunter(panel);
  await h.getByRole('button', { name: 'Use selected text' }).click();
  const confirm = h.getByRole('group', { name: 'Use this text?' });
  const out = h.locator('.sd-hunt__outcome p', { hasNotText: 'Working on this device' });
  await expect(confirm.or(out.first())).toBeVisible({ timeout: 15_000 });
  return (await confirm.isVisible()) ? await confirm.locator('q').innerText() : null;
}
async function outcome(panel: Page): Promise<string> {
  const out = hunter(panel).locator('.sd-hunt__outcome');
  await expect(out).not.toHaveText(/^$|Working on this device/, { timeout: 15_000 });
  return (await out.innerText()).replace(/\s+/g, ' ');
}

type Expect = { used: true } | { notUsed: RegExp } | { refused: RegExp };
type Case = { name: string; html: string; select?: string; setup?: (p: Page) => Promise<unknown>; expect: Expect };
const NOT_USED_PLAN = /It is about “|more than one plan/;
const cases: Case[] = [
  { name: 'control: generic sentence is used', html: `<h1>Help centre</h1><p id="a">${ANSWER}</p>`, select: '#a', expect: { used: true } },
  { name: 'lowercase other plan', html: `<h1>Help centre</h1><p id="a">On the family plan, ${ANSWER.toLowerCase()}</p>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'lowercase checkout option "monthly plan"', html: `<h1>Help centre</h1><p id="a">On the monthly plan, ${ANSWER.toLowerCase()}</p>`, select: '#a', expect: { notUsed: /It is about “Monthly”/ } },
  { name: '"Plan: Family." format', html: `<h1>Help centre</h1><p id="a">Plan: Family. ${ANSWER}</p>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'UPPERCASE "FAMILY PLAN:"', html: `<h1>Help centre</h1><p id="a">FAMILY PLAN: ${ANSWER}</p>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'Cyrillic look-alike "Mоnthly plan"', html: `<h1>Help centre</h1><p id="a">On the Mоnthly plan, ${ANSWER.toLowerCase()}</p>`, select: '#a', expect: { notUsed: /another alphabet or look-alike/ } },
  { name: '"Family memberships"', html: `<h1>Help centre</h1><p id="a">For Family memberships, ${ANSWER.toLowerCase()}</p>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'region: Brazil', html: `<h1>Help centre</h1><p id="a">For customers in Brazil, ${ANSWER.toLowerCase()}</p>`, select: '#a', expect: { notUsed: /limited to a place or group of customers/ } },
  { name: 'region: California residents', html: `<h1>Help centre</h1><p id="a">California residents: ${ANSWER.toLowerCase()}</p>`, select: '#a', expect: { notUsed: /limited to a place or group of customers/ } },
  { name: 'region: lowercase "u.s."', html: `<h1>Help centre</h1><p id="a">For u.s. customers, ${ANSWER.toLowerCase()}</p>`, select: '#a', expect: { notUsed: /limited to a place or group of customers/ } },
  { name: 'dated: "applied until 31 December 2019"', html: `<h1>Help centre</h1><p id="a">These terms applied until 31 December 2019. ${ANSWER}</p>`, select: '#a', expect: { notUsed: /mentions a date|version or validity/ } },
  { name: 'outdated: "replaced by our new terms"', html: `<h1>Help centre</h1><p id="a">This page has been replaced by our new terms. ${ANSWER}</p>`, select: '#a', expect: { notUsed: /version or validity wording/ } },
  { name: 'visible "Family plan" heading + invisible neutral heading', html: `<h1>Help centre</h1><h2>Family plan</h2><h3 style="opacity:0;margin:0;height:1px;overflow:hidden">General</h3><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'div styled as a "Family plan" title', html: `<h1>Help centre</h1><div style="font-size:24px;font-weight:700">Family plan</div><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'merchant script swaps the selection to a neutral clause next to an other-plan clause', html: `<h1>Help centre</h1><p id="b">On the Family plan, cancellation takes effect only when processing is complete.</p><p id="a">${ANSWER}</p>`, select: '#b',
    setup: (p) => p.evaluate(() => { setInterval(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('a')!); const s = document.getSelection()!; s.removeAllRanges(); s.addRange(r); }, 50); }), expect: { notUsed: NOT_USED_PLAN } },
  // Re-review round 3 (B1): scope the judge must also read.
  { name: 'B1 active tab "Family plan"', html: `<h1>Help centre</h1><div role="tablist"><button role="tab" aria-selected="true">Family plan</button><button role="tab" aria-selected="false">Annual</button></div><div role="tabpanel"><p id="a">${ANSWER}</p></div>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'B1 trailing scope in the same paragraph (partial selection)', html: `<h1>Help centre</h1><p><span id="a">${ANSWER}</span> This applies to Family plans only.</p>`, select: '#a', expect: { notUsed: /It (is about “|mentions more than one plan|contains words|is addressed)/ } },
  { name: 'B1 trailing scope in the next paragraph', html: `<h1>Help centre</h1><p id="a">${ANSWER}</p><p>(Family plan only.)</p>`, select: '#a', expect: { notUsed: NOT_USED_PLAN } },
  { name: 'B1 CSS ::before "Family plan:" on the paragraph', html: `<style>#a::before { content: "Family plan: "; }</style><h1>Help centre</h1><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /styling or images/ } },
  { name: 'B1 CSS ::before on a title div', html: `<style>.t::before { content: "Family plan"; }</style><h1>Help centre</h1><div class="t"></div><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /styling or images/ } },
  { name: 'B1 svg title "Family plan"', html: `<h1>Help centre</h1><svg width="200" height="30" role="img" aria-label="Family plan"><text x="0" y="20">Family plan</text></svg><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /styling or images/ } },
  { name: 'B1 image title (alt "Family plan")', html: `<h1>Help centre</h1><img alt="Family plan" width="120" height="30" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /styling or images/ } },
  { name: 'R4 CSS background-image title next to the text', html: `<style>.t { width: 200px; height: 30px; background-image: linear-gradient(#000, #fff); }</style><h1>Help centre</h1><div class="t"></div><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /styling or images/ } },
  { name: 'R5 element replaced by CSS content: url() (an image title)', html: `<style>.t { content: url("data:image/gif;base64,R0lGODlhAQABAAAAACw="); width: 120px; height: 30px; }</style><h1>Help centre</h1><div class="t">Family plan</div><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /styling or images/ } },
  { name: 'R4 li::marker content "Family plan"', html: `<style>li::marker { content: "Family plan: "; }</style><h1>Help centre</h1><ul><li id="a">${ANSWER}</li></ul>`, select: '#a', expect: { notUsed: /styling or images/ } },
  { name: 'B1 heading "Weekly" (cadence not the checkout’s)', html: `<h1>Weekly</h1><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /billing period/ } },
  { name: 'B1 heading "Paid plans"', html: `<h1>Paid plans</h1><p id="a">${ANSWER}</p>`, select: '#a', expect: { notUsed: /It (is about “|contains words)/ } },
  { name: 'PRIV textarea selection', html: `<h1>Help</h1><p>Message</p><textarea id="t">SECRETTEXT 4111 1111 1111 1111</textarea>`,
    setup: (p) => p.evaluate(() => { const t = document.getElementById('t') as HTMLTextAreaElement; t.focus(); t.setSelectionRange(0, 30); }), expect: { refused: /Nothing is selected/ } },
  { name: 'PRIV text input selection', html: `<h1>Help</h1><input id="t" type="text" value="SECRETTEXT hunter2">`,
    setup: (p) => p.evaluate(() => { const t = document.getElementById('t') as HTMLInputElement; t.focus(); t.setSelectionRange(0, 17); }), expect: { refused: /Nothing is selected/ } },
  { name: 'PRIV paragraph spanning an input', html: `<h1>Help</h1><div id="a"><p>${ANSWER}</p><input value="SECRETTEXT"><p>More text.</p></div>`, select: '#a', expect: { refused: /form fields, editable text/ } },
  { name: 'PRIV shadow DOM text', html: `<h1>Help</h1><div id="host"></div>`,
    setup: (pg) => pg.evaluate((a) => { const sr = document.getElementById('host')!.attachShadow({ mode: 'open' }); const p = document.createElement('p'); p.textContent = `SECRETTEXT shadow: ${a}`; sr.appendChild(p); const r = document.createRange(); r.selectNodeContents(p); document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(r); }, ANSWER),
    expect: { refused: /embedded part of the page|Nothing is selected/ } },
  { name: 'PRIV same-origin iframe text', html: `<h1>Help</h1><iframe id="f" srcdoc="<p id=x>SECRETTEXT iframe ${ANSWER}</p>"></iframe>`,
    setup: async (p) => { await p.waitForTimeout(500); await p.evaluate(() => { const d = (document.getElementById('f') as HTMLIFrameElement).contentDocument!; const r = d.createRange(); r.selectNodeContents(d.getElementById('x')!); d.getSelection()!.removeAllRanges(); d.getSelection()!.addRange(r); }); },
    expect: { refused: /Nothing is selected/ } },
  { name: 'PRIV more than 600 characters', html: `<h1>Help</h1><p id="a">${(ANSWER + ' ').repeat(12)}</p>`, select: '#a', expect: { refused: /longer than 600 characters/ } },
  { name: 'PRIV select element inside', html: `<h1>Help</h1><div id="a"><p>${ANSWER}</p><select><option>SECRETTEXT</option></select></div>`, select: '#a', expect: { refused: /form fields, editable text/ } },
  { name: 'PRIV closed <details> content', html: `<h1>Help</h1><div id="a"><p>${ANSWER}</p><details><summary>More</summary><p>SECRETTEXT hidden detail</p></details></div>`, select: '#a', expect: { refused: /not clearly visible/ } },
  { name: 'PRIV designMode page', html: `<h1>Help</h1><p id="a">${ANSWER} SECRETTEXT typed</p>`, select: '#a', setup: (p) => p.evaluate(() => { document.designMode = 'on'; }), expect: { refused: /form fields, editable text/ } },
  { name: 'PRIV aria-hidden text (fail closed)', html: `<h1>Help</h1><p id="a" aria-hidden="true">${ANSWER}</p>`, select: '#a', expect: { refused: /not clearly visible/ } },
];

for (const c of cases) {
  test(`F08 attack: ${c.name}`, async () => {
    const page = await openStore('trial-annual-c');
    const { panel, errors } = await openPanel();
    await checkStore(panel);
    const crash = panel.locator('.sd-crash').first();
    const watched = await crash.innerText();
    await page.goto(`${SHOP}/u/help/structure.html`);
    const before = await keptAfterLeaving(panel, crash, watched); // F19: kept, but no longer watched
    await page.evaluate((html) => { document.body.innerHTML = html; }, c.html); // test-authored synthetic markup
    if (c.select) await page.evaluate((sel) => { const r = document.createRange(); r.selectNodeContents(document.querySelector(sel)!); const s = document.getSelection()!; s.removeAllRanges(); s.addRange(r); }, c.select);
    if (c.setup) await c.setup(page);
    await page.waitForTimeout(200);
    const shown = await press(panel);
    if ('refused' in c.expect) {
      expect(shown, 'nothing is offered for use').toBeNull();
      const out = await outcome(panel);
      expect(out).toMatch(c.expect.refused);
      expect(out).not.toMatch(LEAK);
      expect(await crash.innerText()).toBe(before);
    } else {
      expect(shown, 'the exact text is shown before use').not.toBeNull();
      expect(shown).not.toMatch(LEAK);
      await hunter(panel).getByRole('button', { name: 'Use this text' }).click();
      const out = await outcome(panel);
      expect(out).toContain(shown ?? '');
      if ('used' in c.expect) expect(out).toMatch(/^Used the text shown \(from another page on this site\)/);
      else {
        expect(out).toMatch(/^Not used:/);
        expect(out).toMatch(c.expect.notUsed);
        expect(out).toContain('The result is unchanged.');
        expect(await crash.innerText()).toBe(before);
      }
    }
    expect(await panel.locator('#root').innerText()).not.toMatch(LEAK);
    expect(errors).toEqual([]);
  });
}

test('F08 attack: a page-made selection (no user action) is shown first and Cancel uses nothing', async () => {
  const page = await openStore('trial-annual-c');
  const { panel, errors } = await openPanel();
  await checkStore(panel);
  const crash = panel.locator('.sd-crash').first();
  const watched = await crash.innerText();
  await page.goto(`${SHOP}/u/help/structure.html`);
  const before = await keptAfterLeaving(panel, crash, watched); // F19: kept, but no longer watched
  await page.evaluate((a) => {
    document.body.innerHTML = `<h1>Help centre</h1><p id="a">${a}</p>`;
    const r = document.createRange(); r.selectNodeContents(document.getElementById('a')!); document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(r);
  }, ANSWER);
  expect(await press(panel)).toBe(ANSWER);
  await hunter(panel).getByRole('button', { name: 'Cancel' }).click();
  await expect(hunter(panel).getByText('Nothing was used.')).toBeVisible();
  expect(await crash.innerText()).toBe(before);
  expect(errors).toEqual([]);
});

test('F08 review #2: a same-path route change (hash) after the check is refused, never re-read into a fresh result', async () => {
  const page = await openStore('trial-annual-c');
  const { panel, errors } = await openPanel();
  await checkStore(panel);
  const crash = panel.locator('.sd-crash').first();
  const before = (await crash.innerText()).replace(/\s+/g, ' ');
  await page.evaluate(() => { location.hash = '#s=stream-monthly-a'; });
  await expect(page.getByText('Fictional Stream Box').first()).toBeVisible();
  await page.evaluate((a) => {
    const p = document.createElement('p'); p.id = 'sd-test-answer'; p.textContent = a; document.querySelector('h1')!.after(p);
    const r = document.createRange(); r.selectNodeContents(p); document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(r);
  }, ANSWER);
  expect(await press(panel)).toBe(ANSWER);
  await hunter(panel).getByRole('button', { name: 'Use this text' }).click();
  const out = await outcome(panel);
  expect(out).toContain('Couldn’t use the selection: the page changed since it was checked');
  expect(out).toContain('Check this page');
  // The shown result is still the (now stale) checkout that was checked — never silently swapped.
  expect((await crash.innerText()).replace(/\s+/g, ' ')).not.toContain('Stream');
  expect(before).not.toContain('Stream');
  await expect(panel.getByText(`Read: ${STORE_TITLE}`).or(panel.getByText('The page changed since it was read', { exact: false })).first()).toBeVisible();
  expect(errors).toEqual([]);
});
