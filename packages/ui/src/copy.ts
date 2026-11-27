/**
 * User-facing copy. Every decision state maps to plain words; raw enum names, field ids and
 * engine reason strings are never rendered. No assurance language: results are "within what we
 * could check", never a promise by the merchant or by Square Deal.
 */
import type { ConstraintId, DecisionState, Offer, RecurrencePolicy, SourceKind } from '@sd/domain';

export type StateShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'hexagon' | 'bar';
export type StateCopy = {
  /** One-word-ish pill label (always shown next to the icon; never colour alone). */
  word: string;
  /** Headline sentence. */
  headline: string;
  /** Text glyph shown with aria-hidden; the word carries the meaning. */
  icon: string;
  shape: StateShape;
  tone: 'match' | 'conflict' | 'none' | 'depends' | 'stale' | 'unavailable';
};

export const STATE_COPY: Readonly<Record<DecisionState, StateCopy>> = {
  SUPPORTED_IN_MODEL: { word: 'Matches', headline: 'Matches what you asked for — within what we could check', icon: '✓', shape: 'circle', tone: 'match' },
  VIOLATION_FOUND: { word: 'Conflicts', headline: 'Conflicts with what you asked for', icon: '✕', shape: 'square', tone: 'conflict' },
  NO_SUPPORTED_PLAN: { word: 'No plan works', headline: 'No plan we checked works', icon: '⊘', shape: 'hexagon', tone: 'none' },
  UNRESOLVED: { word: 'Depends', headline: 'Depends on something the page doesn’t say', icon: '?', shape: 'diamond', tone: 'depends' },
  STALE: { word: 'Page changed', headline: 'Page changed — check again', icon: '↻', shape: 'triangle', tone: 'stale' },
  UNAVAILABLE: { word: 'Can’t check', headline: 'Can’t check right now', icon: '–', shape: 'bar', tone: 'unavailable' },
};

/** Plain nouns for epistemic fields, keyed by the field kind (last segment of the engine field id). */
export const FIELD_LABELS: Readonly<Record<string, string>> = {
  effectiveOn: 'when cancelling takes effect',
  processing: 'how long a cancellation takes to process',
  cutoff: 'the cancellation deadline',
  inclusivity: 'whether cancelling exactly at the deadline counts',
  accessEnd: 'when access ends after cancelling',
  quantity: 'how many units are included',
  dueNow: 'today’s charge',
  fixedCharges: 'the mandatory follow-on charges',
  recurring: 'the renewal price and schedule',
  extraFees: 'shipping, tax and other fees',
  minimumTermPeriods: 'the minimum term',
  exitFee: 'the early-exit fee',
  amount: 'the add-on price',
  optional: 'whether the add-on can be removed',
};

/** Engine pseudo-fields that are not page terms (calendar, zone, overlap, add-on billing). */
const PSEUDO_FIELD_LABELS: Readonly<Record<string, string>> = {
  'scope.zone': 'the time zone of the dates',
  'calendar.dst': 'how daylight-saving changes affect the dates',
  'calendar.month_end': 'how month-end dates are counted',
};

/** Field id → plain label, qualified by the option/add-on label when the offer has more than one. */
export function fieldLabel(field: string, offer?: Offer): string {
  const pseudo = PSEUDO_FIELD_LABELS[field];
  if (pseudo) return pseudo;
  if (field.startsWith('calendar.')) return 'how calendar dates are counted';
  if (field.startsWith('cap:')) return 'our check was limited in size';
  if (field.startsWith('unsupported:')) return 'a term we can’t model yet';
  if (field.endsWith('.first')) return `whether ${field.includes('.fixedCharges.') ? 'the first follow-on charge' : 'the first renewal charge'} is the same as today’s charge`;
  if (field.endsWith('.appliesTo')) return 'whether the add-on is charged on a $0 first payment';
  const dot = field.lastIndexOf('.');
  const kind = dot < 0 ? field : field.slice(dot + 1);
  const base = FIELD_LABELS[kind] ?? 'a term on the page';
  const opt = /^option:([^.]+)\./.exec(field);
  if (opt && offer && offer.options.length > 1) {
    const o = offer.options.find((x) => x.id === opt[1]);
    if (o) return `${base} (${o.label})`;
  }
  const add = /^addon:([^.]+)\./.exec(field);
  if (add && offer) {
    const a = offer.addOns.find((x) => x.id === add[1]);
    if (a) return `${base} (${a.label})`;
  }
  return base;
}

/** Plain phrase for one reading of an ambiguous term, keyed by field kind then value. */
export const READING_PHRASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  effectiveOn: {
    request: 'cancelling counts when you request it',
    completion: 'cancelling only counts once the merchant has processed it',
  },
  inclusivity: {
    before: 'you must cancel strictly before the deadline',
    at_or_before: 'cancelling exactly at the deadline still counts',
  },
  accessEnd: {
    on_request: 'access ends as soon as you request cancellation',
    on_completion: 'access ends when the cancellation is processed',
    at_period_end: 'access lasts until the end of the period you are in',
  },
  optional: { true: 'the add-on can be removed', false: 'the add-on is required' },
};

