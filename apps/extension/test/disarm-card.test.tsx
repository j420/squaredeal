// @vitest-environment jsdom
/**
 * DisarmCard (jsdom). REAL: card, pure model, action orchestrator. FAKE: the messenger/locator
 * (jsdom has no chrome.*), standing in for the content script with synthetic fictional replies.
 * The real content script path is tests/e2e/disarm-store.spec.ts.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type DisarmRequest } from '@sd/domain';
import { createActionOrchestrator } from '../src/capture/action-orchestrator.js';
import { DisarmCard, NO_CHANGE_COPY, type DisarmApi } from '../src/panel/DisarmCard.js';

const DEMO = 'http://shop.sd-fixture.test';
const REV1 = `sha256:${'1'.repeat(64)}`, REV2 = `sha256:${'2'.repeat(64)}`;
const LABEL = 'Add Priority Support — $4.99/month';
function page(o: { url?: string; rev?: string; total: string; state: 'checked' | 'unchecked'; requestId?: string }): CaptureResult {
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: o.requestId ?? 'req_0123456789abcdef', sanitizedUrl: o.url ?? `${DEMO}/store/`, revision: o.rev ?? REV1,
    capturedAt: '2026-11-26T00:00:00Z', language: 'en', title: 'Fictional demo store',
    snippets: [
      { evidenceId: 'ev_label', role: 'control_label', text: LABEL, visibility: 'visible', order: 0, controlId: 'ctl_addon' },
      { evidenceId: 'ev_hint', role: 'terms', text: 'Optional. Billed today and every month until removed.', visibility: 'visible', order: 1, controlId: 'ctl_addon' },
      { evidenceId: 'ev_due', role: 'other', text: 'Due today', visibility: 'visible', order: 2 },
      { evidenceId: 'ev_amt', role: 'price', text: o.total, visibility: 'visible', order: 3 },
    ],
    controls: [{ controlId: 'ctl_addon', kind: 'checkbox', labelEvidenceId: 'ev_label', state: o.state, disabled: false, group: null }],
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null, host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

async function render(capture: CaptureResult, reply: (m: DisarmRequest) => unknown) {
  const sent: DisarmRequest[] = [];
  const orchestrator = createActionOrchestrator({ locate: async () => 'DOC-1', send: async (_t, _d, m) => { sent.push(m); return reply(m); } });
  const mint = vi.spyOn(orchestrator, 'mint');
  const api: DisarmApi = { demoOrigins: [DEMO], orchestrator, capturedTab: () => 7, tabUrl: async () => capture.sanitizedUrl };
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(<DisarmCard capture={capture} currentRevision={capture.revision} api={api} />); await new Promise((r) => setTimeout(r, 0)); });
  const setCurrentRevision = async (rev: string | null) => {
    await act(async () => { root!.render(<DisarmCard capture={capture} currentRevision={rev} api={api} />); await new Promise((r) => setTimeout(r, 0)); });
  };
  return { sent, mint, setCurrentRevision, text: () => host!.textContent ?? '', button: (name: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent === name) };
}
const click = async (b: HTMLButtonElement | undefined) => { expect(b).toBeDefined(); await act(async () => { b!.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const performed = (m: DisarmRequest, after: CaptureResult, observedState = 'unchecked') => ({
  type: 'sd.actionObserved', requestId: m.requestId, token: m.token, op: m.op, controlId: m.controlId, status: 'performed',
  observedState, afterControlId: 'ctl_addon', otherControlsChanged: false, outsideAttributesChanged: false, rowPresentationChanged: false, hiddenAreasChanged: false, undoEligible: true, after: { ...after, requestId: m.requestId },
});

describe('DisarmCard', () => {
  it('non-demo origin: guidance text only, no buttons, nothing minted or sent', async () => {
    const v = await render(page({ url: 'https://merchant.example/checkout', total: '$4.99', state: 'checked' }), () => undefined);
    expect(v.text()).toContain(`You can untick “${LABEL}” yourself on the page.`);
    expect(host!.querySelectorAll('button')).toHaveLength(0);
    expect(v.mint).not.toHaveBeenCalled();
  });

  it('two steps: preview changes nothing; confirm sends exactly one request; verified result shown; Undo is a new confirmed action', async () => {
    const v = await render(page({ total: '$4.99', state: 'checked' }), (m) => m.op === 'untick'
      ? performed(m, page({ rev: REV2, total: '$0.00', state: 'unchecked' }))
      : performed(m, page({ rev: REV1, total: '$4.99', state: 'checked' }), 'checked'));
    await click(v.button('Preview untick'));
    expect(v.text()).toContain(`We’ll untick: ${LABEL} ($4.99). Your total should go from $4.99 to $0.00 (modeled). We won’t press Buy.`);
    expect(v.sent).toHaveLength(0);
    expect(v.mint).not.toHaveBeenCalled();
    await click(v.button('Confirm: untick it'));
    expect(v.sent).toHaveLength(1);
    expect(v.text()).toContain(`“${LABEL}” is now unticked and the page total shows $0.00, as modeled.`);
    await click(v.button('Undo (tick it again)'));
    expect(v.text()).toContain('Your total should go from $0.00 to $4.99 (modeled).');
    expect(v.sent).toHaveLength(1);
    await click(v.button('Confirm: tick it again'));
    expect(v.sent).toHaveLength(2);
    expect(v.sent[1]).toMatchObject({ op: 'retick', expected: 'unchecked', revision: REV2 });
    expect(v.sent[0]!.token).not.toBe(v.sent[1]!.token);
    expect(v.text()).toContain(`“${LABEL}” is now ticked and the page total shows $4.99, as modeled.`);
  });

  it('box changed but total differs → reason-specific copy (not "nothing else touched"), no "Verified", NO Undo (R6) but a tick-it-yourself hint', async () => {
    const v = await render(page({ total: '$4.99', state: 'checked' }), (m) => performed(m, page({ rev: REV2, total: '$4.99', state: 'unchecked' })));
    await click(v.button('Preview untick'));
    await click(v.button('Confirm: untick it'));
    expect(v.text()).toContain('The page total isn’t what Square Deal modeled.');
    expect(v.text()).not.toContain(NO_CHANGE_COPY);
    expect(v.text()).toContain('Modeled total $0.00; the page shows $4.99.');
    expect(v.text()).not.toContain('Verified');
    expect(v.button('Undo (tick it again)')).toBeUndefined();
    expect(v.text()).toContain('If you want the add-on back, you can tick it yourself on the page.');
  });

  it('R7: panel verified but the content script judged the untick NOT clean → Verified shown, but no Undo (stricter wins)', async () => {
    const v = await render(page({ total: '$4.99', state: 'checked' }), (m) => ({ ...performed(m, page({ rev: REV2, total: '$0.00', state: 'unchecked' })), undoEligible: false }));
    await click(v.button('Preview untick'));
    await click(v.button('Confirm: untick it'));
    expect(v.text()).toContain('is now unticked and the page total shows $0.00, as modeled.');
    expect(v.button('Undo (tick it again)')).toBeUndefined();
  });

  it('box did not change → "Page didn’t change as expected; nothing else touched.", no Undo', async () => {
    const v = await render(page({ total: '$4.99', state: 'checked' }), (m) => performed(m, page({ rev: REV2, total: '$4.99', state: 'checked' }), 'checked'));
    await click(v.button('Preview untick'));
    await click(v.button('Confirm: untick it'));
    expect(v.text()).toContain(NO_CHANGE_COPY);
    expect(v.button('Undo (tick it again)')).toBeUndefined();
  });

  it.each<[string, (m: DisarmRequest) => unknown]>([
    ['no reply (page navigated / port closed)', () => undefined],
    ['null reply (content script failed after acting)', () => null],
    ['send threw', () => { throw new Error('message port closed'); }],
    ['malformed reply', () => ({ type: 'sd.actionObserved' })],
  ])('after a send: %s → "outcome unknown", never "Not changed."', async (_n, reply) => {
    const v = await render(page({ total: '$4.99', state: 'checked' }), reply);
    await click(v.button('Preview untick'));
    await click(v.button('Confirm: untick it'));
    expect(v.sent).toHaveLength(1);
    expect(v.text()).toContain('Square Deal may have changed the box; it couldn’t confirm the result — look at the page.');
    expect(v.text()).not.toContain('Not changed.');
    expect(v.text()).not.toContain('Nothing was changed');
  });

  it('content refusal is shown with fixed copy', async () => {
    const v = await render(page({ total: '$4.99', state: 'checked' }), (m) => ({ type: 'sd.actionObserved', requestId: m.requestId, token: m.token, op: m.op, controlId: m.controlId, status: 'refused', reason: 'stale_revision' }));
    await click(v.button('Preview untick'));
    await click(v.button('Confirm: untick it'));
    expect(v.text()).toContain('Not changed. The page changed since it was checked, so nothing was changed. Check the page again.');
  });

  it('panel already knows the page changed → refused locally, nothing minted or sent', async () => {
    const sent: DisarmRequest[] = [];
    const orchestrator = createActionOrchestrator({ locate: async () => null, send: async (_t, _d, m) => { sent.push(m); return undefined; } });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    const c = page({ total: '$4.99', state: 'checked' });
    await act(async () => { root!.render(<DisarmCard capture={c} currentRevision={REV2} api={{ demoOrigins: [DEMO], orchestrator, capturedTab: () => 7, tabUrl: async () => c.sanitizedUrl }} />); await new Promise((r) => setTimeout(r, 0)); });
    const btn = (n: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent === n);
    await click(btn('Preview untick'));
    await click(btn('Confirm: untick it'));
    expect(host.textContent).toContain('The page changed since it was checked');
    expect(sent).toHaveLength(0);
    expect(orchestrator.liveTokens()).toBe(0);
  });

  describe('Undo is revalidated against the current page and the ORIGINAL revision (captured before the preview)', () => {
    const REV3 = `sha256:${'3'.repeat(64)}`;
    const replies = (retickRev: string) => (m: DisarmRequest) => m.op === 'untick'
      ? performed(m, page({ rev: REV2, total: '$0.00', state: 'unchecked' }))
      : performed(m, page({ rev: retickRev, total: '$4.99', state: 'checked' }), 'checked');

    it('the page changed after "Verified" (panel told of another revision) → Undo refused visibly, nothing minted or sent', async () => {
      const v = await render(page({ total: '$4.99', state: 'checked' }), replies(REV1));
      await click(v.button('Preview untick'));
      await click(v.button('Confirm: untick it'));
      expect(v.text()).toContain('is now unticked and the page total shows $0.00, as modeled.');
      await v.setCurrentRevision(REV3); // a later change on the page
      await click(v.button('Undo (tick it again)'));
      await click(v.button('Confirm: tick it again'));
      expect(v.text()).toContain('Not changed. The page changed since it was checked, so nothing was changed. Check the page again.');
      expect(v.sent).toHaveLength(1); // only the untick
      expect(v.mint).toHaveBeenCalledTimes(1);
      expect(v.text()).not.toContain('is now ticked');
    });

    it('positive control: the panel saw exactly the verified post-untick revision → Undo is sent and verified', async () => {
      const v = await render(page({ total: '$4.99', state: 'checked' }), replies(REV1));
      await click(v.button('Preview untick'));
      await click(v.button('Confirm: untick it'));
      await v.setCurrentRevision(REV2); // the untick's own revision notice
      await click(v.button('Undo (tick it again)'));
      await click(v.button('Confirm: tick it again'));
      expect(v.sent).toHaveLength(2);
      expect(v.sent[1]).toMatchObject({ op: 'retick', revision: REV2 });
      expect(v.text()).toContain(`“${LABEL}” is now ticked and the page total shows $4.99, as modeled.`);
    });

    it('after Undo the box and total match but the page is NOT back to the original revision → not "Verified"', async () => {
      const v = await render(page({ total: '$4.99', state: 'checked' }), replies(REV3));
      await click(v.button('Preview untick'));
      await click(v.button('Confirm: untick it'));
      await click(v.button('Undo (tick it again)'));
      await click(v.button('Confirm: tick it again'));
      expect(v.sent).toHaveLength(2);
      expect(v.text()).toContain('The box is ticked again, but the page isn’t back to exactly how Square Deal first read it.');
      expect(v.text()).not.toContain('Verified');
      expect(v.text()).not.toContain('as modeled.');
    });
  });
});
