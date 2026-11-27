/**
 * The build-time allowlist must equal the digests of the bundled fixtures, and every fixture must
 * be listed. On drift this fails and prints the recomputed table (update it deliberately, after review).
 */
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sd/ai-cloud';
import { HYBRID_FIXTURE_ALLOWLIST } from '../src/allowlist.js';
import { HYBRID_FIXTURES } from '../src/fixtures.js';
import { fixtureDigestInput, fixturePayload, verifyFixture } from '../src/route.js';

describe('D1 build-time fixture allowlist', () => {
  it('lists exactly the bundled fixtures, with digests matching their exact payload and content', async () => {
    const recomputed: Record<string, { payload: string; fixture: string }> = {};
    for (const f of HYBRID_FIXTURES) recomputed[f.id] = { payload: await sha256Hex(fixturePayload(f)), fixture: await sha256Hex(fixtureDigestInput(f)) };
    expect(HYBRID_FIXTURE_ALLOWLIST, `recomputed allowlist:\n${JSON.stringify(recomputed, null, 2)}`).toEqual(recomputed);
    for (const f of HYBRID_FIXTURES) expect(await verifyFixture(f)).toMatchObject({ ok: true });
  });

  it('fixture ids are unique, payloads fit the prompt budget and carry no URL or page title', () => {
    expect(new Set(HYBRID_FIXTURES.map((f) => f.id)).size).toBe(HYBRID_FIXTURES.length);
    for (const f of HYBRID_FIXTURES) {
      const p = fixturePayload(f);
      expect(p.length).toBeLessThanOrEqual(6000);
      expect(p).not.toContain('https://');
      expect(p).not.toContain(f.capture.title);
    }
  });
});
