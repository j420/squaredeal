/**
 * F14 Consent Replay: a neutral, read-only re-selection in the panel. Every radio and checkbox
 * starts unchecked; each choice's control comes first, then the page's own words for that choice
 * (one quote shown, the rest on request). On confirm, the pure
 * compareReplay() describes how the consumer's choice relates to the page's selection at capture.
 * No score, no judgement, no change to the offer, the price, the terms or the merchant page. The
 * only outputs are local React state and the optional onConfirm callback.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Evidence, EvidenceRef, Offer } from '@sd/domain';
import type { TrueTotal as TrueTotalData } from '@sd/engine';
import { REPLAY_COPY, compareReplay, consentReplayView, replayBasis, toggleAddOn, EMPTY_SELECTION, type ReplayComparison, type ReplaySelection } from '../consent-replay.js';
import { trueTotalView } from '../view-model.js';
import { QuoteList, type QuoteItem } from './EvidenceQuote.js';
import { Notice } from './primitives.js';

export type ConsentReplayProps = {
  offer: Offer;
  /** The original offer's true total (F31). Shown unchanged; the replay never recomputes it. */
  total?: TrueTotalData | null | undefined;
  /** The page changed since it was read: the comparison is marked as not to be relied on. */
  stale?: boolean | undefined;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
  /** Called with the comparison when the consumer confirms. Nothing is stored by this component. */
  onConfirm?: ((c: ReplayComparison) => void) | undefined;
  /** Called when the consumer skips the replay. */
  onSkip?: (() => void) | undefined;
};

type Phase = 'choosing' | 'confirmed' | 'skipped';

/**
 * The page's own words for one choice, shown AFTER that choice's control so they read as belonging
 * to it: the first quote, then the rest behind a "Show N more quotes" toggle (nothing is dropped).
 */
function ChoiceQuotes({ quotes, idBase, ...rest }: { quotes: readonly QuoteItem[]; idBase: string; registry?: ReadonlyMap<string, Evidence> | undefined; currentRevision?: string | null | undefined; onShowOnPage?: ((ref: EvidenceRef) => void) | undefined }): ReactNode {
  const [more, setMore] = useState(false);
  if (quotes.length === 0) return null;
  const extra = quotes.length - 1;
  return (
    <div className="sd-replay__quotes">
      <div id={`${idBase}-q`}><QuoteList quotes={more ? quotes : quotes.slice(0, 1)} {...rest} /></div>
      {extra > 0 ? (
        <button type="button" className="sd-button sd-button--secondary sd-replay__more" aria-expanded={more} aria-controls={`${idBase}-q`}
          onClick={() => setMore((m) => !m)}>
          {more ? 'Show fewer quotes' : `Show ${extra} more ${extra === 1 ? 'quote' : 'quotes'}`}
        </button>
      ) : null}
    </div>
  );
}

function UnchangedTotals({ total, offer, stale }: { total: TrueTotalData; offer: Offer; stale: boolean }): ReactNode {
  if (stale) return null;
  const v = trueTotalView(total, offer);
  const label = offer.options.find((o) => o.id === total.optionId)?.label ?? 'the option shown';
  return (
    <div className="sd-replay__totals" data-testid="replay-unchanged-totals">
      <p><strong>Price and terms are unchanged.</strong> The true total for {label} is still:</p>
      <dl className="sd-figures">
        <div className="sd-figure"><dt>Due now</dt><dd>{v.dueNow}</dd></div>
        <div className="sd-figure"><dt>Minimum you commit to</dt><dd>{v.minimum}</dd></div>
        <div className="sd-figure"><dt>{v.projectedLabel}</dt><dd>{v.projected}</dd></div>
      </dl>
    </div>
  );
}

