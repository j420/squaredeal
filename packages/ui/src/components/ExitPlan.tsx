/** F07/F09/F13: robust exit plan (including a switch to another inspected option) or the reason none exists; tied alternatives; never relaxes the budget. */
import { useId, type ReactNode } from 'react';
import type { Evidence, Offer } from '@sd/domain';
import type { EngineDecision } from '@sd/engine';
import { exitPlanView } from '../view-model.js';
import { TimeText } from './primitives.js';
import { ViewPill } from './CrashTestCard.js';

export function ExitPlan({ decision, offer, registry }: { decision: EngineDecision; offer?: Offer | undefined; /** Evidence registry: marks plans that rest on the user's own note. */ registry?: ReadonlyMap<string, Evidence> | undefined }): ReactNode {
  const v = exitPlanView(decision, offer, registry);
  const id = useId();
  return (
    <section className="sd-card sd-exit" aria-labelledby={`${id}-t`}>
      <header className="sd-card__head">
        <h3 className="sd-card__title" id={`${id}-t`}>Exit plan</h3>
        <ViewPill pill={v.pill} />
      </header>
      <div aria-live="polite" aria-atomic="true">
        <p className="sd-headline">{v.headline}</p>
        {v.userReportChip ? <p className="sd-chip">{v.userReportChip}</p> : null}
        {v.plan ? <p className="sd-plan">{v.plan.text}</p> : null}
        {v.reasons.length > 0 ? <ul className="sd-list">{v.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
      </div>
      {v.latest ? (
        <p className="sd-latest">
          <span className="sd-latest__label">{v.latest.searchComplete ? 'Latest request that works in every modeled case: ' : 'Latest request we found that works in every modeled case: '}</span>
          {v.latest.at ? <><TimeText at={v.latest.at} />.</> : <span>none found.</span>}
          <span className="sd-latest__text"> {v.latest.text}</span>
        </p>
      ) : null}
      {v.ties.length > 0 ? (
        <>
          <h4 className="sd-subhead">Plans that work equally well</h4>
          <ul className="sd-list">{v.ties.map((t) => <li key={t.key}>{t.text}</li>)}</ul>
        </>
      ) : null}
      {v.candidates.length > 0 ? (
        <details className="sd-details">
          <summary>Every plan we checked ({v.candidates.length})</summary>
          <p className="sd-muted">Fewest changes from what the page shows first; then plans that work in every modeled case; then the lower worst modeled total.</p>
          <table className="sd-table">
            <thead><tr><th scope="col">Plan</th><th scope="col">Result</th><th scope="col">Worst modeled total</th><th scope="col">Changes from the page</th></tr></thead>
            <tbody>{v.candidates.map((c) => <tr key={c.key}><th scope="row">{c.text}</th><td>{c.result}</td><td>{c.worst}</td><td>{c.changes}</td></tr>)}</tbody>
          </table>
        </details>
      ) : null}
      {v.optionsNote ? <p className="sd-muted sd-exit__options">{v.optionsNote}</p> : null}
      <p className="sd-muted">{v.note}</p>
    </section>
  );
}
