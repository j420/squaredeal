/**
 * Policy pack contract (F21/F22/F23, REVIEW §3.11, ADR-0007). DATA ONLY: finite clause facts and
 * template-bound scenario candidates. No code, expressions, regex, URLs to fetch, selectors.
 * Trust comes from provenance (bundled manifest digest), never from the pack's own fields.
 */
import { z } from 'zod';
import { InstantSchema } from './time.js';
import { EvidenceRefSchema, SourceScopeSchema } from './evidence.js';

export const MAX_PACK_BYTES = 256 * 1024;

export const PublicDocumentRefSchema = z.strictObject({
  docId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  title: z.string().max(160),
  textDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  text: z.string().max(20000),
  rightsNote: z.string().max(200),
});

export const ClauseFactSchema = z.discriminatedUnion('key', [
  z.strictObject({ key: z.literal('cancellation.effectiveOn'), value: z.enum(['request', 'completion']), ref: EvidenceRefSchema }),
  z.strictObject({ key: z.literal('cancellation.processingMaxHours'), value: z.number().int().min(0).max(2160), ref: EvidenceRefSchema }),
  z.strictObject({ key: z.literal('cancellation.accessEnd'), value: z.enum(['on_request', 'on_completion', 'at_period_end']), ref: EvidenceRefSchema }),
  z.strictObject({ key: z.literal('renewal.automatic'), value: z.boolean(), ref: EvidenceRefSchema }),
  z.strictObject({ key: z.literal('scope.region'), value: z.string().regex(/^[A-Z]{2}$/), ref: EvidenceRefSchema }),
]);
export type ClauseFact = z.infer<typeof ClauseFactSchema>;

const OffsetSec = z.string().regex(/^-?\d{1,9}$/); // |offset| ≤ ~31 years in seconds; engine clamps to its own caps
export const ScenarioCandidateSchema = z.discriminatedUnion('template', [
  z.strictObject({
    id: z.string().regex(/^sc_[a-z0-9_]{1,40}$/), template: z.literal('cancel_timing'),
    variables: z.strictObject({
      requestAnchor: z.enum(['purchase', 'trial_end', 'next_charge']),
      requestOffsetSec: OffsetSec,
      processingSec: z.string().regex(/^\d{1,9}$/).nullable(),
      hypothesis: z.strictObject({ field: z.enum(['effectiveOn', 'accessEnd', 'inclusivity']), value: z.string().max(32) }).nullable(),
    }),
    evidenceRefs: z.array(EvidenceRefSchema).min(1).max(4),
    rationale: z.string().max(280),
  }),
  z.strictObject({
    id: z.string().regex(/^sc_[a-z0-9_]{1,40}$/), template: z.literal('access_retention'),
    variables: z.strictObject({ needAccessDays: z.number().int().min(0).max(366), requestAnchor: z.enum(['purchase', 'trial_end']), requestOffsetSec: OffsetSec }),
    evidenceRefs: z.array(EvidenceRefSchema).min(1).max(4),
    rationale: z.string().max(280),
  }),
]);
export type ScenarioCandidate = z.infer<typeof ScenarioCandidateSchema>;

export const PackCreatedWithSchema = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('firebase-ai-logic'), modelId: z.string().max(64), promptVersion: z.string().max(32), generatedAt: InstantSchema }),
  /**
   * Written by the project's developers (who may use coding assistants), NOT runtime-model output.
   * `author` is a role or handle (never personal data); `tooling` says honestly what was used to
   * write it (e.g. "Claude Code (AI coding assistant)").
   */
  z.strictObject({ provider: z.literal('developer-authored'), author: z.string().min(1).max(64), authoredAt: InstantSchema, tooling: z.string().min(1).max(80) }),
]);
export type PackCreatedWith = z.infer<typeof PackCreatedWithSchema>;

export const PolicyPackSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packId: z.string().regex(/^pk_[a-z0-9-]{1,48}$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  scope: SourceScopeSchema,
  sourceDocs: z.array(PublicDocumentRefSchema).min(1).max(4),
  clauseFacts: z.array(ClauseFactSchema).max(20),
  scenarioCandidates: z.array(ScenarioCandidateSchema).max(32),
  assumptions: z.array(z.string().max(200)).max(10),
  unsupported: z.array(z.string().max(80)).max(20),
  /**
   * How the pack's items were produced (ADR-0007). 'firebase-ai-logic': validated C1/C2 cloud
   * output (model id and prompt version recorded). 'developer-authored': written by the project's
   * developers (may use coding assistants; `tooling` says which) — not runtime-model output. It has
   * NO runtime-model fields (strict), so it can never be labelled as Square Deal's model output.
   */
  createdWith: PackCreatedWithSchema,
  /** Self-declared; IGNORED for trust (ADR-0007). */
  reviewState: z.enum(['candidate', 'validated', 'reviewed', 'rejected']),
  /** sha256 over RFC 8785 canonical JSON of the pack without this field. */
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
export type PolicyPack = z.infer<typeof PolicyPackSchema>;
/**
 * Trust is assigned by the importer from provenance only:
 *  - 'bundled-reviewed': digest is in the reviewed manifest (human sign-off recorded there);
 *  - 'bundled-unreviewed': shipped inside the build, but no reviewed manifest entry yet;
 *  - 'imported-candidate': anything else.
 * Only 'bundled-reviewed' may merge facts or keep a definite witness; the other two are candidates.
 */
export type PackTrust = 'bundled-reviewed' | 'bundled-unreviewed' | 'imported-candidate';