export function ConsentReplay(p: ConsentReplayProps): ReactNode {
  const id = useId();
  const v = consentReplayView(p.offer, p.registry);
  const [sel, setSel] = useState<ReplaySelection>(EMPTY_SELECTION);
  const [phase, setPhase] = useState<Phase>('choosing');
  const [result, setResult] = useState<ReplayComparison | null>(null);
  const [needOption, setNeedOption] = useState(false);
  // The comparison follows the CURRENT offer: when anything it reads changes (e.g. a clarification
  // answer makes an add-on required), a recorded result and the selection are dropped (React's
  // "adjust state when a prop changes" pattern; DecisionFlow also keys this component on it).
  const basis = replayBasis(p.offer, p.registry);
  const [seenBasis, setSeenBasis] = useState(basis);
  if (seenBasis !== basis) {
    setSeenBasis(basis); setSel(EMPTY_SELECTION); setResult(null); setNeedOption(false); setPhase('choosing');
  }
  // Focus follows each phase change so keyboard and screen-reader users never land on <body>:
  // confirm → the result heading; choose again / show again → the first control; skip → "Show this again".
  const resultHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const reopenRef = useRef<HTMLButtonElement | null>(null);
  const focusNext = useRef<Phase | null>(null);
  useEffect(() => {
    if (focusNext.current !== phase) return;
    focusNext.current = null;
    if (phase === 'confirmed') resultHeadingRef.current?.focus();
    else if (phase === 'skipped') reopenRef.current?.focus();
    else formRef.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [phase]);
  const quoteProps = { registry: p.registry, currentRevision: p.currentRevision, onShowOnPage: p.onShowOnPage };

  const confirm = (): void => {
    if (v.options.length > 0 && sel.optionId === null) { setNeedOption(true); return; }
    const c = compareReplay(p.offer, sel, p.registry);
    setNeedOption(false);
    setResult(c);
    focusNext.current = 'confirmed';
    setPhase('confirmed');
    p.onConfirm?.(c);
  };
  const skip = (): void => {
    setSel(EMPTY_SELECTION); setResult(null); setNeedOption(false); focusNext.current = 'skipped'; setPhase('skipped');
    p.onSkip?.();
  };
  const restart = (): void => { setSel(EMPTY_SELECTION); setResult(null); setNeedOption(false); focusNext.current = 'choosing'; setPhase('choosing'); };
  // After confirming, the controls are replaced by a static list of what was confirmed (no live-looking
  // inputs to assistive tech); the chosen items keep their quotes and "Show on page".
  const chosenOption = result ? v.options.find((o) => o.id === result.chosen.optionId) ?? null : null;
  const chosenAddOns = result ? v.addOns.filter((a) => result.chosen.addOnIds.includes(a.id)) : [];

  return (
    <section className="sd-card sd-replay" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>{REPLAY_COPY.title}</h3>
      {phase === 'skipped' ? (
        <>
          <p role="status">{REPLAY_COPY.skipped}</p>
          <button ref={reopenRef} type="button" className="sd-button sd-button--secondary" onClick={restart}>{REPLAY_COPY.reopen}</button>
        </>
      ) : (
        <>
          <p className="sd-muted" id={`${id}-intro`}>{REPLAY_COPY.intro}</p>
          <p className="sd-muted">{REPLAY_COPY.readOnly}</p>
          {p.stale ? <div role="status"><Notice tone="stale">{REPLAY_COPY.stale}</Notice></div> : null}
          {phase === 'choosing' ? (
          <form ref={formRef} onSubmit={(e) => { e.preventDefault(); confirm(); }} aria-describedby={`${id}-intro`}>
            <fieldset className="sd-fieldset"
              aria-invalid={needOption || undefined} aria-describedby={needOption ? `${id}-need` : undefined}>
              <legend>{REPLAY_COPY.legendOption}</legend>
              {v.options.map((o) => (
                <div key={o.id} className="sd-replay__choice">
                  <div className="sd-field sd-field--inline">
                    <input id={`${id}-o-${o.id}`} type="radio" name={`${id}-option`} value={o.id}
                      checked={sel.optionId === o.id} onChange={() => { setSel({ ...sel, optionId: o.id }); setNeedOption(false); }} />
                    <label htmlFor={`${id}-o-${o.id}`}>{o.label}</label>
                  </div>
                  <ChoiceQuotes quotes={o.quotes} idBase={`${id}-o-${o.id}`} {...quoteProps} />
                </div>
              ))}
              {!v.optionsComplete ? <p className="sd-muted">{REPLAY_COPY.incomplete}</p> : null}
              {needOption ? <p className="sd-error" id={`${id}-need`} role="alert">{REPLAY_COPY.needOption}</p> : null}
            </fieldset>
            <fieldset className="sd-fieldset">
              <legend>{REPLAY_COPY.legendAddOns}</legend>
              {v.addOns.length === 0 ? <p className="sd-muted">{REPLAY_COPY.noAddOns}</p> : v.addOns.map((a) => (
                <div key={a.id} className="sd-replay__choice">
                  <div className="sd-field sd-field--inline">
                    <input id={`${id}-a-${a.id}`} type="checkbox" value={a.id}
                      aria-describedby={a.required ? `${id}-a-${a.id}-req` : undefined}
                      checked={sel.addOnIds.includes(a.id)} onChange={() => setSel(toggleAddOn(p.offer, sel, a.id))} />
                    <label htmlFor={`${id}-a-${a.id}`}>{a.label}</label>
                  </div>
                  {a.required ? (
                    <div className="sd-muted" id={`${id}-a-${a.id}-req`}>
                      {a.requiredBy === 'page' ? (
                        <>
                          <p>{REPLAY_COPY.requiredNote}</p>
                          {/* Page/merchant evidence only: the user's own answer is never quoted as the page. */}
                          <ul className="sd-list">{a.requiredQuotes.map((q, i) => <li key={i}>{`“${q.quote}”`}</li>)}</ul>
                        </>
                      ) : <p>{a.requiredBy === 'you' ? REPLAY_COPY.requiredNoteYou : REPLAY_COPY.requiredNoteUnknown}</p>}
                    </div>
                  ) : null}
                  <ChoiceQuotes quotes={a.quotes} idBase={`${id}-a-${a.id}`} {...quoteProps} />
                </div>
              ))}
            </fieldset>
            <div className="sd-row">
              <button type="submit" className="sd-button sd-button--primary">{REPLAY_COPY.confirm}</button>
              <button type="button" className="sd-button sd-button--secondary" onClick={skip}>{REPLAY_COPY.skip}</button>
            </div>
          </form>
          ) : null}
          <div role="status" aria-live="polite" aria-atomic="true" data-testid="replay-result">
            {phase === 'confirmed' && result ? (
              <div className="sd-replay__result">
                <h4 className="sd-subhead" ref={resultHeadingRef} tabIndex={-1}>{REPLAY_COPY.recordedHead}</h4>
                <ul className="sd-list">{result.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
                <p className="sd-muted">{REPLAY_COPY.recordedNote}</p>
              </div>
            ) : null}
          </div>
          {phase === 'confirmed' && result ? (
            <>
              <section className="sd-replay__confirmed" aria-labelledby={`${id}-done`} data-testid="replay-confirmed">
                <h4 className="sd-subhead" id={`${id}-done`}>{REPLAY_COPY.confirmedHead}</h4>
                <ul className="sd-replay__confirmed-list">
                  {v.options.length > 0 ? (
                    <li className="sd-replay__choice">
                      <p><span className="sd-muted">{REPLAY_COPY.confirmedOption}</span> <strong>{chosenOption?.label ?? REPLAY_COPY.confirmedNone}</strong></p>
                      {chosenOption ? <ChoiceQuotes quotes={chosenOption.quotes} idBase={`${id}-co-${chosenOption.id}`} {...quoteProps} /> : null}
                    </li>
                  ) : null}
                  {chosenAddOns.length === 0 ? <li className="sd-replay__choice"><p><span className="sd-muted">{REPLAY_COPY.confirmedAddOns}</span> {REPLAY_COPY.confirmedNoAddOns}</p></li> : chosenAddOns.map((a) => (
                    <li key={a.id} className="sd-replay__choice">
                      <p><span className="sd-muted">{REPLAY_COPY.confirmedAddOn}</span> <strong>{a.label}</strong></p>
                      <ChoiceQuotes quotes={a.quotes} idBase={`${id}-ca-${a.id}`} {...quoteProps} />
                    </li>
                  ))}
                </ul>
              </section>
              <div className="sd-row">
                <button type="button" className="sd-button sd-button--secondary" onClick={restart}>{REPLAY_COPY.again}</button>
                <button type="button" className="sd-button sd-button--secondary" onClick={skip}>{REPLAY_COPY.skip}</button>
              </div>
            </>
          ) : null}
          {p.total ? <UnchangedTotals total={p.total} offer={p.offer} stale={p.stale === true} /> : null}
        </>
      )}
    </section>
  );
}
