/**
 * "Compare saved offers" (F45, E tier) — mounted inside "My subscriptions" (SubscriptionsLedger).
 *
 * Runs the pure engine's compareOffers over offers the user saved on this device and selects here.
 * Local data only: the saved records in the panel's RecordStore, nothing fetched, nothing sent, no
 * catalog, no price filled in. Every rule is the engine's: only offers sharing one comparability
 * basis (currency, start, horizon, quantity, billing, every amount known) are ranked; everything
 * else is listed as not comparable with the reasons. Unknown is never zero, currencies are never
 * converted. The ranking is an ordering of modeled figures, not a recommendation.
 *
 * Each saved offer is compared as if it started now (the time of the click), under the
 * requirements saved with one selected record. Prices are as saved; the pages may have changed.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { formatMoney, type EvidenceRef, type Instant, type Intent, type Offer } from '@sd/domain';
import {
  EngineInputError, MAX_COMPARE_OFFERS, compareOffers,
  type CompareCriterion, type ComparisonResult, type NotComparableCode, type RankedOffer,
} from '@sd/engine';
import { savedOfferStatus, type LoadedReceipt, type RecordStore, type SavedOfferStatus } from '@sd/records';
import { TimeText } from '@sd/ui';

// ── Pure helpers (exported for tests) ─────────────────────────────────────────────────────────

export type SavedOffer = {
  receiptId: string;
  /** Untrusted display text chosen by the user. */
  label: string;
  savedAt: Instant;
  offer: Offer;
  optionId: string;
  intent: Intent;
};
export type UnusableReason = Extract<SavedOfferStatus, { ok: false }>['reason'];
export type SavedOffers = { usable: SavedOffer[]; unusable: { receiptId: string; label: string; reason: UnusableReason }[] };

/**
 * Records whose saved offer snapshot agrees with their own locked terms can be compared. Records with
 * no snapshot (older, or too large to keep) or a snapshot that disagrees with the record are listed
 * as not comparable, with the reason.
 */
export function savedOffers(loaded: readonly LoadedReceipt[]): SavedOffers {
  const usable: SavedOffer[] = [];
  const unusable: SavedOffers['unusable'] = [];
  for (const l of loaded) {
    const r = l.receipt;
    const label = `${r.merchantLabel} (${r.planLabel})`;
    const st = savedOfferStatus(r);
    if (!st.ok) { unusable.push({ receiptId: r.receiptId, label, reason: st.reason }); continue; }
    usable.push({ receiptId: r.receiptId, label, savedAt: r.createdAt, offer: st.offer, optionId: r.terms.optionId, intent: r.intent });
  }
  const by = (a: { receiptId: string }, b: { receiptId: string }): number => (a.receiptId < b.receiptId ? -1 : a.receiptId > b.receiptId ? 1 : 0);
  return { usable: usable.sort(by), unusable: unusable.sort(by) };
}

export const ORDERS: readonly { id: string; label: string; order: CompareCriterion[] }[] = [
  { id: 'total-first', label: 'Highest possible total, then changes needed', order: ['worst_total', 'changes'] },
  { id: 'changes-first', label: 'Changes needed, then highest possible total', order: ['changes', 'worst_total'] },
];

export type SavedComparison =
  | { ok: true; result: ComparisonResult; labels: ReadonlyMap<string, string>; now: Instant; billing: BillingChoice; billingNote: string | null }
  | { ok: false; reason: 'too_few' | 'too_many' | 'period_ended' | 'invalid' };

/**
 * Which billing structure forms the comparable group: 'auto' = the one most selected offers share
 * (only when exactly one has the highest count; never an arbitrary tie-break), 'all' = every
 * selected offer must agree, or one structure named by the user.
 */
export type BillingChoice = 'auto' | 'all' | { pin: string };

/** Billing structures of the selected offers that are otherwise comparable, with counts (engine, one offer at a time). */
export function billingCounts(selected: readonly SavedOffer[], intent: Intent, now: Instant): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of selected) {
    try {
      const b = compareOffers({ offers: [{ offer: { ...s.offer, id: s.receiptId }, optionId: s.optionId }], intent, now }).basis.billing;
      if (b !== null) m.set(b, (m.get(b) ?? 0) + 1);
    } catch (e) { if (!(e instanceof EngineInputError)) throw e; }
  }
  return m;
}

