/**
 * Two-lane provenance (F40/F23) and the content-free privacy meter (F39). The on-device label is
 * driven only by the `source` the adapter returned (read from the SDK response); missing or
 * contradictory metadata renders "Unknown source", and a cloud source can never get the device label.
 */
import type { InferenceFailure, InferenceOutcome, PackTrust, ResultSource } from '@sd/domain';
import { shortDigest } from './format.js';

export type LocalLaneInput =
  /** A local inference outcome as returned by the guarded adapter. */
  | { kind: 'inference'; outcome: Pick<InferenceOutcome<unknown>, 'ok' | 'source'> & { reason?: InferenceFailure; durationMs?: number } }
  /** The deterministic rules extractor ran (no AI). */
  | { kind: 'rules' }
  | { kind: 'not_run' };

export type LaneTone = 'device' | 'rules' | 'warning' | 'neutral';
export type LocalLaneView = { label: string; detail: string; tone: LaneTone; source: ResultSource | 'not_run' };

const FAILURE_COPY: Readonly<Record<InferenceFailure, string>> = {
  capability_missing: 'on-device AI isn’t available on this device, so it was never started',
  model_unavailable: 'the on-device model isn’t ready',
  source_mismatch: 'the result didn’t come from this device, so it was discarded',
  invalid_output: 'the model’s answer didn’t match the page text, so it was discarded',
  timeout: 'the model took too long',
  stale: 'the page changed while reading it',
  input_too_large: 'the page is too long for the on-device model',
  sdk_error: 'the on-device model reported an error',
};

export function localLaneView(input: LocalLaneInput | null | undefined): LocalLaneView {
  if (!input || input.kind === 'not_run') return { label: 'Not run yet', detail: 'Nothing has been read from this page yet.', tone: 'neutral', source: 'not_run' };
  if (input.kind === 'rules') return { label: 'Rules only', detail: 'Read on this device by fixed rules — no AI was used.', tone: 'rules', source: 'rules' };
  const o = input.outcome;
  if (!o.ok) {
    const why = o.reason ? FAILURE_COPY[o.reason] : 'the on-device model didn’t return a usable result';
    return { label: 'On-device AI unavailable', detail: `Not used: ${why}. Results come from fixed rules only, or aren’t available.`, tone: 'warning', source: o.source };
  }
  switch (o.source) {
    case 'on_device':
      return { label: 'Gemini Nano on this device', detail: `Page text was read on this device${o.durationMs !== undefined ? ` in ${Math.round(o.durationMs)} ms` : ''}.`, tone: 'device', source: 'on_device' };
    case 'rules':
      return { label: 'Rules only', detail: 'Read on this device by fixed rules — no AI was used.', tone: 'rules', source: 'rules' };
    case 'in_cloud':
      // Never shown with the device label (F40). The private adapter should have discarded this.
      return { label: 'Cloud — not expected here', detail: 'This result reports a cloud source. Private page text must stay on this device, so it should not be used.', tone: 'warning', source: 'in_cloud' };
    default:
      return { label: 'Unknown source', detail: 'The result didn’t say clearly where it was produced, so it isn’t labelled as on-device.', tone: 'warning', source: o.source };
  }
}

/**
 * `provider` is the pack's createdWith.provider and `tooling` its developer-authored tooling note
 * (absent = not stated). Neither is shown verbatim: they only choose fixed copy.
 */
export type PackInput = { packId: string; version: string; trust: PackTrust; digest: string; provider?: PackProvider; tooling?: string } | null | undefined;
export type PackProvider = 'firebase-ai-logic' | 'developer-authored';
export type PackLaneView = { label: string; detail: string; tone: LaneTone; fingerprint: string | null };

export const PACK_TRUST_TEXT: Readonly<Record<PackTrust, string>> = {
  'bundled-reviewed': 'Bundled and reviewed',
  'bundled-unreviewed': 'Bundled test pack (synthetic; not yet reviewed by the owner) — candidate only (can add test cases, not facts)',
  'imported-candidate': 'Imported — candidate only (can add test cases, not facts)',
};
/** The tooling note discloses an AI coding assistant (fixed list of words; the note is never shown). */
const AI_TOOLING = /\b(ai|assistant|claude|copilot|codex|gpt|gemini|cursor|llm)\b/i;

