/**
 * D1 route orchestration with an injected FAKE generator (test-only; no Firebase, no model).
 * The fake "proposals" are built in this file from the fixture's own text; they stand in for a model
 * reply and are never shipped. Real Nano / cloud runs are NOT RUN here (owner runbooks G0b/G0c).
 */
import { describe, expect, it } from 'vitest';
import type { OfferProposal } from '@sd/domain';
import { rulesExtract } from '@sd/extract';
import { HYBRID_FIXTURES, fixtureById, type HybridFixture } from '../src/fixtures.js';
import { HYBRID_FIXTURE_ALLOWLIST } from '../src/allowlist.js';
import { baselineOutcome, fixturePayload, runHybrid, verifyFixture } from '../src/route.js';
import { fakeHybridGenerator } from './fake-hybrid-generator.js';

const clock = () => Date.UTC(2026, 10, 27, 9, 0, 0);
const FIT = fixtureById('fitness-annual-original')!;
const EFF = fixtureById('fitness-annual-effective-time')!;
/** Test-only stand-in for a model reply: the rules extractor's own (fully grounded) proposal. */
const grounded = (f: HybridFixture): OfferProposal => rulesExtract(f.capture)!;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe('allowlist gate (before any model call)', () => {
  it('a tampered fixture (one character of page text) is refused and the generator is never called', async () => {
    const gen = fakeHybridGenerator(() => ({ source: 'in_cloud', value: grounded(FIT) }));
    const tampered = clone(FIT);
    tampered.capture.snippets[1]!.text += '!';
    const r = await runHybrid(gen, tampered, 'prefer_on_device', clock);
    expect(r).toMatchObject({ kind: 'rejected', check: { ok: false, reason: 'payload_digest_mismatch' } });
    expect(gen.calls).toHaveLength(0);
  });

  it('a change outside the payload (intent, clock, hidden capture field) is refused too', async () => {
    const gen = fakeHybridGenerator(() => ({ source: 'in_cloud', value: grounded(FIT) }));
    const a = clone(FIT); a.cancelRequestAt = '2026-11-29T12:00:00Z';
    const b = clone(FIT); b.capture.sanitizedUrl = 'https://real-merchant.example/checkout';
    for (const t of [a, b]) {
      expect(fixturePayload(t)).toBe(fixturePayload(FIT));
      expect(await runHybrid(gen, t, 'prefer_on_device', clock)).toMatchObject({ kind: 'rejected', check: { reason: 'fixture_digest_mismatch' } });
    }
    expect(gen.calls).toHaveLength(0);
  });

  it('an unknown id, or a known id whose entry belongs to another fixture, is refused', async () => {
    const gen = fakeHybridGenerator(() => ({ source: 'in_cloud', value: {} }));
    expect(await runHybrid(gen, { ...clone(FIT), id: 'free-text' }, 'prefer_on_device', clock)).toMatchObject({ kind: 'rejected', check: { reason: 'unknown_fixture' } });
    const swapped = { ...HYBRID_FIXTURE_ALLOWLIST, [FIT.id]: HYBRID_FIXTURE_ALLOWLIST[EFF.id]! };
    expect(await runHybrid(gen, FIT, 'prefer_on_device', clock, swapped)).toMatchObject({ kind: 'rejected', check: { reason: 'payload_digest_mismatch' } });
    expect(gen.calls).toHaveLength(0);
  });

  it('every bundled fixture passes and the generator receives exactly the allowlisted payload', async () => {
    for (const f of HYBRID_FIXTURES) {
      const gen = fakeHybridGenerator(() => ({ source: 'in_cloud', value: grounded(f) }));
      expect(await verifyFixture(f)).toMatchObject({ ok: true, payloadSha256: HYBRID_FIXTURE_ALLOWLIST[f.id]!.payload });
      await runHybrid(gen, f, 'prefer_on_device', clock);
      expect(gen.calls).toEqual([{ promptId: 'N1_extractOffer', fixtureId: f.id, payload: fixturePayload(f), mode: 'prefer_on_device' }]);
    }
  });
});

