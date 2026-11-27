/**
 * F03 Promise Tests card: the page's "cancel anytime" wording (quoted) and three tested
 * cancellation times, each Holds / Fails / Can't tell with its own evidence. Status is icon + word +
 * shape, never colour alone. Neutral, model-based wording only (see promise-view.ts).
 */
import { useId, type ReactNode } from 'react';
import type { Evidence, EvidenceRef, Offer } from '@sd/domain';
import type { PromiseTest } from '@sd/engine';
import { PROMISE_COPY, PROMISE_STATUS_COPY, promiseTestView, type PromiseCaseView } from '../promise-view.js';
import { EvidenceQuote, QuoteList } from './EvidenceQuote.js';
import { TimeText } from './primitives.js';

export type PromiseTestsProps = {
  /** One engine `testPromise` result per extracted promise sentence; [] = no promise wording found. */
  tests: readonly PromiseTest[];
  offer?: Offer | undefined;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
};

function StatusTag({ status }: { status: PromiseCaseView['status'] }): ReactNode {
  const c = PROMISE_STATUS_COPY[status];
  return (
    <span className={`sd-pill sd-pill--${c.tone}`}>
      <span className={`sd-pill__icon sd-shape--${c.shape}`} aria-hidden="true">{c.icon}</span>
      <span className="sd-pill__word">{c.word}</span>
    </span>
  );
}

function CaseItem({ c, shared }: { c: PromiseCaseView; shared: Omit<PromiseTestsProps, 'tests' | 'offer'> }): ReactNode {
  const id = useId();
  return (
    <li className={`sd-scenario sd-promise-case sd-promise-case--${c.status}`} data-status={c.status}>
      <h4 className="sd-subhead" id={`${id}-h`}><StatusTag status={c.status} /> {c.title}</h4>
      {c.requestAt ? <p className="sd-muted">{PROMISE_COPY.requested}<TimeText at={c.requestAt} />{c.effectiveBy ? <> · {PROMISE_COPY.effectiveBy}<TimeText at={c.effectiveBy} /></> : null}</p> : null}
      <p>{c.sentence}</p>
      {c.details.length > 0 ? <ul className="sd-list">{c.details.map((d) => <li key={d}>{d}</li>)}</ul> : null}
      {c.quotes.length > 0 ? (
        <details className="sd-details">
          <summary>{PROMISE_COPY.evidence}</summary>
          <QuoteList quotes={c.quotes} {...shared} />
        </details>
      ) : null}
    </li>
  );
}

export function PromiseTests({ tests, offer, ...shared }: PromiseTestsProps): ReactNode {
  const id = useId();
  const views = tests.map((t) => promiseTestView(t, offer));
  return (
    <section className="sd-card sd-promises" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>{PROMISE_COPY.title}</h3>
      {views.length === 0 ? <p className="sd-muted">{PROMISE_COPY.none}</p> : <p>{PROMISE_COPY.intro}</p>}
      {views.map((v) => (
        <div key={v.key} className="sd-promise">
          <p className="sd-muted">{PROMISE_COPY.pageSays}</p>
          <EvidenceQuote quote={v.promiseQuote} {...shared} />
          {v.notes.map((n) => <p key={n} className="sd-promise__note" role="note">{n}</p>)}
          <ul className="sd-scenarios" aria-label={PROMISE_COPY.casesLabel}>
            {v.cases.map((c) => <CaseItem key={c.key} c={c} shared={shared} />)}
          </ul>
          <p className="sd-muted sd-promise__scope" role="note">{PROMISE_COPY.scope}</p>
        </div>
      ))}
      <p className="sd-muted">{PROMISE_COPY.footer}</p>
    </section>
  );
}
