/**
 * WP3 round 6 (B1, integrator decision): finite allowlist of benign whole sentences for the
 * evidenced-absence check in compile.ts (`absenceConfirmed`, rule (c)).
 *
 * EVERY ENTRY IS REVIEWED. Each entry is one whole sentence, matched EXACTLY after the capture's
 * text normalisation (case and punctuation included). An entry may never carry an amount, a number,
 * a period or a commitment / charge term about the offer itself. Adding an entry can only let an
 * evidenced "no minimum term" / "no cancellation fee" stand next to that exact sentence; it can never
 * add a fact. Entries are the fictional demo store's own chrome (banner, headings, navigation, demo
 * labels) and generic section headings. Do not add merchant terms here.
 */
export const BENIGN_SENTENCES: ReadonlySet<string> = new Set([
  // Fictional demo store chrome (apps/web/store), reviewed WP3 round 6.
  'Fictional demo store — no real payments, no real accounts.',
  'Every company, product and price on this page is made up for testing Square Deal.',
  'Secure checkout (demo)',
  'Checkout (fictional demo)',
  'This fictional store collects no payment or account details.',
  'There is nothing to pay.',
  'Payment details (demo only — disabled)',
  'This fictional store never collects card or account details.',
  'These fields cannot be used.',
  'Card number (demo only)',
  'Expiry (demo only)',
  'Email (demo only)',
  'Start free trial',
  'Extras',
  'Optional.',
  // Fictional product names and taglines on the demo store's scenarios (no terms), reviewed WP3 round 6.
  'Fictional Fitness Plus',
  'Fictional Fitness Plus membership',
  'Unlimited guided workouts.',
  'Fictional Stream Box',
  'Fictional Stream Box Basic',
  'Fictional nature films on any device.',
  // Statements with no amount, period or cost, reviewed WP3 round 6. The cancel-anytime promise is tested
  // separately by F03; on its own it cannot hide a fee (any fee sentence still fails this check).
  'All times and dates are in UTC.',
  'All times are UTC.',
  'You can cancel at any time.',
  'You can cancel from your account page or by contacting support.',
  'Prices are in US dollars (USD).',
  // The store's own evidenced "no other charges" statement (an absence, no amount).
  'There are no other charges.',
  // The demo store's own cancellation-TIMING clause wordings (apps/web/store/src/scenarios.ts CANCEL /
  // PROCESSING w2 / ACCESS), reviewed WP3 round 6. None states an amount, a number, a duration or a cost;
  // their timing meaning is read (or left open) by the cancellation rules independently of this list.
  'Cancellation takes effect when processing is complete.',
  'Your cancellation becomes effective once we finish processing it.',
  'Cancellation takes effect at the time we receive your request.',
  'Your cancellation becomes effective at the moment we receive your request.',
  'Cancellation is effective in line with our processing times.',
  'Your cancellation becomes effective according to how we handle requests.',
  'Cancellation requests are processed as soon as possible.',
  'We work through cancellation requests as quickly as we can.',
  'You keep access until the end of your trial or billing period.',
  'Your access continues until your trial or current billing period ends.',
  'Access ends as soon as you submit a cancellation request.',
  'Your access stops at the moment you submit a cancellation request.',
  // Generic section headings (no terms of their own), reviewed WP3 round 6.
  'Charges and fees',
  'Plan',
  'Terms',
  'Subscription terms',
  'Order summary',
  'Choose your plan',
  'Cancellation',
  'Read the subscription terms',
]);

/**
 * WP3 round 8 (B1): CLOSED reviewed vocabulary for template SLOTS. A plan label or add-on name taken
 * from the page fills a template slot only if it is on these lists (the demo store's own names,
 * apps/web/store/src/scenarios*.ts). Any other label makes the template not match. EVERY ENTRY IS REVIEWED.
 */
export const PLAN_LABELS: ReadonlySet<string> = new Set(['Annual', 'Monthly', 'Basic', 'Standard', 'Intro plan', 'One-time box', 'Standard with intro price']);
export const ADDON_NAMES: ReadonlySet<string> = new Set(['Priority Support', 'Offline downloads', 'Dessert pack', 'HD streaming', 'Towel service']);
