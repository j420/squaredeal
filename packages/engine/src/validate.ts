/** Input validation: untrusted offers/plans are checked before any arithmetic (fail closed). */
import {
  DurationSchema, INSTANT_RE, InstantSchema, IntentSchema, MoneySchema, Temporal,
  type Duration, type Fact, type TimeRef,
} from '@sd/domain';
import type { EngineInput, Limits } from './types.js';

type Check<T> = (v: T) => string | null;

const isInstant = (s: unknown): boolean => typeof s === 'string' && INSTANT_RE.test(s) && InstantSchema.safeParse(s).success;
const moneyOk: Check<unknown> = (v) => (MoneySchema.safeParse(v).success ? null : 'invalid money');
const durationOk = (d: Duration, positive: boolean): string | null => {
  if (!DurationSchema.safeParse(d).success) return 'invalid duration';
  if (positive && (d.unit === 'seconds' ? d.n === '0' : d.n === 0)) return 'zero-length period';
  return null;
};
const timeRefOk: Check<TimeRef> = (t) => {
  if (t === null || typeof t !== 'object') return 'invalid time reference';
  if (t.kind === 'absolute') return isInstant(t.at) ? null : 'invalid instant';
  if (t.kind === 'after_purchase') return durationOk(t.offset, false);
  return 'invalid time reference';
};
const intOk = (lo: number, hi: number): Check<number> => (v) => (Number.isInteger(v) && v >= lo && v <= hi ? null : `integer outside [${lo}, ${hi}]`);
const enumOk = (vals: readonly unknown[]): Check<unknown> => (v) => (vals.includes(v) ? null : 'value outside its enum');

function fact<T>(issues: string[], path: string, f: Fact<T> | undefined, check: Check<T>): void {
  if (!f || typeof f !== 'object') { issues.push(`${path}: missing fact`); return; }
  const push = (e: string | null): void => { if (e) issues.push(`${path}: ${e}`); };
  switch (f.kind) {
    case 'observed': case 'derived': push(check(f.value)); break;
    case 'not_applicable': case 'unknown': case 'conflict': break;
    case 'alternatives': {
      if (!Array.isArray(f.candidates) || f.candidates.length < 2 || f.candidates.length > 4) { push('alternatives need 2–4 candidates'); break; }
      const ids = new Set<string>();
      for (const c of f.candidates) {
        if (!/^[a-z0-9_]{1,32}$/.test(c.altId) || ids.has(c.altId)) push(`bad or duplicate altId ${String(c.altId)}`);
        ids.add(c.altId);
        if (c.source !== 'wording' && c.source !== 'hypothesis') push('bad candidate source');
        push(check(c.value));
      }
      break;
    }
    default: push('unknown fact kind');
  }
}

