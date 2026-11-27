/**
 * F29 Scan findings (H: two categories). Quotes first, then the control observation, then one
 * neutral sentence about what it may mean, then "Why this is shown". Unknown findings say what
 * can't be told and never suggest a pattern. Category ids are never rendered; all words come from
 * SCAN_COPY. Status is icon + word (never colour alone); the list is a polite live region.
 *
 * The finding type is structural (it mirrors @sd/extract's PatternFinding) so @sd/ui stays free of
 * extraction imports.
 */
import { useId, type ReactNode } from 'react';
import type { Evidence, EvidenceRef, Instant } from '@sd/domain';
import { SCAN_COPY, type ScanCategoryId, type ScanNotCheckedId, type ScanQuoteAbout, type ScanUnknownId } from '../copy.js';
import { EvidenceQuote } from './EvidenceQuote.js';
import { TimeText } from './primitives.js';

export type ScanFinding = {
  category: ScanCategoryId;
  status: 'observed' | 'unknown';
  subject: { kind: 'add_on' | 'option' | 'page_text'; id: string; label: string };
  observedFacts: (
    | { kind: 'quote'; evidenceId: string; quote: string; start: number; end: number; about: ScanQuoteAbout }
    | { kind: 'control_state'; controlId: string; firstState: 'checked' | 'unchecked' | null; firstObservedAt: Instant | null; currentState: 'checked' | 'unchecked'; currentObservedAt: Instant }
    | { kind: 'countdown_reading'; firstTime: string; firstObservedAt: Instant; currentTime: string; currentObservedAt: Instant }
  )[];
  suspectedPattern: string | null;
  unknownBecause: ScanUnknownId | null;
  confidence: 'none';
  neutralAlternative?: string;
  modelNote?: { kind: 'explanation' | 'suspected_model'; text: string; source: 'on_device'; promptVersion: string };
};

/** Mirrors @sd/extract's ScanResult: the detectors ran, or the page was NOT checked (never "nothing to note"). */
export type ScanResultView =
  | { status: 'checked'; findings: readonly ScanFinding[] }
  | { status: 'not_checked'; reason: ScanNotCheckedId; findings: readonly [] };

export type ScanFindingsProps = {
  /** null = no page checked yet. A bare array means the detectors ran on this page. */
  findings: readonly ScanFinding[] | ScanResultView | null;
  stale?: boolean | undefined;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
};

const word = (s: 'checked' | 'unchecked'): string => (s === 'checked' ? SCAN_COPY.ticked : SCAN_COPY.unticked);

