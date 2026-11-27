/** WP3 synthetic store-shaped captures (test-only; proposed store scenario id: trial-minterm-fee). */
import type { CaptureResult } from '@sd/domain';
import { capture, radio, type S } from './fixtures.js';

export const MINTERM_TERM = 'The Monthly plan has a 12-month minimum term.';
export const MINTERM_FEE = 'If you cancel before the minimum term ends, you pay an exit fee of 50% of the remaining monthly charges.';

export function storeMinTerm(term: string | null = MINTERM_TERM, fee: string | null = MINTERM_FEE): CaptureResult {
  const snips: S[] = [
    { id: 'title', role: 'heading', text: 'Fictional Fitness Plus membership' },
    { id: 'monthly', role: 'control_label', text: 'Monthly' },
    { id: 'monthly_price', role: 'price', text: '7-day free trial, then $20.00/month' },
    { id: 'due', role: 'total', text: 'Due today $0.00' },
    { id: 'renewal', role: 'terms', text: 'Your free 7-day trial ends on 3 Dec 2026. Unless you cancel before then, your Monthly plan renews automatically: you will be charged $20.00 on 3 Dec 2026 and every month after that (next: 3 Jan 2027).' },
    ...(term ? [{ id: 'term', role: 'terms', text: term } as S] : []),
    ...(fee ? [{ id: 'fee', role: 'terms', text: fee } as S] : []),
    { id: 'effective', role: 'terms', text: 'Cancellation takes effect at the time we receive your request.' },
    { id: 'access', role: 'terms', text: 'You keep access until the end of your trial or billing period.' },
    { id: 'zone', role: 'terms', text: 'All times and dates are in UTC.' },
    { id: 'no_other', role: 'terms', text: 'There are no other charges.' },
  ];
  return { ...capture(snips, [radio('plan-monthly', 'monthly', true)]), coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0, shadowRootsSkipped: 0 } };
}

/**
 * WP4's member-monthly-a page text, copied from WP4's message (WP4 local HEAD c131a83, preset
 * 'none'), as a store-shaped synthetic capture. Dates are filled for capture time NOW. `deadline`
 * adds an explicit cancellation deadline sentence (the page as sent has none).
 */
export type MemberPreset = 'none' | 'remove-price' | 'change-total';
export function wp4MemberMonthly(o: { preset?: MemberPreset; deadline?: string | null } = {}): CaptureResult {
  const preset = o.preset ?? 'none';
  const clause1 = preset === 'remove-price'
    ? 'The Monthly membership is billed monthly in advance: the first payment is charged today (Thu 26 Nov 2026, 00:00 UTC) and then on the same day each month (next: Sat 26 Dec 2026, 00:00 UTC).'
    : 'The Monthly membership costs $20.00 per month, billed in advance: the first payment of $20.00 is charged today (Thu 26 Nov 2026, 00:00 UTC) and then on the same day each month (next: Sat 26 Dec 2026, 00:00 UTC).';
  const clauses = [
    clause1,
    'The Monthly membership has a minimum term of 12 months.',
    'If you cancel before the end of the minimum term, an early cancellation fee of 50% of the remaining monthly payments in the minimum term is charged.',
    'Cancellation takes effect at the time we receive your request.',
    'You keep access until the end of the month you have paid for.',
    ...(preset === 'none' ? ['There are no other charges.'] : []),
    'All times and dates are in UTC.',
    ...(o.deadline ? [o.deadline] : []),
  ];
  const snips: S[] = [
    { id: 'h1', role: 'heading', text: 'Fictional Fitness Plus Monthly membership' },
    { id: 'tagline', role: 'other', text: 'Unlimited guided workouts, billed monthly.' },
    { id: 'monthly', role: 'control_label', text: 'Monthly' },
    { id: 'monthly_price', role: 'price', text: preset === 'remove-price' ? 'Billed monthly, 12-month minimum term' : '$20.00/month, 12-month minimum term' },
    { id: 'addon', role: 'control_label', text: 'Add Towel service — $3.00/month' },
    { id: 'addon_hint', role: 'notice', text: 'Optional. Billed today and every month until removed.' },
    { id: 'sum_plan', role: 'other', text: 'Monthly $20.00 today' },
    { id: 'sum_then', role: 'other', text: 'Then $20.00 per month, next payment Sat 26 Dec 2026, 00:00 UTC' },
    { id: 'sum_term', role: 'other', text: 'Minimum term 12 months' },
    ...(preset === 'change-total' ? [{ id: 'sum_fee', role: 'other', text: 'Service fee (charged today) $1.99' } as S] : []),
    { id: 'due', role: 'total', text: preset === 'change-total' ? 'Due today $21.99' : 'Due today $20.00' },
    // Fine print as one snippet per clause span (the joined paragraph exceeds the 600-char snippet cap).
    ...clauses.map((text, i): S => ({ id: `fine_${i + 1}`, role: 'terms', text })),
    { id: 'about', role: 'terms', text: 'This is a fictional company on a demo page. No real products, payments or accounts exist.' },
  ];
  const c = capture(snips, [radio('plan-monthly', 'monthly', true), { controlId: 'ctl_addon', kind: 'checkbox', labelEvidenceId: 'ev_addon', state: 'unchecked', disabled: false, group: null }]);
  return {
    ...c,
    snippets: c.snippets.map((s) => (s.evidenceId === 'ev_monthly_price' ? { ...s, controlId: 'ctl_plan-monthly' } : s.evidenceId === 'ev_addon_hint' ? { ...s, controlId: 'ctl_addon' } : s)),
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0, shadowRootsSkipped: 0 },
  };
}

/**
 * No-trial monthly membership with a minimum term (designed to the integrator's description of
 * WP4's `member-monthly-a`: "$20/month, 12-month minimum term, cancelling early costs 50% of the
 * remaining monthly charges"). Exact page wording is WP4's; this is a synthetic stand-in.
 */
export type MemberOpts = { due?: string | null; start?: string | null; fee?: string | null; term?: string | null };
export function storeMemberMonthly(o: MemberOpts = {}): CaptureResult {
  const start = o.start === undefined ? 'Billed monthly, starting today.' : o.start;
  const snips: S[] = [
    { id: 'title', role: 'heading', text: 'Fictional Fitness Plus membership' },
    { id: 'monthly', role: 'control_label', text: 'Monthly membership' },
    { id: 'monthly_price', role: 'price', text: '$20.00/month' },
    ...(o.due === null ? [] : [{ id: 'due', role: 'total', text: o.due ?? 'Due today $20.00' } as S]),
    ...(start ? [{ id: 'start', role: 'terms', text: start } as S] : []),
    ...(o.term === null ? [] : [{ id: 'term', role: 'terms', text: o.term ?? 'The Monthly membership has a 12-month minimum term.' } as S]),
    ...(o.fee === null ? [] : [{ id: 'fee', role: 'terms', text: o.fee ?? 'Cancelling early costs 50% of the remaining monthly charges.' } as S]),
    { id: 'deadline', role: 'terms', text: 'Cancel before your next billing date to avoid the next charge.' },
    { id: 'effective', role: 'terms', text: 'Cancellation takes effect at the time we receive your request.' },
    { id: 'access', role: 'terms', text: 'You keep access until the end of your billing period.' },
    { id: 'zone', role: 'terms', text: 'All times and dates are in UTC.' },
    { id: 'no_other', role: 'terms', text: 'There are no other charges.' },
  ];
  return { ...capture(snips, [radio('plan-monthly', 'monthly', true)]), coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0, shadowRootsSkipped: 0 } };
}

