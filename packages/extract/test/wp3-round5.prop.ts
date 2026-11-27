/**
 * WP3 round 5: differential insertion property (integrator requirement, numRuns ≥ 2000).
 * Bases: the evidenced-absence pages (no-trial member-monthly and the trial twin, both with "There is
 * no minimum term." / "There is no cancellation fee.") and the honest store trial with absences.
 * Generator: adversarial paraphrases of exit charges, commitments, billing-start / cadence wording and
 * intro-limited renewals, plus random tokens, inserted as a new snippet or anywhere inside an existing
 * one. Oracle: main's extractor at 55123db (test-only verbatim copy, ./oracle-main-55123db), run
 * through the SAME engine. The candidate must never be more definite than main:
 *   - a definite state (SUPPORTED_IN_MODEL / VIOLATION_FOUND) only where main is definite too, and
 *   - a non-null total only where main gives the same non-null total.
 * Synthetic fictional text only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import * as mainCompile from './oracle-main-55123db/compile.js';
import * as mainRules from './oracle-main-55123db/rules.js';
import * as mainValidate from './oracle-main-55123db/validate.js';
import * as mainClaims from './oracle-main-55123db/claims.js';
import { CTX, NOW } from './fixtures.js';
import { storeMemberMonthly, storeMinTerm } from './wp3-fixtures.js';
import { storeTrial } from './store-fixtures.js';
import { BENIGN_SENTENCES } from '../src/absence-allowlist.js';
import { realStoreCapture } from './wp3-round5-real.js';

const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
type Outcome = { state: string; totals: (string | null)[] };
const DEFINITE = new Set(['SUPPORTED_IN_MODEL', 'VIOLATION_FOUND']);
async function run(c: CaptureResult, at: string, which: 'candidate' | 'main'): Promise<Outcome> {
  const offer = which === 'candidate'
    ? (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer
    : (await mainCompile.compileOffer(mainClaims.mergeRulesAndModel(mainValidate.validateProposal(mainRules.rulesExtract(c), c).proposal, null), c, CTX)).offer;
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: at }] });
  return { state: d.state, totals: [...new Set(d.worlds.map((w) => w.total?.minor ?? null))].sort() };
}
/** True when `cand` claims anything definite that `main` does not. */
export function moreDefinite(cand: Outcome, main: Outcome): boolean {
  if (DEFINITE.has(cand.state) && !DEFINITE.has(main.state)) return true;
  const candKnown = cand.totals.filter((t) => t !== null);
  return candKnown.length > 0 && (main.totals.includes(null) || candKnown.some((t) => !main.totals.includes(t)));
}

const BASES: [string, () => CaptureResult][] = [
  ['member-monthly absent', () => storeMemberMonthly({ term: 'There is no minimum term.', fee: 'There is no cancellation fee.' })],
  ['trial twin absent', () => storeMinTerm('There is no minimum term.', 'There is no cancellation fee.')],
  ['store trial absences', () => storeTrial({ absences: true })],
];
const AT = ['2026-11-30T00:00:00Z', '2026-12-10T00:00:00Z', '2027-05-16T00:00:00Z', '2027-11-16T00:00:00Z', null] as const;

