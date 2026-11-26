/** Per-world constraint evaluation (REVIEW §3.6–3.7). Pure; verdicts SAT / VIOL / UNK. */
import type { ConstraintId, ConstraintResult, Currency, Intent } from '@sd/domain';
import { epochSec, minorOf } from '@sd/domain';
import type { ExitFeeState } from './types.js';
import { uniqSorted } from './util.js';

export type AccessState =
  | { kind: 'not_applicable'; reason: string }
  | { kind: 'exact'; at: bigint }
  | { kind: 'unknown'; lo: bigint | null; dependsOn: string[] };

/** Exact amount kept as BigInt internally (may exceed the Money output cap). */
export type Amt = { currency: Currency; minor: bigint };

export type ConstraintInput = {
  intent: Intent;
  /** Currencies of determinate money facts the world used. */
  currencies: ReadonlySet<Currency>;
  /** Money-bearing fields the world needed but could not determine. */
  unknownMoneyFields: readonly string[];
  total: Amt | null;
  lowerBound: Amt | null;
  totalUnknowns: readonly string[];
  /**
   * `unsupported:<id>` markers for unsupported constructs that may lower a total or fee (refunds,
   * discounts, proration…): money violations cannot be definite while any is present (SEM-3).
   */
  mitigating: readonly string[];
  recurrence: { kind: 'val'; field: string } | { kind: 'na' } | { kind: 'unk'; field: string };
  /** Recurring charges inside the horizon: how many definitely occur, and dependencies of UNK ones. */
  recurringCharged: number;
  recurringUnknownDeps: readonly string[];
  /** Reasons the in-horizon recurring scan may be incomplete (caps). */
  recurringScanGaps: readonly string[];
  quantity: { kind: 'val'; value: number } | { kind: 'unk'; field: string } | null;
  access: AccessState;
  exitFee: ExitFeeState;
  /**
   * Unevidenced calendar interpretations of this world (scope.zone, month end, DST) and the parts of
   * each verdict that do not rest on them. A VIOL that needs a tainted value carries `deps` in
   * dependsOnUnknown and is therefore never definite (FR-2/MT-1/MT-8).
   */
  calendar: { deps: readonly string[]; robustLower: bigint; recurringChargedRobust: number; accessTaint: boolean; exitFeeTaint: boolean };
};

const sat = (reason: string): ConstraintResult => ({ verdict: 'SAT', reason, dependsOnUnknown: [] });
const viol = (reason: string): ConstraintResult => ({ verdict: 'VIOL', reason, dependsOnUnknown: [] });
const unk = (reason: string, deps: Iterable<string>): ConstraintResult => ({ verdict: 'UNK', reason, dependsOnUnknown: uniqSorted(deps) });
/** A modelled violation that rests on unevidenced calendar arithmetic: VIOL in this world, never definite. */
const calViol = (r: ConstraintResult, deps: readonly string[], robust: boolean): ConstraintResult =>
  (r.verdict !== 'VIOL' || robust || deps.length === 0 ? r : { verdict: 'VIOL', reason: `${r.reason} (rests on unevidenced calendar arithmetic)`, dependsOnUnknown: uniqSorted(deps) });

export function evaluateConstraints(x: ConstraintInput): Record<ConstraintId, ConstraintResult> {
  const k = x.calendar;
  const maxMinor = x.intent.maxTotal ? minorOf(x.intent.maxTotal) : null;
  return {
    currency: currencyC(x),
    max_total: calViol(maxTotalC(x), k.deps, maxMinor !== null && k.robustLower > maxMinor),
    recurrence: calViol(recurrenceC(x), k.deps, x.intent.recurrencePolicy !== 'no_renewal_charge' || k.recurringChargedRobust > 0),
    quantity: quantityC(x),
    access: calViol(accessC(x), k.deps, !k.accessTaint),
    max_exit_fee: calViol(exitFeeC(x), k.deps, !k.exitFeeTaint),
  };
}

function currencyC(x: ConstraintInput): ConstraintResult {
  const cs = [...x.currencies].sort();
  if (cs.length > 1) return viol(`offer mixes currencies (${cs.join(', ')}); no conversion is performed`);
  if (cs.length === 1) {
    return cs[0] === x.intent.currency ? sat(`offer amounts are in ${x.intent.currency}`) : viol(`offer amounts are in ${cs[0] ?? '?'} but intent requires ${x.intent.currency}`);
  }
  if (x.unknownMoneyFields.length > 0) return unk('no determinate amount to establish the offer currency', x.unknownMoneyFields);
  return sat('no amount is charged in this world');
}

