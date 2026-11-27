// @vitest-environment jsdom
/** F14 Consent Replay: real fixtures and real engine totals; no hand-made decisions. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { trueTotal } from '@sd/engine';
import type { Offer } from '@sd/domain';
import { ConsentReplay, DecisionFlow, FormatContext, REPLAY_COPY, compareReplay, consentReplayView, toggleAddOn, EMPTY_SELECTION } from '../src/index.js';
import { bannedIn, mealKitA, registryFor, honestB } from './cases.js';
import { A_NOW, addOn, caseAIntent, caseAOffer, obs, usd } from '../../engine/test/fixtures.js';

afterEach(cleanup);

const withFmt = (n: ReactNode): ReactNode => <FormatContext.Provider value={{ localZone: 'UTC', locale: 'en-GB' }}>{n}</FormatContext.Provider>;
/** Meal kit A with two add-ons: gift wrap preselected on the page, a fee not preselected. */
const withAddOns = (): Offer => caseAOffer({ addOns: [addOn('wrap', { label: 'Gift wrap' }), addOn('cards', { label: 'Recipe cards', amount: obs(usd(199), '$1.99 recipe cards'), initiallySelected: false })] });

function visibleText(root: HTMLElement): string {
  const attrs = [...root.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'placeholder', 'aria-valuetext', 'alt'].map((a) => e.getAttribute(a) ?? ''));
  return `${root.textContent ?? ''} ${attrs.join(' ')}`;
}
const SCORE_WORDS = /score|rating|manipulat|dark pattern|trick|deceiv|deceptive|sneak|misleading|pressure|nudg|honest merchant|%/i;

function mount(offer: Offer, extra: Partial<Parameters<typeof ConsentReplay>[0]> = {}) {
  const total = trueTotal({ offer, intent: caseAIntent(), now: A_NOW });
  const r = render(withFmt(<ConsentReplay offer={offer} total={total} registry={registryFor(offer)} currentRevision="rev1" {...extra} />));
  return { ...r, total, region: screen.getByRole('region', { name: REPLAY_COPY.title }) };
}
const option = (label: string) => screen.getByRole('radio', { name: label });
const confirm = () => fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.confirm }));
const result = () => screen.getByTestId('replay-result').textContent ?? '';

describe('F14 view model (pure)', () => {
  it('lists every option and add-on with their own quotes; never mutates the offer', () => {
    const offer = withAddOns();
    const before = JSON.stringify(offer);
    const v = consentReplayView(offer);
    expect(v.options.map((o) => o.id)).toEqual(['intro', 'onetime']);
    expect(v.addOns.map((a) => a.id)).toEqual(['wrap', 'cards']);
    expect(v.options[0]?.quotes.map((q) => q.quote)).toContain('$9.99 first box');
    expect(v.addOns[1]?.quotes.map((q) => q.quote)).toContain('$1.99 recipe cards');
    const s = toggleAddOn(offer, toggleAddOn(offer, EMPTY_SELECTION, 'cards'), 'wrap');
    expect(s.addOnIds).toEqual(['wrap', 'cards']);
    compareReplay(offer, { optionId: 'onetime', addOnIds: ['cards'] });
    expect(JSON.stringify(offer)).toBe(before);
  });
  it('different and same selections: neutral fixed sentences, no score fields', () => {
    const offer = withAddOns();
    const diff = compareReplay(offer, { optionId: 'onetime', addOnIds: [] });
    expect(diff.same).toBe(false);
    expect(diff.status).toBe('different');
    expect(diff.lines).toEqual(['You chose “onetime”; the page had “intro” selected.', 'You left “Gift wrap” unticked; the page had it ticked.']);
    const same = compareReplay(offer, { optionId: 'intro', addOnIds: ['wrap'] });
    expect(same).toMatchObject({ status: 'same', same: true, lines: [REPLAY_COPY.same] });
    expect(Object.keys(diff).join(' ')).not.toMatch(/score/i);
    // Unknown ids are ignored, never guessed.
    expect(compareReplay(offer, { optionId: 'nope', addOnIds: ['x'] }).chosen).toMatchObject({ optionId: null, addOnIds: [] });
  });
});