/**
 * Where the pack's items came from, in fixed words (ADR-0007). Never claims "no AI" or "hand-written"
 * for a developer-authored pack, and never vouches for a provider claim the owner has not reviewed.
 */
export function packOriginText(provider: PackProvider | undefined, trust: PackTrust, tooling?: string): string {
  if (provider === 'developer-authored') {
    const how = tooling !== undefined && AI_TOOLING.test(tooling) ? ' with an AI coding assistant' : '';
    // Authorship is the pack's own statement unless the owner reviewed it (ADR-0007): never state it as fact.
    return trust === 'bundled-reviewed'
      ? `A synthetic test pack written by the project’s developers${how}. It was not produced by Square Deal’s runtime AI or by a cloud model, and it does not come from your page`
      : `The pack says it is a synthetic test pack written by the project’s developers${how}, not produced by Square Deal’s runtime AI or by a cloud model (not reviewed by the owner). It does not come from your page`;
  }
  if (provider === 'firebase-ai-logic') {
    return trust === 'bundled-reviewed'
      ? 'Proposed by a cloud model from public policy text (checked against that text), not from your page'
      : 'The pack says it was proposed by a cloud model from public policy text (checked against that text, not reviewed), not from your page';
  }
  return 'Built from public policy text, not from your page';
}

export function packLaneView(p: PackInput): PackLaneView {
  if (!p) return { label: 'No public pack', detail: 'Only the page itself was used.', tone: 'neutral', fingerprint: null };
  return {
    label: `${p.packId} v${p.version}`,
    detail: `${PACK_TRUST_TEXT[p.trust]}. ${packOriginText(p.provider, p.trust, p.tooling)}.`,
    tone: p.trust === 'bundled-reviewed' ? 'neutral' : 'warning',
    fingerprint: shortDigest(p.digest),
  };
}

/** Structural copy of the adapter's content-free event log, plus panel-recorded blocked attempts. */
export type PrivacyEvent =
  | { type: 'capability'; state: string; at: number }
  | { type: 'guard_refused'; promptId: string; state: string; at: number }
  | { type: 'run'; promptId: string; source: string; ok: boolean; durationMs: number; inputChars: number; at: number }
  | { type: 'egress_blocked'; channel: string; at: number };

export type PrivacyMeterView = {
  onDeviceRuns: number;
  guardRefusals: number;
  blockedAttempts: number;
  lastDurationMs: number | null;
  lines: string[];
  scope: string;
};

export function privacyMeterView(events: readonly PrivacyEvent[]): PrivacyMeterView {
  let onDeviceRuns = 0, guardRefusals = 0, blockedAttempts = 0;
  let lastDurationMs: number | null = null;
  for (const e of events) {
    if (e.type === 'run') {
      if (e.source === 'on_device' && e.ok) { onDeviceRuns++; lastDurationMs = e.durationMs; }
      else if (e.source !== 'on_device') blockedAttempts++; // non-local source on a private call: discarded
    } else if (e.type === 'guard_refused') guardRefusals++;
    else if (e.type === 'egress_blocked') blockedAttempts++;
  }
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
  return {
    onDeviceRuns, guardRefusals, blockedAttempts, lastDurationMs,
    lines: [
      plural(onDeviceRuns, 'on-device AI run', 'on-device AI runs'),
      plural(guardRefusals, 'run refused before the model started', 'runs refused before the model started'),
      plural(blockedAttempts, 'blocked or discarded attempt', 'blocked or discarded attempts'),
    ],
    scope: 'Counts come from this panel’s own log for this session; the log never stores page text. Square Deal’s pages are blocked from sending network requests (tested in Chrome). Chrome itself may download or update its built-in model.',
  };
}
