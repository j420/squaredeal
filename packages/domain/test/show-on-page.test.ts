/** F25 "Show on page" message contract (ADR-005): strict request, status-only reply. */
import { describe, expect, it } from 'vitest';
import { MAX_SNIPPET_CHARS, ShowOnPageRequestSchema, ShowOnPageResultSchema } from '../src/index.js';

const REV = `sha256:${'a'.repeat(64)}`;
const OK = { type: 'sd.showOnPage', revision: REV, evidenceId: 'ev_0123456789abcdef0123', quote: 'then $119.88/year' } as const;

describe('ShowOnPageRequestSchema', () => {
  it('accepts exactly type, revision, evidenceId and quote', () => {
    expect(ShowOnPageRequestSchema.parse(OK)).toEqual(OK);
  });
  it.each([
    ['extra field (selector)', { ...OK, selector: '#plan-annual' }],
    ['extra field (url)', { ...OK, url: 'https://x.test/' }],
    ['extra field (requestId)', { ...OK, requestId: 'req_abcdef12' }],
    ['wrong type', { ...OK, type: 'sd.capture' }],
    ['revision not sha256', { ...OK, revision: 'sha1:abc' }],
    ['revision uppercase hex', { ...OK, revision: `sha256:${'A'.repeat(64)}` }],
    ['evidence id shape', { ...OK, evidenceId: 'ctl_abc' }],
    ['empty quote', { ...OK, quote: '' }],
    ['blank quote', { ...OK, quote: '  \n ' }],
    ['over-long quote', { ...OK, quote: 'x'.repeat(MAX_SNIPPET_CHARS + 1) }],
    ['quote not a string', { ...OK, quote: 42 }],
    ['missing revision', { type: OK.type, evidenceId: OK.evidenceId, quote: OK.quote }],
  ])('rejects %s', (_name, msg) => {
    expect(ShowOnPageRequestSchema.safeParse(msg).success).toBe(false);
  });
  it('accepts a quote of exactly one snippet length', () => {
    expect(ShowOnPageRequestSchema.safeParse({ ...OK, quote: 'x'.repeat(MAX_SNIPPET_CHARS) }).success).toBe(true);
  });
});

describe('ShowOnPageResultSchema', () => {
  it.each(['shown', 'page_changed', 'not_found', 'ambiguous'])('accepts status %s', (status) => {
    expect(ShowOnPageResultSchema.parse({ status })).toEqual({ status });
  });
  it('rejects other statuses and any extra field (no page text can ride along)', () => {
    expect(ShowOnPageResultSchema.safeParse({ status: 'highlighted' }).success).toBe(false);
    expect(ShowOnPageResultSchema.safeParse({ status: 'shown', text: 'then $119.88/year' }).success).toBe(false);
    expect(ShowOnPageResultSchema.safeParse({}).success).toBe(false);
    expect(ShowOnPageResultSchema.safeParse(null).success).toBe(false);
  });
});
