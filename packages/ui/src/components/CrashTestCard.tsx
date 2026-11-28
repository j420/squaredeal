/**
 * Hero card (F01/F04/F05): the conditional headline is built from the engine's actual outcome
 * groups, breakpoint and witnesses. Outcomes are grouped by reading and never summed across
 * readings; unknown amounts render as "unknown".
 */
import { useId, type ReactNode } from 'react';
import type { Evidence, EvidenceRef, Intent, Offer } from '@sd/domain';
import type { EngineDecision } from '@sd/engine';
import { reconcileExpectations } from '@sd/engine';
import { decisionView, expectationsView, witnessRowsView, type LineStatus, type Pill } from '../view-model.js';
import { QuoteList } from './EvidenceQuote.js';
import { MaterialWording } from './MaterialWording.js';
import { materialLines } from '../material-refs.js';
import { PackTests, type PackTestsInput } from './PackTests.js';
import { Notice, TimeText } from './primitives.js';

/** Same markup as StatePill, but from the view's pill (whose word may be neutralised, e.g. for a user's own note). */
export function ViewPill({ pill }: { pill: Pill }): ReactNode {
  return (
    <span className={`sd-pill sd-pill--${pill.tone}`}>
      <span className={`sd-pill__icon sd-shape--${pill.shape}`} aria-hidden="true">{pill.icon}</span>
      <span className="sd-pill__word">{pill.word}</span>
    </span>
  );
}

export type CrashTestCardProps = {
  decision: EngineDecision;
  offer?: Offer | undefined;
  intent?: Intent | undefined;
  /** planExits() for the same offer and intent; supplies the latest request time that works in every modeled case. */
  exitPlan?: EngineDecision | null | undefined;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
  /** F01/F23: candidate tests from a policy pack (never change the decision above). */
  packTests?: PackTestsInput;
};

const LINE_TAG: Readonly<Record<LineStatus, { icon: string; word: string }>> = {
  conflict: { icon: '✕', word: 'Conflicts' },
  may_conflict: { icon: '!', word: 'May conflict' },
  unknown: { icon: '?', word: 'Unknown' },
  ok: { icon: '✓', word: 'No conflict' },
};

