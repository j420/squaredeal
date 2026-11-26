/**
 * Exact-quote invariant for every synthetic demo offer: each evidence quote anywhere in the offer
 * (facts, alternatives, zone, cancellation) occurs verbatim in that case's own page text
 * (checkoutSummary), and each ref names one of the offer's evidence ids. Guards every DEMO_CASES
 * entry, present and future.
 */
import { describe, expect, it } from 'vitest';
import type { EvidenceRef } from '@sd/domain';
import { DEMO_CASES } from '../src/demo.js';

/** Every EvidenceRef reachable in a value, with its JSON path. */
function refsIn(v: unknown, path = '$', out: { path: string; ref: EvidenceRef }[] = []): { path: string; ref: EvidenceRef }[] {
  if (Array.isArray(v)) v.forEach((x, i) => refsIn(x, `${path}[${i}]`, out));
  else if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.quote === 'string' && typeof o.evidenceId === 'string') out.push({ path, ref: o as unknown as EvidenceRef });
    else for (const [k, x] of Object.entries(o)) refsIn(x, `${path}.${k}`, out);
  }
  return out;
}

const NOW = '2026-11-26T10:00:00Z';

describe('synthetic demo offers: every evidence quote is in its own page text', () => {
  it.each(DEMO_CASES.map((c) => [c.merchantKey, c] as const))('%s', (_k, c) => {
    const offer = c.offer(NOW);
    const refs = refsIn(offer);
    expect(refs.length).toBeGreaterThan(0);
    const missing = refs.filter(({ ref }) => !c.checkoutSummary.includes(ref.quote)).map(({ path, ref }) => `${path}: "${ref.quote}"`);
    expect(missing).toEqual([]);
    const foreignIds = refs.filter(({ ref }) => !offer.evidenceIds.includes(ref.evidenceId)).map(({ path, ref }) => `${path}: ${ref.evidenceId}`);
    expect(foreignIds).toEqual([]);
  });

  it('each page text says it is fictional and not a merchant guarantee', () => {
    for (const c of DEMO_CASES) expect(c.checkoutSummary, c.merchantKey).toMatch(/fictional store \(not a real offer and not a merchant guarantee\)/);
  });

  it('evidence ids are not shared between cases', () => {
    const ids = DEMO_CASES.map((c) => c.offer(NOW).evidenceIds.join(','));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
