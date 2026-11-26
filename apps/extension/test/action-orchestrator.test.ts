/**
 * Panel-side F32 orchestrator: token minting, single use, expiry, binding and reply validation.
 * The messenger is a test double (no chrome.* in Node); the real path is tests/e2e/disarm-store.spec.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult, DisarmRequest } from '@sd/domain';
import { createActionOrchestrator, type ActionBinding } from '../src/capture/action-orchestrator.js';

const REV = `sha256:${'a'.repeat(64)}`;
const binding: ActionBinding = { tabId: 7, documentId: 'DOC-1', revision: REV, controlId: 'ctl_addon', op: 'untick' };
const after = (requestId: string): CaptureResult => ({
  type: 'sd.captureResult', requestId, sanitizedUrl: 'http://shop.sd-fixture.test/store/', revision: `sha256:${'b'.repeat(64)}`,
  capturedAt: '2026-11-26T00:00:00Z', language: 'en', title: 'Fictional', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const performed = (m: DisarmRequest) => ({
  type: 'sd.actionObserved', requestId: m.requestId, token: m.token, op: m.op, controlId: m.controlId, status: 'performed',
  observedState: 'unchecked', afterControlId: 'ctl_addon', otherControlsChanged: false, outsideAttributesChanged: false, rowPresentationChanged: false, hiddenAreasChanged: false, undoEligible: true, after: after(m.requestId),
});

function setup(reply: (m: DisarmRequest) => unknown = performed) {
  let now = 1_800_000_000_000;
  const sent: { tabId: number; documentId: string | null; msg: DisarmRequest }[] = [];
  const send = vi.fn(async (tabId: number, documentId: string | null, msg: DisarmRequest) => { sent.push({ tabId, documentId, msg }); return reply(msg); });
  const orch = createActionOrchestrator({ send, locate: async () => 'DOC-1', now: () => now });
  return { orch, send, sent, advance: (ms: number) => { now += ms; }, now: () => now };
}

describe('action orchestrator', () => {
  it('mints random 128-bit tokens valid for exactly 30 s', () => {
    const { orch, now } = setup();
    const a = orch.mint(binding), b = orch.mint(binding);
    expect(a.token).toMatch(/^[0-9a-f]{32}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.expiresAt - now()).toBe(30_000);
    expect(orch.liveTokens()).toBe(2);
  });

  it('sends ONE strict request bound to {tab, document, revision, control, expected} and returns the validated result', async () => {
    const { orch, sent } = setup();
    const t = orch.mint(binding);
    const out = await orch.execute(t.token);
    expect(out.kind).toBe('result');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ tabId: 7, documentId: 'DOC-1' });
    expect(sent[0]!.msg).toMatchObject({ type: 'sd.disarm', token: t.token, op: 'untick', controlId: 'ctl_addon', revision: REV, expected: 'checked', expiresAt: t.expiresAt });
    expect(Object.keys(sent[0]!.msg).sort()).toEqual(['controlId', 'expected', 'expiresAt', 'op', 'requestId', 'revision', 'token', 'type']);
  });

  it('is single-use: a second execute with the same token is refused locally and nothing is sent', async () => {
    const { orch, send } = setup();
    const t = orch.mint(binding);
    await orch.execute(t.token);
    expect(await orch.execute(t.token)).toEqual({ kind: 'local_refusal', reason: 'token_unknown_or_used' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(orch.liveTokens()).toBe(0);
  });

  it('a send that fails AFTER being attempted is "outcome unknown" (never "not changed"), and the token is consumed', async () => {
    const { orch } = setup(() => { throw new Error('message port closed'); });
    const t = orch.mint(binding);
    expect(await orch.execute(t.token)).toEqual({ kind: 'unknown', reason: 'no_response' });
    expect(await orch.execute(t.token)).toEqual({ kind: 'local_refusal', reason: 'token_unknown_or_used' });
  });

  it('expires after 30 s: refused locally, nothing sent', async () => {
    const { orch, send, advance } = setup();
    const t = orch.mint(binding);
    advance(30_001);
    expect(await orch.execute(t.token)).toEqual({ kind: 'local_refusal', reason: 'token_expired' });
    expect(send).not.toHaveBeenCalled();
  });

  it('unknown/forged tokens are refused locally', async () => {
    const { orch, send } = setup();
    expect(await orch.execute('f'.repeat(32))).toEqual({ kind: 'local_refusal', reason: 'token_unknown_or_used' });
    expect(send).not.toHaveBeenCalled();
  });

  it.each<[string, (m: DisarmRequest) => unknown, string]>([
    ['no reply', () => undefined, 'no_response'],
    ['null reply (content script fails closed)', () => null, 'no_response'],
    ['not a DisarmResult', () => ({ type: 'sd.captureResult' }), 'invalid_response'],
    ['other token echoed', (m) => ({ ...performed(m), token: 'e'.repeat(32) }), 'invalid_response'],
    ['other request echoed', (m) => ({ ...performed(m), requestId: 'req_zzzzzzzzzzzz' }), 'invalid_response'],
    ['other control echoed', (m) => ({ ...performed(m), controlId: 'ctl_other' }), 'invalid_response'],
    ['other op echoed', (m) => ({ ...performed(m), op: 'retick' }), 'invalid_response'],
    ['after capture for another request', (m) => ({ ...performed(m), after: after('req_yyyyyyyyyyyy') }), 'invalid_response'],
    ['extra field', (m) => ({ ...performed(m), note: 'hi' }), 'invalid_response'],
  ])('a bad reply after sending → outcome unknown: %s', async (_n, reply, reason) => {
    const { orch } = setup(reply);
    expect(await orch.execute(orch.mint(binding).token)).toEqual({ kind: 'unknown', reason });
  });

  it('passes content-side refusals through as typed results', async () => {
    const { orch } = setup((m) => ({ type: 'sd.actionObserved', requestId: m.requestId, token: m.token, op: m.op, controlId: m.controlId, status: 'refused', reason: 'stale_revision' }));
    const out = await orch.execute(orch.mint(binding).token);
    expect(out).toMatchObject({ kind: 'result', result: { status: 'refused', reason: 'stale_revision' } });
  });

  it('retick requests carry expected=unchecked; prepare() returns the located document', async () => {
    const { orch, sent } = setup();
    expect(await orch.prepare(7)).toEqual({ tabId: 7, documentId: 'DOC-1' });
    await orch.execute(orch.mint({ ...binding, op: 'retick' }).token);
    expect(sent[0]!.msg).toMatchObject({ op: 'retick', expected: 'unchecked' });
  });
});
