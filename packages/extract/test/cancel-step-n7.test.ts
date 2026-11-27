/**
 * F36 × N7 cancel-step assist — pure validator and payload builder.
 * FAKE: every adapter outcome here is a hand-written InferenceOutcome standing in for
 * GuardedLocalModel.generate (CI fake, NOT real inference; real Gemini Nano is NOT RUN).
 * Synthetic fictional captures only; expected answers live here only.
 */
import { describe, expect, it } from 'vitest';
import { CaptureResultSchema, normalizeText, type CaptureResult, type InferenceOutcome, type Snippet } from '@sd/domain';
import { N7_CLASSIFY_PROMPT, buildN7Payload, classifyCancelStep, n7Applicable, validateN7, type CancelStepResult, type PromptSpecShape } from '../src/index.js';

type Sn = { id: string; role?: Snippet['role']; text: string; vis?: 'visible' | 'suspicious' };
const page = (snips: Sn[]): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://fictional-streams/manage', revision: `sha256:${'ef'.repeat(32)}`,
  capturedAt: '2026-12-01T00:00:00Z', language: 'en', title: 'Fictional account', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role ?? 'other', text: s.text, visibility: s.vis ?? 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
/** Wording the rules allowlist does not know (→ unknown(no_cues)), so N7 may assist. */
const S1 = 'Thanks, your request to end the plan is in.';
const S2 = 'We got your cancel request and will process it soon.';
const NOCUE = page([{ id: 'h', role: 'heading', text: 'All set' }, { id: 'p', text: `${S1} ${S2}` }, { id: 'x', text: 'Your request was received today.', vis: 'suspicious' }]);
const rulesOf = (c: CaptureResult): CancelStepResult => classifyCancelStep(c);
const fake = (value: unknown, source: InferenceOutcome<unknown>['source'] = 'on_device'): InferenceOutcome<unknown> =>
  ({ ok: true, value, source, durationMs: 1, promptId: 'N7_classifyCancelStep', promptVersion: 'fake-ci' });
const at = (text: string, sentence: string) => { const start = normalizeText(text).indexOf(sentence); return { start, end: start + sentence.length }; };
const P_TEXT = `${S1} ${S2}`;
const goodCue = { evidenceId: 'ev_p', quote: S2, ...at(P_TEXT, S2) };

describe('N7 prompt spec and payload', () => {
  it('matches the adapter PromptSpec shape and stays text-only and small', () => {
    const spec: PromptSpecShape<unknown> = N7_CLASSIFY_PROMPT;
    expect(spec.id).toBe('N7_classifyCancelStep');
    expect(spec.maxInputChars).toBeLessThanOrEqual(4000);
    expect(JSON.stringify(spec.jsonSchema)).toContain('"additionalProperties":false');
  });
  it('payload: visible snippets only, normalized, document order; never possibly-hidden text', () => {
    const p = buildN7Payload(NOCUE);
    expect(p.kind).toBe('ok');
    if (p.kind !== 'ok') return;
    expect(p.records.map((r) => r.evidenceId)).toEqual(['ev_h', 'ev_p']);
    expect(JSON.stringify(p.records)).not.toContain('today');
    expect(p.chars).toBe(JSON.stringify({ untrusted_records: p.records }).length);
  });
  it('payload: over budget → too_large (the whole screen or nothing); nothing visible → empty', () => {
    expect(buildN7Payload(page(Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, text: 'word '.repeat(110) })))).kind).toBe('too_large');
    expect(buildN7Payload(page([{ id: 'p', text: 'word '.repeat(110) }]), 400).kind).toBe('too_large');
    expect(buildN7Payload(page([{ id: 'p', text: 'cancelled', vis: 'suspicious' }])).kind).toBe('empty');
  });
});

