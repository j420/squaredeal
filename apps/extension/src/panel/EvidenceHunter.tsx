/**
 * F08 Evidence Hunter panel card (H, user-guided). Shows the open cancellation/access/renewal
 * question, the policy-like places the checkout already showed (plain text: never links, never
 * opened), and one action: "Use selected text". The selection is read on this device only when the
 * user presses the button; nothing is sent anywhere.
 */
import { useId, type ReactNode } from 'react';
import type { SelectionStatus } from '@sd/domain';
import { QUESTION_TEMPLATES } from '@sd/engine';
import { SOURCE_KIND_COPY, fieldLabel } from '@sd/ui';
import type { HuntOutcome, PanelState } from './controller.js';
import { huntTarget, observedPlaces } from './evidence-hunter.js';

export const HUNT_INSTRUCTION = 'Open the relevant terms on this site and select the sentence that answers this, then press Use selected text.';

const NO_TEXT_COPY: Readonly<Record<Exclude<SelectionStatus, 'ok'>, string>> = {
  no_selection: 'Nothing is selected on the page. Select the sentence first, then press Use selected text.',
  too_long: 'The selection is longer than 600 characters. Select just the sentence that answers the question.',
  not_visible: 'Part of the selection is not clearly visible on the page, so it can’t be used.',
  not_page_text: 'The selection includes form fields, editable text or the demo store’s own controls. Select only the merchant’s terms.',
  context_only: 'No selection was read.',
};

const fieldKind = (f: string): string => f.slice(f.lastIndexOf('.') + 1);

type Result = Extract<PanelState, { phase: 'ready' | 'stale' }>;

function Outcome({ o, offer }: { o: HuntOutcome; offer: Result['offer'] }): ReactNode {
  const topic = (f: string): string => fieldLabel(f, offer);
  switch (o.kind) {
    case 'used': {
      const from = SOURCE_KIND_COPY[o.sourceKind].toLowerCase();
      return (
        <>
          <p>Used the text you selected ({from}): <q>{o.quote}</q></p>
          {o.field && o.effect === 'answered' ? <p>It answers: {topic(o.field)}. The result above was recomputed by fixed rules on this device.</p> : null}
          {o.field && o.effect === 'conflict' ? <p>It disagrees with the checkout about {topic(o.field)}, so that term is now marked as conflicting and stays unresolved.</p> : null}
          {o.field && o.effect === 'not_answered' ? <p>It did not answer {topic(o.field)}. Other terms it states were added.</p> : null}
          {o.conflicts.filter((f) => f !== o.field).map((f) => <p key={f}>It disagrees with the checkout about {topic(f)}; that term is marked as conflicting.</p>)}
        </>
      );
    }
    case 'not_used':
      return (
        <>
          <p>Not used: <q>{o.quote}</q></p>
          <ul className="sd-list">{o.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <p>The result is unchanged.</p>
        </>
      );
    case 'no_term':
      return <p>Square Deal&rsquo;s fixed rules couldn&rsquo;t read a term from the selected text, so nothing changed: <q>{o.quote}</q></p>;
    case 'no_text':
      return <p>{NO_TEXT_COPY[o.status]}</p>;
    case 'failed':
      return <p>Couldn&rsquo;t use the selection: {o.message}.</p>;
  }
}

export function EvidenceHunter({ result, onUse }: { result: Result; onUse: () => void }): ReactNode {
  const id = useId();
  const target = huntTarget(result.verify, result.plan);
  const places = observedPlaces(result.hunt.checkout);
  const h = result.hunt;
  return (
    <section className="sd-card sd-hunt" aria-labelledby={`${id}-t`}>
      <h2 className="sd-card__title" id={`${id}-t`}>Find it in the merchant&rsquo;s terms</h2>
      {target ? (
        <>
          <p className="sd-muted">Open question: {fieldLabel(target.field, result.offer)}</p>
          <p className="sd-question">{QUESTION_TEMPLATES[fieldKind(target.field)] ?? 'Please find the merchant’s wording for this term.'}</p>
        </>
      ) : <p className="sd-muted">If the merchant&rsquo;s own terms state something this check couldn&rsquo;t read, you can add that sentence.</p>}
      <p>{HUNT_INSTRUCTION}</p>
      {places.length > 0 ? (
        <>
          <p className="sd-muted">Places this page showed that may hold the terms (Square Deal does not open them):</p>
          <ul className="sd-list">{places.map((p) => <li key={p}>{p}</li>)}</ul>
        </>
      ) : <p className="sd-muted">This page showed no links or sections that look like terms or help.</p>}
      <button type="button" className="sd-button" disabled={h.busy} onClick={onUse}>Use selected text</button>
      <p className="sd-muted">Square Deal reads only the text you select, on this device. It never opens links or visits pages for you. Text about another plan, region or an older version is not used, and text that disagrees with the checkout is shown as a conflict.</p>
      <div role="status" aria-live="polite" className="sd-hunt__outcome">
        {h.busy ? <p>Reading your selection…</p> : h.last ? <Outcome o={h.last} offer={result.offer} /> : null}
      </div>
    </section>
  );
}
