/**
 * WP1 F21/F23: USER import of a pack file (importCandidatePack). Trust is always
 * 'imported-candidate'; every check of the shared importer applies; an expired pack is rejected.
 * Packs are built from FAKE cloud output (labelled: fake adapter, not real inference) or are the
 * bundled synthetic fixture pack. Synthetic, fictional text only.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_PACK_BYTES, type PolicyPack } from '@sd/domain';
import { buildPack, importCandidatePack, importPack, packDigest, validateCloudClauseFacts, validateScenarioCandidates, type BundledPackEntry } from '../src/pack/index.js';
import { FITNESS, NOW, cancelTiming, goodC1, scope } from './pack-fixtures.js';

const enc = (s: string) => new TextEncoder().encode(s);
const FIXTURE_TEXT = readFileSync(new URL('../../../apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json', import.meta.url), 'utf8');
const FIXTURE_NOW = '2026-11-26T12:00:00Z';

async function fakeBuiltPack(): Promise<PolicyPack> {
  const facts = validateCloudClauseFacts(goodC1(), FITNESS);
  const cands = validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, FITNESS, facts.accepted);
  const r = await buildPack({
    packId: 'pk_fitness-test', version: '0.1.0', scope: scope(),
    docs: [{ ...FITNESS, rightsNote: 'Synthetic text written for this project.' }],
    clauseFacts: facts.accepted, scenarioCandidates: cands.accepted, ambiguities: facts.ambiguities,
    createdWith: { modelId: 'fake-model-for-tests', promptVersion: 'test', generatedAt: NOW }, now: NOW,
  });
  if (!r.ok) throw new Error(r.issues.join(','));
  return r.pack;
}
/** Re-sign: a forger can always recompute the digest, so the digest alone never grants trust. */
const resign = async (p: Record<string, unknown>): Promise<PolicyPack> => ({ ...p, digest: await packDigest(p as PolicyPack) }) as PolicyPack;
const bytesOf = (p: unknown) => enc(JSON.stringify(p));

