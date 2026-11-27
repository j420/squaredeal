/**
 * F32 "Untick add-on (preview)" card. Two-step: preview sheet → explicit confirm → one
 * token-gated change on the demo store → observed result verified to the cent and against every
 * other page text. Undo is a separate confirmed, token-gated action, offered whenever Square Deal's
 * change took effect. On any non-demo page this card shows guidance text only.
 *
 * Outcome honesty:
 *  - "Not changed." only for typed content-script refusals and refusals before anything was sent;
 *  - a request that was sent without a valid reply → "outcome unknown" (the page may have changed);
 *  - a performed change that does not match the model → copy chosen by the mismatch reason.
 *
 * Nothing here sends data anywhere: the only output is the injected `DisarmApi` (panel → content
 * messaging over chrome.tabs.sendMessage, bound in main.tsx).
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { CaptureResult, DisarmOp, Money } from '@sd/domain';
import type { ActionOrchestrator } from '../capture/action-orchestrator.js';
import {
  OUTCOME_UNKNOWN_COPY, REFUSAL_COPY, fmt, mismatchCopy, modeled, planDisarm, verifyObserved,
  type DisarmCandidate, type MismatchWhy,
} from './disarm.js';

export type DisarmApi = {
  /** Build-time demo-store origins (same list as the content script's). */
  readonly demoOrigins: readonly string[];
  readonly orchestrator: ActionOrchestrator;
  /** The tab the shown capture was read from, or null. */
  capturedTab(): number | null;
  /** RAW URL of that tab (not percent-decoded), or null. The offer is decided on it like content.js does. */
  tabUrl(tabId: number): Promise<string | null>;
};

type Prepared = { tabId: number; documentId: string | null };
/**
 * A candidate plus the capture it was computed from (the "before" for verification) and the
 * ORIGINAL revision: the page as Square Deal first read it, fixed before the untick preview opens.
 */
type Step = { cand: DisarmCandidate; base: CaptureResult; origin: string };
type View =
  | { kind: 'idle' }
  | { kind: 'preview'; op: DisarmOp; step: Step; prepared: Prepared }
  | { kind: 'working'; op: DisarmOp }
  | { kind: 'verified'; op: DisarmOp; label: string; observed: Money; undo: Step | null }
  | { kind: 'failed'; op: DisarmOp; why: MismatchWhy; modeledTo: Money; observed: Money | null; undo: null; unexpected: string[]; changed: boolean }
  | { kind: 'unknown'; op: DisarmOp }
  | { kind: 'refused'; op: DisarmOp; reason: keyof typeof REFUSAL_COPY };

export const NO_CHANGE_COPY = 'Page didn’t change as expected; nothing else touched.';

