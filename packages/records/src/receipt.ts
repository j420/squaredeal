/**
 * Receipt record (F17/F18/F33): an immutable snapshot of what the user saved at purchase time —
 * the selected option's price terms, the cancellation facts, the confirmed intent and the engine's
 * decision worlds (cashflows + uncertain charges) — so later observations can be reconciled against
 * the *saved* model without re-running extraction. Observed events live in a separate append-only
 * log (status.ts / store.ts). Everything here is validated with Zod on save and on every read:
 * stored data is treated as untrusted input.
 */
import { z } from 'zod';
import {
  CONSTRAINT_IDS, ControlObsSchema, CurrencySchema, DurationSchema, EvidenceRefSchema, InstantSchema, IntentSchema, MoneySchema,
  factSchema, type Intent, type Offer,
} from '@sd/domain';
import { validateInput, type EngineDecision } from '@sd/engine';
import { canonicalJson } from './util.js';

export const RECEIPT_DATA_VERSION = 1 as const;

const RECEIPT_ID = /^rcpt_[a-z0-9]{8,40}$/;
export const ReceiptIdSchema = z.string().regex(RECEIPT_ID);
const SecStr = z.string().regex(/^(0|[1-9]\d{0,12})$/);

export const TimeRefSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('absolute'), at: InstantSchema }),
  z.strictObject({ kind: z.literal('after_purchase'), offset: DurationSchema }),
]);
export const ChargeSeriesSchema = z.strictObject({ amount: MoneySchema, count: z.number().int().min(0).max(1200), period: DurationSchema, first: TimeRefSchema });
export const RecurrenceSchema = z.strictObject({ amount: MoneySchema, period: DurationSchema, first: TimeRefSchema });

const VerdictSchema = z.enum(['SAT', 'VIOL', 'UNK']);
const CashFlowSchema = z.strictObject({
  id: z.string().max(200), at: InstantSchema, amount: MoneySchema, kind: z.enum(['charge', 'fee', 'refund']),
  label: z.string().max(200), refs: z.array(EvidenceRefSchema).max(16), certainty: z.literal('modeled'),
});
const UncertainChargeSchema = z.strictObject({
  id: z.string().max(200), at: InstantSchema, amount: MoneySchema.nullable(), label: z.string().max(200), dependsOn: z.array(z.string().max(120)).max(32),
});
const PlanSchema = z.strictObject({ optionId: z.string().max(120), addOnIds: z.array(z.string().max(120)).max(8), purchaseAt: InstantSchema, cancelRequestAt: InstantSchema.nullable() });

export const SnapshotWorldSchema = z.strictObject({
  worldId: z.string().max(200),
  planId: z.string().max(200),
  plan: PlanSchema,
  interpretation: z.record(z.string().max(120), z.string().max(120)),
  interpretationEvidenced: z.boolean(),
  processingSec: SecStr.nullable(),
  cashflows: z.array(CashFlowSchema).max(512),
  uncertainCharges: z.array(UncertainChargeSchema).max(512),
  total: MoneySchema.nullable(),
  totalUnknowns: z.array(z.string().max(120)).max(64),
  lowerBound: MoneySchema.nullable(),
  verdicts: z.strictObject(Object.fromEntries(CONSTRAINT_IDS.map((c) => [c, VerdictSchema])) as Record<(typeof CONSTRAINT_IDS)[number], typeof VerdictSchema>),
});
export type SnapshotWorld = z.infer<typeof SnapshotWorldSchema>;

export const DecisionSnapshotSchema = z.strictObject({
  state: z.enum(['SUPPORTED_IN_MODEL', 'VIOLATION_FOUND', 'NO_SUPPORTED_PLAN', 'UNRESOLVED', 'STALE', 'UNAVAILABLE']),
  engineVersion: z.string().max(32),
  offerRevision: z.string().max(128),
  intentRevision: z.string().max(64),
  packVersions: z.array(z.string().max(64)).max(16),
  computedAt: InstantSchema,
  /** IANA zone the engine used for calendar arithmetic (also used for "same day" matching). */
  zone: z.string().min(1).max(64),
  /** True only when the zone came from an evidenced offer.scope.zone (review H-1). Older records: false (fail-closed). */
  zoneEvidenced: z.boolean().default(false),
  coverageComplete: z.boolean(),
  worlds: z.array(SnapshotWorldSchema).max(256),
});
export type DecisionSnapshot = z.infer<typeof DecisionSnapshotSchema>;