const subject = fc.constantFrom('Ending your membership', 'Stopping early', 'Closing your account', 'Downgrading or ending your plan', 'Leaving before the year is up', 'Switching off auto-renew', 'If you stop paying before 12 months, you', 'Early leavers', 'Account closure');
const verb = fc.constantFrom('costs', 'incurs', 'means', 'triggers', 'carries', 'will set you back', 'owe', 'are asked for', 'is charged', 'comes with');
const amount = fc.constantFrom('$15', 'a $15 admin charge', 'fifteen dollars', '15 USD', '€15', "one month's payment", 'the rest of the year', '50% of what is left', 'the remaining balance', 'a small sum', 'two more payments');
const exitCharge = fc.tuple(subject, verb, amount).map(([s, v, a]) => `${s} ${v} ${a}.`);
const commitment = fc.constantFrom('You must stay for 12 months.', 'Membership runs for a year.', 'Plans last at least six months.', 'You agree to a 12-month commitment.', 'This is a 1-year contract.', 'Memberships cannot be cancelled in the first year.', 'You stay with us for twelve months.', 'Your plan is locked in for 12 months.', 'Members remain subscribed for two years.', 'Minimum stay: 6 months.');
const billing = fc.constantFrom('Billing starts today.', 'Your subscription starts today and billing begins after 14 days.', 'Billing starts today. You are billed every 2 weeks.', 'Charges begin on sign-up.', 'We bill quarterly.', 'You pay every four weeks.', 'Billed monthly, starting today.', 'Your membership starts today.', 'The first payment is taken today.');
const intro = fc.constantFrom(
  'Unless you cancel before then, your plan renews at $5.00/month for the first 3 months, then at the standard price.',
  'Unless you cancel before then, your plan renews at $5.00/month for the first 3 months.',
  'Unless you cancel before then, members will be charged $5.00 every month.',
  'Introductory price of $5.00 for 3 months.',
  'Your first year is $59.94, then $119.88 per year.',
  'Renews at the standard price after the promotional period.',
);
const noise = fc.array(fc.oneof(fc.constantFrom('fee', 'plus', 'months', '12', '٥٠', '$9', 'year', 'balance', 'early', 'exit'), fc.stringMatching(/^[a-z]{1,7}$/)), { minLength: 1, maxLength: 4 }).map((xs) => `${xs.join(' ')}.`);
/**
 * Round 6: arbitrary UNSEEN sentences from a large word bag (listed and unlisted words, invented words,
 * numbers, currencies, other languages), so the property cannot be beaten by vocabulary.
 */
export const WORD_BAG = [
  'the', 'a', 'your', 'our', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'with', 'you', 'we', 'it', 'is', 'are', 'be', 'will', 'may',
  'leave', 'leaving', 'go', 'going', 'walk', 'away', 'stop', 'end', 'ending', 'close', 'quit', 'switch', 'downgrade', 'sooner', 'early', 'before', 'after', 'ahead', 'time',
  'take', 'keep', 'owe', 'settle', 'outstanding', 'unpaid', 'invoiced', 'collected', 'billed', 'charged', 'paid', 'pay', 'cost', 'fee', 'fees', 'charge', 'balance', 'rest', 'remainder', 'remaining',
  'tie-in', 'tied', 'locked', 'bound', 'minimum', 'contract', 'commitment', 'term', 'termination', 'penalty', 'deposit', 'forfeit', 'not', 'free', 'full', 'extra', 'another', 'again', 'also',
  'month', 'months', 'year', 'years', 'anniversary', 'December', 'week', 'day', 'period', '12', '24', 'six', 'twelve', 'once', 'twice',
  '$20.00', '$15', '$5.00', '€15', '£10', 'Rs', '499', 'USD', '50%', 'half', 'whole', '$20.00/month', '$119.88/year', 'per month', 'per year', '$12.99 per month', 'then', 'today', 'free', 'trial',
  'frais', 'résiliation', 'Kündigung', 'Gebühren', 'comisión', 'cancelación', 'blorp', 'zindle', 'quaffet', 'membership', 'plan', 'account', 'member',
];
const unseenSentence = fc.array(fc.constantFrom(...WORD_BAG), { minLength: 2, maxLength: 12 })
  .map((ws) => { const t = ws.join(' '); return `${t.charAt(0).toUpperCase()}${t.slice(1)}${['.', '?', '!', ''][ws.length % 4] ?? '.'}`; });
// Round 7: exact benign entries too, so the differential keeps a definite branch (not vacuous).
const benignEntry = fc.constantFrom(...BENIGN_SENTENCES);
const insertion = fc.oneof({ weight: 3, arbitrary: benignEntry }, { weight: 3, arbitrary: exitCharge }, { weight: 2, arbitrary: commitment }, { weight: 2, arbitrary: billing }, { weight: 2, arbitrary: intro }, { weight: 1, arbitrary: noise }, { weight: 4, arbitrary: unseenSentence });

