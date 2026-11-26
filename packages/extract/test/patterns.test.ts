/**
 * F29 Scan (H narrow scope): positive / honest / unknown fixtures for both H categories, negation and
 * opt-in wording, suspicious (possibly hidden) snippets, first-observation rules, quote integrity and
 * neutral wording. Real pipeline: rulesExtract → validateProposal → compileOffer → scanPatterns.
 */
import { describe, expect, it } from 'vitest';
import { checkRef, type CaptureResult, type Evidence } from '@sd/domain';
import { compileOffer, rulesExtract, scanPatterns, validateProposal, type PatternFinding } from '../src/index.js';
import { CTX, honestTrial } from './fixtures.js';
import { addOnPage, later, renewalPage, twoPlanPage } from './patterns-fixtures.js';
import { storeTrial } from './store-fixtures.js';

async function scan(c: CaptureResult, first: CaptureResult | null = c) {
  const v = validateProposal(rulesExtract(c), c);
  expect(v.proposal).not.toBeNull();
  const r = await compileOffer(v.proposal!, c, { ...CTX, now: c.capturedAt > CTX.now ? c.capturedAt : CTX.now });
  return { findings: scanPatterns({ capture: c, offer: r.offer, firstCapture: first }), offer: r.offer, evidence: r.evidence };
}
const of = (fs: PatternFinding[], cat: PatternFinding['category']) => fs.filter((f) => f.category === cat);
const PRE = 'preselected_optional_addon' as const;
const REN = 'renewal_not_near_price' as const;
const BANNED = ['dark pattern', 'deceptive', 'trick', 'scam', 'illegal', 'manipulat', 'sneak', 'hidden fee', 'safe', 'guaranteed'];

describe('F29(a) preselected optional add-on', () => {
  it('positive: optional wording + ticked at the first read → observed, quotes first, then the control observation', async () => {
    const { findings } = await scan(addOnPage({ checked: true }));
    const [f] = of(findings, PRE);
    expect(of(findings, PRE)).toHaveLength(1);
    expect(f).toMatchObject({ status: 'observed', subject: { kind: 'add_on', id: 'addon_gift' }, confidence: 'none', unknownBecause: null });
    expect(f!.observedFacts.map((x) => x.kind)).toEqual(['quote', 'quote', 'control_state']);
    expect(f!.observedFacts[1]).toMatchObject({ evidenceId: 'ev_gift_hint', quote: 'Optional', about: 'optional_wording' });
    expect(f!.observedFacts[2]).toMatchObject({ firstState: 'checked', firstObservedAt: '2026-11-26T00:00:00Z', currentState: 'checked' });
    expect(f!.suspectedPattern).toMatch(/already ticked when the page was first read/);
  });

  it('store-shaped page (radio plans + Priority Support checkbox ticked at first read) → observed', async () => {
    const { findings } = await scan(storeTrial({ addOnChecked: true }));
    expect(of(findings, PRE)).toMatchObject([{ status: 'observed', subject: { id: 'addon_addon' } }]);
  });

  it('still observed after the consumer unticks it: the first read is what counts, the current state is reported too', async () => {
    const first = addOnPage({ checked: true });
    const now = later(addOnPage({ checked: false }));
    const [f] = of((await scan(now, first)).findings, PRE);
    expect(f).toMatchObject({ status: 'observed' });
    expect(f!.observedFacts.at(-1)).toMatchObject({ firstState: 'checked', currentState: 'unchecked' });
  });

  it('honest: unticked at the first read → nothing, also after the consumer ticks it', async () => {
    expect(of((await scan(addOnPage({ checked: false }))).findings, PRE)).toEqual([]);
    expect(of((await scan(later(addOnPage({ checked: true })), addOnPage({ checked: false }))).findings, PRE)).toEqual([]);
    expect(of((await scan(storeTrial())).findings, PRE)).toEqual([]);
  });

  it('unknown: no initial observation → "can\'t tell whether it was preselected", never observed', async () => {
    const [f] = of((await scan(addOnPage({ checked: true }), null)).findings, PRE);
    expect(f).toMatchObject({ status: 'unknown', unknownBecause: 'initial_state_not_observed', suspectedPattern: null, confidence: 'none' });
    // unticked and no first read: nothing to say
    expect(of((await scan(addOnPage({ checked: false }), null)).findings, PRE)).toEqual([]);
  });

  it('unknown: a first read of a DIFFERENT page, or one without this control, is not an initial observation', async () => {
    const other = { ...addOnPage({ checked: true }), sanitizedUrl: 'https://other.example.test/checkout' };
    expect(of((await scan(later(addOnPage({ checked: true })), other)).findings, PRE)).toMatchObject([{ status: 'unknown', unknownBecause: 'initial_state_not_observed' }]);
    const noBox = { ...addOnPage({ checked: true }), controls: [] };
    expect(of((await scan(later(addOnPage({ checked: true })), noBox)).findings, PRE)).toMatchObject([{ status: 'unknown', unknownBecause: 'control_not_in_first_read' }]);
    // a first read AFTER the current one is not "first"
    expect(of((await scan(addOnPage({ checked: true }), later(addOnPage({ checked: true }), 'ef', '2026-11-27T00:00:00Z'))).findings, PRE))
      .toMatchObject([{ status: 'unknown', unknownBecause: 'initial_state_not_observed' }]);
  });

  it('unknown: the control\'s label changed between the first read and now', async () => {
    const first = addOnPage({ checked: true });
    const changed = { ...first, snippets: first.snippets.map((s) => (s.evidenceId === 'ev_gift' ? { ...s, text: 'Add premium gift wrap — $6.00 today' } : s)) };
    expect(of((await scan(later(addOnPage({ checked: true })), changed)).findings, PRE)).toMatchObject([{ status: 'unknown', unknownBecause: 'control_not_in_first_read' }]);
  });

  it('negation: "Not optional" / "Required" ticked boxes are not optional add-ons → nothing', async () => {
    for (const hint of ['Not optional. Required for delivery.', 'Required with this box.', 'Mandatory handling for fragile items.']) {
      expect(of((await scan(addOnPage({ checked: true, hint }))).findings, PRE), hint).toEqual([]);
    }
  });

  it('conflicting optional wording → unknown, never observed', async () => {
    const { findings } = await scan(addOnPage({ checked: true, hint: 'Optional.', extraHint: 'This add-on is required.' }));
    for (const f of of(findings, PRE)) expect(f.status).toBe('unknown');
  });

  it('suspicious snippets are never used: hidden "Optional" hint or hidden label → nothing', async () => {
    expect(of((await scan(addOnPage({ checked: true, hintVis: 'suspicious' }))).findings, PRE)).toEqual([]);
    expect(of((await scan(addOnPage({ checked: true, labelVis: 'suspicious' }))).findings, PRE)).toEqual([]);
  });
});

