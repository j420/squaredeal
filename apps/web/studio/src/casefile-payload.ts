/**
 * F20/F37: build a synthetic C3 Case File payload from the LOCAL reconciliation of a SYNTHETIC
 * receipt (review WP5). The case kind sent is exactly the deterministic classification computed by
 * @sd/records reconcile: 'consistent' (e.g. a disclosed renewal), 'discrepancy' (the saved model
 * does not explain the charge) or 'unresolved' (missing or ambiguous evidence). The model never
 * decides the kind; it can only pick a template that the kind allows (C3 validateC3Choice).
 *
 * Privacy, fail closed (owner/lead decision recorded in STATUS F37): this is a TEMPLATE-ONLY,
 * SYNTHETIC path. Only receipts whose merchant and plan labels are in the fixed fictional C3 label
 * enums, with a `syn_` case id, can produce a payload; every fact is a formatted date, amount or a
 * fixed renewal-terms enum value (no quotes, no page text, no user text). The real PublicCloudModel
 * still refuses C3 documents (not in the public allowlist; this file does not change that).
 * Pure: no network, no storage.
 */
import { formatMoney, type ReceiptEvent } from '@sd/domain';
import {
  C3_MERCHANT_LABELS, C3_PAYLOAD_SCHEMA_ID, C3_PLAN_LABELS, C3_RENEWAL_TERMS, checkC3Payload, type C3Fact, type C3PayloadCheck,
} from '@sd/ai-cloud';
import { formatDay } from '../../../../packages/records/src/draft.js';
import type { ReceiptRecord } from '../../../../packages/records/src/receipt.js';
import type { Reconciliation } from '../../../../packages/records/src/reconcile.js';

export type C3SourceCase = {
  caseId: string;
  receipt: ReceiptRecord;
  charge: ReceiptEvent;
  /** The local reconciliation of `charge` against `receipt` (deriveStatus / reconcileAll). */
  reconciliation: Reconciliation;
  cancelRequest?: ReceiptEvent | null;
};

const det = <T>(f: { kind: string; value?: T }): T | null => (f.kind === 'observed' || f.kind === 'derived' ? (f.value as T) : null);

export function c3PayloadFromReconciliation(src: C3SourceCase): C3PayloadCheck {
  const { receipt: r, charge, reconciliation: rec } = src;
  const refuse = (reason: string): C3PayloadCheck => ({ ok: false, reasons: [reason] });
  const merchant = (C3_MERCHANT_LABELS as readonly string[]).find((l) => l === r.merchantLabel);
  const plan = (C3_PLAN_LABELS as readonly string[]).find((l) => l === r.planLabel);
  if (merchant === undefined || plan === undefined) return refuse('label_not_synthetic');
  if (charge.eventType !== 'CHARGE_OBSERVED' || charge.receiptId !== r.receiptId) return refuse('not_a_charge_of_this_receipt');
  if (charge.source === 'simulated') return refuse('simulated_event');
  const cancel = src.cancelRequest ?? null;
  if (cancel && (cancel.eventType !== 'CANCEL_REQUEST_OBSERVED' || cancel.receiptId !== r.receiptId)) return refuse('not_a_cancel_request_of_this_receipt');

  const zone = r.decision.zone;
  const recurring = det(r.terms.recurring);
  const kind = rec.modelConsistency;
  const facts: C3Fact[] = [{ id: 'f_purchase', role: 'purchase_date', text: formatDay(r.purchaseAt, zone) }];
  if (charge.amount) facts.push({ id: 'f_charge_amount', role: 'charge_amount', text: formatMoney(charge.amount) });
  if (charge.occurredAt) facts.push({ id: 'f_charge_date', role: 'charge_date', text: formatDay(charge.occurredAt, zone) });
  if (kind === 'consistent') {
    // The only consistent template confirms a disclosed renewal: the match must be the saved recurring charge.
    if (!recurring || !rec.matched.some((m) => m.kind === 'recurring')) return refuse('consistent_charge_is_not_the_saved_renewal');
    facts.push({ id: 'f_saved_amount', role: 'saved_recurring_amount', text: formatMoney(recurring.amount) });
  } else if (recurring && charge.amount) {
    const sameCurrency = charge.amount.currency === recurring.amount.currency;
    const sameAmount = sameCurrency && charge.amount.minor === recurring.amount.minor;
    // A discrepancy with the saved amount (e.g. a renewal charged after a reported cancellation) is
    // not about the amount: the saved amount is left out so no "amount differs" template can apply.
    // An unresolved case never mixes currencies (nothing is converted or compared across them).
    if ((kind === 'discrepancy' && !sameAmount) || (kind === 'unresolved' && sameCurrency)) {
      facts.push({ id: 'f_saved_amount', role: 'saved_recurring_amount', text: formatMoney(recurring.amount) });
    }
  }
  facts.push({ id: 'f_renewal', role: 'renewal_terms', text: recurring ? C3_RENEWAL_TERMS[0] : C3_RENEWAL_TERMS[1] });
  if (cancel?.occurredAt) facts.push({ id: 'f_cancel_request', role: 'cancel_request_date', text: formatDay(cancel.occurredAt, zone) });
  return checkC3Payload({ schema: C3_PAYLOAD_SCHEMA_ID, synthetic: true, caseId: src.caseId, kind, facts, labels: { merchant, plan } });
}
