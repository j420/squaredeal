/**
 * F22 "Download run log (synthetic only)": a reproducible, persisted record of ONE studio run
 * (C1 + C2 on one allowlisted synthetic public document), in the exact RunLog shape replayed by
 * packages/extract/test/c2-replay.ts and checked by evidence/schema/validate-harness-report.mjs.
 *
 * Built only from what the adapter actually returned (CloudRun): the raw envelopes, the outcome
 * source, model id, prompt ids/versions, durations and the studio validator's accepted/rejected
 * verdicts with reasons. It never contains request headers, API keys, App Check tokens, Firebase
 * config or free-text error details (failure reasons are the fixed InferenceFailure enum).
 *
 * Honesty rules:
 *  - The adapter kind is decided by the caller from the object itself (a PublicCloudModel instance →
 *    'firebase-ai-logic'; anything else → 'fake'). A fake adapter is ALWAYS written as harness
 *    'ci-fake-adapter', inferenceSource 'fake_adapter', sdk none, label 'fake adapter, not real
 *    inference' — there is no input that makes it claim G0c or in_cloud.
 *  - A real run copies inferenceSource from the outcome as returned. An ok run whose source is not
 *    in_cloud is recorded as failed ('source_not_in_cloud'), never as a pass.
 *  - `observed` holds the counts the studio's own validator produced; it is NOT the owner-reviewed
 *    `expected` pin set (the owner adds `expected` after reviewing a real run; see
 *    packages/extract/test/fixtures/c2-real-envelope/README.md).
 */
import type { InferenceOutcome, Instant } from '@sd/domain';
import type { CloudRun } from './logic.js';
import type { ClauseFactValidation, ScenarioValidation } from './deps.js';

/** The firebase JS SDK version the studio is built with (pinned in apps/web/package.json; a unit test keeps them equal). */
export const FIREBASE_SDK_VERSION = '13.4.0';
export const FAKE_LABEL = 'fake adapter, not real inference';
export const FAKE_MODEL_ID = 'fake-model-not-real-inference';

export type AdapterKind = 'firebase-ai-logic' | 'fake';
type Tally = { accepted: number; rejected: Record<string, number> };

export type StudioRunLog = {
  label: string;
  about: string;
  report: Record<string, unknown>;
  docId: string;
  now: Instant;
  /** Raw envelopes exactly as the adapter returned them (null when that call failed). */
  c1: unknown;
  c2: unknown;
  /** What the studio validator decided for this run (not owner-reviewed pins). */
  observed: { c1: Tally; c2: Tally };
};

export type RunLogFile = { ok: true; filename: string; json: string; log: StudioRunLog } | { ok: false; reason: 'no_runs' | 'run_document_mismatch' };

const tally = (rs: readonly { ok: boolean; reasons: readonly string[] }[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const v of rs) if (!v.ok) for (const r of v.reasons) out[r] = (out[r] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
};
const rejectedCount = (t: Record<string, number>): number => Object.values(t).reduce((a, b) => a + b, 0);
const envelope = (o: InferenceOutcome<unknown>): unknown => (o.ok ? o.value : null);

/** Maps an outcome source to the harness enum; anything unexpected is 'unknown'. */
function harnessSource(o: InferenceOutcome<unknown>): 'in_cloud' | 'on_device' | 'unknown' {
  return o.source === 'in_cloud' || o.source === 'on_device' ? o.source : 'unknown';
}

export function buildRunLog(adapter: AdapterKind, c1: CloudRun<ClauseFactValidation> | null, c2: CloudRun<ScenarioValidation> | null): RunLogFile {
  if (!c1) return { ok: false, reason: 'no_runs' };
  if (c2 && c2.docId !== c1.docId) return { ok: false, reason: 'run_document_mismatch' };
  const fake = adapter !== 'firebase-ai-logic';
  const last = c2 ?? c1;
  const c1Tally: Tally = { accepted: c1.validation?.accepted.length ?? 0, rejected: c1.validation ? tally(c1.validation.facts) : {} };
  const c2Tally: Tally = { accepted: c2?.validation?.accepted.length ?? 0, rejected: c2?.validation ? tally(c2.validation.verdicts) : {} };

  // Outcome of the run as a whole: the first failed call decides; a real ok run must be in_cloud.
  const failed = !c1.outcome.ok ? c1.outcome : c2 && !c2.outcome.ok ? c2.outcome : null;
  let outcome: 'ok' | 'failed' = failed ? 'failed' : 'ok';
  let failureReason: string | null = failed && !failed.ok ? failed.reason : null;
  const source = fake ? 'fake_adapter' : harnessSource(last.outcome);
  if (!fake && outcome === 'ok' && (source !== 'in_cloud' || (c2 && harnessSource(c1.outcome) !== 'in_cloud'))) {
    outcome = 'failed'; failureReason = 'source_not_in_cloud';
  }
  const report: Record<string, unknown> = {
    schemaVersion: 1,
    harness: fake ? 'ci-fake-adapter' : 'G0c-cloud-policy',
    inferenceSource: source,
    modelId: fake ? FAKE_MODEL_ID : last.modelId,
    sdk: fake ? { name: 'none', version: 'none' } : { name: 'firebase', version: FIREBASE_SDK_VERSION },
    timestamp: last.receivedAt,
    syntheticOnly: true,
    promptId: last.promptId,
    promptVersion: last.promptVersion,
    outcome,
    failureReason,
    ...(last.outcome.ok ? { durationMs: Math.max(0, Math.min(600000, Math.round(last.outcome.durationMs))) } : {}),
    counts: c2 ? { accepted: c2Tally.accepted, rejected: rejectedCount(c2Tally.rejected) } : { accepted: c1Tally.accepted, rejected: rejectedCount(c1Tally.rejected) },
    inputDocIds: [c1.docId],
    notes: fake
      ? `${FAKE_LABEL}: test-only replies, validated by the real studio validator.`
      : 'Policy studio run on an allowlisted synthetic public document. Pins not yet reviewed by the owner.',
  };
  const log: StudioRunLog = {
    label: fake ? FAKE_LABEL : 'Firebase AI Logic run from the policy studio, synthetic allowlisted input (pins not reviewed)',
    about: 'Persisted policy-studio run log (F22). c1/c2 are the envelopes exactly as the adapter returned them; observed is what the studio validator decided. No request headers or credentials are recorded.',
    report,
    docId: c1.docId,
    now: last.receivedAt,
    c1: envelope(c1.outcome),
    c2: c2 ? envelope(c2.outcome) : null,
    observed: { c1: c1Tally, c2: c2Tally },
  };
  const stamp = last.receivedAt.replace(/[-:]/g, '').replace(/Z$/, 'z');
  return { ok: true, filename: `${fake ? 'fake-adapter-' : 'g0c-'}runlog-${c1.docId}-${stamp}.json`, json: `${JSON.stringify(log, null, 2)}\n`, log };
}
