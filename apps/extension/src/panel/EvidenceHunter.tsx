/**
 * F08 Evidence Hunter panel card (H, user-guided). Shows the open cancellation/access/renewal
 * question, the policy-like places the checkout already showed (plain text: never links, never
 * opened), and "Use selected text". The selection is read on this device only when the user presses
 * the button, then SHOWN for confirmation ("Use this text?") before anything is applied, because the
 * page itself can change or create a selection (review #5). Nothing is sent anywhere.
 */
import { useId, type ReactNode } from 'react';
import type { SelectionStatus } from '@sd/domain';
import { QUESTION_TEMPLATES } from '@sd/engine';
import { fieldLabel } from '@sd/ui';
import type { HuntOutcome, PanelState } from './controller.js';
import { huntTarget, observedPlaces } from './evidence-hunter.js';

export const HUNT_INSTRUCTION = 'Open the relevant terms on this site and select the sentence that answers this, then press Use selected text.';

const NO_TEXT_COPY: Readonly<Record<Exclude<SelectionStatus, 'ok'>, string>> = {
  no_selection: 'Nothing is selected on the page. Select the sentence first, then press Use selected text. (Text inside embedded frames can’t be read.)',
  too_long: 'The selection is longer than 600 characters. Select just the sentence that answers the question.',
  not_visible: 'Part of the selection is not clearly visible on the page, so it can’t be used.',
  not_page_text: 'The selection includes form fields, editable text or the demo store’s own controls. Select only the merchant’s terms.',
  embedded: 'The selection is inside an embedded part of the page that Square Deal doesn’t read. Select text in the main page instead.',
  context_only: 'No selection was read.',
  square_deal_selection: 'That’s the text Square Deal highlighted — select the answer yourself.',
};
const FROM_COPY = { checkout: 'this checkout page', policy: 'another page on this site' } as const;

const fieldKind = (f: string): string => f.slice(f.lastIndexOf('.') + 1);

type Result = Extract<PanelState, { phase: 'ready' | 'stale' }>;

function Outcome({ o, offer }: { o: HuntOutcome; offer: Result['offer'] }): ReactNode {
  const topic = (f: string): string => fieldLabel(f, offer);
  switch (o.kind) {
    case 'used':
      return (
        <>
          <p>Used the text shown (from {FROM_COPY[o.sourceKind]}): <q>{o.quote}</q></p>
          {o.field && o.effect === 'answered' ? <p>It answers: {topic(o.field)}. The result above was recomputed by fixed rules on this device.</p> : null}
          {o.field && o.effect === 'conflict' ? <p>It disagrees with the checkout about {topic(o.field)}, so that term is now marked as conflicting and stays unresolved.</p> : null}
          {o.field && o.effect === 'not_answered' ? <p>It did not answer {topic(o.field)}. Other terms it states were added.</p> : null}
          {o.conflicts.filter((f) => f !== o.field).map((f) => <p key={f}>It disagrees with the checkout about {topic(f)}; that term is marked as conflicting.</p>)}
          {o.noteConflicts.map((f) => <p key={`n-${f}`}>It disagrees with your earlier note about {topic(f)}. Both are kept, and that term is marked as conflicting.</p>)}
          {o.rulesOnly ? <p>This result now uses Square Deal&rsquo;s fixed rules only; the on-device AI reading was not repeated.</p> : null}
        </>
      );
    case 'not_used':
      return (
        <>
          <p>Not used: <q>{o.quote}</q></p>
          <ul className="sd-list">{o.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <p>The result is unchanged.</p>
        </>
      );
    case 'no_term':
      return <p>Square Deal&rsquo;s fixed rules couldn&rsquo;t read a term from the text shown, so nothing changed: <q>{o.quote}</q></p>;
    case 'no_text':
      return <p>{NO_TEXT_COPY[o.status]}</p>;
    case 'cancelled':
      return <p>Nothing was used.</p>;
    case 'failed':
      return <p>Couldn&rsquo;t use the selection: {o.message}.</p>;
  }
}

export function EvidenceHunter({ result, onUse, onConfirm, onCancel }: { result: Result; onUse: () => void; onConfirm: () => void; onCancel: () => void }): ReactNode {
  const id = useId();
  const target = huntTarget(result.verify, result.plan);
  const places = observedPlaces(result.hunt.checkout);
  const h = result.hunt;
  const planName = `\u201c${result.offer.options.find((o) => o.id === result.offer.selectedOptionId)?.label ?? 'selected'}\u201d`;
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
      <button type="button" className="sd-button" disabled={h.busy || h.pending !== null} onClick={onUse}>Use selected text</button>
      <p className="sd-muted">Square Deal reads only the selected text, on this device, and shows it to you before using it. It never opens links or visits pages for you. Text about another plan, region, date or version is not used, and text that disagrees with the checkout or your notes is shown as a conflict.</p>
      {h.pending ? (
        <div className="sd-hunt__confirm" role="group" aria-label="Use this text?">
          <p><strong>Use this text for the {planName} plan?</strong> <q>{h.pending.selection.text}</q></p>
          <p className="sd-muted">The page you are on can change what is selected. Check this is the sentence you chose.</p>
          <p className="sd-muted">Before using it, Square Deal checks the text just before and after it, the headings above it and any selected tabs for another plan, place, date or version, and refuses it if anything there is unclear. It can&rsquo;t read pictures or styling. Use it only if you can see on the page that this text is about the {planName} plan by name.</p>
          {result.extraction.source === 'on_device' ? <p className="sd-muted">Using it re-runs Square Deal&rsquo;s fixed rules only; the on-device AI reading will not be repeated.</p> : null}
          <button type="button" className="sd-button" disabled={h.busy} onClick={onConfirm}>Use this text</button>
          <button type="button" className="sd-button sd-button--secondary" disabled={h.busy} onClick={onCancel}>Cancel</button>
        </div>
      ) : null}
      <div role="status" aria-live="polite" className="sd-hunt__outcome">
        {h.busy ? <p>Working on this device…</p> : h.last ? <Outcome o={h.last} offer={result.offer} /> : null}
      </div>
    </section>
  );
}
