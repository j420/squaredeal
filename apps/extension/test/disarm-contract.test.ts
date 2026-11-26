/** F32 action contract (packages/domain/src/action.ts): strict, minimal, no intent/money/selectors. */
import { describe, expect, it } from 'vitest';
import { ACTION_TOKEN_TTL_MS, DisarmRequestSchema, DisarmResultSchema, type CaptureResult } from '@sd/domain';

const REV = `sha256:${'a'.repeat(64)}`;
const ok = {
  type: 'sd.disarm', requestId: 'req_0123456789abcdef', token: '0123456789abcdef0123456789abcdef', op: 'untick',
  controlId: 'ctl_addon', revision: REV, expected: 'checked', expiresAt: 1_800_000_030_000,
};
const after: CaptureResult = {
  type: 'sd.captureResult', requestId: 'req_0123456789abcdef', sanitizedUrl: 'http://shop.sd-fixture.test/store/', revision: REV,
  capturedAt: '2026-11-26T00:00:00Z', language: 'en', title: 'Fictional', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
};

describe('DisarmRequestSchema', () => {
  it('accepts the minimal request; TTL is 30 s', () => {
    expect(DisarmRequestSchema.safeParse(ok).success).toBe(true);
    expect(DisarmRequestSchema.safeParse({ ...ok, op: 'retick', expected: 'unchecked' }).success).toBe(true);
    expect(ACTION_TOKEN_TTL_MS).toBe(30_000);
  });
  it.each([
    ['extra key (selector)', { ...ok, selector: '#addon' }],
    ['extra key (intent / money limit)', { ...ok, intent: { maxTotal: 100 } }],
    ['extra key (url)', { ...ok, url: 'https://x.test/' }],
    ['op/expected mismatch', { ...ok, expected: 'unchecked' }],
    ['retick expecting checked', { ...ok, op: 'retick', expected: 'checked' }],
    ['unknown op (click)', { ...ok, op: 'click' }],
    ['short token', { ...ok, token: 'abc' }],
    ['uppercase token', { ...ok, token: '0123456789ABCDEF0123456789ABCDEF' }],
    ['bad controlId', { ...ok, controlId: 'button#buy' }],
    ['bad revision', { ...ok, revision: 'r1' }],
    ['non-integer expiry', { ...ok, expiresAt: 1.5 }],
    ['wrong type', { ...ok, type: 'sd.capture' }],
  ])('rejects %s', (_n, m) => {
    expect(DisarmRequestSchema.safeParse(m).success).toBe(false);
  });
});

describe('DisarmResultSchema', () => {
  const base = { type: 'sd.actionObserved', requestId: ok.requestId, token: ok.token, op: 'untick', controlId: 'ctl_addon' };
  it('refused carries only a typed reason', () => {
    expect(DisarmResultSchema.safeParse({ ...base, status: 'refused', reason: 'stale_revision' }).success).toBe(true);
    expect(DisarmResultSchema.safeParse({ ...base, status: 'refused', reason: 'because' }).success).toBe(false);
    expect(DisarmResultSchema.safeParse({ ...base, status: 'refused', reason: 'stale_revision', detail: 'x' }).success).toBe(false);
  });
  it('performed carries the observed value and a fresh capture, nothing else', () => {
    const p = { ...base, status: 'performed', observedState: 'unchecked', afterControlId: 'ctl_addon', otherControlsChanged: false, outsideAttributesChanged: false, rowPresentationChanged: false, hiddenAreasChanged: false, undoEligible: true, after };
    expect(DisarmResultSchema.safeParse(p).success).toBe(true);
    expect(DisarmResultSchema.safeParse({ ...p, modeledTotal: '0.00' }).success).toBe(false);
    expect(DisarmResultSchema.safeParse({ ...p, after: { ...after, html: '<b>' } }).success).toBe(false);
    expect(DisarmResultSchema.safeParse({ ...p, type: 'sd.captureResult' }).success).toBe(false);
  });
});
