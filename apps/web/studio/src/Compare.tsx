/**
 * F45 Compare view (public studio). Compares only the fixed, fictional synthetic checkout offers
 * already in demo.ts, under one of their synthetic intents, with the deterministic engine running
 * in this page. No cloud call, no fetching, no free-text input, no private data. Every figure links
 * to the evidence quote it rests on; offers that cannot be compared are listed separately.
 */
import { useMemo, useState } from 'react';
import { formatInstantUTC, formatMoney, type EvidenceRef, type Instant, type Intent } from '@sd/domain';
import {
  compareOffers, type CompareCriterion, type CompareOfferInput, type ComparisonResult, type NotComparableCode, type RankedOffer,
} from '@sd/engine';
import { DEMO_CASES } from './demo.js';
import { toInstant } from './logic.js';

type Props = { clock: () => number };

const ORDERS: { id: string; label: string; order: CompareCriterion[] }[] = [
  { id: 'total-first', label: 'Worst-case total, then changes needed', order: ['worst_total', 'changes'] },
  { id: 'changes-first', label: 'Changes needed, then worst-case total', order: ['changes', 'worst_total'] },
];

const REASON_TEXT: Record<NotComparableCode, string> = {
  invalid_input: 'The offer could not be read as valid terms',
  stale: 'The offer is outside the time it was observed to be valid',
  unavailable: 'No modeled result is available',
  currency_differs: 'Different currency',
  amount_unknown: 'An amount is not known',
  quantity_unknown: 'Quantity not known',
  unsupported_terms: 'Terms outside the model',
  total_unknown: 'Worst-case total not known',
  coverage_incomplete: 'Total rests on terms that are not evidenced',
  quantity_differs: 'Different quantity',
  billing_differs: 'Different billing structure',
  region_differs: 'Different region',
  region_unknown: 'Region not stated',
  entitlement_unconfirmed: 'May not give you the same thing',
  assumptions_differ: 'Figures rest on different assumptions',
};

/** Plain words for the terms an offer leaves unknown (never the engine's field ids). */
const FIELD_TEXT: Record<string, string> = {
  dueNow: 'the price due today', extraFees: 'shipping or tax', fixedCharges: 'the payments scheduled after the first',
  recurring: 'the price that repeats', minimumTermPeriods: 'how long you must stay', exitFee: 'the fee for leaving early',
  quantity: 'how many you get', optional: 'whether an add-on can be removed', amount: 'the add-on price',
};
const fieldText = (f: string): string => FIELD_TEXT[f.split('.').pop() ?? ''] ?? 'another term';

