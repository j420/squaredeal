// @vitest-environment jsdom
/**
 * F39 (WP2): per-call source + byte sizes per approved semantic field in privacyMeterView and the
 * PrivacyMeter, and the user-initiated "Clear log". Sizes only: no field ever holds raw text.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PAYLOAD_FIELDS, PRIVACY_RECENT_RUNS, PrivacyMeter, privacyMeterView, type PrivacyEvent } from '../src/index.js';

afterEach(cleanup);
const req = (source: string, ok: boolean, fieldBytes: Record<string, number>, at = 1): PrivacyEvent =>
  ({ type: 'local_request', source, ok, fieldBytes, totalBytes: Object.values(fieldBytes).reduce((a, b) => a + b, 0), at } as PrivacyEvent);

describe('privacyMeterView: per-run source and field sizes (F39)', () => {
  it('lists each local call with its reported source and per-field byte sizes', () => {
    const v = privacyMeterView([
      req('on_device', true, { price: 24, terms: 310, heading: 40 }),
      req('in_cloud', false, { total: 18 }),
      req('unknown', false, { terms: 7 }),
      req('unavailable', false, { terms: 300 }),
    ]);
    expect(v.runs.map((r) => r.text)).toEqual([
      'On this device: 374 bytes of page text handed to the model call (headings 40 B, prices 24 B, terms 310 B).',
      'Cloud — not expected here; discarded: 18 bytes of page text handed to the model call (totals 18 B).',
      'Unknown source; discarded: 7 bytes of page text handed to the model call (terms 7 B).',
      'Not run — on-device AI unavailable: nothing was handed to a model (300 bytes of page text prepared, then not used).',
    ]);
    expect(v.runs.map((r) => r.handedToModel)).toEqual([true, true, true, false]);
  });

  it('keeps only the last few calls, never says "0 bytes", and the counters are unchanged by these events', () => {
    const evs = Array.from({ length: PRIVACY_RECENT_RUNS + 3 }, (_, i) => req('on_device', true, { price: i + 1 }, i));
    const v = privacyMeterView(evs);
    expect(v.runs).toHaveLength(PRIVACY_RECENT_RUNS);
    expect(v.runs[0]?.totalBytes).toBe(4);
    expect(v.onDeviceRuns).toBe(0); // runs are counted from the adapter's own 'run' events only
    expect(privacyMeterView([req('on_device', true, {})]).runs[0]?.text).toBe('On this device: no page text handed to the model call.');
    expect(privacyMeterView([req('on_device', true, {})]).runs[0]?.text).not.toMatch(/\b0 bytes/);
  });

  it('a malformed event can never put text on screen: only enum keys with integer sizes are shown', () => {
    const evil = { type: 'local_request', source: 'in_cloud', ok: false, fieldBytes: { 'SDCANARY secret page text': 5, price: 'SDCANARY-2' as unknown as number, terms: 1.5, notice: -1, total: 3 }, totalBytes: 'x' as unknown as number, at: 1 } as PrivacyEvent;
    const v = privacyMeterView([evil]);
    expect(JSON.stringify(v)).not.toContain('SDCANARY');
    expect(v.runs[0]?.fields).toEqual([{ field: 'total', label: 'totals', bytes: 3 }]);
    expect(v.runs[0]?.totalBytes).toBe(3);
  });

  it('every payload field has fixed copy (the snippet-role enum)', () => {
    const all = Object.fromEntries(PAYLOAD_FIELDS.map((f, i) => [f, i + 1]));
    expect(privacyMeterView([req('on_device', true, all)]).runs[0]?.fields).toHaveLength(PAYLOAD_FIELDS.length);
  });

  it('scope says this panel only and says what the log keeps', () => {
    const v = privacyMeterView([]);
    expect(v.scope).toContain('Counts cover this panel only');
    expect(v.scope).toContain('last cleared');
    expect(v.scope).toContain('never page text or web addresses');
  });
});

describe('PrivacyMeter component (F39)', () => {
  it('renders recent calls and a Clear log control with honest copy', () => {
    const onClear = vi.fn();
    render(<PrivacyMeter events={[req('in_cloud', false, { total: 18 })]} onClear={onClear} />);
    expect(screen.getByText('Recent model calls (sizes only)')).toBeTruthy();
    expect(screen.getByText(/Cloud — not expected here; discarded: 18 bytes/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Clears this panel’s log only; nothing is sent.');
    fireEvent.click(screen.getByRole('button', { name: 'Clear log' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('Cleared this panel’s log. Nothing was sent.');
  });

  it('no Clear log control unless the host provides one; no runs list without calls', () => {
    render(<PrivacyMeter events={[]} />);
    expect(screen.queryByRole('button', { name: 'Clear log' })).toBeNull();
    expect(screen.queryByText('Recent model calls (sizes only)')).toBeNull();
  });
});
