/**
 * F08 Evidence Hunter — pure logic + the additive domain contract. Synthetic fictional data only.
 * REAL: @sd/domain schemas/scopeApplies, @sd/extract (rules + compile), @sd/engine. No fakes needed.
 */
import { describe, expect, it } from 'vitest';
import {
  CaptureResultSchema, EvidenceSchema, MAX_SNIPPETS, SelectionRequestSchema, SelectionResultSchema, type CaptureResult,
} from '@sd/domain';
import { compileOffer, rulesClaims } from '@sd/extract';
import { selection } from './hunt-fixtures.js';
import { combineCapture, findingText, huntTarget, isHuntField, judgeSelection, observedPlaces, relabelEvidence, type AppliedSelection } from '../src/panel/evidence-hunter.js';

const NOW = '2026-11-26T00:00:00Z';
const REV = `sha256:${'a'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice' | 'policy_link' | 'button_label' | 'other' | 'control_label'; text: string; controlId?: string; visibility?: 'visible' | 'suspicious' };

/** Two plans (Annual checked), cancellation effective time ambiguous — like store scenario C. */
const SNIPS: S[] = [
  { id: 'head', role: 'heading', text: 'Fictional Gym membership' },
  { id: 'annual', role: 'control_label', text: 'Annual', controlId: 'ctl_annual' },
  { id: 'annual_price', role: 'price', text: '7-day free trial, then $119.88/year', controlId: 'ctl_annual' },
  { id: 'monthly', role: 'control_label', text: 'Monthly', controlId: 'ctl_monthly' },
  { id: 'monthly_price', role: 'price', text: '7-day free trial, then $12.99/month', controlId: 'ctl_monthly' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' },
  { id: 'eff', role: 'terms', text: 'Cancellation is effective in line with our processing times.' },
  { id: 'tz', role: 'notice', text: 'All times and dates are in UTC.' },
  { id: 'link', role: 'policy_link', text: 'Cancellation policy (link: /help/cancel)' },
  { id: 'btn', role: 'button_label', text: 'Read the subscription terms' },
  { id: 'buy', role: 'button_label', text: 'Start free trial' },
  { id: 'hid', role: 'policy_link', text: 'Hidden terms', visibility: 'suspicious' },
];

function capture(snips: S[] = SNIPS, url = 'https://shop.fictional.test/checkout'): CaptureResult {
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: url, revision: REV, capturedAt: NOW, language: 'en', title: 'Fictional checkout',
    snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: s.visibility ?? 'visible', order: i, ...(s.controlId ? { controlId: s.controlId } : {}) })),
    controls: [
      { controlId: 'ctl_annual', kind: 'radio', labelEvidenceId: 'ev_annual', state: 'checked', disabled: false, group: 'plan' },
      { controlId: 'ctl_monthly', kind: 'radio', labelEvidenceId: 'ev_monthly', state: 'unchecked', disabled: false, group: 'plan' },
    ],
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}

async function offerFor(c: CaptureResult = capture()) {
  const claims = rulesClaims(c);
  if (!claims) throw new Error('no claims');
  return (await compileOffer(claims, c, { now: NOW, merchantKey: 'shop.fictional.test', zone: 'UTC' })).offer;
}

describe('domain contract: SelectionRequest / SelectionResult (additive)', () => {
  it('request is strict: only type, requestId and the want enum', () => {
    expect(SelectionRequestSchema.safeParse({ type: 'sd.captureSelection', requestId: 'req_abcdefgh', want: 'selection' }).success).toBe(true);
    expect(SelectionRequestSchema.safeParse({ type: 'sd.captureSelection', requestId: 'req_abcdefgh', want: 'selection', url: 'https://x.test' }).success).toBe(false);
    expect(SelectionRequestSchema.safeParse({ type: 'sd.captureSelection', requestId: 'req_abcdefgh', want: 'everything' }).success).toBe(false);
    expect(SelectionRequestSchema.safeParse({ type: 'sd.capture', requestId: 'req_abcdefgh', want: 'selection' }).success).toBe(false);
  });
  it('result carries text iff status is ok; text bounded to 600; only visible; strict', () => {
    const ok = selection('Cancellation takes effect at the time we receive your request.');
    expect(ok.selection?.visibility).toBe('visible');
    const base = { ...ok };
    expect(SelectionResultSchema.safeParse({ ...base, status: 'no_selection' }).success).toBe(false); // text without ok
    expect(SelectionResultSchema.safeParse({ ...base, selection: null }).success).toBe(false); // ok without text
    expect(SelectionResultSchema.safeParse({ ...base, status: 'not_visible', selection: null }).success).toBe(true);
    expect(SelectionResultSchema.safeParse({ ...base, selection: { ...ok.selection, text: 'x'.repeat(601) } }).success).toBe(false);
    expect(SelectionResultSchema.safeParse({ ...base, selection: { ...ok.selection, visibility: 'suspicious' } }).success).toBe(false);
    expect(SelectionResultSchema.safeParse({ ...base, selection: { ...ok.selection, html: '<b>x</b>' } }).success).toBe(false);
    expect(SelectionResultSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });
});

describe('huntTarget / observedPlaces', () => {
  it('only cancellation/access/renewal fields are hunted', () => {
    expect(isHuntField('cancellation.effectiveOn')).toBe(true);
    expect(isHuntField('cancellation.accessEnd')).toBe(true);
    expect(isHuntField('option:abc.recurring')).toBe(true);
    expect(isHuntField('option:abc.dueNow')).toBe(false);
    expect(isHuntField('addon:x.amount')).toBe(false);
  });
  it('prefers the top question; otherwise the first hunt field in verify, then exit-plan clarifications', () => {
    const q = (field: string) => ({ field, question: 'q', keys: { gating: true, decisiveAnswers: 0, spreadMinor: null, worldsResolved: 1 } });
    const d = (next: string | null, rest: string[]) => ({ nextQuestion: next ? q(next) : null, clarifications: rest.map(q) }) as never;
    expect(huntTarget(d('cancellation.effectiveOn', []), null)).toEqual({ field: 'cancellation.effectiveOn', top: true });
    expect(huntTarget(d('option:a.dueNow', ['option:a.dueNow', 'cancellation.processing']), null)).toEqual({ field: 'cancellation.processing', top: false });
    expect(huntTarget(d(null, []), d('option:a.dueNow', ['option:a.dueNow', 'cancellation.effectiveOn']))).toEqual({ field: 'cancellation.effectiveOn', top: false });
    expect(huntTarget(d('option:a.dueNow', ['option:a.dueNow']), null)).toBeNull();
  });
  it('lists policy links (text + path, as captured) and terms/help headings or buttons; never suspicious text', () => {
    expect(observedPlaces(capture())).toEqual(['Cancellation policy (link: /help/cancel)', 'Read the subscription terms']);
  });
});

describe('judgeSelection: scope rules (REVIEW §7 F08; independent review #1 fail-closed)', () => {
  const ANSWER = 'Cancellation takes effect at the time we receive your request.';
  it('unscoped clause on the same merchant applies', async () => {
    const j = judgeSelection(selection(ANSWER, { heading: 'Help centre', context: 'Cancelling' }), await offerFor());
    expect(j.applicability).toBe('applies');
    expect(j.findings).toEqual([]);
    expect(j.scope).toMatchObject({ merchantKey: 'shop.fictional.test', language: 'en' });
    expect(j.scope.planId).toBeUndefined();
  });
  it('a clause naming only the checked plan applies (planId = selected option); determiners are fine', async () => {
    const offer = await offerFor();
    const j = judgeSelection(selection('On your Annual plan, cancellation takes effect at the time we receive your request.'), offer);
    expect([j.applicability, j.scope.planId, j.namesCheckoutPlan]).toEqual(['applies', offer.selectedOptionId, true]);
    expect(judgeSelection(selection('You can cancel your plan at any time. Cancellation takes effect at the time we receive your request.'), offer).applicability).toBe('applies');
  });
  it('another option of the same checkout → does_not_apply, with a reason naming both plans', async () => {
    const j = judgeSelection(selection('On the Monthly plan, cancellation takes effect immediately.'), await offerFor());
    expect(j.applicability).toBe('does_not_apply');
    expect(j.findings.map(findingText)).toEqual(['It is about “Monthly”, but the checkout you checked is for Annual.']);
  });

  // Every case the independent review found USED must now be NOT used.
  const ATTACKS: [string, Parameters<typeof selection>[1], string][] = [
    ['Plan: Family. ' + ANSWER, {}, 'other_plan'],
    ['FAMILY PLAN: ' + ANSWER, {}, 'other_plan'],
    ['On the family plan, ' + ANSWER, {}, 'other_plan'],
    ['On the monthly plan, ' + ANSWER, {}, 'other_plan'],
    ['On the Mоnthly plan, ' + ANSWER, {}, 'unusual_characters'], // Cyrillic "о"
    ['On the Ｍonthly plan, ' + ANSWER, {}, 'unusual_characters'], // fullwidth "Ｍ"
    ['For Family memberships, ' + ANSWER, {}, 'other_plan'],
    ['Premium tier: ' + ANSWER, {}, 'other_plan'],
    ['California residents: ' + ANSWER, {}, 'region'],
    ['For u.s. customers, ' + ANSWER, {}, 'region'],
    ['For customers in Brazil, ' + ANSWER, {}, 'region'],
    ['For UK customers, ' + ANSWER, {}, 'region'],
    ['Customers outside the EU: ' + ANSWER, {}, 'region'],
    ['These terms applied until 31 December 2019. ' + ANSWER, {}, 'dated'],
    ['This page has been replaced by our new terms. ' + ANSWER, {}, 'outdated'],
    ['Valid through the end of the promotion. ' + ANSWER, {}, 'outdated'],
    [ANSWER, { heading: 'Archived terms (previous version)' }, 'outdated'],
    [ANSWER, { heading: 'Help centre', context: 'Family plan' }, 'other_plan'], // a styled non-heading title just before
    [ANSWER, { heading: 'Frequently asked questions — Monthly plan for customers in the United Kingdom' }, 'other_plan'],
    ['Cancellation costs £5. ' + ANSWER, {}, 'foreign_currency'],
    ['Cancellation costs CA$5. ' + ANSWER, {}, 'foreign_currency'],
    ['Cancellation costs A$5 or HK$40. ' + ANSWER, {}, 'foreign_currency'],
    ['On the Annual and Monthly plans, ' + ANSWER, {}, 'several_plans'],
  ];
  it.each(ATTACKS)('not used: %s', async (text, o, kind) => {
    const j = judgeSelection(selection(text, o), await offerFor());
    expect(j.applicability).not.toBe('applies');
    // A plan named in two ways ("FAMILY PLAN: Cancellation …") is reported as several plans: also not used.
    expect(j.findings.map((f) => (f.kind === 'several_plans' && kind === 'other_plan' ? 'other_plan' : f.kind))).toContain(kind);
    expect(j.findings.map(findingText).every((t) => t.length > 0)).toBe(true);
  });
  it('"us" the pronoun and "US$" are not scope signals', async () => {
    expect(judgeSelection(selection('You can send us your request. ' + ANSWER), await offerFor()).applicability).toBe('applies');
    expect(judgeSelection(selection('There is no fee (US$0). ' + ANSWER), await offerFor()).findings.map((f) => f.kind)).not.toContain('foreign_currency');
  });
  it('another language or another website → not used', async () => {
    expect(judgeSelection(selection('La cancelación es inmediata.', { language: 'es' }), await offerFor()).findings.map((f) => f.kind)).toContain('language');
    const j = judgeSelection(selection(ANSWER, { url: 'https://other.fictional.test/help' }), await offerFor());
    expect(j.applicability).toBe('does_not_apply');
    expect(findingText(j.findings[0] as never)).toBe('It is from a different website (other.fictional.test) than the checkout (shop.fictional.test).');
  });
});

describe('combineCapture / relabelEvidence', () => {
  const applied = (text: string, id = 'ev_sel_0001'): AppliedSelection => ({ selection: selection(text, { id }) as AppliedSelection['selection'], sourceKind: 'policy', scope: { merchantKey: 'shop.fictional.test', observedAt: NOW, language: 'en' } });
  it('adds the selection as one page-level terms snippet after the page, with the combined revision; the same text twice is added once', () => {
    const a = applied('Cancellation takes effect at the time we receive your request.');
    const c = combineCapture(capture(), [a, a], `sha256:${'c'.repeat(64)}`);
    if (typeof c === 'string') throw new Error(c);
    expect(c.snippets.length).toBe(SNIPS.length + 1);
    expect(c.snippets.at(-1)).toEqual({ evidenceId: 'ev_sel_0001', role: 'terms', text: a.selection.selection.text, visibility: 'visible', order: SNIPS.length });
    expect(c.revision).toBe(`sha256:${'c'.repeat(64)}`);
  });
  it('refuses to exceed the capture bound instead of dropping page text', () => {
    const many = Array.from({ length: MAX_SNIPPETS }, (_, i): S => ({ id: `n${i}`, role: 'other', text: `line ${i}` }));
    expect(combineCapture(capture(many), [applied('Cancellation takes effect immediately.')], REV)).toBe('capture_full');
  });
  it('the compiled evidence of a selection keeps its real provenance (policy page, selection, its own origin/scope)', async () => {
    const a = applied('Cancellation takes effect at the time we receive your request.');
    const c = combineCapture(capture(), [a], `sha256:${'c'.repeat(64)}`);
    if (typeof c === 'string') throw new Error(c);
    const { evidence } = await compileOffer(rulesClaims(c)!, c, { now: NOW, merchantKey: 'shop.fictional.test', zone: 'UTC' });
    const out = relabelEvidence(evidence, [a]);
    const ev = out.find((e) => e.id === 'ev_sel_0001');
    expect(ev).toMatchObject({ sourceKind: 'policy', captureMethod: 'selection', sanitizedOrigin: 'https://shop.fictional.test', redaction: 'none' });
    expect(EvidenceSchema.safeParse(ev).success).toBe(true);
    expect(out.filter((e) => e.sourceKind === 'checkout').length).toBe(evidence.length - 1);
  });
});

describe('re-review R1: scope is an allowlist (every reviewer bypass is refused, with a reason)', () => {
  const A = 'Cancellation takes effect at the time we receive your request.';
  const cases: [string, string, { heading?: string; context?: string; outline?: string[]; contextCut?: boolean }?][] = [
    ['your Family plan', `On your Family plan, ${A}`],
    ['the plan for families', `On the plan for families, ${A}`],
    ['the plan for students', `For the plan for students: ${A}`],
    ['Premium members', `Premium members: ${A}`],
    ['Family subscribers', `Family subscribers: ${A}`],
    ['On Family,', `If you are on Family, ${A}`],
    ['Annual plan for students (self + qualifier)', `On the Annual plan for students, ${A}`],
    ['combining macron below Mo̲nthly', `If you are on Mo\u0332nthly, ${A}`],
    ['combining acute Mónthly (decomposed)', `If you are on Mo\u0301nthly, ${A}`],
    ['Annual (self) + other via combining', `Annual and Mo\u0332nthly: ${A}`],
    ['Québec', `Qu\u00E9bec: ${A}`],
    ['QUÉBEC caps', `QU\u00C9BEC: ${A}`],
    ['U. S. spaced', `U. S. customers: ${A}`],
    ['lowercase uk', `uk customers: ${A}`],
    ['Holland', `In Holland, ${A}`],
    ['Bavaria', `In Bavaria, ${A}`],
    ['Deutschland', `Deutschland: ${A}`],
    ['España', `Espa\u00F1a: ${A}`],
    ['NYC', `NYC: ${A}`],
    ['Benelux', `Benelux: ${A}`],
    ['Nordics', `Nordics: ${A}`],
    ['v1.3 terms', `Terms v1.3: ${A}`],
    ["Dec '19", `Effective Dec '19: ${A}`],
    ['Stand März', `Stand: M\u00E4rz. ${A}`],
    ['ISO 2019-12-31', `As at 2019-12-31, ${A}`],
    ['last year', `Last year's terms: ${A}`],
    ['until Q4', `Until Q4: ${A}`],
    ['heading washing: neutral heading', A, { heading: 'General' }],
    ['plan-like section title above the nearest heading', A, { heading: 'Cancelling', outline: ['Family plan'] }],
    ['context window cut', A, { heading: 'Help centre', contextCut: true }],
  ];
  it.each(cases)('refused: %s', async (_name, text, o) => {
    const j = judgeSelection(selection(text, { heading: o?.heading ?? null, context: o?.context ?? null, outline: o?.outline ?? [], contextCut: o?.contextCut ?? false }), await offerFor());
    expect(j.applicability).not.toBe('applies');
    expect(j.findings.length).toBeGreaterThan(0);
    for (const f of j.findings) expect(findingText(f)).not.toMatch(/undefined|\(\)/);
  });
  it('control: a plain term sentence under a help heading still applies', async () => {
    expect(judgeSelection(selection(A, { heading: 'Help centre: cancelling' }), await offerFor()).applicability).toBe('applies');
    expect(judgeSelection(selection(`If you cancel your Annual plan, ${A.toLowerCase()}`), await offerFor()).applicability).toBe('applies');
  });
  it('refusal copy names the plan only, never vocabulary words ("FAMILY PLAN:")', async () => {
    const j = judgeSelection(selection(`FAMILY PLAN: ${A}`), await offerFor());
    const text = j.findings.map(findingText).join(' ');
    expect(text).toContain('FAMILY PLAN');
    expect(text).not.toContain('Cancellation takes');
  });
});

