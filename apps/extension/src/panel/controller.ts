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
 *  - F01/F23 pack tests: a bundled pack (validated at load; trust from provenance) adds candidate
 *    tests ONLY for an offer whose merchant/scope it applies to. They are computed beside the
 *    baseline and never change `verify`/`plan`/`total`; an unreviewed or imported pack is never definite.
 *  - F03 promise tests: exact "cancel anytime" sentences from THIS result's capture + evidence
 *    (deterministic rules, no model), each tested by the pure engine with the same `now` and zone
 *    as the decision. Computed with the decision, so they are bound to the same capture revision;
 *    cleared when the result goes stale, without an intent, or when the engine cannot run.
 */
import type { CaptureResult, Evidence, Fact, InferenceFailure, InferenceOutcome, Instant, Intent, Offer, OfferProposal, ResultSource, SelectionResult, SelectionStatus } from '@sd/domain';
import { epochSec, scopeCheck, validToReached, type SourceScope } from '@sd/domain';
import type { EngineDecision, PromiseTest, TrueTotal } from '@sd/engine';
import { evaluate, fieldDescriptors, planExits, testPromise, trueTotal } from '@sd/engine';
import type { ClaimSet } from '@sd/extract';
import { extractPromises } from '@sd/extract';
import { importCandidatePack, packToEngineHints, type EngineHints, type HintEngineInput } from '../../../../packages/extract/src/pack/index.js';
import type { ExpiredPack, LoadedPack } from './bundled-pack.js';
import { combineCapture, findingText, huntTarget, judgeSelection, relabelEvidence, type AppliedSelection } from './evidence-hunter.js';
import { exitPlanFor } from './exit-plan.js';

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
  | {
    kind: 'used'; quote: string; sourceKind: AppliedSelection['sourceKind']; field: string | null; effect: 'answered' | 'conflict' | 'not_answered';
    /** Fields where the text disagrees with the checkout. */ conflicts: string[];
    /** Fields where the text disagrees with an earlier note of yours (now a conflict). */ noteConflicts: string[];
    /** The previous result used on-device extraction; this one is rules only. */ rulesOnly: boolean;
  }
  | { kind: 'cancelled' }
  | { kind: 'not_used'; quote: string; reasons: string[] }
  | { kind: 'no_term'; quote: string }
  | { kind: 'no_text'; status: Exclude<SelectionStatus, 'ok'> }
  | { kind: 'failed'; message: string };

export type HuntState = {
  /** The checkout capture the result is built on (without any selection). */
  checkout: CaptureResult;
  applied: AppliedSelection[];
  busy: boolean;
  /** Text read from the page, shown to the user for confirmation before anything is applied. */
  pending: AppliedSelection['selection'] | null;
  last: HuntOutcome | null;
};

export type RecheckResult =
  | { ok: true; capture: CaptureResult; offer: Offer; claims: ClaimSet | null; merchantKey: string; demoStore: boolean; checkedAt: Instant }
  | { ok: false; message: string };

export const HUNT_FAILED_COPY = {
  no_selection_port: 'reading a selection is not available here',
  checkout_changed: 'the page changed since it was checked (or the selection was read from a changed page). Press \u201cCheck this page\u201d on the checkout first, then select the text again',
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
      /** Candidate tests from the bundled pack for THIS offer (null: no pack, no intent, or it does not apply). */
      packTests: PackTests | null;
      /**
       * F26: a pack for THIS merchant/plan/region that was NOT used because its validTo has passed
       * (by the page's read time or by the controller clock). Identity only; packTests is then null.
       */
      packNotUsed: PackNotUsed | null;
      /**
       * The engine could not check this offer with the confirmed requirements (fail closed): no
       * decision, total, plan or pack tests exist. null when a check ran (or no intent yet).
       */
      unavailable: EngineUnavailable | null;
      /** F03: one engine testPromise result per extracted promise sentence (max 3); [] = none found; null = not run. */
      promiseTests: PromiseTest[] | null;
      hunt: HuntState;
      /**
       * F19 (WP8b, ADR-0012): true once the checked document was left (navigation, reload, back or
       * tab close) AFTER the check finished. The result is kept for F08's Evidence Hunter, but
       * nothing watches that page any more, so it must never be presented as current. Only a fresh
       * check() resets it; it survives intent changes and Evidence Hunter selections.
       */
      unobserved?: boolean;
      /** F13/F32: what this check observed as selected, against the previous check of the same page. */
      selection: SelectionCheck;
    };

