/**
 * F02 FutureLab: move the cancellation request time and see the recomputed result. Controls only
 * call `onChange`; the host re-runs the pure engine (no model call) and passes the new decision
 * back as `result`. Times outside [purchase, horizon end) are refused with an inline error.
 */
import { useId, useState, type ReactNode } from 'react';
import { InstantSchema, epochSec, instantFromEpochSec, type Instant, type Intent, type Offer } from '@sd/domain';
import type { EngineDecision } from '@sd/engine';
import { fmtInstantUTC } from '../format.js';
import { decisionView } from '../view-model.js';
import { StatePill, TimeText } from './primitives.js';

export type FutureLabProps = {
  purchaseAt: Instant;
  horizonEnd: Instant;
  /** Current cancellation request time, or null for "don't cancel". */
  value: Instant | null;
  onChange: (next: Instant | null) => void;
  /** The engine's decision for `value` (recomputed by the host). */
  result?: EngineDecision | null | undefined;
  offer?: Offer | undefined;
  intent?: Intent | undefined;
};

const HOUR = 3600n;
const DAY = 86400n;

export function FutureLab(p: FutureLabProps): ReactNode {
  const id = useId();
  const P = epochSec(p.purchaseAt);
  const last = epochSec(p.horizonEnd) - 1n; // half-open horizon
  const maxHours = last > P ? (last - P) / HOUR : 0n;
  const cur = p.value === null ? null : epochSec(p.value);
  const hours = cur === null ? 0n : (cur - P) / HOUR;
  const [exact, setExact] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lastSet, setLastSet] = useState<Instant>(p.value ?? p.purchaseAt);

  const emit = (s: bigint): void => {
    const clamped = s < P ? P : s > last ? last : s;
    const i = instantFromEpochSec(clamped);
    setError(null);
    setLastSet(i);
    p.onChange(i);
  };
  const applyExact = (): void => {
    const t = exact.trim();
    const parsed = InstantSchema.safeParse(t);
    if (!parsed.success) { setError('Enter a date and time in UTC like 2026-12-02T12:00:00Z.'); return; }
    const s = epochSec(parsed.data);
    if (s < P) { setError(`That’s before the purchase time (${fmtInstantUTC(p.purchaseAt)}).`); return; }
    if (s > last) { setError(`That’s after the end of the period you’re checking (${fmtInstantUTC(p.horizonEnd)}). Nothing is modeled beyond it.`); return; }
    emit(s);
  };
  const step = (delta: bigint): void => { if (cur !== null) emit(cur + delta); };
  const disabled = cur === null;
  const v = p.result ? decisionView({ decision: p.result, ...(p.offer ? { offer: p.offer } : {}), ...(p.intent ? { intent: p.intent } : {}) }) : null;

  return (
    <section className="sd-card sd-lab" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>Try a different cancellation time</h3>
      <p className="sd-muted">Changes are recomputed on this device by fixed rules — no AI is used.</p>
      <div className="sd-field sd-field--inline">
        <input id={`${id}-never`} type="checkbox" checked={cur === null}
          onChange={(e) => { if (e.currentTarget.checked) p.onChange(null); else emit(epochSec(lastSet)); }} />
        <label htmlFor={`${id}-never`}>Don&rsquo;t cancel</label>
      </div>
      <div className="sd-field">
        <label htmlFor={`${id}-range`}>Cancellation request, hours after purchase (slider)</label>
        <input id={`${id}-range`} type="range" min={0} max={Number(maxHours)} step={1} value={Number(hours)} disabled={disabled}
          aria-valuetext={p.value ? fmtInstantUTC(p.value) : 'No cancellation'}
          onChange={(e) => emit(P + BigInt(e.currentTarget.valueAsNumber) * HOUR)} />
      </div>
      <div className="sd-field">
        <label htmlFor={`${id}-hours`}>Hours after purchase</label>
        <input id={`${id}-hours`} type="number" inputMode="numeric" min={0} max={Number(maxHours)} step={1} value={Number(hours)} disabled={disabled}
          onChange={(e) => { const n = e.currentTarget.valueAsNumber; if (Number.isInteger(n) && n >= 0) emit(P + BigInt(n) * HOUR); }} />
      </div>
      <div className="sd-steppers" role="group" aria-label="Move the cancellation request">
        <button type="button" className="sd-button" disabled={disabled || cur <= P} onClick={() => step(-DAY)} aria-label="1 day earlier">−1 day</button>
        <button type="button" className="sd-button" disabled={disabled || cur <= P} onClick={() => step(-HOUR)} aria-label="1 hour earlier">−1 h</button>
        <button type="button" className="sd-button" disabled={disabled || cur >= last} onClick={() => step(HOUR)} aria-label="1 hour later">+1 h</button>
        <button type="button" className="sd-button" disabled={disabled || cur >= last} onClick={() => step(DAY)} aria-label="1 day later">+1 day</button>
      </div>
      <div className="sd-field">
        <label htmlFor={`${id}-exact`}>Exact time (UTC)</label>
        <div className="sd-row">
          <input id={`${id}-exact`} type="text" inputMode="text" autoComplete="off" spellCheck={false} placeholder="2026-12-02T12:00:00Z"
            value={exact} aria-invalid={error !== null} aria-describedby={error ? `${id}-err` : undefined}
            onChange={(e) => setExact(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyExact(); } }} />
          <button type="button" className="sd-button" onClick={applyExact}>Set time</button>
        </div>
        {error ? <p id={`${id}-err`} className="sd-error" role="alert">{error}</p> : null}
      </div>
      <p className="sd-text-equivalent">
        {p.value ? <>Cancellation request: <TimeText at={p.value} /></> : 'No cancellation request.'}
      </p>
      <div className="sd-live" aria-live="polite" aria-atomic="true">
        {v ? (
          <>
            <p><StatePill state={v.state} /> <span className="sd-headline">{v.headline}</span></p>
            <ul className="sd-scenarios">{v.conditional.map((s) => <li key={s} className="sd-scenario">{s}</li>)}</ul>
          </>
        ) : <p className="sd-muted">Pick a time to see the result.</p>}
      </div>
    </section>
  );
}
