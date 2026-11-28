/**
 * F13 option-to-discount dependency. Pure. The option's stated amounts are trusted only when the
 * dependency is evidenced absent (not_applicable), not recorded (legacy), or determinate and met by
 * the plan. Otherwise the money-bearing facts (due now, fixed series, recurrence — including an
 * evidenced absence) are replaced by unknown facts: a discounted price is
 * never used as the price of a plan that may not get the discount (unknown is never the discounted
 * amount, and never zero).
 */
import { isDeterminate, type CoverageGap, type Fact, type OfferOption } from '@sd/domain';

export const discountDependencyField = (optionId: string): string => `option:${optionId}.discountDependency`;

export type DependencyOutcome = {
  option: OfferOption;
  /** Gaps the dependency itself contributes (the replaced amount facts add their own gaps when read). */
  gaps: CoverageGap[];
  /** 'none' | 'met' | 'unmet' | 'unknown' — for traces and tests. */
  status: 'none' | 'met' | 'unmet' | 'unknown';
};

const MONEY_KEYS = ['dueNow', 'fixedCharges', 'recurring'] as const;

function withUnknownAmounts(o: OfferOption, reason: string): OfferOption {
  const out: OfferOption = { ...o };
  for (const k of MONEY_KEYS) {
    // Evidenced absence is replaced too: "nothing due" / "no renewal" may itself be the
    // discounted state ("free with …"), so it is not trusted while the condition is open.
    (out as Record<string, unknown>)[k] = { kind: 'unknown', missing: discountDependencyField(o.id), reason } satisfies Fact<unknown>;
  }
  return out;
}

/** The option as the engine may use it for a plan with these add-ons. */
export function applyDiscountDependency(option: OfferOption, addOnIds: readonly string[]): DependencyOutcome {
  const dep = option.discountDependency;
  if (dep === undefined || dep.kind === 'not_applicable') return { option, gaps: [], status: 'none' };
  const field = discountDependencyField(option.id);
  if (isDeterminate(dep)) {
    if (dep.value.kind === 'requires_add_on' && addOnIds.includes(dep.value.addOnId)) return { option, gaps: [], status: 'met' };
    return { option: withUnknownAmounts(option, `the stated price needs ${dep.value.addOnId}, which this plan leaves out; the undiscounted price is not evidenced`), gaps: [], status: 'unmet' };
  }
  const gap: CoverageGap = dep.kind === 'conflict' ? { kind: 'conflict', field } : { kind: 'missing_field', field };
  return { option: withUnknownAmounts(option, 'whether the stated price depends on a discount condition is not established'), gaps: [gap], status: 'unknown' };
}
