/**
 * Two-lane provenance (F40/F23) and the content-free privacy meter (F39). The on-device label is
 * driven only by the `source` the adapter returned (read from the SDK response); missing or
 * contradictory metadata renders "Unknown source", and a cloud source can never get the device label.
 */
import { SnippetRoleSchema, Temporal, validToReached, type Instant, type InferenceFailure, type InferenceOutcome, type PackTrust, type ResultSource } from '@sd/domain';

export type LocalLaneInput =
  /** A local inference outcome as returned by the guarded adapter. */
  | { kind: 'inference'; outcome: Pick<InferenceOutcome<unknown>, 'ok' | 'source'> & { reason?: InferenceFailure; durationMs?: number } }
  /** The deterministic rules extractor ran (no AI). */
  | { kind: 'rules' }
  /** Reading the page is in progress (controller phase 'extracting'); no result or source yet. */
  | { kind: 'running' }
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
  // No source is claimed while running: the label says nothing about where the result will come from.
  if (input.kind === 'running') return { label: 'Reading the page…', detail: 'Reading the captured page text on this device. Where the result came from is shown when it finishes.', tone: 'neutral', source: 'not_run' };
  if (input.kind === 'rules') return { label: 'Rules only', detail: 'Read on this device by fixed rules — no AI was used.', tone: 'rules', source: 'rules' };
  const o = input.outcome;
  if (!o.ok) {
    // F40: a result discarded for its source is named as such, never folded into "unavailable".
    if (o.source === 'in_cloud') return { label: 'Cloud — not expected here', detail: 'A result reported a cloud source. Private page text must stay on this device, so it was discarded; what you see comes from fixed rules only.', tone: 'warning', source: 'in_cloud' };
    if (o.reason === 'source_mismatch') return { label: 'Unknown source', detail: 'A result didn’t say it was produced on this device, so it was discarded; what you see comes from fixed rules only.', tone: 'warning', source: o.source === 'on_device' ? 'unknown' : o.source };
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
export type PackInput = {
  packId: string; version: string; trust: PackTrust; digest: string; provider?: PackProvider; tooling?: string;
  /** F26: when the pack was built (its scope.observedAt), its validTo, and the clock reading to age it by. */
  builtAt?: Instant; validTo?: Instant; now?: Instant;
  /** F26: the pack was NOT used ('expired': its validTo had passed). None of its tests were applied. */
  notUsed?: 'expired';
} | null | undefined;
export type PackProvider = 'firebase-ai-logic' | 'developer-authored';
/** age: null when builtAt/now are not supplied (never a guessed age). */
export type PackAge = { text: string; stale: boolean; ageDays: number | null };
/**
 * `label` is the plain main line (the trust state in PACK_TRUST_LABEL words). The raw pack id,
 * version and fingerprint are kept out of it: they go in `identity`, shown behind a "Details" disclosure.
 */
export type PackLaneView = { label: string; detail: string; tone: LaneTone; fingerprint: string | null; identity: string | null; age: PackAge | null };

/**
 * THE pack-trust vocabulary (one set of words on every surface; never the raw enum value).
 * PACK_TRUST_LABEL is the short state; PACK_TRUST_TEXT adds what that state allows.
 */
export const PACK_TRUST_LABEL: Readonly<Record<PackTrust, string>> = {
  'bundled-reviewed': 'Bundled and reviewed',
  'bundled-unreviewed': 'Bundled, not yet reviewed',
  'imported-candidate': 'Unreviewed (candidate)',
};
export const PACK_TRUST_TEXT: Readonly<Record<PackTrust, string>> = {
  'bundled-reviewed': 'Bundled and reviewed',
  'bundled-unreviewed': 'Bundled, not yet reviewed: a synthetic test pack that can add test cases, not facts',
  'imported-candidate': 'Unreviewed (candidate): an imported pack that can add test cases, not facts',
};
/** Short pack fingerprint for display (first 8 hex characters). Identifies a version; never proves authorship. */
export function packFingerprint(d: string): string {
  const m = /^sha256:([0-9a-f]{64})$/.exec(d);
  return m?.[1] ? m[1].slice(0, 8) : 'invalid';
}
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
      : `The pack says it is a synthetic test pack written by the project’s developers${how}, not produced by Square Deal’s runtime AI or by a cloud model (not yet reviewed). It does not come from your page`;
  }
  if (provider === 'firebase-ai-logic') {
    return trust === 'bundled-reviewed'
      ? 'Proposed by a cloud model from public policy text (checked against that text), not from your page'
      : 'The pack says it was proposed by a cloud model from public policy text (checked against that text; not yet reviewed), not from your page';
  }
  return 'Built from public policy text, not from your page';
}

