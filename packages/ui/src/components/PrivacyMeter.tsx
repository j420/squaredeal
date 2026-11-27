/**
 * F39: counts from the content-free event log with scoped copy; never a "0 bytes" claim.
 * WP2: per recent local call, the source the adapter reported and the byte SIZE of the approved
 * page text per semantic field (never content), and a user-initiated "Clear log" that empties only
 * this panel's in-memory log.
 */
import { useId, useState, type ReactNode } from 'react';
import { privacyMeterView, type PrivacyEvent } from '../provenance.js';

export function PrivacyMeter({ events, onClear }: { events: readonly PrivacyEvent[]; onClear?: (() => void) | undefined }): ReactNode {
  const v = privacyMeterView(events);
  const id = useId();
  const [cleared, setCleared] = useState(false);
  return (
    <section className="sd-card sd-privacy" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>Private mode — this session</h3>
      <ul className="sd-list" aria-live="polite">{v.lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {v.lastDurationMs !== null ? <p className="sd-muted">The last on-device AI check took {Math.round(v.lastDurationMs)} ms.</p> : null}
      {v.runs.length ? (
        <>
          <h4 className="sd-card__title" id={`${id}-r`}>Recent AI checks (sizes only)</h4>
          <ol className="sd-list sd-privacy__runs" aria-labelledby={`${id}-r`}>{v.runs.map((r, i) => <li key={i}>{r.text}</li>)}</ol>
        </>
      ) : null}
      <p className="sd-muted">{v.scope}</p>
      {onClear ? (
        <p>
          <button type="button" className="sd-button sd-button--secondary" aria-describedby={`${id}-c`} onClick={() => { onClear(); setCleared(true); }}>Clear log</button>{' '}
          <span className="sd-muted" id={`${id}-c`} role="status">{cleared ? 'Cleared this panel’s log. Nothing was sent.' : 'Clears this panel’s log only; nothing is sent.'}</span>
        </p>
      ) : null}
    </section>
  );
}
