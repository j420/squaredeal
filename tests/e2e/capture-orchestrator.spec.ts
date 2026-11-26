/**
 * FAKE-ADAPTER TEST (Node, no browser): the orchestrator's decision logic against a stub `chrome`
 * global and a scripted TabMessenger. Covers paths a real browser cannot produce on demand
 * (invalid/mismatched replies, a revision notice racing a reply, foreign senders). The real-browser
 * path is covered in capture-content.spec.ts.
 */
import { test, expect } from '@playwright/test';

type Listener = (m: unknown, s: chrome.runtime.MessageSender) => void;
const listeners = new Set<Listener>();
let injectFails = false;
(globalThis as unknown as { chrome: unknown }).chrome = {
  runtime: { id: 'ext-self', onMessage: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) } },
  scripting: { executeScript: async () => { if (injectFails) throw new Error('Cannot access contents of the page'); return []; } },
};
const deliver = (m: unknown, s: Partial<chrome.runtime.MessageSender>) => { for (const l of listeners) l(m, s as chrome.runtime.MessageSender); };
const { createCaptureOrchestrator, CaptureError } = await import('../../apps/extension/src/capture/orchestrator.js');

const REV_A = `sha256:${'a'.repeat(64)}`, REV_B = `sha256:${'b'.repeat(64)}`;
const reply = (requestId: string, revision = REV_A) => ({
  type: 'sd.captureResult', requestId, sanitizedUrl: 'http://shop.sd-fixture.test/x', revision, capturedAt: '2026-11-26T10:00:00Z',
  language: 'en', title: 't', snippets: [{ evidenceId: 'ev_1', role: 'heading', text: 'Hi', visibility: 'visible', order: 0 }], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof CaptureError ? e.code : `other:${String(e)}`; } };
const fromTab = (tabId: number, frameId = 0) => ({ id: 'ext-self', tab: { id: tabId } as chrome.tabs.Tab, frameId });

test.beforeEach(() => { listeners.clear(); injectFails = false; });

test('valid reply is accepted and its revision recorded', async () => {
  const o = createCaptureOrchestrator(async (_t, m) => reply(m.requestId));
  const r = await o.captureActiveTab(7);
  expect(r.revision).toBe(REV_A);
  expect(o.acceptedRevision(7)).toBe(REV_A);
});

test('request id is fresh, well-formed and sent with the strict request shape', async () => {
  const sent: unknown[] = [];
  const o = createCaptureOrchestrator(async (_t, m) => { sent.push(m); return reply(m.requestId); });
  await o.captureActiveTab(1); await o.captureActiveTab(1);
  expect(sent).toHaveLength(2);
  for (const m of sent) expect(Object.keys(m as object).sort()).toEqual(['requestId', 'type']);
  const ids = sent.map((m) => (m as { requestId: string }).requestId);
  expect(ids[0]).toMatch(/^req_[0-9a-f]{24}$/);
  expect(ids[0]).not.toBe(ids[1]);
});

test('typed failures: inject_failed, no_response, invalid_response, request_mismatch', async () => {
  injectFails = true;
  expect(await code(createCaptureOrchestrator(async (_t, m) => reply(m.requestId)).captureActiveTab(1))).toBe('inject_failed');
  injectFails = false;
  expect(await code(createCaptureOrchestrator(async () => undefined).captureActiveTab(1))).toBe('no_response');
  expect(await code(createCaptureOrchestrator(async () => { throw new Error('Receiving end does not exist'); }).captureActiveTab(1))).toBe('no_response');
  expect(await code(createCaptureOrchestrator(async () => null).captureActiveTab(1))).toBe('invalid_response');
  expect(await code(createCaptureOrchestrator(async (_t, m) => ({ ...reply(m.requestId), extra: 1 })).captureActiveTab(1))).toBe('invalid_response');
  expect(await code(createCaptureOrchestrator(async (_t, m) => ({ ...reply(m.requestId), snippets: [{ evidenceId: 'bad id', role: 'heading', text: 'x', visibility: 'visible', order: 0 }] })).captureActiveTab(1))).toBe('invalid_response');
  expect(await code(createCaptureOrchestrator(async () => reply('req_ffffffffffffffff')).captureActiveTab(1))).toBe('request_mismatch');
});