describe('F29(b) renewal not stated near the price', () => {
  it('positive: renewal only in the fine print; price and total lines silent → observed, citing both', async () => {
    const [f] = of((await scan(renewalPage())).findings, REN);
    expect(f).toMatchObject({ status: 'observed', subject: { kind: 'option', id: 'main' }, confidence: 'none' });
    expect(f!.suspectedPattern).toBe('Renews automatically — stated in the fine print, not next to the price.');
    const abouts = f!.observedFacts.map((x) => (x.kind === 'quote' ? x.about : x.kind));
    expect(abouts).toEqual(['renewal_terms', 'price_near', 'price_near']);
    expect(f!.observedFacts[0]).toMatchObject({ evidenceId: 'ev_renew', quote: 'Your membership renews automatically every year at $119.88 until you cancel' });
  });

  it('honest: the price line states the period ("per year", "/month", "billed annually", "renews") → nothing', async () => {
    for (const price of ['Try 7 days free, then $119.88 per year', '$119.88/year after your trial', '$119.88 billed annually', '$119.88, renews each year until cancelled']) {
      expect(of((await scan(renewalPage({ price }))).findings, REN), price).toEqual([]);
    }
    expect(of((await scan(honestTrial())).findings, REN)).toEqual([]);
    expect(of((await scan(storeTrial())).findings, REN)).toEqual([]);
    expect(of((await scan(storeTrial({ selected: 'monthly' }))).findings, REN)).toEqual([]);
    expect(of((await scan(twoPlanPage({ annualPrice: '7-day free trial, then $119.88/year' }))).findings, REN)).toEqual([]);
  });

  it('honest: the total line states the renewal → nothing', async () => {
    expect(of((await scan(renewalPage({ total: 'Due today: $0.00, then $119.88 every year' }))).findings, REN)).toEqual([]);
  });

  it('negation and opt-in: "does not renew" / "if you choose auto-renew" are not automatic renewal → nothing', async () => {
    for (const terms of ['This membership does not renew automatically. Access ends after one year.', 'There is no automatic renewal.', 'If you choose auto-renew in your account, your membership renews each year.']) {
      expect(of((await scan(renewalPage({ terms }))).findings, REN), terms).toEqual([]);
    }
  });

  it('unknown: a price line that says the opposite ("No subscription") conflicts with the fine print', async () => {
    const fs = of((await scan(renewalPage({ price: 'No subscription — $119.88' }))).findings, REN);
    expect(fs).toHaveLength(1);
    expect(fs[0]).toMatchObject({ status: 'unknown', unknownBecause: 'price_wording_conflicts', suspectedPattern: null });
  });

  it('unknown: incomplete capture, missing price lines, unknown selected plan, undetermined schedule', async () => {
    expect(of((await scan(renewalPage({ truncated: true }))).findings, REN)).toMatchObject([{ status: 'unknown', unknownBecause: 'capture_incomplete' }]);
    expect(of((await scan(renewalPage({ noPrice: true }))).findings, REN)).toMatchObject([{ status: 'unknown' }]);
    expect(of((await scan(twoPlanPage({ selected: null }))).findings, REN)).toMatchObject([{ status: 'unknown', unknownBecause: 'selected_plan_not_observed' }]);
    // the extractor does not settle one schedule for the plan from this page → unknown, never observed
    expect(of((await scan(twoPlanPage())).findings, REN)).toMatchObject([{ status: 'unknown', unknownBecause: 'renewal_not_determined' }]);
  });

  it('suspicious snippets are never used: hidden renewal fine print → nothing; hidden renewal next to the price → unknown, not observed', async () => {
    expect(of((await scan(renewalPage({ termsVis: 'suspicious' }))).findings, REN)).toEqual([]);
    expect(of((await scan(renewalPage({ hiddenPrice: '$119.88 per year, renews automatically' }))).findings, REN))
      .toMatchObject([{ status: 'unknown', unknownBecause: 'hidden_text_near_price' }]);
    // a hidden price line is not presentation evidence either
    expect(of((await scan(renewalPage({ priceVis: 'suspicious' }))).findings, REN).every((f) => !f.observedFacts.some((x) => x.kind === 'quote' && x.evidenceId === 'ev_price'))).toBe(true);
  });

  it('fine print about another plan only does not count for the selected plan', async () => {
    const terms = 'Unless you cancel before then, your Monthly plan renews automatically every month.';
    expect(of((await scan(twoPlanPage({ terms }))).findings, REN)).toEqual([]);
  });
});

