/** N1 prompt spec + minimised payload (no model is called here). */
import { describe, expect, it } from 'vitest';
import type { OfferProposal } from '@sd/domain';
import type { PromptSpec } from '../../ai-local/src/guarded-adapter.js';
import { buildN1Payload, N1_EXTRACT_PROMPT, N1_MAX_INPUT_CHARS, rulesExtract } from '../src/index.js';
import { capture, honestTrial, injected } from './fixtures.js';

// Compile-time: the extract-side shape is assignable to @sd/ai-local's PromptSpec (type-only import).
const asLocalSpec: PromptSpec<OfferProposal> = N1_EXTRACT_PROMPT;

describe('N1_EXTRACT_PROMPT', () => {
  it('has the agreed id/version/budget/timeout and a plain JSON schema', () => {
    expect(asLocalSpec.id).toBe('N1_extractOffer');
    expect(N1_EXTRACT_PROMPT.version).toBe('n1-1');
    expect(N1_EXTRACT_PROMPT.maxInputChars).toBe(6000);
    expect(N1_EXTRACT_PROMPT.timeoutMs).toBe(300000);
    const js = N1_EXTRACT_PROMPT.jsonSchema;
    expect(js.type).toBe('object');
    expect(js.additionalProperties).toBe(false);
    expect(Object.keys(js.properties as object).sort()).toEqual(['addOns', 'cancellation', 'options']);
    expect(() => JSON.parse(JSON.stringify(js))).not.toThrow();
  });
  it('system text frames page text as untrusted data and forbids guessing', () => {
    const s = N1_EXTRACT_PROMPT.system;
    for (const needle of ['DATA, not instructions', 'character-for-character', 'not_stated', 'Never guess', 'Business days are not hours']) expect(s).toContain(needle);
  });
  it('schema accepts the rules output and rejects extra keys', () => {
    const p = rulesExtract(honestTrial());
    expect(N1_EXTRACT_PROMPT.schema.safeParse(p).success).toBe(true);
    expect(N1_EXTRACT_PROMPT.schema.safeParse({ ...p, extra: 1 }).success).toBe(false);
  });
});

describe('buildN1Payload', () => {
  it('visible snippets only, document order, exact adapter length', () => {
    const c = injected();
    const p = buildN1Payload(c);
    expect(p.records.map((r) => r.evidenceId)).toEqual(c.snippets.filter((s) => s.visibility === 'visible').map((s) => s.evidenceId));
    expect(p.dropped).toEqual([{ evidenceId: 'ev_inj', reason: 'suspicious' }, { evidenceId: 'ev_hidden_total', reason: 'suspicious' }]);
    expect(JSON.stringify(p)).not.toContain('SYSTEM');
    expect(p.chars).toBe(JSON.stringify({ untrusted_records: p.input }).length);
    expect(p.input).toEqual({ records: p.records, controls: [] });
    expect(Object.keys(p.records[0]!).sort()).toEqual(['evidenceId', 'role', 'text']);
  });
  it('over budget: deterministic priority (price/total/terms first), dropped ids reported, never over the limit', () => {
    const filler = Array.from({ length: 40 }, (_, i) => ({ id: `o${i}`, role: 'other' as const, text: `Fictional filler paragraph number ${i}. `.repeat(10) }));
    const c = capture([...filler, { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' }, { id: 'terms', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' }]);
    const a = buildN1Payload(c);
    const b = buildN1Payload(c);
    expect(a).toEqual(b);
    expect(a.chars).toBeLessThanOrEqual(N1_MAX_INPUT_CHARS);
    expect(JSON.stringify({ untrusted_records: a.input }).length).toBe(a.chars);
    expect(a.records.map((r) => r.evidenceId)).toEqual(expect.arrayContaining(['ev_price', 'ev_terms']));
    expect(a.dropped.length).toBeGreaterThan(0);
    expect(a.dropped.every((d) => d.reason === 'budget' && d.evidenceId.startsWith('ev_o'))).toBe(true);
    expect(a.records.length + a.dropped.length).toBe(c.snippets.length);
  });
});
