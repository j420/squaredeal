import { useEffect, useId, useMemo, useReducer, useRef, useState, type ReactElement } from 'react';
import { HOUR_MS, DAY_MS, formatLocal, formatUtc, inRange, parseClock, toInputValue } from './clock';
import { formatUsd, sumCents } from './money';
import { MUTATIONS, SCENARIOS, fill, scenarioById, tokens, type Clause, type PageModel } from './scenarios';
import { FREE_EDIT_MAX, initialState, parseHash, reducer, toHash, type Action, type StoreState } from './state';

function boot(): { state: StoreState; problems: string[] } {
  const p = parseHash(window.location.hash, Date.now());
  return { state: initialState(p.scenarioId, p.clockMs, p.mutationId), problems: p.problems };
}

export function App({ onOpenAccount }: { onOpenAccount?: (clockMs: number) => void } = {}): ReactElement {
  const [booted] = useState(boot);
  const [st, dispatch] = useReducer(reducer, booted.state);
  const [linkProblems, setLinkProblems] = useState<string[]>(booted.problems);

  // Keep the URL fragment in sync (shareable, never sent to any server).
  useEffect(() => {
    const h = toHash(st);
    if (window.location.hash !== h) window.history.replaceState(null, '', h);
  }, [st]);
  useEffect(() => {
    const onHash = (): void => {
      const parsed = parseHash(window.location.hash, Date.now());
      setLinkProblems(parsed.problems);
      dispatch({ type: 'hash', parsed });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const scenario = scenarioById(st.scenarioId) ?? SCENARIOS[0];
  if (!scenario) throw new Error('no scenarios');
  const page = useMemo(() => scenario.build(st.mutationId, st.planId), [scenario, st.mutationId, st.planId]);
  const tk = useMemo(() => tokens(st.clockMs), [st.clockMs]);
  const clauseText = (c: Clause): string => (st.freeEdit?.clauseId === c.id ? st.freeEdit.text : fill(c.text, tk));

  return (
    <>
      <header>
        <p className="banner" role="note">
          <strong>Fictional demo store — no real payments, no real accounts.</strong>{' '}
          Every company, product and price on this page is made up for testing Square Deal.
        </p>
      </header>
      <div className="layout">
        <Checkout page={page} st={st} dispatch={dispatch} tk={tk} clauseText={clauseText} />
        <DemoControls page={page} st={st} dispatch={dispatch} clauseText={clauseText}
          linkProblems={linkProblems} clearProblems={() => setLinkProblems([])} onOpenAccount={onOpenAccount} />
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------ checkout

interface CheckoutProps {
  page: PageModel; st: StoreState; dispatch: (a: Action) => void;
  tk: Readonly<Record<string, string>>; clauseText: (c: Clause) => string;
}

function Checkout({ page, st, dispatch, tk, clauseText }: CheckoutProps): ReactElement {
  const [termsOpen, setTermsOpen] = useState(false);
  const termsHeading = useRef<HTMLHeadingElement>(null);
  const focusTerms = useRef(false);
  useEffect(() => { if (termsOpen && focusTerms.current) { termsHeading.current?.focus(); focusTerms.current = false; } }, [termsOpen]);
  useEffect(() => { setTermsOpen(false); }, [st.scenarioId]);

  const plan = page.plans.find((p) => p.id === st.planId) ?? page.plans[0];
  if (!plan) throw new Error('scenario without plans');
  const clauseById = new Map(page.clauses.map((c) => [c.id, c]));
  const total = sumCents([plan.todayCents, st.addOnChecked ? page.addOn.cents : 0n, page.fee?.cents ?? 0n]);
  const addOnDesc = useId();
  // Supported fictional control for Square Deal's "Untick add-on (preview)" (F32). The extension
  // changes this box the way assistive tools do — it sets `checked` and fires input + change, never
  // a click — but React only maps clicks to onChange for checkboxes, so native change events are
  // mirrored into state too. A real click fires both paths with the same value (idempotent).
  const addOnRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = addOnRef.current;
    if (!el) return undefined;
    const onNativeChange = (): void => dispatch({ type: 'addOn', checked: el.checked });
    el.addEventListener('change', onNativeChange);
    return () => el.removeEventListener('change', onNativeChange);
  }, [dispatch]);

  return (
    <main className="checkout" id="checkout">
      <header className="merchant">
        <p className="merchant-name">{page.merchant}</p>
        <p className="merchant-step">Secure checkout (demo)</p>
      </header>
      <h1>{page.productTitle}</h1>
      <p className="tagline">{page.tagline}</p>
      <p className="order-date" data-testid="order-date">Order date: {formatUtc(st.clockMs)}</p>

      <section aria-labelledby="plans-h" className="card">
        <h2 id="plans-h">Choose your plan</h2>
        {/* ADR-0010 v3: the radio group is named by the visible heading, not by a visually-hidden legend
            (possibly-hidden text with words makes every fact on the page unknown). */}
        <fieldset className="plans" aria-labelledby="plans-h">
          {page.plans.map((p) => (
            <div className="plan" key={p.id}>
              <input type="radio" id={`plan-${p.id}`} name="plan" value={p.id} checked={p.id === plan.id}
                onChange={() => dispatch({ type: 'plan', id: p.id })} />
              <label htmlFor={`plan-${p.id}`}>
                <span className="plan-name">{p.name}</span>
                <span className="plan-price">{p.priceLine}</span>
              </label>
            </div>
          ))}
        </fieldset>
      </section>

      <section aria-labelledby="addon-h" className="card">
        <h2 id="addon-h">Extras</h2>
        <div className="addon">
          <input type="checkbox" id="addon" ref={addOnRef} checked={st.addOnChecked} aria-describedby={addOnDesc}
            onChange={(e) => dispatch({ type: 'addOn', checked: e.currentTarget.checked })} />
          <label htmlFor="addon">Add {page.addOn.name} — {formatUsd(page.addOn.cents)}{page.addOn.cadence}</label>
          <p id={addOnDesc} className="hint">{page.addOn.description}</p>
        </div>
      </section>

      <section aria-labelledby="pay-h" className="card">
        <h2 id="pay-h">Payment details (demo only — disabled)</h2>
        <p className="hint">This fictional store never collects card or account details. These fields cannot be used.</p>
        <div className="pay-grid">
          <div><label htmlFor="demo-card">Card number (demo only)</label><input id="demo-card" type="text" disabled autoComplete="off" /></div>
          <div><label htmlFor="demo-exp">Expiry (demo only)</label><input id="demo-exp" type="text" disabled autoComplete="off" /></div>
          <div><label htmlFor="demo-email">Email (demo only)</label><input id="demo-email" type="text" disabled autoComplete="off" /></div>
        </div>
      </section>

      <section aria-labelledby="summary-h" className="card summary">
        <h2 id="summary-h">Order summary</h2>
        <dl className="lines">
          <div><dt>{plan.name}</dt><dd>{formatUsd(plan.todayCents)} today</dd></div>
          {st.addOnChecked && <div><dt>{page.addOn.name}</dt><dd>{formatUsd(page.addOn.cents)} today</dd></div>}
          {page.fee && <div><dt>{page.fee.label}</dt><dd>{formatUsd(page.fee.cents)}</dd></div>}
          {page.infoLines.map((l) => <div key={l.label}><dt>{fill(l.label, tk)}</dt><dd>{fill(l.value, tk)}</dd></div>)}
        </dl>
        <p className="total" aria-live="polite" aria-atomic="true" data-testid="total">
          <span>Due today</span> <strong>{formatUsd(total)}</strong>
        </p>
        <dl className="lines after">
          {page.planSummary.map((l) => <div key={l.label}><dt>{fill(l.label, tk)}</dt><dd>{fill(l.value, tk)}</dd></div>)}
        </dl>
        {page.extraNode && <p className="visually-clipped">{page.extraNode}</p>}
        <p className="fine-print" data-testid="fine-print">
          {page.finePrint.map((id, i) => {
            const c = clauseById.get(id);
            return c ? <span key={id} data-clause={id}>{i > 0 ? ' ' : ''}{clauseText(c)}</span> : null;
          })}
        </p>
        <button type="button" className="link-button" aria-expanded={termsOpen} aria-controls="terms"
          onClick={() => { focusTerms.current = !termsOpen; setTermsOpen(!termsOpen); }}>
          {termsOpen ? 'Hide the subscription terms' : 'Read the subscription terms'}
        </button>
        <button type="button" className="buy" onClick={() => dispatch({ type: 'order' })}>{page.buyLabel}</button>
        <p className="order-status" role="status" data-testid="order-status">
          {st.orderAttempted ? 'Demo: no order is placed. This fictional store takes no payments.' : ''}
        </p>
      </section>

      <section id="terms" aria-labelledby="terms-h" className="card terms" hidden={!termsOpen}>
        <h2 id="terms-h" tabIndex={-1} ref={termsHeading}>Subscription terms</h2>
        {page.terms.map((s) => (
          <div key={s.heading}>
            <h3>{s.heading}</h3>
            {s.clauseIds.map((id) => { const c = clauseById.get(id); return c ? <p key={id} data-clause={id}>{clauseText(c)}</p> : null; })}
            {s.notes.map((n) => <p key={n}>{n}</p>)}
          </div>
        ))}
      </section>

      {page.faq && (
        <section aria-labelledby="faq-h" className="card faq">
          <h2 id="faq-h">{page.faq.heading}</h2>
          <dl>
            {page.faq.items.map((f) => <div key={f.q}><dt>{f.q}</dt><dd>{f.a}</dd></div>)}
          </dl>
        </section>
      )}
    </main>
  );
}

// ------------------------------------------------------------------------------------ demo controls

interface ControlsProps {
  page: PageModel; st: StoreState; dispatch: (a: Action) => void; clauseText: (c: Clause) => string;
  linkProblems: string[]; clearProblems: () => void; onOpenAccount: ((clockMs: number) => void) | undefined;
}

function DemoControls({ page, st, dispatch, clauseText, linkProblems, clearProblems, onOpenAccount }: ControlsProps): ReactElement {
  const scenario = scenarioById(st.scenarioId);
  return (
    <aside className="controls" aria-labelledby="controls-h" data-sd-demo-controls="">
      <h2 id="controls-h">Demo controls</h2>
      <p className="hint">These controls change this fictional page only. Nothing is sent anywhere.</p>
      {linkProblems.length > 0 && (
        <p className="notice" role="status">
          This link had an unknown {linkProblems.join(', ')} value, so the default was used.{' '}
          <button type="button" className="link-button" onClick={clearProblems}>Dismiss</button>
        </p>
      )}

      <div className="control">
        <label htmlFor="scenario">Checkout scenario</label>
        <select id="scenario" value={st.scenarioId} onChange={(e) => dispatch({ type: 'scenario', id: e.currentTarget.value })}>
          {SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </div>

      <DemoClock clockMs={st.clockMs} dispatch={dispatch} />

      <MutationLab page={page} st={st} dispatch={dispatch} clauseText={clauseText}
        available={scenario?.mutations ?? ['none']} />

      <div className="control">
        <button type="button" className="reset" onClick={() => dispatch({ type: 'reset', nowMs: Date.now() })}>
          Reset this scenario and the demo clock
        </button>
      </div>
      <p className="hint">Reset sets the demo clock to your current time (rounded down to the minute), the original page and no edits.</p>
      {onOpenAccount && (
        <div className="control">
          <button type="button" onClick={() => onOpenAccount(st.clockMs)}>Open the fictional account page (cancellation flow)</button>
        </div>
      )}
    </aside>
  );
}

export function DemoClock({ clockMs, dispatch }: { clockMs: number; dispatch: (a: Action) => void }): ReactElement {
  const [draft, setDraft] = useState(toInputValue(clockMs));
  const [error, setError] = useState('');
  useEffect(() => { setDraft(toInputValue(clockMs)); setError(''); }, [clockMs]);
  const step = (delta: number): void => {
    const next = clockMs + delta;
    if (inRange(next)) dispatch({ type: 'clock', ms: next }); else setError('The demo clock supports years 2000 to 2099.');
  };
  const commit = (value: string): void => {
    setDraft(value);
    const ms = parseClock(value);
    if (ms === null) { setError('Enter a valid date and time between the years 2000 and 2099 (UTC).'); return; }
    setError('');
    dispatch({ type: 'clock', ms });
  };
  return (
    <fieldset className="control clock">
      <legend>Demo clock (UTC)</legend>
      <p className="hint">Starts at your current time. Move it to simulate a later date; the checkout dates follow it.</p>
      <p className="clock-now" aria-live="polite" data-testid="clock-now">
        <span data-testid="clock-utc">{formatUtc(clockMs)}</span>{' '}
        <span className="local" data-testid="clock-local">(your local time: {formatLocal(clockMs)})</span>
      </p>
      <label htmlFor="clock-input">Set the demo clock (UTC)</label>
      <input id="clock-input" type="datetime-local" step={60} value={draft} aria-describedby="clock-input-utc clock-error"
        onChange={(e) => commit(e.currentTarget.value)} />
      {/* The browser draws the box in its own date format; say plainly which UTC value it holds. */}
      <p id="clock-input-utc" className="hint clock-entry-utc" data-testid="clock-input-utc">
        The box holds <strong>{draft ? `${draft.replace('T', ' ')} UTC` : 'no time'}</strong> (year-month-day, 24-hour). Your browser may show it in its own format, but it is always read as UTC.
      </p>
      <p id="clock-error" className="error" role="alert">{error}</p>
      <div className="steps">
        <button type="button" onClick={() => step(-DAY_MS)}>− 1 day</button>
        <button type="button" onClick={() => step(DAY_MS)}>+ 1 day</button>
        <button type="button" onClick={() => step(-HOUR_MS)}>− 1 hour</button>
        <button type="button" onClick={() => step(HOUR_MS)}>+ 1 hour</button>
      </div>
    </fieldset>
  );
}

interface LabProps {
  page: PageModel; st: StoreState; dispatch: (a: Action) => void; clauseText: (c: Clause) => string;
  available: readonly string[];
}

function MutationLab({ page, st, dispatch, clauseText, available }: LabProps): ReactElement {
  const firstClause = page.clauses[0]?.id ?? '';
  const [clauseId, setClauseId] = useState(firstClause);
  useEffect(() => { setClauseId(firstClause); }, [st.scenarioId, firstClause]);
  const clause = page.clauses.find((c) => c.id === clauseId) ?? page.clauses[0];
  const shown = clause ? clauseText(clause) : '';
  const [draft, setDraft] = useState(shown);
  const [dirty, setDirty] = useState(false);
  // Re-seed the textarea from the page when the clause, scenario or preset changes, or when the
  // page text changes (e.g. clock moved) and the user has no unapplied typing in it.
  useEffect(() => { setDraft(shown); setDirty(false); }, [clause?.id, st.scenarioId, st.mutationId]);
  useEffect(() => { if (!dirty) setDraft(shown); }, [shown, dirty]);
  const edited = st.freeEdit ? page.clauses.find((c) => c.id === st.freeEdit?.clauseId) : undefined;

  return (
    <section className="control lab" aria-labelledby="lab-h">
      <h3 id="lab-h">Mutation lab: edit the terms</h3>
      <p className="note">Edits stay on this page. The Square Deal extension re-reads the page on your device.</p>
      <fieldset>
        <legend>Preset edit</legend>
        {MUTATIONS.map((m) => {
          const ok = available.includes(m.id);
          return (
            <div className="radio" key={m.id}>
              <input type="radio" id={`mut-${m.id}`} name="mutation" value={m.id} disabled={!ok}
                checked={st.mutationId === m.id} onChange={() => dispatch({ type: 'mutation', id: m.id })} />
              <label htmlFor={`mut-${m.id}`}>{m.label}{ok ? '' : ' (not available for this scenario)'}</label>
            </div>
          );
        })}
      </fieldset>

      <fieldset>
        <legend>Free edit of one clause</legend>
        <label htmlFor="edit-clause">Clause to edit</label>
        <select id="edit-clause" value={clause?.id ?? ''} onChange={(e) => setClauseId(e.currentTarget.value)}>
          {page.clauses.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <label htmlFor="edit-text">New clause text (shown as plain text)</label>
        <textarea id="edit-text" rows={5} maxLength={FREE_EDIT_MAX} value={draft}
          onChange={(e) => { setDraft(e.currentTarget.value); setDirty(true); }} />
        <div className="steps">
          <button type="button" disabled={!clause}
            onClick={() => { if (clause) { dispatch({ type: 'freeEdit', edit: { clauseId: clause.id, text: draft } }); setDirty(false); } }}>
            Apply edit to the page
          </button>
          <button type="button" disabled={!st.freeEdit} onClick={() => { dispatch({ type: 'freeEdit', edit: null }); setDirty(false); }}>
            Undo free edit
          </button>
        </div>
        <p className="hint" role="status" data-testid="free-edit-status">
          {edited ? `Free edit applied to: ${edited.label}.` : 'No free edit applied.'}
        </p>
      </fieldset>
    </section>
  );
}