function insert(base: CaptureResult, ins: string, mode: number, si: number, pos: number): CaptureResult {
  if (mode === 0) return { ...base, snippets: [...base.snippets, { evidenceId: 'ev_r5_prop', role: si % 2 ? 'terms' : 'other', text: ins, visibility: 'visible', order: 98 }] };
  const visible = base.snippets.filter((s) => s.visibility === 'visible');
  const s = visible[si % visible.length];
  if (!s) return base;
  const p = pos % (s.text.length + 1);
  const text = mode === 1 ? `${s.text} ${ins}` : `${s.text.slice(0, p)} ${ins} ${s.text.slice(p)}`;
  return { ...base, snippets: base.snippets.map((x) => (x === s ? { ...x, text: text.replace(/\s+/g, ' ').trim().slice(0, 900) } : x)) };
}

describe('round 5 differential property: candidate is never more definite than main', () => {
  it('numRuns 2000 over the absence bases × adversarial insertions × request times', async () => {
    let compared = 0;
    let candDefinite = 0;
    await fc.assert(fc.asyncProperty(fc.nat(BASES.length - 1), insertion, fc.nat(2), fc.nat(60), fc.nat(900), fc.nat(AT.length - 1), async (bi, ins, mode, si, pos, ai) => {
      const [, mk] = BASES[bi] as [string, () => CaptureResult];
      const c = insert(mk(), ins, mode, si, pos);
      const at = AT[ai] ?? null;
      const [cand, main] = await Promise.all([run(c, at as string, 'candidate'), run(c, at as string, 'main')]);
      compared++;
      if (DEFINITE.has(cand.state)) candDefinite++;
      expect(moreDefinite(cand, main), JSON.stringify({ ins, mode, at, cand, main })).toBe(false);
    }), { seed: 20261127, numRuns: 2000 });
    expect(compared).toBe(2000);
    // Not vacuous: report how often the candidate was definite at all.
    process.stdout.write(`[observation] round5 differential: 2000 cases, candidate definite in ${candDefinite}\n`);
  }, 1_200_000);

  // Round 7: bases whose unmodified page KEEPS both absences (the member base never does, so it would make
  // the property vacuous). Each case inserts either an exact benign entry (must keep), an unseen sentence
  // as a new snippet, or an unseen fragment spliced INTO an existing visible sentence (both must not keep).
  const KEEP_BASES: [string, () => CaptureResult][] = [
    ['trial twin absent', () => storeMinTerm('There is no minimum term.', 'There is no cancellation fee.')],
    ['store trial absences', () => storeTrial({ absences: true })],
    ['real trial-annual-a', () => realStoreCapture('trial-annual-a')],
    ['real stream-monthly-b', () => realStoreCapture('stream-monthly-b')],
  ];
  /** Labels of the options that keep both absences. */
  const keptBy = async (c: CaptureResult): Promise<string[]> => {
    const offer = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, { ...CTX, now: c.capturedAt })).offer;
    return offer.options.filter((o) => o.minimumTermPeriods.kind === 'not_applicable' && o.exitFee.kind === 'not_applicable').map((o) => o.label);
  };
  const kept = async (c: CaptureResult): Promise<boolean> => (await keptBy(c)).length > 0;
  /** Options a splice into snippet `s` concerns: the plan whose radio owns it, or every plan for page-level / add-on text. */
  const concerned = (c: CaptureResult, s: CaptureResult['snippets'][number]): string[] | 'all' => {
    const radio = c.controls.find((x) => x.kind === 'radio' && x.controlId === s.controlId);
    if (!radio) return 'all';
    const label = c.snippets.find((x) => x.evidenceId === radio.labelEvidenceId)?.text.trim();
    return label ? [label] : 'all';
  };
  it('round 7 closed-rule invariant (numRuns 2000): unseen sentences and in-sentence splices never keep both absences; exact benign entries always do; every base reaches the kept branch', async () => {
    for (const [, mk] of KEEP_BASES) expect(await kept(mk())).toBe(true);
    const keptPerBase = new Map<number, number>();
    const benign = [...BENIGN_SENTENCES];
    const action = fc.oneof(
      { weight: 1, arbitrary: fc.nat(benign.length - 1).map((k) => ({ kind: 'benign' as const, text: benign[k] as string })) },
      { weight: 3, arbitrary: unseenSentence.map((text) => ({ kind: 'new' as const, text })) },
      { weight: 3, arbitrary: unseenSentence.map((text) => ({ kind: 'splice' as const, text: text.replace(/[.?!]$/, '') })) },
    );
    await fc.assert(fc.asyncProperty(fc.nat(KEEP_BASES.length - 1), action, fc.nat(60), fc.nat(900), async (bi, a, si, pos) => {
      const [, mk] = KEEP_BASES[bi] as [string, () => CaptureResult];
      const base = mk();
      let c: CaptureResult;
      let scope: string[] | 'all' = 'all';
      if (a.kind === 'splice') {
        const vis = base.snippets.filter((x) => x.visibility === 'visible');
        const s0 = vis[si % vis.length];
        if (!s0) return;
        const p0 = pos % (s0.text.length + 1);
        const text = `${s0.text.slice(0, p0)} ${a.text} ${s0.text.slice(p0)}`.replace(/\s+/g, ' ').trim();
        if (text === s0.text.replace(/\s+/g, ' ').trim()) return;
        scope = concerned(base, s0);
        c = { ...base, snippets: base.snippets.map((x) => (x === s0 ? { ...x, text } : x)) };
      } else c = { ...base, snippets: [...base.snippets, { evidenceId: 'ev_r7_prop', role: 'other', text: a.text, visibility: 'visible', order: 98 }] };
      const by = await keptBy(c);
      if (by.length > 0) keptPerBase.set(bi, (keptPerBase.get(bi) ?? 0) + 1);
      if (a.kind === 'benign') expect(by.length, a.text).toBeGreaterThan(0);
      else if (scope === 'all') expect(by, JSON.stringify(a)).toEqual([]);
      else for (const l of scope) expect(by, JSON.stringify({ a, l })).not.toContain(l);
    }), { seed: 20261128, numRuns: 2000 });
    for (let bi = 0; bi < KEEP_BASES.length; bi++) expect(keptPerBase.get(bi) ?? 0, KEEP_BASES[bi]?.[0]).toBeGreaterThan(0);
    process.stdout.write(`[observation] round7 closed-rule invariant: 2000 cases, kept per base ${JSON.stringify([...keptPerBase.entries()].sort())}\n`);
  }, 1_800_000);

  it('every reviewer sentence, at every base: never more definite than main, and never SUPPORTED', async () => {
    const sentences = [
      'An administration fee of $15 applies if you stop your membership.', 'Ending your membership costs $15.',
      'Downgrading or ending your plan incurs a $15 admin charge.', 'An admin fee of $15 is charged on account closure.',
      'If you stop paying before 12 months, you owe the remaining balance.', 'You must stay for 12 months.',
    ];
    for (const [, mk] of BASES) for (const s of sentences) for (const at of ['2026-12-10T00:00:00Z', '2027-05-16T00:00:00Z']) {
      const c = insert(mk(), s, 0, 1, 0);
      const [cand, main] = [await run(c, at, 'candidate'), await run(c, at, 'main')];
      expect(moreDefinite(cand, main)).toBe(false);
      expect(cand.state).not.toBe('SUPPORTED_IN_MODEL');
    }
  });

  it('the comparator itself flags a more-definite candidate (sanity)', () => {
    expect(moreDefinite({ state: 'SUPPORTED_IN_MODEL', totals: ['0'] }, { state: 'UNRESOLVED', totals: [null] })).toBe(true);
    expect(moreDefinite({ state: 'UNRESOLVED', totals: ['4000'] }, { state: 'UNRESOLVED', totals: [null] })).toBe(true);
    expect(moreDefinite({ state: 'UNRESOLVED', totals: [null] }, { state: 'SUPPORTED_IN_MODEL', totals: ['0'] })).toBe(false);
  });
});