/**
 * Compare the selected saved offers under `intent` as if each started at `now`. Each offer is keyed
 * by its record id (two records of the same page are two entries, never merged or dropped).
 */
export function compareSaved(selected: readonly SavedOffer[], intent: Intent, now: Instant, order: readonly CompareCriterion[], billing: BillingChoice = 'auto', sameEntitlement = false): SavedComparison {
  if (selected.length < 2) return { ok: false, reason: 'too_few' };
  if (selected.length > MAX_COMPARE_OFFERS) return { ok: false, reason: 'too_many' };
  if (Date.parse(intent.horizonEnd) <= Date.parse(now)) return { ok: false, reason: 'period_ended' };
  const labels = new Map<string, string>();
  const offers = selected.map((s) => {
    labels.set(`${s.receiptId}/${s.optionId}`, s.label);
    return { offer: { ...s.offer, id: s.receiptId }, optionId: s.optionId };
  });
  try {
    let pin: string | null = null, billingNote: string | null = null;
    if (billing === 'auto') {
      const counts = billingCounts(selected, intent, now);
      const top = Math.max(0, ...counts.values());
      const leaders = [...counts.keys()].filter((b) => counts.get(b) === top).sort();
      if (leaders.length === 1) pin = leaders[0] ?? null;
      else if (leaders.length > 1) billingNote = `The selected offers are split evenly between billing structures (${leaders.join('; ')}), so none is ranked. Choose one under “Billing structure to compare”.`;
    } else if (billing !== 'all') pin = billing.pin;
    const criteria = { order, sameEntitlement, ...(pin !== null ? { basis: { billing: pin } } : {}) };
    return { ok: true, result: compareOffers({ offers, intent, now, criteria }), labels, now, billing, billingNote };
  } catch (e) {
    if (e instanceof EngineInputError) return { ok: false, reason: 'invalid' };
    throw e;
  }
}

export const REASON_TEXT: Readonly<Record<NotComparableCode, string>> = {
  invalid_input: 'The saved offer could not be read as valid terms',
  stale: 'The saved offer is outside the time it was seen to be valid',
  unavailable: 'No modeled result is available',
  currency_differs: 'Different currency',
  amount_unknown: 'An amount is not known',
  quantity_unknown: 'Quantity not known',
  unsupported_terms: 'Terms Square Deal does not model',
  total_unknown: 'Highest possible total not known',
  coverage_incomplete: 'The total rests on terms the page did not state',
  quantity_differs: 'Different quantity',
  billing_differs: 'Different billing structure',
  region_differs: 'Different region',
  region_unknown: 'Region not stated',
  entitlement_unconfirmed: 'May not give you the same thing',
  assumptions_differ: 'Figures rest on different assumptions',
};
const FIELD_TEXT: Readonly<Record<string, string>> = {
  dueNow: 'the price due today', extraFees: 'shipping or tax', fixedCharges: 'the payments scheduled after the first',
  recurring: 'the price that repeats', minimumTermPeriods: 'how long you must stay', exitFee: 'the fee for leaving early',
  quantity: 'how many you get', optional: 'whether an add-on can be removed', amount: 'the add-on price',
};
/** Plain words for an engine field id; never shows the raw id. */
export const fieldText = (f: string): string => FIELD_TEXT[f.split('.').pop() ?? ''] ?? 'another term';
const FAIL_TEXT: Readonly<Record<Extract<SavedComparison, { ok: false }>['reason'], string>> = {
  too_few: 'Select at least two saved offers to compare.',
  too_many: `Select at most ${MAX_COMPARE_OFFERS} saved offers.`,
  period_ended: 'The period in the chosen requirements has already ended. Choose requirements from another record, or check the page again.',
  invalid: 'These saved offers could not be compared.',
};

