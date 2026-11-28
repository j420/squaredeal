/**
 * "My subscriptions" (F38) with the cross-receipt deadline and total view (F46) and, at the end,
 * "Compare saved offers" (F45, ComparePanel.tsx). E tier.
 * Mounted in App.tsx under the saved-records section, over the panel's (in-memory) RecordStore.
 *
 * A thin view over @sd/records (loadLedger + buildPortfolio): every figure is computed there. This
 * file only words it. Wording rules:
 *  - Unknown is shown as "unknown" with the reason, never as $0.
 *  - One section per currency; amounts in different currencies are never added or converted.
 *  - Modeled figures ("by the saved terms") are shown per record and never added across records.
 *  - Nothing here is a status from the merchant: events are "you reported", terms are "saved".
 *  - Delete is local (the panel's RecordStore) and asks for a second click first.
 * Reads the RecordStore only; nothing is sent anywhere.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { formatMoney, type Currency, type Instant } from '@sd/domain';
import {
  DEFAULT_OVERLAP_WINDOW_SEC, buildLedger, buildPortfolio, filterLedgerRows, horizonAt, loadAllReceipts, partitionByHorizon, shiftHorizon,
  type ContingentTotal, type Cutoff, type Horizon, type HorizonCell, type HorizonKind, type HorizonPartition, type Ledger, type LedgerRow, type ModeledTotal, type NextCharge, type ObservedTotal,
  type ObservedUnknown, type Portfolio, type RecordStore,
} from '@sd/records';
import { TimeText } from '@sd/ui';
import { ComparePanel } from './ComparePanel.js';

// ── Words (pure; exported for tests) ──────────────────────────────────────────────────────────
export const UNKNOWN = 'unknown';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CURRENCY_NAME: Readonly<Record<Currency, string>> = { USD: 'US dollars (USD)', EUR: 'Euros (EUR)', GBP: 'Pounds sterling (GBP)', INR: 'Indian rupees (INR)', JPY: 'Japanese yen (JPY)' };

export function horizonWords(h: Horizon): string {
  const label = h.kind === 'month' ? `${MONTHS[(h.month ?? 1) - 1]} ${h.year}` : String(h.year);
  return `${label} (${h.zone})`;
}

const OBSERVED_UNKNOWN_TEXT: Readonly<Record<ObservedUnknown, string>> = {
  amount_unknown: 'a charge you reported has no amount',
  date_unknown: 'a charge you reported has no date, so it may belong to this period',
  conflicting_reports: 'two of your reports disagree',
  currency_unknown: 'a report with no amount could be in any currency',
};
const NEXT_UNKNOWN_TEXT: Readonly<Record<Extract<NextCharge, { kind: 'unknown' }>['reason'], string>> = {
  no_saved_model: 'the saved record has no charges to go by',
  saved_terms_incomplete: 'some saved terms were unclear',
  saved_scenarios_differ: 'the saved terms can be read in more than one way',
  possible_charge_not_certain: 'the saved terms mention a possible charge that may come first',
  beyond_saved_period: 'it is after the period you asked to check',
};
const CUTOFF_UNKNOWN_TEXT: Readonly<Record<Extract<Cutoff, { kind: 'unknown' }>['reason'], string>> = {
  not_stated: 'the saved page did not state one',
  several_readings: 'the saved page can be read in more than one way',
  conflicting: 'the saved page said different things',
};
const MODELED_UNKNOWN_TEXT: Readonly<Record<Extract<ModeledTotal, { kind: 'unknown' }>['reasons'][number], string>> = {
  no_saved_model: 'the saved record has no charges to go by',
  saved_terms_incomplete: 'some saved terms were unclear',
  outside_saved_period: 'this period goes past the one you asked to check',
  possible_charge_amount_unknown: 'a possible charge had no stated amount',
};

/** "none recorded" when there are zero reports; $0.00 only when reports exist and sum to zero. */
export const NONE_RECORDED = 'none recorded';
export function observedWords(o: ObservedTotal | null): string {
  if (o === null) return NONE_RECORDED;
  if (o.charged === null) {
    return `${UNKNOWN} (${o.unknown.map((u) => OBSERVED_UNKNOWN_TEXT[u]).join('; ')})`;
  }
  return o.chargeCount === 0 ? NONE_RECORDED : formatMoney(o.charged);
}
export function modeledWords(m: ModeledTotal | null): string {
  if (m === null) return 'none';
  if (m.kind === 'exact') return formatMoney(m.amount);
  if (m.kind === 'range') return `between ${formatMoney(m.lo)} and ${formatMoney(m.hi)}, depending on how the terms are read`;
  return `${UNKNOWN} (${m.reasons.map((r) => MODELED_UNKNOWN_TEXT[r]).join('; ')})`;
}

