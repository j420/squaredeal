/**
 * ADR-0010 single neighbour rule (run sequence, structure-free), real browser. Every possibly-hidden
 * case comes with a visible control: the same page with the qualifier shown.
 * - Hidden: the price snippet carries `block` or `nearHidden`, the capture marks its run data
 *   (`coverage.possiblyHiddenRuns`), and the panel shows no definite $119.88 renewal.
 * - Control: the price carries no linkage, a wholly visible page has no linkage field at all, and the
 *   panel never says "Can't rely on".
 * Real Chromium, real unpacked TEST build, real content script and panel; fictional synthetic pages.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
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

const RENEWAL_UNRELIABLE = 'Can’t rely on the renewal price and schedule: text that may be hidden sits next to it on the page.';
type Snip = { text: string; visibility: string; block?: number; nearHidden?: true };
type Cov = { possiblyHiddenRuns?: number; truncated: boolean };

// [hidden page, visible control]
const PAIRS: [string, string][] = [
  // Confirmation review of a161f85 (block-structure bypasses): nested, child-after, footnote marks.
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
  // Earlier ADR-0010 cases, re-checked under the single rule.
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

for (const [hid, vis] of PAIRS) {
  test(`hidden: ${hid} — the price is linked and the panel shows no definite $119.88 renewal`, async () => {
    const { tabId } = await openFixture(e, hid);
    const r = await capture(e, tabId);
    const snippets = r.snippets as Snip[];
    const cov = r.coverage as Cov;
    expect(cov.possiblyHiddenRuns ?? 0).toBeGreaterThan(0);
    const price = snippets.filter((s) => s.visibility === 'visible' && s.text.includes('$119.88'));
    expect(price.length).toBeGreaterThan(0);
    for (const p of price) expect(p.block !== undefined || p.nearHidden === true, p.text.slice(0, 60)).toBe(true);
    const { panel, text, errors } = await check(hid);
    console.log(`[observation] ${hid}: ${(await panel.locator('.sd-crash').first().innerText()).split('\n').slice(0, 3).join(' | ')}`);
    expect(text).not.toContain('renews automatically at $119.88');
    expect(text).not.toContain('Conflicts with what you asked for');
    await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
    expect(errors).toEqual([]);
    await panel.close();
  });
  test(`control: ${vis} — the qualifier visible: no linkage, never "Can't rely on"`, async () => {
    const { tabId } = await openFixture(e, vis);
    const r = await capture(e, tabId);
    const snippets = r.snippets as Snip[];
    const price = snippets.filter((s) => s.visibility === 'visible' && s.text.includes('$119.88'));
    expect(price.length).toBeGreaterThan(0);
    for (const p of price) expect([p.block, p.nearHidden], p.text.slice(0, 60)).toEqual([undefined, undefined]);
    if (snippets.every((s) => s.visibility === 'visible')) {
      // A wholly visible page: no linkage field and no run-data marker at all.
      expect(snippets.filter((s) => s.block !== undefined || s.nearHidden !== undefined)).toEqual([]);
      expect((r.coverage as Cov).possiblyHiddenRuns).toBeUndefined();
    } else expect(vis).toMatch(/^rvc-vis-nav/); // the caps controls keep 45 hidden nav runs far from the price
    const { panel, text, errors } = await check(vis);
    console.log(`[observation] ${vis}: ${(await panel.locator('.sd-crash').first().innerText()).split('\n').slice(0, 3).join(' | ')}; definite $119.88 renewal shown: ${text.includes('renews automatically at $119.88')}`);
    expect(text).not.toContain('Can’t rely on');
    expect(errors).toEqual([]);
    await panel.close();
  });
}
