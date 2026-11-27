/**
 * F08 (triage 2026-11-27, blocker none): an applicable plan-help clause resolves the ACCESS question;
 * the same clause about another plan does not; a selected clause that contradicts the checkout stays a
 * CONFLICT (both sources cited, F25 contradiction support) and never yields definite assurance.
 * REAL: @sd/domain, @sd/extract rules + compile, @sd/engine, the panel's evidence-hunter. No model, no fakes.
 * Synthetic fictional data only.
 */
import { describe, expect, it } from 'vitest';
import { CaptureResultSchema, type CaptureResult, type Fact, type Intent } from '@sd/domain';
import { compileOffer, rulesClaims } from '@sd/extract';
import { evaluate, planExits } from '@sd/engine';
import { selection } from './hunt-fixtures.js';
import { combineCapture, huntTarget, judgeSelection, relabelEvidence, type AppliedSelection } from '../src/panel/evidence-hunter.js';

const NOW = '2026-11-26T00:00:00Z';
const REV = `sha256:${'a'.repeat(64)}`;
const COMBINED = `sha256:${'c'.repeat(64)}`;
const MERCHANT = 'shop.fictional.test';
const ACCESS_W1 = 'You keep access until the end of your trial or billing period.';
const ACCESS_W2 = 'Access ends as soon as you submit a cancellation request.';
const EFF_COMPLETE = 'Cancellation takes effect when processing is complete.';
const EFF_REQUEST = 'Cancellation takes effect at the time we receive your request.';

type Row = [id: string, role: 'heading' | 'price' | 'total' | 'terms' | 'notice' | 'control_label', text: string, controlId?: string];
const BASE_ROWS: Row[] = [
  ['head', 'heading', 'Fictional Gym membership'],
  ['annual', 'control_label', 'Annual', 'ctl_annual'],
  ['annual_price', 'price', '7-day free trial, then $119.88/year', 'ctl_annual'],
  ['monthly', 'control_label', 'Monthly', 'ctl_monthly'],
  ['monthly_price', 'price', '7-day free trial, then $12.99/month', 'ctl_monthly'],
  ['proc', 'terms', 'Cancellation requests are processed within 72 hours.'],
  ['tz', 'notice', 'All times and dates are in UTC.'],
];

function capture(extra: Row[]): CaptureResult {
  const rows = [...BASE_ROWS, ...extra];
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: `https://${MERCHANT}/checkout`, revision: REV, capturedAt: NOW, language: 'en', title: 'Fictional checkout',
    snippets: rows.map(([id, role, text, controlId], i) => ({ evidenceId: `ev_${id}`, role, text, visibility: 'visible', order: i, ...(controlId ? { controlId } : {}) })),
    controls: [
      { controlId: 'ctl_annual', kind: 'radio', labelEvidenceId: 'ev_annual', state: 'checked', disabled: false, group: 'plan' },
      { controlId: 'ctl_monthly', kind: 'radio', labelEvidenceId: 'ev_monthly', state: 'unchecked', disabled: false, group: 'plan' },
    ],
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}
async function compiled(c: CaptureResult) {
  const claims = rulesClaims(c);
  if (!claims) throw new Error('no claims');
  return compileOffer(claims, c, { now: NOW, merchantKey: MERCHANT, zone: 'UTC' });
}
const applied = (text: string, id = 'ev_sel_0001'): AppliedSelection => ({
  selection: selection(text, { id, heading: 'Help centre: cancelling' }) as AppliedSelection['selection'],
  sourceKind: 'policy', scope: { merchantKey: MERCHANT, observedAt: NOW, language: 'en' },
});
/** The panel's path: judge → (only if 'applies') combine → rules → compile → relabel provenance. */
async function withSelection(base: CaptureResult, text: string) {
  const offer0 = (await compiled(base)).offer;
  const a = applied(text);
  const j = judgeSelection(a.selection, offer0);
  if (j.applicability !== 'applies') return { judged: j.applicability, offer: offer0, evidence: (await compiled(base)).evidence };
  const c = combineCapture(base, [a], COMBINED);
  if (typeof c === 'string') throw new Error(c);
  const out = await compiled(c);
  return { judged: j.applicability, offer: out.offer, evidence: relabelEvidence(out.evidence, [a]) };
}
const intent: Intent = {
  id: 'intent_1', revision: 'i1', currency: 'USD', horizonEnd: '2027-12-01T00:00:00Z', recurrencePolicy: 'no_renewal_charge',
  explicitlyConfirmed: true, confirmedAt: NOW, accessUntil: '2026-12-02T00:00:00Z',
};
const run = (offer: Awaited<ReturnType<typeof compiled>>['offer']) => ({
  verify: evaluate({ offer, intent, now: NOW, zone: 'UTC' }),
  plan: planExits({ offer, intent, now: NOW, zone: 'UTC' }),
});
const refsOf = (f: Fact<unknown>) => ('refs' in f ? f.refs : []);

