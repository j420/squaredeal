/**
 * One-world cashflow simulation (F24 core). A world is (plan, interpretation choices, processing
 * delay). Undecided choices are requested lazily by throwing NeedAlt / NeedDelay, so only consulted
 * fields branch. Pure and deterministic.
 */
import {
  epochSec, isDeterminate, minorOf, money,
  type Cancellation, type CashFlow, type CoverageGap, type Currency, type EvidenceRef, type Fact, type Intent, type Money,
  type Offer, type OfferAddOn, type OfferOption, type Plan, type TimeRef, type TraceStep, type Verdict,
} from '@sd/domain';
import { calNth, calRef, type CalResult } from './caltime.js';
import { evaluateConstraints, type AccessState, type Amt, type ConstraintInput } from './constraints.js';
import { addOnField, cancelField, optionField } from './fields.js';
import { MAX_MINOR, type EngineWorld, type ExitFeeState, type Limits, type UncertainCharge } from './types.js';
import { at, canonicalRefs, choicesKey, cmpBig, cmpStr, gapKey, sortGaps, sortedChoices, uniqSorted } from './util.js';

/** Pseudo-fields for engine-level interpretations (no clarification template; listed as missing). */
export const ZONE_FIELD = 'scope.zone';
export const MONTH_END_FIELD = 'calendar.month_end';
export const DST_FIELD = 'calendar.dst';
/** Unsupported construct: a mandatory charge dated before the purchase (whether it is billed at purchase is not evidenced). */
export const CHARGE_BEFORE_PURCHASE = 'charge_before_purchase';
/** Pseudo-field: a recurring occurrence on the same instant as a mandatory fixed charge may be the same charge (F3). */
export const recurringOverlapField = (optionId: string): string => `${optionField(optionId, 'recurring')}.overlap`;
/**
 * Calendar-derived instants this far past every instant a verdict consults (horizon end,
 * accessUntil, and the latest possible cancellation effective instant) cannot affect any verdict in
 * any zone or month-end reading: a zone shifts an instant by at most ~2 days, month-end clamping by 3.
 */
const CAL_MARGIN_SEC = 7n * 86400n;

/** Readings the world enumeration can take for a fact; null when some reading is unknown (unknown, conflict, n/a, unlisted remainder). */
export function boundedReadings<T>(f: Fact<T>): T[] | null {
  if (isDeterminate(f)) return [f.value];
  if (f.kind === 'alternatives' && f.exhaustive && f.candidates.every((c) => c.source === 'wording')) return f.candidates.map((c) => c.value);
  return null;
}

/**
 * Upper bound in seconds on `e − r` (cancellation effective instant minus request) over every
 * reading of `effectiveOn`/`processing`; null = unbounded (`e` is then only known to be `≥ r`).
 * An open processing bound counts as its bound (it stands for delays just below it, MT-9).
 */
export function effectiveDelayUpper(cancel: Cancellation): bigint | null {
  const eo = boundedReadings(cancel.effectiveOn);
  if (eo === null) return null;
  if (!eo.includes('completion')) return 0n;
  const pr = boundedReadings(cancel.processing);
  if (pr === null || pr.length === 0) return null;
  let max = 0n;
  for (const p of pr) {
    const m = BigInt(p.maxSec);
    if ((p.maxClosed ? m : m - 1n) < 0n) return null;
    if (m > max) max = m;
  }
  return max;
}

/**
 * End of the window in which calendar dependence is recorded (ND-1): margin past the horizon end,
 * accessUntil and, with a planned cancellation, the latest possible effective instant (term-charge
 * statuses near it decide the exit fee). null = no window end (effective instant unbounded).
 */
export function calRelevantEnd(ctx: Pick<SimCtx, 'offer' | 'intent' | 'plan' | 'horizonEnd'>): bigint | null {
  let end = ctx.horizonEnd;
  if (ctx.intent.accessUntil !== undefined) { const a = epochSec(ctx.intent.accessUntil); if (a > end) end = a; }
  if (ctx.plan.cancelRequestAt !== null) {
    const du = effectiveDelayUpper(ctx.offer.cancellation);
    if (du === null) return null;
    const eUpper = epochSec(ctx.plan.cancelRequestAt) + du;
    if (eUpper > end) end = eUpper;
  }
  return end + CAL_MARGIN_SEC;
}
/** Unsupported constructs that can only add charges (never reduce a total or fee). */
export const NON_MITIGATING_UNSUPPORTED: ReadonlySet<string> = new Set(['usage_tiers']);

/** Choice id for the unlisted remainder of a non-exhaustive alternatives fact (cannot collide: altIds are [a-z0-9_]). */
export const UNLISTED = '~unlisted';

export class NeedAlt {
  constructor(readonly field: string, readonly exhaustive: boolean, readonly candidates: { altId: string; source: 'wording' | 'hypothesis' }[]) {}
}
export class NeedDelay {
  constructor(readonly atoms: bigint[], readonly boundaryOffsets: bigint[]) {}
}

export type SimCtx = {
  offer: Offer;
  intent: Intent;
  zone: string;
  limits: Limits;
  plan: Plan;
  planId: string;
  option: OfferOption;
  /** Selected add-ons, sorted by id. */
  addOns: OfferAddOn[];
  purchase: bigint;
  horizonEnd: bigint;
  horizonClipped: boolean;
  /** True iff the zone comes from a determinate `offer.scope.zone` fact. */
  zoneEvidenced: boolean;
  /** Gap kind for an unevidenced zone (conflict when the scope zone fact is a conflict). */
  zoneGapKind: 'missing_field' | 'conflict';
};

type Resolved<T> =
  | { k: 'val'; value: T; refs: EvidenceRef[] }
  | { k: 'na'; refs: EvidenceRef[] }
  | { k: 'unk'; field: string };

/** `taint`: the flow's occurrence/instant rests on an unevidenced calendar interpretation (zone, month end, DST). */
type Flow = { id: string; at: bigint; amount: Money; kind: CashFlow['kind']; label: string; refs: EvidenceRef[]; taint?: boolean };
type Status = 'charged' | 'avoided' | { unk: string[] };

/**
 * F04 value probe (internal, never serialised): the world's own constraint verdicts re-evaluated by
 * the same evaluator with only the intent's budget amount or quantity count changed, plus the values
 * at which those verdicts can change (the world's known total / lower bound, its quantity).
 */
