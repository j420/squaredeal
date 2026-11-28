/** Input validation: untrusted offers/plans are checked before any arithmetic (fail closed). */
import {
  DurationSchema, EvidenceRefSchema, INSTANT_RE, InstantSchema, IntentSchema, MoneySchema, SourceScopeSchema, Temporal, ZoneFactSchema,
  epochSec, isDeterminate,
  type Duration, type EvidenceRef, type Fact, type TimeRef,
} from '@sd/domain';
import { MAX_ADD_ONS, MAX_OPTIONS, type EngineInput, type Limits } from './types.js';

type Check<T> = (v: T) => string | null;

/** Longest accepted seconds duration (≈ 1200 years, the calendar_year maximum) — keeps instants in range (SEM-8). */
const MAX_DURATION_SEC = 1200n * 366n * 86400n;

const isInstant = (s: unknown): boolean => typeof s === 'string' && INSTANT_RE.test(s) && InstantSchema.safeParse(s).success;
const moneyOk: Check<unknown> = (v) => (MoneySchema.safeParse(v).success ? null : 'invalid money');
const durationOk = (d: Duration, positive: boolean): string | null => {
  if (!DurationSchema.safeParse(d).success) return 'invalid duration';
  if (d.unit === 'seconds' && BigInt(d.n) > MAX_DURATION_SEC) return 'duration too long';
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
const zoneOk: Check<unknown> = (z) => {
  if (typeof z !== 'string' || z.length === 0 || z.length > 64) return 'invalid time zone';
  try { Temporal.Instant.from('2026-01-01T00:00:00Z').toZonedDateTimeISO(z); return null; } catch { return `invalid time zone ${z}`; }
};

/** Evidence refs (SEM-8): an array of schema-valid refs, `min`..8 entries, offsets ordered. */
function refsOk(refs: unknown, min: number): string | null {
  if (!Array.isArray(refs)) return 'refs must be an array';
  if (refs.length < min || refs.length > 8) return `needs ${min}–8 evidence refs`;
  for (const r of refs as EvidenceRef[]) {
    if (!EvidenceRefSchema.safeParse(r).success) return 'invalid evidence ref';
    if (r.start !== undefined && r.end !== undefined && r.end < r.start) return 'evidence ref end before start';
  }
  return null;
}

function fact<T>(issues: string[], path: string, f: Fact<T> | undefined, check: Check<T>): void {
  if (!f || typeof f !== 'object') { issues.push(`${path}: missing fact`); return; }
  const push = (e: string | null): void => { if (e) issues.push(`${path}: ${e}`); };
  switch (f.kind) {
    case 'observed': case 'derived': push(refsOk(f.refs, 1)); push(check(f.value)); break;
    case 'not_applicable': push(refsOk(f.refs, 1)); break;
    case 'conflict': push(refsOk(f.refs, 2)); break;
    case 'unknown': if (typeof f.missing !== 'string') push('unknown fact needs a missing-field label'); break;
    case 'alternatives': {
      if (!Array.isArray(f.candidates) || f.candidates.length < 2 || f.candidates.length > 4) { push('alternatives need 2–4 candidates'); break; }
      if (typeof f.exhaustive !== 'boolean') push('alternatives need an exhaustive flag');
      const ids = new Set<string>();
      for (const c of f.candidates) {
        if (!c || typeof c !== 'object') { push('invalid candidate'); continue; }
        if (typeof c.altId !== 'string' || !/^[a-z0-9_]{1,32}$/.test(c.altId) || ids.has(c.altId)) push(`bad or duplicate altId ${String(c.altId)}`);
        ids.add(c.altId);
        if (c.source !== 'wording' && c.source !== 'hypothesis') push('bad candidate source');
        // Wording readings must point at the wording; hypotheses may carry no evidence.
        push(refsOk(c.refs, c.source === 'wording' ? 1 : 0));
        push(check(c.value));
      }
      break;
    }
    default: push('unknown fact kind');
  }
}

export function validateInput(input: EngineInput): string[] {
  const issues: string[] = [];
  if (!input || typeof input !== 'object') return ['input: must be an object'];
  const { offer, intent, now } = input;
  const nowOk = isInstant(now);
  if (!nowOk) issues.push('now: invalid instant');
  const ip = IntentSchema.safeParse(intent);
  if (!ip.success) issues.push(`intent: ${ip.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  if (input.zone !== undefined) { const e = zoneOk(input.zone); if (e) issues.push(`zone: ${e}`); }
  if (input.limits !== undefined) {
    if (typeof input.limits !== 'object' || input.limits === null) issues.push('limits: must be an object');
    else for (const [k, v] of Object.entries(input.limits) as [keyof Limits, number][]) if (!Number.isInteger(v) || v < 1) issues.push(`limits.${k}: must be a positive integer`);
  }
  if (input.plans !== undefined && !Array.isArray(input.plans)) issues.push('plans: must be an array');
  if (!offer || typeof offer !== 'object' || !Array.isArray(offer.options) || offer.options.length === 0) { issues.push('offer: no options'); return issues; }
  if (offer.options.length > MAX_OPTIONS) issues.push(`offer.options: more than ${MAX_OPTIONS} options (H cap)`);
  if (!Array.isArray(offer.addOns)) { issues.push('offer.addOns: must be an array'); return issues; }
  if (offer.addOns.length > MAX_ADD_ONS) issues.push(`offer.addOns: more than ${MAX_ADD_ONS} add-ons (H cap)`);
  if (!Array.isArray(offer.unsupported) || offer.unsupported.some((u) => typeof u !== 'string' || u.length === 0 || u.length > 64)) issues.push('offer.unsupported: must be an array of ids');
  if (typeof offer.optionsComplete !== 'boolean') issues.push('offer.optionsComplete: must be a boolean');

  // Scope (FR-6/SEM-9): schema-valid, observed no later than now, validity window ordered.
  const sp = SourceScopeSchema.safeParse(offer.scope);
  if (!sp.success) issues.push(`offer.scope: ${sp.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  else {
    const sc = sp.data;
    if (nowOk && epochSec(sc.observedAt) > epochSec(now)) issues.push('offer.scope.observedAt: after now');
    if (sc.validFrom !== undefined && sc.validTo !== undefined && epochSec(sc.validFrom) > epochSec(sc.validTo)) issues.push('offer.scope: validFrom after validTo');
    const zf = offer.scope.zone;
    if (zf !== undefined) {
      if (!ZoneFactSchema.safeParse(zf).success) issues.push('offer.scope.zone: invalid zone fact');
      else {
        fact(issues, 'offer.scope.zone', zf, zoneOk);
        if (isDeterminate(zf) && input.zone !== undefined && input.zone !== zf.value) issues.push(`zone: input zone ${input.zone} differs from the evidenced scope zone ${zf.value}`);
      }
    }
  }

  const optIds = new Set<string>();
  for (const o of offer.options) {
    if (!o || typeof o !== 'object') { issues.push('offer.options: invalid option'); continue; }
    const p = `option:${String(o.id)}`;
    if (typeof o.id !== 'string' || o.id.length === 0 || optIds.has(o.id)) issues.push(`${p}: missing or duplicate id`);
    optIds.add(o.id);
    fact(issues, `${p}.quantity`, o.quantity, intOk(0, 10000));
    fact(issues, `${p}.dueNow`, o.dueNow, moneyOk);
    fact(issues, `${p}.fixedCharges`, o.fixedCharges, (s) => moneyOk(s.amount) ?? intOk(0, 256)(s.count) ?? durationOk(s.period, true) ?? timeRefOk(s.first));
    fact(issues, `${p}.recurring`, o.recurring, (s) => moneyOk(s.amount) ?? durationOk(s.period, true) ?? timeRefOk(s.first));
    fact(issues, `${p}.extraFees`, o.extraFees, moneyOk);
    fact(issues, `${p}.minimumTermPeriods`, o.minimumTermPeriods, intOk(0, 1200));
    fact(issues, `${p}.exitFee`, o.exitFee, (e) => e.kind === 'fixed' ? moneyOk(e.amount)
      : e.kind === 'remaining_fraction'
        ? (!(Number.isInteger(e.num) && Number.isInteger(e.den) && e.den > 0 && e.num >= 0 && e.num <= e.den) ? 'remaining_fraction needs integers 0 ≤ num ≤ den, den > 0'
          : e.rounding !== undefined && !['floor', 'ceil', 'half_up'].includes(e.rounding) ? 'remaining_fraction rounding must be floor, ceil or half_up' : null)
        : 'unknown exit fee kind');
    // F13 (optional): a typed discount dependency on an add-on of this offer.
    if (o.discountDependency !== undefined) {
      fact(issues, `${p}.discountDependency`, o.discountDependency, (d) => (d !== null && typeof d === 'object' && d.kind === 'requires_add_on' && typeof d.addOnId === 'string' && d.addOnId.length > 0 ? null : 'invalid discount dependency'));
    }
  }
  if (!optIds.has(offer.selectedOptionId)) issues.push('offer.selectedOptionId: not an option');
  const addIds = new Set<string>();
  const mandatory = new Set<string>();
  for (const a of offer.addOns) {
    if (!a || typeof a !== 'object') { issues.push('offer.addOns: invalid add-on'); continue; }
    const p = `addon:${String(a.id)}`;
    if (typeof a.id !== 'string' || a.id.length === 0 || addIds.has(a.id)) issues.push(`${p}: missing or duplicate id`);
    addIds.add(a.id);
    fact(issues, `${p}.amount`, a.amount, moneyOk);
    fact(issues, `${p}.optional`, a.optional, enumOk([true, false]));
    if (a.optional && isDeterminate(a.optional) && a.optional.value === false) mandatory.add(a.id);
    if (a.appliesTo !== 'due_now' && a.appliesTo !== 'each_charge') issues.push(`${p}.appliesTo: invalid`);
    if (typeof a.initiallySelected !== 'boolean') issues.push(`${p}.initiallySelected: must be a boolean`);
  }
  // F13: a dependency must name an add-on of this offer (under every reading).
  for (const o of offer.options) {
    const dep = o && typeof o === 'object' ? o.discountDependency : undefined;
    if (!dep || typeof dep !== 'object') continue;
    const vals = dep.kind === 'observed' || dep.kind === 'derived' ? [dep.value] : dep.kind === 'alternatives' && Array.isArray(dep.candidates) ? dep.candidates.map((c) => c?.value) : [];
    for (const v of vals) if (v && typeof v === 'object' && typeof v.addOnId === 'string' && !addIds.has(v.addOnId)) issues.push(`option:${String(o.id)}.discountDependency: unknown add-on ${v.addOnId}`);
  }
  const c = offer.cancellation;
  if (!c || typeof c !== 'object') issues.push('offer.cancellation: missing');
  else {
    fact(issues, 'cancellation.effectiveOn', c.effectiveOn, enumOk(['request', 'completion']));
    fact(issues, 'cancellation.processing', c.processing, (p) => (typeof p.maxSec === 'string' && /^(0|[1-9]\d{0,12})$/.test(p.maxSec) && typeof p.maxClosed === 'boolean' ? null : 'invalid processing bound'));
    fact(issues, 'cancellation.cutoff', c.cutoff, timeRefOk);
    fact(issues, 'cancellation.inclusivity', c.inclusivity, enumOk(['before', 'at_or_before']));
    fact(issues, 'cancellation.accessEnd', c.accessEnd, enumOk(['on_request', 'on_completion', 'at_period_end']));
  }
  for (const [i, p] of (Array.isArray(input.plans) ? input.plans : []).entries()) {
    if (!p || typeof p !== 'object' || !Array.isArray(p.addOnIds)) { issues.push(`plans[${i}]: invalid plan`); continue; }
    if (!optIds.has(p.optionId)) issues.push(`plans[${i}].optionId: not an option`);
    for (const a of p.addOnIds) if (!addIds.has(a)) issues.push(`plans[${i}].addOnIds: unknown add-on ${String(a)}`);
    // SEM-1/FR-1: a mandatory charge cannot be removed by the consumer.
    for (const a of [...mandatory].sort()) if (!p.addOnIds.includes(a)) issues.push(`plans[${i}].addOnIds: mandatory add-on ${a} omitted`);
    if (!isInstant(p.purchaseAt)) issues.push(`plans[${i}].purchaseAt: invalid instant`);
    else if (nowOk && epochSec(p.purchaseAt) < epochSec(now)) issues.push(`plans[${i}].purchaseAt: before now`);
    if (p.cancelRequestAt !== null && !isInstant(p.cancelRequestAt)) issues.push(`plans[${i}].cancelRequestAt: invalid instant`);
    if (isInstant(p.purchaseAt) && p.cancelRequestAt !== null && isInstant(p.cancelRequestAt) && p.cancelRequestAt < p.purchaseAt) issues.push(`plans[${i}].cancelRequestAt: before purchase`);
    if (ip.success && isInstant(p.purchaseAt) && intent.horizonEnd <= p.purchaseAt) issues.push(`plans[${i}]: horizon ends before purchase`);
  }
  if (ip.success && nowOk && (input.plans ?? []).length === 0 && intent.horizonEnd <= now) issues.push('intent.horizonEnd: must be after purchase (now)');
  return issues;
}
