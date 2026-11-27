/** F46 synthetic fixture (test-only): a saved receipt whose renewals are only POSSIBLE, produced by the real engine. */
import { calendarMonths } from '@sd/domain';
import type { ReceiptRecord } from '../src/index.js';
import { PURCHASE, obs, receiptFor, unk } from './fixtures.js';

/** Cancellation planned before the renewal but processing time unknown: each renewal is only POSSIBLE (engine output). */
export function contingentReceipt(id: string): ReceiptRecord {
  const cancel = {
    effectiveOn: obs('completion' as const, 'Cancellation is complete once processed'),
    processing: unk<{ maxSec: string; maxClosed: boolean }>(),
    cutoff: obs({ kind: 'after_purchase' as const, offset: calendarMonths(3) }, 'cancel before your first full-price month'),
    inclusivity: obs('before' as const, 'before'),
    accessEnd: unk<'on_request' | 'on_completion' | 'at_period_end'>(),
  };
  const r = receiptFor('intro', { cancel, plan: { optionId: 'plus_monthly', addOnIds: [], purchaseAt: PURCHASE, cancelRequestAt: '2027-02-20T10:00:00Z' } });
  return { ...r, receiptId: id };
}
