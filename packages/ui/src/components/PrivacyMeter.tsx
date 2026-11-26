/** F39 (minimal): counts from the content-free event log with scoped copy; never a "0 bytes" claim. */
import { useId, type ReactNode } from 'react';
import { privacyMeterView, type PrivacyEvent } from '../provenance.js';

export function PrivacyMeter({ events }: { events: readonly PrivacyEvent[] }): ReactNode {
  const v = privacyMeterView(events);
  const id = useId();
  return (
    <section className="sd-card sd-privacy" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>Private mode — this session</h3>
      <ul className="sd-list" aria-live="polite">{v.lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {v.lastDurationMs !== null ? <p className="sd-muted">Last on-device run took {Math.round(v.lastDurationMs)} ms.</p> : null}
      <p className="sd-muted">{v.scope}</p>
    </section>
  );
}
