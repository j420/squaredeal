/**
 * WP1 F21/F23: the panel controller's user pack-file import. REAL: shared importer, shipped fixture
 * pack JSON, packToEngineHints, pure engine. FAKE: capture/extract ports (synthetic offer).
 * Synthetic, fictional data only.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_PACK_BYTES, calendarDays, type CaptureResult, type Intent, type Offer } from '@sd/domain';
import { PanelController, type ControllerDeps } from '../src/panel/controller.js';
import { loadBundledPack, type LoadedPack } from '../src/panel/bundled-pack.js';
import { packDigest } from '../../../packages/extract/src/pack/index.js';
import { intent as mkIntent, obs, offer, option, scope, usd } from '../../../packages/engine/test/fixtures.js';

const NOW = '2026-12-01T00:00:00Z';
const SHOP = 'shop.sd-fixture.test';
const PACK_TEXT = readFileSync(new URL('../src/panel/packs/pk_sd-fixture-shop-brightline.json', import.meta.url), 'utf8');
const enc = (s: string) => new TextEncoder().encode(s);
const REV = 'sha256:' + '1'.repeat(64);
const cap = (): CaptureResult => ({
  type: 'sd.captureResult', requestId: 'req_abcdefgh', sanitizedUrl: `http://${SHOP}/checkout`, revision: REV,
  capturedAt: NOW, language: 'en', title: 'Checkout', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const trialOffer = (): Offer => offer({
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
    accessEnd: { kind: 'unknown', missing: 'access end', reason: 'not evidenced' },
  },
});
const ACCESS: Intent = mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', accessUntil: '2026-12-07T00:00:00Z', confirmedAt: NOW });

function deps(pack: LoadedPack | null, now = () => NOW): ControllerDeps {
  return {
    capture: { capture: vi.fn(async () => cap()), onRevisionChanged: () => () => undefined },
    extract: {
      rules: vi.fn(() => null), validate: vi.fn(() => ({ proposal: null, rejected: [] })), merge: vi.fn((a) => a as never),
      compile: vi.fn(async () => ({ offer: trialOffer(), evidence: [], unsupported: [] })), modelPayload: vi.fn(() => []),
    },
    local: null, now, merchantKeyFor: () => SHOP, pack,
  };
}
async function readyController(pack: LoadedPack | null): Promise<PanelController> {
  const c = new PanelController(deps(pack));
  c.setIntent(ACCESS);
  await c.check();
  if (c.state.phase !== 'ready') throw new Error(c.state.phase);
  return c;
}
const packTests = (c: PanelController) => (c.state.phase === 'ready' ? c.state.packTests : null);

afterEach(() => { vi.unstubAllGlobals(); });

describe('PanelController.importPackFile (F21/F23)', () => {
  it('accepted: the imported pack replaces none → its tests run as imported-candidate, never definite; baseline unchanged; no fetch', async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy);
    const c = await readyController(null);
    const before = c.state.phase === 'ready' ? c.state : null;
    expect(packTests(c)).toBeNull();
    const out = await c.importPackFile(enc(PACK_TEXT));
    expect(out).toMatchObject({ ok: true, packId: 'pk_sd-fixture-shop-brightline', version: '1.2.0', trust: 'imported-candidate', merchantKey: SHOP, validTo: '2027-11-20T00:00:00Z', builtAt: '2026-11-20T00:00:00Z', ignoredReviewState: null });
    expect(c.importedPack?.digest).toBe(JSON.parse(PACK_TEXT).digest);
    const t = packTests(c)!;
    expect(t.trust).toBe('imported-candidate');
    expect(t.hints.candidates.flatMap((x) => x.witnesses).every((w) => !w.definite)).toBe(true);
    const after = c.state.phase === 'ready' ? c.state : null;
    expect(after?.verify?.state).toBe(before?.verify?.state);
    expect(after?.verify?.witnesses).toEqual(before?.verify?.witnesses);
    expect(after?.total).toEqual(before?.total);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an import downgrades the bundled pack’s trust to imported-candidate (same bytes, user path)', async () => {
    const bundled = await loadBundledPack(NOW, PACK_TEXT);
    const c = await readyController(bundled);
    expect(packTests(c)?.trust).toBe('bundled-unreviewed');
    await c.importPackFile(enc(PACK_TEXT));
    expect(packTests(c)?.trust).toBe('imported-candidate');
    c.clearImportedPack();
    expect(c.importedPack).toBeNull();
    expect(packTests(c)?.trust).toBe('bundled-unreviewed');
  });

  it('a forged "reviewed" (re-signed) is accepted only as a candidate and the claim is echoed as ignored', async () => {
    const raw: Record<string, unknown> = { ...(JSON.parse(PACK_TEXT) as Record<string, unknown>), reviewState: 'reviewed' };
    delete raw['digest'];
    const signed = { ...raw, digest: await packDigest(raw as never) };
    const c = await readyController(null);
    const out = await c.importPackFile(enc(JSON.stringify(signed)));
    expect(out).toMatchObject({ ok: true, trust: 'imported-candidate', ignoredReviewState: 'reviewed' });
    expect(packTests(c)?.trust).toBe('imported-candidate');
  });

  it('rejected files change nothing: tampered, oversize, stale, not JSON', async () => {
    const bundled = await loadBundledPack(NOW, PACK_TEXT);
    const c = await readyController(bundled);
    const ref = packTests(c);
    const cases: [Uint8Array, string][] = [
      [enc(PACK_TEXT.replace('within 72 hours', 'within 24 hours')), 'digest_mismatch'],
      [new Uint8Array(MAX_PACK_BYTES + 1).fill(0x20), 'oversize'],
      [enc('{"schemaVersion":1,'), 'json_parse'],
    ];
    for (const [b, reason] of cases) {
      const out = await c.importPackFile(b);
      expect(out).toEqual({ ok: false, reasons: [reason] });
      expect(c.importedPack).toBeNull();
      expect(packTests(c)).toEqual(ref);
    }
    // Stale by the controller clock (validTo is exclusive).
    const late = new PanelController(deps(null, () => '2027-11-20T00:00:00Z'));
    expect(await late.importPackFile(enc(PACK_TEXT))).toEqual({ ok: false, reasons: ['scope:stale'] });
    expect(late.importedPack).toBeNull();
  });

  it('a newer import (or a clear) supersedes one still in flight', async () => {
    const c = await readyController(null);
    const first = c.importPackFile(enc(PACK_TEXT));
    c.clearImportedPack();
    expect(await first).toEqual({ ok: false, reasons: ['superseded'] });
    expect(c.importedPack).toBeNull();
    expect(packTests(c)).toBeNull();
  });

  it('cancelPendingImport supersedes an import in flight and keeps the pack in use', async () => {
    const bundled = await loadBundledPack(NOW, PACK_TEXT);
    const c = await readyController(bundled);
    const first = c.importPackFile(enc(PACK_TEXT));
    c.cancelPendingImport();
    expect(await first).toEqual({ ok: false, reasons: ['superseded'] });
    expect(c.importedPack).toBeNull();
    expect(packTests(c)?.trust).toBe('bundled-unreviewed');
    // With an imported pack in use, a cancelled second import leaves the first in place.
    await c.importPackFile(enc(PACK_TEXT));
    const digest = c.importedPack?.digest;
    const second = c.importPackFile(enc(PACK_TEXT));
    c.cancelPendingImport();
    expect(await second).toEqual({ ok: false, reasons: ['superseded'] });
    expect(c.importedPack?.digest).toBe(digest);
    expect(packTests(c)?.trust).toBe('imported-candidate');
  });

  it('an imported pack for another merchant is accepted but applies nothing on this checkout', async () => {
    const raw = JSON.parse(PACK_TEXT) as { scope: Record<string, unknown> } & Record<string, unknown>;
    const other = { ...raw, scope: { ...raw.scope, merchantKey: 'fictional-other-shop' } };
    delete (other as Record<string, unknown>)['digest'];
    const signed = { ...other, digest: await packDigest(other as never) };
    const c = await readyController(null);
    expect(await c.importPackFile(enc(JSON.stringify(signed)))).toMatchObject({ ok: true, merchantKey: 'fictional-other-shop' });
    expect(packTests(c)).toBeNull();
  });
});
