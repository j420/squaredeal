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
 *  - F08 Evidence Hunter: only text the USER selected is read (never a URL opened or chosen by a
 *    model); it is combined with the checkout only when its scope applies, re-extracted by the
 *    same deterministic rules, and disagreement compiles to a conflict. Engine re-run, no model.
 *  - F16/F34 recheck: a user-clicked re-capture compiled for comparison only; it never replaces
 *    the shown result or the saved record.
 */
import type { CaptureResult, Evidence, Fact, InferenceFailure, InferenceOutcome, Instant, Intent, Offer, OfferProposal, ResultSource, SelectionResult, SelectionStatus } from '@sd/domain';
import type { EngineDecision, TrueTotal } from '@sd/engine';
import { evaluate, fieldDescriptors, planExits, trueTotal } from '@sd/engine';
import type { ClaimSet } from '@sd/extract';
import { combineCapture, findingText, huntTarget, judgeSelection, relabelEvidence, type AppliedSelection } from './evidence-hunter.js';

/** Mirrors @sd/extract (rulesExtract, validateProposal, mergeRulesAndModel, compileOffer, buildN1Payload). */
export type ExtractPort = {
  rules(capture: CaptureResult): OfferProposal | null;
  validate(proposal: unknown, capture: CaptureResult): { proposal: OfferProposal | null; rejected: { path: string; reason: string }[] };
  merge(rules: OfferProposal | null, model: OfferProposal | null): OfferProposal | ClaimSet;
  /** Throws when nothing on the page can anchor an option (fail closed → error state). */
  compile(proposal: OfferProposal | ClaimSet, capture: CaptureResult, ctx: { now: Instant; merchantKey: string; zone: 'UTC' }): Promise<{ offer: Offer; evidence: Evidence[]; unsupported: string[] }>;
  modelPayload(capture: CaptureResult): unknown;
  /** Rules claims that KEEP disagreements (@sd/extract rulesClaims); used by Evidence Hunter and recheck. */
  claims?(capture: CaptureResult): ClaimSet | null;
};

/** Reads the user's own selection (or page context only) from the checked tab (F08). */
export type SelectionPort = { read(want: 'selection' | 'page_context'): Promise<SelectionResult> };

/** What happened to the last "Use selected text" (copy is fixed; quotes are the redacted selection). */
export type HuntOutcome =
  | { kind: 'used'; quote: string; sourceKind: AppliedSelection['sourceKind']; field: string | null; effect: 'answered' | 'conflict' | 'not_answered'; conflicts: string[] }
  | { kind: 'not_used'; quote: string; reasons: string[] }
  | { kind: 'no_term'; quote: string }
  | { kind: 'no_text'; status: Exclude<SelectionStatus, 'ok'> }
  | { kind: 'failed'; message: string };

export type HuntState = {
  /** The checkout capture the result is built on (without any selection). */
  checkout: CaptureResult;
  applied: AppliedSelection[];
  busy: boolean;
  last: HuntOutcome | null;
};

export type RecheckResult =
  | { ok: true; capture: CaptureResult; offer: Offer; claims: ClaimSet | null; merchantKey: string; demoStore: boolean; checkedAt: Instant }
  | { ok: false; message: string };

export const HUNT_FAILED_COPY = {
  no_selection_port: 'reading a selection is not available here',
  checkout_changed: 'the checkout page changed since it was checked. Check it again, then select the text',
  page_changed: 'the page changed while the selection was read. Try again',
  combine: 'the selected text couldn\u2019t be added to this check',
  compile: 'the check couldn\u2019t be repeated with the selected text',
} as const;

/** What the provenance strip may show: copied from the adapter outcome, never asserted. */
export type LocalOutcomeSummary = { ok: boolean; source: ResultSource; reason?: InferenceFailure; durationMs?: number };
export type LocalModelPort = { generate(payload: unknown): Promise<InferenceOutcome<unknown>> };
export type CapturePort = { capture(): Promise<CaptureResult>; onRevisionChanged(cb: (revision: string) => void): () => void };