export function validateInput(input: EngineInput): string[] {
  const issues: string[] = [];
  const { offer, intent, now } = input;
  if (!isInstant(now)) issues.push('now: invalid instant');
  const ip = IntentSchema.safeParse(intent);
  if (!ip.success) issues.push(`intent: ${ip.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  const zone = input.zone ?? 'UTC';
  try { Temporal.Instant.from('2026-01-01T00:00:00Z').toZonedDateTimeISO(zone); } catch { issues.push(`zone: invalid time zone ${zone}`); }
  if (input.limits) {
    for (const [k, v] of Object.entries(input.limits) as [keyof Limits, number][]) if (!Number.isInteger(v) || v < 1) issues.push(`limits.${k}: must be a positive integer`);
  }
  if (!offer || !Array.isArray(offer.options) || offer.options.length === 0) { issues.push('offer: no options'); return issues; }
  const optIds = new Set<string>();
  for (const o of offer.options) {
    const p = `option:${o.id}`;
    if (typeof o.id !== 'string' || o.id.length === 0 || optIds.has(o.id)) issues.push(`${p}: missing or duplicate id`);
    optIds.add(o.id);
    fact(issues, `${p}.quantity`, o.quantity, intOk(0, 10000));
    fact(issues, `${p}.dueNow`, o.dueNow, moneyOk);
    fact(issues, `${p}.fixedCharges`, o.fixedCharges, (s) => moneyOk(s.amount) ?? intOk(0, 256)(s.count) ?? durationOk(s.period, true) ?? timeRefOk(s.first));
    fact(issues, `${p}.recurring`, o.recurring, (s) => moneyOk(s.amount) ?? durationOk(s.period, true) ?? timeRefOk(s.first));
    fact(issues, `${p}.extraFees`, o.extraFees, moneyOk);
    fact(issues, `${p}.minimumTermPeriods`, o.minimumTermPeriods, intOk(0, 1200));
    fact(issues, `${p}.exitFee`, o.exitFee, (e) => e.kind === 'fixed' ? moneyOk(e.amount)
      : e.kind === 'remaining_fraction' ? (Number.isInteger(e.num) && Number.isInteger(e.den) && e.den > 0 && e.num >= 0 && e.num <= e.den ? null : 'remaining_fraction needs integers 0 ≤ num ≤ den, den > 0')
        : 'unknown exit fee kind');
  }
  if (!optIds.has(offer.selectedOptionId)) issues.push('offer.selectedOptionId: not an option');
  const addIds = new Set<string>();
  for (const a of offer.addOns) {
    const p = `addon:${a.id}`;
    if (typeof a.id !== 'string' || a.id.length === 0 || addIds.has(a.id)) issues.push(`${p}: missing or duplicate id`);
    addIds.add(a.id);
    fact(issues, `${p}.amount`, a.amount, moneyOk);
    fact(issues, `${p}.optional`, a.optional, enumOk([true, false]));
    if (a.appliesTo !== 'due_now' && a.appliesTo !== 'each_charge') issues.push(`${p}.appliesTo: invalid`);
  }
  const c = offer.cancellation;
  if (!c) issues.push('offer.cancellation: missing');
  else {
    fact(issues, 'cancellation.effectiveOn', c.effectiveOn, enumOk(['request', 'completion']));
    fact(issues, 'cancellation.processing', c.processing, (p) => (/^(0|[1-9]\d{0,12})$/.test(p.maxSec) && typeof p.maxClosed === 'boolean' ? null : 'invalid processing bound'));
    fact(issues, 'cancellation.cutoff', c.cutoff, timeRefOk);
    fact(issues, 'cancellation.inclusivity', c.inclusivity, enumOk(['before', 'at_or_before']));
    fact(issues, 'cancellation.accessEnd', c.accessEnd, enumOk(['on_request', 'on_completion', 'at_period_end']));
  }
  if (!Array.isArray(offer.unsupported)) issues.push('offer.unsupported: must be an array');
  for (const [i, p] of (input.plans ?? []).entries()) {
    if (!optIds.has(p.optionId)) issues.push(`plans[${i}].optionId: not an option`);
    for (const a of p.addOnIds) if (!addIds.has(a)) issues.push(`plans[${i}].addOnIds: unknown add-on ${a}`);
    if (!isInstant(p.purchaseAt)) issues.push(`plans[${i}].purchaseAt: invalid instant`);
    if (p.cancelRequestAt !== null && !isInstant(p.cancelRequestAt)) issues.push(`plans[${i}].cancelRequestAt: invalid instant`);
    if (isInstant(p.purchaseAt) && p.cancelRequestAt !== null && isInstant(p.cancelRequestAt) && p.cancelRequestAt < p.purchaseAt) issues.push(`plans[${i}].cancelRequestAt: before purchase`);
    if (ip.success && isInstant(p.purchaseAt) && intent.horizonEnd <= p.purchaseAt) issues.push(`plans[${i}]: horizon ends before purchase`);
  }
  if (ip.success && isInstant(now) && (input.plans ?? []).length === 0 && intent.horizonEnd <= now) issues.push('intent.horizonEnd: must be after purchase (now)');
  return issues;
}
