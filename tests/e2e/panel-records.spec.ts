/**
 * Lane A panel e2e, step 4 "Keep a record" (F17, F18, F37 thin, F42 thin). Real Chromium, real
 * unpacked TEST build (strict extension CSP + Trusted Types + boot.ts link guard), real content
 * script, real @sd/extract rules, real pure engine, real @sd/records (in-memory store: encrypted
 * persistence stays off until owner verification). No fakes. All events recorded here are labelled
 * user reports; the fixture merchant is fictional.
 */
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { launch, teardown, openFixture, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
/** UTC calendar date `days` after `from`, as the <input type=date> value. */
const utcDay = (from: Date, days: number): string => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + days)).toISOString().slice(0, 10);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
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

test('save a record → user-reported charges reconciled → draft → .ics download; zero egress; axe clean', async () => {
  await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel();

  // Existing capture + intent flow (as in panel-flow.spec.ts).
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await select.selectOption({ label: `${TITLE} — http://shop.sd-fixture.test` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.getByText('Conflicts with what you asked for').first()).toBeVisible();

  // Save → the receipt section: locked snapshot + empty timeline + reminder.
  const savedAt = new Date();
  await panel.getByRole('button', { name: 'Save a record on this device' }).click();
  await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
  const rec = panel.getByRole('region', { name: 'Your record' });
  await expect(rec).toBeVisible();
  await expect(rec.getByText('Locked when you saved it', { exact: false })).toBeVisible();
  await expect(rec.getByText('Repeating charge: $119.88 every year')).toBeVisible();
  await expect(rec.getByText('Nothing recorded since saving')).toBeVisible();
  await expect(panel.getByText('Records are kept in this panel’s memory only', { exact: false })).toBeVisible();

  // A user-reported cancellation request: never shown as done.
  await rec.getByRole('button', { name: 'I requested cancellation' }).click();
  await expect(rec.getByText('Cancel requested (not yet confirmed)').first()).toBeVisible();
  await expect(rec.getByText('You reported: you requested cancellation')).toBeVisible();

  // A user-reported charge equal to the disclosed renewal, on the renewal day (trial = 7 days, UTC).
  await rec.getByLabel('Amount (US dollars)').fill('119.88');
  await rec.getByLabel('Charge date').fill(utcDay(savedAt, 7));
  await rec.getByRole('button', { name: 'I saw a charge' }).click();
  await expect(rec.getByText('Charge seen: matches terms').first()).toBeVisible();
  await expect(rec.getByText('Compared with the terms you saved: this matches', { exact: false })).toBeVisible();
  await expect(rec.getByText('Compared with what you asked for: it doesn’t fit', { exact: false })).toBeVisible();
  const renewalEntry = rec.locator('li.sd-receipt__entry', { hasText: '$119.88' });

  // F37 consistent path: the disclosed renewal gets a confirm-only draft; a false claim can't be approved.
  await renewalEntry.getByRole('button', { name: 'Ask the merchant about this charge' }).click();
  const draft = rec.getByLabel('Message you can copy (Square Deal does not send it)');
  await expect(draft).toHaveValue(/It appears to match the terms I saved at purchase\./);
  await expect(draft).not.toHaveValue(/doesn't match|never|not disclosed/);
  // The saved site name is not a merchant display name: the draft says "this merchant" and quotes the plan label.
  await expect(draft).toHaveValue(/I am writing about the plan "[^"]+" that I bought from this merchant on /);
  await expect(draft).not.toHaveValue(/sd-fixture/);
  const copyBtn = rec.getByRole('button', { name: 'Copy', exact: true });
  await expect(copyBtn).toBeDisabled();
  const original = await draft.inputValue();
  await draft.fill(`${original}\nYou never disclosed the renewal.`);
  await expect(rec.getByText('This text can’t be approved', { exact: false })).toBeVisible();
  await expect(rec.getByRole('button', { name: 'Approve this text' })).toBeDisabled();
  await expect(copyBtn).toBeDisabled();
  await rec.getByRole('button', { name: 'Start again' }).click();
  await expect(draft).toHaveValue(original);

  // An unexplained charge: this page leaves terms unclear, so it can't be matched (never an accusation).
  await rec.getByLabel('Amount (US dollars)').fill('5.00');
  await rec.getByLabel('Charge date').fill(utcDay(savedAt, 2));
  await rec.getByRole('button', { name: 'I saw a charge' }).click();
  await expect(rec.getByText("Charge seen: can't be matched yet").first()).toBeVisible();
  await rec.locator('li.sd-receipt__entry', { hasText: '$5.00' }).getByRole('button', { name: 'Ask the merchant about this charge' }).click();
  await expect(draft).toHaveValue(/I noticed a charge of \$5\.00 on .* and I could not match it to the purchase I saved\./);
  // F37 approve → frozen → edit → re-approve; Copy only for the approved text.
  await expect(draft).toHaveJSProperty('readOnly', false);
  await expect(copyBtn).toBeDisabled();
  await rec.getByRole('button', { name: 'Approve this text' }).click();
  await expect(rec.getByText('Approved and frozen.', { exact: false })).toBeVisible();
  await expect(draft).toHaveJSProperty('readOnly', true);
  await expect(copyBtn).toBeEnabled();
  await rec.getByRole('button', { name: 'Edit text' }).click();
  const unresolvedText = await draft.inputValue();
  await draft.fill(unresolvedText.replace('\n\nThank you.', ''));
  await expect(rec.getByText('Changed since you approved it. Approve it again to copy.')).toBeVisible();
  await expect(copyBtn).toBeDisabled();
  await rec.getByRole('button', { name: 'Approve again' }).click();
  await expect(copyBtn).toBeEnabled();
  await expect(draft).toHaveJSProperty('readOnly', true);
  const reconText = await rec.innerText();
  expect(reconText).not.toMatch(/fraud|scam|illegal|\bcancell?ed\b/i);
  console.log(`[observation] receipt pills: ${(await rec.locator('.sd-receipt__pills').innerText()).replace(/\s+/g, ' ')}`);

  // Calendar reminder download (blob: from the extension's own origin, allowed by the boot.ts guard).
  const [dl] = await Promise.all([
    panel.waitForEvent('download'),
    rec.getByRole('button', { name: 'Download calendar reminder (.ics)' }).click(),
  ]);
  expect(dl.suggestedFilename()).toBe('square-deal-cancel-reminder.ics');
  expect(dl.url().startsWith(`blob:chrome-extension://${e.id}/`)).toBe(true);
  const file = await dl.path();
  const ics = readFileSync(file, 'utf8');
  expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
  expect(ics).toMatch(/\r\nDTSTART:\d{8}T\d{6}Z\r\n/);
  expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  expect(ics).not.toMatch(/URL|ATTACH|ATTENDEE|ORGANIZER|SDCANARY/);
  console.log(`[observation] ics DTSTART: ${/DTSTART:(\S+)/.exec(ics)?.[1]}`);

  // F17: "I saw a cancellation confirmation" (a user report, dated before the renewal day) advances the
  // effective state; a duplicate click collapses to one entry. F18: the renewal charge after it is no
  // longer "matches terms".
  await expect(rec.getByText('Cancellation deadline by the saved terms', { exact: false })).toBeVisible();
  await rec.getByLabel('When it happened (optional)').fill(utcDay(savedAt, 5));
  await rec.getByRole('button', { name: 'I saw a cancellation confirmation' }).click();
  await expect(rec.getByText('You reported a cancellation confirmation').first()).toBeVisible();
  await expect(rec.getByText('Cancel requested (not yet confirmed)')).toHaveCount(0);
  await expect(rec.getByText('Cancellation confirmation seen on a page')).toHaveCount(0);
  await expect(rec.locator('[data-event-kind="CANCEL_EFFECTIVE_OBSERVED"]')).toHaveCount(1);
  await rec.getByLabel('When it happened (optional)').fill(utcDay(savedAt, 5));
  await rec.getByRole('button', { name: 'I saw a cancellation confirmation' }).click();
  await expect(rec.getByText('You already reported this. Your record is unchanged.')).toBeVisible();
  await expect(rec.locator('[data-event-kind="CANCEL_EFFECTIVE_OBSERVED"]')).toHaveCount(1);
  await expect(renewalEntry.getByText('Charge seen: matches terms')).toHaveCount(0);
  await expect(renewalEntry.getByText('it is dated after the cancellation confirmation you reported', { exact: false })).toBeVisible();
  console.log(`[observation] receipt pills after the reported confirmation: ${(await rec.locator('.sd-receipt__pills').innerText()).replace(/\s+/g, ' ')}`);

  const shots = process.env.SD_PANEL_SHOTS;
  if (shots) await panel.screenshot({ path: `${shots}/panel-records.png`, fullPage: true });

  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);

  await panel.waitForTimeout(1500);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  const bad = e.sink.hits.filter((h) => h.bytes.toString('latin1').includes('SDCANARY') || h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h)));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.filter((u) => u.bytes.toString('latin1').includes('SDCANARY'))).toEqual([]);
  const unexpected = e.fixtures.requests.filter((r) => !/^shop\.sd-fixture\.test\/(panel-honest-trial\.html|fixture\.css|favicon\.ico)$/.test(r));
  expect(unexpected).toEqual([]);
});

test('the boot.ts guard still cancels an external link click in the real panel', async () => {
  const { panel, errors } = await openPanel();
  const prevented = await panel.evaluate(() => {
    const a = document.createElement('a');
    a.href = 'https://merchant.example.test/account';
    a.setAttribute('download', 'x.ics');
    document.body.append(a);
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
    a.dispatchEvent(ev);
    a.remove();
    return ev.defaultPrevented;
  });
  expect(prevented).toBe(true);
  expect(errors).toEqual([]);
  await panel.close();
});
