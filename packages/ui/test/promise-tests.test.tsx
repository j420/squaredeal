// @vitest-environment jsdom
/** F03 Promise Tests UI: real engine `testPromise` outputs rendered; hold / fail / unknown distinct, each quoted. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import { testPromise, type PromiseTest } from '@sd/engine';
import { calendarDays, seconds, type Evidence, type Offer } from '@sd/domain';
import { usd } from '../../engine/test/fixtures.js';
import { DecisionFlow, PromiseTests, promiseTestView } from '../src/index.js';
import { B_NOW, bannedIn, caseBIntent, caseBOffer, completionB, honestB, obs, registryFor, unk } from './cases.js';

afterEach(cleanup);

const PROMISE_TEXT = 'Plans renew yearly. You can cancel anytime.';
const promiseRef = { evidenceId: 'ev_terms', quote: 'You can cancel anytime.', start: 20, end: 43 };
const promise = { kind: 'cancel_anytime' as const, ref: promiseRef };

function registry(offer: Offer): Map<string, Evidence> {
  const m = registryFor(offer);
  m.set('ev_terms', {
    id: 'ev_terms', sourceKind: 'checkout', revision: 'rev1', scope: { merchantKey: 'fictional-store', observedAt: '2026-11-26T00:00:00Z', language: 'en' },
    normalizedText: PROMISE_TEXT, sanitizedOrigin: 'https://store.example.test/checkout', captureMethod: 'fixture',
    contentDigest: `sha256:${'0'.repeat(64)}`, capturedAt: '2026-11-26T00:00:00Z', visibility: 'visible', redaction: 'none',
  });
  return m;
}

const completion = () => caseBOffer({ effectiveOn: obs('completion') });
const run = (offer: Offer): PromiseTest => testPromise({ offer, intent: caseBIntent(), now: B_NOW, promise });

function cases(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('.sd-promise-case')];
}

describe('F03 PromiseTests component', () => {
  it('completion-effective trial: holds and a fail render distinctly, the fail quoting the processing time', () => {
    const offer = completion();
    const { container } = render(<PromiseTests tests={[run(offer)]} offer={offer} registry={registry(offer)} currentRevision="rev1" />);
    const items = cases(container);
    expect(items.map((li) => li.dataset['status'])).toEqual(['hold', 'hold', 'fail']);
    const fail = items[2]!;
    expect(within(fail).getByText('Fails')).toBeTruthy();
    expect(fail.className).toContain('sd-promise-case--fail');
    expect(fail.querySelector('.sd-pill--conflict .sd-shape--square')).not.toBeNull();
    expect(fail.textContent).toContain('A renewal charge of $119.88 on 3 Dec 2026, 12:00 UTC can still be taken after this request');
    expect([...fail.querySelectorAll('blockquote')].map((b) => b.textContent)).toContain('“may take up to 72 hours”');
    const hold = items[0]!;
    expect(within(hold).getByText('Holds')).toBeTruthy();
    expect(hold.querySelector('.sd-pill--match .sd-shape--circle')).not.toBeNull();
    expect(hold.querySelectorAll('blockquote').length).toBeGreaterThan(0);
    // The page's own wording is shown once, as a quote found exactly once in the saved page text.
    expect(container.querySelector('.sd-promise > figure blockquote')?.textContent).toBe('“You can cancel anytime.”');
    expect(container.querySelector('.sd-promise > figure')?.textContent).not.toContain('Not found exactly once');
  });

  it('honest request-effective trial: three holds, zero fails', () => {
    const offer = caseBOffer({ effectiveOn: obs('request') });
    const { container } = render(<PromiseTests tests={[run(offer)]} offer={offer} registry={registry(offer)} />);
    expect(cases(container).map((li) => li.dataset['status'])).toEqual(['hold', 'hold', 'hold']);
    expect(container.textContent).not.toContain('Fails');
  });

  it('missing processing bound: "Can’t tell" (diamond), naming the open term in plain words, with its quotes', () => {
    const offer = caseBOffer({ effectiveOn: obs('completion'), processing: unk('processing time') });
    const { container } = render(<PromiseTests tests={[run(offer)]} offer={offer} registry={registry(offer)} />);
    const items = cases(container);
    expect(items.map((li) => li.dataset['status'])).toEqual(['unknown', 'unknown', 'unknown']);
    for (const li of items) {
      expect(within(li).getByText('Can’t tell')).toBeTruthy();
      expect(li.querySelector('.sd-pill--depends .sd-shape--diamond')).not.toBeNull();
      expect(li.textContent).toContain('how long a cancellation takes to process');
      expect(li.querySelectorAll('blockquote').length).toBeGreaterThan(0);
    }
    expect(container.textContent).not.toContain('Holds');
  });

  it('no promise wording: a neutral empty note, still a labelled section', () => {
    const { container, getByRole } = render(<PromiseTests tests={[]} />);
    expect(getByRole('heading', { level: 3 }).textContent).toBe('Promise tests: “cancel anytime”');
    expect(container.textContent).toContain('nothing to test');
    expect(container.querySelector('ul.sd-scenarios')).toBeNull();
  });

  it('a11y markup: labelled section with a heading, list semantics, per-case headings, no inline style, unique ids', () => {
    const offer = completion();
    const { container } = render(<PromiseTests tests={[run(offer)]} offer={offer} registry={registry(offer)} />);
    const section = container.querySelector('section')!;
    const labelId = section.getAttribute('aria-labelledby')!;
    expect(document.getElementById(labelId)?.tagName).toBe('H3');
    const list = section.querySelector('ul.sd-scenarios')!;
    expect(list.getAttribute('aria-label')).toBe('Cancellation times tested');
    expect([...list.children].every((c) => c.tagName === 'LI')).toBe(true);
    expect(list.querySelectorAll(':scope > li > h4').length).toBe(3);
    expect(container.querySelector('[style]')).toBeNull();
    const ids = [...container.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Status is never colour alone: every case has an icon (decorative) and a word.
    for (const li of cases(container)) {
      expect(li.querySelector('.sd-pill__icon')?.getAttribute('aria-hidden')).toBe('true');
      expect(li.querySelector('.sd-pill__word')?.textContent?.length).toBeGreaterThan(0);
    }
  });

  it('neutral copy: no banned assurance words, raw ids or enums; model-based and not legal advice; never a merchant assurance', () => {
    const variants = [completion(), caseBOffer({ effectiveOn: obs('request') }), caseBOffer({ effectiveOn: obs('completion'), processing: unk() }), caseBOffer(), caseBOffer({}, { recurring: unk() })];
    for (const offer of variants) {
      const { container } = render(<PromiseTests tests={[run(offer)]} offer={offer} registry={registry(offer)} />);
      const t = container.textContent ?? '';
      expect(bannedIn(t)).toEqual([]);
      expect(t).toContain('model-based check');
      expect(t).toContain('not legal advice');
      expect(t.toLowerCase()).not.toMatch(/guarantee|promised you|merchant promises|merchant assures|\bensures?\b/);
      expect(t).not.toMatch(/\b(hold|fail)\b(?!\w)|at_purchase|mid_period|before_renewal|depends_on_terms|cancel_anytime/);
      cleanup();
    }
  });

  it('B2: a page silent on fees never renders "No early-exit fee" or "Holds"; the page\'s own "no fee" wording does', () => {
    const silent = caseBOffer({ effectiveOn: obs('request') }, { exitFee: unk('exit fee') });
    const a = render(<PromiseTests tests={[run(silent)]} offer={silent} registry={registry(silent)} />).container;
    expect(a.textContent).not.toContain('No early-exit fee');
    expect(a.textContent).not.toContain('Holds');
    expect(a.textContent).toContain('Early-exit fee: unknown.');
    expect(a.textContent).toContain('not treated as a free exit');
    cleanup();
    const stated = caseBOffer({ effectiveOn: obs('request') });
    const b = render(<PromiseTests tests={[run(stated)]} offer={stated} registry={registry(stated)} />).container;
    expect(b.textContent).toContain('No early-exit fee applies (the page states there is none).');
  });

  it('(b) access note when access is needed and may end on cancelling; (c) the intro quotes, never paraphrases', () => {
    const offer = caseBOffer({ effectiveOn: obs('request'), accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('on_request', 'access ends when you cancel') });
    const t = testPromise({ offer, intent: caseBIntent({ accessUntil: '2026-12-01T00:00:00Z' }), now: B_NOW, promise });
    const { container } = render(<PromiseTests tests={[t]} offer={offer} registry={registry(offer)} />);
    expect(container.querySelector('[role="note"]')?.textContent).toBe('Access may end when you cancel.');
    expect(container.textContent).toContain('The page contains:“You can cancel anytime.”');
    expect(container.textContent).not.toContain('The page says you can cancel');
  });

  it('view model: every case has a distinct title; the stale result never shows a hold', () => {
    const stale = testPromise({ offer: completion(), intent: caseBIntent(), now: B_NOW, promise, stale: true });
    const v = promiseTestView(stale);
    expect(new Set(v.cases.map((c) => c.title)).size).toBe(3);
    expect(v.cases.every((c) => c.status === 'unknown' && c.sentence.includes('changed'))).toBe(true);
  });
});

describe('F03 copy for a renewal merged with a same-day required charge (F3)', () => {
  it('says "a payment of at least $X (it includes a renewal)", never "a renewal charge of $X"', () => {
    const day2 = { kind: 'after_purchase' as const, offset: calendarDays(2) };
    const offer = caseBOffer(
      { effectiveOn: obs('request'), cutoff: obs({ kind: 'after_purchase' as const, offset: seconds(0) }, 'before the next billing date') },
      {
        fixedCharges: obs({ amount: usd(500), count: 1, period: calendarDays(1), first: day2 }, 'one $5.00 setup charge'),
        recurring: obs({ amount: usd(900), period: calendarDays(7), first: day2 }, '$9.00 weekly'),
      },
    );
    const t = run(offer);
    const merged = t.cases.find((c) => c.caseId === 'at_purchase');
    expect(merged?.status).toBe('fail');
    expect(merged?.chargeAfter?.merged).toBe(true);
    const { container } = render(<PromiseTests tests={[t]} offer={offer} registry={registry(offer)} />);
    const li = cases(container).find((x) => x.dataset['status'] === 'fail')!;
    expect(li.textContent).toContain('A payment of at least $9.00 on 28 Nov 2026, 00:00 UTC (it includes a renewal) can still be taken after this request');
    expect(li.textContent).not.toContain('A renewal charge of');
    expect(bannedIn(container.textContent ?? '')).toEqual([]);
  });
});


describe('F03 in DecisionFlow (optional slot)', () => {
  const flow = (c: ReturnType<typeof honestB>, promiseTests?: PromiseTest[] | null) => (
    <DecisionFlow capture={{ kind: 'captured', title: 'Fictional checkout', capturedAt: '2026-11-26T00:00:00Z' }} offer={c.offer} intent={c.intent}
      decision={c.decision} exitPlan={c.exitPlan} total={c.total} registry={registry(c.offer)} currentRevision="rev1"
      local={{ kind: 'rules' }} pack={null} privacyEvents={[]} clock={() => '2026-11-26T00:00:00Z'}
      cancelAt={c.decision.worlds[0]?.plan.cancelRequestAt ?? null} onCancelAtChange={vi.fn()} promiseTests={promiseTests} />
  );

  it('without the prop the flow renders exactly as before (no promise section)', () => {
    const c = completionB();
    const strip = (h: string) => h.replace(/(id|aria-labelledby|aria-describedby|aria-controls|for)="[^"]*"/g, '');
    const a = strip(render(flow(c)).container.innerHTML);
    cleanup();
    expect(a).not.toContain('Promise tests');
    const b = strip(render(flow(c, null)).container.innerHTML);
    expect(b).toBe(a);
  });

  it('with promise tests the section renders inside the crash-test step; hidden when the page changed', () => {
    const c = completionB();
    const { container } = render(flow(c, [run(c.offer)]));
    expect(container.querySelectorAll('.sd-promise-case')).toHaveLength(3);
    cleanup();
    const changed = render(
      <DecisionFlow capture={{ kind: 'changed', title: 'Fictional checkout', capturedAt: '2026-11-26T00:00:00Z' }} offer={c.offer} intent={c.intent}
        decision={c.decision} local={{ kind: 'rules' }} pack={null} privacyEvents={[]} clock={() => '2026-11-26T00:00:00Z'} promiseTests={[run(c.offer)]} />,
    );
    expect(changed.container.querySelector('.sd-promise-case')).toBeNull();
  });
});
