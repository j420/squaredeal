/**
 * Evidence graph primitives (F25). Evidence is an *observation* with provenance; digest and
 * local timestamps are integrity hints, NOT independent authentication.
 */
import { z } from 'zod';
import { InstantSchema } from './time.js';

export const SourceKindSchema = z.enum(['checkout', 'advertisement', 'policy', 'help', 'confirmation', 'invoice', 'cancel', 'user_report']);
export type SourceKind = z.infer<typeof SourceKindSchema>;

export const SourceScopeSchema = z.strictObject({
  merchantKey: z.string().min(1).max(120),
  planId: z.string().max(120).optional(),
  region: z.string().max(16).optional(),
  version: z.string().max(64).optional(),
  observedAt: InstantSchema,
  validFrom: InstantSchema.optional(),
  validTo: InstantSchema.optional(),
  language: z.string().min(2).max(16),
});
export type SourceScope = z.infer<typeof SourceScopeSchema>;

export const EvidenceIdSchema = z.string().regex(/^ev_[a-z0-9_-]{1,64}$/);
export type EvidenceId = z.infer<typeof EvidenceIdSchema>;

export const EvidenceRefSchema = z.strictObject({
  evidenceId: EvidenceIdSchema,
  quote: z.string().min(1).max(600),
  start: z.number().int().min(0).optional(),
  end: z.number().int().min(0).optional(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;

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

/** Scope applicability: a policy fact applies to an offer only if every *stated* scope key agrees. */
export type Applicability = 'applies' | 'does_not_apply' | 'unknown';
export function scopeApplies(fact: SourceScope, target: SourceScope): Applicability {
  if (fact.merchantKey !== target.merchantKey) return 'does_not_apply';
  let unknown = false;
  for (const k of ['planId', 'region'] as const) {
    const a = fact[k], b = target[k];
    if (a !== undefined && b !== undefined && a !== b) return 'does_not_apply';
    if (a !== undefined && b === undefined) unknown = true; // fact is plan-scoped; target plan unknown
  }
  if (fact.validTo !== undefined && fact.validTo < target.observedAt) return 'does_not_apply'; // stale
  if (fact.validFrom !== undefined && fact.validFrom > target.observedAt) return 'does_not_apply';
  if (fact.language !== target.language) unknown = true;
  return unknown ? 'unknown' : 'applies';
}
