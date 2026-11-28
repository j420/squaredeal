/**
 * F32 security checks for the ONE page-changing path in the content script (T6 + CLAUDE.md "never
 * submit forms or click Buy/Cancel").
 *
 *  1. Static: the shipped content.js still passes every CONTENT_FORBIDDEN pattern (incl. the F32
 *     additions: no synthetic pointer/keyboard/submit events, no form APIs, no unload hooks), has
 *     exactly ONE reference to dispatchEvent and ONE to the `checked` setter, and no direct
 *     `.checked =` assignment, `.click(`, `.submit(` or `requestSubmit`.
 *  2. Runtime: untick + undo on the real built store with a canary in the page URL: zero sink hits
 *     carrying the canary or reaching AI/Firebase hosts beyond the no-extension baseline, the
 *     merchant origin sees only the page load, and the page never sees submit/beforeunload/click.
 */
import { test, expect, chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaptureResultSchema, DisarmResultSchema } from '@sd/domain';
import { startSink, type Hit } from './sink.js';
import { nodeBin } from '../../scripts/node-bin.mjs';
import { launch, teardown, openFixture, startFixtureServer, resolverArgs, SHOP } from '../fixtures/pages/_support/env.js';
// @ts-expect-error -- plain .mjs build helper without type declarations
import { CONTENT_FORBIDDEN } from '../../apps/extension/content.build.mjs';

const CANARY = 'SDCANARY-DISARM';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const count = (s: string, re: RegExp): number => (s.match(new RegExp(re.source, 'g')) ?? []).length;

test('built content.js: one audited write path — CONTENT_FORBIDDEN clean, one dispatchEvent and one checked-setter reference, no click/submit', () => {
  const js = readFileSync('apps/extension/dist/test/content.js', 'utf8');
  const hits = (CONTENT_FORBIDDEN as RegExp[]).filter((re) => re.test(js)).map(String);
  expect(hits).toEqual([]);
  // The F32 additions are present in the forbidden list (never removed).
  for (const probe of ['new MouseEvent("click")', 'new SubmitEvent("submit")', 'form.reset()', 'addEventListener("beforeunload",f)', 'document.forms'])
    expect((CONTENT_FORBIDDEN as RegExp[]).some((re) => re.test(probe)), probe).toBe(true);
  expect(count(js, /\bdispatchEvent\b/), 'dispatchEvent references').toBe(1);
  expect(count(js, /getOwnPropertyDescriptor\(HTMLInputElement\.prototype,[`"']checked[`"']\)/), 'checked setter lookups').toBe(1);
  expect(js).not.toMatch(/\.checked\s*=[^=]/);
  expect(js).not.toMatch(/\.click\s*\(|\.submit\s*\(|requestSubmit/);
  // The only events the action dispatches are plain input and change.
  expect(js).toMatch(/[`"']input[`"'],\{bubbles:!0,cancelable:!1\}/);
  expect(js).toMatch(/[`"']change[`"'],\{bubbles:!0,cancelable:!1\}/);
  expect(count(js, /\{bubbles:!0,cancelable:!1\}/), 'constructed events').toBe(2);
});

let BASELINE_HOSTS = new Set<string>();
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  const sink = await startSink();
  const fx = await startFixtureServer();
  const dir = mkdtempSync(join(tmpdir(), 'sd-disarm-base-'));
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: resolverArgs(fx.port, sink.port) });
  const p = await ctx.newPage();
  await p.goto(`${SHOP}/store/?ref=${CANARY}#s=trial-annual-g&t=2026-11-26T12%3A00Z&m=none`); await p.waitForTimeout(4000);
  await ctx.close(); await sink.close(); await fx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  BASELINE_HOSTS = new Set(sink.hits.map(hostOf));
});

/** Bounded step: a stall fails with the step's name instead of an anonymous 60 s test timeout. */
async function step<T>(name: string, ms: number, fn: () => Promise<T>): Promise<T> {
  return test.step(name, async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`step "${name}" did not finish within ${ms} ms`)), ms); });
    try { return await Promise.race([fn(), limit]); } finally { clearTimeout(timer); }
  });
}

