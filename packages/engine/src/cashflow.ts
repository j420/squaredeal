/**
 * One-world cashflow simulation (F24 core). A world is (plan, interpretation choices, processing
 * delay). Undecided choices are requested lazily by throwing NeedAlt / NeedDelay, so only consulted
 * fields branch. Pure and deterministic.
 */
import {
  addDuration, epochSec, fractionOf, minorOf, money, mulMoney, nthOccurrence,
  type CashFlow, type CoverageGap, type Currency, type EvidenceRef, type Fact, type Intent, type Money,
  type Offer, type OfferAddOn, type OfferOption, type Plan, type TimeRef, type TraceStep,
} from '@sd/domain';
import { evaluateConstraints, type AccessState } from './constraints.js';
import { addOnField, cancelField, optionField } from './fields.js';
import type { EngineWorld, ExitFeeState, Limits, UncertainCharge } from './types.js';
import { at, canonicalRefs, choicesKey, cmpBig, cmpStr, gapKey, sortGaps, sortedChoices, uniqSorted } from './util.js';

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
};

type Resolved<T> =
  | { k: 'val'; value: T; refs: EvidenceRef[] }
  | { k: 'na'; refs: EvidenceRef[] }
  | { k: 'unk'; field: string };

type Flow = { id: string; at: bigint; amount: Money; kind: CashFlow['kind']; label: string; refs: EvidenceRef[] };
type Status = 'charged' | 'avoided' | { unk: string[] };
type Eff = { kind: 'none' } | { kind: 'exact'; at: bigint } | { kind: 'range'; lo: bigint; deps: string[] };

export type SimResult = { world: EngineWorld; gaps: CoverageGap[]; steps: number };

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

  constructor(readonly ctx: SimCtx, readonly choices: Readonly<Record<string, string>>, readonly sources: Readonly<Record<string, 'wording' | 'hypothesis'>>, readonly delay: bigint | undefined) {}

  gap(g: CoverageGap): void { this.gaps.set(gapKey(g), g); }
  step(step: string, detail: string, refs: readonly EvidenceRef[] = []): void {
    this.steps++;
    this.trace.push(refs.length > 0 ? { step, detail, refs: canonicalRefs(refs) } : { step, detail });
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
        const choice = this.choices[field];
        if (choice === undefined) {
          if (opt.soft) return { k: 'unk', field };
          throw new NeedAlt(field, fact.exhaustive, fact.candidates.map((c) => ({ altId: c.altId, source: c.source })));
        }
        if (choice === UNLISTED) {
          // The unlisted remainder of a non-exhaustive alternatives fact behaves as unknown.
          this.open.set(field, 'alternatives');
          this.gap({ kind: 'non_exhaustive', field });
          this.step('interpretation', `${field}: an unlisted reading (alternatives are not exhaustive); treated as unknown`);
          return { k: 'unk', field };
        }
        const cand = fact.candidates.find((c) => c.altId === choice);
        if (!cand) throw new Error(`internal: unknown alternative ${choice} for ${field}`);
        this.open.set(field, 'alternatives');
        if (!fact.exhaustive) this.gap({ kind: 'non_exhaustive', field });
        this.step('interpretation', `${field}: reading "${choice}" (${cand.source})`, cand.refs);
        return { k: 'val', value: cand.value, refs: cand.refs };
      }
      case 'unknown':
        if (!opt.soft) { this.open.set(field, 'unknown'); this.gap({ kind: 'missing_field', field }); this.step('unknown', `${field}: not evidenced (${fact.missing})`); }
        return { k: 'unk', field };
      case 'conflict':
        if (!opt.soft) { this.open.set(field, 'conflict'); this.gap({ kind: 'conflict', field }); this.step('conflict', `${field}: conflicting evidence (${fact.reason})`, fact.refs); }
        return { k: 'unk', field };
    }
  }

  money(m: Money): Money { this.currencies.add(m.currency); return m; }
  flow(f: Flow): void { this.flows.push(f); this.step(f.kind, `${f.label}: ${f.amount.currency} ${f.amount.minor} at ${at(f.at)}`, f.refs); }
}

