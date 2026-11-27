/**
 * Claim sets: the multi-source form of an OfferProposal. Every field holds zero or more
 * validated claims {value, cite, source}. Zero claims = not stated; claims that all agree on one
 * value = observed (all cites become refs); claims with ≥2 distinct values = conflict.
 *
 * A single OfferProposal cannot express "two cites disagree", so the rules extractor, the merge of
 * rules + model, and the compiler all work on ClaimSets. `toProposal` projects back to the frozen
 * OfferProposal contract (disagreement → not_stated).
 */
import type { OfferProposal } from '@sd/domain';
import type { Cite } from './evidence-index.js';
import { deriveSeriesCadence, type FieldValue, type Period } from './derive.js';

const hasCadence = (q: string): boolean => deriveSeriesCadence(q).ok;

export type Source = 'rules' | 'model';
export type Claim<T> = { value: T; cite: Cite; source: Source };
export type Claims<T> = Claim<T>[];

export type OptionClaims = {
  optionKey: string;
  label: string;
  labelCite: Cite;
  dueNow: Claims<string>;
  trialDays: Claims<number>;
  recurringAmount: Claims<string>;
  recurringPeriod: Claims<Period>;
  fixedChargeCount: Claims<number>;
  fixedChargeAmount: Claims<string>;
  quantity: Claims<number>;
  extraFeesIncluded: Claims<boolean>;
};
export type CancellationClaims = {
  effectiveOn: Claims<'request' | 'completion'>;
  processingMaxHours: Claims<number>;
  accessEnd: Claims<'on_request' | 'on_completion' | 'at_period_end'>;
  deadline: Claims<'before_trial_end' | 'before_renewal'>;
};
export type AddOnClaims = { label: string; labelCite: Cite; amount: Claims<string>; optional: Claims<boolean> };
export type ClaimSet = { kind: 'claims'; options: OptionClaims[]; cancellation: CancellationClaims; addOns: AddOnClaims[] };

export const OPTION_FIELDS = ['dueNow', 'trialDays', 'recurringAmount', 'recurringPeriod', 'fixedChargeCount', 'fixedChargeAmount', 'quantity', 'extraFeesIncluded'] as const;
export const CANCEL_FIELDS = ['effectiveOn', 'processingMaxHours', 'accessEnd', 'deadline'] as const;

type Proposed<T> = { status: 'stated'; value: T; cite: Cite } | { status: 'not_stated' };
const lift = <T>(p: Proposed<T>, source: Source): Claims<T> => (p.status === 'stated' ? [{ value: p.value, cite: { ...p.cite }, source }] : []);

export function isClaimSet(x: OfferProposal | ClaimSet): x is ClaimSet {
  return (x as { kind?: unknown }).kind === 'claims';
}

/** Lift a (validated) proposal into a claim set tagged with its source. */
export function fromProposal(p: OfferProposal, source: Source): ClaimSet {
  return {
    kind: 'claims',
    options: p.options.map((o) => ({
      optionKey: o.optionKey, label: o.label, labelCite: { ...o.labelCite },
      dueNow: lift(o.dueNow, source), trialDays: lift(o.trialDays, source), recurringAmount: lift(o.recurringAmount, source),
      recurringPeriod: lift(o.recurringPeriod, source), fixedChargeCount: lift(o.fixedChargeCount, source),
      fixedChargeAmount: lift(o.fixedChargeAmount, source), quantity: lift(o.quantity, source), extraFeesIncluded: lift(o.extraFeesIncluded, source),
    })),
    cancellation: {
      effectiveOn: lift(p.cancellation.effectiveOn, source), processingMaxHours: lift(p.cancellation.processingMaxHours, source),
      accessEnd: lift(p.cancellation.accessEnd, source), deadline: lift(p.cancellation.deadline, source),
    },
    addOns: p.addOns.map((a) => ({ label: a.label, labelCite: { ...a.labelCite }, amount: lift(a.amount, source), optional: lift(a.optional, source) })),
  };
}

export const asClaims = (x: OfferProposal | ClaimSet, source: Source): ClaimSet => (isClaimSet(x) ? x : fromProposal(x, source));

/** Canonical key of a value (amounts compare as text "d.dd", already canonical after validation). */
export const valueKey = (v: FieldValue): string => `${typeof v}:${String(v)}`;

export function distinctValues<T extends FieldValue>(cs: Claims<T>): T[] {
  const seen = new Map<string, T>();
  for (const c of cs) if (!seen.has(valueKey(c.value))) seen.set(valueKey(c.value), c.value);
  return [...seen.values()];
}

