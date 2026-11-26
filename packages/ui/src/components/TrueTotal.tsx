/** F31: due now, known minimum commitment, projection to the labelled horizon, unknown components. */
import { useId, type ReactNode } from 'react';
import type { Offer } from '@sd/domain';
import type { TrueTotal as TrueTotalData } from '@sd/engine';
import { trueTotalView } from '../view-model.js';
import { Notice } from './primitives.js';

export type TrueTotalProps = {
  total: TrueTotalData;
  offer?: Offer | undefined;
  /** The page changed since this total was computed: figures are withheld. */
  stale?: boolean | undefined;
  /** The check could not run: figures are withheld. */
  unavailable?: boolean | undefined;
};

export function TrueTotal({ total, offer, stale, unavailable }: TrueTotalProps): ReactNode {
  const v = trueTotalView(total, offer);
  const id = useId();
  if (stale || unavailable) {
    return (
      <section className="sd-card sd-total" aria-labelledby={`${id}-t`}>
        <h3 className="sd-card__title" id={`${id}-t`}>True total</h3>
        <div role="status" aria-live="polite">
          <Notice tone={stale ? 'stale' : 'warning'}>{stale ? 'The page changed since this total was worked out. Check the page again to see it.' : 'We couldn’t check this page right now, so no total is shown.'}</Notice>
        </div>
      </section>
    );
  }
  return (
    <section className="sd-card sd-total" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>True total</h3>
      <dl className="sd-figures" aria-live="polite" aria-atomic="true">
        <div className="sd-figure"><dt>Due now</dt><dd>{v.dueNow}</dd></div>
        <div className="sd-figure"><dt>Minimum you commit to</dt><dd>{v.minimum}</dd></div>
        <div className="sd-figure"><dt>{v.projectedLabel}</dt><dd>{v.projected}</dd></div>
      </dl>
      <p className="sd-muted">{v.horizonLabel}</p>
      {v.currencyNote ? <Notice tone="warning">{v.currencyNote}</Notice> : null}
      {v.unknowns.length > 0 ? <p className="sd-unknowns"><strong>Unknown:</strong> {v.unknowns.join('; ')}. Unknown amounts are not counted as zero.</p> : null}
      <details className="sd-details">
        <summary>What makes up this total</summary>
        <table className="sd-table">
          <thead><tr><th scope="col">Charge</th><th scope="col">Amount</th><th scope="col">Counted</th></tr></thead>
          <tbody>
            {v.components.map((c) => (
              <tr key={c.key}><th scope="row">{c.label}</th><td>{c.amount}</td><td>{c.detail}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