describe('inferenceSource is reported exactly as the SDK result says', () => {
  it.each(['on_device', 'in_cloud'] as const)('%s', async (source) => {
    const gen = fakeHybridGenerator(() => ({ source, value: grounded(FIT) }));
    const r = await runHybrid(gen, FIT, 'prefer_on_device', clock);
    if (r.kind !== 'ran') throw new Error('expected a run');
    expect(r.source).toBe(source);
    expect(r.outcome).toMatchObject({ ok: true, source });
  });

  it('a result with any other source (unknown / rules) is not labelled and not used', async () => {
    const gen = fakeHybridGenerator(() => ({ source: 'unknown', value: grounded(FIT) }));
    const r = await runHybrid(gen, FIT, 'prefer_on_device', clock);
    expect(r).toMatchObject({ kind: 'ran', source: null, validation: null, rows: [], withModel: null });
  });
});

describe('model output is untrusted: validated, then the engine decides', () => {
  it('a grounded proposal agrees field by field with the rules, and the engine outcome is the same', async () => {
    const gen = fakeHybridGenerator(() => ({ source: 'on_device', value: grounded(FIT) }));
    const r = await runHybrid(gen, FIT, 'prefer_on_device', clock);
    if (r.kind !== 'ran') throw new Error('expected a run');
    const base = await baselineOutcome(FIT);
    expect(r.baseline.state).toBe(base.engine.state);
    expect(r.validation).toMatchObject({ ok: true, rejected: [] });
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((x) => x.agreement === 'agree')).toBe(true);
    expect(r.withModel?.state).toBe(r.baseline.state);
    expect(r.sameOutcome).toBe(true);
  });

  it('a value that differs from its own quote is rejected (model_rejected) and never reaches the engine', async () => {
    const bad = grounded(FIT);
    const annual = bad.options[0]!;
    if (annual.recurringAmount.status !== 'stated') throw new Error('fixture premise');
    annual.recurringAmount = { ...annual.recurringAmount, value: '1.00' };
    const gen = fakeHybridGenerator(() => ({ source: 'in_cloud', value: bad }));
    const r = await runHybrid(gen, FIT, 'prefer_on_device', clock);
    if (r.kind !== 'ran') throw new Error('expected a run');
    const row = r.rows.find((x) => x.field === 'recurringAmount' && x.scope === 'Annual')!;
    expect(row).toMatchObject({ agreement: 'model_rejected', model: '1.00', rules: '119.88', rejectReason: 'value_differs_from_quote' });
    expect(r.validation?.rejected).toContainEqual({ path: 'options[0].recurringAmount', reason: 'value_differs_from_quote' });
    // The rejected value is downgraded to not_stated, so the merged facts equal the rules facts.
    expect(r.withModel?.state).toBe(r.baseline.state);
  });

  it('a proposal citing text that is not in the fixture fails validation as a whole (no model engine run)', async () => {
    const fabricated = grounded(FIT);
    for (const o of fabricated.options) o.labelCite = { evidenceId: 'ev_nowhere', quote: 'Lifetime plan' };
    const gen = fakeHybridGenerator(() => ({ source: 'in_cloud', value: fabricated }));
    const r = await runHybrid(gen, FIT, 'prefer_on_device', clock);
    expect(r).toMatchObject({ kind: 'ran', source: 'in_cloud', validation: { ok: false, accepted: 0 }, withModel: null, sameOutcome: null });
  });

  it('a schema-invalid reply is an invalid_output failure: no proposal, rules baseline still shown', async () => {
    const gen = fakeHybridGenerator(() => ({ source: 'on_device', value: { options: 'all of them' } }));
    const r = await runHybrid(gen, FIT, 'prefer_on_device', clock);
    expect(r).toMatchObject({ kind: 'ran', outcome: { ok: false, reason: 'invalid_output' }, source: null, rows: [], withModel: null });
    if (r.kind === 'ran') expect(r.baseline.state).not.toBeNull();
  });

  it('an SDK failure shows no model result (nothing is substituted)', async () => {
    const gen = fakeHybridGenerator(() => ({ fail: 'sdk_error' }));
    const r = await runHybrid(gen, EFF, 'only_in_cloud', clock);
    expect(r).toMatchObject({ kind: 'ran', mode: 'only_in_cloud', outcome: { ok: false, reason: 'sdk_error' }, source: null, validation: null });
  });

  it('deterministic outcomes differ between fixtures that differ only in the effective-time wording', async () => {
    const [a, b] = await Promise.all([baselineOutcome(FIT), baselineOutcome(EFF)]);
    expect(a.engine.state).not.toBeNull();
    expect(b.engine.state).not.toBeNull();
    expect(a.engine.state).not.toBe(b.engine.state);
  });
});