/**
 * Possible (contingent) charges of ONE record (F46): a range from zero, because each depends on a
 * term the page left open. Never added to other records.
 */
export function contingentWords(k: ContingentTotal | null): string {
  if (k === null) return 'none';
  if (k.kind === 'unknown') return `${UNKNOWN} (${k.reasons.map((r) => MODELED_UNKNOWN_TEXT[r]).join('; ')})`;
  const unclear = 'some saved terms were unclear, so this is not an upper limit';
  if (k.count === 0) return k.complete ? 'none in the saved terms' : `none named in the saved terms (${unclear})`;
  const n = k.count === 1 ? 'one possible charge' : `up to ${k.count} possible charges`;
  return `between ${formatMoney(k.lo)} and ${formatMoney(k.hi)} (${n}, each depending on something the page left open${k.complete ? '' : `; ${unclear}`})`;
}

/** One month of the F46 horizon partition: unknown → "unknown", zero reports → "none recorded". */
export function cellWords(c: HorizonCell | undefined, k: 'charged' | 'refunded'): string {
  if (!c) return NONE_RECORDED;
  const v = c[k];
  if (v === null) return UNKNOWN;
  return (k === 'charged' ? c.chargeCount : c.refundCount) === 0 ? NONE_RECORDED : formatMoney(v);
}

/** F46: a year's recorded charges/refunds split into its calendar months (all records, one currency). */
function MonthByMonth({ partition, currency }: { partition: HorizonPartition; currency: Currency }): ReactNode {
  return (
    <details className="sd-details sd-ledger__months" data-months-currency={currency}>
      <summary>Charges and refunds you recorded, month by month</summary>
      <p className="sd-muted">Each month is a separate period ({partition.span.zone}); the months add up to the year only when none of them is {UNKNOWN}.</p>
      <table className="sd-ledger__months-table">
        <thead><tr><th scope="col">Month</th><th scope="col">Charges</th><th scope="col">Refunds</th></tr></thead>
        <tbody>
          {partition.buckets.map((b) => {
            const c = b.cells.find((x) => x.currency === currency);
            const key = `${b.horizon.year}-${String(b.horizon.month ?? 0).padStart(2, '0')}`;
            return <tr key={key} data-month={key}><th scope="row">{MONTHS[(b.horizon.month ?? 1) - 1]}</th><td>{cellWords(c, 'charged')}</td><td>{cellWords(c, 'refunded')}</td></tr>;
          })}
        </tbody>
      </table>
    </details>
  );
}

// ── Pieces ────────────────────────────────────────────────────────────────────────────────────
const ZONE_NOTE = 'the merchant’s time zone was not stated, so this is the earliest it could be';
/**
 * Shown next to a deadline whose record has a user-reported cancellation confirmation. The deadline
 * is kept, not removed: the report is the user's own and nothing has confirmed it.
 */
export const CANCEL_REPORTED_NOTE = 'You reported a cancellation; this reminder may no longer be needed. It stays listed because the merchant has not confirmed it.';

