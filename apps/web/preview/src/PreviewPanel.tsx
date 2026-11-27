/**
 * "Square Deal — web preview" panel: the shared @sd/ui DecisionFlow driven by the extension's own
 * PanelController (capture → rules extraction → validate → merge → compile → pure engine), with no
 * model, no records store and no network. Every figure shown comes from the engine; the provenance
 * strip is derived from the controller's actual extraction summary. F21/F23: the synthetic demo pack
 * (bundled text, validated at load, bundled-unreviewed) adds candidate tests beside the baseline; a
 * user-picked pack file can replace it (imported-candidate). F29: scan findings for the checked page.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CaptureResult, EvidenceRef, Instant, Intent } from '@sd/domain';
import { EngineInputError, testPromise, type PromiseTest } from '@sd/engine';
import { extractPromises, scanPatterns } from '@sd/extract';
import { DecisionFlow, ScanFindings, clarificationView, type CaptureStatus, type LocalLaneInput } from '@sd/ui';
import type { PanelController, PanelState } from '../../../extension/src/panel/controller.js';
import { packInput, packTestsInput } from '../../../extension/src/panel/pack-view.js';
import { PackImport } from '../../../extension/src/panel/PackImport.js';
import { DEMO_PACK_LABEL, type DemoPackStatus } from './pack.js';
import { snapshot } from '../../../extension/src/content/collect.js';
import { EXCLUDED_ATTR, STORE_ROOT_ID } from './capture.js';
import { SHOW_ON_PAGE_COPY, clearShowOnPage, showOnPage } from './show-on-page.js';
import './show-on-page.css';

export const BANNER = 'Web preview on a fictional store · rules only (no AI) · nothing leaves this page — install the extension to use on-device AI on your own pages';
export const PANEL_ID = 'sd-preview-panel';

const excluded = { [EXCLUDED_ATTR]: '' };

/** Revision of the store as rendered now: the same snapshot function and options as the preview capture port. */
function liveRevision(doc: Document): string | null {
  let origin = 'null';
  try { origin = new URL(doc.URL).origin; } catch { /* opaque */ }
  try { return snapshot(doc, { demoStoreOrigins: [origin] }).revision; } catch { return null; }
}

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

const short = (d: string): string => `${d.slice(0, 15)}…${d.slice(-8)}`;

/**
 * F21/F23: the synthetic demo pack's identity, trust and cache state. Fixed copy plus the validated
 * pack's own fields only. When the user imported a pack file, that one is in use instead.
 */
function DemoPackCard({ demo, importedId }: { demo: DemoPackStatus; importedId: string | null }): ReactNode {
  const p = demo.pack;
  return (
    <section className="sd-card pv-pack" aria-labelledby="pv-pack-h" data-testid="preview-pack">
      <h3 className="sd-card__title" id="pv-pack-h">{DEMO_PACK_LABEL}</h3>
      {p ? (
        <>
          <p>
            <strong>{p.pack.packId} v{p.pack.version}</strong> — bundled with this page, <strong>not reviewed</strong> (trust: <code>{p.trust}</code>).
            Candidate tests only: they are conditional, never definite, and never change the result.
          </p>
          <dl className="pv-pack__id">
            <dt>Digest</dt><dd><code title={p.digest}>{short(p.digest)}</code></dd>
            <dt>Written by</dt><dd>the project&rsquo;s developers (synthetic test pack), not by an AI model at run time</dd>
            <dt>Written for</dt><dd>the fictional demo store (merchant key <code>{p.pack.scope.merchantKey}</code>, the key this preview gives its built-in store wherever the page is hosted)</dd>
            <dt>Its quotes</dt><dd>from the pack&rsquo;s own synthetic source text, &ldquo;{p.pack.sourceDocs.map((d) => d.title).join('”, “')}&rdquo;, which names a fictional merchant of its own. They are not text from the store on this page.</dd>
            <dt>Built</dt><dd>{p.pack.scope.observedAt.slice(0, 10)}</dd>
            <dt>Valid until</dt><dd>{p.pack.scope.validTo?.slice(0, 10) ?? 'not stated'}</dd>
            <dt>Cache</dt><dd data-testid="preview-pack-cache">none: the pack is part of this page; nothing was downloaded or cached. Checked when the page loaded (demo clock {demo.checkedAt.replace('T', ' ').replace('Z', ' UTC')}).</dd>
          </dl>
          {importedId ? <p className="sd-muted">Not in use now: you imported {importedId}, which is used instead until you stop using it.</p> : null}
        </>
      ) : (
        <p>Not loaded: the demo pack failed its checks at the demo clock {demo.checkedAt.replace('T', ' ').replace('Z', ' UTC')} (for example the clock is before the pack was built, or after it expired). No pack tests are run.</p>
      )}
    </section>
  );
}

