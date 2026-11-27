/**
 * F10 Reversibility Map: for a confirmed intent and an offer with a minimum term or exit fee, the
 * total paid (and the early-exit fee) if the consumer cancels just after each recurring payment.
 *
 * Every number comes from the real engine: one baseline `evaluate` (no cancellation) to find the
 * payment instants, then one `evaluate` per row with a plan that requests cancellation one second
 * after that payment. Nothing is computed here except combining the engine's per-world results:
 *  - a world's `total` when the engine gives one;
 *  - an unevidenced-rounding fee range (`exitFee.kind === 'range'`, the fee being the ONLY unknown in
 *    the world total) → [lowerBound, lowerBound + (hi − lo)];
 *  - anything else unknown → "unknown" with the fields it depends on (never $0);
 *  - several modeled readings → min..max across worlds.
 * WP3 columns (no legal inference, no arithmetic outside the engine):
 *  - Refund: the engine's refund cashflows of that plan (kind 'refund'). The engine does not model
 *    refunds yet, so this is "not modelled yet" (never "none", never an assumed refund); refunds in
 *    more than one currency → unknown (currency mix).
 *  - Access until: the engine's own access end for that plan (`accessUntil`), from a probe run that
 *    asks for access up to the horizon end only so the engine evaluates the access end; unknown or
 *    differing readings are shown as such.
 *  - Cannot be undone: the total paid at that milestone less refunds stated (the engine total is
 *    already net of refunds, so this is the total), labelled as the cost of leaving at that point.
 */
import { useId, useMemo, type ReactNode } from 'react';
import { epochSec, formatMoney, instantFromEpochSec, minorOf, money, type Instant, type Intent, type Money, type Offer, type Plan } from '@sd/domain';
import { evaluate, type EngineDecision, type EngineWorld } from '@sd/engine';
import { DISCLAIMER, REVERSIBILITY_COPY, fieldLabel } from '../copy.js';
import { UNKNOWN_WORD } from '../format.js';
import { TimeText } from './primitives.js';

export const MAX_REVERSIBILITY_ROWS = 12;

type Band = { lo: Money; hi: Money; rounding: boolean };
export type ReversibilityCell =
  | { kind: 'amount'; band: Band; text: string }
  | { kind: 'none'; text: string }
  | { kind: 'unknown'; text: string; dependsOn: string[] };

export type AccessCell = { kind: 'at'; at: Instant } | { kind: 'between'; from: Instant; to: Instant } | { kind: 'unknown' };
export type ReversibilityRow = {
  key: string; paid: number; label: string; cancelRequestAt: Instant; fee: ReversibilityCell; total: ReversibilityCell;
  /** Refund the engine models for this exit (none modelled → kind 'none', shown as "not modelled yet"). */
  refund: ReversibilityCell;
  /** Access end the engine computes for this exit. */
  access: AccessCell;
};

export const REVERSIBILITY_COLUMNS = { refund: 'Refund', access: 'Access until', total: 'Total paid — cannot be undone' } as const;
const REFUND_NONE = 'not modelled yet';
const ACCESS_UNKNOWN = 'not stated';
const COLUMNS_NOTE = 'Refunds are not modelled yet, so no refund is shown or assumed; access is shown only as the page states it, and no legal right is assumed. “Cannot be undone” is what you would have paid by leaving at that point.';

export type ReversibilityView =
  | { kind: 'not_applicable' }
  | { kind: 'needs_intent' }
  | { kind: 'unavailable' }
  | { kind: 'no_charges' }
  | { kind: 'rows'; rows: ReversibilityRow[]; truncated: boolean; rounding: boolean; readings: boolean; dependsOn: string[] };

/** The map applies when the selected option has evidence (or conflicting evidence) of a minimum term or an exit fee. */
export function hasExitTerms(offer: Offer): boolean {
  const o = offer.options.find((x) => x.id === offer.selectedOptionId);
  if (!o) return false;
  const evidenced = (k: string): boolean => k !== 'unknown' && k !== 'not_applicable';
  // WP3 round 4: a term or fee the page states but the extractor does not check (unknown, "stated on
  // the page but not checked") still shows the map, with unknown cells — never hidden, never $0.
  const statedNotChecked = (f: { kind: string; reason?: string }): boolean => f.kind === 'unknown' && /^stated on the page but not checked\b/.test(f.reason ?? '');
  return evidenced(o.minimumTermPeriods.kind) || evidenced(o.exitFee.kind) || statedNotChecked(o.minimumTermPeriods) || statedNotChecked(o.exitFee);
}