function NextChargeText({ n }: { n: NextCharge }): ReactNode {
  if (n.kind === 'known') {
    return <>{formatMoney(n.amount)} on <TimeText at={n.earliest} />{n.exact ? null : <span className="sd-muted"> ({ZONE_NOTE})</span>}</>;
  }
  if (n.kind === 'none_in_saved_period') return <>none in the saved terms up to <TimeText at={n.until} /></>;
  return <>{UNKNOWN} <span className="sd-muted">({NEXT_UNKNOWN_TEXT[n.reason]})</span></>;
}

function CutoffText({ c }: { c: Cutoff }): ReactNode {
  if (c.kind === 'none') return <>none (the saved page said so)</>;
  if (c.kind === 'unknown') return <>{UNKNOWN} <span className="sd-muted">({CUTOFF_UNKNOWN_TEXT[c.reason]})</span></>;
  return (
    <>
      <TimeText at={c.earliest} />
      {c.exact ? null : <span className="sd-muted"> ({ZONE_NOTE})</span>}
      {c.passed === 'yes' ? <span className="sd-muted"> — already passed</span> : c.passed === 'maybe' ? <span className="sd-muted"> — may have passed</span> : null}
    </>
  );
}

type Overlaps = ReadonlyMap<string, string[]>;

/** Two-click local delete: "Delete this record", then "Delete permanently" or "Keep". */
function DeleteControl({ pending, busy, onAsk, onConfirm, onKeep }: { pending: boolean; busy: boolean; onAsk: () => void; onConfirm: () => void; onKeep: () => void }): ReactNode {
  if (!pending) return <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={onAsk}>Delete this record</button>;
  return (
    <span>
      <span>Delete this record from this device? This can’t be undone.</span>{' '}
      <button type="button" className="sd-button" disabled={busy} onClick={onConfirm}>Delete permanently</button>{' '}
      <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={onKeep}>Keep</button>
    </span>
  );
}

