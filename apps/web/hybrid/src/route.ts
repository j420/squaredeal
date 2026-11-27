/**
 * D1 hybrid route orchestration, UI-free and testable with an injected generator.
 *
 *   fixture id ─► registry ─► exact payload ─► build-time SHA-256 allowlist ─✗─► rejected (no call)
 *                                                     │ ok
 *                                                     ▼
 *                        Firebase AI Logic PREFER_ON_DEVICE (or ONLY_IN_CLOUD for comparison)
 *                                                     │ proposal (untrusted) + SDK inferenceSource
 *                                                     ▼
 *          validateProposal (schema, exact quote, scope, value re-derived from the quote)
 *                                                     ▼
 *   rules-only claims ─► compile ─► pure engine  vs  rules + validated model claims ─► compile ─► engine
 *
 * Nothing here creates model output: every displayed proposal comes from a real generate() result.
 * The deterministic outcome is computed by @sd/extract + @sd/engine on every run.
 */
import type { DecisionState, InferenceOutcome, Instant, Offer, OfferProposal, ResultSource } from '@sd/domain';
import { evaluate, type EngineDecision } from '@sd/engine';
import { buildN1Payload, compileOffer, mergeRulesAndModel, N1_EXTRACT_PROMPT, rulesClaims, validateProposal, type ClaimSet, type Rejection } from '@sd/extract';
import { fixtureAllowed, sha256Hex, type HybridFixtureInput, type HybridMode, type HybridPromptSpec } from '@sd/ai-cloud';
import { HYBRID_FIXTURE_ALLOWLIST, type FixtureAllowlist } from './allowlist.js';
import type { HybridFixture } from './fixtures.js';

/** The same N1 prompt text and schema the private extension uses on device; here only fixtures are sent. */
export const HYBRID_PROMPT: HybridPromptSpec<OfferProposal> = N1_EXTRACT_PROMPT;

export type HybridGenerator = {
  readonly modelId: string;
  generate<T>(p: HybridPromptSpec<T>, input: HybridFixtureInput, mode: HybridMode): Promise<InferenceOutcome<T>>;
};

/** Exactly the text sent to the model (same envelope as the private on-device adapter). */
export function fixturePayload(f: HybridFixture): string {
  return JSON.stringify({ untrusted_records: buildN1Payload(f.capture).input });
}

/** Digest of the whole fixture (capture used for validation, intent, clock, plan). */
export function fixtureDigestInput(f: HybridFixture): string {
  return JSON.stringify({ id: f.id, capture: f.capture, intent: f.intent, now: f.now, cancelRequestAt: f.cancelRequestAt });
}

export type FixtureCheck =
  | { ok: true; payload: string; payloadSha256: string; fixtureSha256: string }
  | { ok: false; reason: 'unknown_fixture' | 'payload_digest_mismatch' | 'fixture_digest_mismatch'; payloadSha256: string | null; fixtureSha256: string | null };

/** Both the exact payload and the whole fixture must match the build-time allowlist entry for its id. */
export async function verifyFixture(f: HybridFixture, allowlist: FixtureAllowlist = HYBRID_FIXTURE_ALLOWLIST): Promise<FixtureCheck> {
  const entry = Object.hasOwn(allowlist, f.id) ? allowlist[f.id] : undefined;
  if (!entry) return { ok: false, reason: 'unknown_fixture', payloadSha256: null, fixtureSha256: null };
  const payload = fixturePayload(f);
  const [payloadSha256, fixtureSha256] = await Promise.all([sha256Hex(payload), sha256Hex(fixtureDigestInput(f))]);
  if (!(await fixtureAllowed({ [f.id]: entry.payload }, { fixtureId: f.id, payload }))) return { ok: false, reason: 'payload_digest_mismatch', payloadSha256, fixtureSha256 };
  if (fixtureSha256 !== entry.fixture) return { ok: false, reason: 'fixture_digest_mismatch', payloadSha256, fixtureSha256 };
  return { ok: true, payload, payloadSha256, fixtureSha256 };
}

// ── deterministic outcome ─────────────────────────────────────────────────────────────────────

export type EngineView = { state: DecisionState | null; note: string | null; decision: EngineDecision | null; offer: Offer | null };

function merchantKeyFor(f: HybridFixture): string {
  try { return new URL(f.capture.sanitizedUrl).host.slice(0, 120) || 'unknown-merchant'; } catch { return 'unknown-merchant'; }
}

