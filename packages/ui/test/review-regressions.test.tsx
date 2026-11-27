// @vitest-environment jsdom
/**
 * Regression tests for the four-eyes UI review (26 Nov). Every decision comes from the real engine.
 * Item numbers match the review message.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import type { Instant, Intent } from '@sd/domain';
import { evaluate, planExits } from '@sd/engine';
import {
  BeforeYouPay, CAP_HEADLINE, CrashTestCard, DecisionFlow, EvidenceQuote, ExitPlan, IntentForm, beforeYouPayView, decisionView,
  exitPlanView, fieldLabel, modelNotes,
} from '../src/index.js';
import { C_S, caseCIntent, caseCOffer } from '../../engine/test/fixtures.js';
import {
  ALL_CASES, B_NOW, ambiguousB, bannedIn, caseBIntent, caseBOffer, caseBPlan, completionB, mealKitA, missingPriceB, obs, registryFor,
} from './cases.js';

afterEach(cleanup);

const tags = (root: HTMLElement): string[] => [...root.querySelectorAll('.sd-scenario__tag')].map((t) => t.textContent?.replace(/^\S+\s/, '') ?? '');

describe('1 — scenario tags: Conflicts / May conflict / Unknown / No conflict', () => {
  it('missing renewal price is tagged Unknown, never "No conflict"', () => {
    const c = missingPriceB();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} />);
    const hero = container.querySelector('.sd-scenarios');
    expect(hero?.textContent).toContain('modeled total unknown');
    expect(tags(hero as HTMLElement)).toEqual(['Unknown']);
    expect(hero?.textContent).not.toContain('No conflict');
  });
  it('ambiguous trial: the 24 h+ reading "May conflict" (not definite), the request reading "No conflict"', () => {
    const c = ambiguousB();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} />);
    expect(tags(container.querySelector('.sd-scenarios') as HTMLElement)).toEqual(['May conflict', 'No conflict']);
  });
  it('definite completion-effective violation is tagged Conflicts', () => {
    const c = completionB();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} />);
    expect(tags(container.querySelector('.sd-scenarios') as HTMLElement)[0]).toBe('Conflicts');
  });
});

describe('2 — latest request window is claimed only where checked (F09)', () => {
  // Access ends on request; access needed until 3 Dec. Requesting on 1 Dec violates access.
  const offer = caseCOffer(obs('on_request'));
  const intent = caseCIntent({ accessUntil: '2026-12-03T00:00:00Z' });
  const plan = planExits({ offer, intent, now: C_S });
  const v = exitPlanView(plan, offer);
  it('engine fixture really has a non-robust earlier request (sanity)', () => {
    expect(plan.planSearch?.candidates.find((c) => c.plan.cancelRequestAt === C_S)?.robust).toBe(false);
  });
  it('says "between E and L", names an earlier failing time, never "before 5 Dec" alone', () => {
    expect(v.latest?.from).toBe('2026-12-03T00:00:00Z');
    expect(v.latest?.text).toContain('Request cancellation between 3 Dec 2026, 00:00 UTC and 4 Dec 2026, 23:59:59 UTC');
    expect(v.latest?.text).toContain('Earlier requests don’t work in every modeled case (for example 1 Dec 2026, 00:00 UTC)');
    expect(v.latest?.text).not.toMatch(/Request cancellation before/);
  });
});

describe('3 — a size-limited search is reported as a lower bound, never blamed on the page', () => {
  const plan = planExits({ offer: caseBOffer(), intent: caseBIntent(), now: B_NOW, limits: { maxCandidatePlans: 3 } });
  it('engine reports searchComplete=false with a cap gap (sanity)', () => {
    expect(plan.planSearch?.latestRobustRequestAt[0]?.searchComplete).toBe(false);
    expect(plan.coverage.gaps.some((g) => g.kind === 'cap')).toBe(true);
  });
  it('copy: "at least until" and the limit is named as ours', () => {
    const v = exitPlanView(plan, caseBOffer());
    expect(v.latest?.text).toContain('This works at least until 30 Nov 2026, 11:59:59 UTC; later times weren’t all checked.');
    expect(v.latest?.text).toContain('Our check was limited in size (the number of plans compared)');
    expect(v.latest?.text).not.toMatch(/From .* it no longer works/);
    expect(v.reasons.join(' ')).toContain('Our check was limited in size');
    // The wording really is ambiguous here, so "depends on the page" stays true alongside the limit.
    expect(v.headline).toBe('Depends on something the page doesn’t say');
    render(<ExitPlan decision={plan} offer={caseBOffer()} />);
    expect(screen.getByText(/Latest request we found that works/)).toBeTruthy();
  });
  it('cap is the only gap (honest trial, limit 3): headline names our limit, not the page', () => {
    const honest = planExits({ offer: caseBOffer({ effectiveOn: obs('request') }), intent: caseBIntent(), now: B_NOW, limits: { maxCandidatePlans: 3 } });
    expect(honest.state).toBe('UNRESOLVED');
    expect(honest.coverage.gaps.map((g) => g.kind)).toEqual(['cap']);
    const v = exitPlanView(honest, caseBOffer({ effectiveOn: obs('request') }));
    expect(v.headline).toBe(CAP_HEADLINE);
    expect(v.latest?.text).toContain('This works at least until 3 Dec 2026, 11:59:59 UTC');
    const { container } = render(<ExitPlan decision={honest} offer={caseBOffer({ effectiveOn: obs('request') })} />);
    expect(container.textContent).toContain(CAP_HEADLINE);
    expect(container.textContent).not.toContain('page doesn’t say');
  });
});

describe('4 — page changed / unavailable: nothing renders from stale worlds', () => {
  const props = (c: ReturnType<typeof ambiguousB>) => ({
    offer: c.offer, intent: c.intent, decision: c.decision, exitPlan: c.exitPlan, total: c.total, registry: registryFor(c.offer), currentRevision: 'rev1',
    local: { kind: 'rules' as const }, pack: null, privacyEvents: [], clock: (): Instant => '2026-11-26T00:00:00Z',
    cancelAt: '2026-12-02T12:00:00Z', onCancelAtChange: vi.fn(), onAnswer: vi.fn(), onShowOnPage: vi.fn(), onSaveRecord: vi.fn(),
  });
  it('changed page: no conflicts, unknowns, quotes, FutureLab, Clarification, exit plan or totals', () => {
    const c = completionB(); // has definite conflicts, quotes and totals when fresh
    const { container } = render(<DecisionFlow capture={{ kind: 'changed', title: 'Fictional checkout', capturedAt: B_NOW }} {...props(c)} />);
    const card = screen.getByRole('region', { name: 'Crash test result' });
    expect(card.textContent).toContain('Page changed — check again');
    expect(card.textContent).not.toMatch(/What conflicts|May conflict|Unknown:|From the page|\$119\.88/);
    expect(screen.queryByRole('region', { name: 'Try a different cancellation time' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Next question to check' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Exit plan' })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'True total' })).queryByText('$119.88')).toBeNull();
    expect(container.querySelector('.sd-cost')).toBeNull();
    expect(container.querySelectorAll('.sd-statements > li')).toHaveLength(0);
  });
  it('UNAVAILABLE engine result: no totals anywhere', () => {
    const base = ambiguousB();
    const c = { ...base, decision: evaluate({ offer: base.offer, intent: base.intent, now: B_NOW, plans: [caseBPlan()], unavailable: true }) };
    const { container } = render(<DecisionFlow capture={{ kind: 'captured', title: 'Fictional checkout', capturedAt: B_NOW }} {...props(c)} />);
    expect(container.textContent).toContain('Can’t check right now');
    // Saved page quotes and the user's own budget may show amounts; no computed total may.
    container.querySelectorAll('.sd-quote, .sd-plain, [aria-label="Your requirements"]').forEach((e) => e.remove());
    expect(container.textContent).not.toMatch(/\$\d/);
    expect(beforeYouPayView({ total: c.total, offer: c.offer, decision: c.decision }).cost).toBeNull();
  });
});

describe('5 — the merchant deadline is never presented as the time to request by', () => {
  it('ambiguous effectiveOn: says the request time is not known', () => {
    const c = ambiguousB();
    const s3 = beforeYouPayView({ total: c.total, offer: c.offer, decision: c.decision }).statements[2] ?? '';
    expect(s3).toBe('The page’s deadline is 3 Dec 2026, 12:00 UTC, but it isn’t clear whether cancelling counts when you request it or only once processed (processing can take up to 72 h), so the time you must request by isn’t known.');
  });
  it('completion-effective: deadline is when it must take effect, processing up to 72 h', () => {
    const c = completionB();
    const s3 = beforeYouPayView({ total: c.total, offer: c.offer, decision: c.decision }).statements[2] ?? '';
    expect(s3).toContain('is when cancellation must take effect');
    expect(s3).toContain('up to 72 h');
  });
});

describe('6 — non-definite violations are "May conflict", listed separately', () => {
  it('ambiguous trial lists possible conflicts under "May conflict", none under "What conflicts"', () => {
    const c = ambiguousB();
    render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} />);
    expect(screen.queryByText('What conflicts')).toBeNull();
    const head = screen.getByText(/May conflict — depends on the cases above/);
    // The summary list right under that heading (the same sentence also opens its per-case row, F01).
    const list = head.nextElementSibling;
    expect(list?.tagName).toBe('UL');
    // Each item is the sentence followed by its F25 'See the wording' quotes; compare the sentence itself.
    expect([...(list?.children ?? [])].map((li) => li.firstChild?.textContent)).toContain('Modeled total $119.88 is over your budget of $0.00.');
  });
});

describe('7 — labels for engine pseudo-fields never blame the page for our limits', () => {
  it('maps zone, calendar, overlap, add-on billing, cap and unsupported ids', () => {
    expect(fieldLabel('scope.zone')).toBe('the time zone of the dates');
    expect(fieldLabel('calendar.month_end')).toBe('how month-end dates are counted');
    expect(fieldLabel('calendar.dst')).toBe('how daylight-saving changes affect the dates');
    expect(fieldLabel('option:annual.recurring.first')).toBe('whether the first renewal charge is the same as today’s charge');
    expect(fieldLabel('addon:gift.appliesTo')).toBe('whether the add-on is charged on a $0 first payment');
    expect(fieldLabel('cap:worlds')).toBe('our check was limited in size');
    expect(fieldLabel('unsupported:usage_tiers')).toBe('a term we can’t model yet');
  });
});

describe('8 — engine assumption strings are never shown raw', () => {
  it('maps every current engine note to fixed copy; unknown notes are counted only', () => {
    const notes = modelNotes(ambiguousB().decision.assumptions);
    expect(notes.join(' ')).not.toMatch(/intent\.|offer\.|scope\.|\[purchase|half-open|coverage gap/);
    expect(notes.some((n) => n.startsWith('Plus '))).toBe(false); // all current notes are mapped
    expect(modelNotes(['Some future engine note with offer.x'])).toEqual(['Plus 1 technical modeling note not shown here.']);
  });
  it('no rendered case leaks raw ids (widened patterns)', () => {
    for (const f of ALL_CASES) {
      const c = f();
      const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} exitPlan={c.exitPlan} />);
      expect(bannedIn(container.textContent ?? ''), c.name).toEqual([]);
      cleanup();
    }
  });
});

describe('9 — F15 expectations vs terms', () => {
  it('meal kit: budget and quantity mismatch; renewal consistent; unset requirements omitted', () => {
    const c = mealKitA();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} />);
    const rows = [...container.querySelectorAll('.sd-expectation')].map((r) => r.textContent ?? '');
    expect(rows.some((r) => r.includes('Mismatch') && r.includes('Your budget:'))).toBe(true);
    expect(rows.some((r) => r.includes('Mismatch') && r.includes('The quantity you want:'))).toBe(true);
    expect(rows.some((r) => r.includes('Consistent') && r.includes('Your renewal preference:'))).toBe(true);
    expect(rows.some((r) => r.includes('access'))).toBe(false);
  });
  it('ambiguous trial: budget is "Unclear", never mismatch', () => {
    const c = ambiguousB();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} />);
    const budget = [...container.querySelectorAll('.sd-expectation')].find((r) => r.textContent?.includes('Your budget:'));
    expect(budget?.textContent).toContain('Unclear');
  });
});

describe('10 — "Show on page" only for the current revision and an exactly located quote', () => {
  const c = ambiguousB();
  const reg = registryFor(c.offer);
  const ref = { evidenceId: 'ev_checkout', quote: 'then $119.88/year' };
  it('no current revision known → no button', () => {
    render(<EvidenceQuote quote={ref} registry={reg} currentRevision={null} onShowOnPage={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Show on page' })).toBeNull();
  });
  it('quote not in the saved text → badge, no button', () => {
    render(<EvidenceQuote quote={{ evidenceId: 'ev_checkout', quote: 'free forever' }} registry={reg} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    expect(screen.getByText(/Not found exactly once in the saved page text/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show on page' })).toBeNull();
  });
  it('ambiguous (repeated) quote → no button', () => {
    // "before your trial ends" occurs inside "cancel before your trial ends" too.
    render(<EvidenceQuote quote={{ evidenceId: 'ev_checkout', quote: 'before your trial ends' }} registry={reg} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Show on page' })).toBeNull();
  });
});

describe('11 — exit-plan table never states a non-definite violation as fact', () => {
  it('B plan search: the 30 Nov 12:00 request "May conflict" (rests on the reading), never-cancel "Conflicts"', () => {
    const c = ambiguousB();
    const v = exitPlanView(c.exitPlan ?? c.decision, c.offer);
    expect(v.candidates.find((x) => x.text.includes('30 Nov 2026, 12:00 UTC'))?.result).toBe('May conflict with your budget and your renewal preference');
    expect(v.candidates.find((x) => x.text.includes('don’t cancel'))?.result).toBe('Conflicts with your budget and your renewal preference');
  });
});

describe('a11y — IntentForm focus and confirm-time re-validation', () => {
  const fill = (budget = '0.00', horizon = '2027-12-01T00:00'): void => {
    fireEvent.change(screen.getByLabelText('Most you want to pay in total (US dollars, optional)'), { target: { value: budget } });
    fireEvent.change(screen.getByLabelText('Check charges up to (UTC)'), { target: { value: horizon } });
  };
  it('focus moves to the review summary, then to the confirmation status', () => {
    render(<IntentForm onConfirm={vi.fn()} clock={() => '2026-11-26T00:00:00Z'} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(document.activeElement?.textContent).toBe('Please check these before confirming:');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    expect(document.activeElement).not.toBe(document.body);
  });
  it('in DecisionFlow, confirming replaces the form; focus moves to the step-2 "Crash test" heading, not <body> (judge walkthrough)', () => {
    function Host(): ReactNode {
      const [intent, setIntent] = useState<Intent | null>(null);
      return <DecisionFlow capture={{ kind: 'none' }} offer={null} intent={intent} decision={null} local={{ kind: 'not_run' }} pack={null} privacyEvents={[]} clock={() => '2026-11-26T00:00:00Z'} onIntentConfirmed={setIntent} />;
    }
    render(<Host />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    const confirmBtn = screen.getByRole('button', { name: 'Confirm requirements' });
    confirmBtn.focus();
    fireEvent.click(confirmBtn);
    expect(screen.queryByRole('button', { name: 'Confirm requirements' })).toBeNull();
    const heading = screen.getByRole('heading', { level: 2, name: /Crash test/ });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).not.toBe(document.body);
    // Change requirements → the summary (and its button) is replaced by the form: focus moves to the
    // form's heading, not <body>; confirming again lands on the same step-2 heading.
    fireEvent.click(screen.getByRole('button', { name: 'Change requirements' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'What you want' }));
    fill('5.00');
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: /Crash test/ }));
  });
  it('Edit returns focus to the Review button', () => {
    render(<IntentForm onConfirm={vi.fn()} clock={() => '2026-11-26T00:00:00Z'} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review requirements' }));
  });
  it('time passing between Review and Confirm past the horizon blocks the confirm', () => {
    let now: Instant = '2026-11-26T00:00:00Z';
    const onConfirm = vi.fn();
    render(<IntentForm onConfirm={onConfirm} clock={() => now} />);
    fill('0.00', '2026-11-26T00:05');
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    act(() => { now = '2026-11-26T00:10:00Z'; });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Choose a time in the future.');
  });
  it('an access date in the past is rejected', () => {
    render(<IntentForm onConfirm={vi.fn()} clock={() => '2026-11-26T00:00:00Z'} />);
    fill();
    fireEvent.change(screen.getByLabelText('I need access until (UTC, optional)'), { target: { value: '2026-11-01T00:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(screen.getByRole('alert').textContent).toBe('Choose a time in the future, or leave it empty.');
  });
});

describe('decision view stays consistent with the components', () => {
  it('BeforeYouPay renders nothing numeric when unavailable', () => {
    const c = ambiguousB();
    const { container } = render(<BeforeYouPay total={c.total} offer={c.offer} decision={c.decision} unavailable />);
    container.querySelectorAll('.sd-quote').forEach((e) => e.remove());
    expect(container.textContent).not.toMatch(/\$\d/);
    expect(decisionView({ decision: { ...c.decision, state: 'UNAVAILABLE' }, offer: c.offer }).quotes).toEqual([]);
  });
});