describe('re-review round 3, B1: text the judge must also read (cadence, after-context, media, tabs)', () => {
  const A = 'Cancellation takes effect at the time we receive your request.';
  const refused: [string, string, Parameters<typeof selection>[1]?][] = [
    ['pay each month (Annual checkout)', `If you pay each month, ${A}`],
    ['billed every month (Annual checkout)', `If you are billed every month, ${A}`],
    ['pay weekly', `If you pay weekly, ${A}`],
    ['during a free trial', `During a free trial, ${A}`],
    ['Paid plans:', `Paid plans: ${A}`],
    ['Month1y digit look-alike', `If you are on Month1y, ${A}`],
    ['Annuai look-alike', `If you are on Annuai, ${A}`],
    ['Free plan', `On the Free plan, ${A}`],
    ['Trial plan', `Trial plan: ${A}`],
    ['Business plan', `Business plan: ${A}`],
    ['yearly plan (a plan named by its cadence)', `On the yearly plan, ${A}`],
    ['Daily plan', `Daily plan: ${A}`],
    ['Online plan', `Online plan: ${A}`],
    ['Help plan', `Help plan: ${A}`],
    ['Checkout plan', `Checkout plan: ${A}`],
    ['Today plan', `Today plan: ${A}`],
    ['Renewal plan', `Renewal plan: ${A}`],
    ['Auto plan', `Auto plan: ${A}`],
    ['heading "Weekly"', A, { heading: 'Weekly' }],
    ['heading "Paid plans"', A, { heading: 'Paid plans' }],
    ['heading "Free trial plan"', A, { heading: 'Free trial plan' }],
    ['text after the selection names another plan', A, { after: 'This applies to Family plans only.' }],
    ['next paragraph "(Family plan only.)"', A, { after: '(Family plan only.)' }],
    ['active tab "Family plan" (outline)', A, { outline: ['Family plan'] }],
    ['::before / image next to it', A, { unreadable: true }],
  ];
  it.each(refused)('refused: %s', async (_n, text, o) => {
    const j = judgeSelection(selection(text, o ?? {}), await offerFor());
    expect(j.applicability).not.toBe('applies');
    expect(j.findings.length).toBeGreaterThan(0);
  });
  it('the unreadable-media reason is stated plainly', async () => {
    const j = judgeSelection(selection(A, { unreadable: true }), await offerFor());
    expect(j.findings.map(findingText)).toContain('The page shows styling or images next to it that Square Deal can’t read, so it can’t tell whether they limit the text to another plan.');
  });
  it('a cadence equal to the checkout\'s own billing period does not block; a neutral after-text does not block', async () => {
    const offer = await offerFor();
    const own = offer.options.find((o) => o.id === offer.selectedOptionId)?.recurring;
    if (own?.kind === 'observed') expect(judgeSelection(selection(`If you are billed every year, ${A.toLowerCase()}`), offer).applicability).toBe('applies');
    expect(judgeSelection(selection(A, { after: 'You can cancel at any time.' }), offer).applicability).toBe('applies');
  });
});
