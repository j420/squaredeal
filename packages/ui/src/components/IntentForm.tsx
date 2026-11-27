/**
 * F11 (manual) / F12: explicit requirement fields. An Intent is emitted only after a separate
 * review + confirm step and only if it passes the domain IntentSchema (explicitlyConfirmed: true).
 * Any edit after review returns to editing, so a stale review can never be confirmed.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IntentSchema, InstantSchema, parseAmountEnUS, type Instant, type Intent, type Money, type RecurrencePolicy } from '@sd/domain';
import { RECURRENCE_POLICY_COPY } from '../copy.js';
import { fmtInstantUTC, fmtMoney } from '../format.js';

type QuantityOp = 'none' | 'eq' | 'le' | 'ge';
export type IntentDraft = {
  budget: string;
  horizonEnd: string; // datetime-local value, interpreted as UTC
  accessUntil: string;
  recurrencePolicy: RecurrencePolicy;
  quantityOp: QuantityOp;
  quantityN: string;
  /** F21: '' = not stated; otherwise one of INTENT_REGIONS (chosen by the user, never inferred). */
  region: string;
};

export type IntentFormProps = {
  onConfirm: (intent: Intent) => void;
  /** Current time (second precision, UTC) used for confirmedAt; injected so the UI has no hidden clock. */
  clock: () => Instant;
  intentId?: string | undefined;
  initial?: Partial<IntentDraft> | undefined;
  /** Focus the form's heading when it appears (e.g. after "Change requirements" replaced the summary). */
  focusOnMount?: boolean | undefined;
};

const POLICIES: RecurrencePolicy[] = ['no_renewal_charge', 'no_auto_enrolment', 'recurring_ok'];

/**
 * F21: regions a public policy pack can be scoped to (the same table the pack validator accepts).
 * The user picks one or none; Square Deal never guesses it from the network, the browser or the page.
 */
export const INTENT_REGIONS: Readonly<Record<string, string>> = {
  US: 'United States', GB: 'United Kingdom', CA: 'Canada', IN: 'India', AU: 'Australia', IE: 'Ireland',
};

/** datetime-local "YYYY-MM-DDTHH:mm[:ss]" read explicitly as UTC. */
export function utcFromLocalInput(v: string): Instant | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?$/.exec(v.trim());
  if (!m) return null;
  const s = `${m[1] ?? ''}${m[2] ?? ':00'}Z`;
  return InstantSchema.safeParse(s).success ? s : null;
}

export function intentSummary(i: Intent): string[] {
  const out: string[] = [];
  out.push(i.maxTotal ? `Pay at most ${fmtMoney(i.maxTotal)} in total.` : 'No overall budget limit.');
  out.push(`${RECURRENCE_POLICY_COPY[i.recurrencePolicy].title}: ${RECURRENCE_POLICY_COPY[i.recurrencePolicy].explain}`);
  if (i.accessUntil) out.push(`Keep access until at least ${fmtInstantUTC(i.accessUntil)}.`);
  if (i.region) out.push(`Your region: ${INTENT_REGIONS[i.region] ?? i.region}. Used only on this device, to decide whether a public policy pack applies.`);
  if (i.quantity) out.push(`Quantity: ${i.quantity.op === 'eq' ? 'exactly' : i.quantity.op === 'le' ? 'at most' : 'at least'} ${i.quantity.n}.`);
  out.push(`Check charges up to ${fmtInstantUTC(i.horizonEnd)}, in ${i.currency}.`);
  return out;
}

type Built = { ok: true; intent: Omit<Intent, 'confirmedAt' | 'revision'> } | { ok: false; errors: Partial<Record<keyof IntentDraft, string>> };

