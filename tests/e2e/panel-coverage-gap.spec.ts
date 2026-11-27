/**
 * ADR-0010 v3.1 coverage gaps, real browser. Worded content the capture does NOT read into snippets
 * makes the page unreliable, under the same page-level rule as hidden text:
 * - contenteditable text, SVG <text>, MathML and shadow-root text;
 * - ::before/::after and attr() content;
 * - readonly field values and broken-image alt.
 * The two visibility-verdict fixes are covered too: legacy clip:rect() and the viewport-edge
 * occlusion check.
 * Each gap or hidden page has a decorative or visible control that stays definite. Real Chromium, real
 * unpacked TEST build, real content script and panel; fictional synthetic pages.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { launch, teardown, openFixture, capture, SHOP, type Env } from '../fixtures/pages/_support/env.js';

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

const titleOf = (f: string): string => (/<title>([^<]*)<\/title>/.exec(readFileSync(`tests/fixtures/pages/${f}`, 'utf8'))?.[1] ?? '').replace('&middot;', '·');

async function check(fixture: string): Promise<{ panel: Page; text: string; errors: string[] }> {
  const title = titleOf(fixture);
  await openFixture(e, fixture);
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('pageerror', (err) => errors.push(err.message));
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await expect(select.locator('option', { hasText: title })).toHaveCount(1);
  await select.selectOption({ label: `${title} — http://shop.sd-fixture.test` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${title}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible({ timeout: 15_000 });
  // The pack's candidate rows quote the PACK's public terms ("not from this page"); they are not a
  // reading of this page and are excluded (same as panel-hidden-qualifier.spec.ts).
  const pack = panel.locator('.sd-pack-tests');
  for (let i = 0; i < await pack.count(); i++) {
    const t = await pack.nth(i).innerText();
    if (t.includes('$119.88')) expect(t).toContain('not from this page');
  }
  const text = await panel.locator('#root').evaluate((root) => {
    const c = root.cloneNode(true) as HTMLElement;
    c.querySelectorAll('.sd-pack-tests').forEach((n) => n.remove());
    document.body.appendChild(c);
    const t = c.innerText;
    c.remove();
    return t;
  });
  return { panel, text, errors };
}

const RENEWAL_UNREAD = 'Can’t rely on the renewal price and schedule: some text on this page couldn’t be read.';
const RENEWAL_HIDDEN = 'Can’t rely on the renewal price and schedule: text that may be hidden is on this page.';
type Cov = { hiddenWordedRuns?: number; unreadWordedContent?: number; truncated: boolean; shadowRootsSkipped?: number; crossOriginFrames: number };

// [page, kind it must be counted as, control or null]
const CASES: [string, 'unread' | 'hidden' | 'incomplete', string | null][] = [
  ['gap-ce.html', 'unread', 'gap-ce-ctl.html'],
  ['gap-ce-hid.html', 'unread', null],
  ['gap-svg.html', 'unread', 'gap-svg-ctl.html'],
  ['gap-svg-hid.html', 'unread', null],
  ['gap-math.html', 'unread', 'gap-math-ctl.html'],
  ['gap-shadow.html', 'unread', 'gap-shadow-ctl.html'],
  ['gap-after.html', 'unread', 'gap-after-ctl.html'],
  ['gap-attr.html', 'unread', null],
  ['gap-input.html', 'unread', 'gap-input-ctl.html'],
  ['gap-alt.html', 'unread', 'gap-alt-ctl.html'],
  ['gap-clip1.html', 'hidden', 'gap-clip1-ctl.html'],
  ['gap-clip5.html', 'hidden', null],
  ['gap-clipsr.html', 'hidden', null],
  // v3.2 (confirmation review of 10290ad, final round)
  ['cov-editinput.html', 'unread', 'cov-editinput-ctl.html'],
  ['cov-textarea.html', 'unread', 'cov-textarea-ctl.html'],
  ['cov-contents.html', 'unread', 'cov-contents-ctl.html'],
  ['cov-quotes.html', 'unread', 'cov-quotes-ctl.html'],
  ['cov-qtag.html', 'unread', null],
  ['cov-ceafter.html', 'unread', 'cov-ceafter-ctl.html'],
  ['cov-fobj.html', 'unread', 'cov-fobj-ctl.html'],
  ['cov-object.html', 'unread', 'cov-object-ctl.html'],
  ['cov-clip2.html', 'hidden', 'cov-clip2-ctl.html'],
  ['cov-clip3.html', 'hidden', null],
  ['cov-ovf2.html', 'hidden', 'cov-ovf2-ctl.html'],
  ['cov-ifsame.html', 'incomplete', 'cov-ifsame-ctl.html'],
  ['cov-ifsrcdoc.html', 'incomplete', null],
  ['cov-ifcross.html', 'incomplete', null],
  ['cov-submit.html', 'unread', 'cov-submit-ctl.html'],
  ['cov-btninput.html', 'unread', null],
  ['cov-placeholder.html', 'unread', 'cov-placeholder-ctl.html'],
  ['cov-imginput.html', 'unread', 'cov-imginput-ctl.html'],
];
// Privacy control: a prefilled personal-data field is never tested and never counts.
const EXTRA_CONTROLS = ['cov-email-ctl.html', 'cov-sensitive-ctl.html'];

for (const [page, kind, ctl] of CASES) {
  test(`${kind}: ${page} — counted; the panel shows no definite $119.88 renewal`, async () => {
    const { tabId } = await openFixture(e, page);
    const r = await capture(e, tabId);
    const cov = r.coverage as Cov;
    if (kind === 'unread') expect(cov.unreadWordedContent ?? 0).toBeGreaterThan(0);
    else if (kind === 'hidden') expect(cov.hiddenWordedRuns ?? 0).toBeGreaterThan(0);
    else expect(cov.truncated || cov.crossOriginFrames > 0).toBe(true);
    // Nothing of the unread content is put into a snippet (contenteditable/input text is never read).
    expect(r.snippets.some((s) => s.text.includes('for the first year only'))).toBe(kind === 'hidden' ? r.snippets.some((s) => s.visibility !== 'visible') : false);
    const { panel, text, errors } = await check(page);
    console.log(`[observation] ${page}: ${(await panel.locator('.sd-crash').first().innerText()).split('\n').slice(0, 3).join(' | ')}`);
    expect(text).not.toContain('renews automatically at $119.88');
    expect(text).not.toContain('Conflicts with what you asked for');
    await expect(panel.getByText(kind !== 'hidden' && (cov.hiddenWordedRuns ?? 0) === 0 ? RENEWAL_UNREAD : RENEWAL_HIDDEN).first()).toBeVisible();
    expect(errors).toEqual([]);
    await panel.close();
  });
  if (ctl) controlTest(ctl);
}
for (const ctl of EXTRA_CONTROLS) controlTest(ctl);

function controlTest(ctl: string): void {
  test(`control: ${ctl} — decorative or visible: nothing counted, the definite renewal stays`, async () => {
    const { tabId } = await openFixture(e, ctl);
    const r = await capture(e, tabId);
    const cov = r.coverage as Cov;
    expect([cov.hiddenWordedRuns, cov.unreadWordedContent, cov.truncated, cov.crossOriginFrames]).toEqual([undefined, undefined, false, 0]);
    const { panel, text, errors } = await check(ctl);
    expect(text).toContain('renews automatically at $119.88');
    expect(text).not.toContain('Can’t rely on');
    expect(errors).toEqual([]);
    await panel.close();
  });
}

// ADR-0010 v3.1: occluded() used to hit-test the last half-pixel of the viewport and mark honest text
// possibly hidden at some window heights (e.g. 710, 746). Honest store scenarios, every 2 px, 700–760.
const HONEST = ['trial-annual-a', 'trial-annual-b', 'stream-monthly-a', 'mealkit-intro-a'];
test('honest store scenarios have no possibly-hidden or unread text at any viewport height 700–760', async () => {
  test.setTimeout(240_000);
  const bad: string[] = [];
  let n = 0;
  for (const s of HONEST) {
    for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
    const page = await e.ctx.newPage();
    await page.goto(`${SHOP}/store/#s=${s}`);
    await page.waitForSelector('[data-sd-demo-controls]');
    const tabId = await e.harness.evaluate((u) => globalThis.__sdCaptureHarness.tabIdFor(u), page.url());
    for (let h = 700; h <= 760; h += 2) {
      await page.setViewportSize({ width: 1280, height: h });
      const r = await capture(e, tabId);
      const cov = r.coverage as Cov;
      const sus = r.snippets.filter((x) => x.visibility !== 'visible').map((x) => x.text);
      if (sus.length || cov.hiddenWordedRuns || cov.unreadWordedContent) bad.push(`${s}@${h}: ${JSON.stringify(sus)} ${JSON.stringify(cov)}`);
      n += 1;
    }
  }
  console.log(`[observation] viewport sweep: ${n} captures, ${bad.length} with possibly-hidden or unread text`);
  expect(bad).toEqual([]);
  expect(n).toBe(HONEST.length * 31);
});
