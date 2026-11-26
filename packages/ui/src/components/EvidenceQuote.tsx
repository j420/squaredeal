/**
 * F25: the exact quote first, then where it came from. "Show on page" is a callback only and is
 * offered only when the saved evidence is from the current page revision and was visible; otherwise
 * the saved excerpt is shown with a "page changed" badge. A digest is never presented as proof.
 */
import type { ReactNode } from 'react';
import { checkRef, type Evidence, type EvidenceRef } from '@sd/domain';
import { SOURCE_KIND_COPY } from '../copy.js';
import { TimeText } from './primitives.js';

export type QuoteItem = EvidenceRef & { fieldLabel?: string | null };

export type EvidenceQuoteProps = {
  quote: QuoteItem;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  /** Revision of the page as it is now; a different saved revision marks the quote as from a changed page. */
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
};

export function EvidenceQuote({ quote, registry, currentRevision, onShowOnPage }: EvidenceQuoteProps): ReactNode {
  const ev = registry?.get(quote.evidenceId);
  const stale = ev !== undefined && currentRevision !== undefined && currentRevision !== null && ev.revision !== currentRevision;
  const suspicious = ev?.visibility === 'suspicious';
  const ref: EvidenceRef = { evidenceId: quote.evidenceId, quote: quote.quote, ...(quote.start !== undefined ? { start: quote.start } : {}), ...(quote.end !== undefined ? { end: quote.end } : {}) };
  // Highlight only an exact, unambiguous quote in saved text of the page revision shown now.
  const located = ev !== undefined && registry !== undefined && checkRef(ref, registry).ok;
  const canShow = onShowOnPage !== undefined && ev !== undefined && typeof currentRevision === 'string' && ev.revision === currentRevision && !suspicious && located;
  return (
    <figure className="sd-quote">
      <blockquote className="sd-quote__text">{`“${quote.quote}”`}</blockquote>
      <figcaption className="sd-quote__meta">
        <span>{ev ? SOURCE_KIND_COPY[ev.sourceKind] : registry ? 'Source not found in this capture' : 'Page text'}</span>
        {quote.fieldLabel ? <span> · about {quote.fieldLabel}</span> : null}
        {ev ? <span> · saved <TimeText at={ev.capturedAt} /></span> : null}
        {stale ? <span className="sd-badge sd-badge--stale"><span aria-hidden="true">↻ </span>Page changed — saved excerpt</span> : null}
        {ev && !located ? <span className="sd-badge sd-badge--warning"><span aria-hidden="true">! </span>Not found exactly once in the saved page text</span> : null}
        {suspicious ? <span className="sd-badge sd-badge--warning"><span aria-hidden="true">! </span>Hidden on the page — not relied on</span> : null}
      </figcaption>
      {canShow ? (
        <button type="button" className="sd-button sd-button--secondary" onClick={() => onShowOnPage(ref)}>
          Show on page
        </button>
      ) : null}
    </figure>
  );
}

export function QuoteList({ quotes, ...rest }: Omit<EvidenceQuoteProps, 'quote'> & { quotes: readonly QuoteItem[] }): ReactNode {
  if (quotes.length === 0) return null;
  return (
    <ul className="sd-quotes">
      {quotes.map((q, i) => (
        // Index in the key: the same evidence id + quote can legitimately repeat (e.g. per field).
        <li key={`${i}|${q.evidenceId}|${q.quote}`}><EvidenceQuote quote={q} {...rest} /></li>
      ))}
    </ul>
  );
}
