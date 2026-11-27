/**
 * Studio orchestration, UI-free and testable with an injected generator. Every displayed cloud
 * item comes from a real `generate()` outcome; nothing here creates model output.
 */
import { MAX_PACK_BYTES, type ClauseFact, type InferenceOutcome, type Instant, type PackTrust, type PolicyPack } from '@sd/domain';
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

export type PackBuild = { ok: true; pack: PolicyPack; json: string; trust: PackTrust } | { ok: false; issues: string[] };

export async function assemblePack(doc: PublicDoc, c1: CloudRun<ClauseFactValidation>, c2: CloudRun<ScenarioValidation> | null, now: Instant): Promise<PackBuild> {
  if (c1.docId !== doc.id || (c2 !== null && c2.docId !== doc.id)) return { ok: false, issues: ['run_document_mismatch'] };
  if (!c1.validation) return { ok: false, issues: ['no_valid_c1_output'] };
  // Nothing validated → no pack, nothing to export or apply. Two distinct reasons (review):
  //  - 'no_relevant_terms' (F21: an irrelevant document such as a shipping FAQ) ONLY when C2 has
  //    also run and C1 proposed nothing, or every C1 proposal was rejected solely as off-topic for
  //    its key — the validator then found no subscription term in the document;
  //  - 'no_validated_terms' otherwise (e.g. made-up quotes, wrong values, or C2 not run yet): the
  //    proposals failed validation, which says nothing about whether the document is relevant.
  if (c1.validation.accepted.length === 0 && (c2?.validation?.accepted.length ?? 0) === 0) {
    const offTopicOnly = c1.validation.facts.every((f) => !f.ok && f.reasons.length > 0 && f.reasons.every((r) => r === 'quote_off_topic'));
    const c2Ran = c2 !== null && c2.validation !== null;
    return { ok: false, issues: [c2Ran && offTopicOnly ? 'no_relevant_terms' : 'no_validated_terms'] };
  }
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

/**
 * F21/F23 "Export pack": the exact bytes the user downloads (on click; an own-origin blob, nothing is
 * sent anywhere). Refused unless the pack was built and re-imported here, fits the 256 KB import
 * limit, and is labelled a candidate. The extension and the web preview re-validate every byte on
 * import and always treat it as 'imported-candidate'.
 */
export type PackExport = { ok: true; filename: string; json: string; bytes: number; digest: string } | { ok: false; reason: 'not_built' | 'oversize' | 'not_candidate' };

export function packExportFile(build: PackBuild | null): PackExport {
  if (!build || !build.ok) return { ok: false, reason: 'not_built' };
  if (build.pack.reviewState !== 'candidate' || build.trust === 'bundled-reviewed') return { ok: false, reason: 'not_candidate' };
  const bytes = new TextEncoder().encode(build.json).byteLength;
  if (bytes > MAX_PACK_BYTES) return { ok: false, reason: 'oversize' };
  return { ok: true, filename: `${build.pack.packId}-${build.pack.version}.candidate.json`, json: build.json, bytes, digest: build.pack.digest };
}

export type Comparison = { label: string; hints: EngineHints }[];

/** Baseline (deterministic engine only) vs baseline + pack candidates, for each demo intent. Local, no cloud. */
export function compare(pack: PolicyPack, trust: PackTrust, docId: string, now: Instant): Comparison | null {
  const c = DEMO_CASES.find((d) => d.docId === docId);
  if (!c) return null;
  return c.intents.map((i) => ({
    label: i.label,
    hints: packToEngineHints({ pack, trust, offer: c.offer(now), intent: i.intent(now), now, engine: { evaluate, planExits } }),
  }));
}
