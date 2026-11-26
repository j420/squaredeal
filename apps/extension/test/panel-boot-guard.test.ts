// @vitest-environment jsdom
/**
 * boot.ts click guard (egress hardening): links to non-extension URLs are cancelled; the ONLY
 * exception is a same-origin blob: URL on an anchor with a non-empty `download` attribute (the
 * calendar reminder download). Real boot.ts, imported as the extension pages import it.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.__SD_DISABLE_HARDENING__ = false;
  // In the extension, chrome.runtime.getURL('') is `${location.origin}/`.
  g.chrome = { runtime: { getURL: (p: string) => `${location.origin}/${p}` } };
  // boot.ts makes `window.open` non-configurable; on vitest's jsdom global that breaks environment
  // teardown (it deletes the keys it installed). Give boot.ts a stand-in `window` for that one
  // property; the click guard under test is installed on the real `document`.
  vi.stubGlobal('window', Object.create(window) as Window);
  try { await import('../src/panel/boot.js'); } finally { vi.unstubAllGlobals(); }
  // Stop jsdom from attempting navigation for clicks the guard let through (records the verdict first).
  window.addEventListener('click', (e) => { (e as MouseEvent & { sdAllowed?: boolean }).sdAllowed = !e.defaultPrevented; e.preventDefault(); });
});

function clickLink(href: string, download?: string, type: 'click' | 'auxclick' = 'click'): boolean {
  const a = document.createElement('a');
  a.href = href;
  if (download !== undefined) a.setAttribute('download', download);
  a.textContent = 'link';
  document.body.append(a);
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: type === 'auxclick' ? 1 : 0 });
  a.dispatchEvent(ev);
  a.remove();
  return type === 'click' ? (ev as MouseEvent & { sdAllowed?: boolean }).sdAllowed === true : !ev.defaultPrevented;
}

describe('boot.ts link guard', () => {
  it('cancels an external link (click and auxclick), with or without a download attribute', () => {
    expect(clickLink('https://merchant.example.test/account')).toBe(false);
    expect(clickLink('https://merchant.example.test/file.ics', 'file.ics')).toBe(false);
    expect(clickLink('https://merchant.example.test/account', undefined, 'auxclick')).toBe(false);
  });

  it('allows a blob: download minted by this origin', () => {
    expect(location.origin).not.toBe('null');
    expect(clickLink(`blob:${location.origin}/6f1c7c2e-0000-4000-8000-000000000001`, 'square-deal-cancel-reminder.ics')).toBe(true);
  });

  it('cancels a same-origin blob without a (non-empty) download attribute', () => {
    expect(clickLink(`blob:${location.origin}/6f1c7c2e-0000-4000-8000-000000000002`)).toBe(false);
    expect(clickLink(`blob:${location.origin}/6f1c7c2e-0000-4000-8000-000000000003`, '')).toBe(false);
    expect(clickLink(`blob:${location.origin}/6f1c7c2e-0000-4000-8000-000000000004`, '   ')).toBe(false);
  });

  it('cancels a foreign-origin blob even with a download attribute', () => {
    expect(clickLink('blob:chrome-extension://abcdefghijklmnopabcdefghijklmnop/6f1c7c2e-0000-4000-8000-000000000005', 'x.ics')).toBe(false);
    expect(clickLink('blob:https://merchant.example.test/6f1c7c2e-0000-4000-8000-000000000006', 'x.ics')).toBe(false);
    // Prefix trick: same origin text followed by more host characters is a different origin.
    expect(clickLink(`blob:${location.origin}.evil.test/6f1c7c2e-0000-4000-8000-000000000007`, 'x.ics')).toBe(false);
  });

  it('still allows the extension’s own pages (unchanged behaviour)', () => {
    expect(clickLink(`${location.origin}/panel.html`)).toBe(true);
  });
});
