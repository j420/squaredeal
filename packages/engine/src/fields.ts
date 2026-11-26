/** Stable field ids for epistemic facts, and immutable replacement (used by clarification). */
import type { Cancellation, Fact, Offer, OfferAddOn, OfferOption } from '@sd/domain';

export const OPTION_FACT_KEYS = ['quantity', 'dueNow', 'fixedCharges', 'recurring', 'extraFees', 'minimumTermPeriods', 'exitFee'] as const;
export type OptionFactKey = (typeof OPTION_FACT_KEYS)[number];
export const CANCEL_FACT_KEYS = ['effectiveOn', 'processing', 'cutoff', 'inclusivity', 'accessEnd'] as const;
export type CancelFactKey = (typeof CANCEL_FACT_KEYS)[number];
export const ADDON_FACT_KEYS = ['amount', 'optional'] as const;
export type AddOnFactKey = (typeof ADDON_FACT_KEYS)[number];

export const optionField = (optionId: string, k: OptionFactKey): string => `option:${optionId}.${k}`;
export const cancelField = (k: CancelFactKey): string => `cancellation.${k}`;
export const addOnField = (addOnId: string, k: AddOnFactKey): string => `addon:${addOnId}.${k}`;

/** The fact kind of a field id (its last path segment). */
export function fieldKind(field: string): string {
  const i = field.lastIndexOf('.');
  return i < 0 ? field : field.slice(i + 1);
}

/** Enumerable answer domains for clarification what-ifs. Amount-like fields have none. */
const DOMAINS: Record<string, readonly unknown[]> = {
  effectiveOn: ['request', 'completion'],
  inclusivity: ['before', 'at_or_before'],
  accessEnd: ['on_request', 'on_completion', 'at_period_end'],
  optional: [true, false],
};

export type FieldDescriptor = {
  id: string;
  fact: Fact<unknown>;
  domain: readonly unknown[] | null;
  replace: (offer: Offer, f: Fact<unknown>) => Offer;
};

// Fact<unknown> → Fact<T> at a known path; the replacement value comes from the same field's
// candidates or its enum domain, so the runtime type matches.
const cast = <T>(f: Fact<unknown>): Fact<T> => f as unknown as Fact<T>;

export function fieldDescriptors(offer: Offer): FieldDescriptor[] {
  const out: FieldDescriptor[] = [];
  for (const o of offer.options) {
    for (const k of OPTION_FACT_KEYS) {
      out.push({
        id: optionField(o.id, k), fact: o[k] as Fact<unknown>, domain: DOMAINS[k] ?? null,
        replace: (of, f) => ({ ...of, options: of.options.map((x): OfferOption => (x.id === o.id ? { ...x, [k]: cast(f) } : x)) }),
      });
    }
  }
  for (const a of offer.addOns) {
    for (const k of ADDON_FACT_KEYS) {
      out.push({
        id: addOnField(a.id, k), fact: a[k] as Fact<unknown>, domain: DOMAINS[k] ?? null,
        replace: (of, f) => ({ ...of, addOns: of.addOns.map((x): OfferAddOn => (x.id === a.id ? { ...x, [k]: cast(f) } : x)) }),
      });
    }
  }
  for (const k of CANCEL_FACT_KEYS) {
    out.push({
      id: cancelField(k), fact: offer.cancellation[k] as Fact<unknown>, domain: DOMAINS[k] ?? null,
      replace: (of, f) => ({ ...of, cancellation: { ...of.cancellation, [k]: cast(f) } as Cancellation }),
    });
  }
  return out;
}
