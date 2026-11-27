/** F33: observed state and source/revision stored with the receipt; schema guards (synthetic data). */
import { describe, expect, it } from 'vitest';
import { evaluate } from '@sd/engine';
import { ReceiptRecordSchema, createReceiptRecord, savedOfferStatus } from '../src/index.js';
import { PURCHASE, intentOf, introOption, offerOf } from './fixtures.js';

const offer = offerOf(introOption(), 'plus_monthly');
const intent = intentOf();
const decision = evaluate({ offer, intent, now: PURCHASE, clarify: false });
const base = { receiptId: 'rcpt_observation001', createdAt: PURCHASE, merchantLabel: 'Fictional Streams', planLabel: 'Plus monthly', offer, intent, decision };
const observation = {
  revision: offer.revision, capturedAt: PURCHASE, url: 'https://shop.example.test/checkout', title: 'Fictional checkout',
  controls: [{ controlId: 'ctl_addon_1', kind: 'checkbox' as const, labelEvidenceId: 'ev_checkout', state: 'unchecked', disabled: false, group: null, label: 'Add gift wrap' }],
};

describe('F33 receipt observation (observed state + source/revision)', () => {
  it('is saved with the record and survives the schema round trip', () => {
    const r = createReceiptRecord({ ...base, observation });
    expect(r.observation).toEqual(observation);
    expect(ReceiptRecordSchema.parse(JSON.parse(JSON.stringify(r))).observation).toEqual(observation);
  });
  it('an observation of another page revision is refused (not silently attached)', () => {
    expect(() => createReceiptRecord({ ...base, observation: { ...observation, revision: 'rev_other' } })).toThrow(/observation revision differs/);
  });
  it('malformed observed state is refused (unknown control kind, oversized label)', () => {
    const r = createReceiptRecord({ ...base, observation });
    expect(ReceiptRecordSchema.safeParse({ ...r, observation: { ...observation, controls: [{ ...observation.controls[0], kind: 'button' }] } }).success).toBe(false);
    expect(ReceiptRecordSchema.safeParse({ ...r, observation: { ...observation, controls: [{ ...observation.controls[0], label: 'x'.repeat(201) }] } }).success).toBe(false);
  });
  it('the user may leave the offer snapshot out: not comparable, reason recorded', () => {
    const r = createReceiptRecord({ ...base, keepOffer: false });
    expect(r.offer).toBeUndefined();
    expect(r.offerOmitted).toBe('not_selected');
    expect(savedOfferStatus(r)).toEqual({ ok: false, reason: 'not_saved' });
    expect(createReceiptRecord(base).offer).toBeDefined();
  });
});
