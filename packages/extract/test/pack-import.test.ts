/** JCS digest, pack builder and importer (trust from provenance only). Fake cloud output, labelled. */
import { describe, expect, it } from 'vitest';
import { MAX_PACK_BYTES, type PolicyPack } from '@sd/domain';
import {
  BUNDLED_PACK_MANIFEST, CanonicalJsonError, buildPack, canonicalize, importPack, jcsDigest, packDigest, safeJsonParse,
  validateCloudClauseFacts, validateScenarioCandidates, type BundledPackEntry,
} from '../src/pack/index.js';
import { FITNESS, NOW, cancelTiming, goodC1, scope } from './pack-fixtures.js';

const enc = (s: string) => new TextEncoder().encode(s);

async function fakeBuiltPack(over: { validTo?: string } = {}): Promise<PolicyPack> {
  const facts = validateCloudClauseFacts(goodC1(), FITNESS);
  const cands = validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, FITNESS, facts.accepted);
  const r = await buildPack({
    packId: 'pk_fitness-test', version: '0.1.0', scope: scope(over.validTo ? { validTo: over.validTo } : {}),
    docs: [{ ...FITNESS, rightsNote: 'Synthetic text written for this project.' }],
    clauseFacts: facts.accepted, scenarioCandidates: cands.accepted, ambiguities: facts.ambiguities,
    createdWith: { modelId: 'fake-model-for-tests', promptVersion: 'test', generatedAt: NOW }, now: NOW,
  });
  if (!r.ok) throw new Error(r.issues.join(','));
  return r.pack;
}
const withDigest = async (p: Omit<PolicyPack, 'digest'> & { digest?: string }): Promise<PolicyPack> => ({ ...p, digest: await packDigest(p as PolicyPack) }) as PolicyPack;

describe('RFC 8785 canonical JSON (integer subset)', () => {
  it('sorts keys by UTF-16 code units (RFC 8785 §3.2.3 example) with no whitespace', () => {
    const o = { '€': 'Euro Sign', '\r': 'Carriage Return', 'דּ': 'Hebrew Letter Dalet With Dagesh', '1': 'One', '😀': 'Emoji: Grinning Face', '\u0080': 'Control', 'ö': 'Latin Small Letter O With Diaeresis' };
    // Expected sort order from RFC 8785 §3.2.3: \r, 1, \u0080, \u00f6, \u20ac, \ud83d\ude00, \ufb33.
    expect(canonicalize(o)).toBe('{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}');
    expect(canonicalize({ b: [1, { d: true, c: null }], a: 'x"y' })).toBe('{"a":"x\\"y","b":[1,{"c":null,"d":true}]}');
  });
  it('digest is stable across key order and changes with content', async () => {
    expect(await jcsDigest({ a: 1, b: { c: 'x', d: [2, 3] } })).toBe(await jcsDigest({ b: { d: [2, 3], c: 'x' }, a: 1 }));
    expect(await jcsDigest({ a: 1 })).not.toBe(await jcsDigest({ a: 2 }));
  });
  it('refuses values outside the implemented subset', () => {
    for (const bad of [1.5, -0, Number.NaN, 2 ** 60, undefined, () => 1, new Date(0), { a: undefined }, '\ud800']) {
      expect(() => canonicalize(bad)).toThrow(CanonicalJsonError);
    }
  });
});

describe('buildPack', () => {
  it('emits a schema-valid pack, always reviewState=candidate, digest over JCS without the digest field', async () => {
    const p = await fakeBuiltPack();
    expect(p.reviewState).toBe('candidate');
    expect(p.digest).toBe(await packDigest(p));
    expect(p.clauseFacts).toHaveLength(5);
    expect(p.scenarioCandidates).toHaveLength(1);
    expect(p.assumptions[0]).toMatch(/^Cloud flagged cancellation\.effectiveOn as ambiguous/);
  });
  it('refuses to build from a fact whose quote is not in the provided document', async () => {
    const facts = validateCloudClauseFacts(goodC1(), FITNESS).accepted;
    const r = await buildPack({ packId: 'pk_x', version: '0.1.0', scope: scope(), docs: [{ id: FITNESS.id, title: 't', text: 'Different text entirely, nothing matches.', rightsNote: 'synthetic' }],
      clauseFacts: facts, scenarioCandidates: [], createdWith: { modelId: 'm', promptVersion: 'p', generatedAt: NOW }, now: NOW });
    expect(r.ok).toBe(false);
  });
});

