/**
 * F40 (WP2) — fake adapter, not real inference. Real Chromium, real unpacked TEST build (strict CSP
 * + Trusted Types), real content.js capture of the synthetic fictional checkout, real @sd/extract
 * rules, real controller and real panel UI. ONLY the local model port is the CI fake adapter
 * (test-pages/fake-local-port.ts, enabled by `?sdFakeLocal=`), which returns what the real guard
 * returns when the SDK reports a non-local source (verified for the guard itself in
 * packages/ai-local/test/source-mismatch.browser-sdk.test.ts). No model runs here.
 *
 * Asserts: no device label, no silent "Rules only"; an explicit discard label instead; the privacy
 * meter counts the discarded result; the page says the fake is active; zero egress.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, teardown, openFixture, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function openPanel(query: string): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html${query}`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}

async function checkFixture(panel: Page): Promise<void> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  const option = select.locator('option', { hasText: TITLE });
  await expect(option).toHaveCount(1);
  await select.selectOption({ label: (await option.textContent()) ?? '' });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
}

const CASES = [
  { mode: 'in_cloud', label: 'Cloud — not expected here', what: "SDK inferenceSource 'in_cloud' (guard discards it)" },
  { mode: 'undefined', label: 'Unknown source', what: 'SDK inferenceSource undefined (guard discards it)' },
  { mode: 'bypass_in_cloud', label: 'Cloud — not expected here', what: "a non-local ok:true as if the guard were bypassed" },
] as const;

for (const c of CASES) {
  test(`F40 fake adapter, not real inference: ${c.what} → "${c.label}", never a device label or a silent "Rules only"; zero egress`, async () => {
    await openFixture(e, FIXTURE);
    const { panel, errors } = await openPanel(`?sdFakeLocal=${c.mode}`);
    await expect(panel.getByRole('note').filter({ hasText: 'TEST BUILD — fake local adapter, not real inference' })).toHaveText(`TEST BUILD — fake local adapter, not real inference (mode: ${c.mode})`);
    const hitsBefore = e.sink.hits.length;

    await checkFixture(panel);
    const lane = panel.locator('.sd-lane').filter({ hasText: 'On this device' });
    await expect(lane.locator('.sd-lane__label')).toHaveText(c.label);
    await expect(lane.locator('.sd-lane__detail')).toContainText('discarded; what you see comes from fixed rules only');
    await expect(panel.getByText('Gemini Nano on this device')).toHaveCount(0);
    await expect(panel.getByText('Rules only', { exact: true })).toHaveCount(0);
    await expect(panel.locator('.sd-lane--device')).toHaveCount(0);
    // F39 meter: the discarded run is counted as such, not as an on-device run.
    await expect(panel.getByText('1 answer thrown away because it didn’t come from this device')).toBeVisible();
    await expect(panel.getByText('0 AI checks ran on this device')).toBeVisible();

    await panel.waitForTimeout(500);
    expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
    const bad = e.sink.hits.slice(hitsBefore).filter((h) => h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h)));
    expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
    await panel.close();
  });
}

const FAILED = [
  { mode: 'timeout', note: 'On-device AI: Not used: the model took too long. Results come from fixed rules only, or aren’t available.', run: /^Stopped: the on-device model took too long, so there was no answer: \d+ bytes of page text given to the AI \(.+\)\. It took \d+ ms\.$/ },
  { mode: 'sdk_error', note: 'On-device AI: Not used: the on-device model reported an error. Results come from fixed rules only, or aren’t available.', run: /^Stopped: the on-device model reported an error, so there was no answer: \d+ bytes of page text given to the AI \(.+\)\. It took \d+ ms\.$/ },
] as const;

for (const c of FAILED) {
  test(`F40/F39 fake adapter, not real inference: a ${c.mode} is shown as a model note (lane "Rules only", no device label) and the meter says it stopped, with its duration; zero egress`, async () => {
    await openFixture(e, FIXTURE);
    const { panel, errors } = await openPanel(`?sdFakeLocal=${c.mode}&sdFakeDelayMs=50`);
    await expect(panel.getByRole('note').filter({ hasText: 'TEST BUILD — fake local adapter, not real inference' })).toHaveText(`TEST BUILD — fake local adapter, not real inference (mode: ${c.mode})`);
    const hitsBefore = e.sink.hits.length;
    await checkFixture(panel);
    await expect(panel.getByTestId('model-note')).toHaveText(c.note);
    const lane = panel.locator('.sd-lane').filter({ hasText: 'On this device' });
    await expect(lane.locator('.sd-lane__label')).toHaveText('Rules only');
    await expect(panel.getByText('Gemini Nano on this device')).toHaveCount(0);
    const meter = panel.locator('.sd-privacy');
    await expect(meter.locator('.sd-privacy__runs li')).toHaveText([c.run]);
    await expect(meter.getByText('1 AI check stopped with no answer (too slow or an error)')).toBeVisible();
    await expect(meter.getByText('0 answers thrown away because they didn’t come from this device')).toBeVisible();
    await panel.waitForTimeout(300);
    expect(errors).toEqual([]);
    const bad = e.sink.hits.slice(hitsBefore).filter((h) => h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h)));
    expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
    await panel.close();
  });
}

test('F39 fake adapter, not real inference: the meter lists the call with its source and per-field byte sizes (no text); Clear log empties it and sends nothing', async () => {
  await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel('?sdFakeLocal=in_cloud');
  await checkFixture(panel);
  const meter = panel.locator('.sd-privacy');
  const run = meter.locator('.sd-privacy__runs li');
  await expect(run).toHaveCount(1);
  await expect(run).toHaveText(/^Answer said it came from the cloud, so it was thrown away: \d+ bytes of page text given to the AI \((?:[a-z ]+ \d+ bytes?)(?:, [a-z ]+ \d+ bytes?)*\)\. It took \d+ ms\.$/);
  const runText = (await run.textContent()) ?? '';
  console.log(`[observation] meter run line: ${runText}`);
  // Sizes only: no fixture page text, price or address in the meter.
  const meterText = (await meter.innerText());
  for (const leak of ['Brightline', '$', 'http', 'shop.sd-fixture.test']) expect(meterText).not.toContain(leak);
  await expect(meter.getByText('1 answer thrown away because it didn’t come from this device')).toBeVisible();

  const hitsBefore = e.sink.hits.length;
  await meter.getByRole('button', { name: 'Clear log' }).click();
  await expect(meter.getByRole('status')).toHaveText('Cleared this panel’s log. Nothing was sent.');
  await expect(meter.getByText('0 answers thrown away because they didn’t come from this device')).toBeVisible();
  await expect(run).toHaveCount(0);
  await panel.waitForTimeout(300);
  // Browser-operational traffic (e.g. component updates) can reach the sink; nothing AI/Firebase or page-derived may.
  const bad = e.sink.hits.slice(hitsBefore).filter((h) => h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h)));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(errors).toEqual([]);
  await panel.close();
});

test('control: without ?sdFakeLocal the test build uses the real guarded adapter (refuses here) → "Rules only", no fake banner', async () => {
  await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel('');
  await expect(panel.getByText('TEST BUILD — fake local adapter', { exact: false })).toHaveCount(0);
  await checkFixture(panel);
  await expect(panel.locator('.sd-lane').filter({ hasText: 'On this device' }).locator('.sd-lane__label')).toHaveText('Rules only');
  await expect(panel.getByText('0 answers thrown away because they didn’t come from this device')).toBeVisible();
  // F39: the real guard refused before any model object existed → the meter says nothing was handed over.
  await expect(panel.locator('.sd-privacy__runs li')).toHaveText([/^Not run \(on-device AI unavailable\): nothing was given to an AI \(\d+ bytes of page text prepared, then not used\)\. It took \d+ ms\.$/]);
  expect(errors).toEqual([]);
  await panel.close();
});

test('an unknown ?sdFakeLocal value is ignored (no fake, real guard)', async () => {
  await openFixture(e, FIXTURE);
  const { panel } = await openPanel('?sdFakeLocal=on_device');
  await expect(panel.getByText('TEST BUILD — fake local adapter', { exact: false })).toHaveCount(0);
  await checkFixture(panel);
  await expect(panel.locator('.sd-lane').filter({ hasText: 'On this device' }).locator('.sd-lane__label')).toHaveText('Rules only');
  await panel.close();
});