describe('F14 ConsentReplay component', () => {
  it('nothing is preselected: all radios and checkboxes unchecked, although the page had intro + gift wrap selected', () => {
    mount(withAddOns());
    const inputs = [...screen.getAllByRole('radio'), ...screen.getAllByRole('checkbox')];
    expect(inputs).toHaveLength(4);
    for (const i of inputs) expect((i as HTMLInputElement).checked).toBe(false);
    for (const i of inputs) expect(i.hasAttribute('checked')).toBe(false);
  });

  it('a different selection is recorded and explained', () => {
    const onConfirm = vi.fn();
    mount(withAddOns(), { onConfirm });
    fireEvent.click(option('onetime'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Recipe cards' }));
    confirm();
    expect(result()).toContain('You chose “onetime”; the page had “intro” selected.');
    expect(result()).toContain('You left “Gift wrap” unticked; the page had it ticked.');
    expect(result()).toContain('You ticked “Recipe cards”; the page had it unticked.');
    expect(result()).toContain(REPLAY_COPY.recordedNote);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ same: false, chosen: { optionId: 'onetime', addOnIds: ['cards'] } });
    // After confirming, the controls are replaced by a static summary of what was confirmed: no
    // radio or checkbox is exposed (nothing looks live to assistive tech); focus is on the result.
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    const done = screen.getByTestId('replay-confirmed');
    expect(within(done).getByRole('heading', { name: REPLAY_COPY.confirmedHead })).toBeTruthy();
    expect(done.textContent).toContain('Option: onetime');
    expect(done.textContent).toContain('Add-on: Recipe cards');
    expect(done.textContent).not.toContain('Gift wrap');
    expect(done.querySelectorAll('blockquote').length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: REPLAY_COPY.recordedHead }));
    // "Choose again" restores the controls with nothing selected and focuses the first one.
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.again }));
    expect((option('onetime') as HTMLInputElement).checked).toBe(false);
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[0]);
    // Skip focuses "Show this again"; that restores the controls and focuses the first one.
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.skip }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: REPLAY_COPY.reopen }));
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.reopen }));
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[0]);
  });

  it('the same choice is respected', () => {
    mount(withAddOns());
    fireEvent.click(option('intro'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gift wrap' }));
    confirm();
    expect(result()).toContain(REPLAY_COPY.same);
    expect(result()).not.toContain('You chose');
  });

  it('confirm with no option asks for one (alert), records nothing', () => {
    const onConfirm = vi.fn();
    mount(caseAOffer(), { onConfirm });
    confirm();
    expect(screen.getByRole('alert').textContent).toBe(REPLAY_COPY.needOption);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(result()).toBe('');
  });

  it('price and terms unchanged: the original trueTotal is identical before and after, and the shown figures do not move', () => {
    const offer = withAddOns();
    const before = JSON.stringify(offer);
    const { total, region } = mount(offer);
    const totalBefore = JSON.stringify(total);
    const shown = () => within(region).getByTestId('replay-unchanged-totals').textContent;
    const figuresBefore = shown();
    expect(figuresBefore).toContain('Price and terms are unchanged.');
    expect(figuresBefore).toContain('$14.99'); // $9.99 box + the page’s preselected $5 gift wrap
    fireEvent.click(option('onetime'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gift wrap' }));
    confirm();
    expect(shown()).toBe(figuresBefore);
    expect(JSON.stringify(total)).toBe(totalBefore);
    expect(JSON.stringify(offer)).toBe(before);
    expect(JSON.stringify(trueTotal({ offer, intent: caseAIntent(), now: A_NOW }))).toBe(totalBefore);
  });

  it('"Skip this" opts out: nothing recorded, keyboard-reachable, can be reopened with nothing selected', () => {
    const onSkip = vi.fn();
    const onConfirm = vi.fn();
    mount(withAddOns(), { onSkip, onConfirm });
    fireEvent.click(option('onetime'));
    const skip = screen.getByRole('button', { name: REPLAY_COPY.skip });
    expect(skip.getAttribute('type')).toBe('button');
    skip.focus();
    expect(document.activeElement).toBe(skip);
    fireEvent.click(skip);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(REPLAY_COPY.skipped);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.reopen }));
    for (const i of screen.getAllByRole('radio')) expect((i as HTMLInputElement).checked).toBe(false);
  });

  it('a11y markup: fieldsets with legends, labelled inputs in one radio group, native buttons, live result region', () => {
    const { region } = mount(withAddOns());
    const groups = within(region).getAllByRole('group');
    expect(groups.map((g) => g.querySelector('legend')?.textContent)).toEqual([REPLAY_COPY.legendOption, REPLAY_COPY.legendAddOns]);
    expect(within(groups[0] as HTMLElement).getAllByRole('radio')).toHaveLength(2);
    const names = new Set(screen.getAllByRole('radio').map((r) => r.getAttribute('name')));
    expect(names.size).toBe(1);
    for (const i of region.querySelectorAll('input')) expect(region.querySelector(`label[for="${i.id}"]`)).not.toBeNull();
    for (const el of region.querySelectorAll('[tabindex]')) expect(Number(el.getAttribute('tabindex'))).toBeGreaterThanOrEqual(0);
    expect(screen.getByTestId('replay-result').getAttribute('aria-live')).toBe('polite');
    expect(region.querySelectorAll('button').length).toBeGreaterThanOrEqual(2);
  });

  it('control first: each option’s radio and label come before that option’s own quotes (judge walkthrough)', () => {
    const { region } = mount(withAddOns());
    const choice = option('intro').closest('.sd-replay__choice') as HTMLElement;
    const quote = choice.querySelector('blockquote');
    expect(quote).not.toBeNull();
    expect(option('intro').compareDocumentPosition(quote!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.textContent).toContain('“$9.99 first box”');
  });

  it('quotes are collapsed to one per choice with "Show N more quotes"; nothing is dropped', () => {
    const offer = withAddOns();
    const v = consentReplayView(offer, registryFor(offer));
    const { region } = mount(offer);
    const choices = [...region.querySelectorAll('.sd-replay__choice')];
    const all = [...v.options, ...v.addOns];
    expect(choices).toHaveLength(all.length);
    all.forEach((c, i) => {
      const el = choices[i] as HTMLElement;
      expect(el.querySelectorAll('blockquote')).toHaveLength(Math.min(1, c.quotes.length));
      const more = within(el).queryByRole('button', { name: /^Show \d+ more quotes?$/ });
      if (c.quotes.length > 1) {
        expect(more?.textContent).toBe(`Show ${c.quotes.length - 1} more ${c.quotes.length === 2 ? 'quote' : 'quotes'}`);
        expect(more?.getAttribute('aria-expanded')).toBe('false');
        fireEvent.click(more!);
        expect(el.querySelectorAll('blockquote')).toHaveLength(c.quotes.length);
        expect(within(el).getByRole('button', { name: 'Show fewer quotes' }).getAttribute('aria-expanded')).toBe('true');
      } else expect(more).toBeNull();
    });
  });

  it('after confirming, "Show on page" stays enabled (no disabled fieldset around it)', () => {
    const onShowOnPage = vi.fn();
    const { region } = mount(withAddOns(), { onShowOnPage });
    fireEvent.click(option('onetime'));
    confirm();
    // The confirmed summary keeps the chosen option's quotes with their "Show on page" buttons.
    const after = within(screen.getByTestId('replay-confirmed')).getAllByRole('button', { name: 'Show on page' });
    expect(after.length).toBeGreaterThan(0);
    expect(region.querySelector('fieldset:disabled')).toBeNull();
    for (const b of after) expect((b as HTMLButtonElement).disabled).toBe(false);
    if (after[0]) { fireEvent.click(after[0]); expect(onShowOnPage).toHaveBeenCalledTimes(1); }
  });

  it('no score, judgement or banned wording in any phase', () => {
    const { region } = mount(withAddOns());
    const texts = [visibleText(region)];
    fireEvent.click(option('onetime'));
    confirm();
    texts.push(visibleText(region));
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.again }));
    fireEvent.click(option('intro'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gift wrap' }));
    confirm();
    texts.push(visibleText(region));
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.skip }));
    texts.push(visibleText(region));
    for (const t of texts) {
      expect(bannedIn(t)).toEqual([]);
      expect(t).not.toMatch(SCORE_WORDS);
    }
  });

  it('a stale page marks the comparison and withholds the figures', () => {
    const { region } = mount(withAddOns(), { stale: true });
    expect(region.textContent).toContain(REPLAY_COPY.stale);
    expect(within(region).queryByTestId('replay-unchanged-totals')).toBeNull();
  });
});