/**
 * How long after the modeled charge instant a charge may *post* (appear on a statement), as
 * evidenced on the merchant's pages. `unknown` (the default) means only same-day matches are
 * definite; a later matching charge is UNRESOLVED, never a discrepancy.
 */
export const PostingDelaySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('evidenced'), maxSec: SecStr, refs: z.array(EvidenceRefSchema).min(1).max(8) }),
  z.strictObject({ kind: z.literal('unknown') }),
]);
export type PostingDelay = z.infer<typeof PostingDelaySchema>;

/** Largest saved offer snapshot (canonical JSON characters); larger snapshots are not kept. */
export const MAX_SAVED_OFFER_CHARS = 256 * 1024;

const MoneyFact = factSchema(MoneySchema);

/**
 * F33: what the page looked like when the record was saved (observed state) and where it came from
 * (source/revision). `revision`/`capturedAt` are always kept; the page address, title and control
 * states are optional — the user chooses them in the save preview. All of it is the user's own
 * observation of the page, never a merchant record.
 */
export const ObservationSchema = z.strictObject({
  /** The checked page's semantic revision (sha256 of its text + controls); equals decision.offerRevision. */
  revision: z.string().min(1).max(128),
  capturedAt: InstantSchema,
  /** origin + path only (the capture already dropped query, fragment and userinfo). */
  url: z.string().min(1).max(300).optional(),
  title: z.string().max(200).optional(),
  /** The page's option/add-on controls as observed (checked/unchecked/selected text), with their visible label. */
  controls: z.array(ControlObsSchema.extend({ label: z.string().max(200).nullable() })).max(24).optional(),
});
export type Observation = z.infer<typeof ObservationSchema>;
const ReceiptRecordBase = z.strictObject({
  dataVersion: z.literal(RECEIPT_DATA_VERSION),
  receiptId: ReceiptIdSchema,
  createdAt: InstantSchema,
  /** Display label chosen/confirmed by the user (e.g. "Fictional Fitness"); untrusted text. */
  merchantLabel: z.string().min(1).max(120),
  planLabel: z.string().min(1).max(120),
  /**
   * `region` (F16): kept only when the checked offer's scope stated one (a validated pack
   * scope.region or an explicit page region claim, never a guess from IP or locale). Absent = the
   * saved terms were not region-scoped / the region was not evidenced.
   */
  scope: z.strictObject({ merchantKey: z.string().min(1).max(120), planId: z.string().min(1).max(120), region: z.string().min(1).max(16).optional() }),
  currency: CurrencySchema,
  purchaseAt: InstantSchema,
  terms: z.strictObject({
    optionId: z.string().max(120),
    dueNow: MoneyFact,
    fixedCharges: factSchema(ChargeSeriesSchema),
    recurring: factSchema(RecurrenceSchema),
  }),
  cancellation: z.strictObject({
    effectiveOn: factSchema(z.enum(['request', 'completion'])),
    processing: factSchema(z.strictObject({ maxSec: SecStr, maxClosed: z.boolean() })),
    cutoff: factSchema(TimeRefSchema),
    inclusivity: factSchema(z.enum(['before', 'at_or_before'])),
  }),
  postingDelay: PostingDelaySchema,
  intent: IntentSchema,
  decision: DecisionSnapshotSchema,
  /**
   * The observed offer exactly as checked when the record was saved (F45: lets the user compare
   * saved offers locally later). Optional: absent on records saved before it existed, and then
   * such a record is simply not comparable. Stored data is untrusted, so on every read it must pass
   * the engine's own input validation, match the decision's offer revision and stay within size.
   */
  offer: z.custom<Offer>((v) => typeof v === 'object' && v !== null && !Array.isArray(v), { message: 'offer must be an object' }).optional(),
  /**
   * Why no offer snapshot was kept: 'too_large' (larger than MAX_SAVED_OFFER_CHARS) or
   * 'not_selected' (the user left it out in the save preview). Either way the record is not comparable.
   */
  offerOmitted: z.enum(['too_large', 'not_selected']).optional(),
  /** F33 observed state and source/revision (absent on records saved before it existed). */
  observation: ObservationSchema.optional(),
});
export const ReceiptRecordSchema = ReceiptRecordBase.superRefine((r, ctx) => {
  if (r.offer !== undefined && r.offerOmitted !== undefined) ctx.addIssue({ code: 'custom', path: ['offerOmitted'], message: 'offerOmitted set while an offer snapshot is present' });
  if (r.observation !== undefined && r.observation.revision !== r.decision.offerRevision) ctx.addIssue({ code: 'custom', path: ['observation', 'revision'], message: 'observation revision differs from the saved decision' });
  if (r.offer === undefined) return;
  let size: number;
  try { size = JSON.stringify(r.offer).length; } catch { ctx.addIssue({ code: 'custom', path: ['offer'], message: 'offer is not plain data' }); return; }
  if (size > MAX_SAVED_OFFER_CHARS) { ctx.addIssue({ code: 'custom', path: ['offer'], message: 'offer snapshot too large' }); return; }
  if ((r.offer as { revision?: unknown }).revision !== r.decision.offerRevision) ctx.addIssue({ code: 'custom', path: ['offer', 'revision'], message: 'offer revision differs from the saved decision' });
  let issues: string[];
  try { issues = validateInput({ offer: r.offer, intent: r.intent, now: r.decision.computedAt }); } catch { issues = ['offer failed validation']; }
  for (const i of issues.slice(0, 8)) ctx.addIssue({ code: 'custom', path: ['offer'], message: i });
});
export type ReceiptRecord = z.infer<typeof ReceiptRecordBase>;

