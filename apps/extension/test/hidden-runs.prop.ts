/**
 * ADR-0010 single neighbour rule, end to end (fast-check, fixed seed).
 *
 * A random page is a document-order sequence of text runs, each in one of a few blocks. A block's runs
 * need not be contiguous, which models nested blocks. The capture is simulated exactly as collect.ts
 * builds it:
 * - each block's runs, in order, are merged into snippets by consecutive visibility;
 * - `block` is set on mixed blocks;
 * - `nearHidden` comes from the REAL rule (visibleRunsNextToHidden) mapped to the snippets that hold
 *   the run;
 * - the caps are simulated by dropping any subset of the possibly-hidden snippets AFTER the flags are
 *   set.
 * The pages are then extracted by the REAL rules and compiler.
 *
 * Property: hiding any letter-bearing run never yields a more definite fact than showing it. "Showing"
 * is checked three ways: as captured, and read together with its nearest letter-bearing neighbour run
 * before or after (the qualifier a reader sees next to the price, which is why `nearHidden` exists).
 *
 * Out of scope, by design (ADR-0010 Known limits): effects at a distance, where hidden text further
 * away than the nearest letter-bearing run changes a fact read elsewhere on the page. So the vocabulary
 * has no standalone fee or price claims that would conflict across the page, such as "excluding taxes"
 * or a second price. Hiding one copy of a statement repeated elsewhere on the page is not drawn. Every
 * other letter-bearing run can be hidden: any qualifier, and any page fragment that occurs once.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CaptureResultSchema, type CaptureResult, type Fact, type Offer, type Snippet } from '@sd/domain';
import { compileOffer, rulesClaims } from '@sd/extract';
import { visibleRunsNextToHidden, type SeqRun } from '../src/content/hidden-runs.js';

const SEED = 20261128;
const PAGE = ['Try 7 days free,', 'then $119.88 per year', 'Due today: $0.00', 'Cancel before your trial ends to avoid being charged.', 'Cancellation requests are processed within 72 hours.',
  'Cancellation takes effect when processing is complete.', 'You keep access until the end of your trial or billing period.', 'Price includes all taxes and fees.',
  'There are no other charges.', 'There is no minimum term.', 'Your membership renews automatically each year.', 'All times are UTC.', 'Annual membership', 'Brightline Plus'];
const QUAL = ['for the first year only.', 'for new members in the UK only', 'except during holidays', 'not', 'unless stated otherwise', 'Thank you.'];
const SYM = ['.', '*', '¹', '†', '—', '7', '$'];
const ROLES = ['price', 'total', 'terms', 'notice', 'heading', 'other'] as const;

type R = { text: string; block: number; hidden: boolean };
const runArb = fc.record({
  text: fc.oneof({ weight: 6, arbitrary: fc.constantFrom(...PAGE) }, { weight: 3, arbitrary: fc.constantFrom(...QUAL) }, { weight: 1, arbitrary: fc.constantFrom(...SYM) }),
  block: fc.nat({ max: 5 }),
  hidden: fc.boolean(), // candidate for an independent hidden run elsewhere on the page
});
const pageArb = fc.record({
  runs: fc.array(runArb, { minLength: 2, maxLength: 14 }),
  roles: fc.array(fc.constantFrom(...ROLES), { minLength: 6, maxLength: 6 }),
  hiddenRate: fc.constantFrom(0, 0, 0.15),
});

/** collect.ts in miniature: snippets + flags, then the caps drop `drop` hidden snippets. */
function simulate(runs: readonly R[], roles: readonly (typeof ROLES[number])[], drop: (i: number) => boolean): CaptureResult {
  const seq: SeqRun[] = runs.map((r) => ({ vis: r.hidden ? 'suspicious' : 'visible', text: r.text }));
  const blocks: number[] = [];
  for (const r of runs) if (!blocks.includes(r.block)) blocks.push(r.block);
  type C = { text: string; vis: 'visible' | 'suspicious'; block: number; runs: number[] };
  const cands: C[] = [];
  for (const b of blocks) {
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i] as R;
      if (r.block !== b) continue;
      const vis = r.hidden ? 'suspicious' : 'visible';
      const last = cands[cands.length - 1];
      if (last && last.block === b && last.vis === vis) { last.text = `${last.text} ${r.text}`; last.runs.push(i); } else cands.push({ text: r.text, vis, block: b, runs: [i] });
    }
  }
  const mixed = new Set(blocks.filter((b) => cands.some((c) => c.block === b && c.vis === 'visible') && cands.some((c) => c.block === b && c.vis !== 'visible')));
  const near = visibleRunsNextToHidden(seq);
  const snippets: Snippet[] = [];
  let h = 0;
  cands.forEach((c, order) => {
    if (c.vis !== 'visible' && drop(h++)) return; // the caps drop it; flags were set before
    const s: Snippet = { evidenceId: `ev_s${order}`, role: roles[c.block % roles.length] as Snippet['role'], text: c.text, visibility: c.vis, order };
    if (mixed.has(c.block)) s.block = cands.findIndex((x) => x.block === c.block);
    if (c.vis === 'visible' && c.runs.some((i) => near.has(i))) s.nearHidden = true;
    snippets.push(s);
  });
  const anyHidden = runs.some((r) => r.hidden);
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_prop0001', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${'cd'.repeat(32)}`,
    capturedAt: '2026-11-26T00:00:00Z', language: 'en', title: 'Fictional checkout', snippets, controls: [],
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0, ...(anyHidden ? { possiblyHiddenRuns: runs.filter((r) => r.hidden).length } : {}) },
  });
}

