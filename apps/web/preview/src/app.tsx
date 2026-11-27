/**
 * Hosted no-install judge preview (IMPLEMENTATION_PLAN §7.2(c)): the fictional store (imported, not
 * copied: same URL-hash state, demo clock, mutation lab and reset) next to a Square Deal panel that
 * runs the shared capture code, @sd/extract rules, the pure engine and @sd/ui — fictional inputs
 * only, no AI, no firebase, no network, no storage. Loaded by main.tsx after Zod jitless is set.
 * F21/F23: the synthetic demo pack (bundled text, validated at load) adds candidate tests.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as StoreApp } from '../../store/src/App.js';
import { PanelController } from '../../../extension/src/panel/controller.js';
import '../../store/src/store.css';
import '@sd/ui/ui.css';
import './preview.css';
import { EXCLUDED_ATTR, STORE_ROOT_ID, demoClockInstant, previewCapturePort } from './capture.js';
import { rulesOnlyExtractPort } from './ports.js';
import { loadDemoPack, previewMerchantKeyFor, type DemoPackStatus } from './pack.js';
import { PANEL_ID, PreviewPanel } from './PreviewPanel.js';

const clock = () => demoClockInstant(document);
// F21/F23: the synthetic demo pack is validated (by the demo clock) before the panel is built.
const demoPack: DemoPackStatus = await loadDemoPack(clock());
const controller = new PanelController({
  capture: previewCapturePort(document, clock),
  extract: rulesOnlyExtractPort,
  local: null,
  now: clock,
  merchantKeyFor: previewMerchantKeyFor,
  pack: demoPack.pack,
});

function goToPanel(): void {
  const el = document.getElementById(PANEL_ID);
  // No fragment navigation: the store keeps its state in the URL fragment.
  el?.scrollIntoView({ block: 'start' });
  el?.focus({ preventScroll: true });
}

function Preview() {
  return (
    <>
      <section className="pv-top" aria-label="About this preview" {...{ [EXCLUDED_ATTR]: '' }}>
        <p><strong>Square Deal web preview.</strong> A fictional store and the Square Deal panel on one page. Rules only (no AI); nothing leaves this page.</p>
        <button type="button" className="pv-skip" onClick={goToPanel}>Go to the Square Deal panel</button>
      </section>
      <div className="pv-layout">
        <div className="pv-store" id={STORE_ROOT_ID}>
          <StoreApp />
        </div>
        <PreviewPanel controller={controller} clock={clock} demoPack={demoPack} />
      </div>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><Preview /></StrictMode>);
