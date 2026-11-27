/**
 * F20/F37 (review WP5): the C3 payload kind comes from the LOCAL deterministic reconciliation.
 * Every "model reply" here is the TEST-ONLY fake generator (fake adapter, not real inference).
 * Real C3 is NOT RUN (G0c owner-blocked); the real PublicCloudModel refuses C3 documents.
 * Synthetic, fictional receipts only (built by the real pure engine via the records test fixtures).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initializeApp, deleteApp } from 'firebase/app';
import { money } from '@sd/domain';
import { C3_REVIEW_CASE_FILE, PublicCloudModel, c3Document } from '@sd/ai-cloud';
import { deriveStatus, type ReceiptRecord } from '../../../../packages/records/src/index.js';
import { ev, receiptFor, usd } from '../../../../packages/records/test/fixtures.js';
import { c3PayloadFromReconciliation } from '../src/casefile-payload.js';
import { approveDraft } from '../../../../packages/records/src/draft.js';
import { reviewCaseFile } from '../src/CaseFile.js';
import { CLOUD_MODEL_ID } from '../src/deps.js';
import { fakeGenerator } from './fake-generator.js';

const clock = () => Date.parse('2027-03-01T10:00:00Z');
const synthetic = (r: ReceiptRecord): ReceiptRecord => ({ ...r, merchantLabel: 'Fictional Fitness Plus', planLabel: 'annual membership' });
const intro = synthetic(receiptFor('intro'));
const chargeEv = (minor: number, at: string | null, over = {}) => ev({ eventType: 'CHARGE_OBSERVED', occurredAt: at, amount: usd(minor), planLabel: 'annual membership', source: 'user_report', ...over }, intro.receiptId);

function caseOf(events: ReturnType<typeof ev>[], r: ReceiptRecord = intro, caseId = 'syn_wp5_case') {
  const s = deriveStatus(events, { receipt: r });
  const entry = [...s.timeline, ...s.timeUnknown].find((t) => t.event.eventType === 'CHARGE_OBSERVED' && t.reconciliation);
  if (!entry?.reconciliation) throw new Error('no reconciled charge');
  return c3PayloadFromReconciliation({ caseId, receipt: r, charge: entry.event, reconciliation: entry.reconciliation });
}

async function review(json: string, reply: unknown) {
  const gen = fakeGenerator({ [C3_REVIEW_CASE_FILE.id]: reply });
  const r = await reviewCaseFile(gen, { ...(await approveDraft(json)), json }, json, clock);
  return { r, gen };
}

const fetchSpy = vi.fn();
afterEach(() => { vi.unstubAllGlobals(); fetchSpy.mockReset(); });

describe('C3 payload kind from local reconciliation (fake adapter, not real inference)', () => {
  it('disclosed renewal → kind "consistent" with the saved renewal facts; only the confirm template renders (fake adapter, not real inference)', async () => {
    const p = caseOf([chargeEv(1499, '2027-02-26T18:30:00Z')]);
    if (!p.ok) throw new Error(p.reasons.join());
    expect(p.payload.kind).toBe('consistent');
    expect(p.payload.facts.map((f) => [f.role, f.text])).toEqual([
      ['purchase_date', '26 Nov 2026 (UTC)'], ['charge_amount', '$14.99'], ['charge_date', '26 Feb 2027 (UTC)'],
      ['saved_recurring_amount', '$14.99'], ['renewal_terms', 'renews automatically, disclosed at purchase'],
    ]);
    const ok = await review(p.json, { templateId: 'confirm_renewal_terms', slots: { renewal_terms: 'f_renewal', amount: 'f_charge_amount', date: 'f_charge_date' } });
    if ('refused' in ok.r) throw new Error(ok.r.refused);
    expect(ok.r.verdict).toMatchObject({ ok: true, templateId: 'confirm_renewal_terms' });
    const text = ok.r.verdict?.ok ? ok.r.verdict.text : '';
    expect(text).toContain('Could you confirm that this charge relates to this plan?');
    expect(text).not.toMatch(/explain|differen|never|not disclosed/i);
    // A disclosed renewal cannot be turned into a request to explain an unexplained charge.
    const bad = await review(p.json, { templateId: 'ask_explain_charge', slots: { amount: 'f_charge_amount', date: 'f_charge_date' } });
    if ('refused' in bad.r) throw new Error(bad.r.refused);
    expect(bad.r.verdict).toEqual({ ok: false, reasons: ['template_not_applicable:ask_explain_charge'] });
  });

  it('unexplained amount → kind "discrepancy"; the confirm template is rejected (fake adapter, not real inference)', async () => {
    const p = caseOf([chargeEv(1498, '2027-02-26T18:30:00Z')]);
    if (!p.ok) throw new Error(p.reasons.join());
    expect(p.payload.kind).toBe('discrepancy');
    const bad = await review(p.json, { templateId: 'confirm_renewal_terms', slots: { renewal_terms: 'f_renewal', amount: 'f_charge_amount', date: 'f_charge_date' } });
    if ('refused' in bad.r) throw new Error(bad.r.refused);
    expect(bad.r.verdict).toEqual({ ok: false, reasons: ['template_not_applicable:confirm_renewal_terms'] });
    const ok = await review(p.json, { templateId: 'amount_differs', slots: { charged_amount: 'f_charge_amount', saved_amount: 'f_saved_amount', date: 'f_charge_date' } });
    if ('refused' in ok.r) throw new Error(ok.r.refused);
    expect(ok.r.verdict?.ok).toBe(true);
  });

  it('a renewal charge after a reported effective cancellation → "discrepancy", never "consistent" (fake adapter, not real inference)', () => {
    const p = caseOf([ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-02-20T00:00:00Z', source: 'user_report' }, intro.receiptId), chargeEv(1499, '2027-02-26T18:30:00Z')]);
    if (!p.ok) throw new Error(p.reasons.join());
    expect(p.payload.kind).toBe('discrepancy');
    // the amount is the saved one, so it is not presented as an amount difference
    expect(p.payload.facts.some((f) => f.role === 'saved_recurring_amount')).toBe(false);
  });

  it('missing evidence → kind "unresolved": unknown date, other currency (saved amount omitted, never converted)', () => {
    const noDate = caseOf([chargeEv(1499, null)]);
    expect(noDate.ok && [noDate.payload.kind, noDate.payload.facts.some((f) => f.role === 'charge_date')]).toEqual(['unresolved', false]);
    const eur = caseOf([chargeEv(1499, '2027-02-26T18:30:00Z', { amount: money('EUR', 1499n) })]);
    if (!eur.ok) throw new Error(eur.reasons.join());
    expect(eur.payload.kind).toBe('unresolved');
    expect(eur.payload.facts.find((f) => f.role === 'charge_amount')?.text).toBe('EUR 14.99');
    expect(eur.payload.facts.some((f) => f.role === 'saved_recurring_amount')).toBe(false);
  });

  it('fails closed: non-synthetic labels, non-syn case id, a consistent charge that is not the renewal', () => {
    const real = { ...intro, merchantLabel: 'Some Real Shop' };
    const s = deriveStatus([chargeEv(1499, '2027-02-26T18:30:00Z')], { receipt: real });
    const entry = s.timeline[0];
    if (!entry?.reconciliation) throw new Error('no rec');
    expect(c3PayloadFromReconciliation({ caseId: 'syn_x', receipt: real, charge: entry.event, reconciliation: entry.reconciliation })).toEqual({ ok: false, reasons: ['label_not_synthetic'] });
    expect(caseOf([chargeEv(1499, '2027-02-26T18:30:00Z')], intro, 'case_real').ok).toBe(false);
    // the $9.99 purchase charge is consistent but is not the saved renewal: no template fits → refused
    expect(caseOf([chargeEv(999, '2026-11-26T12:00:00Z')])).toEqual({ ok: false, reasons: ['consistent_charge_is_not_the_saved_renewal'] });
  });

  it('the REAL PublicCloudModel still refuses a reconciliation-built payload before any request (allowlist unchanged, 0 fetches)', async () => {
    vi.stubGlobal('fetch', fetchSpy);
    const p = caseOf([chargeEv(1499, '2027-02-26T18:30:00Z')]);
    if (!p.ok) throw new Error(p.reasons.join());
    const app = initializeApp({ apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, 'c3-wp5-refusal');
    try {
      const m = new PublicCloudModel({ app, model: CLOUD_MODEL_ID });
      const r = await m.generate(C3_REVIEW_CASE_FILE, c3Document(p.json, p.payload.caseId));
      expect(r).toEqual({ ok: false, reason: 'capability_missing', source: 'unavailable', detail: 'input_not_in_public_allowlist' });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { await deleteApp(app); }
  });
});