export const UNUSABLE_TEXT: Readonly<Record<UnusableReason, string>> = {
  not_saved: 'it was saved without the page details needed to compare',
  too_large: 'the page details were too large to keep with the record, so they were not saved',
  mismatch: 'the saved page details do not match the record’s own saved terms, so they are not used',
};

// ── View ──────────────────────────────────────────────────────────────────────────────────────

function Quotes({ refs }: { refs: readonly EvidenceRef[] }): ReactNode {
  const qs = [...new Set(refs.map((r) => r.quote.trim()).filter((q) => q.length > 0))].slice(0, 3);
  if (qs.length === 0) return null;
  return <span className="sd-muted"> — the page said: {qs.map((q, i) => <span key={q}>{i > 0 ? '; ' : ''}<q>{q}</q></span>)}</span>;
}

function Ranked({ r, label }: { r: RankedOffer; label: string }): ReactNode {
  const changes = r.changes === null
    ? (r.noPlanReason === 'search_incomplete' ? 'not settled (the plan search was cut short)' : 'no way found to meet your requirements in the model')
    : r.changes === 0 ? 'none' : `${r.changes}${r.searchComplete ? '' : ' at most (the plan search was cut short)'}`;
  const plan = r.planBasis === 'as_selected'
    ? 'Figures are for the plan as selected on the page.'
    : r.plan.cancelRequestAt === null ? 'Figures are for the plan as selected on the page; it meets your requirements in the model.'
      : <>Figures assume a cancellation request at <TimeText at={r.plan.cancelRequestAt} />; that meets your requirements in the model.</>;
  return (
    <li className="sd-compare__ranked" data-entry={r.entryId}>
      <p><strong>{r.tiedWithPrevious ? `Tied at position ${r.rank}` : `Position ${r.rank}`}</strong> — {label}</p>
      <dl className="sd-ledger__facts">
        <dt>Highest possible total in the period, by the saved terms</dt><dd>{formatMoney(r.worstTotal.value)}<Quotes refs={r.worstTotal.refs} /></dd>
        <dt>Due at the start</dt><dd>{r.dueNow.value === null ? 'none listed' : formatMoney(r.dueNow.value)}</dd>
        <dt>Billing</dt><dd>{r.billing.value}</dd>
        <dt>Changes needed to meet your requirements</dt><dd>{changes}</dd>
      </dl>
      <p className="sd-muted">{plan}</p>
    </li>
  );
}

