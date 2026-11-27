/**
 * WP1 F21/F23: studio "Export pack" → the exact downloaded bytes → the panel's user import.
 * fake adapter, not real inference: C1/C2 replies are the hand-written FAKE_C1/FAKE_C2 strings
 * (test/fake-generator.ts); the validator, pack builder, importer and engine are real.
 *
 * The exported file is pinned at evidence/WP1/studio-export-fake-adapter.candidate.json so the
 * real-Chromium import specs (tests/e2e/pack-import.spec.ts) use the same bytes. Regenerate with
 * SD_WRITE_EVIDENCE=1 if the pack format changes on purpose; the test fails on any drift otherwise.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_PACK_BYTES } from '@sd/domain';
import { PUBLIC_CORPUS } from '@sd/ai-cloud';
import { assemblePack, packExportFile, runC1, runC2 } from '../src/logic.js';
import { importCandidatePack } from '../../../../packages/extract/src/pack/index.js';
import { FAKE_C1, FAKE_C2, fakeGenerator } from './fake-generator.js';

const FIT = PUBLIC_CORPUS[0]!;
const NOW = '2026-11-26T10:00:00Z';
const clock = () => Date.parse(NOW);
const EVIDENCE = 'evidence/WP1/studio-export-fake-adapter.candidate.json'; // repo-relative (vitest runs from the root)

async function buildExport() {
  const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1, C2_generateTestCandidates: FAKE_C2 });
  const c1 = await runC1(gen, 'fake-model-not-real-inference', FIT, clock);
  const c2 = await runC2(gen, 'fake-model-not-real-inference', FIT, c1.validation!.accepted, clock);
  return { build: await assemblePack(FIT, c1, c2, NOW), c1 };
}

describe('studio export → panel import (fake adapter, not real inference)', () => {
  it('nothing to export before a pack is built, or when the build failed', () => {
    expect(packExportFile(null)).toEqual({ ok: false, reason: 'not_built' });
    expect(packExportFile({ ok: false, issues: ['no_valid_c1_output'] })).toEqual({ ok: false, reason: 'not_built' });
  });

  it('the exported bytes are a candidate pack within 256 KB that the user import accepts as imported-candidate', async () => {
    const { build } = await buildExport();
    const file = packExportFile(build);
    if (!file.ok) throw new Error(file.reason);
    expect(file.filename).toBe('pk_fictional-fitness-plus-terms-v1-0.1.0.candidate.json');
    expect(file.bytes).toBeLessThanOrEqual(MAX_PACK_BYTES);
    const imp = await importCandidatePack(new TextEncoder().encode(file.json), { now: NOW });
    if (!imp.ok) throw new Error(imp.reasons.join());
    expect(imp.trust).toBe('imported-candidate');
    expect(imp.digest).toBe(file.digest);
    expect(imp.pack.reviewState).toBe('candidate');
    expect(imp.pack.createdWith).toMatchObject({ provider: 'firebase-ai-logic', modelId: 'fake-model-not-real-inference' });
    expect(imp.pack.scope.merchantKey).toBe('fictional-fitness-plus');
    // Pinned bytes for the browser round trip.
    if (process.env['SD_WRITE_EVIDENCE'] === '1' || !existsSync(EVIDENCE)) writeFileSync(EVIDENCE, file.json);
    expect(readFileSync(EVIDENCE, 'utf8')).toBe(file.json);
  });

  it('an export claiming review is refused; an oversize export is refused', async () => {
    const { build } = await buildExport();
    if (!build.ok) throw new Error('build');
    expect(packExportFile({ ...build, pack: { ...build.pack, reviewState: 'reviewed' } })).toEqual({ ok: false, reason: 'not_candidate' });
    expect(packExportFile({ ...build, trust: 'bundled-reviewed' })).toEqual({ ok: false, reason: 'not_candidate' });
    expect(packExportFile({ ...build, json: ' '.repeat(MAX_PACK_BYTES + 1) })).toEqual({ ok: false, reason: 'oversize' });
  });
});