const DAY_S = 86_400;
const epochS = (i: Instant): number | null => { try { return Temporal.Instant.from(i).epochMilliseconds / 1000; } catch { return null; } };
/** The UTC calendar date of an instant (computed, not a string prefix). */
const ymd = (i: Instant): string => { try { return Temporal.Instant.from(i).toZonedDateTimeISO('UTC').toPlainDate().toString(); } catch { return 'an unreadable date'; } };

/**
 * F26 cache age: whole days elapsed (floor) from builtAt to now, and validity against validTo
 * under the shared domain rule `validToReached` (validTo EXCLUSIVE: out of date at exactly validTo
 * and after it — the same rule the importer and scopeApplies use, so the label
 * never says "out of date" for a pack whose tests were applied). Missing inputs → no age, or
 * "valid-until not stated"; a builtAt after now (clock skew) → age unknown, never a negative age.
 * Stale whenever validTo has passed or the age is unknown, so an unmeasurable pack is never shown
 * as current. `notUsed: 'expired'` (the controller applied none of its tests because validTo had
 * passed, possibly by the page's read time) always words it as out of date and not used.
 */
export function packAge(builtAt: Instant | undefined, validTo: Instant | undefined, now: Instant | undefined, notUsed?: 'expired'): PackAge | null {
  if (builtAt === undefined || now === undefined) return null;
  const b = epochS(builtAt), n = epochS(now), v = validTo === undefined ? null : epochS(validTo);
  const notUsedText = notUsed === 'expired' && validTo !== undefined && v !== null
    ? `out of date since ${ymd(validTo)} and was not used: none of its tests were applied.` : null;
  if (b === null || n === null || (validTo !== undefined && v === null)) return { text: 'Pack age unknown (unreadable date).', stale: true, ageDays: null };
  if (b > n) return { text: `Pack build date ${ymd(builtAt)} is after this device’s clock; its age is unknown.${notUsedText ? ` It is ${notUsedText}` : ''}`, stale: true, ageDays: null };
  const days = Math.floor((n - b) / DAY_S);
  const built = days === 0 ? `Built less than a day ago (${ymd(builtAt)})` : `Built ${days} day${days === 1 ? '' : 's'} ago (${ymd(builtAt)})`;
  if (v === null || validTo === undefined) return { text: `${built}; no valid-until date stated, so treat it as possibly out of date.`, stale: true, ageDays: days };
  if (notUsedText) return { text: `${built}; ${notUsedText}`, stale: true, ageDays: days };
  if (validToReached(validTo, now)) return { text: `${built}; out of date since ${ymd(validTo)} — its tests should not be relied on.`, stale: true, ageDays: days };
  return { text: `${built}; valid until ${ymd(validTo)}.`, stale: false, ageDays: days };
}

export function packLaneView(p: PackInput): PackLaneView {
  if (!p) return { label: 'No public pack', detail: 'Only the page itself was used.', tone: 'neutral', fingerprint: null, identity: null, age: null };
  const age = packAge(p.builtAt, p.validTo, p.now, p.notUsed);
  return {
    label: p.notUsed ? `${PACK_TRUST_LABEL[p.trust]} — out of date, not used` : PACK_TRUST_LABEL[p.trust],
    // Not used (out of date): that comes first, so it is never read as a pack whose tests ran.
    detail: p.notUsed
      ? `${age ? age.text : 'Out of date and not used: none of its tests were applied.'} ${PACK_TRUST_TEXT[p.trust]}. ${packOriginText(p.provider, p.trust, p.tooling)}.`
      : `${PACK_TRUST_TEXT[p.trust]}. ${packOriginText(p.provider, p.trust, p.tooling)}.${age ? ` ${age.text}` : ''}`,
    tone: p.trust === 'bundled-reviewed' && !age?.stale && !p.notUsed ? 'neutral' : 'warning',
    fingerprint: packFingerprint(p.digest),
    identity: `${p.packId} v${p.version}`,
    age,
  };
}