test('untick + undo on the demo store: zero egress beyond baseline, merchant origin sees only the page load, no submit/beforeunload/click', async () => {
  // The step limits below sum to under this, so a stall always reports its step name first.
  test.setTimeout(120_000);
  const launching = launch();
  let e: Awaited<typeof launching> | undefined;
  try {
    e = await step('launch browser + extension', 20_000, () => launching);
    const env = e;
    const { page, tabId } = await step('open the demo store', 15_000, () => openFixture(env, `store/?ref=${CANARY}#s=trial-annual-g&t=2026-11-26T12%3A00Z&m=none`));
    await step('install submit/beforeunload/click counters', 5_000, () => page.evaluate(() => {
      const g = { submit: 0, beforeunload: 0, click: 0 };
      (window as unknown as { __g: typeof g }).__g = g;
      document.addEventListener('submit', () => { g.submit += 1; }, true);
      window.addEventListener('beforeunload', () => { g.beforeunload += 1; });
      document.addEventListener('click', () => { g.click += 1; }, true);
    }));
    const send = (m: unknown) => env.harness.evaluate(async ([t, msg]) => chrome.tabs.sendMessage(t, msg, { frameId: 0 }), [tabId, m] as const);
    const cap = async () => {
      await env.harness.evaluate(async (t) => { await chrome.scripting.executeScript({ target: { tabId: t, frameIds: [0] }, files: ['content.js'] }); }, tabId);
      return CaptureResultSchema.parse(await send({ type: 'sd.capture', requestId: `req_${randomBytes(8).toString('hex')}` }));
    };
    const msg = (rev: string, controlId: string, op: 'untick' | 'retick') => ({
      type: 'sd.disarm', requestId: `req_${randomBytes(8).toString('hex')}`, token: randomBytes(16).toString('hex'), op, controlId,
      revision: rev, expected: op === 'untick' ? 'checked' : 'unchecked', expiresAt: Date.now() + 20_000,
    });
    const c = await step('inject content.js + capture', 10_000, cap);
    expect(JSON.stringify(c)).not.toContain(CANARY); // query never captured
    const ctl = c.controls.find((x) => x.kind === 'checkbox' && x.state === 'checked');
    expect(ctl).toBeDefined();
    const r1 = DisarmResultSchema.parse(await step('untick', 10_000, () => send(msg(c.revision, ctl!.controlId, 'untick'))));
    expect(r1.status).toBe('performed');
    if (r1.status !== 'performed') throw new Error('not performed');
    expect(JSON.stringify(r1)).not.toContain(CANARY);
    await step('store shows the unticked total', 7_000, () => expect(page.getByTestId('total')).toHaveText('Due today $0.00'));
    const r2 = DisarmResultSchema.parse(await step('retick', 10_000, () => send(msg(r1.after.revision, r1.afterControlId!, 'retick'))));
    expect(r2.status).toBe('performed');
    await step('store shows the reticked total', 7_000, () => expect(page.getByTestId('total')).toHaveText('Due today $4.99'));
    await page.waitForTimeout(2500);

    expect(await page.evaluate(() => (window as unknown as { __g: unknown }).__g)).toEqual({ submit: 0, beforeunload: 0, click: 0 });
    const leaks = env.sink.hits.map((h) => ({ host: hostOf(h), first: h.first, canary: h.bytes.toString('latin1').includes(CANARY) }))
      .filter((h) => h.canary || !BASELINE_HOSTS.has(h.host));
    expect(leaks).toEqual([]);
    expect(env.sink.udp.filter((u) => u.bytes.toString('latin1').includes(CANARY))).toEqual([]);
    const unexpected = env.fixtures.requests.filter((r) => !/^shop\.sd-fixture\.test\/(store\/\?ref=SDCANARY-DISARM|assets\/[A-Za-z0-9_.-]+)$/.test(r));
    expect(unexpected).toEqual([]);
  } finally {
    // If launch itself stalled, tear it down once it settles instead of leaking a running Chrome.
    if (e) { const env = e; await step('close browser', 15_000, () => teardown(env)); }
    else void launching.then(teardown, () => undefined);
  }
});

test('ESLint: page-acting constructs are banned in src/content/** except content/action.ts', () => {
  const probe = [
    'const d = EventTarget.prototype.dispatchEvent;',
    'Reflect.apply(d, document.body, []);',
    "const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')?.set;",
    "(document.getElementById('x') as HTMLInputElement).checked = false;",
    "document.getElementById('x')?.click();",
    'document.forms[0]?.requestSubmit();',
    "document.body.setAttribute('data-x', '1');",
    'export { d, s };',
  ].join('\n');
  const lint = (filename: string): Set<number> => {
    const [cmd, args] = nodeBin('eslint', ['--format', 'json', '--stdin', '--stdin-filename', filename]);
    const r = spawnSync(cmd, args, { input: probe, encoding: 'utf8' });
    if (r.status !== 0 && r.status !== 1) throw new Error(`eslint did not run (status ${r.status}): ${r.error?.message ?? r.stderr}`);
    const msgs = (JSON.parse(r.stdout) as { messages: { line: number; ruleId: string | null }[] }[])[0]!.messages;
    return new Set(msgs.filter((x) => x.ruleId?.startsWith('no-restricted')).map((x) => x.line));
  };
  const other = lint('apps/extension/src/content/__probe__.ts');
  for (let line = 1; line <= 7; line++) expect(other.has(line), `ban fires on probe line ${line}`).toBe(true);
  // No whole-file exemption: the same constructs are flagged in action.ts too…
  const action = lint('apps/extension/src/content/action.ts');
  for (let line = 1; line <= 7; line++) expect(action.has(line), `ban fires in action.ts on probe line ${line}`).toBe(true);
  // …and the real action.ts gets past lint ONLY through five inline, justified disables, each
  // directly above one of the F32 write-site lines.
  const src = readFileSync('apps/extension/src/content/action.ts', 'utf8').split(/\r?\n/);
  const disables = src.map((l, i) => [l, src[i + 1] ?? ''] as const).filter(([l]) => /eslint-disable/.test(l));
  expect(disables).toHaveLength(5);
  for (const [l, next] of disables) {
    expect(l).toMatch(/eslint-disable-next-line no-restricted-(properties|syntax) -- .*F32/);
    expect(next).toMatch(/getOwnPropertyDescriptor\(HTMLInputElement\.prototype, 'checked'\)\?\.set|EventTarget\.prototype\.dispatchEvent|Reflect\.apply\((checkedSetter|eventDispatch), el, /);
  }
});