describe('validateN7: fail closed; a suggestion never changes the rules result', () => {
  it('the fixture reads as unknown(no_cues) by rules (precondition)', () => {
    expect(rulesOf(NOCUE)).toEqual({ kind: 'unknown', reason: 'no_cues', cues: [] });
    expect(n7Applicable(rulesOf(NOCUE))).toBe(true);
  });
  it('an exact visible whole-sentence citation with the kind’s wording → suggested', () => {
    const r = rulesOf(NOCUE);
    const out = validateN7(NOCUE, r, fake({ kind: 'request_received', cues: [goodCue] }));
    expect(out).toEqual({ kind: 'suggested', suggestion: 'request_received', refs: [goodCue] });
    expect(r.kind).toBe('unknown'); // unchanged
  });
  it('never used when rules found anything (a known kind or a fail-closed unknown)', () => {
    const known = page([{ id: 'h', role: 'heading', text: 'Confirm cancellation' }]);
    expect(n7Applicable(rulesOf(known))).toBe(false);
    expect(validateN7(known, rulesOf(known), fake({ kind: 'confirm_request', cues: [] }))).toEqual({ kind: 'refused', reason: 'not_needed' });
    const hidden = page([{ id: 'p', text: S2 }, { id: 'x', text: 'Your subscription has been cancelled.', vis: 'suspicious' }]);
    expect(rulesOf(hidden)).toMatchObject({ kind: 'unknown', reason: 'hidden_text' });
    expect(validateN7(hidden, rulesOf(hidden), fake({ kind: 'request_received', cues: [goodCue] }))).toEqual({ kind: 'refused', reason: 'not_needed' });
  });
  it('effective_confirmation is never accepted from N7', () => {
    expect(validateN7(NOCUE, rulesOf(NOCUE), fake({ kind: 'effective_confirmation', cues: [goodCue] }))).toEqual({ kind: 'refused', reason: 'effective_not_accepted' });
  });
  it('adapter failures and non-on-device sources give no suggestion', () => {
    expect(validateN7(NOCUE, rulesOf(NOCUE), { ok: false, reason: 'capability_missing', source: 'unavailable', detail: 'api_missing' })).toEqual({ kind: 'unavailable', reason: 'capability_missing' });
    expect(validateN7(NOCUE, rulesOf(NOCUE), { ok: false, reason: 'input_too_large', source: 'unavailable', detail: '' })).toEqual({ kind: 'unavailable', reason: 'input_too_large' });
    for (const src of ['in_cloud', 'unknown', 'rules'] as const) {
      expect(validateN7(NOCUE, rulesOf(NOCUE), fake({ kind: 'request_received', cues: [goodCue] }, src))).toEqual({ kind: 'refused', reason: 'not_on_device' });
    }
  });
  it.each([
    ['extra key', { kind: 'request_received', cues: [goodCue], note: 'x' }],
    ['unknown kind', { kind: 'cancelled', cues: [goodCue] }],
    ['cue extra key', { kind: 'request_received', cues: [{ ...goodCue, url: 'https://x' }] }],
    ['too many cues', { kind: 'request_received', cues: [goodCue, goodCue, goodCue, goodCue, goodCue] }],
    ['not an object', 'request_received'],
  ])('schema: %s → invalid_output', (_n, v) => {
    expect(validateN7(NOCUE, rulesOf(NOCUE), fake(v))).toEqual({ kind: 'refused', reason: 'invalid_output' });
  });
  it.each([
    ['wrong ref (unknown id)', { ...goodCue, evidenceId: 'ev_nope' }, 'unknown_ref'],
    ['hidden-text ref', { evidenceId: 'ev_x', quote: 'Your request was received today.', start: 0, end: 32 }, 'hidden_ref'],
    ['paraphrased quote', { ...goodCue, quote: 'We received your cancel request and will process it soon.' }, 'quote_mismatch'],
    ['offsets off by one', { ...goodCue, start: goodCue.start + 1 }, 'quote_mismatch'],
    ['fragment, not a whole sentence', { evidenceId: 'ev_p', quote: 'your cancel request', ...at(P_TEXT, 'your cancel request') }, 'not_whole_sentence'],
    ['sentence without the kind’s wording', { evidenceId: 'ev_p', quote: S1, ...at(P_TEXT, S1) }, 'wording_mismatch'],
  ])('%s → refused', (_n, cue, reason) => {
    expect(validateN7(NOCUE, rulesOf(NOCUE), fake({ kind: 'request_received', cues: [cue] }))).toEqual({ kind: 'refused', reason });
  });
  it('one bad cue among good ones refuses the whole answer; no cues → no_evidence; model unknown → no_suggestion', () => {
    expect(validateN7(NOCUE, rulesOf(NOCUE), fake({ kind: 'request_received', cues: [goodCue, { ...goodCue, evidenceId: 'ev_nope' }] }))).toEqual({ kind: 'refused', reason: 'unknown_ref' });
    expect(validateN7(NOCUE, rulesOf(NOCUE), fake({ kind: 'request_received', cues: [] }))).toEqual({ kind: 'refused', reason: 'no_evidence' });
    expect(validateN7(NOCUE, rulesOf(NOCUE), fake({ kind: 'unknown', cues: [] }))).toEqual({ kind: 'no_suggestion' });
  });
  it('a duplicated snippet id is ambiguous → refused', () => {
    const dup = { ...NOCUE, snippets: [...NOCUE.snippets, { ...NOCUE.snippets[1]!, order: 9, text: 'Other text.' }] } as CaptureResult;
    expect(validateN7(dup, rulesOf(NOCUE), fake({ kind: 'request_received', cues: [goodCue] }))).toEqual({ kind: 'refused', reason: 'duplicate_ref' });
  });
});
