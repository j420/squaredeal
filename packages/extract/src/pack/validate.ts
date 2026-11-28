/**
 * Validators for UNTRUSTED cloud output (C1 clause facts, C2 scenario candidates). Every item
 * is checked independently and either accepted (converted to the frozen pack types, with
 * evidence refs located by us) or rejected with machine-readable reasons. Pure and
 * deterministic: no network, no clock, no model.
 */
import type { ClauseFact, EvidenceRef, ScenarioCandidate } from '@sd/domain';
import {
  C1EnvelopeSchema, C2EnvelopeSchema, CloudAmbiguitySchema, CloudClauseFactSchema, CloudScenarioCandidateSchema,
  MAX_AMBIGUITIES, MAX_CLAUSE_FACTS, MAX_SCENARIO_CANDIDATES, SCENARIO_TEMPLATES,
  type ClauseFactKey, type CloudScenarioCandidate,
} from './cloud-output.js';
import {
  ACCESS_END, BENIGN_CONDITIONS, BOUND_PHRASES, BOUND_WORDS, EFFECTIVE_ON, FORBIDDEN_PROSE, INCLUSIVITY, LOWER_BOUND_WORDS,
  NON_INTEGER_NUMBER, REGIONS, RENEWAL_AUTOMATIC, TOPIC,
  durationsIn, enumSupported, hasContradiction, locateQuote, type Located,
} from './derive.js';
import { canonicalize, sha256HexSync } from './jcs.js';

/** A public document as the validator needs it (structural; matches ai-cloud `PublicDoc`). */
export type PublicDocInput = { readonly id: string; readonly text: string };

export const MAX_OFFSET_SEC = 400n * 86400n;      // |requestOffsetSec| ≤ 400 days
export const MAX_PROCESSING_SEC = 2160n * 3600n;  // = ClauseFact processingMaxHours max (90 days)

export type RejectReason =
  | 'schema' | 'unknown_key' | 'unknown_template' | 'evidence_id_invalid'
  | 'quote_too_short' | 'quote_not_found' | 'quote_ambiguous' | 'quote_off_topic'
  | 'value_not_in_quote' | 'unit_not_fixed_length' | 'duration_ambiguous_in_quote' | 'bound_direction_unclear'
  | 'enum_not_supported_by_quote' | 'enum_ambiguous_in_quote' | 'region_not_in_table'
  | 'conflicting_values' | 'duplicate' | 'over_max_count' | 'out_of_range'
  | 'hypothesis_value_not_in_enum' | 'hypothesis_field_not_in_quote' | 'anchor_not_supported_by_quote'
  | 'processing_not_derivable' | 'processing_exceeds_stated_bound' | 'access_not_in_quote' | 'cancellation_not_in_quote'
  | 'prose_forbidden_content' | 'envelope_schema'
  | 'negation_or_condition_in_quote' | 'number_format_unsupported' | 'non_canonical_number';

export type ItemVerdict<T> =
  | { index: number; ok: true; item: T; reasons: [] }
  | { index: number; ok: false; reasons: RejectReason[]; detail: string };

/** Evidence id for an allowlisted public document (must satisfy EvidenceIdSchema). */
export function publicEvidenceId(docId: string): string | null {
  return /^[a-z0-9-]{1,60}$/.test(docId) ? `ev_pub_${docId}` : null;
}

function refFor(docId: string, loc: Located): EvidenceRef | null {
  const id = publicEvidenceId(docId);
  return id ? { evidenceId: id, quote: loc.quote, start: loc.start, end: loc.end } : null;
}