const big = (m: Money): bigint => minorOf(m);
const fmtBand = (b: Band): string => (big(b.lo) === big(b.hi) ? formatMoney(b.lo) : `${formatMoney(b.lo)}–${formatMoney(b.hi)}`);
function merge(a: Band | null, b: Band): Band {
  if (!a) return b;
  return { lo: big(b.lo) < big(a.lo) ? b.lo : a.lo, hi: big(b.hi) > big(a.hi) ? b.hi : a.hi, rounding: a.rounding || b.rounding };
}

function feeOf(w: EngineWorld, zeroIn: Money['currency']): { band: Band | null; none: boolean; deps: string[] } {
  const f = w.exitFee;
  switch (f.kind) {
    case 'none': return { band: { lo: money(zeroIn, 0n), hi: money(zeroIn, 0n), rounding: false }, none: true, deps: [] };
    case 'known': return { band: { lo: f.amount, hi: f.amount, rounding: false }, none: false, deps: [] };
    case 'range': return { band: { lo: f.lo, hi: f.hi, rounding: true }, none: false, deps: f.dependsOn };
    case 'unknown': return { band: null, none: false, deps: f.dependsOn };
  }
}

function totalOf(w: EngineWorld, feeField: string): { band: Band | null; deps: string[] } {
  if (w.total) return { band: { lo: w.total, hi: w.total, rounding: false }, deps: [] };
  const f = w.exitFee;
  if (f.kind === 'range' && f.inHorizon === true && w.lowerBound && w.totalUnknowns.length > 0 && w.totalUnknowns.every((u) => u === feeField)) {
    return { band: { lo: w.lowerBound, hi: money(w.lowerBound.currency, big(w.lowerBound) + big(f.hi) - big(f.lo)), rounding: true }, deps: [] };
  }
  return { band: null, deps: w.totalUnknowns };
}

function rowFrom(d: EngineDecision, optionId: string, currency: Money['currency']): { fee: ReversibilityCell; total: ReversibilityCell; rounding: boolean; readings: boolean } {
  const feeField = `option:${optionId}.exitFee`;
  let feeBand: Band | null = null, totalBand: Band | null = null, allNone = true;
  const feeDeps: string[] = [], totalDeps: string[] = [];
  let feeUnknown = d.worlds.length === 0, totalUnknown = d.worlds.length === 0;
  for (const w of d.worlds) {
    const f = feeOf(w, currency);
    if (!f.none) allNone = false;
    if (f.band) feeBand = merge(feeBand, f.band); else { feeUnknown = true; feeDeps.push(...f.deps); }
    const t = totalOf(w, feeField);
    if (t.band) totalBand = merge(totalBand, t.band); else { totalUnknown = true; totalDeps.push(...t.deps); }
  }
  const uniq = (xs: string[]): string[] => [...new Set(xs)].sort();
  const fee: ReversibilityCell = feeUnknown || !feeBand ? { kind: 'unknown', text: UNKNOWN_WORD, dependsOn: uniq(feeDeps) }
    : allNone ? { kind: 'none', text: REVERSIBILITY_COPY.none } : { kind: 'amount', band: feeBand, text: fmtBand(feeBand) };
  const total: ReversibilityCell = totalUnknown || !totalBand ? { kind: 'unknown', text: UNKNOWN_WORD, dependsOn: uniq(totalDeps) }
    : { kind: 'amount', band: totalBand, text: fmtBand(totalBand) };
  const spread = (c: ReversibilityCell): boolean => c.kind === 'amount' && big(c.band.lo) !== big(c.band.hi);
  const rounding = (fee.kind === 'amount' && fee.band.rounding) || (total.kind === 'amount' && total.band.rounding);
  return { fee, total, rounding, readings: (spread(fee) || spread(total)) && !rounding };
}

/**
 * Refund cashflows of the plan's worlds (engine kind 'refund'). None in any world → "not modelled yet".
 * Refunds in more than one currency (across all readings) → unknown; no currency is ever assumed.
 */