/** Display name of a fictional demo merchant ("fictional-fitness-plus" → "Fictional Fitness Plus"); the slug itself is never shown. */
export function merchantName(key: string): string {
  return key.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
/** The studio has no checkout page: the engine's "as selected on the page" reads "as offered" here (meaning unchanged). */
export const studioWording = (s: string): string => s.replace(/the plan as selected on the page/g, 'the plan as offered, with no changes');
const who = (merchantKey: string, optionLabel: string): string => `${merchantName(merchantKey)} — ${optionLabel}`;

type Entry = { key: string; label: string; input: CompareOfferInput };
type IntentChoice = { key: string; label: string; intent: Intent };

function useSynthetic(now: Instant): { entries: Entry[]; intents: IntentChoice[] } {
  return useMemo(() => ({
    entries: DEMO_CASES.flatMap((c) => {
      const offer = c.offer(now);
      return offer.options.map((o) => ({ key: `${offer.id}/${o.id}`, label: who(c.merchantKey, o.label), input: { offer, optionId: o.id } }));
    }),
    intents: DEMO_CASES.flatMap((c) => c.intents.map((i, n) => ({ key: `${c.docId}#${n}`, label: i.label, intent: i.intent(now) }))),
  }), [now]);
}

/** A figure that links to its evidence footnote. */
function Fig({ id, children }: { id: string; children: string }) {
  return <a href={`#${id}`} className="fig">{children}</a>;
}

type Note = { id: string; label: string; refs: EvidenceRef[] };
const noteId = (idx: number, k: string): string => `cmp-${idx}-${k}`;

/** Evidence footnotes for one ranked offer (the same ids the figures link to). */
function notesOf(r: RankedOffer, idx: number): Note[] {
  const name = who(r.merchantKey, r.optionLabel);
  const out: Note[] = [
    { id: noteId(idx, 'total'), label: `${name}: worst-case total`, refs: r.worstTotal.refs },
    ...(r.dueNow.value === null ? [] : [{ id: noteId(idx, 'due'), label: `${name}: due now`, refs: r.dueNow.refs }]),
    { id: noteId(idx, 'qty'), label: `${name}: quantity`, refs: r.quantity.refs },
    { id: noteId(idx, 'bill'), label: `${name}: billing`, refs: r.billing.refs },
  ];
  if (r.changes !== null && r.changes > 0) out.push({ id: noteId(idx, 'chg'), label: `${name}: cancellation terms behind the change`, refs: r.changeRefs });
  return out;
}

function RankedRow({ r, idx }: { r: RankedOffer; idx: number }) {
  const q = r.quantity.value === 'not_applicable' ? 'not applicable' : String(r.quantity.value);
  const cutShort = 'The plan search was cut short by a limit';
  const plan = r.planBasis === 'as_selected'
    ? r.noPlanReason === 'search_incomplete'
      ? `As offered, with no changes. ${cutShort} before a plan meeting your intent was found; one may still exist.`
      : 'As offered, with no changes; the complete plan search found no plan meeting your intent in the model.'
    : (r.plan.cancelRequestAt === null ? 'As offered, with no changes; meets your intent in the model.' : `With a cancellation request at ${formatInstantUTC(r.plan.cancelRequestAt)}; meets your intent in the model.`)
      + (r.searchComplete ? '' : ` ${cutShort}; a plan with fewer changes may exist.`);
  const changes = r.changes === null
    ? (r.noPlanReason === 'search_incomplete' ? 'not settled (search cut short)' : 'no plan meeting your intent found')
    : r.changes === 0 ? 'none' : null;
  return (
    <li className="card" data-entry={r.entryId}>
      <p><strong>{r.tiedWithPrevious ? `Tied at position ${r.rank}` : `Position ${r.rank}`}</strong> · {who(r.merchantKey, r.optionLabel)}</p>
      <dl className="figures">
        <dt>Worst-case total in the horizon</dt><dd><Fig id={noteId(idx, 'total')}>{formatMoney(r.worstTotal.value)}</Fig></dd>
        <dt>Due now</dt><dd>{r.dueNow.value === null ? 'none listed' : <Fig id={noteId(idx, 'due')}>{formatMoney(r.dueNow.value)}</Fig>}</dd>
        <dt>Quantity</dt><dd><Fig id={noteId(idx, 'qty')}>{q}</Fig></dd>
        <dt>Billing</dt><dd><Fig id={noteId(idx, 'bill')}>{r.billing.value}</Fig></dd>
        <dt>Changes needed</dt><dd data-changes={r.noPlanReason ?? (r.searchComplete ? 'found' : 'found_search_incomplete')}>{changes ?? <><Fig id={noteId(idx, 'chg')}>{String(r.changes)}</Fig>{r.searchComplete ? null : ' (at most; search cut short)'}</>}</dd>
      </dl>
      <p className="muted">{plan}</p>
    </li>
  );
}

/** `note`: why the view's default chose no comparable group (shown when nothing is ranked). */
export function ComparisonView({ result, note }: { result: ComparisonResult; note?: string }) {
  const notes = result.ranked.flatMap((r, i) => notesOf(r, i));
  const b = result.basis;
  return (
    <>
      <section aria-labelledby="cmp-ranked-h">
        <h2 id="cmp-ranked-h">Comparable offers</h2>
        <p className="muted">
          Compared on: {b.currency} · bought {formatInstantUTC(b.purchaseAt)} · horizon to {formatInstantUTC(b.horizonEnd)} (end exclusive) ·
          quantity {b.quantity === null ? 'not settled (selected offers differ)' : b.quantity === 'not_applicable' ? 'not applicable' : String(b.quantity)} ·
          billing {b.billing ?? 'not settled (selected offers differ)'} ·
          region {b.region === 'not_stated' ? 'not stated by any offer compared together (not checked)' : b.region ?? 'not settled (selected offers differ)'}.
        </p>
        {result.ranked.length === 0 ? <><p>No selected offers share one comparable basis, so nothing is ranked.</p>{note ? <p className="note" data-note="tie">{note}</p> : null}</> : (
          <ol className="cards" aria-label="Comparable offers, in order">
            {result.ranked.map((r, i) => <RankedRow key={r.entryId} r={r} idx={i} />)}
          </ol>
        )}
        {result.ranked.length === 1 ? <p className="muted">Only one offer is in this group; there is nothing to rank it against.</p> : null}
      </section>
      <section aria-labelledby="cmp-nc-h">
        <h2 id="cmp-nc-h">Not comparable</h2>
        {result.notComparable.length === 0 ? <p className="muted">Every selected offer is in the comparable group.</p> : (
          <ul className="cards" aria-label="Not comparable offers">
            {result.notComparable.map((x) => (
              <li key={x.entryId} className="card rejected" data-entry={x.entryId}>
                <p><strong>{who(x.merchantKey, x.optionLabel)}</strong> (not ranked)</p>
                <ul>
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
      </section>
      {notes.length > 0 ? (
        <section aria-labelledby="cmp-ev-h">
          <h2 id="cmp-ev-h">Evidence behind each figure</h2>
          <ol className="notes">
            {notes.map((n) => (
              <li key={n.id} id={n.id}>
                {n.label}
                {n.refs.map((r, j) => <blockquote key={j}>{r.quote}</blockquote>)}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <details>
        <summary>Modeled assumptions</summary>
        <ul>{result.assumptions.map((a) => <li key={a}>{studioWording(a)}</li>)}</ul>
      </details>
    </>
  );
}

export function Compare({ clock }: Props) {
  const [now] = useState<Instant>(() => toInstant(clock()));
  const { entries, intents } = useSynthetic(now);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(entries.map((e) => e.key)));
  const [intentKey, setIntentKey] = useState<string>(() => intents[0]?.key ?? '');
  const [orderId, setOrderId] = useState<string>(ORDERS[0]?.id ?? '');
  /** 'auto' (default): the billing structure most selected offers share; '': all must agree; else a pin. */
  const [billing, setBilling] = useState<string>('auto');
  /** F45: the viewer's own statement that the selected offers give the same thing (never inferred from text). */
  const [sameThing, setSameThing] = useState(false);
  const intent = intents.find((i) => i.key === intentKey)?.intent;
  const order: CompareCriterion[] = ORDERS.find((o) => o.id === orderId)?.order ?? ['worst_total', 'changes'];
  const chosen = useMemo(() => entries.filter((e) => selected.has(e.key)), [entries, selected]);

  // Billing structures the selected, otherwise-comparable offers have (from the engine, one at a time).
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    if (!intent) return m;
    for (const e of chosen) { const b = compareOffers({ offers: [e.input], intent, now }).basis.billing; if (b !== null) m.set(b, (m.get(b) ?? 0) + 1); }
    return m;
  }, [chosen, intent, now]);
  const billings = [...counts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  // Most common structure, only when exactly one has the highest count (no arbitrary tie-break).
  const top = Math.max(0, ...counts.values());
  const leaders = billings.filter((b) => counts.get(b) === top);
  const mostCommon = leaders.length === 1 ? leaders[0] ?? '' : '';
  const pinned = billing === 'auto' ? mostCommon : billings.includes(billing) ? billing : '';
  const tieNote = billing === 'auto' && leaders.length > 1
    ? `The selected offers are split evenly between billing structures (${leaders.join('; ')}), so the default picks no group. Choose one under "Billing structure to compare".`
    : '';

  const result = useMemo(() => (intent ? compareOffers({
    offers: chosen.map((e) => e.input), intent, now,
    criteria: { order, sameEntitlement: sameThing, ...(pinned ? { basis: { billing: pinned } } : {}) },
  }) : null), [chosen, intent, now, order, pinned, sameThing]);

  const toggle = (k: string) => { setSameThing(false); setSelected((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; }); };

  return (
    <div className="studio compare">
      <header>
        <h1>Compare offers <span className="muted">— public, synthetic offers only</span></h1>
        <p className="lede">Ranked by your selected criteria under modeled assumptions. This is an ordering of modeled figures, not a merchant promise; nothing is fetched and no price is filled in.</p>
      </header>
      <main>
        <form className="controls" onSubmit={(e) => e.preventDefault()}>
          <fieldset>
            <legend>Synthetic offers to compare</legend>
            {entries.map((e) => (
              <label key={e.key} className="radio"><input type="checkbox" checked={selected.has(e.key)} onChange={() => toggle(e.key)} /> {e.label}</label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Your confirmed intent (synthetic)</legend>
            {intents.map((i) => (
              <label key={i.key} className="radio"><input type="radio" name="cmp-intent" checked={i.key === intentKey} onChange={() => setIntentKey(i.key)} /> {i.label}</label>
            ))}
          </fieldset>
          <label className="radio">Order by{' '}
            <select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
              {ORDERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="radio"><input type="checkbox" checked={sameThing} onChange={(e) => setSameThing(e.target.checked)} /> I checked: the selected offers give me the same thing (same plan features and included extras)</label>
          <p className="muted">The engine can’t tell from the pages whether different merchants’ plans include the same things, so offers from different merchants, plans or add-ons are ranked together only if you tick this.</p>
          <label className="radio">Billing structure to compare{' '}
            <select value={billing === 'auto' || billings.includes(billing) ? billing : ''} onChange={(e) => setBilling(e.target.value)}>
              <option value="auto">Most common among selected offers{mostCommon ? ` (${mostCommon})` : ' (none: tied)'}</option>
              <option value="">Only if all selected offers agree</option>
              {billings.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
        </form>
        {chosen.length === 0 ? <p>Select at least one offer.</p> : result ? <ComparisonView result={result} {...(tieNote ? { note: tieNote } : {})} /> : null}
      </main>
      <footer className="muted">Synthetic, fictional data only. Modeled outcomes are not merchant guarantees or actual charge predictions.</footer>
    </div>
  );
}