export function resolveTimeRef(t: TimeRef, purchase: bigint, zone: string): bigint {
  return t.kind === 'absolute' ? epochSec(t.at) : epochSec(addDuration(at(purchase), t.offset, zone));
}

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

  // Charge events (for each_charge add-ons): definite or of unknown occurrence/amount.
  const events: { id: string; at: bigint; occurs: 'yes' | 'unk'; deps: string[] }[] = [];

  // 1. Due now.
  const dn = s.read(f('dueNow'), option.dueNow);
  if (dn.k === 'val') {
    s.flow({ id: 'due_now', at: P, amount: s.money(dn.value), kind: 'charge', label: 'Due now', refs: dn.refs });
    events.push({ id: 'due_now', at: P, occurs: 'yes', deps: [] });
  } else if (dn.k === 'unk') {
    s.unknowns.add(dn.field); s.unknownMoney.add(dn.field);
    events.push({ id: 'due_now', at: P, occurs: 'unk', deps: [dn.field] });
  } else s.step('due_now', 'No due-now charge (evidenced not applicable)', dn.refs);

  // 2. Mandatory fixed charges.
  const fx = s.read(f('fixedCharges'), option.fixedCharges);
  if (fx.k === 'val') {
    const first = at(resolveTimeRef(fx.value.first, P, zone));
    for (let k = 0; k < fx.value.count; k++) {
      if (!s.event()) break;
      const c = epochSec(nthOccurrence(first, fx.value.period, k, zone));
      if (c < P) { s.step('fixed', `fixed charge #${k} at ${at(c)} precedes purchase; ignored`); continue; }
      if (!inH(c)) { s.step('fixed', `fixed charge #${k} at ${at(c)} is outside the horizon`); continue; }
      s.flow({ id: `fixed#${k}`, at: c, amount: s.money(fx.value.amount), kind: 'charge', label: `Mandatory charge ${k + 1} of ${fx.value.count}`, refs: fx.refs });
      events.push({ id: `fixed#${k}`, at: c, occurs: 'yes', deps: [] });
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
  let recFirst: string | null = null;
  const occ = (k: number): bigint | null => {
    if (rec.k !== 'val') return null;
    if (k < occMemo.length) return occMemo[k] ?? null;
    for (let i = occMemo.length; i <= k; i++) {
      if (!s.event()) { occMemo.push(null); continue; }
      recFirst ??= at(resolveTimeRef(rec.value.first, P, zone));
      occMemo.push(epochSec(nthOccurrence(recFirst, rec.value.period, i, zone)));
    }
    return occMemo[k] ?? null;
  };
  if (rec.k === 'val') s.money(rec.value.amount);
  else if (rec.k === 'unk') { s.unknowns.add(rec.field); s.unknownMoney.add(rec.field); }
  else s.step('recurring', 'No recurrence (evidenced not applicable)', rec.refs);

  // 5. Cancellation: cutoff, effective instant, delay atoms, per-charge status.
  type Cut = { kind: 'val'; cut0: bigint; lead: bigint | null } | { kind: 'unk'; field: string };
  let cutMemo: Cut | undefined;
  const getCut = (): Cut => {
    if (cutMemo) return cutMemo;
    const cf = s.read(cancelField('cutoff'), cancel.cutoff, { naUnsupported: true });
    if (cf.k !== 'val') return (cutMemo = { kind: 'unk', field: cancelField('cutoff') });
    const cut0 = resolveTimeRef(cf.value, P, zone);
    const c0 = occ(0);
    if (c0 !== null && cut0 > c0) {
      s.gap({ kind: 'unsupported', id: 'cutoff_after_first_charge' });
      s.step('cutoff', `cutoff ${at(cut0)} is after the first renewal ${at(c0)}: unsupported semantics`, cf.refs);
      return (cutMemo = { kind: 'unk', field: cancelField('cutoff') });
    }
    s.step('cutoff', `cancellation must be effective relative to ${at(cut0)}`, cf.refs);
    return (cutMemo = { kind: 'val', cut0, lead: c0 === null ? null : c0 - cut0 });
  };
  const cutoffFor = (k: number): bigint | null => {
    const c = getCut();
    if (c.kind !== 'val') return null;
    if (k === 0) return c.cut0;
    if (c.lead === 0n) return occ(k);
    return null; // later cutoffs are not inferred from a non-zero lead
  };

  let delayMemo: { d: bigint } | { unk: string } | undefined;
  const getDelay = (): { d: bigint } | { unk: string } => {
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
    return (delayMemo = { d: delay });
  };

  let effMemo: Eff | undefined;
  const getEff = (): Eff => {
    if (effMemo) return effMemo;
    if (r === null) return (effMemo = { kind: 'none' });
    const eo = s.read(cancelField('effectiveOn'), cancel.effectiveOn, { naUnsupported: true });
    if (eo.k !== 'val') return (effMemo = { kind: 'range', lo: r, deps: [cancelField('effectiveOn')] });
    if (eo.value === 'request') { s.step('effective', `cancellation effective on request at ${at(r)}`, eo.refs); return (effMemo = { kind: 'exact', at: r }); }
    const d = getDelay();
    if ('unk' in d) { s.step('effective', 'cancellation effective on completion; processing bound unknown', eo.refs); return (effMemo = { kind: 'range', lo: r, deps: [d.unk] }); }
    s.step('effective', `cancellation effective on completion at ${at(r + d.d)}`, eo.refs);
    return (effMemo = { kind: 'exact', at: r + d.d });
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
  const statusOf = (k: number): Status => {
    const memo = statusMemo[k];
    if (memo !== undefined) return memo;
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
          else { const i = getIncl(); st = i === 'before' ? 'charged' : i === 'at_or_before' ? 'avoided' : { unk: [inclField] }; }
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
  const recurringUnknownDeps: string[] = [];
  const recurringScanGaps: string[] = [];
  if (ctx.horizonClipped) recurringScanGaps.push('cap:horizon');
  if (rec.k === 'val') {
    for (let k = 0; ; k++) {
      const c = occ(k);
      if (c === null) { recurringScanGaps.push('cap:events'); break; }
      if (c >= H) break;
      if (c < P) { s.step('recurring', `renewal #${k} at ${at(c)} precedes purchase; ignored`); continue; }
      const st = statusOf(k);
      if (st === 'charged') {
        recurringCharged++;
        s.flow({ id: `recurring#${k}`, at: c, amount: rec.value.amount, kind: 'charge', label: `Recurring charge ${k + 1}`, refs: rec.refs });
        events.push({ id: `recurring#${k}`, at: c, occurs: 'yes', deps: [] });
      } else if (st === 'avoided') s.step('recurring', `renewal #${k} at ${at(c)} avoided by cancellation`);
      else {
        recurringUnknownDeps.push(...st.unk);
        for (const d of st.unk) s.unknowns.add(d);
        s.uncertain.push({ id: `recurring#${k}`, at: at(c), amount: rec.value.amount, label: `Recurring charge ${k + 1}`, dependsOn: uniqSorted(st.unk) });
        s.step('recurring', `renewal #${k} at ${at(c)} may or may not occur (depends on ${uniqSorted(st.unk).join(', ')})`);
        events.push({ id: `recurring#${k}`, at: c, occurs: 'unk', deps: st.unk });
      }
    }
  }

  // 7. Exit fee under a minimum term.
  let exitFee: ExitFeeState = { kind: 'none' };
  if (r !== null && rec.k === 'val') {
    const mt = s.read(f('minimumTermPeriods'), option.minimumTermPeriods);
    if (mt.k === 'unk') exitFee = { kind: 'unknown', dependsOn: [mt.field] };
    else if (mt.k === 'val' && mt.value > 0) {
      const N = mt.value;
      let m = 0;
      const deps: string[] = [];
      for (let k = 0; k < N; k++) {
        const st = statusOf(k);
        if (st === 'charged') m++;
        else if (st === 'avoided') break;
        else deps.push(...st.unk);
      }
      if (deps.length > 0) exitFee = { kind: 'unknown', dependsOn: uniqSorted(deps) };
      else if (m < N) {
        const ef = s.read(f('exitFee'), option.exitFee);
        if (ef.k === 'unk') exitFee = { kind: 'unknown', dependsOn: [ef.field] };
        else if (ef.k === 'val') {
          let amount: Money;
          if (ef.value.kind === 'fixed') amount = s.money(ef.value.amount);
          else {
            const remaining = mulMoney(rec.value.amount, BigInt(N - m));
            amount = fractionOf(remaining, BigInt(ef.value.num), BigInt(ef.value.den), 'floor');
            s.step('exit_fee', `${N - m} of ${N} term charges remain; fee = floor(${ef.value.num}/${ef.value.den} × ${remaining.minor}) = ${amount.minor}`, ef.refs);
          }
          if (eff.kind === 'exact') {
            const inside = inH(eff.at);
            exitFee = { kind: 'known', amount, at: at(eff.at), inHorizon: inside };
            if (inside && minorOf(amount) > 0n) s.flow({ id: 'exit_fee', at: eff.at, amount, kind: 'fee', label: 'Exit fee (minimum term)', refs: ef.refs });
          } else {
            const outside = eff.kind === 'range' && eff.lo >= H;
            exitFee = { kind: 'known', amount, at: 'unknown', inHorizon: outside ? false : 'unknown' };
            if (!outside && minorOf(amount) > 0n && eff.kind === 'range') for (const d of eff.deps) s.unknowns.add(d);
          }
        } else s.step('exit_fee', 'No exit fee (evidenced not applicable)', ef.refs);
      } else s.step('exit_fee', `minimum term of ${N} charges completed before cancellation is effective`);
    }
  } else if (r !== null && rec.k === 'unk') exitFee = { kind: 'unknown', dependsOn: [rec.field] };
  // An unknown exit fee is never zero: it nulls the total unless it provably falls after the horizon.
  if (exitFee.kind === 'unknown') {
    const outside = (eff.kind === 'exact' && eff.at >= H) || (eff.kind === 'range' && eff.lo >= H);
    if (!outside) for (const d of exitFee.dependsOn) s.unknowns.add(d);
    s.step('exit_fee', `exit fee unknown (depends on ${exitFee.dependsOn.join(', ')})${outside ? '; effective after the horizon' : ''}`);
  }

  // 8. Selected add-ons.
  for (const a of ctx.addOns) {
    const am = s.read(addOnField(a.id, 'amount'), a.amount);
    if (am.k === 'na') { s.step('add_on', `add-on ${a.id}: no charge (evidenced)`, am.refs); continue; }
    const targets = a.appliesTo === 'due_now' ? [{ id: 'due_now', at: P, occurs: 'yes' as const, deps: [] as string[] }] : events;
    for (const ev of targets) {
      if (!inH(ev.at)) continue;
      if (am.k === 'unk' || ev.occurs === 'unk') {
        const deps = am.k === 'unk' ? [am.field, ...ev.deps] : ev.deps;
        for (const d of deps) s.unknowns.add(d);
        if (am.k === 'unk') s.unknownMoney.add(am.field);
        s.uncertain.push({ id: `addon:${a.id}@${ev.id}`, at: at(ev.at), amount: am.k === 'val' ? am.value : null, label: `Add-on ${a.id}`, dependsOn: uniqSorted(deps) });
        continue;
      }
      s.flow({ id: `addon:${a.id}@${ev.id}`, at: ev.at, amount: s.money(am.value), kind: 'charge', label: `Add-on ${a.id}`, refs: am.refs });
    }
  }

  // 9. Quantity (consulted only when the intent constrains it).
  let quantity: { kind: 'val'; value: number } | { kind: 'unk'; field: string } | null = null;
  if (intent.quantity !== undefined) {
    const q = s.read(f('quantity'), option.quantity, { naUnsupported: true });
    quantity = q.k === 'val' ? { kind: 'val', value: q.value } : { kind: 'unk', field: f('quantity') };
  }

  // 10. Access end (evaluated only when the intent requires access until an instant).
  let access: AccessState;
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
        if (st === 'avoided') { found = c; break; }
        // First renewal that may be avoided: access lasts at least until it; scanning further
        // cannot raise that lower bound.
        if (st !== 'charged') { firstUnk = c; deps.push(...st.unk); break; }
      }
      if (found !== null && firstUnk === null) access = { kind: 'exact', at: found };
      else access = { kind: 'unknown', lo: firstUnk ?? r, dependsOn: uniqSorted(deps) };
    }
    if (ae.k === 'val') s.step('access', `access ends ${ae.value}: ${access.kind === 'exact' ? at(access.at) : 'unknown'}`, ae.refs);
  }

  // 11. Totals (horizon cashflows only).
  const flows = [...s.flows].filter((x) => inH(x.at)).sort((a, b) => cmpBig(a.at, b.at) || cmpStr(a.id, b.id));
  const cur = [...new Set(flows.map((x) => x.amount.currency))];
  if (cur.length > 1) s.unknowns.add('currency_mix');
  let lowerBound: Money | null = null;
  if (cur.length <= 1) {
    const c = cur[0] ?? [...s.currencies][0] ?? intent.currency;
    lowerBound = money(c, flows.reduce((acc, x) => acc + minorOf(x.amount), 0n));
  }
  const totalUnknowns = uniqSorted(s.unknowns);
  const total = totalUnknowns.length === 0 ? lowerBound : null;

  const constraints = evaluateConstraints({
    intent, currencies: s.currencies, unknownMoneyFields: [...s.unknownMoney].sort(cmpStr), total, lowerBound, totalUnknowns,
    recurrence: rec.k === 'val' ? { kind: 'val', field: f('recurring') } : rec.k === 'na' ? { kind: 'na' } : { kind: 'unk', field: rec.field },
    recurringCharged, recurringUnknownDeps, recurringScanGaps, quantity, access, exitFee,
  });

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
    total,
    totalUnknowns,
    accessUntil: access.kind === 'exact' ? at(access.at) : access.kind === 'unknown' ? 'unknown' : 'not_applicable',
    cancellationEffectiveAt: effectiveAt,
    constraints,
    trace: s.trace,
    lowerBound,
    uncertainCharges: [...s.uncertain].sort((a, b) => cmpStr(a.at, b.at) || cmpStr(a.id, b.id)),
    openFields: [...s.open.entries()].sort((a, b) => cmpStr(a[0], b[0])).map(([field, kind]) => ({ field, kind })),
    exitFee,
  };
  return { world, gaps: sortGaps(s.gaps.values()), steps: s.steps };
}