export function refundOf(d: EngineDecision): ReversibilityCell {
  if (d.worlds.length === 0) return { kind: 'unknown', text: UNKNOWN_WORD, dependsOn: [] };
  const refunds = d.worlds.map((w) => w.cashflows.filter((c) => c.kind === 'refund'));
  const currencies = new Set(refunds.flat().map((r) => r.amount.currency));
  if (currencies.size === 0) return { kind: 'none', text: REFUND_NONE };
  if (currencies.size > 1) return { kind: 'unknown', text: UNKNOWN_WORD, dependsOn: ['currency_mix'] };
  const c = [...currencies][0] as Money['currency'];
  let band: Band | null = null;
  for (const rs of refunds) {
    const sum = money(c, rs.reduce((a, r) => a + minorOf(r.amount), 0n));
    band = merge(band, { lo: sum, hi: sum, rounding: false });
  }
  return band ? { kind: 'amount', band, text: fmtBand(band) } : { kind: 'none', text: REFUND_NONE };
}

function accessOf(d: EngineDecision | null): AccessCell {
  if (!d || d.worlds.length === 0) return { kind: 'unknown' };
  const ats = d.worlds.map((w) => w.accessUntil);
  if (ats.some((a) => a === 'unknown' || a === 'not_applicable')) return { kind: 'unknown' };
  const sorted = [...new Set(ats as Instant[])].sort((a, b) => (epochSec(a) < epochSec(b) ? -1 : 1));
  const lo = sorted[0], hi = sorted[sorted.length - 1];
  if (!lo || !hi) return { kind: 'unknown' };
  return lo === hi ? { kind: 'at', at: lo } : { kind: 'between', from: lo, to: hi };
}

function milestoneLabel(n: number, offer: Offer): string {
  const o = offer.options.find((x) => x.id === offer.selectedOptionId);
  const p = o && (o.recurring.kind === 'observed' || o.recurring.kind === 'derived') ? o.recurring.value.period : null;
  if (p && p.unit !== 'seconds' && p.n === 1) {
    const unit = p.unit === 'calendar_month' ? 'month' : p.unit === 'calendar_year' ? 'year' : 'day';
    return `After ${n} paid ${unit}${n === 1 ? '' : 's'}`;
  }
  return `After payment ${n}`;
}