describe('importPack', () => {
  it('round-trips; trust is imported-candidate unless the digest is in the bundled manifest', async () => {
    const p = await fakeBuiltPack();
    const bytes = enc(JSON.stringify(p));
    const a = await importPack(bytes, BUNDLED_PACK_MANIFEST, { now: NOW });
    expect(a).toMatchObject({ ok: true, trust: 'imported-candidate', digest: p.digest });
    const manifest: BundledPackEntry[] = [{ packId: p.packId, version: p.version, digest: p.digest, reviewedBy: 'lead', reviewedAt: NOW, note: 'test' }];
    expect(await importPack(bytes, manifest, { now: NOW })).toMatchObject({ ok: true, trust: 'bundled-reviewed' });
    // Same digest but a different packId/version in the manifest does not grant trust.
    expect(await importPack(bytes, [{ ...manifest[0]!, version: '9.9.9' }], { now: NOW })).toMatchObject({ ok: true, trust: 'imported-candidate' });
  });

  it("a self-declared reviewState:'reviewed' (with a correct digest) is still only a candidate", async () => {
    const p = await withDigest({ ...(await fakeBuiltPack()), reviewState: 'reviewed' });
    expect(await importPack(enc(JSON.stringify(p)), BUNDLED_PACK_MANIFEST, { now: NOW })).toMatchObject({ ok: true, trust: 'imported-candidate' });
  });

  it('key order in the file does not change the digest', async () => {
    const p = await fakeBuiltPack();
    const shuffled = JSON.stringify(Object.fromEntries(Object.entries(p).reverse()));
    expect(await importPack(enc(shuffled), [], { now: NOW })).toMatchObject({ ok: true, digest: p.digest });
  });

  it('rejects oversize input BEFORE parsing', async () => {
    const big = new Uint8Array(MAX_PACK_BYTES + 1).fill(0x7b); // "{{{{…" — invalid JSON, but size is checked first
    expect(await importPack(big, [], { now: NOW })).toEqual({ ok: false, reasons: ['oversize'] });
  });

  it('rejects __proto__ / constructor keys, invalid UTF-8, unknown schema versions and extra fields', async () => {
    const p = await fakeBuiltPack();
    const j = JSON.stringify(p);
    expect(await importPack(enc(j.replace('{', '{"__proto__":{"polluted":true},')), [], { now: NOW })).toEqual({ ok: false, reasons: ['forbidden_key:__proto__'] });
    expect(await importPack(enc(j.replace('{', '{"x":{"constructor":{"prototype":1}},')), [], { now: NOW })).toMatchObject({ ok: false });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(safeJsonParse('{"a":{"__proto__":1}}')).toEqual({ ok: false, reason: 'forbidden_key:__proto__' });
    expect(await importPack(new Uint8Array([0x7b, 0xff, 0x7d]), [], { now: NOW })).toEqual({ ok: false, reasons: ['invalid_utf8'] });
    expect(await importPack(enc(JSON.stringify({ ...p, schemaVersion: 2 })), [], { now: NOW })).toEqual({ ok: false, reasons: ['unknown_schema_version'] });
    const extra = await withDigest({ ...p, code: 'alert(1)' } as unknown as PolicyPack);
    expect(await importPack(enc(JSON.stringify(extra)), [], { now: NOW })).toMatchObject({ ok: false });
  });

  it('rejects a wrong digest', async () => {
    const p = await fakeBuiltPack();
    const tampered = { ...p, version: '0.1.1' };
    expect(await importPack(enc(JSON.stringify(tampered)), [], { now: NOW })).toEqual({ ok: false, reasons: ['digest_mismatch'] });
  });

  it('re-verifies quotes and values against the pack’s own source docs even when the digest is recomputed', async () => {
    const p = await fakeBuiltPack();
    const f0 = p.clauseFacts[1]!;
    const lying = await withDigest({ ...p, clauseFacts: [{ ...f0, value: 24 } as typeof f0, ...p.clauseFacts.slice(2)] });
    const r = await importPack(enc(JSON.stringify(lying)), [], { now: NOW });
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.reasons).toContain('clauseFacts[0]:value_not_in_quote');
    const doc0 = p.sourceDocs[0]!;
    const editedDoc = await withDigest({ ...p, sourceDocs: [{ ...doc0, text: doc0.text.replace('72 hours', '7 hours') }] });
    const r2 = await importPack(enc(JSON.stringify(editedDoc)), [], { now: NOW });
    expect(!r2.ok && r2.reasons).toContain('sourceDocs[0]:text_digest_mismatch');
  });

  it('rejects stale scope and region mismatch', async () => {
    const stale = await fakeBuiltPack({ validTo: '2026-12-01T00:00:00Z' });
    const r = await importPack(enc(JSON.stringify(stale)), [], { now: '2027-01-01T00:00:00Z' });
    expect(!r.ok && r.reasons).toContain('scope:stale');
    const p = await fakeBuiltPack();
    const wrongRegion = await withDigest({ ...p, scope: { ...p.scope, region: 'GB' } });
    const r2 = await importPack(enc(JSON.stringify(wrongRegion)), [], { now: NOW });
    expect(!r2.ok && r2.reasons).toContain('scope:region_mismatch');
  });

  it('bundled manifest is well-formed and unique', () => {
    const seen = new Set<string>();
    for (const e of BUNDLED_PACK_MANIFEST) {
      expect(e.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(e.packId).toMatch(/^pk_[a-z0-9-]{1,48}$/);
      expect(seen.has(e.digest)).toBe(false);
      seen.add(e.digest);
    }
  });
});

describe('importPack input type', () => {
  it('accepts Uint8Array from another realm and rejects non-bytes', async () => {
    const { runInNewContext } = await import('node:vm');
    const p = await fakeBuiltPack();
    const foreign = runInNewContext('new Uint8Array(n)', { n: 0 }) as Uint8Array;
    expect(foreign instanceof Uint8Array).toBe(false);
    const bytes = enc(JSON.stringify(p));
    const copy = runInNewContext('new Uint8Array(src)', { src: Array.from(bytes) }) as Uint8Array;
    expect(await importPack(copy, [], { now: NOW })).toMatchObject({ ok: true });
    expect(await importPack('{}' as unknown as Uint8Array, [], { now: NOW })).toEqual({ ok: false, reasons: ['not_bytes'] });
    expect(await importPack(new Uint16Array(4) as unknown as Uint8Array, [], { now: NOW })).toEqual({ ok: false, reasons: ['not_bytes'] });
  });
});
