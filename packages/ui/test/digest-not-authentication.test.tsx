// @vitest-environment jsdom
/**
 * F25 (critic correction 2026-11-27): a content digest / pack fingerprint identifies a version of
 * some bytes. It is never presented as proof of who wrote them. These tests fail if the
 * "doesn't prove who wrote it" disclaimer is dropped, or if any rendered provenance copy starts
 * to describe a digest as verification, authentication or a signature.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { PackTrust } from '@sd/domain';
import { ProvenanceStrip } from '../src/components/ProvenanceStrip.js';
import { packFingerprint, packLaneView, type PackProvider } from '../src/provenance.js';

afterEach(cleanup);

/** Words that would turn a digest into an authenticity claim. */
export const AUTH_CLAIM = /\b(verif\w*|authentic\w*|signed|signature\w*|certif\w*|genuine|tamper[- ]?proof|proves?\s+(?:that|it\s+(?:came|is|was)|the\s+(?:author|origin|source)))\b/i;
const DISCLAIMER = 'identifies this pack version; it doesn’t prove who wrote it.';

const TRUSTS: PackTrust[] = ['bundled-reviewed', 'bundled-unreviewed', 'imported-candidate'];
const PROVIDERS: (PackProvider | undefined)[] = [undefined, 'developer-authored', 'firebase-ai-logic'];
const DIGEST = `sha256:${'ab'.repeat(32)}`;

describe('F25 digest is never claimed as authentication', () => {
  for (const trust of TRUSTS) for (const provider of PROVIDERS) for (const notUsed of [undefined, 'expired' as const]) {
    it(`pack lane (${trust}, ${provider ?? 'no provider'}, ${notUsed ? 'not used' : 'used'}) shows the disclaimer and no authenticity wording`, () => {
      const pack = { packId: 'pk_fictional', version: '1.0.0', trust, digest: DIGEST, ...(provider ? { provider } : {}), ...(notUsed ? { notUsed } : {}) };
      const { container } = render(<ProvenanceStrip local={null} pack={pack} />);
      const details = container.querySelector('.sd-lane__details');
      const fp = [...(details?.querySelectorAll('p') ?? [])].find((p) => p.textContent?.startsWith('Fingerprint'));
      expect(fp?.textContent).toBe(`Fingerprint ${packFingerprint(DIGEST)} ${DISCLAIMER}`);
      const all = container.textContent ?? '';
      expect(all).not.toMatch(AUTH_CLAIM);
      // The view model itself carries no authenticity field or wording either.
      const view = packLaneView(pack);
      expect(Object.keys(view).sort()).toEqual(['age', 'detail', 'fingerprint', 'identity', 'label', 'tone']);
      expect(`${view.label} ${view.detail}`).not.toMatch(AUTH_CLAIM);
    });
  }

  it('the claim pattern itself catches the wording it is meant to block (guards the guard)', () => {
    for (const bad of ['Verified by the merchant', 'Authenticated pack', 'signed by Brightline', 'This fingerprint proves it came from the shop', 'Certified terms', 'genuine pack'])
      expect(bad).toMatch(AUTH_CLAIM);
    for (const ok of ['it doesn’t prove who wrote it', 'Bundled and reviewed', 'checked against that text', 'Approved and frozen.'])
      expect(ok).not.toMatch(AUTH_CLAIM);
  });

  it('the fingerprint is a short prefix only and malformed digests are never shown as one', () => {
    expect(packFingerprint(DIGEST)).toBe('abababab');
    expect(packFingerprint('md5:abc')).not.toMatch(/^[0-9a-f]{8}$/);
  });
});
