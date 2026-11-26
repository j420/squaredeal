/**
 * Panel entry. boot.js MUST stay the first import (Zod jitless + egress hardening).
 * Wires the real packages: capture orchestrator, @sd/extract, GuardedLocalModel (ONLY_ON_DEVICE,
 * guard first), pure engine via PanelController, @sd/ui DecisionFlow, @sd/records (in-memory).
 */
import './boot.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GuardedLocalModel } from '@sd/ai-local';
import { N1_EXTRACT_PROMPT } from '@sd/extract';
import { EphemeralRecordStore } from '@sd/records';
import '@sd/ui/ui.css';
import './panel.css';
import { createCaptureOrchestrator } from '../capture/orchestrator.js';
import { createSelectionOrchestrator } from '../capture/selection-orchestrator.js';
import { FIREBASE_CONFIG } from './config.js';
import { PanelController } from './controller.js';
import { capturePort, extractPort, localModelPort, merchantKeyFor, nowInstant, originOf, selectionPort } from './adapters.js';
import { App, PrivacyLog, type LocalAi, type TabChoice, type TabTargetApi } from './App.js';

async function main(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) throw new Error('panel root missing');

  const privacy = new PrivacyLog();
  const model = new GuardedLocalModel({ firebaseConfig: FIREBASE_CONFIG, onEvent: privacy.push });
  const local: LocalAi = {
    get capability() { return model.capability; },
    refreshCapability: () => model.refreshCapability(),
    arm: (onProgress) => model.arm(N1_EXTRACT_PROMPT, onProgress),
  };

  // Side panel: chrome.tabs.getCurrent() is undefined. Opened as a tab: it is this tab.
  const own = await chrome.tabs.getCurrent();
  const ownId = own?.id ?? null;
  const target: TabTargetApi = {
    mode: ownId === null ? 'side_panel' : 'full_tab',
    picked: null,
    async listTabs(): Promise<TabChoice[]> {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      return tabs.flatMap((t) => (t.id === undefined || t.id === ownId ? [] : [{
        id: t.id, title: (t.title ?? '').slice(0, 80) || 'Untitled tab', origin: originOf(t.url),
      }]));
    },
  };
  const resolveTab = async (): Promise<number | null> => {
    if (target.mode === 'full_tab') return target.picked;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id ?? null;
  };

  const orchestrator = createCaptureOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }));
  // F08: same tab target, same content script, top frame only; reads the user's own selection.
  const selection = createSelectionOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }));
  const controller = new PanelController({
    capture: capturePort(orchestrator, resolveTab),
    extract: extractPort,
    local: localModelPort(model),
    now: () => nowInstant(),
    merchantKeyFor,
    selection: selectionPort(selection, resolveTab),
  });
  // Encrypted persistence is not switched on until verified on the owner's Chrome (records report §7):
  // records live in memory only and the UI says so. Never plaintext on disk.
  const records = new EphemeralRecordStore('real');

  createRoot(root).render(
    <StrictMode>
      <App controller={controller} local={local} privacy={privacy} target={target} records={records} clock={() => nowInstant()} />
    </StrictMode>,
  );
}

void main();