/** Narrow an engine decision to the snapshot kept with the receipt (no derived UI data). */
export function snapshotDecision(d: EngineDecision, zone: string, zoneEvidenced: boolean): DecisionSnapshot {
  return DecisionSnapshotSchema.parse({
    state: d.state, engineVersion: d.engineVersion, offerRevision: d.offerRevision, intentRevision: d.intentRevision,
    packVersions: d.packVersions, computedAt: d.computedAt, zone, zoneEvidenced, coverageComplete: d.coverage.complete,
    worlds: d.worlds.map((w) => ({
      worldId: w.worldId, planId: w.planId, plan: w.plan, interpretation: { ...w.interpretation },
      interpretationEvidenced: w.interpretationEvidenced, processingSec: w.processingSec,
      cashflows: w.cashflows, uncertainCharges: w.uncertainCharges, total: w.total, totalUnknowns: w.totalUnknowns,
      lowerBound: w.lowerBound,
      verdicts: Object.fromEntries(CONSTRAINT_IDS.map((c) => [c, w.constraints[c].verdict])),
    })),
  });
}

export type CreateReceiptInput = {
  receiptId: string;
  createdAt: string;
  merchantLabel: string;
  planLabel: string;
  offer: Offer;
  intent: Intent;
  /** A 'verify' decision for the plan the user actually followed (one plan → one purchase time). */
  decision: EngineDecision;
  /** Computing zone passed to the engine when offer.scope.zone is not evidenced (default 'UTC'). */
  zone?: string;
  postingDelay?: PostingDelay;
  /** F33: observed state and source/revision of the checked page (validated; revision must match). */
  observation?: Observation;
  /** F33 save preview: false when the user left the offer snapshot out (default true). */
  keepOffer?: boolean;
};

export class ReceiptInputError extends Error {
  constructor(readonly issues: string[]) { super(`invalid receipt input: ${issues.join('; ')}`); this.name = 'ReceiptInputError'; }
}

/**
 * Build the immutable receipt snapshot. Refuses plan queries (several candidate plans → ambiguous
 * purchase), mismatched offer/intent revisions and decisions whose worlds disagree on the plan.
 */
