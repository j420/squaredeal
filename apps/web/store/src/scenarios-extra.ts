/**
 * Additional fictional checkout scenarios (F10 page content), kept in a separate file until the
 * hosted-route work on the store lands; the integrator then appends EXTRA_SCENARIOS to SCENARIOS in
 * scenarios.ts. Page CONTENT only, like scenarios.ts: no evaluation outcome, grading label or engine
 * result. Nothing is imported from scenarios.ts, so merging creates no import cycle.
 *
 * Text may contain {tokens}; scenarios.ts fill() replaces them from tokens(clock) (today, pay2).
 */
/*
 * Structural copies of the scenarios.ts types (TypeScript checks they match when the integrator
 * spreads EXTRA_SCENARIOS into SCENARIOS). Deliberately no import from scenarios.ts, not even
 * `import type`: dependency-cruiser counts that as a cycle once scenarios.ts imports this file.
 */
type MutationId = 'none' | 'paraphrase' | 'effective-time' | 'access-clause' | 'remove-price' | 'change-total';
interface Clause { id: string; label: string; text: string }
interface PageModel {
  merchant: string; productTitle: string; tagline: string; buyLabel: string;
  plans: readonly { id: string; name: string; priceLine: string; todayCents: bigint }[];
  addOn: { id: string; name: string; cents: bigint; cadence: string; description: string; defaultOn: boolean };
  planSummary: readonly { label: string; value: string }[];
  infoLines: readonly { label: string; value: string }[];
  fee: { label: string; cents: bigint } | null;
  clauses: readonly Clause[];
  finePrint: readonly string[];
  terms: readonly { heading: string; clauseIds: readonly string[]; notes: readonly string[] }[];
  faq: { heading: string; items: readonly { q: string; a: string }[] } | null;
  extraNode: string | null;
}
interface ScenarioDef { id: string; label: string; mutations: readonly MutationId[]; defaultPlanId: string; build: (m: MutationId, planId: string) => PageModel }

/** Same sentences as scenarios.ts (a unit test keeps them identical). */
export const EXTRA_ZONE_SENTENCE = 'All times and dates are in UTC.';
export const EXTRA_STORE_NOTE = 'This is a fictional company on a demo page. No real products, payments or accounts exist.';
export const EXTRA_CHARGES_STATEMENT = 'There are no other charges.';
const SERVICE_FEE = { label: 'Service fee (charged today)', cents: 199n };

function memberPage(m: MutationId): PageModel {
  const v = m === 'paraphrase' ? 1 : 0;
  const amounts = m !== 'remove-price';
  const billing = amounts
    ? ['The Monthly membership costs $20.00 per month, billed in advance: the first payment of $20.00 is charged today ({today}) and then on the same day each month (next: {pay2}).',
       'You pay $20.00 per month for the Monthly membership, in advance: $20.00 today ({today}), then again on the same day every month (next: {pay2}).'][v]
    : ['The Monthly membership is billed monthly in advance: the first payment is charged today ({today}) and then on the same day each month (next: {pay2}).',
       'The Monthly membership is paid monthly, in advance: the first payment today ({today}), then again on the same day every month (next: {pay2}).'][v];
  const clauses: Clause[] = [
    { id: 'billing', label: 'Billing clause', text: billing ?? '' },
    { id: 'term', label: 'Minimum term clause', text: ['The Monthly membership has a minimum term of 12 months.', 'The Monthly membership runs for at least 12 months.'][v] ?? '' },
    { id: 'fee', label: 'Early cancellation fee clause', text: ['If you cancel before the end of the minimum term, an early cancellation fee of 50% of the remaining monthly payments in the minimum term is charged.', 'Cancelling before the minimum term is over costs an early cancellation fee equal to half of the monthly payments still remaining in the minimum term.'][v] ?? '' },
    // The cancellation deadline (cutoff + strict "before") the page states; without it the next payment's fate is unknown.
    { id: 'deadline', label: 'Cancellation deadline clause', text: ['Cancel before your next billing date to avoid the next payment.', 'To avoid the next payment, cancel before your next billing date.'][v] ?? '' },
    { id: 'effective', label: 'Cancellation effective-time clause', text: ['Cancellation takes effect at the time we receive your request.', 'Your cancellation becomes effective at the moment we receive your request.'][v] ?? '' },
    { id: 'access', label: 'Access after cancellation clause', text: ['You keep access until the end of the month you have paid for.', 'Your access continues until the paid month ends.'][v] ?? '' },
    { id: 'zone', label: 'Time zone statement', text: EXTRA_ZONE_SENTENCE },
  ];
  // "No other charges" is stated only when it is true for the page shown (not with an added fee or a removed price).
  const charges = amounts && m !== 'change-total';
  if (charges) clauses.push({ id: 'charges', label: 'Charges and fees statement', text: EXTRA_CHARGES_STATEMENT });
  return {
    merchant: 'Fictional Fitness Plus',
    productTitle: 'Fictional Fitness Plus Monthly membership',
    tagline: 'Unlimited guided workouts, billed monthly.',
    buyLabel: 'Join now',
    plans: [{ id: 'monthly', name: 'Monthly', todayCents: 2000n, priceLine: amounts ? '$20.00/month, 12-month minimum term' : 'Billed monthly, 12-month minimum term' }],
    addOn: { id: 'towel-service', name: 'Towel service', cents: 300n, cadence: '/month', description: 'Optional. Billed today and every month until removed.', defaultOn: false },
    planSummary: [
      amounts ? { label: 'Then', value: '$20.00 per month, next payment {pay2}' } : { label: 'Then', value: 'Billed monthly, next payment {pay2}' },
      { label: 'Minimum term', value: '12 months' },
    ],
    infoLines: [],
    fee: m === 'change-total' ? SERVICE_FEE : null,
    clauses,
    finePrint: ['billing', 'term', 'fee', 'deadline', 'effective', 'access', ...(charges ? ['charges'] : []), 'zone'],
    terms: [
      { heading: 'Billing and minimum term', clauseIds: ['billing', 'term', 'fee'], notes: [] },
      { heading: 'Cancellation', clauseIds: ['deadline', 'effective', 'access'], notes: ['You can cancel from your account page or by contacting support.'] },
      ...(charges ? [{ heading: 'Charges and fees', clauseIds: ['charges'], notes: [] }] : []),
      { heading: 'Prices', clauseIds: [], notes: [amounts ? 'Prices are in US dollars (USD): Monthly $20.00 per month; Towel service $3.00 per month.' : 'Prices are in US dollars (USD). Towel service is $3.00 per month.'] },
      { heading: 'Dates and times', clauseIds: ['zone'], notes: [] },
      { heading: 'About this store', clauseIds: [], notes: [EXTRA_STORE_NOTE] },
    ],
    faq: null,
    extraNode: null,
  };
}

export const EXTRA_SCENARIOS: readonly ScenarioDef[] = [
  {
    id: 'member-monthly-a',
    label: 'Fictional Fitness Plus — monthly membership, version A',
    mutations: ['none', 'paraphrase', 'remove-price', 'change-total'],
    defaultPlanId: 'monthly',
    build: (m) => memberPage(m),
  },
];
