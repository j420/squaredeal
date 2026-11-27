// @vitest-environment jsdom
/**
 * F25 (triage 2026-11-27): clicking a MATERIAL result line opens its exact quote. Every "What conflicts"
 * / "May conflict" line carries the evidence refs the engine used for it (copied, never inferred);
 * "See the wording" reveals them and "Show on page" hands the exact ref to the page highlighter.
 * Real engine outputs (cases.ts); no hand-made decisions.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { refsOf, type Evidence, type EvidenceRef } from '@sd/domain';
import { fieldDescriptors, type EngineDecision } from '@sd/engine';
import { CrashTestCard } from '../src/components/CrashTestCard.js';
import { MaterialWording } from '../src/components/MaterialWording.js';
import { decisionView } from '../src/view-model.js';
import { materialLines, witnessRefs } from '../src/material-refs.js';
import { ALL_CASES, completionB, mealKitA, registryFor, staleB, unavailableB, type Case } from './cases.js';

afterEach(cleanup);

const key = (r: EvidenceRef): string => `${r.evidenceId}\u0000${r.quote}`;
/** Every ref the engine or the offer actually holds for this decision. */
function knownRefs(c: Case, d: EngineDecision): Set<string> {
  const s = new Set<string>();
  for (const w of d.worlds) for (const cf of w.cashflows) for (const r of cf.refs) s.add(key(r));
  for (const f of fieldDescriptors(c.offer)) for (const r of refsOf(f.fact)) s.add(key(r));
  return s;
}