describe('importCandidatePack (fake adapter, not real inference)', () => {
  it('accepts a valid pack as imported-candidate and reports its size', async () => {
    const p = await fakeBuiltPack();
    const b = bytesOf(p);
    const r = await importCandidatePack(b, { now: NOW });
    if (!r.ok) throw new Error(r.reasons.join());
    expect(r.trust).toBe('imported-candidate');
    expect(r.digest).toBe(p.digest);
    expect(r.bytes).toBe(b.byteLength);
    expect(r.ignoredReviewState).toBeNull();
  });

  it('forces imported-candidate even for the bytes of a pack that IS in a reviewed manifest', async () => {
    const p = await fakeBuiltPack();
    const manifest: BundledPackEntry[] = [{ packId: p.packId, version: p.version, digest: p.digest, reviewedBy: 'test-role', reviewedAt: NOW, note: 'test' }];
    // The bundled path would say reviewed…
    const viaBundled = await importPack(bytesOf(p), manifest, { now: NOW, source: 'bundled' });
    expect(viaBundled.ok && viaBundled.trust).toBe('bundled-reviewed');
    // …a user file pick never consults the manifest.
    const r = await importCandidatePack(bytesOf(p), { now: NOW });
    expect(r.ok && r.trust).toBe('imported-candidate');
  });

  it('a forged reviewState "reviewed" (re-signed digest) is accepted only as a candidate and the claim is reported as ignored', async () => {
    const p = await fakeBuiltPack();
    for (const rs of ['reviewed', 'validated'] as const) {
      const forged = await resign({ ...p, reviewState: rs });
      const r = await importCandidatePack(bytesOf(forged), { now: NOW });
      if (!r.ok) throw new Error(r.reasons.join());
      expect(r.trust).toBe('imported-candidate');
      expect(r.ignoredReviewState).toBe(rs);
    }
  });

  it('a forged reviewState without re-signing fails the digest check', async () => {
    const p = await fakeBuiltPack();
    expect(await importCandidatePack(bytesOf({ ...p, reviewState: 'reviewed' }), { now: NOW })).toEqual({ ok: false, reasons: ['digest_mismatch'] });
  });

  it('extra trust fields (e.g. "trust": "bundled-reviewed") are rejected by the strict schema', async () => {
    const p = await fakeBuiltPack();
    const r = await importCandidatePack(bytesOf(await resign({ ...p, trust: 'bundled-reviewed' })), { now: NOW });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reasons.some((x) => x.startsWith('schema'))).toBe(true);
  });

  it('rejects: stale (validTo passed), wrong schemaVersion, wrong version format, invalid schema, wrong digest, oversize', async () => {
    const p = await fakeBuiltPack();
    // stale: the same pack after its validTo (exclusive)
    expect(await importCandidatePack(bytesOf(p), { now: '2027-06-01T00:00:00Z' })).toEqual({ ok: false, reasons: ['scope:stale'] });
    expect(await importCandidatePack(bytesOf(p), { now: '2027-05-31T23:59:59Z' })).toMatchObject({ ok: true });
    // wrong schema version
    expect(await importCandidatePack(bytesOf(await resign({ ...p, schemaVersion: 2 })), { now: NOW })).toEqual({ ok: false, reasons: ['unknown_schema_version'] });
    // wrong pack version format
    const badVersion = await importCandidatePack(bytesOf(await resign({ ...p, version: '1.2' })), { now: NOW });
    expect(badVersion).toEqual({ ok: false, reasons: ['schema:version'] });
    // invalid schema (missing required field)
    const noDocs: Record<string, unknown> = { ...p };
    delete noDocs['sourceDocs'];
    const inv = await importCandidatePack(bytesOf(await resign(noDocs)), { now: NOW });
    expect(inv.ok).toBe(false);
    expect(!inv.ok && inv.reasons).toContain('schema:sourceDocs');
    // wrong digest
    expect(await importCandidatePack(bytesOf({ ...p, digest: `sha256:${'0'.repeat(64)}` }), { now: NOW })).toEqual({ ok: false, reasons: ['digest_mismatch'] });
    // tampered content with the old digest
    expect(await importCandidatePack(bytesOf({ ...p, version: '0.1.1' }), { now: NOW })).toEqual({ ok: false, reasons: ['digest_mismatch'] });
    // oversize: one byte over the 256 KB limit, checked before decoding
    const big = new Uint8Array(MAX_PACK_BYTES + 1).fill(0x20);
    expect(await importCandidatePack(big, { now: NOW })).toEqual({ ok: false, reasons: ['oversize'] });
    expect(MAX_PACK_BYTES).toBe(256 * 1024);
  });

  it('rejects: not JSON, not UTF-8, prototype keys, arrays, a quote not in the pack text (re-signed)', async () => {
    expect(await importCandidatePack(enc('{not json'), { now: NOW })).toEqual({ ok: false, reasons: ['json_parse'] });
    expect(await importCandidatePack(new Uint8Array([0xff, 0xfe, 0x7b]), { now: NOW })).toEqual({ ok: false, reasons: ['invalid_utf8'] });
    expect(await importCandidatePack(enc('{"__proto__":{"x":1},"schemaVersion":1}'), { now: NOW })).toEqual({ ok: false, reasons: ['forbidden_key:__proto__'] });
    expect(await importCandidatePack(enc('[]'), { now: NOW })).toEqual({ ok: false, reasons: ['not_an_object'] });
    const p = await fakeBuiltPack();
    const c = p.scenarioCandidates[0]!;
    const moved = { ...c, evidenceRefs: c.evidenceRefs.map((r, i) => (i === 0 ? { ...r, quote: 'Members can cancel at any time for a full refund.', start: 0, end: 49 } : r)) };
    const r = await importCandidatePack(bytesOf(await resign({ ...p, scenarioCandidates: [moved] })), { now: NOW });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reasons.some((x) => /^scenarioCandidates\[0\]\.evidenceRefs\[0\]:quote_/.test(x))).toBe(true);
  });

  it('the bundled synthetic fixture pack imports as a candidate (never reviewed) by the user path too', async () => {
    const r = await importCandidatePack(enc(FIXTURE_TEXT), { now: FIXTURE_NOW });
    if (!r.ok) throw new Error(r.reasons.join());
    expect(r.trust).toBe('imported-candidate');
    expect(r.pack.packId).toBe('pk_sd-fixture-shop-brightline');
    expect(r.ignoredReviewState).toBeNull();
  });
});