/**
 * F13/F32 (no page action ever): the option this check OBSERVED as selected on the page (null when no
 * single checked option was seen), compared with the previous user-initiated check of the same page.
 * A "Switch to X" suggestion from that check is kept in memory only, with its revision; it counts as
 * done only when X is observed selected at a different revision than the one the suggestion was made
 * at (revisions are content hashes and have no order) — never inferred.
 */
export type SelectionCheck = {
  observed: { optionId: string; label: string } | null;
  previous: { optionId: string | null; label: string | null; revision: string } | null;
  suggested: { optionId: string; label: string; revision: string } | null;
  /**
   * 'confirmed': the suggested option is observed selected at a different revision than the one the suggestion was made at; 'not_observed': a
   * suggestion exists but this check does not observe it selected; 'changed': no suggestion, but the
   * observed selection differs from the previous check; null: nothing to report.
   */
  status: 'confirmed' | 'not_observed' | 'changed' | null;
};

const SELECTED_NOT_OBSERVED = 'selected_option_not_observed';
function observedSelection(offer: Offer): { optionId: string; label: string } | null {
  if (offer.unsupported.includes(SELECTED_NOT_OBSERVED)) return null;
  const o = offer.options.find((x) => x.id === offer.selectedOptionId);
  return o ? { optionId: o.id, label: o.label } : null;
}
/** Pure: the selection check for a new capture, given the previous ready/stale state of the panel (if any). */
export function selectionCheck(prev: PanelState, capture: CaptureResult, offer: Offer): SelectionCheck {
  const observed = observedSelection(offer);
  if ((prev.phase !== 'ready' && prev.phase !== 'stale') || prev.capture.sanitizedUrl !== capture.sanitizedUrl) {
    return { observed, previous: null, suggested: null, status: null };
  }
  const was = observedSelection(prev.offer);
  const previous = { optionId: was?.optionId ?? null, label: was?.label ?? null, revision: prev.capture.revision };
  // A suggestion made on the previous check (its plan query recommended another option), or one still pending from before.
  const rec = prev.plan?.planSearch?.recommended ?? null;
  const fresh = rec && was && rec.optionId !== was.optionId
    ? { optionId: rec.optionId, label: prev.offer.options.find((o) => o.id === rec.optionId)?.label ?? rec.optionId, revision: prev.capture.revision }
    : null;
  const suggested = fresh ?? (prev.selection.status === 'not_observed' ? prev.selection.suggested : null);
  if (suggested) {
    const ok = observed !== null && observed.optionId === suggested.optionId && capture.revision !== suggested.revision;
    return { observed, previous, suggested, status: ok ? 'confirmed' : 'not_observed' };
  }
  const changed = (observed?.optionId ?? null) !== previous.optionId;
  return { observed, previous, suggested: null, status: changed ? 'changed' : null };
}

export type ControllerDeps = {
  capture: CapturePort; extract: ExtractPort; local: LocalModelPort | null;
  now: () => Instant; merchantKeyFor: (capture: CaptureResult) => string;
  selection?: SelectionPort | null;
  /** A pack already validated by the importer (bundled-pack.ts); its trust is the importer's. */
  pack?: LoadedPack | null;
  /** F26: a bundled pack rejected ONLY because its validTo had passed at load: identity and scope, no tests. */
  expiredPack?: ExpiredPack | null;
};

/** What the panel shows for pack tests: the pack identity plus packToEngineHints' own output. */
export type PackTests = {
  packId: string; version: string; trust: LoadedPack['trust']; digest: string;
  /** createdWith.provider (and developer tooling note) from the validated pack. */
  provider: LoadedPack['pack']['createdWith']['provider'];
  tooling?: string;
  /** F26: the validated pack's scope.observedAt (its build/observation time) and scope.validTo (absent = not stated). */
  builtAt: Instant; validTo?: Instant;
  /** F26: the controller clock reading these tests were computed at (the pack is aged by it). */
  now: Instant;
  hints: EngineHints;
};