function RecordItem({ row, currency, overlaps, labels, pending, busy, onAskDelete, onConfirmDelete, onKeep, observed, modeled, contingent, periodWords, onOpen }: {
  row: LedgerRow; currency: Currency; overlaps: Overlaps; labels: ReadonlyMap<string, string>; pending: boolean; busy: boolean;
  onAskDelete: () => void; onConfirmDelete: () => void; onKeep: () => void; observed: ObservedTotal | null; modeled: ModeledTotal | null;
  contingent: ContingentTotal | null; periodWords: string; onOpen: (() => void) | null;
}): ReactNode {
  const own = row.currency === currency;
  const near = overlaps.get(row.receiptId) ?? [];
  return (
    <li className="sd-ledger__record" data-receipt-id={row.receiptId}>
      <p><strong>{row.merchantLabel}</strong> — {row.planLabel}</p>
      <dl className="sd-ledger__facts">
        {own ? <><dt>Next charge in the saved terms</dt><dd><NextChargeText n={row.nextCharge} /></dd></> : null}
        {own ? (
          <>
            <dt>Cancellation deadline in the saved terms</dt>
            <dd className={near.length > 0 ? 'sd-ledger__overlap' : undefined}>
              <CutoffText c={row.cutoff} />
              {near.length > 0 ? <strong> Close to another deadline: {near.map((id) => labels.get(id) ?? 'another record').join(', ')}</strong> : null}
              {row.cutoff.kind === 'known' && row.reported.cancelConfirmationSeen ? <span className="sd-ledger__reported" data-reported="confirmation"> {CANCEL_REPORTED_NOTE}</span> : null}
            </dd>
          </>
        ) : null}
        <dt>By the saved terms, {periodWords}</dt><dd>{modeledWords(modeled)}</dd>
        <dt>Possible charges named in the saved terms, {periodWords}</dt><dd>{contingentWords(contingent)}</dd>
        <dt>Charges you recorded, {periodWords}</dt><dd>{observedWords(observed)}</dd>
      </dl>
      {own && row.reported.cancelRequest ? <p className="sd-muted">You reported a cancellation request.</p> : null}
      {own && row.reported.cancelConfirmationSeen ? <p className="sd-muted">You reported seeing a cancellation confirmation.</p> : null}
      {own && onOpen ? <button type="button" className="sd-button sd-button--secondary" onClick={onOpen}>Show this record</button> : null}{' '}
      {own ? <DeleteControl pending={pending} busy={busy} onAsk={onAskDelete} onConfirm={onConfirmDelete} onKeep={onKeep} /> : null}
    </li>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────────────────────
export type SubscriptionsLedgerProps = {
  records: RecordStore;
  clock: () => Instant;
  /** Display zone for month/year periods (explicit; e.g. the browser's resolved zone). */
  zone: string;
  overlapWindowSec?: bigint;
  /** Bumped by the host whenever the store changed elsewhere (a save or a reported event): re-read. */
  version?: number;
  /** Open one saved record (its locked snapshot and timeline) in the host; omitted → no button. */
  onOpen?: ((receiptId: string) => void) | undefined;
};

export function SubscriptionsLedger({ records, clock, zone, overlapWindowSec = DEFAULT_OVERLAP_WINDOW_SEC, version = 0, onOpen }: SubscriptionsLedgerProps): ReactNode {
  const id = useId();
  /** The clock is read at mount and again only when the user presses Refresh (explicit, never polled). */
  const [now, setNow] = useState<Instant>(() => clock());
  const [kind, setKind] = useState<HorizonKind>('month');
  const [offset, setOffset] = useState(0);
  const [currency, setCurrency] = useState<Currency | ''>('');
  const [data, setData] = useState<{ ledger: Ledger; portfolio: Portfolio; months: HorizonPartition | null } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const horizon = shiftHorizon(horizonAt(kind, now, zone), offset);

  /** Bumped by Refresh and after a delete here: re-read the store. */
  const [tick, setTick] = useState(0);
  // A save/report/delete elsewhere (version bump) also re-reads the clock, so a record saved after the
  // panel opened is never judged against the earlier opening time (still never polled).
  const seenVersion = useRef(version);
  useEffect(() => {
    if (seenVersion.current === version) return;
    seenVersion.current = version;
    setNow(clock());
  }, [version, clock]);

  const compute = useCallback(async (): Promise<{ ledger: Ledger; portfolio: Portfolio; months: HorizonPartition | null }> => {
    const h = shiftHorizon(horizonAt(kind, now, zone), offset);
    // One read of the store feeds the ledger and (yearly) the F46 month-by-month partition.
    const { loaded, unreadable, mode } = await loadAllReceipts(records);
    const ledger = buildLedger(loaded, { now, horizon: h, mode, unreadable });
    const months = kind === 'year' ? partitionByHorizon(loaded, { now, span: h, mode, unreadable }) : null;
    return { ledger, portfolio: buildPortfolio(ledger, { overlapWindowSec }), months };
  }, [records, now, zone, kind, offset, overlapWindowSec, version, tick]);

  useEffect(() => {
    // Only the latest read is shown: an older read that finishes later is dropped.
    let live = true;
    setLoadFailed(false);
    compute().then((d) => { if (live) setData(d); }, () => { if (live) setLoadFailed(true); });
    return () => { live = false; };
  }, [compute]);

  const remove = (receiptId: string): void => {
    setBusy(true); setNotice(null);
    records.deleteReceipt(receiptId)
      .then(() => { setPending(null); setTick((t) => t + 1); setNotice('The record was deleted from this device.'); }, () => setNotice('The record could not be deleted.'))
      .finally(() => setBusy(false));
  };
  const refresh = (): void => { setNotice(null); setNow(clock()); setTick((t) => t + 1); };

  const title = <h2 className="sd-card__title" id={`${id}-h`}>My subscriptions</h2>;
  if (loadFailed) return <section className="sd-card sd-ledger" aria-labelledby={`${id}-h`}>{title}<p role="status">Your saved records could not be read.</p></section>;
  if (!data) return <section className="sd-card sd-ledger" aria-labelledby={`${id}-h`}>{title}<p className="sd-muted">Loading your saved records…</p></section>;

  const { ledger, portfolio, months } = data;
  const period = horizonWords(horizon);
  const periodWords = `in ${period}`;
  const rows = filterLedgerRows(ledger.rows, { currency: currency === '' ? null : currency });
  const labels = new Map(ledger.rows.map((r) => [r.receiptId, `${r.merchantLabel} (${r.planLabel})`]));
  const cancelReported = new Set(ledger.rows.filter((r) => r.reported.cancelConfirmationSeen).map((r) => r.receiptId));
  const overlaps = new Map<string, string[]>();
  for (const o of portfolio.overlaps) {
    overlaps.set(o.a, [...(overlaps.get(o.a) ?? []), o.b]);
    overlaps.set(o.b, [...(overlaps.get(o.b) ?? []), o.a]);
  }
  const partitions = portfolio.partitions.filter((p) => currency === '' || p.currency === currency);
  const windowHours = (Number(BigInt(portfolio.overlapWindowSec) / 3600n)).toString();
  /** Reports counted in a partition's known totals (zero reports → "none recorded", not $0.00). */
  const reportCount = (p: Portfolio['partitions'][number], kind: 'chargeCount' | 'refundCount'): number => p.receipts.reduce((n, r) => n + (r.observed?.[kind] ?? 0), 0);

  return (
    <section className="sd-card sd-ledger" aria-labelledby={`${id}-h`}>
      {title}
      <p className="sd-muted">Built only from the records saved on this device and what you reported. Square Deal has not checked anything with the merchants.</p>
      {records.persistence === 'ephemeral' ? <p className="sd-muted">These records are kept only until the panel closes.</p> : null}

      <p className="sd-muted">
        Figures as of <TimeText at={now} />.{' '}
        <button type="button" className="sd-button sd-button--secondary" onClick={refresh}>Refresh</button>
      </p>
      <div className="sd-ledger__controls" role="group" aria-label="Period">
        <button type="button" className="sd-button sd-button--secondary" aria-pressed={kind === 'month'} onClick={() => { setKind('month'); setOffset(0); }}>Monthly</button>
        <button type="button" className="sd-button sd-button--secondary" aria-pressed={kind === 'year'} onClick={() => { setKind('year'); setOffset(0); }}>Yearly</button>
        <button type="button" className="sd-button sd-button--secondary" onClick={() => setOffset((o) => o - 1)}>Earlier</button>
        <button type="button" className="sd-button sd-button--secondary" onClick={() => setOffset((o) => o + 1)}>Later</button>
        <span className="sd-ledger__period" aria-live="polite">{period}</span>
      </div>
      <div className="sd-field">
        <label htmlFor={`${id}-cur`}>Currency</label>
        <select id={`${id}-cur`} value={currency} onChange={(e) => setCurrency(e.currentTarget.value as Currency | '')}>
          <option value="">All currencies</option>
          {portfolio.partitions.map((p) => <option key={p.currency} value={p.currency}>{CURRENCY_NAME[p.currency]}</option>)}
        </select>
      </div>
      {notice ? <p role="status">{notice}</p> : null}

      {ledger.rows.length === 0 && ledger.unreadable.length === 0 ? <p>No saved records yet.</p> : null}
      {ledger.unreadable.length > 0 ? (
        <>
          <p role="status">{ledger.unreadable.length === 1 ? 'One saved record' : `${ledger.unreadable.length} saved records`} could not be read, so every total below is {UNKNOWN}.</p>
          <ul className="sd-list">
            {ledger.unreadable.map((rid, i) => (
              <li key={rid} className="sd-ledger__unreadable" data-unreadable-index={i}>
                Unreadable record {i + 1}{' '}
                <DeleteControl pending={pending === rid} busy={busy} onAsk={() => { setPending(rid); setNotice(null); }} onConfirm={() => remove(rid)} onKeep={() => setPending(null)} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {ledger.rows.some((r) => r.observedCurrencyUnknown.charges.length > 0 || r.observedCurrencyUnknown.refunds.length > 0) ? (
        <p className="sd-muted">You reported a charge or refund with no amount, so its currency is {UNKNOWN} too. Totals in every currency are {UNKNOWN} until it is corrected or deleted.</p>
      ) : null}

      <h3 className="sd-receipt__h">Upcoming cancellation deadlines</h3>
      {portfolio.upcomingCutoffs.length === 0 ? <p className="sd-muted">None known.</p> : (
        <ol className="sd-list">
          {portfolio.upcomingCutoffs.map((c) => (
            <li key={c.receiptId} className={overlaps.has(c.receiptId) ? 'sd-ledger__overlap' : undefined} data-overlap={overlaps.has(c.receiptId) ? 'true' : undefined}>
              <TimeText at={c.earliest} /> — {labels.get(c.receiptId) ?? 'a saved record'}
              {c.exact ? null : <span className="sd-muted"> ({ZONE_NOTE})</span>}
              {overlaps.has(c.receiptId) ? <strong> Within {windowHours} hours of another deadline</strong> : null}
              {cancelReported.has(c.receiptId) ? <span className="sd-ledger__reported" data-reported="confirmation"> {CANCEL_REPORTED_NOTE}</span> : null}
            </li>
          ))}
        </ol>
      )}
      {portfolio.cutoffsUnknown.length > 0 ? (
        <p className="sd-muted">Deadline {UNKNOWN} for: {portfolio.cutoffsUnknown.map((r) => labels.get(r) ?? 'a saved record').join(', ')}. It could fall close to the ones above.</p>
      ) : null}

      {partitions.map((p) => (
        <section key={p.currency} className="sd-ledger__currency" aria-labelledby={`${id}-${p.currency}`} data-currency={p.currency}>
          <h3 className="sd-receipt__h" id={`${id}-${p.currency}`}>{CURRENCY_NAME[p.currency]}</h3>
          <p className="sd-ledger__total">
            Charges you recorded {periodWords}, all records: {p.charged === null ? <>{UNKNOWN} <span className="sd-muted">(at least one record’s figure is {UNKNOWN})</span></> : reportCount(p, 'chargeCount') === 0 ? NONE_RECORDED : formatMoney(p.charged)}
          </p>
          <p className="sd-ledger__total">
            Refunds you recorded {periodWords}, all records: {p.refunded === null ? UNKNOWN : reportCount(p, 'refundCount') === 0 ? NONE_RECORDED : formatMoney(p.refunded)}
          </p>
          {months && months.currencies.includes(p.currency) ? <MonthByMonth partition={months} currency={p.currency} /> : null}
          <p className="sd-muted">Amounts by the saved terms and possible charges are shown per record and are not added up: each depends on how its own terms are read.</p>
          <ul className="sd-list">
            {rows.filter((r) => p.receipts.some((x) => x.receiptId === r.receiptId)).map((r) => {
              const fig = p.receipts.find((x) => x.receiptId === r.receiptId);
              return (
                <RecordItem key={r.receiptId} row={r} currency={p.currency} overlaps={overlaps} labels={labels} pending={pending === r.receiptId} busy={busy}
                  observed={fig?.observed ?? null} modeled={fig?.modeled ?? null} contingent={fig?.contingent ?? null} periodWords={periodWords}
                  onOpen={onOpen ? () => onOpen(r.receiptId) : null}
                  onAskDelete={() => { setPending(r.receiptId); setNotice(null); }} onConfirmDelete={() => remove(r.receiptId)} onKeep={() => setPending(null)} />
              );
            })}
          </ul>
        </section>
      ))}
      <ComparePanel records={records} clock={clock} reloadKey={`${version}:${tick}`} />
    </section>
  );
}