test('out-of-order: an older reply that resolves after a newer request was issued is rejected (superseded)', async () => {
  const pending: ((v: unknown) => void)[] = [];
  const ids: string[] = [];
  const o = createCaptureOrchestrator((_t, m) => { ids.push(m.requestId); return new Promise((res) => pending.push(res)); });
  const p1 = o.captureActiveTab(3);
  await new Promise((r) => setTimeout(r, 0));
  const p2 = o.captureActiveTab(3);
  await new Promise((r) => setTimeout(r, 0));
  pending[1]!(reply(ids[1]!, REV_B));  // newer answers first
  pending[0]!(reply(ids[0]!, REV_A));  // older arrives late
  expect(await code(p2)).toBe('ok');
  expect(await code(p1)).toBe('superseded');
  expect(o.acceptedRevision(3)).toBe(REV_B);
});

test('stale: a revision notice from the tab arriving after the request, with a different revision, rejects the reply', async () => {
  let release: (v: unknown) => void = () => undefined;
  let id = '';
  const o = createCaptureOrchestrator((_t, m) => { id = m.requestId; return new Promise((res) => { release = res; }); });
  const p = o.captureActiveTab(5);
  await new Promise((r) => setTimeout(r, 0));
  deliver({ type: 'sd.revisionChanged', revision: REV_B }, fromTab(5));
  release(reply(id, REV_A));
  expect(await code(p)).toBe('stale_revision');
  expect(o.acceptedRevision(5)).toBeNull();
});

test('a notice equal to the reply revision does not reject it (change already included)', async () => {
  let release: (v: unknown) => void = () => undefined;
  let id = '';
  const o = createCaptureOrchestrator((_t, m) => { id = m.requestId; return new Promise((res) => { release = res; }); });
  const p = o.captureActiveTab(5);
  await new Promise((r) => setTimeout(r, 0));
  deliver({ type: 'sd.revisionChanged', revision: REV_A }, fromTab(5));
  release(reply(id, REV_A));
  expect(await code(p)).toBe('ok');
});

test('onRevisionChanged: only validated notices from frame 0 of the captured tab, from this extension, that differ from the accepted revision', async () => {
  const o = createCaptureOrchestrator(async (_t, m) => reply(m.requestId));
  const seen: unknown[] = [];
  o.onRevisionChanged((n) => seen.push(n));
  await o.captureActiveTab(9);
  deliver({ type: 'sd.revisionChanged', revision: REV_A }, fromTab(9));          // same as accepted → no callback
  deliver({ type: 'sd.revisionChanged', revision: REV_B }, fromTab(8));          // other tab
  deliver({ type: 'sd.revisionChanged', revision: REV_B }, fromTab(9, 3));       // sub-frame
  deliver({ type: 'sd.revisionChanged', revision: REV_B }, { ...fromTab(9), id: 'other-ext' });
  deliver({ type: 'sd.revisionChanged', revision: 'sha256:xyz' }, fromTab(9));   // schema-invalid
  deliver({ type: 'sd.revisionChanged', revision: REV_B, extra: true }, fromTab(9));
  deliver({ type: 'sd.revisionChanged', revision: REV_B }, { id: 'ext-self', frameId: 0 }); // no tab (extension page)
  expect(seen).toEqual([]);
  deliver({ type: 'sd.revisionChanged', revision: REV_B }, fromTab(9));
  expect(seen).toEqual([{ tabId: 9, revision: REV_B }]);
  o.dispose();
  deliver({ type: 'sd.revisionChanged', revision: `sha256:${'c'.repeat(64)}` }, fromTab(9));
  expect(seen).toHaveLength(1);
});
