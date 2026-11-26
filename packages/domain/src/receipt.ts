/**
 * Receipt lifecycle contract (G4, F17/F18/F33/F34/F42). Event-sourced; status is derived, never
 * set. 'observed' means observed on a page/document, not verified merchant back-end truth.
 */
import { z } from 'zod';
import { InstantSchema } from './time.js';
import { MoneySchema } from './money.js';
import { EvidenceIdSchema } from './evidence.js';

export const ReceiptEventTypeSchema = z.enum(['OFFER_OBSERVED', 'SELECTION_VERIFIED', 'PURCHASE_REPORTED', 'CONFIRMATION_OBSERVED', 'CANCEL_REQUEST_OBSERVED', 'CANCEL_EFFECTIVE_OBSERVED', 'CHARGE_OBSERVED', 'REFUND_OBSERVED', 'CORRECTION_RECORDED']);
export const ReceiptEventSchema = z.strictObject({
  id: z.string().regex(/^evt_[a-z0-9]{8,40}$/),
  receiptId: z.string().regex(/^rcpt_[a-z0-9]{8,40}$/),
  eventType: ReceiptEventTypeSchema,
  /** When it happened per the evidence (null = unknown; never invented). */
  occurredAt: InstantSchema.nullable(),
  /** When Square Deal recorded it. */
  observedAt: InstantSchema,
  source: z.enum(['observed', 'user_report', 'simulated']),
  evidenceIds: z.array(EvidenceIdSchema).max(8),
  amount: MoneySchema.nullable(),
  planLabel: z.string().max(120).nullable(),
  dedupeKey: z.string().max(128),
  supersedes: z.string().regex(/^evt_[a-z0-9]{8,40}$/).nullable(),
});
export type ReceiptEvent = z.infer<typeof ReceiptEventSchema>;

export type ReceiptStatusFlag = 'DRAFT' | 'PURCHASE_REPORTED' | 'ACTIVE_OBSERVED' | 'CANCEL_REQUESTED' | 'CANCEL_EFFECTIVE_OBSERVED' | 'RENEWAL_OBSERVED' | 'DISCREPANCY_CANDIDATE' | 'RESOLVED_OBSERVED' | 'NEEDS_EVIDENCE';