const rank = (f: Fact<unknown>): number => (f.kind === 'unknown' ? 0 : f.kind === 'conflict' || f.kind === 'alternatives' ? 1 : 2);
function facts(o: Offer | null): Map<string, Fact<unknown>> {
  const m = new Map<string, Fact<unknown>>();
  if (!o) return m;
  for (const op of o.options) for (const k of ['quantity', 'dueNow', 'fixedCharges', 'recurring', 'extraFees', 'minimumTermPeriods', 'exitFee'] as const) m.set(`${op.id}.${k}`, op[k] as Fact<unknown>);
  for (const a of o.addOns) { m.set(`${a.id}.amount`, a.amount as Fact<unknown>); m.set(`${a.id}.optional`, a.optional as Fact<unknown>); }
  for (const [k, f] of Object.entries(o.cancellation)) m.set(`cancellation.${k}`, f as Fact<unknown>);
  if (o.scope.zone) m.set('scope.zone', o.scope.zone as Fact<unknown>);
  return m;
}
async function offerOf(c: CaptureResult): Promise<Offer | null> {
  const claims = rulesClaims(c);
  if (!claims) return null;
  try { return (await compileOffer(claims, c, { now: '2026-11-26T00:00:00Z', merchantKey: 'fictional-store', zone: 'UTC' })).offer; } catch (e) {
    if (e instanceof RangeError && e.message === 'no valid option to compile') return null;
    throw e;
  }
}

describe('ADR-0010 run-sequence rule: hiding a letter-bearing run is never more definite than showing it', () => {
  it('random run sequences (nested blocks), real rule, real extraction, caps simulated', async () => {
    let compared = 0;
    await fc.assert(fc.asyncProperty(pageArb, fc.nat(), fc.array(fc.boolean(), { maxLength: 20 }), async (pg, pick, drops) => {
      const runs = pg.runs.map((r, i) => ({ ...r, hidden: pg.hiddenRate > 0 && r.hidden && i % 3 === 0 }));
      // Hideable: any letter-bearing visible run, except a page fragment repeated elsewhere on the page
      // (hiding one copy of a repeated statement is an effect at a distance; see the header).
      const worded = runs.map((r, i) => ({ r, i })).filter(({ r }) => !r.hidden && /\p{L}/u.test(r.text)
        && (QUAL.includes(r.text) || runs.filter((x) => x.text === r.text).length === 1));
      const target = worded[pick % Math.max(1, worded.length)];
      if (!target) return;
      const hiddenRuns = runs.map((r, i) => (i === target.i ? { ...r, hidden: true } : r));
      const hidden = facts(await offerOf(simulate(hiddenRuns, pg.roles, (k) => drops[k] === true)));
      // Shown, as captured.
      const shownVariants: [string, R[]][] = [['as captured', runs]];
      // Shown AS PART OF the text next to it: the run's words read together with its nearest
      // letter-bearing neighbour run, before or after (what a reader sees; the reason `nearHidden` exists).
      const letter = (r: R | undefined) => r !== undefined && /\p{L}/u.test(r.text);
      let pi = target.i - 1; while (pi >= 0 && !letter(runs[pi])) pi--;
      let ni = target.i + 1; while (ni < runs.length && !letter(runs[ni])) ni++;
      const t = target.r.text;
      if (pi >= 0 && !(runs[pi] as R).hidden) shownVariants.push(['read with the run before', runs.flatMap((r, i) => (i === target.i ? [] : i === pi ? [{ ...r, text: `${r.text} ${t}` }] : [r]))]);
      if (ni < runs.length && !(runs[ni] as R).hidden) shownVariants.push(['read with the run after', runs.flatMap((r, i) => (i === target.i ? [] : i === ni ? [{ ...r, text: `${t} ${r.text}` }] : [r]))]);
      for (const [how, shownRuns] of shownVariants) {
        const a = facts(await offerOf(simulate(shownRuns, pg.roles, () => false)));
        for (const [path, g] of hidden) {
          const f = a.get(path);
          expect(rank(g), `${JSON.stringify(runs)} hide #${target.i} vs shown ${how}: ${path} ${f?.kind ?? 'absent'} → ${g.kind}`).toBeLessThanOrEqual(f ? rank(f) : 0);
        }
      }
      compared += 1;
    }), { seed: SEED, numRuns: 600 });
    expect(compared).toBeGreaterThan(300);
  });
});
