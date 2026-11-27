/**
 * Test-only: real engine outputs for the oracle-like synthetic fixtures. Every decision rendered in
 * the UI tests is produced by calling the actual engine — nothing here hand-crafts a decision.
 */
import { fieldDescriptors, evaluate, planExits, trueTotal, type EngineDecision, type TrueTotal } from '@sd/engine';
import { HIDDEN_NEXT_TO_CITED_REASON, UNREAD_CONTENT_REASON, refsOf, type Evidence, type Intent, type Offer } from '@sd/domain';
import {
  A_NOW, B_NOW, C_S, caseAIntent, caseAIntro, caseAOffer, caseAOneTime, caseBIntent, caseBOffer, caseBPlan, caseCIntent, caseCOffer,
  obs, unk,
} from '../../engine/test/fixtures.js';

export { A_NOW, B_NOW, C_S, caseBIntent, caseBOffer, caseBPlan, obs, unk };

export type Case = { name: string; offer: Offer; intent: Intent; decision: EngineDecision; exitPlan: EngineDecision | null; total: TrueTotal };

/** A synthetic evidence registry whose text contains every quote the offer cites (fixture capture). */
export function registryFor(offer: Offer, revision = 'rev1'): Map<string, Evidence> {
  const byId = new Map<string, string[]>();
  for (const d of fieldDescriptors(offer)) for (const r of refsOf(d.fact)) byId.set(r.evidenceId, [...(byId.get(r.evidenceId) ?? []), r.quote]);
  const m = new Map<string, Evidence>();
  for (const [id, quotes] of byId) {
    m.set(id, {
      id, sourceKind: id === 'ev_help' ? 'help' : 'checkout', revision,
      scope: { merchantKey: 'fictional-store', observedAt: '2026-11-26T00:00:00Z', language: 'en' },
      normalizedText: [...new Set(quotes)].join(' | '), sanitizedOrigin: 'https://store.example.test/checkout', captureMethod: 'fixture',
      contentDigest: `sha256:${'0'.repeat(64)}`, capturedAt: '2026-11-26T00:00:00Z', visibility: 'visible', redaction: 'none',
    });
  }
  return m;
}

const mk = (name: string, offer: Offer, intent: Intent, now: string, plans?: Parameters<typeof evaluate>[0]['plans'], withExit = true): Case => ({
  name, offer, intent,
  decision: evaluate({ offer, intent, now, ...(plans ? { plans } : {}) }),
  exitPlan: withExit ? planExits({ offer, intent, now }) : null,
  total: trueTotal({ offer, intent, now }),
});

export const honestB = (): Case => mk('honest trial (request-effective)', caseBOffer({ effectiveOn: obs('request') }), caseBIntent(), B_NOW, [caseBPlan()]);
export const ambiguousB = (): Case => mk('ambiguous trial B', caseBOffer(), caseBIntent(), B_NOW, [caseBPlan()]);
export const completionB = (): Case => mk('trial B, completion-effective', caseBOffer({ effectiveOn: obs('completion') }), caseBIntent(), B_NOW, [caseBPlan()]);
export const missingPriceB = (): Case => mk('trial B, renewal price missing', caseBOffer({ effectiveOn: obs('completion') }, { recurring: unk('renewal price') }), caseBIntent(), B_NOW, [caseBPlan()]);
/** ADR-0010: the renewal was stated, but possibly-hidden text sits next to it, so it was downgraded to unknown. */
export const hiddenPriceB = (): Case => mk('trial B, renewal next to possibly-hidden text', caseBOffer({ effectiveOn: obs('completion') }, { recurring: { kind: 'unknown', missing: 'recurring', reason: HIDDEN_NEXT_TO_CITED_REASON } }), caseBIntent(), B_NOW, [caseBPlan()]);
/** ADR-0010 v3.1: the renewal was stated, but some page text could not be read (a coverage gap). */
export const unreadPriceB = (): Case => mk('trial B, renewal on a page with unread text', caseBOffer({ effectiveOn: obs('completion') }, { recurring: { kind: 'unknown', missing: 'recurring', reason: UNREAD_CONTENT_REASON } }), caseBIntent(), B_NOW, [caseBPlan()]);
export const inclusiveB = (): Case => mk('trial B, at-or-before cutoff', caseBOffer({ inclusivity: obs('at_or_before') }), caseBIntent(), B_NOW, [caseBPlan()]);
export const inclusivityUnknownB = (): Case => mk('trial B, inclusivity unknown', caseBOffer({ inclusivity: unk<'before' | 'at_or_before'>() }), caseBIntent(), B_NOW, [caseBPlan()]);
export const mealKitA = (): Case => mk('meal kit A', caseAOffer(), caseAIntent(), A_NOW, undefined, false);
export const unknownPriceA = (): Case => {
  const offer = caseAOffer({ options: [caseAIntro(), caseAOneTime({ extraFees: unk('shipping') })], selectedOptionId: 'onetime' });
  return mk('one-time with unknown shipping', offer, caseAIntent(3000), A_NOW, undefined, false);
};
export const exitC = (): Case => mk('exit plan C feasible', caseCOffer(obs('at_period_end')), caseCIntent(), C_S);
export const exitCInfeasible = (): Case => mk('exit plan C infeasible', caseCOffer(obs('on_request')), caseCIntent(), C_S);
export const exitCUnresolved = (): Case => mk('exit plan C unresolved', caseCOffer(unk('access after cancellation')), caseCIntent(), C_S);

export const staleB = (): Case => {
  const c = ambiguousB();
  return { ...c, name: 'stale', decision: evaluate({ offer: c.offer, intent: c.intent, now: B_NOW, plans: [caseBPlan()], stale: true }) };
};
export const unavailableB = (): Case => {
  const c = ambiguousB();
  return { ...c, name: 'unavailable', decision: evaluate({ offer: c.offer, intent: c.intent, now: B_NOW, plans: [caseBPlan()], unavailable: true }) };
};

export const ALL_CASES: (() => Case)[] = [
  honestB, ambiguousB, completionB, missingPriceB, hiddenPriceB, inclusiveB, inclusivityUnknownB, mealKitA, unknownPriceA, exitC, exitCInfeasible, exitCUnresolved, staleB, unavailableB,
];

/** Assurance phrases that must never appear in rendered decision text (REVIEW §4). */
export const BANNED_PHRASES = ['safe', 'guaranteed', 'good to go', 'verified by square deal', 'we recommend'];
export const RAW_STATES = ['SUPPORTED_IN_MODEL', 'VIOLATION_FOUND', 'NO_SUPPORTED_PLAN', 'UNRESOLVED', 'STALE', 'UNAVAILABLE'];
/** Raw engine identifiers that must not leak into user-facing text. */
export const RAW_ID_PATTERNS = [/\boption:[a-z]/, /\bcancellation\.[a-z]/, /\baddon:[a-z]/, /~unlisted/, /\b(SAT|VIOL|UNK)\b/, /\bmax_total\b/, /\bno_renewal_charge\b/,
  /\bintent\.[a-z]/i, /\boffer\.[a-z]/i, /\bscope\.zone\b/, /\bcalendar\.[a-z]/, /coverage gap/i, /\bhalf-open\b/i, /\[purchase/];

/** Returns the offending phrases/patterns found in `text` (empty = clean). */
export function bannedIn(text: string): string[] {
  const lower = text.toLowerCase();
  return [
    ...BANNED_PHRASES.filter((b) => lower.includes(b)),
    ...RAW_STATES.filter((s) => text.includes(s)),
    ...RAW_ID_PATTERNS.filter((r) => r.test(text)).map(String),
  ];
}
