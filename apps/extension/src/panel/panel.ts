/**
 * G0 panel: on-device capability status, explicit Arm (user gesture), and the content-free
 * privacy log (F39 minimal). Decision UI arrives in G2. All DOM writes use textContent; no HTML
 * sinks (Trusted Types 'none' is enforced by CSP).
 */
import './boot.js';
import { GuardedLocalModel, type LocalEvent } from '@sd/ai-local';
import { HEALTH_PROMPT } from './prompts.js';
import { FIREBASE_CONFIG } from './config.js';

const events: LocalEvent[] = [];
const local = new GuardedLocalModel({ firebaseConfig: FIREBASE_CONFIG, onEvent: (e) => { events.push(e); render(); } });

const CAP_TEXT: Record<string, string> = {
  api_missing: 'On-device AI is not available in this browser. Square Deal will use rules only.',
  unavailable: 'This device cannot run the on-device model. Square Deal will use rules only.',
  downloadable: 'The on-device model can be downloaded. Press “Set up on-device AI”.',
  downloading: 'The on-device model is downloading…',
  available: 'On-device AI is ready.',
  error: 'On-device AI reported an error. Square Deal will use rules only.',
};

let progress: number | null = null;
const appEl = document.getElementById('app');
if (!appEl) throw new Error('panel root missing');
const app: HTMLElement = appEl;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

function render(): void {
  const cap = local.capability;
  const head = el('div', undefined, 'row');
  head.append(el('h1', 'Square Deal'), el('span', 'Private mode', 'badge'));

  const capCard = el('section', undefined, 'card');
  capCard.setAttribute('aria-label', 'On-device AI status');
  capCard.append(el('div', CAP_TEXT[cap.state] ?? cap.state));
  if (progress !== null && cap.state !== 'available') capCard.append(el('div', `Download: ${Math.round(progress * 100)}%`, 'muted'));
  if (cap.state === 'downloadable' || cap.state === 'downloading') {
    const b = el('button', 'Set up on-device AI');
    b.addEventListener('click', () => { void local.arm(HEALTH_PROMPT, (p) => { progress = p; render(); }).then(render); });
    capCard.append(b);
  }

  const log = el('section', undefined, 'card');
  log.setAttribute('aria-label', 'Privacy log for this session');
  const runs = events.filter((e) => e.type === 'run');
  const refused = events.filter((e) => e.type === 'guard_refused');
  log.append(el('div', 'This session', 'muted'),
    el('div', `${runs.filter((r) => r.type === 'run' && r.source === 'on_device').length} on-device AI runs · ${refused.length} refused by the on-device guard`),
    el('div', 'Square Deal\u2019s pages are blocked from sending network requests, and opening pages or WebRTC from them is disabled (tested). Chrome itself may download or update its built-in model.', 'muted'));

  app.replaceChildren(head, capCard, log);
}

render();
void local.refreshCapability().then(render);
