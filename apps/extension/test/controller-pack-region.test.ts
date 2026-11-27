/**
 * F21: a region-scoped public pack is applied to the private plan only for the region the USER
 * confirmed (Intent.region), on this device. REAL: pure engine, the shipped fixture pack with
 * scope.region set and its JCS digest recomputed (so it passes the real importer), the importer and
 * packToEngineHints. FAKE: capture/extract ports (they return a synthetic offer). No model runs.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

/** Review #5: every call into the pure engine is recorded (the real functions still run). */
const engineCalls = vi.hoisted(() => [] as { fn: string; args: unknown[] }[]);
vi.mock('@sd/engine', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const out: Record<string, unknown> = { ...real };
  for (const [k, v] of Object.entries(real)) {
    if (typeof v === 'function' && /^[a-z]/.test(k)) out[k] = (...args: unknown[]) => { engineCalls.push({ fn: k, args }); return (v as (...a: unknown[]) => unknown)(...args); };
  }
  return out;
});
import { calendarDays, IntentSchema, type CaptureResult, type Fact, type Intent, type Offer, type PolicyPack } from '@sd/domain';
import { PanelController, packScopeOffer, withoutRegion, type ControllerDeps } from '../src/panel/controller.js';
import { createReceiptRecord, ReceiptRecordSchema } from '@sd/records';
import { loadPack, type LoadedPack } from '../src/panel/bundled-pack.js';
import { importPack, packDigest } from '../../../packages/extract/src/pack/index.js';
import { intent as mkIntent, obs, offer, option, scope, usd } from '../../../packages/engine/test/fixtures.js';

const NOW = '2026-12-01T00:00:00Z';
const SHOP = 'shop.sd-fixture.test';
const PACK_TEXT = readFileSync(new URL('../src/panel/packs/pk_sd-fixture-shop-brightline.json', import.meta.url), 'utf8');
const REV = 'sha256:' + '1'.repeat(64);
const cap = (): CaptureResult => ({
  type: 'sd.captureResult', requestId: 'req_abcdefgh', sanitizedUrl: `http://${SHOP}/checkout`, revision: REV,
  capturedAt: NOW, language: 'en', title: 'Checkout', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

type AccessEnd = 'on_request' | 'on_completion' | 'at_period_end';
/** Synthetic 7-day trial then $119.88/year, 72 h processing (fictional; same as controller-pack.test.ts). */
function trialOffer(accessEnd: Fact<AccessEnd>): Offer {
  return offer({
    scope: { ...scope, merchantKey: SHOP, observedAt: NOW },
    options: [option('annual', {
      dueNow: obs(usd(0), '$0.00 due today'),
      recurring: obs({ amount: usd(11988), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: calendarDays(7) } }, 'then $119.88 per year'),
    })],
    cancellation: {
      effectiveOn: obs<'request' | 'completion'>('completion', 'takes effect when processing is complete'),
      processing: obs({ maxSec: '259200', maxClosed: true }, 'processed within 72 hours'),
      cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }, 'cancel before your trial ends'),
      inclusivity: obs<'before' | 'at_or_before'>('before', 'before your trial ends'),
      accessEnd,
    },
  });
}
const atPeriodEnd = obs<AccessEnd>('at_period_end', 'keep access until the end of your trial');
const accessUnknown: Fact<AccessEnd> = { kind: 'unknown', missing: 'access end', reason: 'not evidenced' };
const STRICT = mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', confirmedAt: NOW });
const ACCESS = mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', accessUntil: '2026-12-07T00:00:00Z', confirmedAt: NOW });
const withRegion = (i: Intent, region?: string): Intent => (region === undefined ? i : IntentSchema.parse({ ...i, region }));

function deps(o: Offer, pack: LoadedPack | null): ControllerDeps {
  return {
    capture: { capture: vi.fn(async () => cap()), onRevisionChanged: () => () => undefined },
    extract: {
      rules: vi.fn(() => null), validate: vi.fn(() => ({ proposal: null, rejected: [] })), merge: vi.fn((a) => a as never),
      compile: vi.fn(async () => ({ offer: o, evidence: [], unsupported: [] })), modelPayload: vi.fn(() => []),
    },
    local: null, now: () => NOW, merchantKeyFor: () => SHOP, pack,
  };
}
async function ready(o: Offer, pack: LoadedPack | null, i: Intent) {
  const c = new PanelController(deps(o, pack));
  c.setIntent(i);
  await c.check();
  const s = c.state;
  if (s.phase !== 'ready') throw new Error(s.phase);
  return s;
}

/** The fixture pack scoped to region US, digest recomputed: a valid pack the real importer accepts. */
async function usPackText(): Promise<string> {
  const raw = JSON.parse(PACK_TEXT) as PolicyPack;
  const body: Omit<PolicyPack, 'digest'> & { digest?: string } = { ...raw, scope: { ...raw.scope, region: 'US' } };
  delete body.digest;
  return JSON.stringify({ ...body, digest: await packDigest(body) });
}
async function usPack(): Promise<LoadedPack> {
  const r = await importPack(new TextEncoder().encode(await usPackText()), [], { now: NOW });
  if (!r.ok) throw new Error(r.reasons.join(','));
  return { pack: r.pack, trust: r.trust, digest: r.digest };
}
/** TEST-ONLY manifest standing in for an owner review (the shipped manifest is empty). */
async function usPackReviewed(): Promise<LoadedPack> {
  const p = await usPack();
  return (await loadPack(await usPackText(), [{ packId: p.pack.packId, version: p.pack.version, digest: p.digest, reviewedBy: 'test-owner-handle', reviewedAt: NOW, note: 'test only' }], NOW))!;
}