function build(d: IntentDraft, id: string, now: Instant): Built {
  const errors: Partial<Record<keyof IntentDraft, string>> = {};
  let maxTotal: Money | undefined;
  if (d.budget.trim() !== '') {
    const m = parseAmountEnUS(d.budget, 'USD');
    if (m) maxTotal = m; else errors.budget = 'Enter an amount like 25.00 or $1,299.00.';
  }
  const horizonEnd = utcFromLocalInput(d.horizonEnd);
  if (!horizonEnd) errors.horizonEnd = 'Choose a date and time.';
  else if (horizonEnd <= now) errors.horizonEnd = 'Choose a time in the future.';
  let accessUntil: Instant | undefined;
  if (d.accessUntil.trim() !== '') {
    const a = utcFromLocalInput(d.accessUntil);
    if (!a) errors.accessUntil = 'Choose a date and time, or leave it empty.';
    else if (a <= now) errors.accessUntil = 'Choose a time in the future, or leave it empty.';
    else accessUntil = a;
  }
  let quantity: Intent['quantity'];
  if (d.quantityOp !== 'none') {
    const n = Number(d.quantityN);
    if (/^\d{1,5}$/.test(d.quantityN.trim()) && n <= 10000) quantity = { op: d.quantityOp, n };
    else errors.quantityN = 'Enter a whole number from 0 to 10000.';
  }
  let region: string | undefined;
  if (d.region !== '') {
    if (Object.hasOwn(INTENT_REGIONS, d.region)) region = d.region;
    else errors.region = 'Choose a region from the list, or "Not stated".';
  }
  if (Object.keys(errors).length > 0 || !horizonEnd) return { ok: false, errors };
  return {
    ok: true,
    intent: {
      id, currency: 'USD', horizonEnd, recurrencePolicy: d.recurrencePolicy, explicitlyConfirmed: true,
      ...(maxTotal ? { maxTotal } : {}), ...(accessUntil ? { accessUntil } : {}), ...(quantity ? { quantity } : {}), ...(region ? { region } : {}),
    },
  };
}

