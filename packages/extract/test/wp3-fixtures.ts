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

