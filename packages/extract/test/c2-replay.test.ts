/**
 * WP1 F22: persisted validator run log replay. The committed log is a FAKE (fake adapter, not real
 * inference): hand-written C1/C2 replies. The replay runs the REAL validator → pack builder →
 * packToEngineHints → pure engine and pins the accepted/rejected counts with reasons and the added
 * material witnesses vs the baseline, including a zero-additions case.
 * Real envelopes recorded after G0c go in test/fixtures/c2-real-envelope/ (NOT RUN until then).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkReport } from '../../../evidence/schema/validate-harness-report.mjs';
import { replay, type RunLog } from './c2-replay.js';

const FAKE_LOG = JSON.parse(readFileSync('evidence/WP1/c2-validator-fake-adapter.json', 'utf8')) as RunLog;
const REAL_DIR = 'packages/extract/test/fixtures/c2-real-envelope';
const realLogs = readdirSync(REAL_DIR).filter((f) => f.endsWith('.json'));

describe('C2 validator log replay (fake adapter, not real inference)', () => {
  it('the log is labelled as a fake and carries a valid ci-fake-adapter harness report', () => {
    expect(FAKE_LOG.label).toBe('fake adapter, not real inference');
    expect(checkReport(FAKE_LOG.report)).toEqual([]);
    expect(FAKE_LOG.report['inferenceSource']).toBe('fake_adapter');
  });

  it('pins accepted/rejected counts with reasons, and the added material witnesses per intent (incl. zero)', async () => {
    const r = await replay(FAKE_LOG);
    expect(r.pins.c1).toEqual({ accepted: 3, rejected: { quote_not_found: 1 } });
    expect(r.pins.c2).toEqual({
      accepted: 3,
      rejected: { duplicate: 1, hypothesis_field_not_in_quote: 1, out_of_range: 1, processing_exceeds_stated_bound: 1, quote_not_found: 1, unknown_template: 1 },
    });
    expect(r.pins.c2.accepted + Object.values(r.pins.c2.rejected).reduce((a, b) => a + b, 0)).toBe((FAKE_LOG.c2 as { scenarioCandidates: unknown[] }).scenarioCandidates.length);
    // Zero-additions case: with no access need, every candidate conflict is one the baseline already finds.
    expect(r.pins.material['no-access-need']).toEqual({ count: 0, pairs: [] });
    // With an access need, the access-reading hypothesis adds one conditional pair the baseline lacks.
    expect(r.pins.material['access-through-trial']).toEqual({ count: 1, pairs: ['cancel_timing|access'] });
    // Candidate pack: nothing definite, the baseline state never changes, no fact merged.
    for (const h of Object.values(r.hints)) {
      expect(h.appliedFacts).toEqual([]);
      for (const c of h.candidates) for (const w of c.witnesses) expect(w.definite).toBe(false);
    }
    expect(r.pack?.reviewState).toBe('candidate');
    if (FAKE_LOG.expected) expect(r.pins).toEqual(FAKE_LOG.expected);
  });

  it('replay is deterministic (same log → same pins and pack digest)', async () => {
    const a = await replay(FAKE_LOG);
    const b = await replay(FAKE_LOG);
    expect(b.pins).toEqual(a.pins);
    expect(b.pack?.digest).toBe(a.pack?.digest);
  });
});

describe('recorded real C2 envelopes (owner G0c)', () => {
  if (realLogs.length === 0) {
    it.skip('NOT RUN: no real C2 envelope recorded yet (owner G0c); see test/fixtures/c2-real-envelope/README.md', () => undefined);
    return;
  }
  for (const f of realLogs) {
    it(`${f}: real harness report, synthetic only, pins match`, async () => {
      const log = JSON.parse(readFileSync(`${REAL_DIR}/${f}`, 'utf8')) as RunLog;
      expect(checkReport(log.report)).toEqual([]);
      expect(log.report['harness']).toBe('G0c-cloud-policy');
      expect(log.report['inferenceSource']).toBe('in_cloud');
      expect(log.expected, 'a recorded envelope must carry its reviewed `expected` pins').toBeDefined();
      const r = await replay(log);
      expect(r.pins).toEqual(log.expected);
      for (const h of Object.values(r.hints)) for (const c of h.candidates) for (const w of c.witnesses) expect(w.definite).toBe(false);
    });
  }
});