/** F26: an out-of-date pack that was not used. No hints: none of its tests ran. */
export type PackNotUsed = Omit<PackTests, 'hints' | 'validTo'> & { validTo: Instant; reason: 'expired' };

/**
 * F21/F23: what the user's pack file import did. Identity only on success (never the file text);
 * fixed machine reasons on failure. An imported pack is ALWAYS 'imported-candidate'.
 */
export type PackImportOutcome =
  | {
    ok: true; packId: string; version: string; digest: string; trust: 'imported-candidate'; bytes: number;
    merchantKey: string; validTo: Instant | null; builtAt: Instant;
    /** A reviewState the file claimed (e.g. a forged 'reviewed'); ignored for trust. */
    ignoredReviewState: string | null;
  }
  | { ok: false; reasons: string[] };

/**
 * Why the engine refused to check (fixed reasons, never error text): 'horizon_ended' — the period
 * the user asked to check has ended by the controller clock; 'input_rejected' — any other input the
 * engine does not accept.
 */
export type EngineUnavailable = { reason: 'horizon_ended' | 'input_rejected' };

type Computed = { verify: EngineDecision | null; plan: EngineDecision | null; total: TrueTotal | null; packTests: PackTests | null; packNotUsed: PackNotUsed | null; cancelAt: Instant | null; promiseTests: PromiseTest[] | null; unavailable: EngineUnavailable | null };

/** Most promise sentences tested per page (each runs three engine plans); same as the web preview. */
export const MAX_PROMISES = 3;

type Answer = { fieldId: string; value: unknown; evidence: Evidence };

/**
 * ADR-006: N1 is English-only in H (the session is created with expectedInputs languages ['en']).
 * A BCP 47 tag whose primary subtag is 'en' (en, en-GB, en-US); anything else, including 'und'
 * (no usable lang attribute), never reaches the model.
 */