export function createReceiptRecord(input: CreateReceiptInput): ReceiptRecord {
  const { offer, intent, decision } = input;
  const issues: string[] = [];
  if (decision.query !== 'verify') issues.push('decision must be a verify query for the followed plan');
  if (decision.offerRevision !== offer.revision) issues.push('decision offerRevision does not match the offer');
  if (decision.intentRevision !== intent.revision) issues.push('decision intentRevision does not match the intent');
  const plans = new Set(decision.worlds.map((w) => JSON.stringify(w.plan)));
  if (plans.size > 1) issues.push('decision worlds disagree on the plan');
  const first = decision.worlds[0];
  if (!first) issues.push('decision has no worlds (stale/unavailable decisions cannot back a receipt)');
  const opt = first ? offer.options.find((o) => o.id === first.plan.optionId) : undefined;
  if (first && !opt) issues.push('plan option not in offer');
  // Same zone the engine computed in: the evidenced scope zone when determinate, else the input zone.
  const zf = offer.scope.zone;
  const evidencedZone = zf && (zf.kind === 'observed' || zf.kind === 'derived') ? zf.value : null;
  if (evidencedZone !== null && input.zone !== undefined && input.zone !== evidencedZone) issues.push('zone differs from the evidenced offer.scope.zone');
  if (issues.length > 0 || !first || !opt) throw new ReceiptInputError(issues);
  const zone = evidencedZone ?? input.zone ?? 'UTC';
  const parsed = ReceiptRecordSchema.safeParse({
    dataVersion: RECEIPT_DATA_VERSION,
    receiptId: input.receiptId,
    createdAt: input.createdAt,
    merchantLabel: input.merchantLabel,
    planLabel: input.planLabel,
    scope: { merchantKey: offer.scope.merchantKey, planId: offer.scope.planId ?? opt.id, ...(offer.scope.region !== undefined && offer.scope.region !== '' ? { region: offer.scope.region } : {}) },
    currency: intent.currency,
    purchaseAt: first.plan.purchaseAt,
    terms: { optionId: opt.id, dueNow: opt.dueNow, fixedCharges: opt.fixedCharges, recurring: opt.recurring },
    cancellation: {
      effectiveOn: offer.cancellation.effectiveOn, processing: offer.cancellation.processing,
      cutoff: offer.cancellation.cutoff, inclusivity: offer.cancellation.inclusivity,
    },
    postingDelay: input.postingDelay ?? { kind: 'unknown' },
    intent,
    decision: snapshotDecision(decision, zone, evidencedZone !== null),
    // A valid offer too large to keep is saved without a snapshot (the record is then not comparable), never a failed save.
    ...(input.keepOffer === false ? { offerOmitted: 'not_selected' as const } : offerFits(offer) ? { offer: structuredClone(offer) } : { offerOmitted: 'too_large' as const }),
    ...(input.observation !== undefined ? { observation: input.observation } : {}),
  });
  if (!parsed.success) throw new ReceiptInputError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return parsed.data;
}

function offerFits(offer: Offer): boolean {
  try { return JSON.stringify(offer).length <= MAX_SAVED_OFFER_CHARS; } catch { return false; }
}

export type SavedOfferStatus =
  | { ok: true; offer: Offer }
  | { ok: false; reason: 'not_saved' | 'too_large' | 'mismatch' };

/**
 * Whether a record's saved offer snapshot can be used to compare it (F45). The snapshot must agree
 * with the receipt's own locked terms, scope and cancellation facts (same option, same evidenced
 * price facts and refs, same merchant/plan scope, same cancellation facts); any disagreement is
 * reported as `mismatch` and the record is not comparable. Never throws on stored data.
 */
export function savedOfferStatus(r: ReceiptRecord): SavedOfferStatus {
  if (r.offer === undefined) return { ok: false, reason: r.offerOmitted === 'too_large' ? 'too_large' : 'not_saved' };
  const o = r.offer;
  const same = (a: unknown, b: unknown): boolean => { try { return canonicalJson(a) === canonicalJson(b); } catch { return false; } };
  try {
    const opt = Array.isArray(o.options) ? o.options.find((x) => x?.id === r.terms.optionId) : undefined;
    const ok = opt !== undefined
      && same(opt.dueNow, r.terms.dueNow) && same(opt.fixedCharges, r.terms.fixedCharges) && same(opt.recurring, r.terms.recurring)
      && same(o.cancellation?.effectiveOn, r.cancellation.effectiveOn) && same(o.cancellation?.processing, r.cancellation.processing)
      && same(o.cancellation?.cutoff, r.cancellation.cutoff) && same(o.cancellation?.inclusivity, r.cancellation.inclusivity)
      && o.scope?.merchantKey === r.scope.merchantKey && (o.scope.planId ?? opt.id) === r.scope.planId
      && (o.scope.region || undefined) === r.scope.region
      && o.revision === r.decision.offerRevision;
    return ok ? { ok: true, offer: o } : { ok: false, reason: 'mismatch' };
  } catch { return { ok: false, reason: 'mismatch' }; }
}