function maxTotalC(x: ConstraintInput): ConstraintResult {
  const max = x.intent.maxTotal;
  if (max === undefined) return sat('no budget set');
  const cs = [...x.currencies];
  if (cs.length > 1) return unk('totals across different currencies are not compared', ['currency']);
  if (cs.length === 1 && cs[0] !== max.currency) return unk(`budget is in ${max.currency}, offer in ${cs[0] ?? '?'}; no conversion`, ['currency']);
  const maxMinor = minorOf(max);
  if (x.total !== null) {
    if (x.total.currency !== max.currency && x.total.minor > 0n) return unk(`budget is in ${max.currency}, total in ${x.total.currency}; no conversion`, ['currency']);
    if (x.total.minor <= maxMinor) return sat(`total ${x.total.minor} ≤ budget ${max.minor}`);
    return x.mitigating.length > 0 ? unk(`total ${x.total.minor} > budget ${max.minor}, but an unsupported construct may reduce it`, x.mitigating) : viol(`total ${x.total.minor} > budget ${max.minor}`);
  }
  // Unknown components are non-negative and no refunds are modelled: a known part above the budget
  // is a violation no unknown can mitigate — unless an unsupported construct may reduce the total.
  if (x.lowerBound !== null && x.lowerBound.minor > maxMinor) {
    return x.mitigating.length > 0 ? unk(`known charges ${x.lowerBound.minor} exceed budget ${max.minor}, but an unsupported construct may reduce them`, [...x.totalUnknowns, ...x.mitigating])
      : viol(`known charges ${x.lowerBound.minor} already exceed budget ${max.minor}`);
  }
  return unk('total depends on unknown components', x.totalUnknowns);
}

function recurrenceC(x: ConstraintInput): ConstraintResult {
  const policy = x.intent.recurrencePolicy;
  if (policy === 'recurring_ok') return sat('recurring charges acceptable to the consumer');
  if (x.recurrence.kind === 'na') return sat('no recurrence (evidenced not applicable)');
  if (x.recurrence.kind === 'unk') return unk('whether the option recurs is unknown', [x.recurrence.field]);
  if (policy === 'no_auto_enrolment') return viol('the option enrols in an automatic recurrence');
  if (x.recurringCharged > 0) return viol(`${x.recurringCharged} renewal charge(s) occur inside the horizon`);
  const deps = [...x.recurringUnknownDeps, ...x.recurringScanGaps];
  if (deps.length > 0) return unk('a renewal charge inside the horizon may occur', deps);
  return sat('no renewal charge occurs inside the horizon');
}

function quantityC(x: ConstraintInput): ConstraintResult {
  const q = x.intent.quantity;
  if (q === undefined) return sat('no quantity requirement');
  if (x.quantity === null || x.quantity.kind === 'unk') return unk('quantity is unknown', [x.quantity?.field ?? 'quantity']);
  const v = x.quantity.value;
  const ok = q.op === 'eq' ? v === q.n : q.op === 'le' ? v <= q.n : v >= q.n;
  return ok ? sat(`quantity ${v} ${q.op} ${q.n}`) : viol(`quantity ${v} fails ${q.op} ${q.n}`);
}

function accessC(x: ConstraintInput): ConstraintResult {
  const need = x.intent.accessUntil;
  if (need === undefined) return sat('no access requirement');
  const n = epochSec(need);
  const a = x.access;
  if (a.kind === 'not_applicable') return sat(a.reason);
  if (a.kind === 'exact') return a.at >= n ? sat('access lasts until at least the required instant') : viol('access ends before the required instant');
  if (a.lo !== null && a.lo >= n) return sat('access lower bound already reaches the required instant');
  return unk('access end is unknown', a.dependsOn);
}

function exitFeeC(x: ConstraintInput): ConstraintResult {
  const max = x.intent.maxExitFee;
  if (max === undefined) return sat('no exit-fee limit');
  const f = x.exitFee;
  if (f.kind === 'none') return sat('no exit fee applies');
  if (f.kind === 'unknown') return unk('exit fee is unknown', f.dependsOn);
  if (f.kind === 'range') {
    if (f.lo.currency !== max.currency) return unk('exit fee and limit are in different currencies', ['currency']);
    if (minorOf(f.hi) <= minorOf(max)) return sat(`exit fee at most ${f.hi.minor} ≤ ${max.minor} under any rounding`);
    if (minorOf(f.lo) > minorOf(max) && x.mitigating.length === 0) return viol(`exit fee at least ${f.lo.minor} > ${max.minor} under any rounding`);
    return unk(`exit fee is between ${f.lo.minor} and ${f.hi.minor} depending on the merchant's rounding`, [...f.dependsOn, ...x.mitigating]);
  }
  if (f.amount.currency !== max.currency) return unk('exit fee and limit are in different currencies', ['currency']);
  if (minorOf(f.amount) <= minorOf(max)) return sat(`exit fee ${f.amount.minor} ≤ ${max.minor}`);
  return x.mitigating.length > 0 ? unk(`exit fee ${f.amount.minor} > ${max.minor}, but an unsupported construct may reduce it`, x.mitigating) : viol(`exit fee ${f.amount.minor} > ${max.minor}`);
}