export function IntentForm({ onConfirm, clock, intentId = 'intent_manual', initial, focusOnMount }: IntentFormProps): ReactNode {
  const id = useId();
  const [d, setD] = useState<IntentDraft>({
    budget: '', horizonEnd: '', accessUntil: '', recurrencePolicy: 'no_renewal_charge', quantityOp: 'none', quantityN: '1', region: '', ...initial,
  });
  const [stage, setStage] = useState<'edit' | 'review' | 'confirmed'>('edit');
  const [errors, setErrors] = useState<Partial<Record<keyof IntentDraft, string>>>({});
  const [preview, setPreview] = useState<Omit<Intent, 'confirmedAt' | 'revision'> | null>(null);
  const [revision, setRevision] = useState(0);
  const reviewHeadingRef = useRef<HTMLParagraphElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  const prevStage = useRef(stage);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Mount only: the button that opened the form is gone, so focus lands on the form, not <body>.
  useEffect(() => { if (focusOnMount) headingRef.current?.focus(); }, []);
  // Keep keyboard and screen-reader users in place: focus follows each step of the flow.
  useEffect(() => {
    if (prevStage.current === stage) return;
    if (stage === 'review') reviewHeadingRef.current?.focus();
    else if (stage === 'confirmed') statusRef.current?.focus();
    else if (prevStage.current === 'review') reviewButtonRef.current?.focus();
    prevStage.current = stage;
  }, [stage]);

  const set = <K extends keyof IntentDraft>(k: K, v: IntentDraft[K]): void => {
    setD((x) => ({ ...x, [k]: v }));
    setStage('edit');
    setPreview(null);
  };
  const review = (): void => {
    const b = build(d, intentId, clock());
    if (!b.ok) { setErrors(b.errors); setStage('edit'); return; }
    setErrors({});
    setPreview(b.intent);
    setStage('review');
  };
  const confirm = (): void => {
    if (stage !== 'review' || !preview) return;
    // Re-validate at the moment of confirmation: time has passed since Review.
    const now = clock();
    const b = build(d, intentId, now);
    if (!b.ok) { setErrors(b.errors); setStage('edit'); return; }
    const next = revision + 1;
    const parsed = IntentSchema.safeParse({ ...b.intent, revision: `r${next}`, confirmedAt: now });
    if (!parsed.success) { setErrors({ horizonEnd: 'These requirements could not be confirmed. Please check them again.' }); setStage('edit'); return; }
    setRevision(next);
    setStage('confirmed');
    onConfirm(parsed.data);
  };
  const err = (k: keyof IntentDraft): ReactNode => (errors[k] ? <p id={`${id}-${k}-err`} className="sd-error" role="alert">{errors[k]}</p> : null);
  const describedBy = (k: keyof IntentDraft, hint?: string): string | undefined => [errors[k] ? `${id}-${k}-err` : null, hint ?? null].filter(Boolean).join(' ') || undefined;

  return (
    <section className="sd-card sd-intent" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`} ref={headingRef} tabIndex={focusOnMount ? -1 : undefined}>What you want</h3>
      <p className="sd-muted">Only what you enter here is checked. Nothing is saved in this version.</p>
      <div className="sd-field">
        <label htmlFor={`${id}-budget`}>Most you want to pay in total (US dollars, optional)</label>
        <input id={`${id}-budget`} type="text" inputMode="decimal" autoComplete="off" value={d.budget} placeholder="25.00"
          aria-invalid={errors.budget !== undefined} aria-describedby={describedBy('budget')} onChange={(e) => set('budget', e.currentTarget.value)} />
        {err('budget')}
      </div>
      <p className="sd-muted" id={`${id}-cur`}>Currency: US dollars (USD). Other currencies aren&rsquo;t supported yet.</p>
      <div className="sd-field">
        <label htmlFor={`${id}-horizon`}>Check charges up to (UTC)</label>
        <input id={`${id}-horizon`} type="datetime-local" value={d.horizonEnd} required
          aria-invalid={errors.horizonEnd !== undefined} aria-describedby={describedBy('horizonEnd')} onChange={(e) => set('horizonEnd', e.currentTarget.value)} />
        {err('horizonEnd')}
      </div>
      <div className="sd-field">
        <label htmlFor={`${id}-access`}>I need access until (UTC, optional)</label>
        <input id={`${id}-access`} type="datetime-local" value={d.accessUntil}
          aria-invalid={errors.accessUntil !== undefined} aria-describedby={describedBy('accessUntil')} onChange={(e) => set('accessUntil', e.currentTarget.value)} />
        {err('accessUntil')}
      </div>
      <fieldset className="sd-fieldset">
        <legend>Renewals</legend>
        {POLICIES.map((pol) => (
          <div key={pol} className="sd-field sd-field--inline">
            <input id={`${id}-pol-${pol}`} type="radio" name={`${id}-policy`} value={pol} checked={d.recurrencePolicy === pol}
              aria-describedby={`${id}-pol-${pol}-x`} onChange={() => set('recurrencePolicy', pol)} />
            <label htmlFor={`${id}-pol-${pol}`}>{RECURRENCE_POLICY_COPY[pol].title}</label>
            <p className="sd-muted sd-field__hint" id={`${id}-pol-${pol}-x`}>{RECURRENCE_POLICY_COPY[pol].explain}</p>
          </div>
        ))}
      </fieldset>
      <div className="sd-field">
        <label htmlFor={`${id}-region`}>Your region (optional)</label>
        <select id={`${id}-region`} value={d.region} aria-invalid={errors.region !== undefined} aria-describedby={describedBy('region', `${id}-region-x`)}
          onChange={(e) => set('region', e.currentTarget.value)}>
          <option value="">Not stated</option>
          {Object.entries(INTENT_REGIONS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
        <p className="sd-muted sd-field__hint" id={`${id}-region-x`}>Only used on this device, to decide whether a public policy pack&rsquo;s region applies. Not stated: a pack limited to one region is not applied.</p>
        {err('region')}
      </div>
      <fieldset className="sd-fieldset">
        <legend>Quantity (optional)</legend>
        <div className="sd-row">
          <label htmlFor={`${id}-qop`}>Requirement</label>
          <select id={`${id}-qop`} value={d.quantityOp} onChange={(e) => set('quantityOp', e.currentTarget.value as QuantityOp)}>
            <option value="none">No quantity requirement</option>
            <option value="eq">Exactly</option>
            <option value="le">At most</option>
            <option value="ge">At least</option>
          </select>
          <label htmlFor={`${id}-qn`}>Units</label>
          <input id={`${id}-qn`} type="number" min={0} max={10000} step={1} value={d.quantityN} disabled={d.quantityOp === 'none'}
            aria-invalid={errors.quantityN !== undefined} aria-describedby={describedBy('quantityN')} onChange={(e) => set('quantityN', e.currentTarget.value)} />
        </div>
        {err('quantityN')}
      </fieldset>
      {stage === 'edit' ? (
        <button ref={reviewButtonRef} type="button" className="sd-button" onClick={review}>Review requirements</button>
      ) : null}
      {stage === 'review' && preview ? (
        <div className="sd-review" role="region" aria-label="Review your requirements">
          <p ref={reviewHeadingRef} tabIndex={-1}><strong>Please check these before confirming:</strong></p>
          <ul className="sd-list">{intentSummary({ ...preview, revision: 'preview', confirmedAt: clock() }).map((s) => <li key={s}>{s}</li>)}</ul>
          <div className="sd-row">
            <button type="button" className="sd-button sd-button--primary" onClick={confirm}>Confirm requirements</button>
            <button type="button" className="sd-button sd-button--secondary" onClick={() => setStage('edit')}>Edit</button>
          </div>
        </div>
      ) : null}
      {stage === 'confirmed' ? <p ref={statusRef} tabIndex={-1} role="status" className="sd-muted">Requirements confirmed. Change any field to review them again.</p> : null}
    </section>
  );
}