function schemaDetail(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues.slice(0, 3).map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`).join('; ').slice(0, 200);
}

// ── C1: clause facts ─────────────────────────────────────────────────────────────────────

/** Re-derive one clause fact's value from its quote. Returns the reasons it fails (empty = ok). */
export function deriveClauseFact(key: ClauseFactKey, value: unknown, quote: string): RejectReason[] {
  const topic = TOPIC[key];
  if (topic && !topic.test(quote)) return ['quote_off_topic'];
  switch (key) {
    case 'cancellation.effectiveOn': {
      const r = enumSupported(quote, EFFECTIVE_ON, value as 'request' | 'completion');
      return r.ok ? [] : [r.reason];
    }
    case 'cancellation.accessEnd': {
      const r = enumSupported(quote, ACCESS_END, value as 'on_request' | 'on_completion' | 'at_period_end');
      return r.ok ? [] : [r.reason];
    }
    case 'renewal.automatic': {
      const r = enumSupported(quote, RENEWAL_AUTOMATIC, value === true ? 'true' : 'false', BENIGN_CONDITIONS);
      return r.ok ? [] : [r.reason];
    }
    case 'scope.region': {
      if (typeof value !== 'string' || !(value in REGIONS)) return ['region_not_in_table'];
      const r = enumSupported(quote, REGIONS, value);
      return r.ok ? [] : [r.reason];
    }
    case 'cancellation.processingMaxHours': {
      const r = deriveProcessingMax(quote);
      if (!r.ok) return [r.reason];
      if (typeof value !== 'number' || r.seconds !== BigInt(value) * 3600n) return ['value_not_in_quote'];
      return [];
    }
  }
}

/**
 * The maximum cancellation-processing time a quote states, or why it states none. Requires: a
 * cancellation-processing topic, exactly one fixed-unit integer duration, an upper-bound word, no
 * lower-bound wording, no decimal/grouped numbers, and no negation/condition outside the bound phrase.
 */
export function deriveProcessingMax(quote: string): { ok: true; seconds: bigint } | { ok: false; reason: RejectReason } {
  if (!TOPIC['cancellation.processingMaxHours']?.test(quote)) return { ok: false, reason: 'quote_off_topic' };
  if (NON_INTEGER_NUMBER.test(quote)) return { ok: false, reason: 'number_format_unsupported' };
  const ds = durationsIn(quote);
  if (ds.length === 0) return { ok: false, reason: 'value_not_in_quote' };
  if (ds.some((d) => !d.fixed)) return { ok: false, reason: 'unit_not_fixed_length' };
  if (ds.length > 1) return { ok: false, reason: 'duration_ambiguous_in_quote' };
  let rest = quote.toLowerCase();
  for (const p of BOUND_PHRASES) rest = rest.split(p).join(' '); // "no more than" is an upper bound, not "more than"
  if (LOWER_BOUND_WORDS.test(rest) || !BOUND_WORDS.test(quote)) return { ok: false, reason: 'bound_direction_unclear' };
  if (hasContradiction(rest)) return { ok: false, reason: 'negation_or_condition_in_quote' };
  const d = ds[0];
  return d ? { ok: true, seconds: d.seconds } : { ok: false, reason: 'value_not_in_quote' };
}

export type ValidatedAmbiguity = { key: ClauseFactKey; ref: EvidenceRef };
export type ClauseFactValidation = {
  envelopeOk: boolean;
  accepted: ClauseFact[];
  ambiguities: ValidatedAmbiguity[];
  facts: ItemVerdict<ClauseFact>[];
  ambiguityVerdicts: ItemVerdict<ValidatedAmbiguity>[];
};

const factKey = (f: ClauseFact): string => `${f.key}=${String(f.value)}`;

export function validateCloudClauseFacts(output: unknown, doc: PublicDocInput): ClauseFactValidation {
  const env = C1EnvelopeSchema.safeParse(output);
  if (!env.success) return { envelopeOk: false, accepted: [], ambiguities: [], facts: [], ambiguityVerdicts: [] };
  const evId = publicEvidenceId(doc.id);
  const facts: ItemVerdict<ClauseFact>[] = env.data.clauseFacts.map((raw, index): ItemVerdict<ClauseFact> => {
    const key = (raw as { key?: unknown } | null)?.key;
    const p = CloudClauseFactSchema.safeParse(raw);
    if (!p.success) {
      const known = typeof key === 'string' && (TOPIC[key] !== undefined);
      return { index, ok: false, reasons: [known ? 'schema' : 'unknown_key'], detail: schemaDetail(p.error.issues) };
    }
    if (!evId) return { index, ok: false, reasons: ['evidence_id_invalid'], detail: 'document id cannot form an evidence id' };
    const loc = locateQuote(doc.text, p.data.quote);
    if (!loc.ok) return { index, ok: false, reasons: [loc.reason], detail: 'quote must occur exactly once, verbatim' };
    const why = deriveClauseFact(p.data.key, p.data.value, loc.loc.quote);
    if (why.length > 0) return { index, ok: false, reasons: why, detail: `${p.data.key}=${String(p.data.value)} not re-derivable from the quote` };
    const ref = refFor(doc.id, loc.loc);
    if (!ref) return { index, ok: false, reasons: ['evidence_id_invalid'], detail: '' };
    return { index, ok: true, item: { key: p.data.key, value: p.data.value, ref } as ClauseFact, reasons: [] };
  });
  // Conflicts (same key, different values) reject every member; exact duplicates keep the first.
  const valuesByKey = new Map<string, Set<string>>();
  for (const v of facts) if (v.ok) {
    const s = valuesByKey.get(v.item.key) ?? new Set<string>();
    s.add(String(v.item.value));
    valuesByKey.set(v.item.key, s);
  }
  const seen = new Set<string>();
  let count = 0;
  for (let i = 0; i < facts.length; i++) {
    const v = facts[i];
    if (!v?.ok) continue;
    let reason: RejectReason | null = null;
    if ((valuesByKey.get(v.item.key)?.size ?? 0) > 1) reason = 'conflicting_values';
    else if (seen.has(factKey(v.item))) reason = 'duplicate';
    else if (count >= MAX_CLAUSE_FACTS) reason = 'over_max_count';
    if (reason) { facts[i] = { index: v.index, ok: false, reasons: [reason], detail: v.item.key }; continue; }
    seen.add(factKey(v.item));
    count++;
  }
  const ambSeen = new Set<string>();
  const ambiguityVerdicts = env.data.ambiguities.map((raw, index): ItemVerdict<ValidatedAmbiguity> => {
    const p = CloudAmbiguitySchema.safeParse(raw);
    if (!p.success) return { index, ok: false, reasons: ['schema'], detail: schemaDetail(p.error.issues) };
    if (FORBIDDEN_PROSE.test(p.data.note)) return { index, ok: false, reasons: ['prose_forbidden_content'], detail: 'note' };
    const loc = locateQuote(doc.text, p.data.quote);
    if (!loc.ok) return { index, ok: false, reasons: [loc.reason], detail: 'quote must occur exactly once, verbatim' };
    const ref = refFor(doc.id, loc.loc);
    if (!ref) return { index, ok: false, reasons: ['evidence_id_invalid'], detail: '' };
    const k = `${p.data.key}@${loc.loc.start}`;
    if (ambSeen.has(k)) return { index, ok: false, reasons: ['duplicate'], detail: p.data.key };
    if (ambSeen.size >= MAX_AMBIGUITIES) return { index, ok: false, reasons: ['over_max_count'], detail: '' };
    ambSeen.add(k);
    return { index, ok: true, item: { key: p.data.key, ref }, reasons: [] };
  });
  return {
    envelopeOk: true,
    accepted: facts.flatMap((v) => (v.ok ? [v.item] : [])),
    ambiguities: ambiguityVerdicts.flatMap((v) => (v.ok ? [v.item] : [])),
    facts,
    ambiguityVerdicts,
  };
}

// ── C2: scenario candidates ──────────────────────────────────────────────────────────────

const ANCHOR_WORDS: Readonly<Record<'purchase' | 'trial_end' | 'next_charge', RegExp>> = {
  purchase: /\b(purchase\w*|order\w*|sign(?:-|\s)?up|subscrib\w*|join\w*|new members?|buy\w*|first box|checkout)\b/i,
  trial_end: /\btrials?\b/i,
  next_charge: /\b(renew\w*|charge\w*|bill\w*)\b/i,
};
const HYPOTHESIS_FIELD_WORDS: Readonly<Record<'effectiveOn' | 'accessEnd' | 'inclusivity', RegExp>> = {
  effectiveOn: /\b(takes? effect|effective|cancel\w*)\b/i,
  accessEnd: /\baccess\b/i,
  inclusivity: /\b(before|by|until|prior|no later)\b/i,
};
const HYPOTHESIS_DOMAIN: Readonly<Record<'effectiveOn' | 'accessEnd' | 'inclusivity', readonly string[]>> = {
  effectiveOn: Object.keys(EFFECTIVE_ON),
  accessEnd: Object.keys(ACCESS_END),
  inclusivity: Object.keys(INCLUSIVITY),
};

/** Canonical dedupe key: template + JCS(variables). */
export function candidateKey(c: { template: string; variables: unknown }): string {
  return canonicalize({ template: c.template, variables: c.variables });
}
/**
 * Canonical digit strings for numeric variables ("0259200" → "259200", "-0" → "0"), so dedupe
 * and ids cannot be bypassed by leading zeros. Applied by the validator; verify() requires it.
 */
export function canonicalVariables<V extends Record<string, unknown>>(v: V): V {
  const out: Record<string, unknown> = { ...v };
  for (const k of ['requestOffsetSec', 'processingSec']) {
    const x = out[k];
    if (typeof x === 'string' && /^-?\d+$/.test(x)) out[k] = BigInt(x).toString();
  }
  return out as V;
}
/** Deterministic candidate id: first 64 bits of SHA-256 of the canonical key. */
export function candidateId(c: { template: string; variables: unknown }): string {
  return `sc_${c.template}_${sha256HexSync(candidateKey(c)).slice(0, 16)}`;
}

/** Stated processing upper bound in seconds, from validated facts or the cited quotes. */
function statedProcessingBound(quotes: readonly string[], facts: readonly ClauseFact[]): bigint | null {
  const f = facts.find((x) => x.key === 'cancellation.processingMaxHours');
  if (f && typeof f.value === 'number') return BigInt(f.value) * 3600n;
  let best: bigint | null = null;
  for (const q of quotes) {
    const r = deriveProcessingMax(q);
    if (r.ok && (best === null || r.seconds > best)) best = r.seconds;
  }
  return best;
}

/** Semantic checks of one schema-valid candidate against its located quotes. */
export function deriveScenarioCandidate(c: CloudScenarioCandidate, quotes: readonly string[], facts: readonly ClauseFact[]): RejectReason[] {
  const out: RejectReason[] = [];
  if (FORBIDDEN_PROSE.test(c.rationale)) out.push('prose_forbidden_content');
  const v = c.variables;
  const off = BigInt(v.requestOffsetSec);
  if (off > MAX_OFFSET_SEC || off < -MAX_OFFSET_SEC) out.push('out_of_range');
  if (!quotes.some((q) => ANCHOR_WORDS[v.requestAnchor].test(q))) out.push('anchor_not_supported_by_quote');
  if (c.template === 'cancel_timing') {
    const cv = c.variables as Extract<CloudScenarioCandidate, { template: 'cancel_timing' }>['variables'];
    // A cancellation-timing test with no processing time and no hypothesis ties nothing to its quotes,
    // so it must at least cite cancellation wording (real C2 run, 28 Nov 2026: a price sentence was
    // offered as the evidence for 'cancel at purchase'). With a processing time or a hypothesis, the
    // checks below already require the quote to state that processing bound or hypothesis field.
    if (cv.processingSec === null && cv.hypothesis === null && !quotes.some((q) => /\b(?:cancel\w*|unsubscrib\w*|terminat\w*)\b/i.test(q))) out.push('cancellation_not_in_quote');
    if (cv.processingSec !== null) {
      const p = BigInt(cv.processingSec);
      if (p > MAX_PROCESSING_SEC) out.push('out_of_range');
      const bound = statedProcessingBound(quotes, facts);
      if (bound === null) out.push('processing_not_derivable');
      else if (p > bound) out.push('processing_exceeds_stated_bound');
    }
    if (cv.hypothesis !== null) {
      const h = cv.hypothesis;
      if (!HYPOTHESIS_DOMAIN[h.field].includes(h.value)) out.push('hypothesis_value_not_in_enum');
      if (!quotes.some((q) => HYPOTHESIS_FIELD_WORDS[h.field].test(q))) out.push('hypothesis_field_not_in_quote');
    }
  } else if (!quotes.some((q) => /\baccess\b/i.test(q))) out.push('access_not_in_quote');
  return [...new Set(out)];
}

export type ScenarioValidation = { envelopeOk: boolean; accepted: ScenarioCandidate[]; verdicts: ItemVerdict<ScenarioCandidate>[] };

export function validateScenarioCandidates(output: unknown, doc: PublicDocInput, facts: readonly ClauseFact[]): ScenarioValidation {
  const env = C2EnvelopeSchema.safeParse(output);
  if (!env.success) return { envelopeOk: false, accepted: [], verdicts: [] };
  const seen = new Set<string>();
  let count = 0;
  const verdicts = env.data.scenarioCandidates.map((raw, index): ItemVerdict<ScenarioCandidate> => {
    const tpl = (raw as { template?: unknown } | null)?.template;
    if (typeof tpl !== 'string' || !(SCENARIO_TEMPLATES as readonly string[]).includes(tpl)) {
      return { index, ok: false, reasons: ['unknown_template'], detail: typeof tpl === 'string' ? tpl.slice(0, 40) : '' };
    }
    const parsed = CloudScenarioCandidateSchema.safeParse(raw);
    if (!parsed.success) return { index, ok: false, reasons: ['schema'], detail: schemaDetail(parsed.error.issues) };
    const p = { data: { ...parsed.data, variables: canonicalVariables(parsed.data.variables) } as CloudScenarioCandidate };
    const refs: EvidenceRef[] = [];
    for (const q of p.data.evidenceQuotes) {
      const loc = locateQuote(doc.text, q);
      if (!loc.ok) return { index, ok: false, reasons: [loc.reason], detail: 'every evidence quote must occur exactly once, verbatim' };
      const ref = refFor(doc.id, loc.loc);
      if (!ref) return { index, ok: false, reasons: ['evidence_id_invalid'], detail: '' };
      refs.push(ref);
    }
    const why = deriveScenarioCandidate(p.data, refs.map((r) => r.quote), facts);
    if (why.length > 0) return { index, ok: false, reasons: why, detail: p.data.template };
    const key = candidateKey(p.data);
    if (seen.has(key)) return { index, ok: false, reasons: ['duplicate'], detail: p.data.template };
    if (count >= MAX_SCENARIO_CANDIDATES) return { index, ok: false, reasons: ['over_max_count'], detail: '' };
    seen.add(key);
    count++;
    const item = { id: candidateId(p.data), template: p.data.template, variables: p.data.variables, evidenceRefs: refs, rationale: p.data.rationale } as ScenarioCandidate;
    return { index, ok: true, item, reasons: [] };
  });
  return { envelopeOk: true, accepted: verdicts.flatMap((v) => (v.ok ? [v.item] : [])), verdicts };
}




/**
 * F21 relevance-only lexicon (KEYWORD HEURISTIC, review round 3): word stems that mark subscription
 * terms. Kept separate from the validator TOPIC table, whose broad scope.region words ('only',
 * 'available', 'customers') appear in almost any document. Each stem must start a word; 'plan' must be a whole word.
 */
export const RELEVANCE_STEMS: readonly string[] = ['subscri', 'membership', 'plan', 'recurring', 'billed', 'billing', 'renew', 'auto-renew', 'cancel', 'unsubscrib', 'terminat', 'trial'];
/** 'plan' only as a whole word (plan / plans), so 'planet' or 'planned' do not count. */
const WHOLE_WORD_STEMS = new Set(['plan']);
const RELEVANCE_RE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${RELEVANCE_STEMS.map((x) => (WHOLE_WORD_STEMS.has(x) ? String.raw`${x}s?(?!\p{L})` : x)).join('|')})`, 'iu');

/**
 * F21: deterministic, model-free relevance of a public document — true when any word of the
 * allowlisted text starts with a RELEVANCE_STEMS stem ('subscri'/'renew' also inside a word, e.g.
 * 'resubscribe', 'nonrenewal'). A keyword heuristic, not understanding:
 * model output never enters it, so an empty or mis-keyed model answer can never make a relevant
 * document look irrelevant; a document using none of these words is called not relevant.
 */
export function documentHasPolicyTerms(text: string): boolean {
  // Compatibility forms (fullwidth letters) fold to plain ones; soft hyphens and zero-width characters
  // are removed so they cannot hide a stem. Fails closed: more text can only look relevant, never less.
  const folded = text.normalize('NFKC').replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '');
  return RELEVANCE_RE.test(folded) || /(?:subscri|renew)/i.test(folded);
}
