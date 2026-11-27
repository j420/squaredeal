/** Index of a capture's snippets/controls and exact-cite checking (shared by rules + validator). */
import type { CaptureResult, ControlObs, Snippet } from '@sd/domain';
import { DERIVERS, NEGATION_IN_VALUE, type FieldId, type FieldValue } from './derive.js';
import { normalizeText, occurrences, qualifierReason } from './text.js';

export type Cite = { evidenceId: string; quote: string };

export type CaptureIndex = {
  byId: ReadonlyMap<string, { snippet: Snippet; norm: string }>;
  /** Control whose label is this evidence id (first in capture order). */
  controlByLabel: ReadonlyMap<string, ControlObs>;
  /** Visible snippets in document order (order, then evidenceId). */
  visible: readonly Snippet[];
};

export function indexCapture(capture: CaptureResult): CaptureIndex {
  const byId = new Map<string, { snippet: Snippet; norm: string }>();
  for (const s of capture.snippets) if (!byId.has(s.evidenceId)) byId.set(s.evidenceId, { snippet: s, norm: normalizeText(s.text) });
  const controlByLabel = new Map<string, ControlObs>();
  for (const c of capture.controls) if (!controlByLabel.has(c.labelEvidenceId)) controlByLabel.set(c.labelEvidenceId, c);
  const visible = [...byId.values()].map((v) => v.snippet).filter((s) => s.visibility === 'visible')
    .sort((a, b) => a.order - b.order || (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0));
  return { byId, controlByLabel, visible };
}

export type CiteCheck = { ok: true; cite: Cite } | { ok: false; reason: string };

/**
 * A cite grounds a stated value only if: the evidence id exists in this capture, the snippet is
 * 'visible' (suspicious snippets never ground a fact), and the normalized quote occurs exactly
 * once in the normalized snippet text (same rule as domain `checkRef`).
 */
export function checkCite(cite: Cite, idx: CaptureIndex): CiteCheck {
  const e = idx.byId.get(cite.evidenceId);
  if (!e) return { ok: false, reason: 'unknown_evidence_id' };
  if (e.snippet.visibility !== 'visible') return { ok: false, reason: 'suspicious_snippet' };
  const q = normalizeText(cite.quote);
  if (q.length === 0) return { ok: false, reason: 'empty_quote' };
  const n = occurrences(e.norm, q);
  if (n === 0) return { ok: false, reason: 'quote_not_found' };
  if (n > 1) return { ok: false, reason: 'quote_ambiguous' };
  return { ok: true, cite: { evidenceId: cite.evidenceId, quote: q } };
}

/**
 * Ground a stated value (shared by rules, validator and compiler so they cannot drift):
 * exact visible unique cite → no negating/conditional/scoping qualifier in its clause → the value
 * re-derived from the quote alone.
 */
/**
 * F28 (WP3): the cancellation condition of an automatic renewal ("Unless you cancel before then, your
 * plan renews …: you will be charged $5.00 …") is what makes it a renewal, not a qualifier on its
 * amount or period. Only this exact phrase (optionally "before then" / "before your trial ends") is
 * set aside; any other condition, scope or negation in the clause still rejects the quote.
 */
export const RENEWAL_CONDITION_RE = /\b(?:unless you cancel|if you (?:have not|haven't|do not|don't) cancel(?:led)?)(?: (?:before|by) (?:then|(?:the end of )?(?:the|your) (?:free )?(?:trial|trial period|billing period|renewal date)(?: ends)?))?\b/;
const RENEWAL_FIELDS: ReadonlySet<FieldId> = new Set<FieldId>(['recurringAmount', 'recurringPeriod']);

export function groundValue(field: FieldId, cite: Cite, idx: CaptureIndex): { ok: true; cite: Cite; value: FieldValue } | { ok: false; reason: string } {
  const c = checkCite(cite, idx);
  if (!c.ok) return c;
  const norm = idx.byId.get(c.cite.evidenceId)?.norm ?? '';
  // A quote may not cut through a number ("… charged $149" out of "$149,88"): the figure would be misread.
  const at = norm.indexOf(c.cite.quote);
  if (at >= 0) {
    const before = norm.slice(Math.max(0, at - 2), at), after = norm.slice(at + c.cite.quote.length, at + c.cite.quote.length + 2);
    if ((/\d$/.test(c.cite.quote) && /^[.,]?\d/.test(after)) || (/^\d/.test(c.cite.quote) && /\d[.,]?$/.test(before))) return { ok: false, reason: 'quote_cuts_a_number' };
  }
  const q = qualifierReason(norm, c.cite.quote, NEGATION_IN_VALUE.has(field), field === 'deadline', field === 'processingMaxHours', RENEWAL_FIELDS.has(field) ? RENEWAL_CONDITION_RE : undefined);
  if (q) return { ok: false, reason: q };
  const d = DERIVERS[field](c.cite.quote);
  if (!d.ok) return { ok: false, reason: `value_not_derivable_from_quote:${d.reason}` };
  return { ok: true, cite: c.cite, value: d.value };
}