describe('F08: an applicable help-page clause resolves the access question', () => {
  const base = capture([['eff', 'terms', EFF_REQUEST]]);

  it('before: access end is unknown and it is the field the hunter asks about', async () => {
    const { offer } = await compiled(base);
    expect(offer.cancellation.accessEnd.kind).toBe('unknown');
    const { verify, plan } = run(offer);
    expect(huntTarget(verify, plan)?.field).toBe('cancellation.accessEnd');
  });

  it('after: the selected clause is applied, access end is evidenced by it (policy-page provenance), and the hunter moves on', async () => {
    const r = await withSelection(base, ACCESS_W1);
    expect(r.judged).toBe('applies');
    const ae = r.offer.cancellation.accessEnd;
    expect(ae).toMatchObject({ kind: 'observed', value: 'at_period_end' });
    expect(refsOf(ae).map((x) => x.evidenceId)).toEqual(['ev_sel_0001']);
    expect(refsOf(ae)[0]?.quote).toBe(ACCESS_W1.replace(/\.$/, ''));
    expect(r.evidence.find((e) => e.id === 'ev_sel_0001')).toMatchObject({ sourceKind: 'policy', captureMethod: 'selection' });
    const { verify, plan } = run(r.offer);
    expect(huntTarget(verify, plan)?.field).not.toBe('cancellation.accessEnd');
    for (const d of [verify, plan]) expect(d.coverage.gaps).not.toContainEqual({ kind: 'missing_field', field: 'cancellation.accessEnd' });
  });

  it('negative: the same clause about another plan of this checkout is not used; access end stays unknown', async () => {
    const r = await withSelection(base, `On the Monthly plan, you keep access until the end of your trial or billing period.`);
    expect(r.judged).toBe('does_not_apply');
    expect(r.offer.cancellation.accessEnd.kind).toBe('unknown');
    const { verify, plan } = run(r.offer);
    expect(huntTarget(verify, plan)?.field).toBe('cancellation.accessEnd');
  });
});

describe('F08/F25: a selected clause that contradicts the checkout stays unresolved (conflict, both cited)', () => {
  const cases = [
    { name: 'access end', field: 'cancellation.accessEnd', key: 'accessEnd' as const, page: ['acc', 'terms', ACCESS_W2] as Row, sel: ACCESS_W1, eff: EFF_REQUEST },
    { name: 'effective time (store scenario A)', field: 'cancellation.effectiveOn', key: 'effectiveOn' as const, page: ['eff', 'terms', EFF_COMPLETE] as Row, sel: EFF_REQUEST, eff: null },
  ];
  for (const k of cases) {
    it(`${k.name}: kind 'conflict' citing the checkout AND the policy page; engine reports a conflict gap and no definite assurance`, async () => {
      const extra: Row[] = [k.page, ...(k.eff ? [['eff', 'terms', k.eff] as Row] : [])];
      const base = capture(extra);
      const before = (await compiled(base)).offer.cancellation[k.key];
      expect(before.kind).toBe('observed'); // the checkout alone states it
      const r = await withSelection(base, k.sel);
      expect(r.judged).toBe('applies');
      const f = r.offer.cancellation[k.key];
      expect(f.kind).toBe('conflict');
      const ids = refsOf(f).map((x) => x.evidenceId).sort();
      expect(ids).toEqual([`ev_${k.page[0]}`, 'ev_sel_0001'].sort());
      const kinds = new Set(ids.map((id) => r.evidence.find((e) => e.id === id)?.sourceKind));
      expect(kinds).toEqual(new Set(['checkout', 'policy'])); // neither source is preferred or dropped
      // The exit-plan search (the query that models cancelling) reports the conflict and keeps the
      // field as an open question; the never-cancel baseline does not read it and claims nothing about it.
      const { verify, plan } = run(r.offer);
      expect(plan.coverage.complete).toBe(false);
      expect(plan.coverage.gaps).toContainEqual({ kind: 'conflict', field: k.field });
      expect(plan.clarifications.map((c) => c.field)).toContain(k.field);
      for (const d of [verify, plan]) expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
      // Control: a selection that AGREES with the checkout gives no conflict for that field.
      const agree = await withSelection(base, k.page[2]);
      expect(agree.offer.cancellation[k.key].kind).toBe('observed');
      expect(run(agree.offer).plan.coverage.gaps).not.toContainEqual({ kind: 'conflict', field: k.field });
    });
  }
});
