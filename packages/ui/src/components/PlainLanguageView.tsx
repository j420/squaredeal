/**
 * F30: original quote first (unchanged), then a fixed-template restatement of the typed fact. If
 * there is any doubt (ambiguity, conflict, negation mismatch or double negative, or typed facts —
 * amount and currency, period, span, count, bound, qualifier — not exactly equal between the fact,
 * the quote and the restatement) only the quote is shown. Read-only, in the panel: nothing is
 * overlaid on the merchant's page.
 */
import { useId, type ReactNode } from 'react';
import type { Evidence, EvidenceRef, Offer } from '@sd/domain';
import { plainLanguageView } from '../view-model.js';
import { QuoteList } from './EvidenceQuote.js';

export type PlainLanguageViewProps = {
  offer: Offer;
  optionId?: string | undefined;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
};

export function PlainLanguageView(p: PlainLanguageViewProps): ReactNode {
  const items = plainLanguageView(p.offer, p.optionId);
  const id = useId();
  return (
    <section className="sd-card sd-plain" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>Plain-language view</h3>
      <p className="sd-muted">The page&rsquo;s own words come first. &ldquo;In plain words&rdquo; is a fixed template filled from the facts above — not AI.</p>
      <ul className="sd-plain__items">
        {items.map((i) => (
          <li key={i.key} className="sd-plain__item">
            <h4 className="sd-subhead">{i.topic}</h4>
            <QuoteList quotes={i.quotes} registry={p.registry} currentRevision={p.currentRevision} onShowOnPage={p.onShowOnPage} />
            {i.paraphrase ? <p><strong>In plain words:</strong> {i.paraphrase}</p> : null}
            {i.doubt ? <p className="sd-muted">{i.doubt}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
