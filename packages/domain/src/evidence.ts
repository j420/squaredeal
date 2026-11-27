/**
 * Evidence graph primitives (F25). Evidence is an *observation* with provenance; digest and
 * local timestamps are integrity hints, NOT independent authentication.
 */
import { z } from 'zod';
import { InstantSchema, epochSec, type Instant } from './time.js';

export const SourceKindSchema = z.enum(['checkout', 'advertisement', 'policy', 'help', 'confirmation', 'invoice', 'cancel', 'user_report']);
export type SourceKind = z.infer<typeof SourceKindSchema>;

export const EvidenceIdSchema = z.string().regex(/^ev_[a-z0-9_-]{1,64}$/);
export type EvidenceId = z.infer<typeof EvidenceIdSchema>;

export const EvidenceRefSchema = z.strictObject({
  evidenceId: EvidenceIdSchema,
  quote: z.string().min(1).max(600),
  start: z.number().int().min(0).optional(),
  end: z.number().int().min(0).optional(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;

/**
 * Evidenced merchant time zone (IANA id) as a Fact<string>. Additive, optional (G1 review FR-2/MT-1):
 * calendar-unit arithmetic that is not backed by a determinate zone fact cannot yield definite
 * assurance in the engine. Defined here (not via fact.ts factSchema) to avoid an import cycle;
 * its inferred type is structurally the domain Fact<string>.
 */
const zoneValue = z.string().min(1).max(64);
const refs = (min: number) => z.array(EvidenceRefSchema).min(min).max(8);
export const ZoneFactSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('observed'), value: zoneValue, refs: refs(1) }),
  z.strictObject({ kind: z.literal('derived'), value: zoneValue, refs: refs(1), formulaId: z.string().max(64) }),
  z.strictObject({ kind: z.literal('not_applicable'), refs: refs(1) }),
  z.strictObject({ kind: z.literal('alternatives'), exhaustive: z.boolean(), candidates: z.array(z.strictObject({
    altId: z.string().regex(/^[a-z0-9_]{1,32}$/), value: zoneValue, refs: z.array(EvidenceRefSchema).max(8), source: z.enum(['wording', 'hypothesis']),
  })).min(2).max(4) }),
  z.strictObject({ kind: z.literal('unknown'), missing: z.string().max(64), reason: z.string().max(200) }),
  z.strictObject({ kind: z.literal('conflict'), refs: refs(2), reason: z.string().max(200) }),
]);

export const SourceScopeSchema = z.strictObject({
  merchantKey: z.string().min(1).max(120),
  planId: z.string().max(120).optional(),
  region: z.string().max(16).optional(),
  version: z.string().max(64).optional(),
  observedAt: InstantSchema,
  validFrom: InstantSchema.optional(),
  validTo: InstantSchema.optional(),
  language: z.string().min(2).max(16),
  /** Evidenced merchant time zone for calendar arithmetic (optional; absent = not evidenced). */
  zone: ZoneFactSchema.optional(),
});
export type SourceScope = z.infer<typeof SourceScopeSchema>;

export const EvidenceSchema = z.strictObject({
  id: EvidenceIdSchema,
  sourceKind: SourceKindSchema,
  scope: SourceScopeSchema,
  revision: z.string().min(1).max(128),
  normalizedText: z.string().max(20000),
  sanitizedOrigin: z.string().max(300),
  captureMethod: z.enum(['dom', 'selection', 'import', 'user_report', 'fixture']),
  contentDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  capturedAt: InstantSchema,
  visibility: z.enum(['visible', 'suspicious']),
  redaction: z.enum(['none', 'redacted']),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

/** Canonical text normalization: NFC, collapse whitespace. Never removes words (negations survive). */
export function normalizeText(s: string): string {
  return s.normalize('NFC').replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ').replace(/\s+/g, ' ').trim();
}

export type RefCheck = { ok: true; start: number; end: number } | { ok: false; reason: string };

/**
 * Exact-quote validation: the quote must occur verbatim in the referenced evidence's
 * normalized text; if offsets are given they must match exactly. Unique match required when
 * offsets are absent, otherwise the reference is ambiguous.
 */
export function checkRef(ref: EvidenceRef, registry: ReadonlyMap<string, Evidence>): RefCheck {
  const ev = registry.get(ref.evidenceId);
  if (!ev) return { ok: false, reason: 'unknown_evidence_id' };
  const q = normalizeText(ref.quote);
  if (q.length === 0) return { ok: false, reason: 'empty_quote' };
  const text = ev.normalizedText;
  if (ref.start !== undefined || ref.end !== undefined) {
    if (ref.start === undefined || ref.end === undefined) return { ok: false, reason: 'partial_offsets' };
    if (text.slice(ref.start, ref.end) !== q) return { ok: false, reason: 'offset_mismatch' };
    return { ok: true, start: ref.start, end: ref.end };
  }
  const first = text.indexOf(q);
  if (first < 0) return { ok: false, reason: 'quote_not_found' };
  if (text.indexOf(q, first + 1) >= 0) return { ok: false, reason: 'quote_ambiguous' };
  return { ok: true, start: first, end: first + q.length };
}

/**
 * The ONE validity-end rule (F26/F23), shared by the pack importer, scope applicability and the
 * panel's pack age: validity is the half-open interval [validFrom, validTo). `validTo` is EXCLUSIVE:
 * at exactly validTo, and after it, the scope is out of date (fail closed at the boundary).
 * Compared as UTC epoch seconds (explicit, never string order).
 */
export function validToReached(validTo: Instant, at: Instant): boolean {
  return epochSec(at) >= epochSec(validTo);
}
/** validFrom is inclusive: not yet valid only strictly before it. */
export function beforeValidFrom(validFrom: Instant, at: Instant): boolean {
  return epochSec(at) < epochSec(validFrom);
}

/** Scope applicability: a policy fact applies to an offer only if every *stated* scope key agrees. */
export type Applicability = 'applies' | 'does_not_apply' | 'unknown';
/**
 * Why a scope does not apply. 'expired': merchant, plan, region and version agree, but validTo has passed.
 * 'version': both sides state a terms/policy version and they differ (F25: a fact about one version of
 * the terms is never applied to another version; a stated fact version against an unstated target
 * version is 'unknown', never 'applies').
 */
export type ScopeMismatch = 'merchant' | 'plan' | 'region' | 'version' | 'expired' | 'not_yet_valid';
const SCOPE_KEYS = [['planId', 'plan'], ['region', 'region'], ['version', 'version']] as const;
export function scopeCheck(fact: SourceScope, target: SourceScope): { applicability: Applicability; mismatch: ScopeMismatch | null } {
  const no = (mismatch: ScopeMismatch) => ({ applicability: 'does_not_apply' as const, mismatch });
  if (fact.merchantKey !== target.merchantKey) return no('merchant');
  let unknown = false;
  for (const [k, why] of SCOPE_KEYS) {
    const a = fact[k], b = target[k];
    if (a !== undefined && b !== undefined && a !== b) return no(why);
    if (a !== undefined && b === undefined) unknown = true; // fact is plan/region/version-scoped; target's is unknown
  }
  if (fact.validTo !== undefined && validToReached(fact.validTo, target.observedAt)) return no('expired');
  if (fact.validFrom !== undefined && beforeValidFrom(fact.validFrom, target.observedAt)) return no('not_yet_valid');
  if (fact.language !== target.language) unknown = true;
  return { applicability: unknown ? 'unknown' : 'applies', mismatch: null };
}
export function scopeApplies(fact: SourceScope, target: SourceScope): Applicability {
  return scopeCheck(fact, target).applicability;
}
