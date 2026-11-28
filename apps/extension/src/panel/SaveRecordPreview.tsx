/**
 * F33 "Choose what to save" — the preview shown before a record is written (IMPLEMENTATION_PLAN
 * "Promise Receipt preview with field selection"). Lane A; local only, nothing is sent anywhere.
 *
 *  - Locked fields are the ones later comparisons need (site and plan, currency, the saved price and
 *    cancellation terms with their quoted wording, the requirements you confirmed, the modeled
 *    scenarios, and the page revision and check time). They are listed with the reason and cannot
 *    be left out: a record without them could not be compared with anything.
 *  - Optional fields are chosen here: the page text passages Square Deal read (each one), the page as
 *    checked (offer snapshot, for "Compare saved offers"), the page address, the page title, and the
 *    observed state of the page's options and add-ons. Only what is ticked is written.
 *  - The preview shows the values themselves (what would be saved), never a summary written by a model.
 */
import { useId, useState, type ReactNode } from 'react';
import { formatMoney, type CaptureResult, type Evidence, type Intent, type Offer } from '@sd/domain';
import type { Observation } from '@sd/records';

export type SaveSelection = {
  /** Evidence (page text passage) ids to keep. */
  evidenceIds: ReadonlySet<string>;
  keepOffer: boolean;
  keepUrl: boolean;
  keepTitle: boolean;
  keepControls: boolean;
};

export function defaultSelection(evidence: readonly Evidence[]): SaveSelection {
  return { evidenceIds: new Set(evidence.map((e) => e.id)), keepOffer: true, keepUrl: true, keepTitle: true, keepControls: true };
}

/** The F33 observation for the chosen fields (pure). Revision and check time are always kept. */
export function observationFrom(capture: CaptureResult, sel: SaveSelection): Observation {
  const label = (evidenceId: string): string | null => capture.snippets.find((s) => s.evidenceId === evidenceId)?.text.slice(0, 200) ?? null;
  return {
    revision: capture.revision,
    capturedAt: capture.capturedAt,
    ...(sel.keepUrl && capture.sanitizedUrl !== '' ? { url: capture.sanitizedUrl } : {}),
    ...(sel.keepTitle ? { title: capture.title } : {}),
    ...(sel.keepControls ? { controls: capture.controls.map((c) => ({ ...c, label: label(c.labelEvidenceId) })) } : {}),
  };
}

/** The selected evidence only, in the original order. */
export function selectedEvidence(evidence: readonly Evidence[], sel: SaveSelection): Evidence[] {
  return evidence.filter((e) => sel.evidenceIds.has(e.id));
}

const short = (t: string, n = 90): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export function SaveRecordPreview({ capture, evidence, offer, intent, optionLabel, onSave, onCancel, busy }: {
  capture: CaptureResult; evidence: readonly Evidence[]; offer: Offer; intent: Intent; optionLabel: string;
  onSave: (sel: SaveSelection) => void; onCancel: () => void; busy: boolean;
}): ReactNode {
  const id = useId();
  const [sel, setSel] = useState<SaveSelection>(() => defaultSelection(evidence));
  const toggle = (k: 'keepOffer' | 'keepUrl' | 'keepTitle' | 'keepControls'): void => setSel((s) => ({ ...s, [k]: !s[k] }));
  const toggleEvidence = (eid: string): void => setSel((s) => {
    const next = new Set(s.evidenceIds);
    if (next.has(eid)) next.delete(eid); else next.add(eid);
    return { ...s, evidenceIds: next };
  });
  const budget = intent.maxTotal ? formatMoney(intent.maxTotal) : 'not set';
  const box = (k: 'keepOffer' | 'keepUrl' | 'keepTitle' | 'keepControls', children: ReactNode): ReactNode => (
    <li key={k}><label><input type="checkbox" checked={sel[k]} onChange={() => toggle(k)} /> {children}</label></li>
  );
  return (
    <section className="sd-card sd-save-preview" aria-labelledby={`${id}-h`}>
      <h3 className="sd-receipt__h" id={`${id}-h`}>Choose what to save</h3>
      <p className="sd-muted">Nothing is saved until you press &ldquo;Save the selected fields&rdquo;. The record stays on this device.</p>
      <h4 className="sd-receipt__h">Always saved (needed to compare later charges with what you saw)</h4>
      <ul className="sd-list" data-testid="save-locked">
        <li>Site and plan: {offer.scope.merchantKey} — {optionLabel}</li>
        <li>Currency: {intent.currency}</li>
        <li>The price and cancellation terms Square Deal read, with their quoted wording</li>
        <li>The requirements you confirmed (most you want to pay: {budget})</li>
        <li>The charges the saved terms model, and the result when saved</li>
        <li>Which version of the page was checked, and when (<code>{capture.revision.slice(7, 19)}</code>)</li>
      </ul>
      <h4 className="sd-receipt__h">Optional</h4>
      <ul className="sd-list" data-testid="save-optional">
        {box('keepUrl', <>Page address: <code>{capture.sanitizedUrl || 'not known'}</code></>)}
        {box('keepTitle', <>Page title: {capture.title || 'Untitled page'}</>)}
        {box('keepControls', <>What was selected on the page ({capture.controls.length} {capture.controls.length === 1 ? 'option or add-on' : 'options and add-ons'})</>)}
        {box('keepOffer', <>The page as checked, so you can compare saved offers later</>)}
      </ul>
      <fieldset className="sd-fieldset">
        <legend>Page text Square Deal read ({sel.evidenceIds.size} of {evidence.length} kept)</legend>
        <ul className="sd-list" data-testid="save-passages">
          {evidence.map((e) => (
            <li key={e.id}><label><input type="checkbox" checked={sel.evidenceIds.has(e.id)} onChange={() => toggleEvidence(e.id)} /> <q>{short(e.normalizedText)}</q></label></li>
          ))}
        </ul>
      </fieldset>
      <p className="sd-muted">A record is your observation of the page. It is not independently authenticated and is not a confirmation from the merchant.</p>
      <button type="button" className="sd-button" disabled={busy} onClick={() => onSave(sel)}>Save the selected fields</button>{' '}
      <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={onCancel}>Cancel</button>
    </section>
  );
}
