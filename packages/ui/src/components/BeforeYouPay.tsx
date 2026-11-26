/**
 * F35: three plain consequential statements, the cost, unknowns and a stale warning, with the page
 * text one click away. Display only: it never intercepts, delays or clicks the merchant's Pay button.
 */
import { useId, type ReactNode } from 'react';
import type { Evidence, EvidenceRef, Offer } from '@sd/domain';
import type { EngineDecision, TrueTotal } from '@sd/engine';
import { beforeYouPayView, plainLanguageView } from '../view-model.js';
import { QuoteList } from './EvidenceQuote.js';
import { Notice } from './primitives.js';

export type BeforeYouPayProps = {
  total: TrueTotal;
  offer: Offer;
  decision?: EngineDecision | null | undefined;
  exitPlan?: EngineDecision | null | undefined;
  stale?: boolean | undefined;
  unavailable?: boolean | undefined;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
};

export function BeforeYouPay(p: BeforeYouPayProps): ReactNode {
  const v = beforeYouPayView({ total: p.total, offer: p.offer, decision: p.decision ?? null, exitPlan: p.exitPlan ?? null, stale: p.stale === true, unavailable: p.unavailable === true });
  const id = useId();
  const quotes = plainLanguageView(p.offer, p.total.optionId).flatMap((i) => i.quotes.map((q) => ({ ...q, fieldLabel: i.topic.toLowerCase() })));
  return (
    <section className="sd-card sd-before" aria-labelledby={`${id}-t`}>
      <h3 className="sd-card__title" id={`${id}-t`}>Before you pay</h3>
      <div role="status" aria-live="polite">{v.staleText ? <Notice tone={v.stale ? 'stale' : 'warning'}>{v.staleText}</Notice> : null}</div>
      {v.statements.length > 0 ? <ol className="sd-statements">{v.statements.map((s) => <li key={s}>{s}</li>)}</ol> : null}
      {v.cost ? <p className="sd-cost" aria-live="polite"><strong>Total:</strong> {v.cost}</p> : null}
      {v.unknowns.length > 0 ? <p className="sd-unknowns"><strong>Unknown:</strong> {v.unknowns.join('; ')}.</p> : null}
      <details className="sd-details">
        <summary>See the page text behind this</summary>
        <QuoteList quotes={quotes} registry={p.registry} currentRevision={p.currentRevision} onShowOnPage={p.onShowOnPage} />
      </details>
      <p className="sd-muted">Square Deal doesn&rsquo;t touch the merchant&rsquo;s Pay button. Whether to buy is your call.</p>
    </section>
  );
}
