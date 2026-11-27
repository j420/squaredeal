/**
 * Fact<T> (REVIEW §3.1): explicit epistemic state per field. `not_applicable` (evidenced
 * absence, e.g. "no renewal") is distinct from `unknown`. Unknown is never zero.
 */
import { z } from 'zod';
import { EvidenceRefSchema, type EvidenceRef } from './evidence.js';

export type Fact<T> =
  | { kind: 'observed'; value: T; refs: EvidenceRef[] }
  | { kind: 'derived'; value: T; refs: EvidenceRef[]; formulaId: string }
  | { kind: 'not_applicable'; refs: EvidenceRef[] }
  | { kind: 'alternatives'; candidates: { altId: string; value: T; refs: EvidenceRef[]; source: 'wording' | 'hypothesis' }[]; exhaustive: boolean }
  | { kind: 'unknown'; missing: string; reason: string }
  | { kind: 'conflict'; refs: EvidenceRef[]; reason: string };

export function factSchema<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('observed'), value, refs: z.array(EvidenceRefSchema).min(1).max(8) }),
    z.strictObject({ kind: z.literal('derived'), value, refs: z.array(EvidenceRefSchema).min(1).max(8), formulaId: z.string().max(64) }),
    z.strictObject({ kind: z.literal('not_applicable'), refs: z.array(EvidenceRefSchema).min(1).max(8) }),
    z.strictObject({ kind: z.literal('alternatives'), exhaustive: z.boolean(), candidates: z.array(z.strictObject({
      altId: z.string().regex(/^[a-z0-9_]{1,32}$/), value, refs: z.array(EvidenceRefSchema).max(8), source: z.enum(['wording', 'hypothesis']),
    })).min(2).max(4) }),
    z.strictObject({ kind: z.literal('unknown'), missing: z.string().max(64), reason: z.string().max(200) }),
    z.strictObject({ kind: z.literal('conflict'), refs: z.array(EvidenceRefSchema).min(2).max(8), reason: z.string().max(200) }),
  ]);
}

/**
 * `unknown.reason` set when a definite fact was downgraded because the page holds possibly-hidden
 * text (ADR-0010 v3, page-level rule). Shared so extraction and UI copy cannot drift. The identifier
 * keeps its v1 name; the meaning is now "on this page".
 */
export const HIDDEN_NEXT_TO_CITED_REASON = 'possibly hidden text on this page';
/** ADR-0010 v3.1: the same page-level downgrade, because some page text could not be read (a coverage gap). */
export const UNREAD_CONTENT_REASON = 'page text that could not be read';
/** True for either page-level ADR-0010 downgrade (hidden text, or unread text): "can't rely on", never "not stated". */
export const isHiddenNextToCited = (f: Fact<unknown> | undefined): boolean => f?.kind === 'unknown' && (f.reason === HIDDEN_NEXT_TO_CITED_REASON || f.reason === UNREAD_CONTENT_REASON);
export const isUnreadContent = (f: Fact<unknown> | undefined): boolean => f?.kind === 'unknown' && f.reason === UNREAD_CONTENT_REASON;

export const observed = <T>(value: T, refs: EvidenceRef[]): Fact<T> => ({ kind: 'observed', value, refs });
export const notApplicable = <T>(refs: EvidenceRef[]): Fact<T> => ({ kind: 'not_applicable', refs });
export const unknown = <T>(missing: string, reason = 'not evidenced'): Fact<T> => ({ kind: 'unknown', missing, reason });

/** Determinate = usable as a definite premise. */
export function isDeterminate<T>(f: Fact<T>): f is Extract<Fact<T>, { kind: 'observed' | 'derived' }> {
  return f.kind === 'observed' || f.kind === 'derived';
}
export function refsOf<T>(f: Fact<T>): EvidenceRef[] {
  switch (f.kind) {
    case 'observed': case 'derived': case 'not_applicable': case 'conflict': return f.refs;
    case 'alternatives': return f.candidates.flatMap((c) => c.refs);
    case 'unknown': return [];
  }
}

/** Closed/open-ended range of a scalar (e.g. processing delay). */
export type Range<T> = { lo: T; hi: T; loClosed: boolean; hiClosed: boolean };
