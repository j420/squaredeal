/** F06: the top-ranked question (fixed template), why it matters, and optional user-report answers. */
import { useId, type ReactNode } from 'react';
import type { Intent, Offer } from '@sd/domain';
import type { EngineDecision } from '@sd/engine';
import { clarificationView } from '../view-model.js';

export type ClarificationProps = {
  decision: EngineDecision;
  offer?: Offer | undefined;
  intent?: Intent | undefined;
  /** User says what the page means (recorded by the host as a user report, never as merchant evidence). */
  onAnswer?: ((field: string, value: unknown) => void) | undefined;
};

export function Clarification({ decision, offer, intent, onAnswer }: ClarificationProps): ReactNode {
  const v = clarificationView(decision, offer, intent);
  const id = useId();
  if (!v) return null;
  return (
    <section className="sd-card sd-clarify" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>Next question to check</h3>
      <p className="sd-muted">About: {v.topic}</p>
      <p className="sd-question">{v.question}</p>
      <h4 className="sd-subhead">Why this question first</h4>
      <ul className="sd-list">{v.why.map((w) => <li key={w}>{w}</li>)}</ul>
      {onAnswer && v.answers.length > 0 ? (
        <div className="sd-answers" role="group" aria-label="If you have checked, which is it?">
          <p className="sd-muted">If you&rsquo;ve checked the merchant&rsquo;s terms, which is it? Your answer is saved as your note, not as the merchant&rsquo;s words.</p>
          {v.answers.map((a) => (
            <button key={a.key} type="button" className="sd-button sd-button--secondary" onClick={() => onAnswer(v.field, a.value)}>{a.label}</button>
          ))}
        </div>
      ) : null}
      {v.more.length > 0 ? (
        <details className="sd-details">
          <summary>Other open questions ({v.more.length})</summary>
          <ol className="sd-list">{v.more.map((m) => <li key={m.field}><strong>{m.topic}:</strong> {m.question}</li>)}</ol>
        </details>
      ) : null}
    </section>
  );
}