/** Structural copy of the adapter's content-free event log, plus panel-recorded blocked attempts. */
export type PrivacyEvent =
  | { type: 'capability'; state: string; at: number }
  | { type: 'guard_refused'; promptId: string; state: string; at: number }
  | { type: 'run'; promptId: string; source: string; ok: boolean; durationMs: number; inputChars: number; at: number }
  /** A network attempt this panel refused: a CSP network directive or a fixed hardening channel name. Never a URL. */
  | { type: 'egress_blocked'; channel: string; at: number }
  /**
   * F39 (WP2): one local model call as the panel saw it — the source the adapter reported and the
   * UTF-8 byte SIZE of the approved page text per semantic field (snippet role) it was given.
   * Sizes only, never content: keys are a fixed enum and values are integers.
   */
  | {
    type: 'local_request'; source: string; ok: boolean; fieldBytes: Partial<Record<PayloadField, number>>; totalBytes: number; at: number;
    /** F39: why the call failed (fixed enum, never error text); absent when ok. */
    reason?: InferenceFailure;
    /** F39: integer milliseconds measured around this call, whatever its outcome. */
    durationMs?: number;
  }
  /** Counts folded from older events a bounded log no longer keeps (see foldPrivacyEvent). */
  | { type: 'summary'; counts: PrivacyCounts; folded: number; at: number };

/** The approved semantic fields of the local payload: the snippet roles (fixed enum, never page text). */
export const PAYLOAD_FIELDS = SnippetRoleSchema.options;
export type PayloadField = (typeof PAYLOAD_FIELDS)[number];
const FIELD_TEXT: Readonly<Record<PayloadField, string>> = {
  heading: 'headings', price: 'prices', total: 'totals', terms: 'terms', control_label: 'option labels',
  button_label: 'button labels', policy_link: 'policy link text', notice: 'notices', other: 'other text',
};

const isSize = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
/** stoppedRuns: local calls that ended with no answer because the model timed out or reported an error (F39). */
export type PrivacyCounts = { onDeviceRuns: number; guardRefusals: number; blockedNetwork: number; discardedNonLocal: number; stoppedRuns: number; lastDurationMs: number | null };
export const EMPTY_PRIVACY_COUNTS: PrivacyCounts = Object.freeze({ onDeviceRuns: 0, guardRefusals: 0, blockedNetwork: 0, discardedNonLocal: 0, stoppedRuns: 0, lastDurationMs: null });

/** Every InferenceFailure value (fixed enum); an event's reason is shown only if it is one of these. */
export const INFERENCE_FAILURES: readonly InferenceFailure[] = ['capability_missing', 'model_unavailable', 'source_mismatch', 'invalid_output', 'timeout', 'stale', 'input_too_large', 'sdk_error'];
const isFailure = (r: unknown): r is InferenceFailure => typeof r === 'string' && (INFERENCE_FAILURES as readonly string[]).includes(r);

/** Pure: the counts after one more event. The meter and a bounded log fold with the same rules. */
export function foldPrivacyEvent(c: PrivacyCounts, e: PrivacyEvent): PrivacyCounts {
  switch (e.type) {
    case 'run':
      if (e.source === 'on_device' && e.ok) return { ...c, onDeviceRuns: c.onDeviceRuns + 1, lastDurationMs: e.durationMs };
      if (e.source !== 'on_device') return { ...c, discardedNonLocal: c.discardedNonLocal + 1 }; // non-local source on a private call: discarded
      return c;
    case 'guard_refused': return { ...c, guardRefusals: c.guardRefusals + 1 };
    case 'egress_blocked': return { ...c, blockedNetwork: c.blockedNetwork + 1 };
    // The adapter emits no 'run' event for a timeout or an SDK error, so these are counted here only.
    case 'local_request': return !e.ok && (e.reason === 'timeout' || e.reason === 'sdk_error') ? { ...c, stoppedRuns: c.stoppedRuns + 1 } : c;
    case 'summary': return {
      onDeviceRuns: c.onDeviceRuns + e.counts.onDeviceRuns, guardRefusals: c.guardRefusals + e.counts.guardRefusals,
      blockedNetwork: c.blockedNetwork + e.counts.blockedNetwork, discardedNonLocal: c.discardedNonLocal + e.counts.discardedNonLocal,
      stoppedRuns: c.stoppedRuns + (isSize(e.counts.stoppedRuns) ? e.counts.stoppedRuns : 0),
      lastDurationMs: c.lastDurationMs ?? e.counts.lastDurationMs,
    };
    default: return c;
  }
}

/** F39 (WP2): one recent local model call, in fixed words and sizes. */
export type PrivacyRunView = { source: string; sourceLabel: string; handedToModel: boolean; totalBytes: number; fields: { field: PayloadField; label: string; bytes: number }[]; durationMs: number | null; text: string };
export type PrivacyMeterView = PrivacyCounts & { lines: string[]; runs: PrivacyRunView[]; scope: string };

/** How many recent local calls the meter lists (older ones still count in the totals). */
export const PRIVACY_RECENT_RUNS = 5;
/**
 * What happened to one call, in fixed words. A failure reason (fixed enum) is described first, so a
 * timeout or an SDK error is never reported as an answer that was thrown away. An event without a
 * reason falls back to the reported source; a reason outside the enum gets a generic safe line.
 */
