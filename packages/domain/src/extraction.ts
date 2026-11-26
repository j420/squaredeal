/**
 * N1 extraction proposal contract (F21 local half). This is what the on-device model may
 * PROPOSE; it is never trusted. packages/extract validates every quote exactly against the
 * captured evidence, re-parses numbers deterministically FROM THE QUOTE (the model's parsed value
 * must agree), and compiles validated proposals into Offer Facts. Anything failing → unknown.
 * The same schema is produced by the deterministic rules extractor (rules-only fallback).
 */
import { z } from 'zod';
import { EvidenceIdSchema } from './evidence.js';

const Quote = z.string().min(1).max(300);
const Cite = z.strictObject({ evidenceId: EvidenceIdSchema, quote: Quote });
/** A field is either explicitly stated (with citation) or not stated. No guessing. */
function proposed<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('stated'), value, cite: Cite }),
    z.strictObject({ status: z.literal('not_stated') }),
  ]);
}

export const AmountTextSchema = z.string().regex(/^\d{1,9}\.\d{2}$/); // USD-style for H
export const PeriodSchema = z.enum(['week', 'month', 'year', 'one_time']);

export const OfferProposalSchema = z.strictObject({
  options: z.array(z.strictObject({
    optionKey: z.string().regex(/^[a-z0-9_]{1,32}$/),
    label: z.string().max(120),
    labelCite: Cite,
    dueNow: proposed(AmountTextSchema),
    trialDays: proposed(z.number().int().min(0).max(366)),
    recurringAmount: proposed(AmountTextSchema),
    recurringPeriod: proposed(PeriodSchema),
    fixedChargeCount: proposed(z.number().int().min(0).max(52)),
    fixedChargeAmount: proposed(AmountTextSchema),
    quantity: proposed(z.number().int().min(0).max(1000)),
    extraFeesIncluded: proposed(z.boolean()),
  })).min(1).max(6),
  cancellation: z.strictObject({
    effectiveOn: proposed(z.enum(['request', 'completion'])),
    processingMaxHours: proposed(z.number().int().min(0).max(2160)),
    accessEnd: proposed(z.enum(['on_request', 'on_completion', 'at_period_end'])),
    deadline: proposed(z.enum(['before_trial_end', 'before_renewal'])),
  }),
  addOns: z.array(z.strictObject({
    label: z.string().max(120), labelCite: Cite,
    amount: proposed(AmountTextSchema),
    optional: proposed(z.boolean()),
  })).max(4),
});
export type OfferProposal = z.infer<typeof OfferProposalSchema>;