export function PreviewPanel({ controller, clock, demoPack = { pack: null, checkedAt: clock() } }: { controller: PanelController; clock: () => Instant; demoPack?: DemoPackStatus }): ReactNode {
  const s = useController(controller);
  const [intent, setIntent] = useState<Intent | null>(null);
  const result = s.phase === 'ready' || s.phase === 'stale' ? s : null;
  const registry = useMemo(() => new Map((result?.evidence ?? []).map((e) => [e.id, e])), [result?.evidence]);
  const promiseTests = usePromiseTests(result, clock);
  /**
   * F29: the first capture of each page (sanitized URL) seen in this preview session — the only
   * "initial observation" the preselected check may rely on (same rule as the extension panel).
   */
  const firstSeen = useRef(new Map<string, CaptureResult>());
  const findings = useMemo(() => {
    if (!result) return null;
    const url = result.capture.sanitizedUrl;
    if (!firstSeen.current.has(url)) firstSeen.current.set(url, result.capture);
    return scanPatterns({ capture: result.capture, offer: result.offer, firstCapture: firstSeen.current.get(url) ?? null });
  }, [result?.capture, result?.offer]);
  // Re-render when the imported pack changes (the controller publishes state only for a shown result).
  const [, setPackTick] = useState(0);
  const imported = controller.importedPack;
  const importApplied = imported && result?.intent && s.phase === 'ready'
    ? result.packTests?.digest === imported.digest || result.packNotUsed?.digest === imported.digest
    : null;
  const [showStatus, setShowStatus] = useState<string | null>(null);

  // F25: highlight the unique exact quote in the store for the checked revision; otherwise say why.
  const onShowOnPage = useCallback((ref: EvidenceRef) => {
    const saved = registry.get(ref.evidenceId)?.revision ?? null;
    // The live revision closes the debounce window between a page edit and the panel noticing it.
    const live = liveRevision(document);
    const current = controller.currentRevision === live ? live : null;
    const outcome = showOnPage({ doc: document, root: document.getElementById(STORE_ROOT_ID), quote: ref.quote, savedRevision: saved, currentRevision: current, excluded: `[${EXCLUDED_ATTR}]` });
    setShowStatus(outcome.kind === 'shown' && !outcome.focused ? `${SHOW_ON_PAGE_COPY.shown} Focus stays in this panel.` : SHOW_ON_PAGE_COPY[outcome.kind]);
  }, [registry, controller]);

  // A highlight belongs to one checked revision: drop it as soon as the page changes or is re-read.
  const checkedRevision = s.phase === 'ready' ? s.capture.revision : null;
  useEffect(() => {
    if (checkedRevision === null) { clearShowOnPage(document); setShowStatus(null); }
    return () => { clearShowOnPage(document); };
  }, [checkedRevision]);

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
          <li>A synthetic demo pack (written by the project&rsquo;s developers, not reviewed) adds candidate cancellation tests. They are conditional and never change the result.</li>
          <li>Nothing is stored or sent: this page is served with a policy that blocks all network requests. Records, reminders and on-device AI are in the extension.</li>
        </ul>
      </details>
      <p className={showStatus ? 'sd-muted pv-show-status' : 'pv-show-status pv-show-status--empty'} role="status" data-testid="show-on-page-status">{showStatus ?? ''}</p>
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
        pack={packInput(result?.packTests, result?.packNotUsed)}
        packTests={packTestsInput(result?.packTests)}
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
        consentReplay
        unavailable={result?.unavailable ?? null}
        onShowOnPage={result?.phase === 'ready' ? onShowOnPage : undefined}
      />
      {result ? (
        <ScanFindings findings={findings} stale={s.phase === 'stale'} registry={registry} currentRevision={controller.currentRevision} onShowOnPage={result.phase === 'ready' ? onShowOnPage : undefined} />
      ) : null}
      <DemoPackCard demo={demoPack} importedId={imported ? `${imported.packId} v${imported.version}` : null} />
      <details className="sd-details pv-pack-import" open={imported !== null}>
        <summary>Use a policy pack file (optional)</summary>
        <p className="sd-muted">For example a pack exported from the Policy Studio.</p>
        <PackImport api={controller} applied={importApplied} onChange={() => setPackTick((n) => n + 1)} />
      </details>
      <p className="sd-muted pv-foot">Results model the page under stated assumptions. They are not legal advice and not a merchant guarantee.</p>
    </aside>
  );
}