describe('materialLines (pure)', () => {
  for (const mk of ALL_CASES) {
    const c = mk();
    for (const [name, d] of [['verify', c.decision], ['plan', c.exitPlan]] as const) {
      if (!d) continue;
      it(`${c.name} / ${name}: one line per shown material sentence, same order; every quote is a ref the engine/offer holds`, () => {
        const v = decisionView({ decision: d, offer: c.offer, intent: c.intent, exitPlan: null });
        const lines = materialLines(d, c.offer, c.intent);
        expect(lines.filter((l) => l.definite).map((l) => l.sentence)).toEqual(v.conflicts);
        expect(lines.filter((l) => !l.definite).map((l) => l.sentence)).toEqual(v.possibleConflicts);
        const known = knownRefs(c, d);
        for (const l of lines) for (const q of l.quotes) expect(known.has(key(q)), `${l.sentence} → ${q.quote}`).toBe(true);
      });
    }
  }

  it('a renewal line cites exactly the renewal charge wording; a budget line cites every charge of that case', () => {
    const c = completionB();
    const lines = materialLines(c.decision, c.offer, c.intent);
    const renewal = lines.find((l) => l.sentence.startsWith('A renewal charge of $119.88'));
    expect(renewal?.quotes.map((q) => q.quote)).toEqual(['then $119.88/year']);
    const budget = lines.find((l) => l.sentence.startsWith('Modeled total $119.88 is over your budget'));
    expect(budget?.quotes.map((q) => q.quote).sort()).toEqual(['$0.00 due today', 'then $119.88/year']);
  });

  it('a quantity line cites the option\'s quantity wording', () => {
    const c = mealKitA();
    const q = materialLines(c.decision, c.offer, c.intent).find((l) => l.sentence.startsWith('This option includes 3'));
    expect(q?.quotes.map((x) => x.quote)).toEqual(['three boxes']);
  });

  it('STALE / UNAVAILABLE: no material lines (nothing to open)', () => {
    for (const c of [staleB(), unavailableB()]) expect(materialLines(c.decision, c.offer, c.intent)).toEqual([]);
  });

  it('a case whose charge carries no refs yields an empty list (never a guessed quote)', () => {
    const c = completionB();
    const w = c.decision.worlds[0];
    if (!w) throw new Error('no world');
    const bare = { ...w, cashflows: w.cashflows.map((cf) => ({ ...cf, refs: [] })) };
    expect(witnessRefs('max_total', bare, c.offer, c.intent)).toEqual([]);
    expect(witnessRefs('recurrence', bare, c.offer, c.intent)).toEqual([]);
    const { container } = render(<MaterialWording sentence="x" quotes={[]} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('CrashTestCard: "See the wording" under each material line', () => {
  const renderCard = (c: Case, registry: Map<string, Evidence>, currentRevision: string | null, onShowOnPage = vi.fn()) => ({
    onShowOnPage,
    ...render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} exitPlan={c.exitPlan} registry={registry} currentRevision={currentRevision} onShowOnPage={onShowOnPage} />),
  });
  const conflictItems = (root: HTMLElement): HTMLElement[] => {
    const h = [...root.querySelectorAll('h4')].find((x) => x.textContent === 'What conflicts');
    const ul = h?.nextElementSibling;
    return ul ? [...ul.querySelectorAll(':scope > li')] as HTMLElement[] : [];
  };

  it('clicking the renewal line\'s wording, then Show on page, passes exactly that quote', () => {
    const c = completionB();
    const { container, onShowOnPage } = renderCard(c, registryFor(c.offer), 'rev1');
    const items = conflictItems(container);
    expect(items.length).toBe(2);
    const renewal = items.find((li) => li.textContent?.startsWith('A renewal charge of $119.88'));
    if (!renewal) throw new Error('no renewal line');
    const summary = renewal.querySelector('details.sd-wording > summary');
    expect(summary?.textContent).toMatch(/^See the wording/);
    fireEvent.click(summary as Element);
    expect(renewal.querySelector('details')?.open).toBe(true);
    const quotes = [...renewal.querySelectorAll('.sd-quote__text')].map((q) => q.textContent);
    expect(quotes).toEqual(['“then $119.88/year”']);
    fireEvent.click(within(renewal).getByRole('button', { name: 'Show on page' }));
    expect(onShowOnPage).toHaveBeenCalledTimes(1);
    expect(onShowOnPage.mock.calls[0]?.[0]).toMatchObject({ evidenceId: 'ev_checkout', quote: 'then $119.88/year' });
    // Every material line maps to exactly its own refs.
    const lines = materialLines(c.decision, c.offer, c.intent).filter((l) => l.definite);
    for (const li of items) {
      const line = lines.find((l) => li.textContent?.startsWith(l.sentence));
      expect([...li.querySelectorAll('.sd-quote__text')].map((q) => q.textContent)).toEqual(line?.quotes.map((q) => `“${q.quote}”`));
    }
  });

  it('a quote not found exactly once in the saved text gets the badge and no Show on page', () => {
    const c = completionB();
    const reg = registryFor(c.offer);
    const ev = reg.get('ev_checkout');
    if (!ev) throw new Error('no evidence');
    reg.set('ev_checkout', { ...ev, normalizedText: `${ev.normalizedText} | then $119.88/year` }); // now ambiguous
    const { container } = renderCard(c, reg, 'rev1');
    const renewal = conflictItems(container).find((li) => li.textContent?.startsWith('A renewal charge'));
    if (!renewal) throw new Error('no renewal line');
    expect(renewal.textContent).toContain('Not found exactly once in the saved page text');
    expect(within(renewal).queryByRole('button', { name: 'Show on page' })).toBeNull();
  });

  it('a changed page revision shows the saved excerpt with the page-changed badge and no Show on page', () => {
    const c = completionB();
    const { container } = renderCard(c, registryFor(c.offer), 'rev2');
    const renewal = conflictItems(container).find((li) => li.textContent?.startsWith('A renewal charge'));
    if (!renewal) throw new Error('no renewal line');
    expect(renewal.textContent).toContain('Page changed — saved excerpt');
    expect(within(renewal).queryByRole('button', { name: 'Show on page' })).toBeNull();
  });
});
