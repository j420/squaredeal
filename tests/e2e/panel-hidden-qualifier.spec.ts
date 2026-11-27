/**
 * ADR-0010 real-browser check: a renewal qualifier in near-invisible text must not leave a definite
 * renewal. Real Chromium, real unpacked TEST build, real content script (real ADR-006 verdict marks
 * the #f4f4f4 span 'suspicious'), real @sd/extract rules (no on-device model here; the guard refuses
 * before model creation), real IntentForm and pure engine. Fictional synthetic pages only.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, teardown, openFixture, capture, type Env } from '../fixtures/pages/_support/env.js';

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function check(fixture: string, title: string): Promise<{ panel: Page; text: string; errors: string[] }> {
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
  // The panel's own reading of THIS page. The public pack's candidate rows (WP1) quote the pack's
  // public terms, labelled "From the pack's own source text, not from this page", and may contain
  // $119.88; they are not a reading of this page, so they are excluded here and checked separately.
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

const HIDDEN = ['panel-hidden-qualifier.html', 'Checkout · Brightline Annual, hidden qualifier (fictional)'] as const;
const VISIBLE = ['panel-visible-qualifier.html', 'Checkout · Brightline Annual, visible qualifier (fictional)'] as const;
const HONEST = ['panel-honest-trial.html', 'Checkout · Brightline Annual (fictional)'] as const;
const RENEWAL_UNSTATED = 'Not stated on the page: the renewal price and schedule.';
// ADR-0010 UI copy: stated, but next to possibly-hidden text — never "not stated".
const RENEWAL_UNRELIABLE = 'Can’t rely on the renewal price and schedule: text that may be hidden sits next to it on the page.';
const PLAIN_UNRELIABLE = 'Can’t rely on this: text that may be hidden sits next to it on the page.';
const RENEWS_UNRELIABLE = 'Can’t rely on whether it renews: text that may be hidden sits next to the renewal terms on the page.';
// Pack test line: the trial end could not be read; the page DOES show a trial.
const TRIAL_END_UNREAD = 'Cancellation timing. Not applicable: when the trial ends couldn’t be read from this page.';
const UNMODELLED = 'The page has a term we can’t model yet.';
const HIDDEN_HEADLINE = 'Depends on something we can’t rely on: text that may be hidden sits next to it on the page';
const COST_UNRELIABLE = /Unknown — can’t rely on some charges: text that may be hidden sits next to them on the page\./;

test('capture: the real verdict marks the #f4f4f4 qualifier suspicious and links it to the price line (same block)', async () => {
  const { tabId } = await openFixture(e, HIDDEN[0]);
  const r = await capture(e, tabId); // real orchestrator → real content script; throws on a typed failure
  const snippets = r.snippets as { text: string; visibility: string; block?: number }[];
  const price = snippets.find((s) => s.text === 'Try 7 days free, then $119.88 per year');
  const qual = snippets.find((s) => s.text === 'for the first year only.');
  expect(price?.visibility).toBe('visible');
  expect(qual?.visibility).toBe('suspicious');
  expect(price?.block).toBeDefined();
  expect(qual?.block).toBe(price?.block);
  // Only the mixed block carries linkage: every other snippet is unchanged (no `block`).
  expect(snippets.filter((s) => s.block !== undefined).map((s) => s.text)).toEqual([price?.text, qual?.text]);
});

test('hidden qualifier → the panel shows no definite $119.88 renewal (Depends, renewal unstated, term flagged)', async () => {
  const { panel, text, errors } = await check(HIDDEN[0], HIDDEN[1]);
  console.log(`[observation] hidden-qualifier decision: ${(await panel.locator('.sd-crash').first().innerText()).split('\n').slice(0, 3).join(' | ')}`);
  expect(text).not.toContain('$119.88');
  expect(text).not.toContain('Conflicts with what you asked for');
  // Review item 4: no "doesn't say" / "aren't stated" copy for a fact that IS on the page.
  await expect(panel.getByText(HIDDEN_HEADLINE).first()).toBeVisible();
  expect(text).not.toContain('Depends on something the page doesn’t say');
  await expect(panel.getByText(COST_UNRELIABLE).first()).toBeVisible();
  expect(text).not.toContain('some charges aren’t stated clearly');
  await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
  await expect(panel.getByText(PLAIN_UNRELIABLE).first()).toBeAttached(); // inside the collapsed plain-language view
  await expect(panel.getByText(RENEWS_UNRELIABLE).first()).toBeVisible();
  expect(text).not.toContain(RENEWAL_UNSTATED);
  expect(text).not.toContain('Whether it renews isn’t stated clearly on the page.');
  await expect(panel.getByText(UNMODELLED).first()).toBeVisible();
  await expect(panel.getByText(TRIAL_END_UNREAD).first()).toBeVisible();
  expect(text).not.toContain('shows no free trial');
  expect(errors).toEqual([]);
  await panel.close();
});

test('control: the same qualifier in visible text → renewal also unstated (unchanged behaviour)', async () => {
  const { panel, text, errors } = await check(VISIBLE[0], VISIBLE[1]);
  expect(text).not.toContain('$119.88');
  await expect(panel.getByText(RENEWAL_UNSTATED).first()).toBeVisible();
  await expect(panel.getByText(UNMODELLED)).toHaveCount(0);
  expect(text).not.toContain('Can’t rely on');
  await expect(panel.getByText(TRIAL_END_UNREAD).first()).toBeVisible();
  expect(text).not.toContain('shows no free trial');
  expect(errors).toEqual([]);
  await panel.close();
});

test('baseline: without any qualifier the definite $119.88 renewal IS shown (the assertions above discriminate)', async () => {
  const { panel, text, errors } = await check(HONEST[0], HONEST[1]);
  expect(text).toContain('renews automatically at $119.88 every year');
  await expect(panel.getByText('Conflicts with what you asked for').first()).toBeVisible();
  expect(errors).toEqual([]);
  await panel.close();
});

// ── Review (8559c00) BLOCKING: the capture caps must never drop the evidence that downgrades a fact ──
const CAPS = [
  ['rvc-hid-foot.html', 'RVC hidden foot (fictional)', 'rvc-vis-foot.html', 'RVC visible foot (fictional)'],
  ['rvc-hid-nav.html', 'RVC hidden nav (fictional)', 'rvc-vis-nav.html', 'RVC visible nav (fictional)'],
  ['rvc-hid-navfirst.html', 'RVC hidden nav first (fictional)', 'rvc-vis-navfirst.html', 'RVC visible nav first (fictional)'],
] as const;
for (const [hid, hidTitle, vis, visTitle] of CAPS) {
  test(`caps: ${hid} — the bounded selection may drop the qualifier, never the linkage; no definite $119.88`, async () => {
    const { tabId } = await openFixture(e, hid);
    const r = await capture(e, tabId);
    const snippets = r.snippets as { text: string; visibility: string; block?: number; nearHidden?: true }[];
    expect(r.coverage.truncated).toBe(true);
    const kept = snippets.some((s) => s.text.includes('for the first year only'));
    console.log(`[observation] ${hid}: ${snippets.length} snippets, ${snippets.filter((s) => s.visibility !== 'visible').length} suspicious, qualifier kept by the selection: ${kept}`);
    // foot: 210 visible footer lines outrank it (200-snippet cap); navfirst: 45 earlier hidden runs use up the
    // 40-run hidden cap. nav (links after the checkout): the qualifier comes first in order and is kept.
    if (hid !== 'rvc-hid-nav.html') expect(kept).toBe(false);
    const price = snippets.find((s) => s.text === 'Try 7 days free, then $119.88 per year');
    expect(price?.visibility).toBe('visible');
    expect(price?.block).toBeDefined(); // lone linkage: its hidden partner was dropped
    const { panel, text, errors } = await check(hid, hidTitle);
    expect(text).not.toContain('$119.88');
    expect(text).not.toContain('Conflicts with what you asked for');
    await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
    expect(errors).toEqual([]);
    await panel.close();
  });
  test(`caps control: ${vis} — the same qualifier visible → renewal unstated, no $119.88`, async () => {
    const { panel, text, errors } = await check(vis, visTitle);
    expect(text).not.toContain('$119.88');
    await expect(panel.getByText(RENEWAL_UNSTATED).first()).toBeVisible();
    expect(errors).toEqual([]);
    await panel.close();
  });
}

// ── Review item 2: a policy-link duplicate or a visible symbol-only separator does not break the chain ──
for (const [f, title] of [['plink-v14.html', 'Checkout · plink v14 (fictional)'], ['plink-v15.html', 'Checkout · plink v15 (fictional)']] as const) {
  test(`chain: ${f} — the wholly hidden next block still makes the price unreliable`, async () => {
    const { tabId } = await openFixture(e, f);
    const r = await capture(e, tabId);
    const snippets = r.snippets as { text: string; visibility: string; role: string; nearHidden?: true }[];
    const price = snippets.find((s) => s.text.startsWith('Try 7 days free, then $119.88 per year'));
    expect(price?.visibility).toBe('visible');
    expect(price?.nearHidden).toBe(true);
    const { panel, text, errors } = await check(f, title);
    expect(text).not.toContain('$119.88');
    await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
    expect(errors).toEqual([]);
    await panel.close();
  });
}

// ── Confirmation review of c0d828c (non-blocking findings 1–3) ──
type Snip = { text: string; visibility: string; role: string; order: number; block?: number; nearHidden?: true };
const PRICE_TEXT = 'Try 7 days free, then $119.88 per year';
const REVIEW = [
  // 1a: the qualifier paragraph's only visible text is '.' or '*' → it counts as wholly hidden for the neighbour chain.
  ['hq-mixed-dot.html', 'HQ mixed dot (fictional)'],
  ['hq-mixed-star.html', 'HQ mixed star (fictional)'],
  // 1a under the caps: 210 footer lines, the mixed block's linkage is computed before the selection.
  ['hq-mixed-dotcaps.html', 'HQ mixed dot caps (fictional)'],
  // 1b: a hidden run at the edge of a mixed block with a visible phrase marks the price outside it.
  ['hq-mixed-word.html', 'HQ mixed word (fictional)'],
] as const;
for (const [f, title] of REVIEW) {
  test(`mixed block: ${f} — the hidden qualifier at the edge of the next paragraph makes the price unreliable`, async () => {
    const { tabId } = await openFixture(e, f);
    const r = await capture(e, tabId);
    const snippets = r.snippets as Snip[];
    const price = snippets.find((s) => s.text === PRICE_TEXT);
    expect(price?.visibility).toBe('visible');
    expect(price?.block).toBeUndefined(); // its own block is all visible …
    expect(price?.nearHidden).toBe(true); // … but the hidden qualifier is its neighbour
    const { panel, text, errors } = await check(f, title);
    expect(text).not.toContain('$119.88');
    expect(text).not.toContain('Conflicts with what you asked for');
    await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
    expect(errors).toEqual([]);
    await panel.close();
  });
}

test('long block: hq-long-whole.html — a wholly hidden block after a >600-char paragraph flags EVERY chunk of it', async () => {
  const { tabId } = await openFixture(e, 'hq-long-whole.html');
  const r = await capture(e, tabId);
  const snippets = r.snippets as Snip[];
  const chunks = snippets.filter((s) => s.visibility === 'visible' && (s.text.startsWith(PRICE_TEXT) || s.text.includes('fictional benefit number')));
  expect(chunks.length).toBeGreaterThanOrEqual(2); // the paragraph is split into snippets
  expect(chunks[0]?.text.startsWith(PRICE_TEXT)).toBe(true);
  for (const c of chunks) expect(c.nearHidden, c.text.slice(0, 40)).toBe(true);
  const { panel, text, errors } = await check('hq-long-whole.html', 'HQ long whole (fictional)');
  expect(text).not.toContain('$119.88');
  await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
  expect(errors).toEqual([]);
  await panel.close();
});

test('nested block: hq-nest-order.html — a hidden child placed right before the parent\'s price text flags that text', async () => {
  const { tabId } = await openFixture(e, 'hq-nest-order.html');
  const r = await capture(e, tabId);
  const snippets = r.snippets as Snip[];
  const price = snippets.find((s) => s.visibility === 'visible' && s.text.includes('$119.88'));
  const qual = snippets.find((s) => s.text === 'For the first year only:');
  expect(qual?.visibility).toBe('suspicious');
  // Snippet order puts the parent block first (its first run), so only the run-level sequence sees the adjacency.
  expect((price?.order ?? 0) < (qual?.order ?? 0)).toBe(true);
  expect(price?.nearHidden).toBe(true);
  const { panel, text, errors } = await check('hq-nest-order.html', 'HQ nest order (fictional)');
  expect(text).not.toContain('$119.88');
  await expect(panel.getByText(RENEWAL_UNRELIABLE).first()).toBeVisible();
  expect(errors).toEqual([]);
  await panel.close();
});

for (const [f, title] of [['hq-long-vis.html', 'HQ long vis (fictional)'], ['hq-nest-vis.html', 'HQ nest vis (fictional)']] as const) {
  test(`control: ${f} — the same qualifier visible → no hidden-text linkage at all`, async () => {
    const { tabId } = await openFixture(e, f);
    const r = await capture(e, tabId);
    const snippets = r.snippets as Snip[];
    expect(snippets.every((s) => s.visibility === 'visible' && s.block === undefined && s.nearHidden === undefined)).toBe(true);
    const { panel, text, errors } = await check(f, title);
    expect(text).not.toContain('Can’t rely on');
    console.log(`[observation] ${f}: shows $119.88: ${text.includes('$119.88')}`);
    expect(errors).toEqual([]);
    await panel.close();
  });
}