describe('F14 in DecisionFlow', () => {
  const base = (consentReplay: boolean | undefined, c = mealKitA()) => (
    <DecisionFlow capture={{ kind: 'captured', title: 'Fictional', capturedAt: A_NOW }} offer={c.offer} intent={c.intent} decision={c.decision}
      total={c.total} registry={registryFor(c.offer)} currentRevision="rev1" local={{ kind: 'rules' }} pack={null} privacyEvents={[]}
      clock={() => A_NOW} consentReplay={consentReplay} />
  );
  it('absent unless the host opts in; when on, it sits in step 1 behind a closed disclosure', () => {
    const off = render(withFmt(base(undefined)));
    expect(off.container.textContent).not.toContain(REPLAY_COPY.title);
    off.unmount();
    const { container } = render(withFmt(base(true)));
    const summary = [...container.querySelectorAll('summary')].find((s) => s.textContent?.includes('nothing preselected'));
    expect(summary).toBeDefined();
    const details = summary!.parentElement as HTMLDetailsElement;
    expect(details.tagName).toBe('DETAILS');
    expect(details.open).toBe(false);
    expect(details.closest('.sd-step')?.querySelector('.sd-step__title')?.textContent).toContain('Check page');
    for (const i of details.querySelectorAll('input')) expect((i as HTMLInputElement).checked).toBe(false);
    expect(bannedIn(visibleText(container))).toEqual([]);
  });
  it('trial: single option, no add-ons, still neutral', () => {
    const { container } = render(withFmt(base(true, honestB())));
    expect(container.textContent).toContain(REPLAY_COPY.noAddOns);
  });
});
