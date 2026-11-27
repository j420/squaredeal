/**
 * F29 N2 classifyPattern: prompt spec, scoped payload and the deterministic validator/merger.
 * FAKE: every InferenceOutcome here is a hand-built test value standing in for the local adapter —
 * fake: not real inference. Real Gemini Nano N2 runs are NOT RUN (owner G0b).
 * REAL: rules → validate → compile → scanPage on synthetic, fictional captures.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { CaptureResult, InferenceOutcome } from '@sd/domain';
import { applyN2, buildN2Payload, compileOffer, N2_CLASSIFY_PROMPT, rulesExtract, scanPage, validateProposal, type PatternFinding, type PromptSpecShape } from '../src/index.js';
import { CTX, capture } from './fixtures.js';

/** Fictional page: a ticked optional add-on seen only once (unknown) and renewal only in the fine print (observed). */
const page = (): CaptureResult => {
  const c = capture([
    { id: 'head', role: 'heading', text: 'Fictional Yoga Club' },
    { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88' },
    { id: 'total', role: 'total', text: 'Due today: $4.00' },
    { id: 'gift', role: 'control_label', text: 'Add a welcome pack — $4.00 today' },
    { id: 'gift_hint', role: 'notice', text: 'Optional. You can remove it before paying.' },
    { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
    { id: 'renew', role: 'terms', text: 'Your membership renews automatically every year at $119.88 until you cancel. Cancel before your trial ends to avoid being charged.' },
    { id: 'tz', role: 'notice', text: 'All times are UTC.' },
  ], [{ controlId: 'ctl_gift', kind: 'checkbox', labelEvidenceId: 'ev_gift', state: 'checked', disabled: false, group: null }]);
  return { ...c, snippets: c.snippets.map((s) => (s.evidenceId === 'ev_gift_hint' ? { ...s, controlId: 'ctl_gift' } : s)) };
};

async function rules() {
  const c = page();
  const v = validateProposal(rulesExtract(c), c);
  const r = await compileOffer(v.proposal!, c, CTX);
  const scan = scanPage({ capture: c, offer: r.offer, firstCapture: null });
  if (scan.status !== 'checked') throw new Error('checked');
  return { c, findings: scan.findings };
}
const idx = (fs: PatternFinding[], cat: PatternFinding['category']) => fs.findIndex((f) => f.category === cat);
/** fake: not real inference — a hand-built adapter outcome. */
const fakeOk = (value: unknown, source: 'on_device' | 'in_cloud' | 'unknown' = 'on_device'): InferenceOutcome<unknown> =>
  ({ ok: true, value, source, durationMs: 1, promptId: N2_CLASSIFY_PROMPT.id, promptVersion: N2_CLASSIFY_PROMPT.version });
const RENEW_Q = 'Your membership renews automatically every year at $119.88 until you cancel';

describe('N2 prompt spec and payload', () => {
  it('matches the adapter PromptSpec shape; strict output schema has no confidence/score field', () => {
    const p: PromptSpecShape<unknown> = N2_CLASSIFY_PROMPT;
    expect(p.id).toBe('N2_classifyPattern');
    expect(JSON.stringify(p.jsonSchema)).not.toMatch(/confidence|score|probability/);
    expect(p.schema.safeParse({ items: [{ findingIndex: 0, category: 'renewal_not_near_price', explanation: 'x', evidenceRefs: [{ evidenceId: 'ev_a', quote: 'q' }], confidence: 0.9 }] }).success).toBe(false);
    expect(p.schema.safeParse({ items: [{ findingIndex: 0, category: 'made_up', explanation: 'x', evidenceRefs: [{ evidenceId: 'ev_a', quote: 'q' }] }] }).success).toBe(false);
    expect(z.toJSONSchema(p.schema as z.ZodType)).toEqual(p.jsonSchema);
  });

  it('payload is scoped: only snippets the rules findings quote, never possibly hidden text, URL or title; within budget', async () => {
    const { c, findings } = await rules();
    const p = buildN2Payload(c, findings)!;
    const ser = JSON.stringify({ untrusted_records: p.input });
    expect(ser.length).toBe(p.chars);
    expect(p.chars).toBeLessThanOrEqual(N2_CLASSIFY_PROMPT.maxInputChars);
    expect(ser).not.toContain('store.example.test');
    expect(ser).not.toContain('Fictional checkout');
    expect(ser).not.toContain('Price includes all taxes'); // not quoted by any finding
    expect(p.input.findings.map((f) => f.category).sort()).toEqual(['preselected_optional_addon', 'renewal_not_near_price']);
    // A quoted snippet that is possibly hidden is never sent (here: the renewal terms flagged suspicious).
    const hidden = { ...c, snippets: c.snippets.map((x) => (x.evidenceId === 'ev_renew' ? { ...x, visibility: 'suspicious' as const } : x)) };
    expect(JSON.stringify(buildN2Payload(hidden, findings)?.input ?? null)).not.toContain('renews automatically');
    expect(buildN2Payload(c, findings, 50)).toBeNull(); // nothing fits → no call
    expect(buildN2Payload(c, [])).toBeNull();
  });
});

describe('N2 validator (fake: not real inference)', () => {
  it('valid explanation for an OBSERVED rules finding is attached as an explanation; status, facts and rules sentence unchanged', async () => {
    const { c, findings } = await rules();
    const p = buildN2Payload(c, findings)!;
    const i = idx(findings, 'renewal_not_near_price');
    expect(findings[i]!.status).toBe('observed');
    const out = applyN2(findings, fakeOk({ items: [{ findingIndex: i, category: 'renewal_not_near_price', explanation: 'The yearly renewal is only in the terms text.', evidenceRefs: [{ evidenceId: 'ev_renew', quote: RENEW_Q }] }] }), c, p);
    expect(out.applied).toBe(1);
    const { modelNote, ...rest } = out.findings[i]!;
    expect(rest).toEqual(findings[i]);
    expect(modelNote).toEqual({ kind: 'explanation', text: 'The yearly renewal is only in the terms text.', source: 'on_device', promptVersion: 'n2-1' });
  });

  it('for a rules UNKNOWN finding the model can only mark it "suspected (model)": it stays unknown with no rules sentence', async () => {
    const { c, findings } = await rules();
    const p = buildN2Payload(c, findings)!;
    const i = idx(findings, 'preselected_optional_addon');
    expect(findings[i]).toMatchObject({ status: 'unknown', unknownBecause: 'initial_state_not_observed' });
    const out = applyN2(findings, fakeOk({ items: [{ findingIndex: i, category: 'preselected_optional_addon', explanation: 'The box is ticked and its text says it is optional.', evidenceRefs: [{ evidenceId: 'ev_gift_hint', quote: 'Optional' }] }] }), c, p);
    expect(out.findings[i]).toMatchObject({ status: 'unknown', suspectedPattern: null, modelNote: { kind: 'suspected_model' } });
    expect(out.findings.filter((f) => f.status === 'observed')).toHaveLength(findings.filter((f) => f.status === 'observed').length);
  });

  it('every failure leaves the rules findings exactly unchanged (same array)', async () => {
    const { c, findings } = await rules();
    const p = buildN2Payload(c, findings)!;
    const i = idx(findings, 'renewal_not_near_price');
    const item = (o: Record<string, unknown>) => ({ items: [{ findingIndex: i, category: 'renewal_not_near_price', explanation: 'Renewal is in the terms.', evidenceRefs: [{ evidenceId: 'ev_renew', quote: RENEW_Q }], ...o }] });
    const cases: [string, InferenceOutcome<unknown>, string][] = [
      ['timeout', { ok: false, reason: 'timeout', source: 'unknown', detail: 'Error' }, 'not_ok'],
      ['input too large', { ok: false, reason: 'input_too_large', source: 'unavailable', detail: '9000>3000' }, 'not_ok'],
      ['source mismatch', { ok: false, reason: 'source_mismatch', source: 'in_cloud', detail: 'x' }, 'not_ok'],
      ['ok but cloud source', fakeOk(item({}), 'in_cloud'), 'not_on_device'],
      ['ok but unknown source', fakeOk(item({}), 'unknown'), 'not_on_device'],
      ['schema: extra key', fakeOk(item({ confidence: 1 })), 'schema'],
      ['wrong category', fakeOk(item({ category: 'preselected_optional_addon' })), 'category_mismatch'],
      ['"none" cannot override', fakeOk(item({ category: 'none' })), 'none_is_not_an_override'],
      ['no such finding', fakeOk(item({ findingIndex: 7 })), 'no_such_finding'],
      ['quote not exact', fakeOk(item({ evidenceRefs: [{ evidenceId: 'ev_renew', quote: 'renews every year' }] })), 'ref_not_exact'],
      ['quote ambiguous / padded', fakeOk(item({ evidenceRefs: [{ evidenceId: 'ev_renew', quote: ` ${RENEW_Q}` }] })), 'ref_not_exact'],
      ['unknown evidence id', fakeOk(item({ evidenceRefs: [{ evidenceId: 'ev_nope', quote: 'x' }] })), 'ref_unknown'],
      ['ref outside the finding\'s own quotes', fakeOk(item({ evidenceRefs: [{ evidenceId: 'ev_fees', quote: 'Price includes all taxes and fees.' }] })), 'ref_out_of_scope'],
      ['web address in explanation', fakeOk(item({ explanation: 'See https://example.test now' })), 'explanation_forbidden'],
      ['score in explanation', fakeOk(item({ explanation: 'Dark pattern, 95% sure' })), 'explanation_forbidden'],
      ['duplicate items', fakeOk({ items: [item({}).items[0], item({ explanation: 'Other.' }).items[0]] }), 'duplicate_finding'],
    ];
    for (const [name, outcome, reason] of cases) {
      const out = applyN2(findings, outcome, c, p);
      expect(out.findings, name).toBe(findings);
      expect(out.applied, name).toBe(0);
      expect(out.rejected.map((r) => r.reason), name).toContain(reason);
    }
    // The snippet a ref quotes is possibly hidden in the capture the outcome is checked against → rejected.
    const hidden = { ...c, snippets: c.snippets.map((x) => (x.evidenceId === 'ev_renew' ? { ...x, visibility: 'suspicious' as const } : x)) };
    for (const [name, outcome, reason] of [['hidden snippet', fakeOk(item({})), 'ref_hidden']] as const) {
      const out = applyN2(findings, outcome, hidden, p);
      expect(out.findings, name).toBe(findings);
      expect(out.applied, name).toBe(0);
      expect(out.rejected.map((r) => r.reason), name).toContain(reason);
    }
  });

  it('the model can never add a finding for a category the rules did not report', async () => {
    const { c, findings } = await rules();
    const p = buildN2Payload(c, findings)!;
    const out = applyN2(findings, fakeOk({ items: [{ findingIndex: findings.length, category: 'guilt_worded_decline', explanation: 'A guilt-worded button.', evidenceRefs: [{ evidenceId: 'ev_renew', quote: RENEW_Q }] }] }), c, p);
    expect(out.findings).toBe(findings);
    expect(out.findings.some((f) => f.category === 'guilt_worded_decline')).toBe(false);
  });
});
