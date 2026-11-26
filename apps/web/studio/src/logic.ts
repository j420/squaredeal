/**
 * Studio orchestration, UI-free and testable with an injected generator. Every displayed cloud
 * item comes from a real `generate()` outcome; nothing here creates model output.
 */
import type { ClauseFact, InferenceOutcome, Instant, PolicyPack } from '@sd/domain';
import { evaluate, planExits } from '@sd/engine';
import type { PublicDoc } from '@sd/ai-cloud';
import {
  BUNDLED_PACK_MANIFEST, C1_INTERPRET_POLICY, C2_GENERATE_TESTS, buildPack, c2Extra, importPack, packToEngineHints,
  validateCloudClauseFacts, validateScenarioCandidates,
  type C1Envelope, type C2Envelope, type ClauseFactValidation, type EngineHints, type ScenarioValidation,
} from './deps.js';
import { DEMO_CASES, scopeFor } from './demo.js';

export type Generator = {
  generate<T>(p: { id: string; version: string; system: string; jsonSchema: Record<string, unknown>; schema: import('zod').ZodType<T>; timeoutMs: number }, doc: PublicDoc, extra?: Record<string, unknown>): Promise<InferenceOutcome<T>>;
};

export type CloudRun<V> = {
  /** The allowlisted document this run was for; runs for another document are never mixed. */
  docId: string;
  promptId: string;
  promptVersion: string;
  modelId: string;
  /** When our page received the response (UTC, second precision). */
  receivedAt: Instant;
  outcome: InferenceOutcome<unknown>;
  /** Raw items exactly as the model returned them (for the "Cloud proposed" cards). */
  rawItems: unknown[];
  validation: V | null;
};

export const toInstant = (ms: number): Instant => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

export async function runC1(gen: Generator, modelId: string, doc: PublicDoc, clock: () => number): Promise<CloudRun<ClauseFactValidation>> {
  const outcome = await gen.generate<C1Envelope>(C1_INTERPRET_POLICY, doc);
  const base = { docId: doc.id, promptId: C1_INTERPRET_POLICY.id, promptVersion: C1_INTERPRET_POLICY.version, modelId, receivedAt: toInstant(clock()), outcome };
  if (!outcome.ok) return { ...base, rawItems: [], validation: null };
  return { ...base, rawItems: [...outcome.value.clauseFacts, ...outcome.value.ambiguities], validation: validateCloudClauseFacts(outcome.value, doc) };
}

export async function runC2(gen: Generator, modelId: string, doc: PublicDoc, facts: readonly ClauseFact[], clock: () => number): Promise<CloudRun<ScenarioValidation>> {
  if (facts.some((f) => f.ref.evidenceId !== `ev_pub_${doc.id}`)) throw new Error('runC2: facts belong to another document');
  const outcome = await gen.generate<C2Envelope>(C2_GENERATE_TESTS, doc, c2Extra(facts));
  const base = { docId: doc.id, promptId: C2_GENERATE_TESTS.id, promptVersion: C2_GENERATE_TESTS.version, modelId, receivedAt: toInstant(clock()), outcome };
  if (!outcome.ok) return { ...base, rawItems: [], validation: null };
  return { ...base, rawItems: [...outcome.value.scenarioCandidates], validation: validateScenarioCandidates(outcome.value, doc, facts) };
}

export type PackBuild = { ok: true; pack: PolicyPack; json: string; trust: 'bundled-reviewed' | 'imported-candidate' } | { ok: false; issues: string[] };

export async function assemblePack(doc: PublicDoc, c1: CloudRun<ClauseFactValidation>, c2: CloudRun<ScenarioValidation> | null, now: Instant): Promise<PackBuild> {
  if (c1.docId !== doc.id || (c2 !== null && c2.docId !== doc.id)) return { ok: false, issues: ['run_document_mismatch'] };
  if (!c1.validation) return { ok: false, issues: ['no_valid_c1_output'] };
  const region = c1.validation.accepted.find((f) => f.key === 'scope.region')?.value;
  const scope = scopeFor(doc.id, now, typeof region === 'string' ? region : undefined);
  if (!scope) return { ok: false, issues: ['no_scope_for_document'] };
  const r = await buildPack({
    packId: `pk_${doc.id.slice(0, 48)}`,
    version: '0.1.0',
    scope,
    docs: [{ id: doc.id, title: doc.title, text: doc.text, rightsNote: 'Synthetic, fictional text written for Square Deal; no real merchant.' }],
    clauseFacts: c1.validation.accepted,
    scenarioCandidates: c2?.validation?.accepted ?? [],
    ambiguities: c1.validation.ambiguities,
    createdWith: { modelId: c1.modelId, promptVersion: c2 ? `${c1.promptVersion}+${c2.promptVersion}`.slice(0, 32) : c1.promptVersion, generatedAt: c2?.receivedAt ?? c1.receivedAt },
    now,
  });
  if (!r.ok) return r;
  // Re-import our own export exactly as the extension would: trust is decided by provenance.
  const imp = await importPack(new TextEncoder().encode(r.json), BUNDLED_PACK_MANIFEST, { now });
  if (!imp.ok) return { ok: false, issues: imp.reasons };
  return { ok: true, pack: imp.pack, json: r.json, trust: imp.trust };
}

export type Comparison = { label: string; hints: EngineHints }[];

/** Baseline (deterministic engine only) vs baseline + pack candidates, for each demo intent. Local, no cloud. */
export function compare(pack: PolicyPack, trust: 'bundled-reviewed' | 'imported-candidate', docId: string, now: Instant): Comparison | null {
  const c = DEMO_CASES.find((d) => d.docId === docId);
  if (!c) return null;
  return c.intents.map((i) => ({
    label: i.label,
    hints: packToEngineHints({ pack, trust, offer: c.offer(now), intent: i.intent(now), now, engine: { evaluate, planExits } }),
  }));
}