/** Compile claims for this fixture and run the pure engine on its fixed intent and plan. */
export async function engineOutcome(f: HybridFixture, claims: ClaimSet): Promise<EngineView> {
  let offer: Offer;
  try {
    offer = (await compileOffer(claims, f.capture, { now: f.now, merchantKey: merchantKeyFor(f), zone: 'UTC' })).offer;
  } catch { return { state: null, note: 'No checkout terms could be compiled from these facts.', decision: null, offer: null }; }
  const input = { offer, intent: f.intent, now: f.now };
  const plan = { optionId: offer.selectedOptionId, addOnIds: offer.addOns.filter((a) => a.initiallySelected).map((a) => a.id), purchaseAt: f.now, cancelRequestAt: f.cancelRequestAt };
  try {
    const decision = evaluate({ ...input, plans: [plan] });
    return { state: decision.state, note: null, decision, offer };
  } catch {
    // EngineInputError: outside what the engine accepts. Fail closed, as the extension panel does.
    try { const decision = evaluate({ ...input, unavailable: true }); return { state: decision.state, note: 'The engine could not model this offer.', decision, offer }; } catch {
      return { state: null, note: 'The engine could not model this offer.', decision: null, offer };
    }
  }
}

const EMPTY: ClaimSet = mergeRulesAndModel(null, null);

/** Rules-only baseline (no model of any kind). */
export async function baselineOutcome(f: HybridFixture): Promise<{ claims: ClaimSet; engine: EngineView }> {
  const claims = rulesClaims(f.capture) ?? EMPTY;
  return { claims, engine: await engineOutcome(f, claims) };
}

// ── model proposal vs deterministic rules, per field ─────────────────────────────────────────

const OPTION_FIELDS = ['dueNow', 'trialDays', 'recurringAmount', 'recurringPeriod', 'fixedChargeCount', 'fixedChargeAmount', 'quantity', 'extraFeesIncluded'] as const;
const CANCEL_FIELDS = ['effectiveOn', 'processingMaxHours', 'accessEnd', 'deadline'] as const;

export type Agreement = 'agree' | 'disagree' | 'model_only' | 'rules_only' | 'model_rejected';
export type FieldRow = {
  /** Option label (from the capture) or "Cancellation". */
  scope: string;
  field: string;
  rules: string | null;
  model: string | null;
  modelQuote: string | null;
  rejectReason: string | null;
  agreement: Agreement;
};

type Stated = { status: 'stated'; value: unknown; cite: { evidenceId: string; quote: string } } | { status: 'not_stated' };
const show = (p: Stated | undefined): string | null => (p && p.status === 'stated' ? String(p.value) : null);
const distinct = (cs: readonly { value: unknown }[]): string[] => [...new Set(cs.map((c) => String(c.value)))];
const rulesText = (cs: readonly { value: unknown }[] | undefined): string | null => (cs && cs.length > 0 ? distinct(cs).join(' / ') : null);

function row(scope: string, field: string, rules: string | null, raw: Stated | undefined, accepted: Stated | undefined, reject: string | null): FieldRow | null {
  const model = show(raw);
  if (model === null && rules === null) return null;
  const quote = raw && raw.status === 'stated' ? raw.cite.quote : null;
  let agreement: Agreement;
  if (model !== null && (reject !== null || !accepted || accepted.status !== 'stated')) agreement = 'model_rejected';
  else if (model !== null && rules !== null) agreement = model === rules ? 'agree' : 'disagree';
  else if (model !== null) agreement = 'model_only';
  else agreement = 'rules_only';
  return { scope, field, rules, model, modelQuote: quote, rejectReason: agreement === 'model_rejected' ? (reject ?? 'not_accepted') : null, agreement };
}