describe('F21 region-scoped pack applies by the user-confirmed region (local only)', () => {
  it('matching confirmed region → applies; candidate-only tests, never definite; baseline unchanged', async () => {
    const pack = await usPack();
    expect(pack.pack.scope.region).toBe('US');
    const s = await ready(trialOffer(accessUnknown), pack, withRegion(ACCESS, 'US'));
    expect(s.packTests?.hints.applicability).toBe('applies');
    expect(s.packTests?.trust).toBe('imported-candidate');
    expect(s.packTests!.hints.candidates.flatMap((c) => c.witnesses).every((w) => !w.definite)).toBe(true);
    expect(s.unavailable).toBeNull(); // the engine accepts an intent that carries a region
    const without = await ready(trialOffer(accessUnknown), null, withRegion(ACCESS, 'US'));
    expect(s.verify?.state).toBe(without.verify?.state);
    expect(s.verify?.witnesses).toEqual(without.verify?.witnesses);
    // The shown offer is not rewritten; only the pack check uses the region.
    expect(s.offer.scope.region).toBeUndefined();
  });

  it('reviewed region-scoped pack: "applies" only with the matching region; unset stays unknown', async () => {
    const pack = await usPackReviewed();
    expect(pack.trust).toBe('bundled-reviewed');
    expect((await ready(trialOffer(atPeriodEnd), pack, withRegion(STRICT, 'US'))).packTests?.hints.applicability).toBe('applies');
    const unset = (await ready(trialOffer(atPeriodEnd), pack, STRICT)).packTests;
    expect(unset?.hints.applicability).toBe('unknown');
    expect(unset?.hints.appliedFacts).toEqual([]);
  });

  it('another confirmed region → not applied (no pack tests, no out-of-date note)', async () => {
    const s = await ready(trialOffer(atPeriodEnd), await usPack(), withRegion(STRICT, 'GB'));
    expect(s.packTests).toBeNull();
    expect(s.packNotUsed).toBeNull();
  });

  it('region not stated → the region-scoped pack stays unknown (fail closed), never applies', async () => {
    const s = await ready(trialOffer(atPeriodEnd), await usPack(), STRICT);
    expect(s.packTests?.hints.applicability).toBe('unknown');
  });

  it('a page-stated region that disagrees with the user’s → the pack is not applied (never guessed)', async () => {
    const o = trialOffer(atPeriodEnd);
    const gbPage: Offer = { ...o, scope: { ...o.scope, region: 'GB' } };
    expect(packScopeOffer(gbPage, 'US')).toBeNull();
    expect((await ready(gbPage, await usPack(), withRegion(STRICT, 'US'))).packTests).toBeNull();
    expect(packScopeOffer(o, undefined)).toBe(o);
    expect(packScopeOffer(o, 'US')?.scope.region).toBe('US');
  });

  it('the region never reaches the local model: the N1 payload is built from the capture alone', async () => {
    const d = deps(trialOffer(atPeriodEnd), await usPack());
    const generate = vi.fn(async (payload: unknown) => (void payload, { ok: false as const, reason: 'capability_missing' as const, source: 'unavailable' as const, detail: 'test' }));
    d.local = { generate };
    const c = new PanelController(d);
    c.setIntent(withRegion(STRICT, 'US'));
    await c.check();
    expect(d.extract.modelPayload).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.extract.modelPayload).mock.calls[0]).toEqual([cap()]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(generate.mock.calls)).not.toMatch(/region|"US"/);
  });

  it('IntentSchema: region must be a two-letter upper-case code; absent is allowed', () => {
    expect(IntentSchema.safeParse({ ...STRICT, region: 'us' }).success).toBe(false);
    expect(IntentSchema.safeParse({ ...STRICT, region: 'United States' }).success).toBe(false);
    expect(IntentSchema.safeParse({ ...STRICT, region: 'US' }).success).toBe(true);
    expect(IntentSchema.safeParse(STRICT).success).toBe(true);
  });
});

describe('review #5: the region is used ONLY for the pack scope check', () => {
  it('no engine input (evaluate / planExits / trueTotal / testPromise / … incl. the pack\'s own engine runs) contains the region; panel state has none', async () => {
    engineCalls.length = 0;
    const s = await ready(trialOffer(accessUnknown), await usPack(), withRegion(ACCESS, 'US'));
    expect(s.packTests?.hints.applicability).toBe('applies'); // the region WAS used for the scope check
    const fns = new Set(engineCalls.map((c) => c.fn));
    for (const f of ['evaluate', 'planExits', 'trueTotal']) expect(fns.has(f), f).toBe(true);
    expect(engineCalls.length).toBeGreaterThan(3);
    for (const c of engineCalls) expect(JSON.stringify(c.args), c.fn).not.toMatch(/"region"/);
    expect(s.intent).not.toHaveProperty('region');
    expect(JSON.stringify(s)).not.toMatch(/"region"/);
  });

  it('a saved receipt carries no region; a receipt intent without region still parses (backward compatible)', async () => {
    const s = await ready(trialOffer(atPeriodEnd), await usPack(), withRegion(STRICT, 'US'));
    if (!s.verify || !s.intent) throw new Error('no decision');
    const r = createReceiptRecord({ receiptId: 'rcpt_regiontest01', createdAt: NOW, merchantLabel: SHOP, planLabel: 'Annual', offer: s.offer, intent: s.intent, decision: s.verify });
    expect(JSON.stringify(r)).not.toMatch(/"region"/);
    expect(ReceiptRecordSchema.safeParse(r).success).toBe(true);
    expect(withoutRegion(withRegion(STRICT, 'US'))).toEqual(STRICT);
  });
});
