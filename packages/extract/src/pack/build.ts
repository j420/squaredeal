/**
 * Pack builder: validated cloud output → PolicyPack with an RFC 8785 (JCS) SHA-256 digest.
 * The builder ALWAYS emits reviewState 'candidate'. Review is recorded only by adding the
 * digest to the bundled manifest (bundledPacks.ts), never inside the file (ADR-0007).
 */
import { PolicyPackSchema, type ClauseFact, type Instant, type PolicyPack, type ScenarioCandidate, type SourceScope } from '@sd/domain';
import { jcsDigest, sha256Hex } from './jcs.js';
import type { ValidatedAmbiguity } from './validate.js';
import { verifyPackContent } from './verify.js';

export type BuildPackInput = {
  packId: string;
  version: string;
  scope: SourceScope;
  docs: readonly { id: string; title: string; text: string; rightsNote: string }[];
  clauseFacts: readonly ClauseFact[];
  scenarioCandidates: readonly ScenarioCandidate[];
  ambiguities?: readonly ValidatedAmbiguity[];
  unsupported?: readonly string[];
  /** Validated cloud output (default) — or a developer-authored pack (no runtime-model fields; `tooling` discloses what was used to write it). */
  createdWith: { modelId: string; promptVersion: string; generatedAt: Instant } | { provider: 'developer-authored'; author: string; authoredAt: Instant; tooling: string };
  /** Explicit clock for scope checks (pure). */
  now: Instant;
};

export type BuildResult = { ok: true; pack: PolicyPack; json: string } | { ok: false; issues: string[] };

/** Digest = sha256 over JCS of the pack WITHOUT its `digest` field. */
export async function packDigest(pack: Omit<PolicyPack, 'digest'> | PolicyPack): Promise<string> {
  const rest: Record<string, unknown> = { ...pack };
  delete rest['digest'];
  return jcsDigest(rest);
}

/** Drop keys whose value is `undefined` (JSON has no undefined; JCS refuses it). */
function dropUndefined<T>(v: T): T {
  if (Array.isArray(v)) return v.map(dropUndefined) as T;
  if (v === null || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (x !== undefined) out[k] = dropUndefined(x);
  return out as T;
}

export async function buildPack(input: BuildPackInput): Promise<BuildResult> {
  try {
    return await buildPackUnsafe(input);
  } catch {
    return { ok: false, issues: ['non_canonical_value'] };
  }
}

async function buildPackUnsafe(input: BuildPackInput): Promise<BuildResult> {
  const developerAuthored = 'provider' in input.createdWith && input.createdWith.provider === 'developer-authored';
  // Ambiguity notes come only from cloud C1 output; a developer-authored pack cannot carry them.
  if (developerAuthored && (input.ambiguities ?? []).length > 0) return { ok: false, issues: ['createdWith:developer_authored_claims_cloud_output'] };
  const sourceDocs = [];
  for (const d of input.docs) sourceDocs.push({ docId: d.id, title: d.title, textDigest: `sha256:${await sha256Hex(d.text)}`, text: d.text, rightsNote: d.rightsNote });
  const assumptions = (input.ambiguities ?? []).slice(0, 10).map((a) => `Cloud flagged ${a.key} as ambiguous at characters ${a.ref.start ?? 0}-${a.ref.end ?? 0} of ${a.ref.evidenceId}.`);
  const body = dropUndefined({
    schemaVersion: 1 as const,
    packId: input.packId,
    version: input.version,
    scope: input.scope,
    sourceDocs,
    clauseFacts: [...input.clauseFacts],
    scenarioCandidates: [...input.scenarioCandidates],
    assumptions,
    unsupported: [...(input.unsupported ?? [])],
    createdWith: 'provider' in input.createdWith
      ? { provider: 'developer-authored' as const, author: input.createdWith.author, authoredAt: input.createdWith.authoredAt, tooling: input.createdWith.tooling }
      : { provider: 'firebase-ai-logic' as const, ...input.createdWith },
    reviewState: 'candidate' as const,
  });
  const pack = { ...body, digest: await packDigest(body) };
  const parsed = PolicyPackSchema.safeParse(pack);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.slice(0, 10).map((i) => `schema:${i.path.join('.')}:${i.message}`) };
  const issues = await verifyPackContent(parsed.data, input.now);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, pack: parsed.data, json: JSON.stringify(parsed.data, null, 2) };
}
