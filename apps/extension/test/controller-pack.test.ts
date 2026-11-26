/**
 * F01/F23 in the panel controller: the bundled pack's candidate tests run against the confirmed
 * intent, beside the deterministic baseline. REAL: pure engine, the shipped pack JSON, the shared
 * importer and packToEngineHints. FAKE: capture/extract ports (they return a synthetic offer).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult, Fact, Intent, Offer } from '@sd/domain';
import { PanelController, type ControllerDeps } from '../src/panel/controller.js';
import { BUNDLED_PACK_TEXT, loadBundledPack, loadPack, type LoadedPack } from '../src/panel/bundled-pack.js';
import { BUNDLED_PACK_MANIFEST, importPack, type BundledPackEntry } from '../../../packages/extract/src/pack/index.js';
import { calendarDays } from '@sd/domain';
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
/** Synthetic 7-day trial then $119.88/year, 72 h processing, effective on completion (fictional). */
function trialOffer(accessEnd: Fact<AccessEnd>, merchantKey = SHOP): Offer {
  return offer({
    scope: { ...scope, merchantKey, observedAt: NOW },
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

const INTENTS: Record<string, Intent> = {
  strict: mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', confirmedAt: NOW }),
  access: mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', accessUntil: '2026-12-07T00:00:00Z', confirmedAt: NOW }),
  relaxed: mkIntent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(20000), horizonEnd: '2027-12-01T00:00:00Z', confirmedAt: NOW }),
};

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
async function ready(o: Offer, pack: LoadedPack | null, i: Intent, cancelAt: string | null = null) {
  const c = new PanelController(deps(o, pack));
  c.setIntent(i);
  await c.check();
  if (cancelAt) c.setCancelAt(cancelAt);
  const s = c.state;
  if (s.phase !== 'ready') throw new Error(s.phase);
  return { c, s };
}

/** TEST-ONLY manifest standing in for a future owner sign-off (the shipped manifest is empty). */
async function testReviewedManifest(): Promise<BundledPackEntry[]> {
  const p = (await loadBundledPack(NOW, PACK_TEXT))!;
  return [{ packId: p.pack.packId, version: p.pack.version, digest: p.digest, reviewedBy: 'test-owner-handle', reviewedAt: NOW, note: 'test only' }];
}

describe('bundled pack load (provenance, not content)', () => {
  it('shipped manifest: the pack passes the importer but is only bundled-unreviewed (no owner review yet)', async () => {
    expect(BUNDLED_PACK_MANIFEST).toEqual([]);
    const p = await loadBundledPack(NOW, PACK_TEXT);
    expect(p).not.toBeNull();
    expect(p!.trust).toBe('bundled-unreviewed');
    expect(p!.pack.reviewState).toBe('candidate'); // the file never claims review
    // The same bytes through the generic importer (not the bundled path) are only an imported candidate.
    expect(await importPack(new TextEncoder().encode(PACK_TEXT), BUNDLED_PACK_MANIFEST, { now: NOW })).toMatchObject({ ok: true, trust: 'imported-candidate' });
  });

  it('a (test-only) manifest entry with the recomputed digest is what grants bundled-reviewed', async () => {
    const m = await testReviewedManifest();
    expect((await loadPack(PACK_TEXT, m, NOW))?.trust).toBe('bundled-reviewed');
    // A wrong version or digest in the entry grants nothing.
    expect((await loadPack(PACK_TEXT, [{ ...m[0]!, version: '9.9.9' }], NOW))?.trust).toBe('bundled-unreviewed');
    expect((await loadPack(PACK_TEXT, [{ ...m[0]!, digest: `sha256:${'0'.repeat(64)}` }], NOW))?.trust).toBe('bundled-unreviewed');
  });

  it('honest provenance: the shipped pack is developer-authored with an AI coding assistant, no runtime-model fields', () => {
    const raw = JSON.parse(PACK_TEXT) as { createdWith: Record<string, unknown> };
    expect(raw.createdWith).toEqual({ provider: 'developer-authored', author: 'square-deal-integration-lane', authoredAt: '2026-11-20T00:00:00Z', tooling: 'Claude Code (AI coding assistant)' });
  });

  it('outside a `test` build (no build-time define) no pack is bundled: loadBundledPack gives null', async () => {
    expect(BUNDLED_PACK_TEXT).toBeNull();
    expect(await loadBundledPack(NOW)).toBeNull();
  });

  it('a file that claims review (or is edited in any way) fails the digest and is not loaded', async () => {
    const forged = JSON.stringify({ ...JSON.parse(PACK_TEXT) as object, reviewState: 'reviewed' });
    expect(await loadPack(forged, BUNDLED_PACK_MANIFEST, NOW)).toBeNull();
    expect(await loadPack(PACK_TEXT.replace('within 72 hours', 'within 24 hours'), BUNDLED_PACK_MANIFEST, NOW)).toBeNull();
  });

  it('a stale or not-yet-observed pack is not loaded (fail closed)', async () => {
    expect(await loadPack(PACK_TEXT, BUNDLED_PACK_MANIFEST, '2028-01-01T00:00:00Z')).toBeNull();
    expect(await loadPack(PACK_TEXT, BUNDLED_PACK_MANIFEST, '2026-11-01T00:00:00Z')).toBeNull();
  });

  it('the pack carries no expected answers: candidates and public text only, no clause facts', () => {
    const raw = JSON.parse(PACK_TEXT) as Record<string, unknown>;
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) { v.forEach(walk); return; }
      if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); }
    };
    walk(raw);
    for (const k of keys) expect(k).not.toMatch(/expect|answer|verdict|outcome|witness|result|^state$|total|oracle/i);
    expect(raw['clauseFacts']).toEqual([]);
    expect(PACK_TEXT).not.toMatch(/VIOLATION_FOUND|SUPPORTED_IN_MODEL|NO_SUPPORTED_PLAN|UNRESOLVED/);
  });
});

