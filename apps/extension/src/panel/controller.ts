/**
 * Panel controller (lane A): capture → extraction (deterministic rules + guarded on-device Nano
 * proposal, both validated) → compile → pure engine. No UI here; the view subscribes to state.
 *
 * Invariants (tested in apps/extension/test/controller.test.ts):
 *  - Models only PROPOSE: Nano output goes through the same validator as rules output, and the
 *    engine alone decides. A failed/unavailable model falls back to rules-only, labelled as such.
 *  - Source labels come from the actual inference outcome, never asserted (F40).
 *  - F19: a revision change or a newer check makes any in-flight result STALE/discarded; results
 *    are bound to the capture revision they were computed from.
 *  - F02/F11: changing the confirmed intent or what-if inputs re-runs only the engine — no model.
 *  - No intent → no engine call; the engine only ever receives an explicitly confirmed Intent.
 */
import type { CaptureResult, Evidence, InferenceOutcome, Instant, Intent, Offer, OfferProposal, ResultSource } from '@sd/domain';
import type { EngineDecision, TrueTotal } from '@sd/engine';
import { evaluate, fieldDescriptors, planExits, trueTotal } from '@sd/engine';

export type ExtractPort = {
  rules(capture: CaptureResult): OfferProposal;
  validate(proposal: unknown, capture: CaptureResult): { proposal: OfferProposal; rejected: { path: string; reason: string }[] };
  merge(rules: OfferProposal, model: OfferProposal): OfferProposal;
  compile(proposal: OfferProposal, capture: CaptureResult, ctx: { now: Instant; merchantKey: string; zone: 'UTC' }): Promise<{ offer: Offer; evidence: Evidence[]; unsupported: string[] }>;
  modelPayload(capture: CaptureResult): unknown;
};
export type LocalModelPort = { generate(payload: unknown): Promise<InferenceOutcome<unknown>> };
export type CapturePort = { capture(): Promise<CaptureResult>; onRevisionChanged(cb: (revision: string) => void): () => void };

export type ExtractionSummary = {
  source: ResultSource;            // 'on_device' only if a real on-device result was accepted
  modelOutcome: 'accepted' | 'not_attempted' | 'failed';
  modelFailure: string | null;
  rejectedModelFields: number;
};

export type PanelState =
  | { phase: 'idle' }
  | { phase: 'capturing' | 'extracting' }
  | { phase: 'error'; message: string }
  /** The page changed while a check was running; results were discarded (F19). */
  | { phase: 'interrupted' }
  | {
      phase: 'ready' | 'stale';
      capture: CaptureResult; offer: Offer; evidence: Evidence[]; extraction: ExtractionSummary;
      intent: Intent | null; cancelAt: Instant | null;
      verify: EngineDecision | null; plan: EngineDecision | null; total: TrueTotal | null;
    };

export type ControllerDeps = {
  capture: CapturePort; extract: ExtractPort; local: LocalModelPort | null;
  now: () => Instant; merchantKeyFor: (capture: CaptureResult) => string;
};

export class PanelController {
  #deps: ControllerDeps;
  #state: PanelState = { phase: 'idle' };
  #listeners = new Set<(s: PanelState) => void>();
  #run = 0;
  #currentRevision: string | null = null;
  #unsub: (() => void) | null = null;
  #intent: Intent | null = null;
  #cancelAt: Instant | null = null;
  #answerSeq = 0;

  constructor(deps: ControllerDeps) {
    this.#deps = deps;
    this.#unsub = deps.capture.onRevisionChanged((rev) => this.#onRevision(rev));
  }