export type ValueProbe = {
  maxTotal: (minor: bigint) => Verdict;
  maxTotalCandidates: bigint[];
  quantity: (n: number) => Verdict;
  quantityCandidates: number[];
};
export type SimResult = { world: EngineWorld; gaps: CoverageGap[]; steps: number; probe: ValueProbe };

class Sim {
  readonly open = new Map<string, 'unknown' | 'conflict' | 'alternatives'>();
  readonly gaps = new Map<string, CoverageGap>();
  readonly trace: TraceStep[] = [];
  readonly unknowns = new Set<string>();
  readonly currencies = new Set<Currency>();
  readonly unknownMoney = new Set<string>();
  readonly flows: Flow[] = [];
  readonly uncertain: UncertainCharge[] = [];
  steps = 0;
  events = 0;
  eventCapHit = false;
  delayUsed: bigint | null = null;
  /** Calendar instants at or after this cannot affect a verdict (null: every instant may). */
  readonly relevantEnd: bigint | null;

  constructor(readonly ctx: SimCtx, readonly choices: Readonly<Record<string, string>>, readonly sources: Readonly<Record<string, 'wording' | 'hypothesis'>>, readonly delay: bigint | undefined) {
    this.relevantEnd = calRelevantEnd(ctx);
  }

  gap(g: CoverageGap): void { this.gaps.set(gapKey(g), g); }
  step(step: string, detail: string, refs: readonly EvidenceRef[] = [], field?: string): void {
    this.steps++;
    this.trace.push({ step, detail, ...(refs.length > 0 ? { refs: canonicalRefs(refs) } : {}), ...(field !== undefined ? { field } : {}) });
  }
  /** Count one simulated event; false once the per-world event cap is exceeded. */
  event(): boolean {
    this.steps++;
    this.events++;
    if (this.events > this.ctx.limits.maxEventsPerWorld) {
      if (!this.eventCapHit) {
        this.eventCapHit = true;
        this.gap({ kind: 'cap', factor: 'events_per_world', limit: this.ctx.limits.maxEventsPerWorld, actual: this.events });
        this.unknowns.add('cap:events');
      }
      return false;
    }
    return true;
  }

  /**
   * Read a fact for `field`. `soft` reads never branch or record gaps (used for optional display).
   * `naUnsupported` treats not_applicable as unknown (fields where absence has no defined meaning).
   */
  /** Record the zone / month-end / DST dependence of a calendar-derived instant that can matter. */
  cal(r: CalResult, what: string): { t: bigint; taint: boolean } {
    const n = r.note;
    if (!n) return { t: r.t, taint: false };
    if (this.relevantEnd !== null && r.t >= this.relevantEnd) return { t: r.t, taint: false };
    const taint = (n.zone && !this.ctx.zoneEvidenced) || n.monthEnd || n.dst;
    if (n.zone && !this.ctx.zoneEvidenced && !this.open.has(ZONE_FIELD)) {
      this.open.set(ZONE_FIELD, this.ctx.zoneGapKind === 'conflict' ? 'conflict' : 'unknown');
      this.gap({ kind: this.ctx.zoneGapKind, field: ZONE_FIELD });
      this.step('zone', `${what}: calendar arithmetic in ${this.ctx.zone}, which is not an evidenced merchant zone (modelled only; no definite assurance)`);
    }
    if (n.monthEnd && !this.open.has(MONTH_END_FIELD)) {
      this.open.set(MONTH_END_FIELD, 'unknown');
      this.step('interpretation', `${what}: the day does not exist in the target month; month-end 'constrain' policy assumed (not evidenced)`);
    }
    if (n.dst && !this.open.has(DST_FIELD)) {
      this.open.set(DST_FIELD, 'unknown');
      this.gap({ kind: 'missing_field', field: DST_FIELD });
      this.step('interpretation', `${what}: the local time is skipped or repeated by a DST change; disambiguation is not evidenced`);
    }
    return { t: r.t, taint };
  }

  /** Open calendar pseudo-fields of this world (a violation resting on a tainted value depends on them). */
  calFields(): string[] { return [ZONE_FIELD, MONTH_END_FIELD, DST_FIELD].filter((x) => this.open.has(x)); }

  read<T>(field: string, fact: Fact<T>, opt: { soft?: boolean; naUnsupported?: boolean } = {}): Resolved<T> {
    this.steps++;
    switch (fact.kind) {
      case 'observed': case 'derived':
        return { k: 'val', value: fact.value, refs: fact.refs };
      case 'not_applicable':
        if (opt.naUnsupported) {
          if (!opt.soft) { this.open.set(field, 'unknown'); this.gap({ kind: 'missing_field', field }); }
          return { k: 'unk', field };
        }
        return { k: 'na', refs: fact.refs };
      case 'alternatives': {
        // A set containing a model hypothesis is never exhaustive evidence (SEM-2, REVIEW §3.7): the
        // exhaustive flag is itself model output, so the unlisted remainder is always modelled.
        const exhaustive = fact.exhaustive && fact.candidates.every((c) => c.source === 'wording');
        const choice = this.choices[field];
        if (choice === undefined) {
          if (opt.soft) return { k: 'unk', field };
          throw new NeedAlt(field, exhaustive, fact.candidates.map((c) => ({ altId: c.altId, source: c.source })));
        }
        if (choice === UNLISTED) {
          // The unlisted remainder of a non-exhaustive alternatives fact behaves as unknown.
          this.open.set(field, 'alternatives');
          this.gap({ kind: 'non_exhaustive', field });
          this.step('interpretation', `${field}: an unlisted reading (alternatives are not exhaustive); treated as unknown`, [], field);
          return { k: 'unk', field };
        }
        const cand = fact.candidates.find((c) => c.altId === choice);
        if (!cand) throw new Error(`internal: unknown alternative ${choice} for ${field}`);
        this.open.set(field, 'alternatives');
        if (!exhaustive) this.gap({ kind: 'non_exhaustive', field });
        this.step('interpretation', `${field}: reading "${choice}" (${cand.source})`, cand.refs, field);
        return { k: 'val', value: cand.value, refs: cand.refs };
      }
      case 'unknown':
        if (!opt.soft) { this.open.set(field, 'unknown'); this.gap({ kind: 'missing_field', field }); this.step('unknown', `${field}: not evidenced (${fact.missing})`); }
        return { k: 'unk', field };
      case 'conflict':
        if (!opt.soft) { this.open.set(field, 'conflict'); this.gap({ kind: 'conflict', field }); this.step('conflict', `${field}: conflicting evidence (${fact.reason})`, fact.refs, field); }
        return { k: 'unk', field };
    }
  }