function dedupe<T extends FieldValue>(cs: Claims<T>): Claims<T> {
  const out: Claims<T> = [];
  const seen = new Set<string>();
  for (const c of cs) {
    const k = `${c.cite.evidenceId}\u0000${c.cite.quote}\u0000${valueKey(c.value)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

function single<T extends FieldValue>(cs: Claims<T>, prefer?: (quote: string) => boolean): Proposed<T> {
  const vals = distinctValues(cs);
  const first = (prefer ? cs.find((c) => prefer(c.cite.quote)) : undefined) ?? cs[0];
  return vals.length === 1 && first ? { status: 'stated', value: first.value, cite: { ...first.cite } } : { status: 'not_stated' };
}

/** Project to the frozen OfferProposal contract. Disagreeing claims → not_stated. */
export function toProposal(cs: ClaimSet): OfferProposal | null {
  if (cs.options.length === 0) return null;
  return {
    options: cs.options.slice(0, 6).map((o) => ({
      optionKey: o.optionKey, label: o.label, labelCite: { ...o.labelCite },
      dueNow: single(o.dueNow), trialDays: single(o.trialDays), recurringAmount: single(o.recurringAmount),
      // A series cite that also states its cadence keeps the compile-relevant evidence in one quote.
      recurringPeriod: single(o.recurringPeriod), fixedChargeCount: single(o.fixedChargeCount, hasCadence), fixedChargeAmount: single(o.fixedChargeAmount, hasCadence),
      quantity: single(o.quantity), extraFeesIncluded: single(o.extraFeesIncluded),
    })),
    cancellation: {
      effectiveOn: single(cs.cancellation.effectiveOn), processingMaxHours: single(cs.cancellation.processingMaxHours),
      accessEnd: single(cs.cancellation.accessEnd), deadline: single(cs.cancellation.deadline),
    },
    addOns: cs.addOns.slice(0, 4).map((a) => ({ label: a.label, labelCite: { ...a.labelCite }, amount: single(a.amount), optional: single(a.optional) })),
  };
}

/**
 * Merge rules + model claims (both must already be validated against the same capture).
 *  - options/add-ons are matched by their label evidence id; unmatched ones are kept;
 *  - per field the claim lists are concatenated (rules first) and de-duplicated by
 *    (evidenceId, quote, value);
 *  - the compiler then yields: one distinct value → observed with every cite as a ref; ≥2 distinct
 *    values → conflict; no claims → unknown. Because every validated value is re-derived from its
 *    own quote, two claims on the same quote can never disagree.
 */
export function mergeRulesAndModel(rules: OfferProposal | ClaimSet | null, model: OfferProposal | ClaimSet | null): ClaimSet {
  const a = rules ? asClaims(rules, 'rules') : emptyClaims();
  const b = model ? asClaims(model, 'model') : emptyClaims();
  const options: OptionClaims[] = a.options.map((o) => ({ ...o }));
  const keys = new Set(options.map((o) => o.optionKey));
  for (const mo of b.options) {
    const match = options.find((o) => o.labelCite.evidenceId === mo.labelCite.evidenceId);
    if (match) {
      for (const f of OPTION_FIELDS) (match[f] as Claims<FieldValue>) = dedupe([...(match[f] as Claims<FieldValue>), ...(mo[f] as Claims<FieldValue>)]);
    } else {
      let key = mo.optionKey;
      for (let i = 2; keys.has(key); i++) key = `${mo.optionKey.slice(0, 28)}_m${i}`;
      keys.add(key);
      options.push({ ...mo, optionKey: key });
    }
  }
  const cancellation = { ...a.cancellation };
  for (const f of CANCEL_FIELDS) (cancellation[f] as Claims<FieldValue>) = dedupe([...(a.cancellation[f] as Claims<FieldValue>), ...(b.cancellation[f] as Claims<FieldValue>)]);
  const addOns: AddOnClaims[] = a.addOns.map((x) => ({ ...x }));
  for (const ma of b.addOns) {
    const match = addOns.find((x) => x.labelCite.evidenceId === ma.labelCite.evidenceId);
    if (match) { match.amount = dedupe([...match.amount, ...ma.amount]); match.optional = dedupe([...match.optional, ...ma.optional]); } else addOns.push({ ...ma });
  }
  return { kind: 'claims', options, cancellation, addOns };
}

export function emptyClaims(): ClaimSet {
  return { kind: 'claims', options: [], cancellation: { effectiveOn: [], processingMaxHours: [], accessEnd: [], deadline: [] }, addOns: [] };
}