const RUN_SOURCE_TEXT = (source: string, ok: boolean, reason?: unknown): string => {
  if (!ok && reason !== undefined) {
    if (!isFailure(reason)) return 'Stopped without a usable answer';
    switch (reason) {
      case 'timeout': return 'Stopped: the on-device model took too long, so there was no answer';
      case 'sdk_error': return 'Stopped: the on-device model reported an error, so there was no answer';
      case 'input_too_large': return 'Not run: the page is too long for the on-device model';
      case 'capability_missing': case 'model_unavailable': return 'Not run (on-device AI unavailable)';
      case 'stale': return 'Stopped: the page changed while it was being read';
      case 'invalid_output': return 'Ran on this device (answer not usable)';
      case 'source_mismatch': break; // described by the reported source below
    }
  }
  switch (source) {
    case 'on_device': return ok ? 'Ran on this device' : 'Ran on this device (answer not usable)';
    case 'in_cloud': return 'Answer said it came from the cloud, so it was thrown away';
    case 'unavailable': return 'Not run (on-device AI unavailable)';
    default: return 'Answer didn’t say where it came from, so it was thrown away';
  }
};
const isPayloadField = (k: string): k is PayloadField => (PAYLOAD_FIELDS as readonly string[]).includes(k);

function runView(e: Extract<PrivacyEvent, { type: 'local_request' }>): PrivacyRunView {
  // Only enum keys with integer sizes are shown: a malformed event can never put text on screen.
  const fields = Object.entries(e.fieldBytes).flatMap(([k, v]) => (isPayloadField(k) && isSize(v) && v > 0 ? [{ field: k, label: FIELD_TEXT[k], bytes: v }] : []))
    .sort((a, b) => PAYLOAD_FIELDS.indexOf(a.field) - PAYLOAD_FIELDS.indexOf(b.field));
  const totalBytes = isSize(e.totalBytes) ? e.totalBytes : fields.reduce((n, f) => n + f.bytes, 0);
  // 'unavailable' = the guard refused before any model call: nothing was handed to a model.
  const handedToModel = e.source !== 'unavailable';
  const sourceLabel = RUN_SOURCE_TEXT(e.source, e.ok, e.reason);
  // F39: this call's own duration (integer ms measured around it), whatever its outcome.
  const durationMs = isSize(e.durationMs) ? e.durationMs : null;
  const took = durationMs === null ? '' : ` It took ${durationMs} ms.`;
  const sizes = fields.map((f) => `${f.label} ${f.bytes} ${f.bytes === 1 ? 'byte' : 'bytes'}`).join(', ');
  // Never a "0 bytes sent" style claim (the meter only knows what this panel handed over).
  const amount = totalBytes === 0 ? 'no page text' : `${totalBytes} ${totalBytes === 1 ? 'byte' : 'bytes'} of page text`;
  const text = handedToModel
    ? `${sourceLabel}: ${amount} given to the AI${sizes ? ` (${sizes})` : ''}.${took}`
    : `${sourceLabel}: nothing was given to an AI (${amount} prepared, then not used).${took}`;
  return { source: e.source, sourceLabel, handedToModel, totalBytes, fields, durationMs, text };
}

export function privacyMeterView(events: readonly PrivacyEvent[]): PrivacyMeterView {
  const c = events.reduce(foldPrivacyEvent, EMPTY_PRIVACY_COUNTS);
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
  const runs = events.flatMap((e) => (e.type === 'local_request' ? [runView(e)] : [])).slice(-PRIVACY_RECENT_RUNS);
  return {
    ...c,
    // One line per kind; kinds are never merged into one figure.
    lines: [
      plural(c.onDeviceRuns, 'AI check ran on this device', 'AI checks ran on this device'),
      plural(c.guardRefusals, 'check stopped before any AI ran', 'checks stopped before any AI ran'),
      plural(c.blockedNetwork, 'blocked network attempt', 'blocked network attempts'),
      `${plural(c.discardedNonLocal, 'answer', 'answers')} thrown away because ${c.discardedNonLocal === 1 ? 'it' : 'they'} didn’t come from this device`,
      `${plural(c.stoppedRuns, 'AI check', 'AI checks')} stopped with no answer (too slow or an error)`,
    ],
    runs,
    scope: 'These counts cover this panel only (not the page you are checking, and not the extension’s background), since the panel was opened or its log was last cleared. The log keeps sizes and fixed labels, never page text or web addresses. Chrome itself may download or update its built-in AI model.',
  };
}