  money(m: Money): Money { this.currencies.add(m.currency); return m; }
  flow(f: Flow): void { this.flows.push(f); this.step(f.kind, `${f.label}: ${f.amount.currency} ${f.amount.minor} at ${at(f.at)}`, f.refs); }
}

export function resolveTimeRef(t: TimeRef, purchase: bigint, zone: string): bigint {
  return calRef(t, purchase, zone).t;
}

/** Pseudo-field: whether an each_charge add-on is billed on a $0 due-now "charge" (MT-6). */
export const addOnZeroChargeField = (addOnId: string): string => `addon:${addOnId}.appliesTo`;

export function simulate(ctx: SimCtx, choices: Readonly<Record<string, string>>, sources: Readonly<Record<string, 'wording' | 'hypothesis'>>, delay: bigint | undefined): SimResult {
  const s = new Sim(ctx, choices, sources, delay);
  const { option, offer, intent, zone } = ctx;
  const cancel = offer.cancellation;
  const P = ctx.purchase;
  const H = ctx.horizonEnd;
  const f = (k: Parameters<typeof optionField>[1]): string => optionField(option.id, k);
  const r = ctx.plan.cancelRequestAt === null ? null : epochSec(ctx.plan.cancelRequestAt);
  const inH = (t: bigint): boolean => t >= P && t < H;

  s.step('plan', `option ${option.id}; purchase ${at(P)}; cancel request ${r === null ? 'none' : at(r)}; horizon [${at(P)}, ${at(H)})${ctx.horizonClipped ? ' (clipped at cap)' : ''}`);
  if (ctx.horizonClipped) s.unknowns.add('cap:horizon');
  // Unsupported constructs are unknown, never guessed (SEM-3): the total is not exact while any is present.
  for (const id of [...offer.unsupported].sort(cmpStr)) { s.unknowns.add(`unsupported:${id}`); s.step('unsupported', `construct "${id}" is not modelled; totals are not exact`); }
  const mitigating = uniqSorted(offer.unsupported.filter((id) => !NON_MITIGATING_UNSUPPORTED.has(id)).map((id) => `unsupported:${id}`));

  // Charge events (for each_charge add-ons): definite or of unknown occurrence/amount.
  const events: { id: string; at: bigint; occurs: 'yes' | 'unk'; deps: string[]; zero?: boolean; taint?: boolean }[] = [];

  // 1. Due now.
  const dn = s.read(f('dueNow'), option.dueNow);
  const dueNowPositive = dn.k === 'val' && minorOf(dn.value) > 0n;
  if (dn.k === 'val') {
    s.flow({ id: 'due_now', at: P, amount: s.money(dn.value), kind: 'charge', label: 'Due now', refs: dn.refs });
    events.push({ id: 'due_now', at: P, occurs: 'yes', deps: [], zero: !dueNowPositive });
  } else if (dn.k === 'unk') {
    s.unknowns.add(dn.field); s.unknownMoney.add(dn.field);
    events.push({ id: 'due_now', at: P, occurs: 'unk', deps: [dn.field] });
  } else s.step('due_now', 'No due-now charge (evidenced not applicable)', dn.refs);

  // A determinate non-zero due-now and a series occurrence at the purchase instant may describe the
  // same charge (MT-7, IMPLEMENTATION_PLAN §6.1/§6.2): overlapping-charge ambiguity, never two definite charges.
  // The same holds for a recurring occurrence on the instant of a mandatory fixed charge (F3:
  // "3 intro months at $10, then $30/month" read with both series starting on the same date).
  const overlap = (series: 'fixedCharges' | 'recurring', id: string, c: bigint, amount: Money, label: string, taint: boolean, withFixed = false): string => {
    const field = withFixed ? recurringOverlapField(option.id) : `${f(series)}.first`;
    s.unknowns.add(field);
    s.open.set(field, 'unknown');
    s.gap({ kind: 'missing_field', field });
    s.uncertain.push({ id, at: at(c), amount, label, dependsOn: [field] });
    s.step('overlap', withFixed
      ? `${label} falls on the same instant as a mandatory fixed charge and may be the same charge; not counted as a separate definite charge`
      : `${label} at the purchase instant may be the same charge as the due-now amount; not counted as a separate definite charge`);
    events.push({ id, at: c, occurs: 'unk', deps: [field], taint });
    return field;
  };
  // F4: a mandatory charge dated before the purchase may still be billed (at purchase); whether it is
  // is not evidenced. Never dropped as zero: an unsupported gap and an uncertain charge (total null;
  // the lower bound excludes it, so definite violations stay sound).
  const preField = `unsupported:${CHARGE_BEFORE_PURCHASE}`;
  const beforePurchase = (id: string, c: bigint, amount: Money, label: string): string => {
    s.gap({ kind: 'unsupported', id: CHARGE_BEFORE_PURCHASE });
    s.unknowns.add(preField);
    s.uncertain.push({ id, at: at(P), amount, label: `${label} (dated ${at(c)}, before purchase)`, dependsOn: [preField] });
    s.step('before_purchase', `${label} is dated ${at(c)}, before the purchase; whether it is billed is not evidenced (not counted as definite, never as zero)`);
    events.push({ id, at: P, occurs: 'unk', deps: [preField] });
    return preField;
  };
  /** In-horizon instants of mandatory fixed charges (for the recurring overlap check, F3). */
  const fixedInstants = new Set<bigint>();

  // 2. Mandatory fixed charges.
  const fx = s.read(f('fixedCharges'), option.fixedCharges);
  if (fx.k === 'val') {
    const fst = s.cal(calRef(fx.value.first, P, zone), 'first mandatory charge');
    for (let k = 0; k < fx.value.count; k++) {
      if (!s.event()) break;
      const ck = s.cal(calNth(fst.t, fx.value.period, k, zone), `mandatory charge #${k}`);
      const c = ck.t, taint = fst.taint || ck.taint;
      const label = `Mandatory charge ${k + 1} of ${fx.value.count}`;
      if (c < P) { beforePurchase(`fixed#${k}`, c, s.money(fx.value.amount), label); continue; }
      if (!inH(c)) { s.step('fixed', `fixed charge #${k} at ${at(c)} is outside the horizon`); continue; }
      fixedInstants.add(c);
      if (k === 0 && c === P && dueNowPositive) { overlap('fixedCharges', `fixed#${k}`, c, s.money(fx.value.amount), label, taint); continue; }
      s.flow({ id: `fixed#${k}`, at: c, amount: s.money(fx.value.amount), kind: 'charge', label, refs: fx.refs, taint });
      events.push({ id: `fixed#${k}`, at: c, occurs: 'yes', deps: [], taint });
    }
  } else if (fx.k === 'unk') { s.unknowns.add(fx.field); s.unknownMoney.add(fx.field); }
  else s.step('fixed', 'No mandatory follow-on charges (evidenced not applicable)', fx.refs);

  // 3. Extra mandatory fees (shipping/tax) at purchase.
  const ex = s.read(f('extraFees'), option.extraFees);
  if (ex.k === 'val') s.flow({ id: 'extra_fees', at: P, amount: s.money(ex.value), kind: 'fee', label: 'Mandatory extra fees', refs: ex.refs });
  else if (ex.k === 'unk') { s.unknowns.add(ex.field); s.unknownMoney.add(ex.field); }
  else s.step('extra_fees', 'Extra fees evidenced as included / not applicable', ex.refs);

  // 4. Recurrence.
  const rec = s.read(f('recurring'), option.recurring);
  const occMemo: (bigint | null)[] = [];
  const occTaintMemo: boolean[] = [];
  let recFirst: { t: bigint; taint: boolean } | null = null;
  const occ = (k: number): bigint | null => {
    if (rec.k !== 'val') return null;
    if (k < occMemo.length) return occMemo[k] ?? null;
    for (let i = occMemo.length; i <= k; i++) {
      if (!s.event()) { occMemo.push(null); occTaintMemo.push(false); continue; }
      recFirst ??= s.cal(calRef(rec.value.first, P, zone), 'first renewal');
      const o = s.cal(calNth(recFirst.t, rec.value.period, i, zone), `renewal #${i}`);
      occMemo.push(o.t);
      occTaintMemo.push(recFirst.taint || o.taint);
    }
    return occMemo[k] ?? null;
  };
  const occTaint = (k: number): boolean => { occ(k); return occTaintMemo[k] ?? false; };
  if (rec.k === 'val') s.money(rec.value.amount);
  else if (rec.k === 'unk') { s.unknowns.add(rec.field); s.unknownMoney.add(rec.field); }
  else s.step('recurring', 'No recurrence (evidenced not applicable)', rec.refs);

  // 5. Cancellation: cutoff, effective instant, delay atoms, per-charge status.
  type Cut = { kind: 'val'; cut0: bigint; lead: bigint | null; taint: boolean } | { kind: 'unk'; field: string };
  let cutMemo: Cut | undefined;
  const getCut = (): Cut => {
    if (cutMemo) return cutMemo;
    const cf = s.read(cancelField('cutoff'), cancel.cutoff, { naUnsupported: true });
    if (cf.k !== 'val') return (cutMemo = { kind: 'unk', field: cancelField('cutoff') });
    const cutR = s.cal(calRef(cf.value, P, zone), 'cancellation cutoff');
    const cut0 = cutR.t;
    const c0 = occ(0);
    if (c0 !== null && cut0 > c0) {
      s.gap({ kind: 'unsupported', id: 'cutoff_after_first_charge' });
      s.step('cutoff', `cutoff ${at(cut0)} is after the first renewal ${at(c0)}: unsupported semantics`, cf.refs);
      return (cutMemo = { kind: 'unk', field: cancelField('cutoff') });
    }
    s.step('cutoff', `cancellation must be effective relative to ${at(cut0)}`, cf.refs);
    return (cutMemo = { kind: 'val', cut0, lead: c0 === null ? null : c0 - cut0, taint: cutR.taint || (c0 !== null && occTaint(0)) });
  };
  const cutTaint = (k: number): boolean => { const c = getCut(); return c.kind === 'val' && (c.taint || (k > 0 && occTaint(k))); };
  const cutoffFor = (k: number): bigint | null => {
    const c = getCut();
    if (c.kind !== 'val') return null;
    if (k === 0) return c.cut0;
    if (c.lead === 0n) return occ(k);
    return null; // later cutoffs are not inferred from a non-zero lead
  };

  let delayMemo: { d: bigint; openTop: boolean } | { unk: string } | undefined;
  const getDelay = (): { d: bigint; openTop: boolean } | { unk: string } => {
    if (delayMemo) return delayMemo;
    const pf = cancelField('processing');
    const pr = s.read(pf, cancel.processing, { naUnsupported: true });
    if (pr.k !== 'val') return (delayMemo = { unk: pf });
    const maxSec = BigInt(pr.value.maxSec);
    const dmax = pr.value.maxClosed ? maxSec : maxSec - 1n;
    if (dmax < 0n) { s.gap({ kind: 'missing_field', field: pf }); s.open.set(pf, 'unknown'); return (delayMemo = { unk: pf }); }
    if (delay === undefined) {
      if (r === null) throw new Error('internal: delay without cancellation');
      const B: bigint[] = [H];
      if (intent.accessUntil !== undefined) B.push(epochSec(intent.accessUntil));
      if (rec.k === 'val') {
        for (let k = 0; ; k++) {
          const c = occ(k);
          if (c === null) break;
          B.push(c);
          const ck = cutoffFor(k);
          if (ck !== null) B.push(ck);
          if (c > r + dmax + 1n) break;
        }
      }
      const offsets = [...new Set(B.map((b) => b - r))].sort(cmpBig);
      const atoms = new Set<bigint>([0n, dmax]);
      for (const t of offsets) for (const x of [t - 1n, t, t + 1n]) if (x >= 0n && x <= dmax) atoms.add(x);
      throw new NeedDelay([...atoms].sort(cmpBig), offsets.filter((t) => t >= 0n && t <= dmax));
    }
    if (delay < 0n || delay > dmax) throw new Error('internal: delay outside its domain');
    s.delayUsed = delay;
    s.step('processing', `merchant processing delay ${delay}s within [0, ${maxSec}${pr.value.maxClosed ? ']' : ')'}`, pr.refs);
    // Open bound: the top atom also stands for real delays in (dmax, maxSec) (MT-9).
    return (delayMemo = { d: delay, openTop: !pr.value.maxClosed && delay === dmax });
  };

  type Eff = { kind: 'none' } | { kind: 'exact'; at: bigint; subTick: boolean } | { kind: 'range'; lo: bigint; deps: string[] };
  let effMemo: Eff | undefined;
  const getEff = (): Eff => {
    if (effMemo) return effMemo;
    if (r === null) return (effMemo = { kind: 'none' });
    const eo = s.read(cancelField('effectiveOn'), cancel.effectiveOn, { naUnsupported: true });
    if (eo.k !== 'val') return (effMemo = { kind: 'range', lo: r, deps: [cancelField('effectiveOn')] });
    if (eo.value === 'request') { s.step('effective', `cancellation effective on request at ${at(r)}`, eo.refs); return (effMemo = { kind: 'exact', at: r, subTick: false }); }
    const d = getDelay();
    if ('unk' in d) { s.step('effective', 'cancellation effective on completion; processing bound unknown', eo.refs); return (effMemo = { kind: 'range', lo: r, deps: [d.unk] }); }
    s.step('effective', `cancellation effective on completion at ${at(r + d.d)}`, eo.refs);
    return (effMemo = { kind: 'exact', at: r + d.d, subTick: d.openTop });
  };

  let inclMemo: 'before' | 'at_or_before' | 'unk' | undefined;
  const getIncl = (): 'before' | 'at_or_before' | 'unk' => {
    if (inclMemo) return inclMemo;
    const ic = s.read(cancelField('inclusivity'), cancel.inclusivity, { naUnsupported: true });
    inclMemo = ic.k === 'val' ? ic.value : 'unk';
    s.step('inclusivity', `effective time equals the cutoff; ordering ${inclMemo === 'unk' ? 'unknown' : inclMemo}`, ic.k === 'val' ? ic.refs : []);
    return inclMemo;
  };
  const inclField = cancelField('inclusivity');
  const cutField = cancelField('cutoff');

  const statusMemo: Status[] = [];
  const statusTaintMemo: boolean[] = [];
  /** Whether charge k's status rests on a calendar-tainted instant (cutoff, charge, or an earlier status). */
  const statusTaint = (k: number): boolean => { statusOf(k); return statusTaintMemo[k] ?? false; };
  const statusOf = (k: number): Status => {
    const memo = statusMemo[k];
    if (memo !== undefined) return memo;
    statusTaintMemo[k] = getEff().kind !== 'none' && (occTaint(k) || cutTaint(k) || (k > 0 && statusTaint(k - 1)));
    let st: Status;
    const c = occ(k);
    const e = getEff();
    if (c === null) st = { unk: ['cap:events'] };
    else if (e.kind === 'none') st = 'charged';
    else if (k > 0 && statusOf(k - 1) === 'avoided') st = 'avoided';
    else {
      const cut = cutoffFor(k);
      if (e.kind === 'exact') {
        if (cut !== null) {
          if (e.at < cut) st = 'avoided';
          else if (e.at > cut) st = 'charged';
          else {
            const i = getIncl();
            if (i === 'at_or_before' && e.subTick) {
              // An open processing bound admits delays just below its bound: effective just after the cutoff.
              st = 'charged';
              s.step('processing', 'open processing bound: a delay just below the bound is effective just after the cutoff');
            } else st = i === 'before' ? 'charged' : i === 'at_or_before' ? 'avoided' : { unk: [inclField] };
          }
        } else st = e.at > c ? 'charged' : { unk: [cutField] };
      } else if (cut !== null) {
        if (e.lo > cut) st = 'charged';
        else if (e.lo === cut) { const i = getIncl(); st = i === 'before' ? 'charged' : { unk: i === 'unk' ? [...e.deps, inclField] : e.deps }; }
        else st = { unk: e.deps };
      } else st = e.lo > c ? 'charged' : { unk: [...e.deps, cutField] };
    }
    statusMemo[k] = st;
    return st;
  };

  // Cancellation facts are consulted whenever a cancellation is planned.
  const eff = getEff();
  let effectiveAt: string | 'unknown' | null = null;
  if (eff.kind === 'exact') effectiveAt = at(eff.at);
  else if (eff.kind === 'range') effectiveAt = 'unknown';

  // 6. Recurring charges inside the horizon.
  let recurringCharged = 0;
  let recurringChargedRobust = 0;
  const recurringUnknownDeps: string[] = [];
  const recurringScanGaps: string[] = [];
  if (ctx.horizonClipped) recurringScanGaps.push('cap:horizon');
  if (rec.k === 'val') {
    // The latest occurrence dated before purchase (the period in progress at purchase) may be billed (F4).
    let lastPre: { k: number; c: bigint } | null = null;
    const flushPre = (): void => {
      if (lastPre === null) return;
      recurringUnknownDeps.push(beforePurchase(`recurring#${lastPre.k}`, lastPre.c, rec.value.amount, `Recurring charge ${lastPre.k + 1}`));
      lastPre = null;
    };
    for (let k = 0; ; k++) {
      const c = occ(k);
      if (c === null) { flushPre(); recurringScanGaps.push('cap:events'); break; }
      if (c < P) { s.step('recurring', `renewal #${k} at ${at(c)} precedes purchase`); lastPre = { k, c }; continue; }
      flushPre();
      if (c >= H) break;
      const st = statusOf(k);
      if (st === 'charged') {
        if (k === 0 && c === P && dueNowPositive) {
          recurringUnknownDeps.push(overlap('recurring', `recurring#${k}`, c, rec.value.amount, `Recurring charge ${k + 1}`, occTaint(k) || statusTaint(k)));
          continue;
        }
        const fixedHere = fixedInstants.has(c) ? s.flows.find((x) => x.at === c && x.id.startsWith('fixed#')) : undefined;
        if (fixedHere !== undefined) {
          // F3: one payment or two. A recurring-series payment occurs at c under either reading (the
          // renewal counts), and at least max(fixed, recurring) is paid there: each evidenced
          // obligation bounds the payment from below. The other min(·) is an uncertain charge.
          const taint = occTaint(k) || statusTaint(k) || fixedHere.taint === true;
          const ra = rec.value.amount;
          const label = `Recurring charge ${k + 1}`;
          if (ra.currency === fixedHere.amount.currency) {
            const fa = fixedHere.amount;
            const hi = minorOf(ra) > minorOf(fa) ? ra : fa, lo = hi === ra ? fa : ra;
            const fixedLabel = fixedHere.label;
            fixedHere.amount = hi;
            fixedHere.label = `${fixedHere.label} / ${label} (may be one charge)`;
            fixedHere.refs = [...fixedHere.refs, ...rec.refs];
            fixedHere.taint = taint;
            overlap('recurring', `recurring#${k}`, c, lo, `${label} (possibly the same charge as ${fixedLabel.toLowerCase()})`, taint, true);
          } else overlap('recurring', `recurring#${k}`, c, ra, label, taint, true);
          recurringCharged++;
          if (!taint) recurringChargedRobust++;
          continue;
        }
        const taint = occTaint(k) || statusTaint(k);
        recurringCharged++;
        if (!taint) recurringChargedRobust++;
        s.flow({ id: `recurring#${k}`, at: c, amount: rec.value.amount, kind: 'charge', label: `Recurring charge ${k + 1}`, refs: rec.refs, taint });
        events.push({ id: `recurring#${k}`, at: c, occurs: 'yes', deps: [], taint });
      } else if (st === 'avoided') s.step('recurring', `renewal #${k} at ${at(c)} avoided by cancellation`);
      else {
        recurringUnknownDeps.push(...st.unk);
        for (const d of st.unk) s.unknowns.add(d);
        s.uncertain.push({ id: `recurring#${k}`, at: at(c), amount: rec.value.amount, label: `Recurring charge ${k + 1}`, dependsOn: uniqSorted(st.unk) });
        s.step('recurring', `renewal #${k} at ${at(c)} may or may not occur (depends on ${uniqSorted(st.unk).join(', ')})`);
        events.push({ id: `recurring#${k}`, at: c, occurs: 'unk', deps: st.unk, taint: occTaint(k) || statusTaint(k) });
      }
    }
  }

  // 7. Exit fee. Any cancelling plan accounts for option.exitFee: under a minimum term with the
  // remaining-fraction / fixed semantics below; without a term (not applicable or 0 periods) a
  // fixed fee applies at the effective instant, not applicable means none, and anything else is
  // unknown (never zero).
  let exitFee = { kind: 'none' } as ExitFeeState; // 'as': also assigned inside closures below
  let feeLower = null as Amt | null; // (assigned in applyFee) known floor of an in-horizon fee whose rounding is not evidenced
  let feeTaint = false; // the fee (or whether it applies) rests on calendar-tainted statuses
  /** Charge a fee of lo..hi minor (lo === hi when exact) at the effective instant. */
  const applyFee = (lo: bigint, hi: bigint, cur: Currency, refs: EvidenceRef[], label: string, rangeLabel: string): void => {
    if (hi > MAX_MINOR) {
      s.gap({ kind: 'cap', factor: 'money', limit: 1e16, actual: Number(hi) });
      exitFee = { kind: 'unknown', dependsOn: ['cap:money'] };
    } else if (lo === hi) {
      const amount = money(cur, lo);
      if (eff.kind === 'exact') {
        const inside = inH(eff.at);
        exitFee = { kind: 'known', amount, at: at(eff.at), inHorizon: inside };
        if (inside && lo > 0n) s.flow({ id: 'exit_fee', at: eff.at, amount, kind: 'fee', label, refs, taint: feeTaint });
      } else {
        const outside = eff.kind === 'range' && eff.lo >= H;
        exitFee = { kind: 'known', amount, at: 'unknown', inHorizon: outside ? false : 'unknown' };
        if (!outside && lo > 0n && eff.kind === 'range') for (const d of eff.deps) s.unknowns.add(d);
      }
    } else {
      // MT-2: unevidenced rounding — a range, never the consumer-favourable floor.
      const ff = f('exitFee');
      s.gap({ kind: 'missing_field', field: ff });
      s.open.set(ff, 'unknown');
      const loM = money(cur, lo), hiM = money(cur, hi);
      if (eff.kind === 'exact') {
        const inside = inH(eff.at);
        exitFee = { kind: 'range', lo: loM, hi: hiM, at: at(eff.at), inHorizon: inside, dependsOn: [ff] };
        if (inside) {
          s.unknowns.add(ff);
          feeLower = { currency: cur, minor: lo };
          s.uncertain.push({ id: 'exit_fee', at: at(eff.at), amount: null, label: rangeLabel, dependsOn: [ff] });
        }
      } else {
        const outside = eff.kind === 'range' && eff.lo >= H;
        exitFee = { kind: 'range', lo: loM, hi: hiM, at: 'unknown', inHorizon: outside ? false : 'unknown', dependsOn: [ff] };
        if (!outside && eff.kind === 'range') { s.unknowns.add(ff); for (const d of eff.deps) s.unknowns.add(d); }
      }
    }
  };
  /** Exit fee when no minimum term applies (evidenced not applicable, or 0 periods). */
  const feeWithoutTerm = (): void => {
    const ef = s.read(f('exitFee'), option.exitFee);
    if (ef.k === 'na') { s.step('exit_fee', 'No exit fee (evidenced not applicable)', ef.refs); return; }
    if (ef.k === 'unk') { exitFee = { kind: 'unknown', dependsOn: [ef.field] }; return; }
    if (ef.value.kind === 'fixed') {
      const m = minorOf(s.money(ef.value.amount));
      // Without a term the engine has no evidence of what triggers the fee (F10 "missing fee
      // trigger → unknown"): 0..fee, never a definite charge on an assumed trigger.
      s.step('exit_fee', `fixed exit fee of up to ${m} (no minimum term; whether this cancellation triggers it is not evidenced)`, ef.refs);
      applyFee(0n, m, ef.value.amount.currency, ef.refs, 'Exit fee', 'Exit fee (trigger not evidenced)');
      return;
    }
    // A fraction of the remaining term charges has no defined base without a term: unknown.
    const ff = f('exitFee');
    s.gap({ kind: 'missing_field', field: ff });
    s.open.set(ff, 'unknown');
    s.step('exit_fee', 'exit fee is a fraction of remaining term charges, but no minimum term applies: the fee base is not evidenced', ef.refs);
    exitFee = { kind: 'unknown', dependsOn: [ff] };
  };
  if (r !== null && rec.k === 'val') {
    const mt = s.read(f('minimumTermPeriods'), option.minimumTermPeriods);
    if (mt.k === 'unk') exitFee = { kind: 'unknown', dependsOn: [mt.field] };
    else if (mt.k === 'val' && mt.value > 0) {
      const N = mt.value;
      const c0 = occ(0);
      if (c0 !== null && c0 < P) {
        // FR-3: a series anchored before purchase leaves the term start ambiguous; never credit
        // pre-purchase charges toward the term.
        s.gap({ kind: 'unsupported', id: 'recurring_anchor_before_purchase' });
        s.step('exit_fee', `the recurring series starts at ${at(c0)}, before purchase: term charges already paid are not modelled`);
        exitFee = { kind: 'unknown', dependsOn: [f('minimumTermPeriods')] };
      } else {
        let m = 0;
        const deps: string[] = [];
        for (let k = 0; k < N; k++) {
          const st = statusOf(k);
          if (statusTaint(k) || occTaint(k)) feeTaint = true;
          if (st === 'charged') m++;
          else if (st === 'avoided') break;
          else deps.push(...st.unk);
        }
        if (deps.length > 0) exitFee = { kind: 'unknown', dependsOn: uniqSorted(deps) };
        else if (m < N) {
          const ef = s.read(f('exitFee'), option.exitFee);
          if (ef.k === 'unk') exitFee = { kind: 'unknown', dependsOn: [ef.field] };
          else if (ef.k === 'val') {
            let lo: bigint, hi: bigint, cur: Currency;
            if (ef.value.kind === 'fixed') { lo = hi = minorOf(s.money(ef.value.amount)); cur = ef.value.amount.currency; }
            else {
              cur = rec.value.amount.currency;
              const remaining = minorOf(rec.value.amount) * BigInt(N - m);
              const n = remaining * BigInt(ef.value.num), den = BigInt(ef.value.den);
              const q = n / den, rem = n % den;
              const rounding = ef.value.rounding;
              if (rem === 0n || rounding === 'floor') lo = hi = q;
              else if (rounding === 'ceil') lo = hi = q + 1n;
              else if (rounding === 'half_up') lo = hi = rem * 2n >= den ? q + 1n : q;
              else { lo = q; hi = q + 1n; }
              s.step('exit_fee', `${N - m} of ${N} term charges remain; fee = ${ef.value.num}/${ef.value.den} × ${remaining} = ${lo === hi ? lo.toString() : `${lo}..${hi} (rounding not evidenced)`}${rounding ? ` (${rounding})` : ''}`, ef.refs);
            }
            applyFee(lo, hi, cur, ef.refs, 'Exit fee (minimum term)', 'Exit fee (minimum term; rounding not evidenced)');
          } else s.step('exit_fee', 'No exit fee (evidenced not applicable)', ef.refs);
        } else s.step('exit_fee', `minimum term of ${N} charges completed before cancellation is effective`);
      }
    } else feeWithoutTerm();
  } else if (r !== null && rec.k === 'unk') exitFee = { kind: 'unknown', dependsOn: [rec.field] };
  else if (r !== null) feeWithoutTerm();
  // An unknown exit fee is never zero: it nulls the total unless it provably falls after the horizon.
  if (exitFee.kind === 'unknown') {
    const outside = (eff.kind === 'exact' && eff.at >= H) || (eff.kind === 'range' && eff.lo >= H);
    if (!outside) for (const d of exitFee.dependsOn) s.unknowns.add(d);
    s.step('exit_fee', `exit fee unknown (depends on ${exitFee.dependsOn.join(', ')})${outside ? '; effective after the horizon' : ''}`);
  }

  // Month-end 'constrain' is the conservative reading for charges, cutoffs and access, but not for an
  // exit fee (earlier charges mean fewer remaining term charges): fail closed there (MT-8).
  if (s.open.has(MONTH_END_FIELD) && exitFee.kind !== 'none') s.gap({ kind: 'missing_field', field: MONTH_END_FIELD });

  // 8. Selected add-ons.
  for (const a of ctx.addOns) {
    const am = s.read(addOnField(a.id, 'amount'), a.amount);
    if (am.k === 'na') { s.step('add_on', `add-on ${a.id}: no charge (evidenced)`, am.refs); continue; }
    const targets = a.appliesTo === 'due_now' ? [{ id: 'due_now', at: P, occurs: 'yes' as const, deps: [] as string[], zero: false, taint: false }] : events;
    for (const ev of targets) {
      if (!inH(ev.at)) continue;
      const evDeps = ev.occurs === 'unk' ? [...ev.deps] : [];
      if (ev.zero === true) {
        // MT-6: whether a per-charge add-on is billed on a $0 due-now line is not evidenced.
        const zf = addOnZeroChargeField(a.id);
        evDeps.push(zf);
        s.open.set(zf, 'unknown');
        s.gap({ kind: 'missing_field', field: zf });
        s.step('add_on', `add-on ${a.id}: whether it is billed with the $0 due-now line is not evidenced`);
      }
      if (am.k === 'unk' || evDeps.length > 0) {
        const deps = am.k === 'unk' ? [am.field, ...evDeps] : evDeps;
        for (const d of deps) s.unknowns.add(d);
        if (am.k === 'unk') s.unknownMoney.add(am.field);
        s.uncertain.push({ id: `addon:${a.id}@${ev.id}`, at: at(ev.at), amount: am.k === 'val' ? am.value : null, label: `Add-on ${a.id}`, dependsOn: uniqSorted(deps) });
        continue;
      }
      s.flow({ id: `addon:${a.id}@${ev.id}`, at: ev.at, amount: s.money(am.value), kind: 'charge', label: `Add-on ${a.id}`, refs: am.refs, taint: ev.taint === true });
    }
  }

  // 9. Quantity (consulted only when the intent constrains it).
  let quantity: { kind: 'val'; value: number } | { kind: 'unk'; field: string } | null = null;
  if (intent.quantity !== undefined) {
    const q = s.read(f('quantity'), option.quantity, { naUnsupported: true });
    // F15: the quantity verdict's own evidence (an interpretation step is emitted by read() for a reading).
    if (q.k === 'val' && option.quantity.kind !== 'alternatives') s.step('quantity', `option quantity ${q.value}`, q.refs);
    quantity = q.k === 'val' ? { kind: 'val', value: q.value } : { kind: 'unk', field: f('quantity') };
  }

  // 10. Access end (evaluated only when the intent requires access until an instant).
  let access: AccessState;
  let accessTaint = false;
  if (r === null) access = { kind: 'not_applicable', reason: 'no cancellation planned; access is not ended by a modeled action' };
  else if (intent.accessUntil === undefined) access = { kind: 'not_applicable', reason: 'no access requirement; access end not evaluated' };
  else {
    const ae = s.read(cancelField('accessEnd'), cancel.accessEnd, { naUnsupported: true });
    if (ae.k !== 'val') access = { kind: 'unknown', lo: r, dependsOn: [cancelField('accessEnd')] };
    else if (ae.value === 'on_request') access = { kind: 'exact', at: r };
    else if (ae.value === 'on_completion') {
      const d = getDelay();
      access = 'unk' in d ? { kind: 'unknown', lo: r, dependsOn: [d.unk] } : { kind: 'exact', at: r + d.d };
    } else if (rec.k !== 'val') access = { kind: 'unknown', lo: r, dependsOn: [f('recurring')] };
    else {
      let firstUnk: bigint | null = null;
      const deps: string[] = [];
      let found: bigint | null = null;
      for (let k = 0; ; k++) {
        const c = occ(k);
        if (c === null) { deps.push('cap:events'); break; }
        const st = statusOf(k);
        if (st === 'avoided') { found = c; accessTaint = occTaint(k) || statusTaint(k); break; }
        // First renewal that may be avoided: access lasts at least until it; scanning further
        // cannot raise that lower bound.
        if (st !== 'charged') { firstUnk = c; deps.push(...st.unk); break; }
      }
      if (found !== null && firstUnk === null) access = { kind: 'exact', at: found };
      else access = { kind: 'unknown', lo: firstUnk ?? r, dependsOn: uniqSorted(deps) };
    }
    if (ae.k === 'val') s.step('access', `access ends ${ae.value}: ${access.kind === 'exact' ? at(access.at) : 'unknown'}`, ae.refs);
  }

  // 11. Totals (horizon cashflows only), BigInt end to end; Money only for output.
  const flows = [...s.flows].filter((x) => inH(x.at)).sort((a, b) => cmpBig(a.at, b.at) || cmpStr(a.id, b.id));
  const cur = [...new Set([...flows.map((x) => x.amount.currency), ...(feeLower ? [feeLower.currency] : [])])];
  if (cur.length > 1) s.unknowns.add('currency_mix');
  let lower: Amt | null = null;
  if (cur.length <= 1) {
    const c = cur[0] ?? [...s.currencies][0] ?? intent.currency;
    lower = { currency: c, minor: flows.reduce((acc, x) => acc + minorOf(x.amount), 0n) + (feeLower?.minor ?? 0n) };
    if (lower.minor > MAX_MINOR) {
      // FR-8/MT-5: above the Money cap the exact sum is kept internally for comparisons only.
      s.unknowns.add('cap:money');
      s.gap({ kind: 'cap', factor: 'money', limit: 1e16, actual: Number(lower.minor) });
    }
  }
  // Part of the lower bound that does not rest on any unevidenced calendar interpretation.
  const robustLower = flows.reduce((acc, x) => acc + (x.taint === true ? 0n : minorOf(x.amount)), 0n) + (feeLower !== null && !feeTaint ? feeLower.minor : 0n);
  const totalUnknowns = uniqSorted(s.unknowns);
  const totalAmt = totalUnknowns.length === 0 ? lower : null;
  const toMoney = (a: Amt | null): Money | null => (a === null || a.minor > MAX_MINOR ? null : money(a.currency, a.minor));

  const cin: ConstraintInput = {
    intent, currencies: s.currencies, unknownMoneyFields: [...s.unknownMoney].sort(cmpStr), total: totalAmt, lowerBound: lower, totalUnknowns, mitigating,
    recurrence: rec.k === 'val' ? { kind: 'val', field: f('recurring') } : rec.k === 'na' ? { kind: 'na' } : { kind: 'unk', field: rec.field },
    recurringCharged, recurringUnknownDeps, recurringScanGaps, quantity, access, exitFee,
    calendar: { deps: s.calFields(), robustLower, recurringChargedRobust, accessTaint, exitFeeTaint: feeTaint },
  };
  const constraints = evaluateConstraints(cin);
  const probe: ValueProbe = {
    maxTotal: (b) => evaluateConstraints({ ...cin, intent: { ...intent, maxTotal: { currency: intent.currency, minor: b.toString() } } }).max_total.verdict,
    maxTotalCandidates: lower === null ? [] : [lower.minor],
    quantity: (n) => (intent.quantity === undefined ? 'SAT' : evaluateConstraints({ ...cin, intent: { ...intent, quantity: { ...intent.quantity, n } } }).quantity.verdict),
    quantityCandidates: quantity?.kind === 'val' ? [quantity.value] : [],
  };
  // ND-2: a violation resting on the month-end reading is not definite, so it cannot complete
  // coverage either (else a plan query would report NO_SUPPORTED_PLAN on clamping alone).
  if (Object.values(constraints).some((c) => c.verdict === 'VIOL' && c.dependsOnUnknown.includes(MONTH_END_FIELD))) s.gap({ kind: 'missing_field', field: MONTH_END_FIELD });

  const interp = sortedChoices(choices);
  const worldId = `${ctx.planId}|${choicesKey(choices)}|d=${s.delayUsed === null ? '-' : s.delayUsed.toString()}`;
  const cashflows: CashFlow[] = flows.map((x) => ({ id: `${worldId}/${x.id}`, at: at(x.at), amount: x.amount, kind: x.kind, label: x.label, refs: canonicalRefs(x.refs), certainty: 'modeled' }));
  const world: EngineWorld = {
    worldId,
    planId: ctx.planId,
    plan: ctx.plan,
    interpretation: interp,
    interpretationEvidenced: Object.keys(interp).every((k) => sources[k] === 'wording'),
    processingSec: s.delayUsed === null ? null : s.delayUsed.toString(),
    cashflows,
    total: toMoney(totalAmt),
    totalUnknowns,
    accessUntil: access.kind === 'exact' ? at(access.at) : access.kind === 'unknown' ? 'unknown' : 'not_applicable',
    cancellationEffectiveAt: effectiveAt,
    constraints,
    trace: s.trace,
    lowerBound: toMoney(lower),
    uncertainCharges: [...s.uncertain].sort((a, b) => cmpStr(a.at, b.at) || cmpStr(a.id, b.id)),
    openFields: [...s.open.entries()].sort((a, b) => cmpStr(a[0], b[0])).map(([field, kind]) => ({ field, kind })),
    exitFee,
  };
  return { world, gaps: sortGaps(s.gaps.values()), steps: s.steps, probe };
}