export function CrashTestCard(p: CrashTestCardProps): ReactNode {
  const v = decisionView({ decision: p.decision, ...(p.offer ? { offer: p.offer } : {}), ...(p.intent ? { intent: p.intent } : {}), exitPlan: p.exitPlan ?? null, registry: p.registry });
  const id = useId();
  const expectations = p.intent ? expectationsView(reconcileExpectations(p.decision), p.intent, p.decision.state, p.registry) : [];
  const witnesses = witnessRowsView(p.decision, p.offer, p.intent);
  // F25: the exact wording behind each material line (refs from the engine's own cash flows/facts).
  const material = materialLines(p.decision, p.offer, p.intent);
  const wording = (definite: boolean, sentence: string): ReactNode => (
    <MaterialWording sentence={sentence} quotes={material.find((m) => m.definite === definite && m.sentence === sentence)?.quotes ?? []}
      registry={p.registry} currentRevision={p.currentRevision} onShowOnPage={p.onShowOnPage} />
  );
  return (
    <section className={`sd-card sd-crash sd-crash--${v.pill.tone}`} aria-labelledby={`${id}-t`}>
      <header className="sd-card__head">
        <h3 className="sd-card__title" id={`${id}-t`}>Crash test result</h3>
        <ViewPill pill={v.pill} />
      </header>
      <div className="sd-live" aria-live="polite" aria-atomic="true">
        <p className="sd-headline">{v.headline}</p>
        {v.conditional.length > 0 ? (
          <ul className="sd-scenarios" aria-label="What happens in each case">
            {v.conditionalLines.map((l) => (
              <li key={l.key} className={`sd-scenario sd-scenario--${l.status}`}>
                <span className="sd-scenario__tag">
                  <span aria-hidden="true">{LINE_TAG[l.status].icon} </span>{LINE_TAG[l.status].word}
                </span>{' '}
                {l.sentence}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {v.state === 'STALE' ? <div role="status"><Notice tone="stale">{v.coverageNote}</Notice></div> : null}
      {v.state === 'UNAVAILABLE' ? <div role="status"><Notice tone="warning">{v.coverageNote}</Notice></div> : null}
      {v.latestRequest ? (
        <p className="sd-latest">
          <span className="sd-latest__label">{v.latestRequest.searchComplete ? 'Latest request that works in every modeled case: ' : 'Latest request we found that works in every modeled case: '}</span>
          {v.latestRequest.at ? <><TimeText at={v.latestRequest.at} />.</> : <span>none found.</span>}
          <span className="sd-latest__text"> {v.latestRequest.text}</span>
        </p>
      ) : null}
      {v.chips.length > 0 ? (
        <ul className="sd-chips" aria-label="Assumptions and gaps">
          {v.chips.map((c) => <li key={c.key} className="sd-chip">{c.text}</li>)}
        </ul>
      ) : null}
      {v.breakpoint ? <p className="sd-breakpoint">{v.breakpoint}</p> : null}
      {v.conflicts.length > 0 ? (
        <>
          <h4 className="sd-subhead">What conflicts</h4>
          <ul className="sd-list">{v.conflicts.map((c) => <li key={c}>{c}{wording(true, c)}</li>)}</ul>
        </>
      ) : null}
      {v.possibleConflicts.length > 0 ? (
        <>
          <h4 className="sd-subhead">May conflict — depends on the cases above</h4>
          <ul className="sd-list">{v.possibleConflicts.map((c) => <li key={c}>{c}{wording(false, c)}</li>)}</ul>
        </>
      ) : null}
      {witnesses.rows.length > 0 ? (
        <details className="sd-details sd-witnesses">
          <summary>Each conflicting case, with its evidence</summary>
          {witnesses.note ? <p className="sd-muted">{witnesses.note}</p> : null}
          <ol className="sd-witness-list" aria-label="Conflicting cases, most consequential first">
            {witnesses.rows.map((r) => (
              <li key={r.key} className={`sd-witness sd-witness--${r.definite ? 'conflict' : 'may_conflict'}`} data-constraint={r.constraintId}>
                <p className="sd-witness__consequence">
                  <span className="sd-scenario__tag"><span aria-hidden="true">{r.definite ? '✕ ' : '! '}</span>{r.word}</span>{' '}
                  <strong>{r.requirement}:</strong> {r.consequence}
                </p>
                <p className="sd-witness__changed"><span className="sd-witness__label">What changes from your plan: </span>{r.changed}</p>
                {r.assumptions.length > 0 ? (
                  <ul className="sd-list sd-witness__assumptions" aria-label="Assumptions in this case">
                    {r.assumptions.map((a) => <li key={a}>{a}</li>)}
                  </ul>
                ) : null}
                {r.quotes.length > 0 ? (
                  <div className="sd-witness__source">
                    <p className="sd-muted">The page text behind this case:</p>
                    <QuoteList quotes={r.quotes} registry={p.registry} currentRevision={p.currentRevision} onShowOnPage={p.onShowOnPage} />
                  </div>
                ) : <p className="sd-muted sd-witness__source">No page quote backs this case on its own.</p>}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {expectations.length > 0 ? (
        <>
          <h4 className="sd-subhead">What you asked for vs what the terms say</h4>
          <ul className="sd-expectations">
            {expectations.map((e) => (
              <li key={e.key} className={`sd-expectation sd-expectation--${e.status}`} data-basis={e.basis}>
                <p className="sd-expectation__line">
                  <span className="sd-scenario__tag"><span aria-hidden="true">{e.status === 'consistent' ? '✓ ' : e.status === 'mismatch' ? '✕ ' : '? '}</span>{e.word}</span>{' '}
                  <strong>{e.requirement}:</strong> {e.text}
                </p>
                {e.quotes.length > 0 ? (
                  <details className="sd-details sd-expectation__source">
                    <summary>Text behind this row</summary>
                    <QuoteList quotes={e.quotes} registry={p.registry} currentRevision={p.currentRevision} onShowOnPage={p.onShowOnPage} />
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {v.groups.length > 0 ? (
        <details className="sd-details" open={v.groups.length > 1}>
          <summary>Every modeled outcome, by reading</summary>
          {v.groups.map((g) => (
            <div key={g.key} className="sd-group">
              <h4 className="sd-subhead">{g.cause}</h4>
              <ul className="sd-list">{g.lines.map((l) => <li key={l.key}>{l.sentence}</li>)}</ul>
              <p className="sd-muted">{g.range ? `Range: ${g.range}. ` : ''}{g.note}</p>
              {g.quotes.length > 0 ? (
                <div className="sd-group__source">
                  <p className="sd-muted">Where this reading comes from:</p>
                  <QuoteList quotes={g.quotes} registry={p.registry} currentRevision={p.currentRevision} onShowOnPage={p.onShowOnPage} />
                </div>
              ) : null}
            </div>
          ))}
        </details>
      ) : null}
      {v.unknowns.length > 0 ? <p className="sd-unknowns"><strong>Unknown:</strong> {v.unknowns.join('; ')}.</p> : null}
      {v.quotes.length > 0 ? (
        <>
          <h4 className="sd-subhead">From the page</h4>
          <QuoteList quotes={v.quotes} registry={p.registry} currentRevision={p.currentRevision} onShowOnPage={p.onShowOnPage} />
        </>
      ) : null}
      {v.state !== 'STALE' && v.state !== 'UNAVAILABLE' ? <PackTests input={p.packTests} mainState={v.state} /> : null}
      {v.state !== 'STALE' ? <p className="sd-muted">{v.coverageNote}</p> : null}
      <p className="sd-muted sd-disclaimer">{v.disclaimer}</p>
      {v.modelNotes.length > 0 ? (
        <details className="sd-details">
          <summary>How this was modeled</summary>
          <ul className="sd-list">{v.modelNotes.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      ) : null}
    </section>
  );
}
