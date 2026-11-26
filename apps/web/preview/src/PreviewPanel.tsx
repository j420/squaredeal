/**
 * "Square Deal — web preview" panel: the shared @sd/ui DecisionFlow driven by the extension's own
 * PanelController (capture → rules extraction → validate → merge → compile → pure engine), with no
 * model, no records store and no network. Every figure shown comes from the engine; the provenance
 * strip is derived from the controller's actual extraction summary.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Instant, Intent } from '@sd/domain';
import { EngineInputError, testPromise, type PromiseTest } from '@sd/engine';
import { extractPromises } from '@sd/extract';
import { DecisionFlow, clarificationView, type CaptureStatus, type LocalLaneInput } from '@sd/ui';
import type { PanelController, PanelState } from '../../../extension/src/panel/controller.js';
import { EXCLUDED_ATTR } from './capture.js';

export const BANNER = 'Web preview on a fictional store · rules only (no AI) · nothing leaves this page — install the extension to use on-device AI on your own pages';
export const PANEL_ID = 'sd-preview-panel';

const excluded = { [EXCLUDED_ATTR]: '' };

function captureStatus(s: PanelState): CaptureStatus {
  switch (s.phase) {
    case 'idle': return { kind: 'none' };
    case 'capturing': case 'extracting': return { kind: 'capturing' };
    case 'error': return { kind: 'failed', reason: s.message };
    case 'interrupted': return { kind: 'failed', reason: 'the page changed while it was being checked. Check it again.' };
    case 'ready': return { kind: 'captured', title: s.capture.title || 'Untitled page', capturedAt: s.capture.capturedAt };
    case 'stale': return { kind: 'changed', title: s.capture.title || 'Untitled page', capturedAt: s.capture.capturedAt };
  }
}

/** From the actual extraction summary. The preview controller has no model, so it is always rules. */
function lane(s: PanelState): LocalLaneInput {
  if (s.phase !== 'ready' && s.phase !== 'stale') return { kind: 'not_run' };
  return s.extraction.source === 'rules' ? { kind: 'rules' } : { kind: 'not_run' };
}

function useController(c: PanelController): PanelState {
  const [s, setS] = useState<PanelState>(c.state);
  useEffect(() => c.subscribe(setS), [c]);
  return s;
}

/** Most promise sentences tested per page (each runs three engine plans). */
const MAX_PROMISES = 3;

/**
 * F03: exact "cancel anytime" sentences from the captured evidence (rules, no model), each tested by
 * the pure engine against the compiled offer and the confirmed intent. null until both exist; on an
 * engine input error the section is omitted rather than shown with a guessed result.
 */
function usePromiseTests(result: Extract<PanelState, { phase: 'ready' | 'stale' }> | null, clock: () => Instant): PromiseTest[] | null {
  const offer = result?.offer ?? null;
  const intent = result?.intent ?? null;
  const evidence = result?.evidence ?? null;
  const capture = result?.capture ?? null;
  return useMemo(() => {
    if (!offer || !intent || !evidence || !capture) return null;
    const now = clock();
    try {
      return extractPromises(capture, evidence).promises.slice(0, MAX_PROMISES)
        .map((p) => testPromise({ offer, intent, now, zone: 'UTC', promise: { kind: p.kind, ref: p.ref } }));
    } catch (e) {
      if (e instanceof EngineInputError) return null;
      throw e;
    }
  }, [offer, intent, evidence, capture, clock]);
}

export function PreviewPanel({ controller, clock }: { controller: PanelController; clock: () => Instant }): ReactNode {
  const s = useController(controller);
  const [intent, setIntent] = useState<Intent | null>(null);
  const result = s.phase === 'ready' || s.phase === 'stale' ? s : null;
  const registry = useMemo(() => new Map((result?.evidence ?? []).map((e) => [e.id, e])), [result?.evidence]);
  const promiseTests = usePromiseTests(result, clock);

  return (
    <aside id={PANEL_ID} className="sd-root pv-panel" aria-labelledby="pv-panel-h" tabIndex={-1} {...excluded}>
      <h2 id="pv-panel-h" className="pv-panel__title">Square Deal — web preview</h2>
      <p className="pv-banner" role="note" data-testid="preview-banner">{BANNER}</p>
      <details className="sd-details pv-about">
        <summary>What this preview reads and does</summary>
        <ul className="sd-list">
          <li>When you click <strong>Check this page</strong>, it reads the visible text of the fictional checkout on this page (not the demo controls and not this panel), with the same code the extension uses.</li>
          <li>Fixed English rules propose the facts; a deterministic engine checks them against what you confirm. No AI model runs here.</li>
          <li>&ldquo;Now&rdquo; is the store&rsquo;s demo clock, so the dates on the page and in the result agree.</li>
          <li>Nothing is stored or sent: this page is served with a policy that blocks all network requests. Records, reminders and on-device AI are in the extension.</li>
        </ul>
      </details>
      <DecisionFlow
        capture={captureStatus(s)}
        offer={result?.offer ?? null}
        intent={intent}
        decision={result?.verify ?? null}
        exitPlan={result?.plan ?? null}
        total={result?.total ?? null}
        registry={registry}
        currentRevision={controller.currentRevision}
        local={lane(s)}
        pack={null}
        privacyEvents={[]}
        clock={clock}
        cancelAt={result?.cancelAt ?? null}
        onCancelAtChange={(at) => controller.setCancelAt(at)}
        onCheckPage={() => { void controller.check(); }}
        onAnswer={(field, value) => {
          if (!result?.verify) return;
          const v = clarificationView(result.verify, result.offer, result.intent ?? undefined);
          const label = v?.answers.find((a) => JSON.stringify(a.value) === JSON.stringify(value))?.label ?? String(value);
          void controller.answer(field, value, label);
        }}
        onIntentConfirmed={(i) => { setIntent(i); controller.setIntent(i); }}
        promiseTests={promiseTests}
      />
      <p className="sd-muted pv-foot">Results model the page under stated assumptions. They are not legal advice and not a merchant guarantee.</p>
    </aside>
  );
}