/** Pure view-model: runs the real engine. `now` is the purchase instant modeled (the check time). */
export function reversibilityView(input: { offer: Offer; intent: Intent | null | undefined; now: Instant; maxRows?: number }): ReversibilityView {
  const { offer, intent, now } = input;
  if (!hasExitTerms(offer)) return { kind: 'not_applicable' };
  if (!intent || !intent.explicitlyConfirmed) return { kind: 'needs_intent' };
  const maxRows = Math.max(1, Math.min(input.maxRows ?? MAX_REVERSIBILITY_ROWS, MAX_REVERSIBILITY_ROWS));
  const optionId = offer.selectedOptionId;
  const addOnIds = offer.addOns.filter((a) => a.initiallySelected).map((a) => a.id);
  const plan = (cancelRequestAt: Instant | null): Plan => ({ optionId, addOnIds, purchaseAt: now, cancelRequestAt });
  const runWith = (i: Intent, p: Plan): EngineDecision | null => {
    try {
      const d = evaluate({ offer, intent: i, now, plans: [p], clarify: false });
      return d.state === 'STALE' || d.state === 'UNAVAILABLE' ? null : d;
    } catch { return null; }
  };
  const run = (p: Plan): EngineDecision | null => runWith(intent, p);
  const base = run(plan(null));
  if (!base) return { kind: 'unavailable' };
  const first = base.worlds[0];
  if (!first) return { kind: 'unavailable' };
  const currency = (first.total ?? first.lowerBound)?.currency ?? intent.currency;
  // Payment instants of the recurring series, as the engine scheduled them (identical in every world without cancellation).
  const instants = [...new Set(first.cashflows.filter((c) => c.kind === 'charge' && /(?:^|\/)recurring#\d+$/.test(c.id)).map((c) => c.at))]
    .sort((a, b) => (epochSec(a) < epochSec(b) ? -1 : 1));
  const horizon = epochSec(intent.horizonEnd);
  const usable = instants.filter((at) => epochSec(at) + 1n < horizon);
  if (usable.length === 0) return { kind: 'no_charges' };
  const rows: ReversibilityRow[] = [];
  let rounding = false, readings = false;
  const deps = new Set<string>();
  for (const [i, at] of usable.slice(0, maxRows).entries()) {
    const cancelRequestAt = instantFromEpochSec(epochSec(at) + 1n);
    const d = run(plan(cancelRequestAt));
    const r = d ? rowFrom(d, optionId, currency) : { fee: { kind: 'unknown', text: UNKNOWN_WORD, dependsOn: [] } as ReversibilityCell, total: { kind: 'unknown', text: UNKNOWN_WORD, dependsOn: [] } as ReversibilityCell, rounding: false, readings: false };
    const refund: ReversibilityCell = d ? refundOf(d) : { kind: 'unknown', text: UNKNOWN_WORD, dependsOn: [] };
    // Access probe: the engine evaluates the access end only for an access requirement; ask for the
    // horizon end (a display probe — the consumer's confirmed intent is not changed or reused).
    const access = accessOf(intent.accessUntil !== undefined ? d : runWith({ ...intent, accessUntil: intent.horizonEnd }, plan(cancelRequestAt)));
    rounding ||= r.rounding; readings ||= r.readings;
    for (const c of [r.fee, r.total]) if (c.kind === 'unknown') for (const x of c.dependsOn) deps.add(x);
    rows.push({ key: cancelRequestAt, paid: i + 1, label: milestoneLabel(i + 1, offer), cancelRequestAt, fee: r.fee, total: r.total, refund, access });
  }
  return { kind: 'rows', rows, truncated: usable.length > maxRows, rounding, readings, dependsOn: [...deps].sort() };
}

export type ReversibilityMapProps = { offer: Offer; intent: Intent | null | undefined; now: Instant; stale?: boolean | undefined };

export function ReversibilityMap({ offer, intent, now, stale }: ReversibilityMapProps): ReactNode {
  const id = useId();
  const v = useMemo(() => (stale ? null : reversibilityView({ offer, intent, now })), [offer, intent, now, stale]);
  if (v?.kind === 'not_applicable') return null;
  const labels = v?.kind === 'rows' ? [...new Set(v.dependsOn.map((f) => fieldLabel(f, offer)))] : [];
  return (
    <section className="sd-card sd-reversibility" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>{REVERSIBILITY_COPY.title}</h3>
      <p className="sd-muted">{REVERSIBILITY_COPY.intro}</p>
      <div aria-live="polite" aria-atomic="true">
        {v === null ? <p className="sd-notice sd-notice--stale"><span className="sd-notice__icon" aria-hidden="true">↻</span><span>{REVERSIBILITY_COPY.stale}</span></p> : null}
        {v?.kind === 'needs_intent' ? <p className="sd-muted">{REVERSIBILITY_COPY.needsIntent}</p> : null}
        {v?.kind === 'unavailable' ? <p className="sd-muted">{REVERSIBILITY_COPY.unavailable}</p> : null}
        {v?.kind === 'no_charges' ? <p className="sd-muted">{REVERSIBILITY_COPY.noCharges}</p> : null}
        {v?.kind === 'rows' ? (
          <>
            <table className="sd-table">
              <caption>{REVERSIBILITY_COPY.caption}</caption>
              <thead><tr><th scope="col">{REVERSIBILITY_COPY.colWhen}</th><th scope="col">{REVERSIBILITY_COPY.colFee}</th><th scope="col">{REVERSIBILITY_COLUMNS.refund}</th><th scope="col">{REVERSIBILITY_COLUMNS.access}</th><th scope="col">{REVERSIBILITY_COLUMNS.total}</th></tr></thead>
              <tbody>
                {v.rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row">{r.label}<span className="sd-muted"> ({REVERSIBILITY_COPY.cancelAt}<TimeText at={r.cancelRequestAt} />)</span></th>
                    <td>{r.fee.text}</td>
                    <td>{r.refund.text}</td>
                    <td>{r.access.kind === 'at' ? <TimeText at={r.access.at} /> : r.access.kind === 'between' ? <>between <TimeText at={r.access.from} /> and <TimeText at={r.access.to} /></> : ACCESS_UNKNOWN}</td>
                    <td>{r.total.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="sd-muted">{COLUMNS_NOTE}</p>
            {v.truncated ? <p className="sd-muted">{REVERSIBILITY_COPY.truncated(v.rows.length)}</p> : null}
            {v.rounding ? <p>{REVERSIBILITY_COPY.rangeRounding}</p> : null}
            {v.readings ? <p>{REVERSIBILITY_COPY.rangeReadings}</p> : null}
            {labels.length > 0 ? <p>{REVERSIBILITY_COPY.dependsOn}{labels.join('; ')}.</p> : null}
          </>
        ) : null}
      </div>
      <details className="sd-details">
        <summary>{REVERSIBILITY_COPY.assumptionsTitle}</summary>
        <ul className="sd-list">{REVERSIBILITY_COPY.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
      </details>
      <p className="sd-muted">{DISCLAIMER}</p>
    </section>
  );
}
