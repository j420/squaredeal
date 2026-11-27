/**
 * Test-only replay of a persisted C1/C2 run log (F22): the real deterministic validator, pack
 * builder and packToEngineHints over a recorded envelope. Used for the committed FAKE log
 * (evidence/WP1/c2-validator-fake-adapter.json — fake adapter, not real inference) and for any real
 * envelope recorded later in test/fixtures/c2-real-envelope/ (see its README).
 */
import { money, type ClauseFact, type Intent, type PolicyPack } from '@sd/domain';
import { PUBLIC_CORPUS } from '../../ai-cloud/src/public-corpus.js';
import { buildPack, packToEngineHints, validateCloudClauseFacts, validateScenarioCandidates, type EngineHints } from '../src/pack/index.js';
import { engine, fitnessOffer, intent as mkIntent, scope } from './pack-fixtures.js';

export type RunLog = { label: string; report: Record<string, unknown>; docId: string; now: string; c1: unknown; c2: unknown; expected?: ReplayPins };
export type ReplayPins = {
  c1: { accepted: number; rejected: Record<string, number> };
  c2: { accepted: number; rejected: Record<string, number> };
  /** Added material witnesses vs the deterministic baseline, per synthetic intent. */
  material: Record<string, { count: number; pairs: string[] }>;
};

/** The two synthetic intents every replay is measured on (fixed; no personal data). */
export const REPLAY_INTENTS = (now: string): Record<string, Intent> => ({
  'no-access-need': mkIntent({ horizonEnd: '2027-06-01T00:00:00Z', maxTotal: money('USD', 0n), confirmedAt: now }),
  'access-through-trial': mkIntent({ horizonEnd: '2027-06-01T00:00:00Z', maxTotal: money('USD', 0n), accessUntil: '2026-12-03T00:00:00Z', confirmedAt: now }),
});

const tally = (rs: { ok: boolean; reasons: string[] }[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const v of rs) if (!v.ok) for (const r of v.reasons) out[r] = (out[r] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
};

export type Replay = { pins: ReplayPins; pack: PolicyPack | null; hints: Record<string, EngineHints>; c1Accepted: ClauseFact[] };

export async function replay(log: RunLog): Promise<Replay> {
  const doc = PUBLIC_CORPUS.find((d) => d.id === log.docId);
  if (!doc) throw new Error(`unknown public doc ${log.docId}`);
  const c1 = validateCloudClauseFacts(log.c1, doc);
  if (!c1.envelopeOk) throw new Error('C1 envelope rejected as a whole');
  const c2 = validateScenarioCandidates(log.c2, doc, c1.accepted);
  if (!c2.envelopeOk) throw new Error('C2 envelope rejected as a whole');
  const built = await buildPack({
    packId: `pk_${doc.id.slice(0, 48)}`, version: '0.1.0', scope: scope({ observedAt: log.now, validTo: '2027-06-01T00:00:00Z' }),
    docs: [{ ...doc, rightsNote: 'Synthetic, fictional text written for Square Deal; no real merchant.' }],
    clauseFacts: c1.accepted, scenarioCandidates: c2.accepted, ambiguities: c1.ambiguities,
    createdWith: { modelId: String(log.report['modelId']), promptVersion: String(log.report['promptVersion']).slice(0, 32), generatedAt: log.now }, now: log.now,
  });
  const hints: Record<string, EngineHints> = {};
  const material: ReplayPins['material'] = {};
  if (built.ok) {
    for (const [k, i] of Object.entries(REPLAY_INTENTS(log.now))) {
      const h = packToEngineHints({ pack: built.pack, trust: 'imported-candidate', offer: fitnessOffer(), intent: i, now: log.now, engine });
      hints[k] = h;
      material[k] = { count: h.material.count, pairs: h.material.pairs };
    }
  }
  return {
    pins: { c1: { accepted: c1.accepted.length, rejected: tally(c1.facts) }, c2: { accepted: c2.accepted.length, rejected: tally(c2.verdicts) }, material },
    pack: built.ok ? built.pack : null, hints, c1Accepted: c1.accepted,
  };
}
