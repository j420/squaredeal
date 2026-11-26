/**
 * F32 "Untick add-on (preview)" card. Two-step: preview sheet → explicit confirm → one
 * token-gated change on the demo store → observed result verified to the cent. Undo is a separate
 * confirmed, token-gated action. On any non-demo origin this card shows guidance text only.
 *
 * Nothing here sends data anywhere: the only output is the injected `DisarmApi` (panel → content
 * messaging over chrome.tabs.sendMessage, bound in main.tsx).
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { CaptureResult, DisarmOp, DisarmRefusal, Money } from '@sd/domain';
import type { ActionOrchestrator } from '../capture/action-orchestrator.js';
import { REFUSAL_COPY, fmt, modeled, planDisarm, verifyObserved, type DisarmCandidate } from './disarm.js';

export type DisarmApi = {
  /** Build-time demo-store origins (same list as the content script's). */
  readonly demoOrigins: readonly string[];
  readonly orchestrator: ActionOrchestrator;
  /** The tab the shown capture was read from, or null. */
  capturedTab(): number | null;
};

type Prepared = { tabId: number; documentId: string | null };
type View =
  | { kind: 'idle' }
  | { kind: 'preview'; op: DisarmOp; cand: DisarmCandidate; prepared: Prepared }
  | { kind: 'working'; op: DisarmOp; cand: DisarmCandidate }
  | { kind: 'verified'; op: DisarmOp; cand: DisarmCandidate; observed: Money }
  | { kind: 'failed'; op: DisarmOp; cand: DisarmCandidate; observed: Money | null }
  | { kind: 'refused'; op: DisarmOp; reason: keyof typeof REFUSAL_COPY; cand: DisarmCandidate | null };

export const NO_CHANGE_COPY = 'Page didn’t change as expected; nothing else touched.';

export function DisarmCard({ capture, currentRevision, api }: { capture: CaptureResult; currentRevision: string | null; api: DisarmApi }): ReactNode {
  const [view, setView] = useState<View>({ kind: 'idle' });
  // A NEW check of the page (new capture) starts over; staleness notices keep the shown outcome.
  useEffect(() => { setView({ kind: 'idle' }); }, [capture.requestId, capture.revision]);
  const plan = planDisarm(capture, api.demoOrigins);

  if (plan.kind === 'none' && view.kind === 'idle') return null;

  const openPreview = (op: DisarmOp, cand: DisarmCandidate): void => {
    const tabId = api.capturedTab();
    if (tabId === null) { setView({ kind: 'refused', op, reason: 'no_response', cand }); return; }
    void api.orchestrator.prepare(tabId).then(
      (prepared) => setView({ kind: 'preview', op, cand, prepared }),
      () => setView({ kind: 'refused', op, reason: 'no_response', cand }),
    );
  };

  const confirm = (v: Extract<View, { kind: 'preview' }>): void => {
    // Panel-side staleness check (the content script re-checks independently).
    if (v.op === 'untick' && currentRevision !== null && currentRevision !== v.cand.revision) {
      setView({ kind: 'refused', op: v.op, reason: 'stale_panel', cand: v.cand }); return;
    }
    const minted = api.orchestrator.mint({ ...v.prepared, revision: v.cand.revision, controlId: v.cand.controlId, op: v.op });
    setView({ kind: 'working', op: v.op, cand: v.cand });
    void api.orchestrator.execute(minted.token).then((out) => {
      if (out.kind === 'local_refusal') { setView({ kind: 'refused', op: v.op, reason: out.reason, cand: v.cand }); return; }
      const r = out.result;
      if (r.status === 'refused') { setView({ kind: 'refused', op: v.op, reason: r.reason satisfies DisarmRefusal, cand: v.cand }); return; }
      const check = verifyObserved(v.cand, v.op, r);
      if (check.kind === 'verified') {
        // The next action (Undo) binds to what the page shows NOW.
        const cand: DisarmCandidate = { ...v.cand, controlId: check.afterControlId, revision: check.after.revision };
        setView({ kind: 'verified', op: v.op, cand, observed: check.observedTotal });
      } else setView({ kind: 'failed', op: v.op, cand: v.cand, observed: check.observedTotal });
    }, () => setView({ kind: 'refused', op: v.op, reason: 'no_response', cand: v.cand }));
  };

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
        <p className="sd-muted">{plan.reason === 'several_addons' ? 'More than one optional box is ticked; Square Deal supports one at a time and won’t guess.' : 'Square Deal couldn’t read one clear total and add-on price, so it won’t offer to change anything.'}</p>
      ) : null}
      {plan.kind === 'candidate' && view.kind === 'idle' ? (
        <>
          <p>Optional add-on ticked: “{plan.candidate.label}”.</p>
          <p className="sd-muted">Demo store only. Square Deal shows you exactly what it will change first.</p>
          <button type="button" className="sd-button" onClick={() => openPreview('untick', plan.candidate)}>Preview untick</button>
        </>
      ) : null}
      {view.kind === 'preview' ? <PreviewSheet v={view} onConfirm={() => confirm(view)} onCancel={() => setView({ kind: 'idle' })} /> : null}
      {view.kind === 'working' ? <p role="status">Changing one box on the page…</p> : null}
      {view.kind === 'verified' ? (
        <div role="status" className="sd-disarm__result">
          <p><strong>Verified on the page:</strong> “{view.cand.label}” is now {view.op === 'untick' ? 'unticked' : 'ticked'} and the page total shows {fmt(view.observed)}, as modeled.</p>
          <p className="sd-muted">Square Deal changed only this box. It did not press Buy or submit anything. This is what the page shows, not a confirmation from the merchant.</p>
          {view.op === 'untick' ? <button type="button" className="sd-button sd-button--secondary" onClick={() => openPreview('retick', view.cand)}>Undo (tick it again)</button> : null}
        </div>
      ) : null}
      {view.kind === 'failed' ? (
        <div role="alert" className="sd-disarm__result">
          <p><strong>{NO_CHANGE_COPY}</strong></p>
          <p className="sd-muted">Modeled total {fmt(modeled(view.cand, view.op).to)}; the page shows {view.observed ? fmt(view.observed) : 'no readable total'}. Look at the page before you continue.</p>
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
  const m = modeled(v.cand, v.op);
  return (
    <div className="sd-disarm__sheet" role="group" aria-label="Preview of the change">
      <p>{v.op === 'untick' ? 'We’ll untick' : 'We’ll tick again'}: {v.cand.label} ({fmt(v.cand.amount)}). Your total should go from {fmt(m.from)} to {fmt(m.to)} (modeled). We won’t press Buy.</p>
      <p className="sd-muted">Nothing changes until you confirm. The approval is single-use and lasts 30 seconds.</p>
      <div className="sd-disarm__actions">
        <button type="button" className="sd-button" onClick={onConfirm}>{v.op === 'untick' ? 'Confirm: untick it' : 'Confirm: tick it again'}</button>
        <button type="button" className="sd-button sd-button--secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
