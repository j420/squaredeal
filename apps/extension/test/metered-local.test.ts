/**
 * F39 (WP2): the metered local port records the adapter's reported source and the UTF-8 byte SIZE
 * of the approved page text per semantic field, passes payload and outcome through unchanged, and
 * never puts page text into the privacy log. PrivacyLog.clear empties the log (folded counts too).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { privacyMeterView, type PrivacyEvent } from '@sd/ui';
import { meteredLocalPort, payloadFieldBytes } from '../src/panel/metered-local.js';
import { PrivacyLog } from '../src/panel/App.js';
import type { LocalModelPort } from '../src/panel/controller.js';

const refused: LocalModelPort = { generate: async () => ({ ok: false, reason: 'capability_missing', source: 'unavailable', detail: 'api_missing' }) };

describe('payloadFieldBytes', () => {
  it('sums UTF-8 bytes of record text by role; unknown roles count as other; non-records are ignored', () => {
    const r = payloadFieldBytes([
      { evidenceId: 'ev_1', role: 'price', text: '$9.99' },
      { evidenceId: 'ev_2', role: 'terms', text: 'Renews — €10' }, // em dash and euro sign: 3 bytes each
      { evidenceId: 'ev_3', role: 'price', text: 'ab' },
      { evidenceId: 'ev_4', role: 'not-a-role', text: 'xyz' },
      { evidenceId: 'ev_5', role: 'terms', text: 42 }, null, 'loose string',
    ]);
    expect(r).toEqual({ fieldBytes: { price: 7, terms: 16, other: 3 }, totalBytes: 26 });
    expect(payloadFieldBytes({ records: [] })).toEqual({ fieldBytes: {}, totalBytes: 0 });
  });
});

describe('meteredLocalPort', () => {
  it('passes the payload and the outcome through unchanged and records source + sizes', async () => {
    const events: PrivacyEvent[] = [];
    const seen: unknown[] = [];
    const inner: LocalModelPort = { generate: async (p) => { seen.push(p); return { ok: false, reason: 'source_mismatch', source: 'in_cloud', detail: 'non-local result discarded' }; } };
    const payload = [{ evidenceId: 'ev_1', role: 'total', text: 'Due today $0.00' }];
    const out = await meteredLocalPort(inner, (e) => events.push(e), () => 7).generate(payload);
    expect(seen).toEqual([payload]);
    expect(out).toEqual({ ok: false, reason: 'source_mismatch', source: 'in_cloud', detail: 'non-local result discarded' });
    expect(events).toEqual([{ type: 'local_request', source: 'in_cloud', ok: false, reason: 'source_mismatch', fieldBytes: { total: 15 }, totalBytes: 15, at: 7, durationMs: 0 }]);
  });

  it("F39: records each call's failure reason (fixed enum) and its own duration, for every outcome", async () => {
    const outcomes = [
      { ok: false, reason: 'timeout', source: 'unknown', detail: 'Error' },
      { ok: false, reason: 'sdk_error', source: 'unknown', detail: 'AIError' },
      { ok: true, value: {}, source: 'on_device', durationMs: 1, promptId: 'N1', promptVersion: 'v' },
    ] as const;
    const events: PrivacyEvent[] = [];
    let t = 100;
    const ticks = [100, 30_100, 200, 450, 1000, 1640];
    const clock = () => (t = ticks.shift() ?? t);
    for (const o of outcomes) await meteredLocalPort({ generate: async () => o }, (e) => events.push(e), clock).generate([]);
    expect(events.map((e) => e.type === 'local_request' ? [e.reason ?? null, e.durationMs ?? null] : null)).toEqual([['timeout', 30_000], ['sdk_error', 250], [null, 640]]);
    // A clock that goes backwards (or is not a number) gives no duration, never a negative one.
    const ev2: PrivacyEvent[] = [];
    const back = [50, 10];
    await meteredLocalPort(refused, (e) => ev2.push(e), () => back.shift() ?? 0).generate([]);
    expect(ev2[0]).not.toHaveProperty('durationMs');
    const v = privacyMeterView(events);
    expect(v.runs.map((r) => r.text)).toEqual([
      'Stopped: the on-device model took too long, so there was no answer: no page text given to the AI. It took 30000 ms.',
      'Stopped: the on-device model reported an error, so there was no answer: no page text given to the AI. It took 250 ms.',
      'Ran on this device: no page text given to the AI. It took 640 ms.',
    ]);
    expect(v.stoppedRuns).toBe(2);
  });

  it('property: no page text, evidence id or URL ever reaches the log or the meter view', async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.record({ role: fc.constantFrom('price', 'terms', 'heading', 'zzz'), text: fc.string({ minLength: 1, maxLength: 40 }) }), { maxLength: 6 }), async (recs) => {
      const events: PrivacyEvent[] = [];
      const payload = recs.map((r, i) => ({ evidenceId: `ev_SDCANARYID${i}`, role: r.role, text: `SDCANARY ${r.text} https://shop.example/x` }));
      await meteredLocalPort(refused, (e) => events.push(e)).generate(payload);
      const dump = JSON.stringify(events) + JSON.stringify(privacyMeterView(events));
      expect(dump).not.toContain('SDCANARY');
      expect(dump).not.toContain('shop.example');
    }), { numRuns: 200 });
  });
});

describe('PrivacyLog.clear (F39)', () => {
  it('empties the log, including counts folded from older events, and notifies subscribers', () => {
    const log = new PrivacyLog();
    let notified = 0;
    log.subscribe(() => { notified++; });
    for (let i = 0; i < 3 * PrivacyLog.MAX; i++) log.push({ type: 'egress_blocked', channel: 'connect-src', at: i });
    log.push({ type: 'local_request', source: 'in_cloud', ok: false, fieldBytes: { terms: 9 }, totalBytes: 9, at: 1 });
    expect(privacyMeterView(log.snapshot()).blockedNetwork).toBe(3 * PrivacyLog.MAX);
    const before = notified;
    log.clear();
    expect(notified).toBe(before + 1);
    expect(log.snapshot()).toEqual([]);
    const v = privacyMeterView(log.snapshot());
    expect([v.blockedNetwork, v.onDeviceRuns, v.discardedNonLocal, v.guardRefusals, v.runs.length]).toEqual([0, 0, 0, 0, 0]);
    // It keeps working after a clear.
    log.push({ type: 'egress_blocked', channel: 'img-src', at: 9 });
    expect(privacyMeterView(log.snapshot()).blockedNetwork).toBe(1);
  });
});