export const isEnglishTag = (tag: string): boolean => /^en(?:-|$)/i.test(tag);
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
  /** The last ready result (kept in panel memory only; never stored). */
  #lastResult: PanelState | null = null;
  #listeners = new Set<(s: PanelState) => void>();
  #run = 0;
  #currentRevision: string | null = null;
  #unsub: (() => void) | null = null;
  #intent: Intent | null = null;
  /**
   * F21: the region the user chose in the confirmed intent. Kept HERE only, for the pack scope
   * check; #intent (and so panel state, receipts, every engine input) never carries it (review #5).
   */
  #region: string | undefined = undefined;
  #cancelAt: Instant | null = null;
  #answerSeq = 0;
  #answers: Answer[] = [];
  #huntSeq = 0;
  /** The pack whose tests run: the bundled one, or a user-imported candidate (this session only). */
  #pack: LoadedPack | null;
  #imported: Extract<PackImportOutcome, { ok: true }> | null = null;
  #importSeq = 0;

  constructor(deps: ControllerDeps) {
    this.#deps = deps;
    this.#pack = deps.pack ?? null;
    this.#unsub = deps.capture.onRevisionChanged((rev) => this.#onRevision(rev));
  }

  get state(): PanelState { return this.#state; }
  /** Latest revision reported for the captured page (may be newer than the shown result). */
  get currentRevision(): string | null { return this.#currentRevision; }
  subscribe(fn: (s: PanelState) => void): () => void { this.#listeners.add(fn); fn(this.#state); return () => this.#listeners.delete(fn); }
  dispose(): void { this.#unsub?.(); this.#listeners.clear(); }
  /** F21/F23: the user-imported pack now in use (identity only), or null (bundled pack or none). */
  get importedPack(): Extract<PackImportOutcome, { ok: true }> | null { return this.#imported; }

  /**
   * F21/F23: use a pack FILE the user picked, for this panel session only (memory; nothing stored,
   * nothing sent). The shared importer re-checks size (≤ 256 KB, before decoding), strict schema,
   * schemaVersion, JCS digest, every quote/value against the pack's own source text and validTo by
   * this controller's clock. Trust is forced to 'imported-candidate' (never reviewed, never definite).
   * On success the imported pack replaces the bundled one and the shown result is recomputed (engine
   * only, no model); on failure nothing changes. A newer import supersedes an older one in flight.
   */
  async importPackFile(bytes: Uint8Array): Promise<PackImportOutcome> {
    const seq = ++this.#importSeq;
    let out: PackImportOutcome;
    try {
      const r = await importCandidatePack(bytes, { now: this.#deps.now() });
      out = r.ok
        ? {
          ok: true, packId: r.pack.packId, version: r.pack.version, digest: r.digest, trust: r.trust, bytes: r.bytes,
          merchantKey: r.pack.scope.merchantKey, validTo: r.pack.scope.validTo ?? null, builtAt: r.pack.scope.observedAt,
          ignoredReviewState: r.ignoredReviewState,
        }
        : { ok: false, reasons: r.reasons.slice(0, 10) };
      if (seq !== this.#importSeq) return { ok: false, reasons: ['superseded'] };
      if (r.ok && out.ok) {
        this.#pack = { pack: r.pack, trust: r.trust, digest: r.digest };
        this.#imported = out;
        this.#recomputePack();
      }
    } catch {
      out = { ok: false, reasons: ['import_failed'] };
    }
    return out;
  }

  /**
   * Drop any import still in flight without changing the pack in use (e.g. the user picked a file
   * that the view refused from its size alone): a superseded import is never applied unseen.
   */
  cancelPendingImport(): void { ++this.#importSeq; }

  /** Stop using the imported pack; the build's bundled pack (if any) is used again. */
  clearImportedPack(): void {
    ++this.#importSeq;
    if (!this.#imported) return;
    this.#imported = null;
    this.#pack = this.#deps.pack ?? null;
    this.#recomputePack();
  }

  #recomputePack(): void {
    const s = this.#state;
    if (s.phase === 'ready') this.#set({ ...s, ...this.#compute(s.offer, s.intent, s.capture, s.evidence) });
  }

  #set(s: PanelState): void {
    this.#state = s;
    // Memory only: the last READY result, for F13/F32. Never the stale copy: a page change (such as
    // the user selecting another option) turns ready into stale with plan:null, which would drop the
    // suggestion made at the previous check (review B2).
    if (s.phase === 'ready') this.#lastResult = s;
    for (const l of this.#listeners) l(s);
  }

  #onRevision(rev: string): void {
    this.#currentRevision = rev;
    this.#run++; // invalidate any in-flight check
    const s = this.#state;
    if (s.phase === 'capturing' || s.phase === 'extracting') { this.#set({ phase: 'interrupted' }); return; }
    if ((s.phase === 'ready' || s.phase === 'stale') && s.capture.revision !== rev) {
      this.#set({ ...s, phase: 'stale', verify: s.verify ? evaluateStale(s, this.#deps.now()) : null, plan: null, packTests: null, packNotUsed: null, promiseTests: null, unavailable: null });
    }
  }

  /**
   * F19 (WP8b): the checked document was left after the check finished (a page-left notice for the
   * accepted revision, which the panel does not forward as a change in phase ready/stale; see
   * page-left-filter.ts). Keep the result and the hunt, but mark it no longer observed. Does not
   * bump the run (no check is in flight to discard) and never makes a result more definite.
   */
  markUnobserved(): void {
    const s = this.#state;
    if ((s.phase === 'ready' || s.phase === 'stale') && s.unobserved !== true) this.#set({ ...s, unobserved: true });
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
    if (this.#deps.local && !isEnglishTag(capture.language)) {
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
    const hunt: HuntState = { checkout: capture, applied: [], busy: false, pending: null, last: null };
    const selection = selectionCheck(this.#lastResult ?? { phase: 'idle' }, capture, compiled.offer);
    const base = { capture, offer: compiled.offer, evidence: compiled.evidence, extraction, intent: this.#intent, cancelAt: null, hunt, selection };
    this.#set({ phase: 'ready', ...base, unobserved: false, ...this.#compute(compiled.offer, this.#intent, capture, compiled.evidence) });
  }

  /** Confirmed intent changed or what-if (F02): engine only, no model call. */
  setIntent(intent: Intent | null): void {
    if (intent && intent.explicitlyConfirmed !== true) throw new Error('intent must be explicitly confirmed');
    this.#region = intent?.region;
    intent = intent ? withoutRegion(intent) : null;
    this.#intent = intent;
    const s = this.#state;
    if (s.phase === 'ready') this.#set({ ...s, intent, ...this.#compute(s.offer, intent, s.capture, s.evidence) });
    if (s.phase === 'stale') this.#set({ ...s, intent });
  }

  /** FutureLab (F02): try a cancellation request time; engine only. */
  setCancelAt(at: Instant | null): void {
    this.#cancelAt = at;
    const s = this.#state;
    if (s.phase === 'ready') this.#set({ ...s, ...this.#compute(s.offer, s.intent, s.capture, s.evidence) });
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
    const evidence = [...s.evidence, ev];
    this.#set({ ...s, offer, evidence, ...this.#compute(offer, s.intent, s.capture, evidence) });
    return true;
  }

  /**
   * F08 Evidence Hunter, step 1: "Use selected text". Reads ONLY the current selection of the
   * checked tab and shows it for confirmation (review #5: the page itself can change or make a
   * selection, so the user must see the exact text before it is used). Nothing is applied yet.
   */
  async previewSelection(): Promise<void> {
    const s0 = this.#state;
    if (s0.phase !== 'ready' && s0.phase !== 'stale') return;
    const run = this.#run;
    const seq = ++this.#huntSeq;
    const checkout0 = s0.hunt.checkout;
    const alive = (): boolean => run === this.#run && seq === this.#huntSeq;
    const finish = (patch: Partial<HuntState>): void => {
      if (!alive()) return;
      const s = this.#state;
      if ((s.phase === 'ready' || s.phase === 'stale') && s.hunt.checkout === checkout0) this.#set({ ...s, hunt: { ...s.hunt, busy: false, ...patch } });
    };
    this.#set({ ...s0, hunt: { ...s0.hunt, busy: true, last: null, pending: null } });
    const port = this.#deps.selection;
    if (!port) { finish({ last: { kind: 'failed', message: HUNT_FAILED_COPY.no_selection_port } }); return; }
    let sel: SelectionResult;
    try { sel = await port.read('selection'); } catch (e) {
      finish({ last: { kind: 'failed', message: e instanceof Error ? e.message : HUNT_FAILED_COPY.combine } }); return;
    }
    if (sel.status === 'ok' && sel.selection) finish({ pending: sel as AppliedSelection['selection'] });
    else finish({ last: { kind: 'no_text', status: sel.status === 'ok' ? 'no_selection' : sel.status } });
  }

  /** Step 2a: the user declined the text shown. */
  cancelSelection(): void {
    const s = this.#state;
    if ((s.phase === 'ready' || s.phase === 'stale') && s.hunt.pending) this.#set({ ...s, hunt: { ...s.hunt, pending: null, last: { kind: 'cancelled' } } });
  }

  /**
   * Step 2b: the user confirmed the text shown. Judges its scope against the checkout and — only
   * when it applies — re-runs the rules extractor and compiler on checkout + text, then the engine.
   * Never opens a URL; no model. Never re-reads the page (review #2):
   *  - same page revision as the checkout → combined as checkout text;
   *  - same address but a different revision (the page changed, incl. hash/query route changes or an
   *    opened terms section) → refused: the user presses "Check this page" first;
   *  - another address → combined as text from another page of the site, only while the checkout
   *    result is not STALE.
   */
  async applySelection(): Promise<void> {
    const s0 = this.#state;
    if ((s0.phase !== 'ready' && s0.phase !== 'stale') || !s0.hunt.pending) return;
    const picked = s0.hunt.pending;
    const run = this.#run;
    const seq = ++this.#huntSeq;
    const checkout0 = s0.hunt.checkout;
    const alive = (): boolean => run === this.#run && seq === this.#huntSeq;
    const finish = (last: HuntOutcome): void => {
      if (!alive()) return;
      const s = this.#state;
      if ((s.phase === 'ready' || s.phase === 'stale') && s.hunt.checkout === checkout0) this.#set({ ...s, hunt: { ...s.hunt, busy: false, pending: null, last } });
    };
    this.#set({ ...s0, hunt: { ...s0.hunt, busy: true } });
    const quote = picked.selection.text;
    const samePage = picked.revision === checkout0.revision;
    if (!samePage && (picked.sanitizedUrl === checkout0.sanitizedUrl || s0.phase === 'stale')) { finish({ kind: 'failed', message: HUNT_FAILED_COPY.checkout_changed }); return; }
    const base = checkout0;

    const prior = s0.hunt.applied;
    const before = await this.#compileCombined(base, prior);
    if (!alive()) return;
    if (typeof before === 'string') { finish({ kind: 'failed', message: HUNT_FAILED_COPY[before] }); return; }
    const judged = judgeSelection(picked, before.offer);
    if (judged.applicability !== 'applies') {
      finish({ kind: 'not_used', quote, reasons: judged.findings.length ? judged.findings.map(findingText) : ['It is not clear that it applies to this checkout.'] });
      return;
    }
    const sourceKind: AppliedSelection['sourceKind'] = samePage ? 'checkout' : 'policy';
    const applied: AppliedSelection[] = [
      ...prior.filter((a) => a.selection.selection.evidenceId !== picked.selection.evidenceId),
      { selection: picked, sourceKind, scope: judged.scope },
    ];
    const after = await this.#compileCombined(base, applied);
    if (!alive()) return;
    if (typeof after === 'string') { finish({ kind: 'failed', message: HUNT_FAILED_COPY[after] }); return; }
    const selId = picked.selection.evidenceId;
    if (!fieldDescriptors(after.offer).some((d) => refsOf(d.fact).includes(selId))) { finish({ kind: 'no_term', quote }); return; }

    // Earlier typed answers (user reports, review #4): kept where the page still leaves the field
    // open; where the page text now states the field, a DIFFERENT note becomes a conflict (never
    // silently replaced) and an equal note is kept as an extra citation.
    let offer = after.offer;
    const evidence = [...after.evidence];
    const noteConflicts: string[] = [];
    for (const a of this.#answers) {
      const d = fieldDescriptors(offer).find((x) => x.id === a.fieldId);
      if (!d) continue;
      const userRef = { evidenceId: a.evidence.id, quote: a.evidence.normalizedText };
      const f = d.fact;
      let next: Fact<unknown> | null = null;
      if (f.kind === 'unknown' || f.kind === 'alternatives') next = { kind: 'observed', value: a.value, refs: [userRef] };
      else if ((f.kind === 'observed' || f.kind === 'derived') && JSON.stringify(f.value) !== JSON.stringify(a.value)) {
        next = { kind: 'conflict', refs: [...f.refs.slice(0, 7), userRef], reason: 'your note and the merchant text disagree' };
        noteConflicts.push(a.fieldId);
      } else if (f.kind === 'conflict') {
        next = { ...f, refs: [...f.refs.slice(0, 7), userRef] };
        noteConflicts.push(a.fieldId);
      } else if (f.kind === 'not_applicable') {
        next = { kind: 'conflict', refs: [...f.refs.slice(0, 7), userRef], reason: 'your note and the merchant text disagree' };
        noteConflicts.push(a.fieldId);
      }
      if (!next) continue;
      offer = d.replace(offer, next);
      evidence.push({ ...a.evidence, revision: after.capture.revision });
    }
    const s = this.#state;
    if (s.phase !== 'ready' && s.phase !== 'stale') return;
    const target = huntTarget(s0.verify, s0.plan);
    const targetFact = target ? fieldDescriptors(offer).find((d) => d.id === target.field)?.fact : undefined;
    const effect = targetFact && refsOf(targetFact).includes(selId) ? (targetFact.kind === 'conflict' ? 'conflict' : 'answered') : 'not_answered';
    const conflicts = fieldDescriptors(offer).filter((d) => d.fact.kind === 'conflict' && refsOf(d.fact).includes(selId)).map((d) => d.id);
    const last: HuntOutcome = {
      kind: 'used', quote, sourceKind, field: target?.field ?? null, effect, conflicts,
      noteConflicts: [...new Set(noteConflicts)], rulesOnly: s0.extraction.source === 'on_device',
    };
    this.#currentRevision = after.capture.revision;
    this.#set({
      phase: 'ready', capture: after.capture, offer, evidence, extraction: RULES_ONLY, intent: s.intent, selection: s.selection,
      hunt: { checkout: base, applied, busy: false, pending: null, last }, unobserved: s.unobserved === true, ...this.#compute(offer, s.intent, after.capture, evidence),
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

  /**
   * Every recompute models a purchase made NOW, so the purchase moment moves forward between
   * recomputes. A FutureLab request time is chosen against the purchase moment shown at the time
   * (its earliest value is that purchase moment, e.g. unticking "Don't cancel" at hour 0), so a
   * request that the clock has since overtaken means "at purchase": it is modeled at the new
   * purchase moment, never passed to the engine as a request before purchase (an EngineInputError
   * that made the whole check UNAVAILABLE). `cancelAt` returned is the request actually modeled.
   */
  #compute(offer: Offer, intent: Intent | null, capture: CaptureResult, evidence: readonly Evidence[]): Computed {
    if (!intent) return { verify: null, plan: null, total: null, packTests: null, packNotUsed: null, cancelAt: this.#cancelAt, promiseTests: null, unavailable: null };
    const now = this.#deps.now();
    const input = { offer, intent, now };
    const cancelAt = this.#cancelAt !== null && epochSec(this.#cancelAt) < epochSec(now) ? now : this.#cancelAt;
    const plan = { optionId: offer.selectedOptionId, addOnIds: offer.addOns.filter((a) => a.initiallySelected).map((a) => a.id), purchaseAt: now, cancelRequestAt: cancelAt };
    let base: Omit<Computed, 'packTests' | 'packNotUsed' | 'promiseTests' | 'unavailable'>;
    try {
      base = { verify: evaluate({ ...input, plans: [plan] }), plan: exitPlanFor(input), total: trueTotal(input), cancelAt };
    } catch {
      // EngineInputError: the compiled offer/intent is outside what the engine accepts. Fail closed (no pack tests either).
      // The UNAVAILABLE decision itself goes through the same input validation, so it can throw too
      // (e.g. the checked period has ended): then there is no decision at all, and `unavailable` says
      // why. Either way nothing is computed: no total, plan, pack tests or promise tests.
      const unavailable: EngineUnavailable = { reason: epochSec(intent.horizonEnd) <= epochSec(now) ? 'horizon_ended' : 'input_rejected' };
      let verify: EngineDecision | null;
      try { verify = evaluate({ ...input, unavailable: true }); } catch { verify = null; }
      return { verify, plan: null, total: null, packTests: null, packNotUsed: null, cancelAt, promiseTests: null, unavailable };
    }
    // F21: the pack's scope is judged against the offer plus the region the user confirmed (local only).
    const scoped = packScopeOffer(offer, this.#region);
    const notUsed = scoped ? this.#packNotUsed(scoped, now) : null;
    return { ...base, packTests: notUsed || !scoped ? null : this.#packTests(scoped, intent, now, offer.scope.region), packNotUsed: notUsed, promiseTests: promiseTestsFor(offer, intent, now, capture, evidence), unavailable: null };
  }

  /**
   * F26: the pack (validated, or rejected at load only for staleness) is for this merchant, plan
   * and region, but its validTo has passed — by the page's read time (offer.scope.observedAt) or by
   * the controller clock — under the shared exclusive rule (domain validToReached). It is then shown
   * as out of date and NONE of its tests run. Any other scope mismatch → null (no pack shown).
   */
  #packNotUsed(offer: Offer, now: Instant): PackNotUsed | null {
    const p = this.#pack;
    const id = p
      ? { packId: p.pack.packId, version: p.pack.version, trust: p.trust, digest: p.digest, scope: p.pack.scope, provider: p.pack.createdWith.provider, tooling: p.pack.createdWith.provider === 'developer-authored' ? p.pack.createdWith.tooling : undefined }
      : this.#imported ? null : this.#deps.expiredPack ?? null;
    if (!id) return null;
    const sc: SourceScope = id.scope;
    if (sc.validTo === undefined) return null;
    const { mismatch } = scopeCheck(sc, offer.scope);
    if (mismatch === 'merchant' || mismatch === 'plan' || mismatch === 'region') return null;
    // No validated pack means `id` is the load-time expired identity: expired by construction.
    const expired = !p || mismatch === 'expired' || validToReached(sc.validTo, now);
    if (!expired) return null;
    return {
      packId: id.packId, version: id.version, trust: id.trust, digest: id.digest, provider: id.provider, ...(id.tooling !== undefined ? { tooling: id.tooling } : {}),
      builtAt: sc.observedAt, validTo: sc.validTo, now, reason: 'expired',
    };
  }

  /**
   * F01/F23: run the pack's candidate tests against the confirmed intent, beside the baseline.
   * Only for an offer the pack's scope applies to (merchant, plan, region, validity); otherwise
   * nothing is applied. Any failure → no pack tests (never a changed decision).
   */
  #packTests(offer: Offer, intent: Intent, now: Instant, ownRegion: string | undefined): PackTests | null {
    const p = this.#pack;
    if (!p || scopeCheck(p.pack.scope, offer.scope).applicability === 'does_not_apply') return null;
    // F26 expiry needs no check here: #compute calls this only when #packNotUsed returned null,
    // which (scope agreeing) means validTo has not been reached by `now`; packToEngineHints also
    // refuses an expired pack by `now` (tested in packages/extract/test/pack-hints.test.ts).
    try {
      // The scope check above and inside packToEngineHints sees the user's region; the engine runs it
      // makes get the offer's OWN region (normally none) and an intent without one (review #5).
      const own = ownRegion;
      const strip = (i: HintEngineInput): HintEngineInput => ({ ...i, intent: withoutRegion(i.intent), offer: withRegion(i.offer, own) });
      const hints = packToEngineHints({
        pack: p.pack, trust: p.trust, offer, intent: withoutRegion(intent), now, zone: 'UTC',
        engine: { evaluate: (i) => evaluate(strip(i)), planExits: (i) => planExits(strip(i)) },
      });
      if (hints.applicability === 'does_not_apply') return null;
      const cw = p.pack.createdWith;
      const sc = p.pack.scope;
      return {
        packId: p.pack.packId, version: p.pack.version, trust: p.trust, digest: p.digest, provider: cw.provider, ...(cw.provider === 'developer-authored' ? { tooling: cw.tooling } : {}),
        builtAt: sc.observedAt, ...(sc.validTo !== undefined ? { validTo: sc.validTo } : {}), now, hints,
      };
    } catch { return null; }
  }
}

/**
 * F21: the offer as the pack scope check sees it. The region comes ONLY from the user's confirmed
 * intent (never inferred from IP, locale or the page) and is used here, on this device, to decide
 * whether a region-scoped public pack applies. No region stated → the offer keeps no region, so a
 * region-scoped pack stays 'unknown' and its facts are never merged (fail closed). A region the page
 * itself states that disagrees with the user's → null: the pack is not applied at all (never guessed).
 * Only the pack check uses this; the decision, total and exit plan use the compiled offer unchanged.
 */
export function packScopeOffer(offer: Offer, region: string | undefined): Offer | null {
  const r = region;
  if (r === undefined) return offer;
  if (offer.scope.region !== undefined) return offer.scope.region === r ? offer : null;
  return { ...offer, scope: { ...offer.scope, region: r } };
}

/** The intent without the user's region (it is used only for the local pack scope check). */
export function withoutRegion(i: Intent): Intent {
  if (i.region === undefined) return i;
  const rest: Intent = { ...i };
  delete rest.region;
  return rest;
}
/** The offer with scope.region set to `region` (or removed when undefined). */
function withRegion(o: Offer, region: string | undefined): Offer {
  if (o.scope.region === region) return o;
  const scope = { ...o.scope };
  if (region === undefined) delete scope.region; else scope.region = region;
  return { ...o, scope };
}

/**
 * F03: exact "cancel anytime" sentences from the capture's evidence (rules, no model), at most
 * MAX_PROMISES, each tested by the pure engine. Any failure (EngineInputError: the offer/intent is
 * outside what the engine accepts) omits the section — never a guessed or partial result.
 */
function promiseTestsFor(offer: Offer, intent: Intent, now: Instant, capture: CaptureResult, evidence: readonly Evidence[]): PromiseTest[] | null {
  try {
    return extractPromises(capture, evidence).promises.slice(0, MAX_PROMISES)
      .map((p) => testPromise({ offer, intent, now, zone: 'UTC', promise: { kind: p.kind, ref: p.ref } }));
  } catch { return null; }
}

function evaluateStale(s: Extract<PanelState, { phase: 'ready' | 'stale' }>, now: Instant): EngineDecision | null {
  if (!s.intent) return null;
  // Same validation as any engine call (e.g. the checked period may have ended since): fail closed.
  try { return evaluate({ offer: s.offer, intent: s.intent, now, zone: 'UTC', stale: true }); } catch { return null; }
}

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
