/**
 * The ONLY inputs the public cloud adapter will send: fictional, synthetic policy texts written
 * for this project (no real merchant, no personal data). The adapter verifies the exact text
 * against this registry by SHA-256 before any request, so arbitrary or edited text can never
 * reach the cloud through this package (REVIEW §3.1 data-flow; ADR-0014 judge challenge).
 */
export type PublicDoc = { id: string; title: string; text: string };

export const PUBLIC_CORPUS: readonly PublicDoc[] = [
  {
    id: 'fictional-fitness-plus-terms-v1',
    title: 'Fictional Fitness Plus — membership terms (synthetic)',
    text: [
      'Fictional Fitness Plus offers a 7-day free trial for new members.',
      'Unless cancelled, the membership renews automatically at $119.88 per year when the trial ends.',
      'Cancellation requests are processed within 72 hours of receipt.',
      'A cancellation takes effect when processing is complete.',
      'Members keep access until the end of the current trial or billing period.',
      'This plan is offered to customers in the United States only.',
    ].join(' '),
  },
  {
    id: 'fictional-meal-box-terms-v1',
    title: 'Fictional Meal Box — intro offer terms (synthetic)',
    text: [
      'The Fictional Meal Box introductory offer costs $9.99 for the first box.',
      'Customers who choose the introductory offer commit to two further boxes at $29.99 each, delivered at two-week intervals.',
      'Taxes and delivery are included in all prices.',
      'A one-time box without subscription is available for $26.99.',
    ].join(' '),
  },
];

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
