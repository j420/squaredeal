/**
 * F25: "See the wording" under one material result line. Shows the exact quotes the engine used for
 * that line (material-refs.ts) through the shared EvidenceQuote, so the same validation applies:
 * "Show on page" only for an exact, unambiguous quote of the current, visible page revision.
 * Renders nothing when the line has no evidence refs (never a guessed quote).
 */
import type { ReactNode } from 'react';
import type { Evidence, EvidenceRef } from '@sd/domain';
import type { QuoteRef } from '../view-model.js';
import { QuoteList } from './EvidenceQuote.js';

export function MaterialWording({ sentence, quotes, registry, currentRevision, onShowOnPage }: {
  sentence: string;
  quotes: readonly QuoteRef[];
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
}): ReactNode {
  if (quotes.length === 0) return null;
  return (
    <details className="sd-wording">
      <summary>See the wording<span className="sd-visually-hidden"> behind: {sentence}</span></summary>
      <QuoteList quotes={quotes} registry={registry} currentRevision={currentRevision} onShowOnPage={onShowOnPage} />
    </details>
  );
}
