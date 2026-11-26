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
