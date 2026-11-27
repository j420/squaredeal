/**
 * WP1 F23: the reviewed-pack manifest (packages/extract/src/pack/bundledPacks.ts) is well formed.
 * It is EMPTY today (no owner review yet), so the shipped fixture pack is bundled-unreviewed. When
 * the owner adds an entry, this test checks its shape and that it names a committed pack file whose
 * recomputed JCS digest, id and version match (a typo fails closed and fails here).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUNDLED_PACK_MANIFEST, importPack, type BundledPackEntry } from '../src/pack/index.js';

const PACK_DIR = 'apps/extension/src/panel/packs';
const packFiles = readdirSync(PACK_DIR).filter((f) => f.endsWith('.json'));

function manifestIssues(m: readonly BundledPackEntry[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const [i, e] of m.entries()) {
    if (!/^pk_[a-z0-9-]{1,48}$/.test(e.packId)) out.push(`[${i}].packId`);
    if (!/^\d+\.\d+\.\d+$/.test(e.version)) out.push(`[${i}].version`);
    if (!/^sha256:[0-9a-f]{64}$/.test(e.digest)) out.push(`[${i}].digest`);
    if (!/^[A-Za-z0-9 ._-]{1,60}$/.test(e.reviewedBy) || /@/.test(e.reviewedBy)) out.push(`[${i}].reviewedBy`); // a role/handle, never an email
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(e.reviewedAt)) out.push(`[${i}].reviewedAt`);
    if (e.note.length === 0 || e.note.length > 200) out.push(`[${i}].note`);
    const k = `${e.packId}@${e.version}`;
    if (seen.has(k)) out.push(`[${i}]:duplicate`);
    seen.add(k);
  }
  return out;
}

describe('bundled reviewed-pack manifest (F23)', () => {
  it('is empty until the owner signs a pack off', () => {
    expect(BUNDLED_PACK_MANIFEST).toEqual([]);
  });

  it('every entry is well formed and matches a committed pack file by recomputed digest, id and version', async () => {
    expect(manifestIssues(BUNDLED_PACK_MANIFEST)).toEqual([]);
    for (const e of BUNDLED_PACK_MANIFEST) {
      const matches = [];
      for (const f of packFiles) {
        const r = await importPack(new TextEncoder().encode(readFileSync(`${PACK_DIR}/${f}`, 'utf8')), BUNDLED_PACK_MANIFEST, { now: e.reviewedAt, source: 'bundled' });
        if (r.ok && r.digest === e.digest && r.pack.packId === e.packId && r.pack.version === e.version) matches.push(f);
      }
      expect(matches, `${e.packId}@${e.version}`).toHaveLength(1);
    }
  });

  it('the checker catches malformed entries (so a future entry is really checked)', () => {
    const good: BundledPackEntry = { packId: 'pk_x', version: '1.0.0', digest: `sha256:${'a'.repeat(64)}`, reviewedBy: 'owner-role', reviewedAt: '2026-11-28T00:00:00Z', note: 'reviewed against source text' };
    expect(manifestIssues([good])).toEqual([]);
    expect(manifestIssues([{ ...good, digest: 'sha256:abc' }, { ...good, reviewedBy: 'someone@example.test' }, good])).toEqual(['[0].digest', '[1].reviewedBy', '[1]:duplicate', '[2]:duplicate']);
  });
});