export function compareFields(f: HybridFixture, rules: ClaimSet, raw: OfferProposal, validated: OfferProposal | null, rejected: readonly Rejection[]): FieldRow[] {
  const reasonAt = (path: string): string | null => rejected.find((r) => r.path === path)?.reason ?? null;
  const labelOf = (evidenceId: string, fallback: string): string => f.capture.snippets.find((s) => s.evidenceId === evidenceId)?.text.slice(0, 60) ?? fallback;
  const rows: FieldRow[] = [];
  const seen = new Set<string>();
  raw.options.forEach((o, i) => {
    const ev = o.labelCite.evidenceId;
    if (seen.has(ev)) return;
    seen.add(ev);
    const dropped = rejected.find((r) => r.path.startsWith(`options[${i}].`) && r.reason.startsWith('option_dropped'))?.reason ?? null;
    const ro = rules.options.find((x) => x.labelCite.evidenceId === ev);
    const vo = validated?.options.find((x) => x.labelCite.evidenceId === ev);
    for (const k of OPTION_FIELDS) {
      const r = row(labelOf(ev, o.label), k, rulesText(ro?.[k]), o[k] as Stated, vo?.[k] as Stated | undefined, dropped ?? reasonAt(`options[${i}].${k}`));
      if (r) rows.push(r);
    }
  });
  for (const ro of rules.options) {
    if (seen.has(ro.labelCite.evidenceId)) continue;
    for (const k of OPTION_FIELDS) {
      const r = row(labelOf(ro.labelCite.evidenceId, ro.label), k, rulesText(ro[k]), undefined, undefined, null);
      if (r) rows.push(r);
    }
  }
  for (const k of CANCEL_FIELDS) {
    const r = row('Cancellation', k, rulesText(rules.cancellation[k]), raw.cancellation[k] as Stated, validated?.cancellation[k] as Stated | undefined, reasonAt(`cancellation.${k}`));
    if (r) rows.push(r);
  }
  return rows;
}

// ── one run ──────────────────────────────────────────────────────────────────────────────────

export type HybridRun =
  | { kind: 'rejected'; fixtureId: string; mode: HybridMode; check: Extract<FixtureCheck, { ok: false }> }
  | {
    kind: 'ran'; fixtureId: string; mode: HybridMode; modelId: string; receivedAt: Instant;
    payloadSha256: string;
    outcome: InferenceOutcome<OfferProposal>;
    /** Real SDK-reported source of a successful response (null when the call failed). */
    source: Extract<ResultSource, 'on_device' | 'in_cloud'> | null;
    validation: { ok: boolean; accepted: number; rejected: readonly Rejection[] } | null;
    rows: FieldRow[];
    baseline: EngineView;
    withModel: EngineView | null;
    sameOutcome: boolean | null;
  };

export const toInstant = (ms: number): Instant => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

function countStated(p: OfferProposal): number {
  let n = 0;
  for (const o of p.options) for (const k of OPTION_FIELDS) if (o[k].status === 'stated') n++;
  for (const k of CANCEL_FIELDS) if (p.cancellation[k].status === 'stated') n++;
  return n;
}

export async function runHybrid(gen: HybridGenerator, f: HybridFixture, mode: HybridMode, clock: () => number, allowlist: FixtureAllowlist = HYBRID_FIXTURE_ALLOWLIST): Promise<HybridRun> {
  const check = await verifyFixture(f, allowlist);
  // The allowlist check is the gate: a rejected fixture never reaches the generator.
  if (!check.ok) return { kind: 'rejected', fixtureId: f.id, mode, check };
  const outcome = await gen.generate(HYBRID_PROMPT, { fixtureId: f.id, payload: check.payload }, mode);
  const baseline = await baselineOutcome(f);
  const base = { kind: 'ran' as const, fixtureId: f.id, mode, modelId: gen.modelId, receivedAt: toInstant(clock()), payloadSha256: check.payloadSha256, outcome, baseline: baseline.engine };
  if (!outcome.ok) return { ...base, source: null, validation: null, rows: [], withModel: null, sameOutcome: null };
  const source = outcome.source === 'on_device' || outcome.source === 'in_cloud' ? outcome.source : null;
  if (source === null) return { ...base, source: null, validation: null, rows: [], withModel: null, sameOutcome: null };
  const v = validateProposal(outcome.value, f.capture);
  const rows = compareFields(f, baseline.claims, outcome.value, v.proposal, v.rejected);
  const validation = { ok: v.ok, accepted: v.proposal ? countStated(v.proposal) : 0, rejected: v.rejected };
  if (!v.ok || !v.proposal) return { ...base, source, validation, rows, withModel: null, sameOutcome: null };
  const withModel = await engineOutcome(f, mergeRulesAndModel(baseline.claims, v.proposal));
  return { ...base, source, validation, rows, withModel, sameOutcome: withModel.state !== null && baseline.engine.state !== null ? withModel.state === baseline.engine.state : null };
}
