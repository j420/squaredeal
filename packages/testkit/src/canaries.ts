/** Fictitious private markers. Any appearance in network traffic, logs or bundles is a leak. */
export const CANARY = {
  checkout: 'SDCANARY-CHECKOUT-7f3a91',
  intent: 'SDCANARY-INTENT-budget-0c55e2',
  email: 'sdcanary.person@example.invalid',
  card: '4000 0000 0000 0002',
} as const;
export const ALL_CANARIES: readonly string[] = Object.values(CANARY);
export function containsCanary(s: string): string | null {
  for (const c of ALL_CANARIES) if (s.includes(c)) return c;
  return null;
}
