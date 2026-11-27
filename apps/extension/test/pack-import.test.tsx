// @vitest-environment jsdom
/**
 * WP1 F21/F23: PackImport states (idle, invalid with reasons, accepted candidate, cleared), driven
 * through the REAL PanelController and shared importer. FAKE: capture/extract ports (no page is
 * read here). The file is a synthetic pack (the shipped fictional fixture) or a tampered copy.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MAX_PACK_BYTES } from '@sd/domain';
import { PanelController, type ControllerDeps } from '../src/panel/controller.js';
import { PackImport, importReasonText } from '../src/panel/PackImport.js';
import { packDigest } from '../../../packages/extract/src/pack/index.js';

const NOW = '2026-11-26T12:00:00Z';
const PACK_TEXT = readFileSync('apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json', 'utf8');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.unstubAllGlobals(); });

function controller(): PanelController {
  const deps: ControllerDeps = {
    capture: { capture: vi.fn(async () => { throw new Error('not used'); }), onRevisionChanged: () => () => undefined },
    extract: { rules: vi.fn(() => null), validate: vi.fn(() => ({ proposal: null, rejected: [] })), merge: vi.fn((a) => a as never), compile: vi.fn(async () => { throw new Error('not used'); }), modelPayload: vi.fn(() => []) },
    local: null, now: () => NOW, merchantKeyFor: () => 'shop.sd-fixture.test', pack: null,
  };
  return new PanelController(deps);
}
function mount(c: PanelController, applied: boolean | null = null): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<PackImport api={c} applied={applied} />));
  return host;
}
async function pick(el: HTMLElement, file: File): Promise<void> {
  const input = el.querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  // Let file.arrayBuffer() and the async importer settle.
  for (let i = 0; i < 20 && /Checking/.test(status(el)); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
}
const t = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const status = (el: HTMLElement) => (el.querySelector('[data-testid=pack-import-status]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
const json = (text: string, name = 'pack.json') => new File([text], name, { type: 'application/json' });

describe('PackImport (F21/F23)', () => {
  it('idle: explains local-only, candidate-only; a JSON file input; no status', () => {
    const el = mount(controller());
    expect(el.textContent).toContain('kept in this panel’s memory only. Nothing is uploaded or saved');
    expect(el.textContent).toContain('An imported pack is a candidate, not reviewed');
    const input = el.querySelector<HTMLInputElement>('input[type=file]')!;
    expect(input.accept).toBe('application/json,.json');
    expect(el.querySelector('label')?.textContent).toBe('Pack file (JSON, up to 256 KB)');
    expect(status(el)).toBe('');
  });

  it('accepted: identity only (id, version, short digest, merchant, dates), labelled candidate; no fetch; file text never rendered', async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy);
    const c = controller();
    const el = mount(c);
    await pick(el, json(PACK_TEXT, 'brightline.json'));
    const s = status(el);
    expect(s).toContain('Using imported pack (candidate, not reviewed): pk_sd-fixture-shop-brightline v1.2.0');
    expect(s).toContain('For merchantshop.sd-fixture.test');
    expect(s).toContain('Valid until2027-11-20');
    expect(s).toContain('Built2026-11-20');
    expect(s).toMatch(/Digestsha256:f2a50351…6c732cd3/);
    expect(el.textContent).not.toContain('Cancellation requests are processed within 72 hours');
    expect(c.importedPack?.trust).toBe('imported-candidate');
    expect(fetchSpy).not.toHaveBeenCalled();
    // Stop using it → idle, controller cleared.
    const stop = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Stop using this pack')!;
    act(() => stop.click());
    expect(status(el)).toBe('');
    expect(c.importedPack).toBeNull();
  });

  it('applied=false says the pack is for another merchant/plan/region', async () => {
    const c = controller();
    const el = mount(c, false);
    await pick(el, json(PACK_TEXT));
    expect(status(el)).toContain('Not used on this page: it is for a different merchant, plan or region.');
  });

  it('invalid: tampered file → digest reason + code; nothing imported', async () => {
    const c = controller();
    const el = mount(c);
    await pick(el, json(PACK_TEXT.replace('within 72 hours', 'within 24 hours'), 'edited.json'));
    const s = status(el);
    expect(s).toContain('Not used: edited.json failed the checks. Nothing changed.');
    expect(s).toContain('the pack’s digest does not match its content');
    expect(s).toContain('Codes: digest_mismatch');
    expect(c.importedPack).toBeNull();
  });

  it('invalid: oversize is refused from the file size before reading; empty file too', async () => {
    const c = controller();
    const el = mount(c);
    const spy = vi.spyOn(c, 'importPackFile');
    const big = json(' '.repeat(MAX_PACK_BYTES + 1), 'big.json');
    await pick(el, big);
    expect(status(el)).toContain('the file is larger than 256 KB');
    await pick(el, json('', 'empty.json'));
    expect(status(el)).toContain('the file is empty');
    expect(spy).not.toHaveBeenCalled();
  });

  it('forged "reviewed" (re-signed) → accepted as candidate with the claim shown as ignored', async () => {
    const raw: Record<string, unknown> = { ...(JSON.parse(PACK_TEXT) as Record<string, unknown>), reviewState: 'reviewed' };
    delete raw['digest'];
    const signed = { ...raw, digest: await packDigest(raw as never) };
    const c = controller();
    const el = mount(c);
    await pick(el, json(JSON.stringify(signed)));
    expect(status(el)).toContain('Using imported pack (candidate, not reviewed)');
    expect(status(el)).toContain('The file says it is “reviewed”. That is ignored');
  });

  it('good pick, then a rejected pick: the pack in use stays shown with Stop, and the controller keeps it', async () => {
    const c = controller();
    const el = mount(c);
    await pick(el, json(PACK_TEXT, 'brightline.json'));
    const digest = c.importedPack?.digest;
    expect(digest).toBe(JSON.parse(PACK_TEXT).digest);
    for (const bad of [json(PACK_TEXT.replace('within 72 hours', 'within 24 hours'), 'edited.json'), json(' '.repeat(MAX_PACK_BYTES + 1), 'big.json'), json('', 'empty.json')]) {
      await pick(el, bad);
      expect(status(el)).toContain(`Not used: ${bad.name} failed the checks. Nothing changed: still using pk_sd-fixture-shop-brightline v1.2.0.`);
      const cur = el.querySelector('[data-testid=pack-import-current]');
      expect(t(cur)).toContain('Using imported pack (candidate, not reviewed): pk_sd-fixture-shop-brightline v1.2.0');
      expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Stop using this pack')).toBe(true);
      expect(c.importedPack?.digest).toBe(digest);
    }
    // Stop still works after the rejections.
    act(() => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Stop using this pack')!.click());
    expect(c.importedPack).toBeNull();
    expect(el.querySelector('[data-testid=pack-import-current]')).toBeNull();
  });

  it('race: a good pick still being checked, then an oversize pick → the good one is never applied unseen', async () => {
    const c = controller();
    const el = mount(c);
    const input = el.querySelector<HTMLInputElement>('input[type=file]')!;
    const fire = (f: File) => { Object.defineProperty(input, 'files', { configurable: true, value: [f] }); input.dispatchEvent(new Event('change', { bubbles: true })); };
    await act(async () => {
      fire(json(PACK_TEXT, 'brightline.json'));
      fire(json(' '.repeat(MAX_PACK_BYTES + 1), 'big.json'));
    });
    for (let i = 0; i < 30; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(c.importedPack).toBeNull();
    expect(el.querySelector('[data-testid=pack-import-current]')).toBeNull();
    expect(status(el)).toContain('Not used: big.json failed the checks. Nothing changed.');
  });

  it('race: a good pick still being checked, then a tampered pick → neither is applied', async () => {
    const c = controller();
    const el = mount(c);
    const input = el.querySelector<HTMLInputElement>('input[type=file]')!;
    const fire = (f: File) => { Object.defineProperty(input, 'files', { configurable: true, value: [f] }); input.dispatchEvent(new Event('change', { bubbles: true })); };
    await act(async () => {
      fire(json(PACK_TEXT, 'brightline.json'));
      fire(json(PACK_TEXT.replace('within 72 hours', 'within 24 hours'), 'edited.json'));
    });
    for (let i = 0; i < 30; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(c.importedPack).toBeNull();
    expect(el.querySelector('[data-testid=pack-import-current]')).toBeNull();
    expect(status(el)).toContain('Not used: edited.json failed the checks. Nothing changed.');
  });

  // Review 7: the good pick has already REACHED the controller (importPackFile called, the importer
  // still running) when the size/empty refusal comes. Only PackImport's own api.cancelPendingImport()
  // can stop it now: the component's sequence check is already past.
  for (const [label, bad] of [['oversize', () => json(' '.repeat(MAX_PACK_BYTES + 1), 'big.json')], ['empty', () => json('', 'empty.json')]] as const) {
    it(`race: good pick already inside importPackFile, then a ${label} pick → the refusal cancels it; nothing is applied`, async () => {
      const c = controller();
      const el = mount(c);
      const input = el.querySelector<HTMLInputElement>('input[type=file]')!;
      const fire = (f: File) => { Object.defineProperty(input, 'files', { configurable: true, value: [f] }); input.dispatchEvent(new Event('change', { bubbles: true })); };
      const cancel = vi.spyOn(c, 'cancelPendingImport');
      const orig = c.importPackFile.bind(c);
      let pending: Promise<unknown> | null = null;
      const spy = vi.spyOn(c, 'importPackFile').mockImplementation((b) => {
        const p = orig(b); // the controller has taken this import (its sequence moved); the importer runs
        pending = p;
        act(() => fire(bad())); // the refusal arrives while that import is in flight
        return p;
      });
      await act(async () => { fire(json(PACK_TEXT, 'brightline.json')); });
      for (let i = 0; i < 40 && (spy.mock.calls.length === 0 || pending === null); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(cancel).toHaveBeenCalledTimes(1);
      await act(async () => { await pending; });
      for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect(await pending).toEqual({ ok: false, reasons: ['superseded'] });
      expect(c.importedPack).toBeNull();
      const s = status(el);
      expect(s).toContain(`Not used: ${bad().name} failed the checks. Nothing changed.`);
      expect(s).not.toContain('still using');
      expect(el.querySelector('[data-testid=pack-import-current]')).toBeNull();
    });
  }

  it('every importer reason maps to fixed copy (no raw text echo)', () => {
    for (const r of ['oversize', 'json_parse', 'invalid_utf8', 'forbidden_key:__proto__', 'unknown_schema_version', 'schema:version', 'schema:scope.merchantKey', 'digest_mismatch', 'scope:stale', 'scenarioCandidates[0].evidenceRefs[1]:quote_not_found', 'packId:claims_status', 'something_new']) {
      const t = importReasonText(r);
      expect(t.length).toBeGreaterThan(5);
      expect(t).not.toContain(r);
    }
  });
});