export function readingPhrase(fieldKind: string, value: unknown): string | null {
  return READING_PHRASES[fieldKind]?.[String(value)] ?? null;
}

export const CONSTRAINT_LABELS: Readonly<Record<ConstraintId, string>> = {
  currency: 'your currency',
  max_total: 'your budget',
  recurrence: 'your renewal preference',
  quantity: 'the quantity you want',
  access: 'the date you need access until',
  max_exit_fee: 'your exit-fee limit',
};

export const RECURRENCE_POLICY_COPY: Readonly<Record<RecurrencePolicy, { title: string; explain: string }>> = {
  no_renewal_charge: {
    title: 'No renewal charge',
    explain: 'A subscription is fine as long as you are never charged a renewal inside the period you check (for example, you cancel the trial in time).',
  },
  no_auto_enrolment: {
    title: 'No automatic renewal at all',
    explain: 'Any offer that signs you up for automatic renewal conflicts, even if you could cancel before being charged.',
  },
  recurring_ok: {
    title: 'Renewing is fine',
    explain: 'You are happy to keep paying on a schedule; only your budget and other requirements are checked.',
  },
};

export const SOURCE_KIND_COPY: Readonly<Record<SourceKind, string>> = {
  checkout: 'Checkout page',
  advertisement: 'Advert',
  policy: 'Policy page',
  help: 'Help page',
  confirmation: 'Confirmation',
  invoice: 'Invoice',
  cancel: 'Cancellation page',
  user_report: 'Your note',
};

export const DISCLAIMER = 'Modeled from the page text we captured. Not a promise by the merchant, a prediction of actual charges, or legal advice.';

// ── F29 Scan (H: two categories). Category ids are internal; every on-screen word is neutral and
// evidence-first: what the page shows, then what it may mean, never a claim about intent. ──────────
export type ScanCategoryId = 'preselected_optional_addon' | 'renewal_not_near_price' | 'resetting_countdown' | 'guilt_worded_decline';
export type ScanUnknownId =
  | 'initial_state_not_observed' | 'control_not_in_first_read' | 'optional_wording_unclear' | 'selected_plan_not_observed'
  | 'price_not_found' | 'capture_incomplete' | 'renewal_not_determined' | 'price_wording_conflicts' | 'hidden_text_near_price'
  | 'countdown_single_read' | 'countdown_not_in_first_read' | 'countdown_may_have_elapsed' | 'countdown_or_clock_time_ambiguous' | 'decline_text_hidden' | 'decline_control_not_identified';
export type ScanQuoteAbout = 'add_on_label' | 'optional_wording' | 'renewal_terms' | 'price_near' | 'countdown' | 'decline_text';
export type ScanNotCheckedId = 'language_not_supported' | 'revision_mismatch';

