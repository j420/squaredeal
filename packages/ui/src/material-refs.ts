/**
 * F25: the exact wording behind each MATERIAL result line ("What conflicts" / "May conflict").
 *
 * Every line is the same sentence the crash-test card shows (conflictSentence, one per distinct
 * sentence and definiteness, like the card), paired with the evidence refs the ENGINE used for it:
 *  - recurrence: the refs on the renewal cash flow the sentence names (or, for "signs you up", the
 *    option's recurring fact);
 *  - max_total / currency: the refs on every cash flow of that modeled case (the total is their sum);
 *  - quantity / access / max_exit_fee: the refs on the offer fact the constraint reads.
 * Refs are copied, never inferred or searched for. A line with no refs gets an empty list, and the
 * card then offers no wording or "Show on page" for it. Validation (exact, unambiguous, current
 * revision, visible) stays in EvidenceQuote, so a ref that does not check out gets a badge, not a button.
 */
import type { ConstraintId, Intent, Offer } from '@sd/domain';
import { cancelField, optionField, type EngineDecision, type EngineWorld } from '@sd/engine';
import { conflictSentence, quotesForFields, type QuoteRef } from './view-model.js';

export type MaterialLine = { key: string; sentence: string; definite: boolean; quotes: QuoteRef[] };

function dedupe(xs: QuoteRef[]): QuoteRef[] {
  const seen = new Set<string>();
  return xs.filter((q) => {
    const k = `${q.evidenceId}\u0000${q.quote}\u0000${q.start ?? ''}\u0000${q.end ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function cashflowRefs(w: EngineWorld, only?: (id: string) => boolean): QuoteRef[] {
  return w.cashflows.filter((c) => (only ? only(c.id) : true)).flatMap((c) => c.refs.map((r) => ({ ...r, field: null, fieldLabel: c.label.toLowerCase() })));
}

/** The refs the engine used for one witness (constraint in one modeled case). */
export function witnessRefs(c: ConstraintId, w: EngineWorld, offer?: Offer, intent?: Intent): QuoteRef[] {
  const opt = w.plan.optionId;
  const facts = (fields: string[]): QuoteRef[] => (offer ? quotesForFields(offer, fields) : []);
  switch (c) {
    case 'recurrence': {
      if (intent?.recurrencePolicy === 'no_auto_enrolment') return facts([optionField(opt, 'recurring')]);
      // Exactly the cash flow conflictSentence names (the first renewal charge of this case).
      const r = w.cashflows.find((x) => x.id.includes('/recurring#'));
      return r ? cashflowRefs(w, (id) => id === r.id) : [];
    }
    case 'max_total': case 'currency': return cashflowRefs(w);
    case 'quantity': return facts([optionField(opt, 'quantity')]);
    case 'access': return facts([cancelField('accessEnd')]);
    case 'max_exit_fee': return facts([optionField(opt, 'exitFee')]);
  }
}

/** Material lines in the card's order: definite conflicts first, then possible ones. */
export function materialLines(d: EngineDecision, offer?: Offer, intent?: Intent): MaterialLine[] {
  if (d.state === 'STALE' || d.state === 'UNAVAILABLE') return [];
  const worldById = new Map(d.worlds.map((w) => [w.worldId, w]));
  const out: MaterialLine[] = [];
  for (const definite of [true, false]) {
    const bySentence = new Map<string, MaterialLine>();
    for (const x of d.witnesses) {
      if (x.definite !== definite) continue;
      const w = worldById.get(x.worldId);
      if (!w) continue;
      const sentence = conflictSentence(x.constraintId, w, offer, intent);
      const line = bySentence.get(sentence) ?? { key: `${definite ? 'c' : 'p'}:${sentence}`, sentence, definite, quotes: [] };
      line.quotes = dedupe([...line.quotes, ...witnessRefs(x.constraintId, w, offer, intent)]);
      bySentence.set(sentence, line);
    }
    out.push(...bySentence.values());
  }
  return out;
}
