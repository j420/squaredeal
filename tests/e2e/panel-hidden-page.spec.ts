/**
 * ADR-0010 v3 page-level rule, real browser. Possibly-hidden text with a letter or digit ANYWHERE on
 * the page (unless it is exactly an allowlisted benign phrase) makes every definite fact unknown.
 * Every hidden case has a visible control: the same page with the hidden text shown.
 * - Hidden: the capture counts it (`coverage.hiddenWordedRuns`) and the panel shows no definite
 *   $119.88 renewal, no "Conflicts", and the "Can't rely on" renewal copy.
 * - Control: nothing is counted and the panel never says "Can't rely on".
 * Real Chromium, real unpacked TEST build, real content script and panel; fictional synthetic pages.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { countsAsHiddenText } from '@sd/domain';
import { launch, teardown, openFixture, capture, type Env } from '../fixtures/pages/_support/env.js';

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

const RENEWAL_UNRELIABLE = 'Can’t rely on the renewal price and schedule: text that may be hidden is on this page.';
type Snip = { text: string; visibility: string };
type Cov = { hiddenWordedRuns?: number; truncated: boolean };

// [hidden page, visible control]. Some controls keep ONLY allowlisted hidden text: hv-benign, and
// rvc-vis-nav* with their 45 hidden "(opens in a new tab)" hints.
const PAIRS: [string, string][] = [
  // Review of cfaa4f0: letter footnote marks and lead-in words, digits-only qualifiers, CSS reordering, link duplicates.
  ['hv-supa.html', 'hv-supa-vis.html'],
  ['hv-sup.html', 'hv-sup-vis.html'],
  ['hv-terms.html', 'hv-terms-vis.html'],
  ['hv-note.html', 'hv-note-vis.html'],
  ['hv-hidnum.html', 'hv-hidnum-vis.html'],
  ['hv-plusdigits.html', 'hv-plusdigits-vis.html'],
  ['hv-flexorder.html', 'hv-flexorder-vis.html'],
  ['hv-abs.html', 'hv-abs-vis.html'],
  ['hv-plink.html', 'hv-plink-vis.html'],
  ['hv-plink2.html', 'hv-plink2-vis.html'],
  ['hv-benign-plus.html', 'hv-benign.html'],
  // Earlier rounds, re-checked under the page-level rule.
  ['hr-nestfwd.html', 'hr-nestfwd-vis.html'],
  ['hr-childafter.html', 'hr-childafter-vis.html'],
  ['hr-childbetween.html', 'hr-childbetween-vis.html'],
  ['hr-depth3.html', 'hr-depth3-vis.html'],
  ['hr-depth4.html', 'hr-depth4-vis.html'],
  ['hr-footdigit.html', 'hr-footdigit-vis.html'],
  ['hr-footdigit2.html', 'hr-footdigit2-vis.html'],
  ['hr-footdigit3.html', 'hr-footdigit3-vis.html'],
  ['hr-inlineedge.html', 'hr-inlineedge-vis.html'],
  ['hr-longmid.html', 'hr-longmid-vis.html'],
  ['hq-mixed-dot.html', 'hq-mixed-dot-vis.html'],
  ['hq-mixed-star.html', 'hq-mixed-star-vis.html'],
  ['hq-mixed-word.html', 'hq-mixed-word-vis.html'],
  ['hq-mixed-dotcaps.html', 'hq-mixed-dotcaps-vis.html'],
  ['hq-long-whole.html', 'hq-long-vis.html'],
  ['hq-nest-order.html', 'hq-nest-vis.html'],
  ['plink-v14.html', 'plink-v14-vis.html'],
  ['plink-v15.html', 'plink-v15-vis.html'],
  ['rvc-hid-foot.html', 'rvc-vis-foot.html'],
  ['rvc-hid-nav.html', 'rvc-vis-nav.html'],
  ['rvc-hid-navfirst.html', 'rvc-vis-navfirst.html'],
  ['panel-hidden-qualifier.html', 'panel-visible-qualifier.html'],
];

const controlsSeen = new Set<string>();
for (const [hid, vis] of PAIRS) {
  test(`hidden: ${hid} — counted on the page; the panel shows no definite $119.88 renewal`, async () => {
    const { tabId } = await openFixture(e, hid);
    const r = await capture(e, tabId);
    expect((r.coverage as Cov).hiddenWordedRuns ?? 0).toBeGreaterThan(0);
    const { panel, text, errors } = await check(hid);
    console.log(`[observation] ${hid}: ${(await panel.locator('.sd-crash').first().innerText()).split('\n').slice(0, 3).join(' | ')}`);
    expect(text).not.toContain('renews automatically at $119.88');
    expect(text).not.toContain('Conflicts with what you asked for');
    await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
    expect(errors).toEqual([]);
    await panel.close();
  });
  if (controlsSeen.has(vis)) continue;
  controlsSeen.add(vis);
  test(`control: ${vis} — no hidden text counted, never "may be hidden"`, async () => {
    const { tabId } = await openFixture(e, vis);
    const r = await capture(e, tabId);
    const snippets = r.snippets as Snip[];
    expect((r.coverage as Cov).hiddenWordedRuns).toBeUndefined();
    // Any hidden text left on a control is an allowlisted benign phrase (hv-benign, rvc-vis-nav*), else none.
    const sus = snippets.filter((s) => s.visibility !== 'visible').map((s) => s.text);
    expect(sus.filter((t) => countsAsHiddenText(t))).toEqual([]);
    if (vis === 'hv-benign.html' || vis.startsWith('rvc-vis-nav')) expect(sus.length).toBeGreaterThan(0);
    else expect(sus).toEqual([]);
    const { panel, text, errors } = await check(vis);
    console.log(`[observation] ${vis}: ${(await panel.locator('.sd-crash').first().innerText()).split('\n').slice(0, 3).join(' | ')}; definite $119.88 renewal shown: ${text.includes('renews automatically at $119.88')}`);
    expect(text).not.toContain('may be hidden');
    // ADR-0010 v3.2: a capture cut by the caps (rvc-vis-*, hq-mixed-dotcaps-vis: over 200 snippets) is a known-incomplete
    // capture, so it reads "some text on this page couldn’t be read" instead of a definite result.
    if (r.coverage.truncated) expect(text).toContain('some text on this page couldn’t be read');
    else expect(text).not.toContain('Can’t rely on');
    expect(errors).toEqual([]);
    await panel.close();
  });
}

// ADR-0010 v3.1: at 118ffc1 the occlusion check hit-tested the last half-pixel of the viewport and
// marked the visible nav link "Help topic 14" possibly hidden, which made this honest control "Depends".
test('rvc-vis-nav.html: no visible nav link is marked possibly hidden any more (viewport-edge occlusion fix)', async () => {
  const { tabId } = await openFixture(e, 'rvc-vis-nav.html');
  const r = await capture(e, tabId);
  expect((r.coverage as Cov).hiddenWordedRuns).toBeUndefined();
  expect((r.snippets as Snip[]).filter((s) => s.visibility !== 'visible' && countsAsHiddenText(s.text)).map((s) => s.text)).toEqual([]);
});