export function ComparisonResultView({ c }: { c: Extract<SavedComparison, { ok: true }> }): ReactNode {
  const { result, labels } = c;
  const b = result.basis;
  const name = (id: string): string => labels.get(id) ?? 'a saved offer';
  return (
    <div className="sd-compare__result">
      <p className="sd-muted">
        Compared in {b.currency} only (nothing is converted), as if each started at <TimeText at={b.purchaseAt} />, for charges up to <TimeText at={b.horizonEnd} />.
        {b.region === 'not_stated' ? ' None of the offers compared together states a region, so region was not checked.' : b.region !== null ? ` Region: ${b.region}.` : ''}
        {b.billing !== null ? ` Only offers billed as “${b.billing}” are ranked.`
          : result.notComparable.some((x) => x.reasons.some((r) => r.code === 'billing_differs')) ? ' The selected offers bill differently, so none is ranked.' : null}
      </p>
      {c.billingNote ? <p>{c.billingNote}</p> : null}
      <h4 className="sd-receipt__h">Comparable</h4>
      {result.ranked.length === 0 ? <p>None of the selected offers share one basis that can be compared, so nothing is ranked.</p> : (
        <ol className="sd-list" aria-label="Comparable saved offers, in order">
          {result.ranked.map((r) => <Ranked key={r.entryId} r={r} label={name(r.entryId)} />)}
        </ol>
      )}
      {result.ranked.length === 1 ? <p className="sd-muted">Only one offer is comparable; there is nothing to rank it against.</p> : null}
      <h4 className="sd-receipt__h">Not comparable</h4>
      {result.notComparable.length === 0 ? <p className="sd-muted">Every selected offer is in the comparable group.</p> : (
        <ul className="sd-list" aria-label="Saved offers that are not comparable">
          {result.notComparable.map((x) => (
            <li key={x.entryId} className="sd-compare__not" data-entry={x.entryId}>
              <p><strong>{name(x.entryId)}</strong> (not ranked)</p>
              <ul className="sd-list">
                {x.reasons.map((r) => (
                  <li key={r.code} data-reason={r.code}>
                    {REASON_TEXT[r.code]}: {r.detail}
                    {r.code !== 'invalid_input' && r.code !== 'unsupported_terms' && r.fields.length > 0 ? <> ({[...new Set(r.fields.map(fieldText))].join(', ')})</> : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <details className="sd-details">
        <summary>How this comparison works</summary>
        <ul className="sd-list">{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
      </details>
    </div>
  );
}

export type ComparePanelProps = {
  records: RecordStore;
  clock: () => Instant;
  /** Changes whenever the store changed (saved, reported, deleted, refreshed): re-read. */
  reloadKey: string;
};

export function ComparePanel({ records, clock, reloadKey }: ComparePanelProps): ReactNode {
  const id = useId();
  const [saved, setSaved] = useState<SavedOffers | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [intentFrom, setIntentFrom] = useState<string>('');
  const [orderId, setOrderId] = useState<string>(ORDERS[0]?.id ?? '');
  /** 'auto', 'all' or 'pin:<structure>'. */
  const [billingKey, setBillingKey] = useState<string>('auto');
  const [outcome, setOutcome] = useState<SavedComparison | null>(null);
  /** F45: the user's own statement that the selected offers give them the same thing (never inferred). */
  const [sameThing, setSameThing] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    (async () => {
      const loaded: LoadedReceipt[] = [];
      for (const rid of await records.listReceiptIds()) {
        try { loaded.push(await records.loadReceipt(rid)); } catch { /* unreadable: listed by My subscriptions */ }
      }
      return savedOffers(loaded);
    })().then((s) => {
      if (!live) return;
      setSaved(s);
      const ids = new Set(s.usable.map((x) => x.receiptId));
      setSelected((cur) => new Set([...cur].filter((x) => ids.has(x))));
      setIntentFrom((cur) => (ids.has(cur) ? cur : ''));
      setOutcome(null); // the saved data changed: an earlier result may no longer hold
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [records, reloadKey]);

  const chosen = useMemo(() => (saved?.usable ?? []).filter((s) => selected.has(s.receiptId)), [saved, selected]);
  const intentRecord = chosen.find((s) => s.receiptId === intentFrom) ?? chosen[0];
  // Billing structures among the selected offers (as of the time of rendering; the comparison itself reads the clock on click).
  const [listedAt] = useState<Instant>(() => clock());
  const billings = useMemo(() => (intentRecord && Date.parse(intentRecord.intent.horizonEnd) > Date.parse(listedAt)
    ? [...billingCounts(chosen, intentRecord.intent, listedAt).keys()].sort() : []), [chosen, intentRecord, listedAt]);

  // The billing choice actually used: a pin whose structure is no longer among the selected offers
  // falls back to 'auto', and the selector shows exactly this value (never a hidden pin).
  const effectiveBillingKey = billingKey === 'auto' || billingKey === 'all' || billings.includes(billingKey.slice(4)) ? billingKey : 'auto';

  const toggle = (rid: string): void => {
    setOutcome(null);
    setSelected((cur) => { const n = new Set(cur); if (n.has(rid)) n.delete(rid); else n.add(rid); return n; });
    setSameThing(false); // a confirmation covers only the selection it was given for
  };
  const run = (): void => {
    if (!intentRecord) { setOutcome({ ok: false, reason: 'too_few' }); return; }
    const order = ORDERS.find((o) => o.id === orderId)?.order ?? ['worst_total', 'changes'];
    const billing: BillingChoice = effectiveBillingKey === 'auto' || effectiveBillingKey === 'all' ? effectiveBillingKey : { pin: effectiveBillingKey.slice(4) };
    setOutcome(compareSaved(chosen, intentRecord.intent, clock(), order, billing, sameThing));
  };

  const title = <h3 className="sd-receipt__h" id={`${id}-h`}>Compare saved offers</h3>;
  if (failed) return <section className="sd-compare" aria-labelledby={`${id}-h`}>{title}<p role="status">Your saved records could not be read.</p></section>;
  if (!saved) return <section className="sd-compare" aria-labelledby={`${id}-h`}>{title}<p className="sd-muted">Loading…</p></section>;

  return (
    <section className="sd-compare" aria-labelledby={`${id}-h`}>
      {title}
      <p className="sd-muted">Compares offers you saved {records.persistence === 'ephemeral' ? 'in this panel (kept only until it closes)' : 'on this device'}, as they were when you saved them; the pages may have changed since. Nothing is fetched or sent, and no price is filled in. This is an ordering of modeled figures, not advice.</p>
      {saved.usable.length < 2 ? <p className="sd-muted">Save at least two offers to compare them.</p> : (
        <>
          <fieldset className="sd-fieldset">
            <legend>Saved offers to compare (at most {MAX_COMPARE_OFFERS})</legend>
            {saved.usable.map((s) => (
              <div key={s.receiptId} className="sd-field sd-field--inline">
                <input id={`${id}-o-${s.receiptId}`} type="checkbox" checked={selected.has(s.receiptId)}
                  disabled={!selected.has(s.receiptId) && selected.size >= MAX_COMPARE_OFFERS} onChange={() => toggle(s.receiptId)} />
                <label htmlFor={`${id}-o-${s.receiptId}`}>{s.label}, saved <TimeText at={s.savedAt} /></label>
              </div>
            ))}
          </fieldset>
          {chosen.length > 0 ? (
            <div className="sd-field">
              <label htmlFor={`${id}-intent`}>Compare under the requirements you confirmed for</label>
              <select id={`${id}-intent`} value={intentRecord?.receiptId ?? ''} onChange={(e) => { setOutcome(null); setIntentFrom(e.currentTarget.value); }}>
                {chosen.map((s) => <option key={s.receiptId} value={s.receiptId}>{s.label}</option>)}
              </select>
            </div>
          ) : null}
          <div className="sd-field">
            <label htmlFor={`${id}-order`}>Order by</label>
            <select id={`${id}-order`} value={orderId} onChange={(e) => { setOutcome(null); setOrderId(e.currentTarget.value); }}>
              {ORDERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div className="sd-field">
            <label htmlFor={`${id}-billing`}>Billing structure to compare</label>
            <select id={`${id}-billing`} value={effectiveBillingKey}
              onChange={(e) => { setOutcome(null); setBillingKey(e.currentTarget.value); }}>
              <option value="auto">The one most selected offers share</option>
              <option value="all">Only if all selected offers agree</option>
              {billings.map((b) => <option key={b} value={`pin:${b}`}>{b}</option>)}
            </select>
          </div>
          <div className="sd-field sd-field--inline">
            <input id={`${id}-same`} type="checkbox" checked={sameThing} onChange={(e) => { setOutcome(null); setSameThing(e.currentTarget.checked); }} />
            <label htmlFor={`${id}-same`}>I checked: the selected offers give me the same thing (same plan features and included extras)</label>
          </div>
          <p className="sd-muted">Square Deal can’t tell from the pages whether different merchants’ plans include the same things. Offers from different merchants, plans or add-ons are ranked together only if you tick this.</p>
          <button type="button" className="sd-button" onClick={run}>Compare selected</button>
        </>
      )}
      {saved.unusable.length > 0 ? (
        <>
          <p className="sd-muted">Not comparable:</p>
          <ul className="sd-list" aria-label="Saved records that cannot be compared">
            {saved.unusable.map((u) => <li key={u.receiptId} data-unusable={u.reason}>{u.label}: {UNUSABLE_TEXT[u.reason]}</li>)}
          </ul>
        </>
      ) : null}
      <div role="status" aria-live="polite">
        {outcome === null ? null : outcome.ok ? <ComparisonResultView c={outcome} /> : <p>{FAIL_TEXT[outcome.reason]}</p>}
      </div>
    </section>
  );
}