export function DisarmCard({ capture, currentRevision, api }: { capture: CaptureResult; currentRevision: string | null; api: DisarmApi }): ReactNode {
  const [view, setView] = useState<View>({ kind: 'idle' });
  /** undefined = still looking up the tab's raw URL. */
  const [rawUrl, setRawUrl] = useState<string | null | undefined>(undefined);
  // A NEW check of the page (new capture) starts over; staleness notices keep the shown outcome.
  useEffect(() => {
    setView({ kind: 'idle' });
    setRawUrl(undefined);
    const tab = api.capturedTab();
    let live = true;
    if (tab === null) setRawUrl(null);
    else void api.tabUrl(tab).then((u) => { if (live) setRawUrl(u); }, () => { if (live) setRawUrl(null); });
    return () => { live = false; };
  }, [capture.requestId, capture.revision, api]);
  if (rawUrl === undefined) return null;
  const plan = planDisarm(capture, api.demoOrigins, rawUrl);

  if (plan.kind === 'none' && view.kind === 'idle') return null;

  const openPreview = (op: DisarmOp, step: Step): void => {
    const tabId = api.capturedTab();
    if (tabId === null) { setView({ kind: 'refused', op, reason: 'no_tab' }); return; }
    void api.orchestrator.prepare(tabId).then(
      (prepared) => setView({ kind: 'preview', op, step, prepared }),
      () => setView({ kind: 'refused', op, reason: 'no_tab' }), // nothing was sent
    );
  };

  const confirm = (v: Extract<View, { kind: 'preview' }>): void => {
    const { cand, base } = v.step;
    // Panel-side staleness check (the content script re-checks independently).
    if (v.op === 'untick' && currentRevision !== null && currentRevision !== cand.revision) {
      setView({ kind: 'refused', op: v.op, reason: 'stale_panel' }); return;
    }
    // Undo is revalidated against the CURRENT page: the latest revision the panel was told about must
    // be the verified post-untick state (or, if that change's own notice has not arrived yet, still the
    // original). Any other revision means the page changed after "Verified": refuse, send nothing.
    if (v.op === 'retick' && currentRevision !== null && currentRevision !== cand.revision && currentRevision !== v.step.origin) {
      setView({ kind: 'refused', op: v.op, reason: 'stale_panel' }); return;
    }
    const minted = api.orchestrator.mint({ ...v.prepared, revision: cand.revision, controlId: cand.controlId, op: v.op });
    setView({ kind: 'working', op: v.op });
    void api.orchestrator.execute(minted.token).then((out) => {
      if (out.kind === 'local_refusal') { setView({ kind: 'refused', op: v.op, reason: out.reason }); return; }
      if (out.kind === 'unknown') { setView({ kind: 'unknown', op: v.op }); return; }
      const r = out.result;
      if (r.status === 'refused') { setView({ kind: 'refused', op: v.op, reason: r.reason }); return; }
      const check = verifyObserved(cand, v.op, r, base, v.step.origin);
      // Undo binds to what the page shows NOW; offered whenever our change took effect.
      const undoFrom = (afterControlId: string | null, after: CaptureResult, observed: Money | null): Step | null =>
        v.op === 'untick' && afterControlId
          ? { cand: { ...cand, controlId: afterControlId, revision: after.revision, totalAfter: observed ?? cand.totalAfter }, base: after, origin: v.step.origin }
          : null;
      if (check.kind === 'verified') {
        // The label shown is what the page shows NOW for that control.
        const label = check.afterLabel;
        // Stricter verdict wins: Undo only if the content script also judged the untick clean (R7).
        const undo = r.undoEligible ? undoFrom(check.afterControlId, check.after, check.observedTotal) : null;
        setView({ kind: 'verified', op: v.op, label, observed: check.observedTotal, undo: undo ? { ...undo, cand: { ...undo.cand, label } } : null });
      } else {
        // R6: Undo is offered ONLY from a clean Verified state. After any mismatch the page may have
        // attached new meaning to the box; the user can tick it again themselves if they want it back.
        setView({ kind: 'failed', op: v.op, why: check.why, modeledTo: modeled(cand, v.op).to, observed: check.observedTotal, unexpected: check.unexpected,
          undo: null, changed: check.changed && v.op === 'untick' });
      }
    }, () => setView({ kind: 'unknown', op: v.op }));
  };

  const undoButton = (undo: Step | null): ReactNode => undo
    ? <button type="button" className="sd-button sd-button--secondary" onClick={() => openPreview('retick', undo)}>Undo (tick it again)</button>
    : null;

  return (
    <section className="sd-card sd-panel__disarm" aria-labelledby="sd-disarm-h">
      <h2 id="sd-disarm-h" className="sd-disarm__h">Untick add-on (preview)</h2>
      {plan.kind === 'guidance' ? (
        <>
          {plan.labels.map((l) => <p key={l}>You can untick “{l}” yourself on the page.</p>)}
          <p className="sd-muted">Square Deal only changes boxes on its fictional demo store. On other sites it never changes the page.</p>
        </>
      ) : null}
      {plan.kind === 'unsupported' && view.kind === 'idle' ? (
        <p className="sd-muted">{plan.reason === 'several_addons' ? 'More than one optional box is ticked; Square Deal supports one at a time and won’t guess.'
          : plan.reason === 'page_incomplete' ? 'Square Deal can’t see this whole page, so it won’t offer to change anything.'
          : 'Square Deal couldn’t read one clear total and add-on price, so it won’t offer to change anything.'}</p>
      ) : null}
      {plan.kind === 'candidate' && view.kind === 'idle' ? (
        <>
          <p>Optional add-on ticked: “{plan.candidate.label}”.</p>
          <p className="sd-muted">Demo store only. Square Deal shows you exactly what it will change first.</p>
          <button type="button" className="sd-button" onClick={() => openPreview('untick', { cand: plan.candidate, base: capture, origin: plan.candidate.revision })}>Preview untick</button>
        </>
      ) : null}
      {view.kind === 'preview' ? <PreviewSheet v={view} onConfirm={() => confirm(view)} onCancel={() => setView({ kind: 'idle' })} /> : null}
      {view.kind === 'working' ? <p role="status">Changing one box on the page…</p> : null}
      {view.kind === 'verified' ? (
        <div role="status" className="sd-disarm__result">
          <p><strong>Verified in the page text Square Deal can read:</strong> “{view.label}” is now {view.op === 'untick' ? 'unticked' : 'ticked'} and the page total shows {fmt(view.observed)}, as modeled.</p>
          <p className="sd-muted">Square Deal changed only this box. It did not press Buy or submit anything. This is what the page shows, not a confirmation from the merchant.</p>
          {view.undo ? undoButton(view.undo) : view.op === 'untick' ? <p className="sd-muted">Square Deal can’t offer Undo here because other parts of the page changed too. If you want the add-on back, you can tick it yourself on the page.</p> : null}
        </div>
      ) : null}
      {view.kind === 'failed' ? (
        <div role="alert" className="sd-disarm__result">
          <p><strong>{mismatchCopy(view.why)}</strong></p>
          <p className="sd-muted">Modeled total {fmt(view.modeledTo)}; the page shows {view.observed ? fmt(view.observed) : 'no readable total'}. Look at the page before you continue.</p>
          {view.unexpected.length ? (
            <ul className="sd-disarm__changed" aria-label="Other text that changed on the page">
              {view.unexpected.map((t, i) => <li key={`${i}:${t}`}>{t}</li>)}
            </ul>
          ) : null}
          {view.changed ? <p className="sd-muted">Square Deal won’t undo this for you. If you want the add-on back, you can tick it yourself on the page.</p> : null}
        </div>
      ) : null}
      {view.kind === 'unknown' ? (
        <div role="alert" className="sd-disarm__result">
          <p><strong>Result unknown.</strong> {OUTCOME_UNKNOWN_COPY}</p>
          <button type="button" className="sd-button sd-button--secondary" onClick={() => setView({ kind: 'idle' })}>Close</button>
        </div>
      ) : null}
      {view.kind === 'refused' ? (
        <div role="alert" className="sd-disarm__result">
          <p><strong>Not changed.</strong> {REFUSAL_COPY[view.reason]}</p>
          <button type="button" className="sd-button sd-button--secondary" onClick={() => setView({ kind: 'idle' })}>Close</button>
        </div>
      ) : null}
    </section>
  );
}

function PreviewSheet({ v, onConfirm, onCancel }: { v: Extract<View, { kind: 'preview' }>; onConfirm: () => void; onCancel: () => void }): ReactNode {
  const { cand } = v.step;
  const m = modeled(cand, v.op);
  return (
    <div className="sd-disarm__sheet" role="group" aria-label="Preview of the change">
      <p>{v.op === 'untick' ? 'We’ll untick' : 'We’ll tick again'}: {cand.label} ({fmt(cand.amount)}). Your total should go from {fmt(m.from)} to {fmt(m.to)} (modeled). We won’t press Buy.</p>
      <p className="sd-muted">Nothing changes until you confirm. The approval is single-use and lasts 30 seconds.</p>
      <div className="sd-disarm__actions">
        <button type="button" className="sd-button" onClick={onConfirm}>{v.op === 'untick' ? 'Confirm: untick it' : 'Confirm: tick it again'}</button>
        <button type="button" className="sd-button sd-button--secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