function FindingItem({ f, shared }: { f: ScanFinding; shared: Omit<ScanFindingsProps, 'findings' | 'stale'> }): ReactNode {
  const id = useId();
  const cat = SCAN_COPY.categories[f.category];
  const observed = f.status === 'observed';
  const quotes = f.observedFacts.filter((x) => x.kind === 'quote');
  const controls = f.observedFacts.filter((x) => x.kind === 'control_state');
  const countdowns = f.observedFacts.filter((x) => x.kind === 'countdown_reading');
  return (
    <li>
      <article className="sd-scan__finding" aria-labelledby={`${id}-t`}>
        <h4 className="sd-subhead" id={`${id}-t`}>
          <span className={`sd-pill sd-pill--${observed ? 'depends' : 'unavailable'}`}>
            <span className={`sd-pill__icon sd-shape--${observed ? 'diamond' : 'bar'}`} aria-hidden="true">{observed ? '!' : '?'}</span>
            <span className="sd-pill__word">{observed ? SCAN_COPY.observedWord : SCAN_COPY.unknownWord}</span>
          </span>{' '}
          {observed ? cat.title : cat.unknownTitle}: {f.subject.label}
        </h4>
        <p className="sd-muted">{SCAN_COPY.shows}</p>
        {quotes.length > 0 ? (
          <ul className="sd-quotes">
            {quotes.map((q) => (
              <li key={`${q.evidenceId}|${q.start}`}>
                <EvidenceQuote quote={{ evidenceId: q.evidenceId, quote: q.quote, start: q.start, end: q.end, fieldLabel: SCAN_COPY.about[q.about] }} {...shared} />
              </li>
            ))}
          </ul>
        ) : null}
        {controls.map((c) => (
          <p key={c.controlId} className="sd-scan__control">
            {c.firstState !== null && c.firstObservedAt !== null
              ? <>{SCAN_COPY.firstRead}{word(c.firstState)} (<TimeText at={c.firstObservedAt} />). </>
              : <>{SCAN_COPY.notInFirstRead} </>}
            {SCAN_COPY.now}{word(c.currentState)} (<TimeText at={c.currentObservedAt} />).
          </p>
        ))}
        {countdowns.map((c) => (
          <p key={`${c.firstObservedAt}|${c.currentObservedAt}`} className="sd-scan__control">
            {SCAN_COPY.countdownFirst}{c.firstTime}{SCAN_COPY.countdownLeft} (<TimeText at={c.firstObservedAt} />).{' '}
            {SCAN_COPY.countdownNow}{c.currentTime}{SCAN_COPY.countdownLeft} (<TimeText at={c.currentObservedAt} />).
          </p>
        ))}
        {observed && f.suspectedPattern
          ? <p className="sd-scan__meaning"><strong>{SCAN_COPY.mayMean}</strong>{f.suspectedPattern}</p>
          : <p className="sd-scan__meaning"><strong>{SCAN_COPY.unknownWord}: </strong>{f.unknownBecause ? SCAN_COPY.unknown[f.unknownBecause] : SCAN_COPY.unknown.renewal_not_determined}</p>}
        {observed && f.neutralAlternative ? <p className="sd-scan__alternative">{SCAN_COPY.neutralAlternative}&ldquo;{f.neutralAlternative}&rdquo;</p> : null}
        {f.modelNote ? (
          <p className="sd-muted sd-scan__model" data-model-note={f.modelNote.kind}>
            {f.modelNote.kind === 'explanation' && observed ? SCAN_COPY.modelExplanation : SCAN_COPY.modelSuspected}{f.modelNote.text}
          </p>
        ) : null}
        <details className="sd-details">
          <summary>{SCAN_COPY.whyShown}</summary>
          <p>{cat.why}</p>
          <p className="sd-muted">{SCAN_COPY.footer}</p>
        </details>
      </article>
    </li>
  );
}

export function ScanFindings({ findings: input, stale, ...shared }: ScanFindingsProps): ReactNode {
  const id = useId();
  if (input === null) return null;
  const notChecked = !Array.isArray(input) && (input as ScanResultView).status === 'not_checked' ? (input as Extract<ScanResultView, { status: 'not_checked' }>).reason : null;
  const findings: readonly ScanFinding[] = Array.isArray(input) ? input : notChecked ? [] : (input as ScanResultView).findings;
  return (
    <section className="sd-card sd-scan" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>{SCAN_COPY.title}</h3>
      <p className="sd-muted">{SCAN_COPY.intro}</p>
      <div aria-live="polite">
        {stale ? <p className="sd-notice sd-notice--stale"><span className="sd-notice__icon" aria-hidden="true">↻</span><span>{SCAN_COPY.stale}</span></p>
          : notChecked ? <p className="sd-notice" data-scan-not-checked={notChecked}>{SCAN_COPY.notChecked[notChecked] ?? SCAN_COPY.notChecked.revision_mismatch}</p>
          : findings.length === 0 ? <p>{SCAN_COPY.none}</p>
            : <ul className="sd-list sd-scan__list">{findings.map((f) => <FindingItem key={`${f.category}|${f.subject.id}`} f={f} shared={shared} />)}</ul>}
      </div>
    </section>
  );
}
