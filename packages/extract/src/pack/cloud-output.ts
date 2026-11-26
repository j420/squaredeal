/**
 * Strict output schemas for the public cloud prompts C1/C2, DERIVED from the frozen pack
 * contract (`@sd/domain` pack.ts). The model never chooses evidence ids, candidate ids or
 * offsets: it returns verbatim quotes, and our validator locates them in the allowlisted
 * document and assigns ids. Envelopes are deliberately loose per item (`unknown`) so that one
 * bad item is rejected with a machine reason instead of discarding the whole response; every
 * item is then parsed with the strict item schema below.
 */
import { z } from 'zod';
import { ClauseFactSchema, ScenarioCandidateSchema } from '@sd/domain';

export const MAX_CLAUSE_FACTS = 20;          // = PolicyPackSchema.clauseFacts.max
export const MAX_SCENARIO_CANDIDATES = 32;   // = PolicyPackSchema.scenarioCandidates.max
export const MAX_AMBIGUITIES = 10;
/** Envelope caps: 2× the accepted maximum, so over-count is rejected visibly, per item. */
export const ENVELOPE_FACTS = MAX_CLAUSE_FACTS * 2;
export const ENVELOPE_CANDIDATES = MAX_SCENARIO_CANDIDATES * 2;
export const ENVELOPE_AMBIGUITIES = MAX_AMBIGUITIES * 2;

const Quote = z.string().min(1).max(600);

const [cfEff, cfProc, cfAccess, cfRenew, cfRegion] = ClauseFactSchema.options;
/** One C1 clause fact: the pack's ClauseFact with `ref` replaced by a verbatim `quote`. */
export const CloudClauseFactSchema = z.discriminatedUnion('key', [
  cfEff.omit({ ref: true }).extend({ quote: Quote }),
  cfProc.omit({ ref: true }).extend({ quote: Quote }),
  cfAccess.omit({ ref: true }).extend({ quote: Quote }),
  cfRenew.omit({ ref: true }).extend({ quote: Quote }),
  cfRegion.omit({ ref: true }).extend({ quote: Quote }),
]);
export type CloudClauseFact = z.infer<typeof CloudClauseFactSchema>;
export const CLAUSE_FACT_KEYS = ['cancellation.effectiveOn', 'cancellation.processingMaxHours', 'cancellation.accessEnd', 'renewal.automatic', 'scope.region'] as const;
export type ClauseFactKey = (typeof CLAUSE_FACT_KEYS)[number];

export const CloudAmbiguitySchema = z.strictObject({
  key: z.enum(CLAUSE_FACT_KEYS),
  quote: Quote,
  note: z.string().max(200),
});
export type CloudAmbiguity = z.infer<typeof CloudAmbiguitySchema>;

/** Strict C1 output (sent to the model as its response JSON Schema). */
export const C1OutputStrictSchema = z.strictObject({
  clauseFacts: z.array(CloudClauseFactSchema).max(MAX_CLAUSE_FACTS),
  ambiguities: z.array(CloudAmbiguitySchema).max(MAX_AMBIGUITIES),
});
/** Envelope accepted from the adapter; items are validated one by one. */
export const C1EnvelopeSchema = z.strictObject({
  clauseFacts: z.array(z.unknown()).max(ENVELOPE_FACTS),
  ambiguities: z.array(z.unknown()).max(ENVELOPE_AMBIGUITIES),
});
export type C1Envelope = z.infer<typeof C1EnvelopeSchema>;

const EvidenceQuotes = z.array(Quote).min(1).max(4);
const [scCancel, scAccess] = ScenarioCandidateSchema.options;
/** One C2 scenario candidate: the pack's candidate without `id`/`evidenceRefs`, with quotes. */
export const CloudScenarioCandidateSchema = z.discriminatedUnion('template', [
  scCancel.omit({ id: true, evidenceRefs: true }).extend({ evidenceQuotes: EvidenceQuotes }),
  scAccess.omit({ id: true, evidenceRefs: true }).extend({ evidenceQuotes: EvidenceQuotes }),
]);
export type CloudScenarioCandidate = z.infer<typeof CloudScenarioCandidateSchema>;
export const SCENARIO_TEMPLATES = ['cancel_timing', 'access_retention'] as const;
export type ScenarioTemplate = (typeof SCENARIO_TEMPLATES)[number];

export const C2OutputStrictSchema = z.strictObject({
  scenarioCandidates: z.array(CloudScenarioCandidateSchema).max(MAX_SCENARIO_CANDIDATES),
});
export const C2EnvelopeSchema = z.strictObject({
  scenarioCandidates: z.array(z.unknown()).max(ENVELOPE_CANDIDATES),
});
export type C2Envelope = z.infer<typeof C2EnvelopeSchema>;