describe('PanelController pack tests (F01/F23)', () => {
  it('pack candidates never change the baseline decision (verify, plan, total) for any intent or what-if', async () => {
    const pack = await loadBundledPack(NOW, PACK_TEXT);
    for (const accessEnd of [atPeriodEnd, accessUnknown]) {
      for (const i of Object.values(INTENTS)) {
        for (const cancelAt of [null, '2026-12-06T00:00:00Z']) {
          const withPack = await ready(trialOffer(accessEnd), pack, i, cancelAt);
          const without = await ready(trialOffer(accessEnd), null, i, cancelAt);
          expect(withPack.s.packTests).not.toBeNull();
          expect(without.s.packTests).toBeNull();
          expect(withPack.s.verify?.state).toBe(without.s.verify?.state);
          expect(withPack.s.verify?.witnesses).toEqual(without.s.verify?.witnesses);
          expect(withPack.s.plan?.state).toBe(without.s.plan?.state);
          expect(withPack.s.total).toEqual(without.s.total);
        }
      }
    }
  });

  it('zero material candidates is reported as 0 (not hidden); every candidate is listed', async () => {
    const { s } = await ready(trialOffer(atPeriodEnd), await loadBundledPack(NOW, PACK_TEXT), INTENTS.strict!);
    const t = s.packTests!;
    expect(t).toMatchObject({ packId: 'pk_sd-fixture-shop-brightline', version: '1.2.0', trust: 'bundled-unreviewed', provider: 'developer-authored', tooling: 'Claude Code (AI coding assistant)' });
    expect(t.hints.candidates).toHaveLength(3);
    expect(t.hints.material).toEqual({ count: 0, pairs: [] });
    // The access-retention test needs an access date the intent does not have.
    expect(t.hints.candidates.find((c) => c.template === 'access_retention')).toMatchObject({ status: 'not_applicable', reason: 'intent_has_no_access_need' });
    // The 72 h timing probe runs and conflicts like the baseline (so it is not new).
    const probe = t.hints.candidates.find((c) => c.template === 'cancel_timing' && c.hypothesisInjected.length === 0)!;
    expect(probe.status).toBe('tested');
    expect(probe.materialPairs).toEqual([]);
  });

  it('a hypothesis candidate can add a material conditional witness; it is never definite', async () => {
    const { s } = await ready(trialOffer(accessUnknown), await loadBundledPack(NOW, PACK_TEXT), INTENTS.access!);
    const t = s.packTests!;
    const hyp = t.hints.candidates.find((c) => c.hypothesisInjected.includes('cancellation.accessEnd'))!;
    expect(hyp.violated).toContain('access');
    expect(hyp.witnesses.every((w) => !w.definite)).toBe(true);
    expect(t.hints.material.count).toBe(t.hints.material.pairs.length);
    expect(t.hints.material.pairs).toContain('cancel_timing|access');
    expect(t.hints.baseline.pairs).not.toContain('cancel_timing|access'); // unknown access end: the baseline alone cannot show it
  });

  it('shipped (bundled-unreviewed) and imported trust: no candidate witness is ever definite', async () => {
    const r = await importPack(new TextEncoder().encode(PACK_TEXT), [], { now: NOW });
    if (!r.ok) throw new Error(r.reasons.join(','));
    const imported: LoadedPack = { pack: r.pack, trust: r.trust, digest: r.digest };
    expect(imported.trust).toBe('imported-candidate');
    const shipped = await loadBundledPack(NOW, PACK_TEXT);
    for (const pack of [shipped, imported]) {
      for (const accessEnd of [atPeriodEnd, accessUnknown]) {
        for (const i of Object.values(INTENTS)) {
          const { s } = await ready(trialOffer(accessEnd), pack, i);
          expect(s.packTests?.trust).toBe(pack!.trust);
          const ws = s.packTests!.hints.candidates.flatMap((c) => c.witnesses);
          expect(ws.every((w) => !w.definite)).toBe(true);
        }
      }
    }
  });

  it('only a manifest-reviewed pack can keep a definite witness (the 72 h probe with no injected reading)', async () => {
    const reviewed = await loadPack(PACK_TEXT, await testReviewedManifest(), NOW);
    const { s } = await ready(trialOffer(atPeriodEnd), reviewed, INTENTS.strict!);
    expect(s.packTests?.trust).toBe('bundled-reviewed');
    const probe = s.packTests!.hints.candidates.find((c) => c.template === 'cancel_timing' && c.hypothesisInjected.length === 0)!;
    expect(probe.witnesses.some((w) => w.definite)).toBe(true);
    const shipped = await ready(trialOffer(atPeriodEnd), await loadBundledPack(NOW, PACK_TEXT), INTENTS.strict!);
    const same = shipped.s.packTests!.hints.candidates.find((c) => c.id === probe.id)!;
    expect(same.witnesses.length).toBe(probe.witnesses.length);
    expect(same.witnesses.every((w) => !w.definite)).toBe(true);
    expect(shipped.s.verify?.state).toBe(s.verify?.state); // trust never changes the baseline either
  });

  it('no match → no hints: another merchant, no intent, or a stale page', async () => {
    const pack = await loadBundledPack(NOW, PACK_TEXT);
    expect((await ready(trialOffer(atPeriodEnd, 'another-shop.example'), pack, INTENTS.strict!)).s.packTests).toBeNull();
    const c = new PanelController(deps(trialOffer(atPeriodEnd), pack));
    await c.check();
    expect(c.state.phase === 'ready' && c.state.packTests).toBeNull(); // no confirmed intent
    let revCb: (r: string) => void = () => undefined;
    const d = deps(trialOffer(atPeriodEnd), pack);
    d.capture.onRevisionChanged = (cb) => { revCb = cb; return () => undefined; };
    const c2 = new PanelController(d);
    c2.setIntent(INTENTS.strict!);
    await c2.check();
    expect(c2.state.phase === 'ready' && c2.state.packTests).not.toBeNull();
    revCb('sha256:' + '9'.repeat(64));
    expect(c2.state.phase).toBe('stale');
    expect(c2.state.phase === 'stale' && c2.state.packTests).toBeNull();
  });
});