export type ExtractionSummary = {
  source: ResultSource;            // 'on_device' only if a real on-device result was accepted
  modelOutcome: 'accepted' | 'not_attempted' | 'failed';
  modelFailure: string | null;
  rejectedModelFields: number;
  /** The local adapter's own outcome (ok/source/reason/duration only — never content), or null if not called. */
  local: LocalOutcomeSummary | null;
};

/** Typed reason shown to the user; `message` is fixed copy, never page text or browser error strings. */
export const NO_TERMS_MESSAGE = 'Square Deal couldn\u2019t find a plan or price on this page that it can check.';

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
      hunt: HuntState;
    };

export type ControllerDeps = {
  capture: CapturePort; extract: ExtractPort; local: LocalModelPort | null;
  now: () => Instant; merchantKeyFor: (capture: CaptureResult) => string;
  selection?: SelectionPort | null;
};

type Answer = { fieldId: string; value: unknown; evidence: Evidence };
const RULES_ONLY: ExtractionSummary = { source: 'rules', modelOutcome: 'not_attempted', modelFailure: null, rejectedModelFields: 0, local: null };

function refsOf(f: Fact<unknown>): string[] {
  switch (f.kind) {
    case 'observed': case 'derived': case 'not_applicable': case 'conflict': return f.refs.map((r) => r.evidenceId);
    case 'alternatives': return f.candidates.flatMap((c) => c.refs.map((r) => r.evidenceId));
    default: return [];
  }
}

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
  #answers: Answer[] = [];
  #huntSeq = 0;

  constructor(deps: ControllerDeps) {
    this.#deps = deps;
    this.#unsub = deps.capture.onRevisionChanged((rev) => this.#onRevision(rev));
  }

  get state(): PanelState { return this.#state; }
  /** Latest revision reported for the captured page (may be newer than the shown result). */
  get currentRevision(): string | null { return this.#currentRevision; }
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
    const rules = ex.validate(ex.rules(capture), capture).proposal;
    let model: OfferProposal | null = null;
    const extraction: ExtractionSummary = { source: 'rules', modelOutcome: 'not_attempted', modelFailure: null, rejectedModelFields: 0, local: null };
    if (this.#deps.local && capture.language !== 'en') {
      extraction.modelFailure = 'language_not_supported'; // ADR-006: N1 is English-only in H
    } else if (this.#deps.local) {
      const out = await this.#deps.local.generate(ex.modelPayload(capture));
      if (!alive()) return;
      extraction.local = out.ok ? { ok: true, source: out.source, durationMs: out.durationMs } : { ok: false, source: out.source, reason: out.reason };
      if (out.ok && out.source === 'on_device') {
        const v = ex.validate(out.value, capture);
        model = v.proposal;
        extraction.rejectedModelFields = v.rejected.length;
        if (model) { extraction.source = 'on_device'; extraction.modelOutcome = 'accepted'; } else { extraction.modelOutcome = 'failed'; extraction.modelFailure = 'invalid_output'; }
      } else {
        extraction.modelOutcome = 'failed';
        extraction.modelFailure = out.ok ? `source:${out.source}` : out.reason;
      }
    }
    let compiled: { offer: Offer; evidence: Evidence[] };
    try {
      compiled = await ex.compile(ex.merge(rules, model), capture, { now: this.#deps.now(), merchantKey: this.#deps.merchantKeyFor(capture), zone: 'UTC' });
    } catch {
      if (alive()) this.#set({ phase: 'error', message: NO_TERMS_MESSAGE });
      return;
    }
    if (!alive() || this.#currentRevision !== capture.revision) return;
    this.#cancelAt = null;
    this.#answers = [];
    const hunt: HuntState = { checkout: capture, applied: [], busy: false, last: null };
    const base = { capture, offer: compiled.offer, evidence: compiled.evidence, extraction, intent: this.#intent, cancelAt: null, hunt };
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
    this.#answers.push({ fieldId, value, evidence: ev });
    this.#set({ ...s, offer, evidence: [...s.evidence, ev], ...this.#compute(offer, s.intent) });
    return true;
  }

  /**
   * F08 Evidence Hunter: "Use selected text". Reads ONLY the user's current selection on the checked
   * tab, judges its scope against the checkout, and - only when it applies - re-runs the rules
   * extractor and compiler on checkout + selected text, then the engine. Never opens a URL; no model.
   * Same page as the checkout -> the checkout is re-read first if it changed (opening an on-page
   * terms section changes the page). Another page -> the earlier checkout capture is reused
   * (refused while that result is STALE).
   */
  async useSelection(): Promise<void> {
    const s0 = this.#state;
    if (s0.phase !== 'ready' && s0.phase !== 'stale') return;
    const run = this.#run;
    const seq = ++this.#huntSeq;
    const checkout0 = s0.hunt.checkout;
    const alive = (): boolean => run === this.#run && seq === this.#huntSeq;
    const finish = (last: HuntOutcome): void => {
      if (!alive()) return;
      const s = this.#state;
      if ((s.phase === 'ready' || s.phase === 'stale') && s.hunt.checkout === checkout0) this.#set({ ...s, hunt: { ...s.hunt, busy: false, last } });
    };
    this.#set({ ...s0, hunt: { ...s0.hunt, busy: true, last: null } });
    const port = this.#deps.selection;
    if (!port) { finish({ kind: 'failed', message: HUNT_FAILED_COPY.no_selection_port }); return; }
    let sel: SelectionResult;
    try { sel = await port.read('selection'); } catch (e) {
      finish({ kind: 'failed', message: e instanceof Error ? e.message : HUNT_FAILED_COPY.combine }); return;
    }
    if (!alive()) return;
    if (sel.status === 'ok' && sel.selection) { /* continue */ } else {
      finish({ kind: 'no_text', status: sel.status === 'ok' ? 'no_selection' : sel.status }); return;
    }
    const picked = sel as AppliedSelection['selection'];
    const quote = picked.selection.text;

    const samePage = sel.sanitizedUrl === checkout0.sanitizedUrl;
    let base = checkout0;
    if (samePage && sel.revision !== checkout0.revision) {
      try { base = await this.#deps.capture.capture(); } catch (e) {
        finish({ kind: 'failed', message: e instanceof Error ? e.message : HUNT_FAILED_COPY.page_changed }); return;
      }
      if (!alive()) return;
      if (base.sanitizedUrl !== checkout0.sanitizedUrl) { finish({ kind: 'failed', message: HUNT_FAILED_COPY.page_changed }); return; }
    } else if (!samePage && this.#state.phase === 'stale') {
      finish({ kind: 'failed', message: HUNT_FAILED_COPY.checkout_changed }); return;
    }

    const prior = s0.hunt.applied;
    const before = await this.#compileCombined(base, prior);
    if (!alive()) return;
    if (typeof before === 'string') { finish({ kind: 'failed', message: HUNT_FAILED_COPY[before] }); return; }
    const judged = judgeSelection(picked, before.offer);
    if (judged.applicability !== 'applies') {
      finish({ kind: 'not_used', quote, reasons: judged.findings.length ? judged.findings.map(findingText) : ['It is not clear that it applies to this checkout.'] });
      return;
    }
    const applied: AppliedSelection[] = [
      ...prior.filter((a) => a.selection.selection.evidenceId !== picked.selection.evidenceId),
      { selection: picked, sourceKind: samePage ? 'checkout' : 'policy', scope: judged.scope },
    ];
    const after = await this.#compileCombined(base, applied);
    if (!alive()) return;
    if (typeof after === 'string') { finish({ kind: 'failed', message: HUNT_FAILED_COPY[after] }); return; }
    const selId = picked.selection.evidenceId;
    if (!fieldDescriptors(after.offer).some((d) => refsOf(d.fact).includes(selId))) { finish({ kind: 'no_term', quote }); return; }

    // Earlier typed answers (user reports) are kept only where the page still leaves the field open.
    let offer = after.offer;
    const evidence = [...after.evidence];
    for (const a of this.#answers) {
      const d = fieldDescriptors(offer).find((x) => x.id === a.fieldId);
      if (!d || (d.fact.kind !== 'unknown' && d.fact.kind !== 'alternatives')) continue;
      offer = d.replace(offer, { kind: 'observed', value: a.value, refs: [{ evidenceId: a.evidence.id, quote: a.evidence.normalizedText }] });
      evidence.push({ ...a.evidence, revision: after.capture.revision });
    }
    const s = this.#state;
    if (s.phase !== 'ready' && s.phase !== 'stale') return;
    const target = huntTarget(s0.verify, s0.plan);
    const targetFact = target ? fieldDescriptors(offer).find((d) => d.id === target.field)?.fact : undefined;
    const effect = targetFact && refsOf(targetFact).includes(selId) ? (targetFact.kind === 'conflict' ? 'conflict' : 'answered') : 'not_answered';
    const conflicts = fieldDescriptors(offer).filter((d) => d.fact.kind === 'conflict' && refsOf(d.fact).includes(selId)).map((d) => d.id);
    const last: HuntOutcome = { kind: 'used', quote, sourceKind: samePage ? 'checkout' : 'policy', field: target?.field ?? null, effect, conflicts };
    this.#currentRevision = after.capture.revision;
    this.#set({
      phase: 'ready', capture: after.capture, offer, evidence, extraction: RULES_ONLY, intent: s.intent, cancelAt: this.#cancelAt,
      hunt: { checkout: base, applied, busy: false, last }, ...this.#compute(offer, s.intent),
    });
  }

  /** Checkout + applied selections -> combined capture -> rules claims (conflicts kept) -> compile. */
  async #compileCombined(base: CaptureResult, applied: readonly AppliedSelection[]): Promise<{ capture: CaptureResult; offer: Offer; evidence: Evidence[] } | 'combine' | 'compile'> {
    const ids = applied.map((a) => a.selection.selection.evidenceId).join('|');
    // Evidence-set revision: binds the result to the checkout revision AND the selections used.
    const revision = applied.length === 0 ? base.revision : `sha256:${await sha256(`${base.revision}|${ids}`)}`;
    const combined = combineCapture(base, applied, revision);
    if (typeof combined === 'string') return 'combine';
    const ex = this.#deps.extract;
    const claims = ex.claims ? ex.claims(combined) : ex.validate(ex.rules(combined), combined).proposal;
    if (!claims) return 'compile';
    try {
      const c = await ex.compile(claims, combined, { now: this.#deps.now(), merchantKey: this.#deps.merchantKeyFor(base), zone: 'UTC' });
      return { capture: combined, offer: c.offer, evidence: relabelEvidence(c.evidence, applied) };
    } catch { return 'compile'; }
  }

  /**
   * F16/F34: user-clicked re-capture of the current tab, compiled with the same rules for a
   * comparison with a saved record. Does not change the shown result or any record.
   */
  async recheck(): Promise<RecheckResult> {
    let capture: CaptureResult;
    try { capture = await this.#deps.capture.capture(); } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : 'capture failed' };
    }
    const ex = this.#deps.extract;
    const claims = ex.claims ? ex.claims(capture) : null;
    const input = claims ?? ex.validate(ex.rules(capture), capture).proposal;
    if (!input) return { ok: false, message: NO_TERMS_MESSAGE };
    let offer: Offer;
    try { offer = (await ex.compile(input, capture, { now: this.#deps.now(), merchantKey: this.#deps.merchantKeyFor(capture), zone: 'UTC' })).offer; } catch {
      return { ok: false, message: NO_TERMS_MESSAGE };
    }
    let demoStore: boolean;
    try { demoStore = (await this.#deps.selection?.read('page_context'))?.demoStore ?? false; } catch { demoStore = false; }
    return { ok: true, capture, offer, claims, merchantKey: this.#deps.merchantKeyFor(capture), demoStore, checkedAt: this.#deps.now() };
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