  get state(): PanelState { return this.#state; }
  subscribe(fn: (s: PanelState) => void): () => void { this.#listeners.add(fn); fn(this.#state); return () => this.#listeners.delete(fn); }
  dispose(): void { this.#unsub?.(); this.#listeners.clear(); }

  #set(s: PanelState): void { this.#state = s; for (const l of this.#listeners) l(s); }

  #onRevision(rev: string): void {
    this.#currentRevision = rev;
    this.#run++; // invalidate any in-flight check
    const s = this.#state;
    if (s.phase === 'capturing' || s.phase === 'extracting') { this.#set({ phase: 'interrupted' }); return; }
    if ((s.phase === 'ready' || s.phase === 'stale') && s.capture.revision !== rev) {
      this.#set({ ...s, phase: 'stale', verify: s.verify ? evaluateStale(s, this.#deps.now()) : null, plan: null });
    }
  }

  /** User-initiated check of the current page. */
  async check(): Promise<void> {
    const run = ++this.#run;
    const alive = () => run === this.#run;
    this.#set({ phase: 'capturing' });
    let capture: CaptureResult;
    try { capture = await this.#deps.capture.capture(); } catch (e) {
      if (alive()) this.#set({ phase: 'error', message: e instanceof Error ? e.message : 'capture failed' });
      return;
    }
    if (!alive()) return;
    this.#currentRevision = capture.revision;
    this.#set({ phase: 'extracting' });

    const ex = this.#deps.extract;
    const rules = ex.rules(capture);
    let proposal = ex.validate(rules, capture).proposal;
    const extraction: ExtractionSummary = { source: 'rules', modelOutcome: 'not_attempted', modelFailure: null, rejectedModelFields: 0 };
    if (this.#deps.local) {
      const out = await this.#deps.local.generate(ex.modelPayload(capture));
      if (!alive()) return;
      if (out.ok && out.source === 'on_device') {
        const v = ex.validate(out.value, capture);
        proposal = ex.merge(proposal, v.proposal);
        extraction.source = 'on_device';
        extraction.modelOutcome = 'accepted';
        extraction.rejectedModelFields = v.rejected.length;
      } else {
        extraction.modelOutcome = 'failed';
        extraction.modelFailure = out.ok ? `source:${out.source}` : out.reason;
      }
    }
    const compiled = await ex.compile(proposal, capture, { now: this.#deps.now(), merchantKey: this.#deps.merchantKeyFor(capture), zone: 'UTC' });
    if (!alive() || this.#currentRevision !== capture.revision) return;
    this.#cancelAt = null;
    const base = { capture, offer: compiled.offer, evidence: compiled.evidence, extraction, intent: this.#intent, cancelAt: null };
    this.#set({ phase: 'ready', ...base, ...this.#compute(compiled.offer, this.#intent) });
  }

  /** Confirmed intent changed or what-if (F02): engine only, no model call. */
  setIntent(intent: Intent | null): void {
    if (intent && intent.explicitlyConfirmed !== true) throw new Error('intent must be explicitly confirmed');
    this.#intent = intent;
    const s = this.#state;
    if (s.phase === 'ready') this.#set({ ...s, intent, ...this.#compute(s.offer, intent) });
    if (s.phase === 'stale') this.#set({ ...s, intent });
  }

  /** FutureLab (F02): try a cancellation request time; engine only. */
  setCancelAt(at: Instant | null): void {
    this.#cancelAt = at;
    const s = this.#state;
    if (s.phase === 'ready') this.#set({ ...s, cancelAt: at, ...this.#compute(s.offer, s.intent) });
  }

  /**
   * Clarification answer (F06/F08 user-guided). Recorded as a USER REPORT — its own Evidence record
   * with sourceKind 'user_report' — never as merchant evidence. Engine only, no model.
   */
  async answer(fieldId: string, value: unknown, displayText: string): Promise<boolean> {
    const s = this.#state;
    if (s.phase !== 'ready') return false;
    const d = fieldDescriptors(s.offer).find((x) => x.id === fieldId);
    if (!d) return false;
    const text = `You said: ${displayText}`.slice(0, 300);
    const id = `ev_user_${++this.#answerSeq}`;
    const digest = await sha256(text);
    const ev: Evidence = {
      id, sourceKind: 'user_report', scope: s.offer.scope, revision: s.capture.revision, normalizedText: text,
      sanitizedOrigin: 'user', captureMethod: 'user_report', contentDigest: `sha256:${digest}`, capturedAt: this.#deps.now(),
      visibility: 'visible', redaction: 'none',
    };
    const offer = d.replace(s.offer, { kind: 'observed', value, refs: [{ evidenceId: id, quote: text }] });
    this.#set({ ...s, offer, evidence: [...s.evidence, ev], ...this.#compute(offer, s.intent) });
    return true;
  }

  #compute(offer: Offer, intent: Intent | null): { verify: EngineDecision | null; plan: EngineDecision | null; total: TrueTotal | null } {
    if (!intent) return { verify: null, plan: null, total: null };
    const now = this.#deps.now();
    const input = { offer, intent, now };
    const plan = { optionId: offer.selectedOptionId, addOnIds: offer.addOns.filter((a) => a.initiallySelected).map((a) => a.id), purchaseAt: now, cancelRequestAt: this.#cancelAt };
    try {
      return { verify: evaluate({ ...input, plans: [plan] }), plan: planExits(input), total: trueTotal(input) };
    } catch {
      // EngineInputError: the compiled offer/intent is outside what the engine accepts. Fail closed.
      try { return { verify: evaluate({ ...input, unavailable: true }), plan: null, total: null }; } catch { return { verify: null, plan: null, total: null }; }
    }
  }
}

function evaluateStale(s: Extract<PanelState, { phase: 'ready' | 'stale' }>, now: Instant): EngineDecision | null {
  if (!s.intent) return null;
  return evaluate({ offer: s.offer, intent: s.intent, now, zone: 'UTC', stale: true });
}

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
