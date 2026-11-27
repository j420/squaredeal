/** Confirmed consumer intent (REVIEW §3.6). Unconfirmed intent is rejected at the type level. */
import { z } from 'zod';
import { CurrencySchema, MoneySchema } from './money.js';
import { InstantSchema } from './time.js';

export const RecurrencePolicySchema = z.enum(['recurring_ok', 'no_renewal_charge', 'no_auto_enrolment']);
export type RecurrencePolicy = z.infer<typeof RecurrencePolicySchema>;

export const IntentSchema = z.strictObject({
  id: z.string().min(1).max(64),
  revision: z.string().min(1).max(64),
  currency: CurrencySchema,
  /** Half-open horizon [purchaseAt, horizonEnd). maxTotal compares Σcharges+fees−refunds inside it. */
  horizonEnd: InstantSchema,
  maxTotal: MoneySchema.optional(),
  maxExitFee: MoneySchema.optional(),
  quantity: z.strictObject({ op: z.enum(['eq', 'le', 'ge']), n: z.number().int().min(0).max(10000) }).optional(),
  recurrencePolicy: RecurrencePolicySchema,
  /** Consumer needs access at least until this instant (exclusive end not required). */
  accessUntil: InstantSchema.optional(),
  /**
   * F21: the region the USER chose (ISO 3166-1 alpha-2), only to decide locally whether a
   * region-scoped public pack applies to this purchase. Never inferred (IP, locale, page) and never
   * sent anywhere; absent = not stated, so a region-scoped pack stays unknown (fail closed).
   */
  region: z.string().regex(/^[A-Z]{2}$/).optional(),
  explicitlyConfirmed: z.literal(true),
  confirmedAt: InstantSchema,
}).refine((i) => (i.maxTotal === undefined || i.maxTotal.currency === i.currency) && (i.maxExitFee === undefined || i.maxExitFee.currency === i.currency), {
  // G1 review MT-10: budgets are never compared across currencies; an intent whose limits are in
  // another currency than its own is rejected (currency is never coerced).
  message: 'maxTotal and maxExitFee must be in the intent currency', path: ['currency'],
});
export type Intent = z.infer<typeof IntentSchema>;