export const SCAN_COPY = {
  title: 'How this page presents its terms',
  intro: 'Square Deal looks for four things: an optional add-on that was already ticked, a renewal stated in the fine print but not next to the price, a countdown that showed more time left when you checked again, and a button for saying no that is worded to make declining sound bad.',
  none: 'Nothing to note for these checks on this page.',
  notChecked: {
    language_not_supported: 'These checks read English pages only, so this page was not checked. That does not mean there is nothing to note.',
    revision_mismatch: 'These notes could not be matched to the page as it was read, so this page was not checked.',
  } satisfies Record<ScanNotCheckedId, string>,
  stale: 'The page changed since it was read. Check it again to refresh these notes.',
  observedWord: 'Noted',
  unknownWord: 'Can’t tell',
  shows: 'What the page shows',
  mayMean: 'What this may mean: ',
  whyShown: 'Why this is shown',
  footer: 'These notes describe how the page presents its terms. They are not a statement about the merchant’s intentions, and not legal advice.',
  categories: {
    preselected_optional_addon: {
      title: 'Optional add-on already ticked',
      unknownTitle: 'Ticked optional add-on',
      why: 'The add-on’s own text says it is optional, and its box was already ticked the first time Square Deal read this page. Square Deal can only see the page from the moment you asked it to check: if you ticked the box yourself before that, this note does not apply.',
    },
    renewal_not_near_price: {
      title: 'Renewal stated away from the price',
      unknownTitle: 'Renewal wording in the fine print',
      why: 'The fine print says the plan renews, but the price and total lines for the plan shown as selected do not mention renewal or how often you are charged. Both quotes are shown so you can compare them yourself.',
    },
    resetting_countdown: {
      title: 'Countdown showed more time on a later read',
      unknownTitle: 'Countdown on this page',
      why: 'The same countdown was read when you first checked this page and again when you checked it later, and it showed more time left the second time. Square Deal only compares what it read; it never guesses from the clock what the countdown should show.',
    },
    guilt_worded_decline: {
      title: 'Guilt-worded way to say no',
      unknownTitle: 'Guilt-worded text',
      why: 'The label of the button for declining is worded to make saying no sound like a bad choice. The exact label is quoted so you can judge it yourself.',
    },
  } satisfies Record<ScanCategoryId, { title: string; unknownTitle: string; why: string }>,
  unknown: {
    initial_state_not_observed: 'Square Deal did not see this page before the box was ticked, so it can’t tell whether it was preselected.',
    control_not_in_first_read: 'The first read of this page did not include this box with the same label, so it can’t tell whether it was preselected.',
    optional_wording_unclear: 'The page’s wording about whether this add-on is optional is unclear or conflicting.',
    selected_plan_not_observed: 'It isn’t clear which plan is selected, so there is no price line to compare with.',
    price_not_found: 'No visible price or total line was captured for this plan.',
    capture_incomplete: 'Part of the page was not captured, so the renewal may be stated somewhere Square Deal could not read.',
    renewal_not_determined: 'The renewal terms for this plan could not be pinned down from the page.',
    price_wording_conflicts: 'A price line says something different from the renewal wording in the fine print.',
    hidden_text_near_price: 'Text near the price that may be hidden on the page mentions renewal. Possibly hidden text is never relied on.',
    countdown_single_read: 'Square Deal has read this countdown only once. Check the page again later to compare; nothing is guessed from the clock.',
    countdown_not_in_first_read: 'The first read of this page did not show this countdown in the same way, so the two reads can’t be compared.',
    countdown_or_clock_time_ambiguous: 'This time could be a countdown or a clock or booking time, so Square Deal doesn’t compare it between reads.',
    countdown_may_have_elapsed: 'The countdown shows more time now, but enough time passed between the two reads for the first one to have ended, so this may be a new countdown.',
    decline_text_hidden: 'Guilt-worded text that may be hidden on the page was found. Possibly hidden text is never relied on.',
    decline_control_not_identified: 'This text is not the label of a button, so it isn’t clear that it is a way to say no.',
  } satisfies Record<ScanUnknownId, string>,
  about: {
    add_on_label: 'the add-on',
    optional_wording: 'whether the add-on is optional',
    renewal_terms: 'renewal, in the terms',
    price_near: 'the price shown for this plan',
    countdown: 'the countdown, as read now',
    decline_text: 'the button for saying no',
  } satisfies Record<ScanQuoteAbout, string>,
  countdownFirst: 'When Square Deal first read this page: ',
  countdownNow: 'When it read the page again: ',
  countdownLeft: ' left',
  neutralAlternative: 'A neutral way to offer the same choice: ',
  modelExplanation: 'On-device AI explanation (the rules did not write this): ',
  modelSuspected: 'On-device AI suggestion only — the rules could not tell: ',
  ticked: 'ticked',
  unticked: 'unticked',
  firstRead: 'When Square Deal first read this page: ',
  notInFirstRead: 'Not seen when Square Deal first read this page.',
  now: 'Now: ',
} as const;

// ── F10 Reversibility Map ───────────────────────────────────────────────────────────────────────
export const REVERSIBILITY_COPY = {
  title: 'Cost of leaving early',
  intro: 'If you cancel just after each payment, this is what you would have paid in total, including any early-exit fee. Computed by the same fixed rules as the crash test.',
  caption: 'Total paid if you cancel just after each payment',
  colWhen: 'If you leave',
  colFee: 'Early-exit fee',
  colTotal: 'Total paid',
  cancelAt: 'cancel requested ',
  none: 'none',
  rangeRounding: 'The page doesn’t say how the early-exit fee is rounded, so it is shown as a range.',
  rangeReadings: 'Some amounts differ depending on how the terms are read; the range covers every reading we modeled.',
  dependsOn: 'Unknown because the page doesn’t settle: ',
  truncated: (n: number): string => `Showing the first ${n} payments only.`,
  noCharges: 'No renewal payments fall inside the period you asked us to check, so there is nothing to map.',
  needsIntent: 'Confirm what you want first to see the cost of leaving early.',
  unavailable: 'The cost of leaving early can’t be computed for this page.',
  stale: 'The page changed since it was read. Check it again to see the cost of leaving early.',
  assumptionsTitle: 'Assumptions',
  assumptions: [
    'Each row assumes you ask to cancel one second after that payment is taken, and that cancelling works the way the page describes.',
    'Only payments before the end of the period you asked us to check are counted.',
    'Totals include every payment up to that point, today’s charge and any early-exit fee. Refunds the page doesn’t state are not assumed.',
    'An unknown amount is shown as unknown, never as $0.',
  ],
} as const;