describe('F29 contract: quotes, neutrality, determinism, revision binding', () => {
  const cases = (): CaptureResult[] => [addOnPage({ checked: true }), renewalPage(), storeTrial({ addOnChecked: true }), twoPlanPage(), renewalPage({ truncated: true })];

  it('every quote is exact and unique in a visible compiled evidence record (checkRef with offsets)', async () => {
    for (const c of cases()) {
      const { findings, evidence } = await scan(c);
      const reg = new Map<string, Evidence>(evidence.map((e) => [e.id, e]));
      for (const f of findings) for (const x of f.observedFacts) {
        if (x.kind !== 'quote') continue;
        expect(checkRef({ evidenceId: x.evidenceId, quote: x.quote, start: x.start, end: x.end }, reg).ok).toBe(true);
        expect(reg.get(x.evidenceId)?.visibility).toBe('visible');
      }
    }
  });

  it('observed findings always cite at least one quote; unknown findings never suggest a pattern; no numeric score anywhere', async () => {
    for (const c of cases()) {
      for (const f of (await scan(c)).findings) {
        expect(f.confidence).toBe('none');
        if (f.status === 'observed') {
          expect(f.observedFacts.some((x) => x.kind === 'quote')).toBe(true);
          expect(f.unknownBecause).toBeNull();
        } else {
          expect(f.suspectedPattern).toBeNull();
          expect(f.unknownBecause).not.toBeNull();
        }
        expect(JSON.stringify(f)).not.toMatch(/"(?:score|probability|likelihood)"/);
      }
    }
  });

  it('suspected sentences are neutral (no accusation words)', async () => {
    for (const c of cases()) for (const f of (await scan(c)).findings) {
      const t = (f.suspectedPattern ?? '').toLowerCase();
      for (const b of BANNED) expect(t, b).not.toContain(b);
    }
  });

  it('deterministic and bound to the capture revision', async () => {
    const c = renewalPage();
    const a = await scan(c);
    const b = await scan(c);
    expect(JSON.stringify(a.findings)).toBe(JSON.stringify(b.findings));
    expect(scanPatterns({ capture: later(c), offer: a.offer, firstCapture: c })).toEqual([]);
  });
});
