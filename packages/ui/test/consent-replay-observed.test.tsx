// @vitest-environment jsdom
/**
 * F14 review B1: the replay must never state the page's selection when extraction did not observe
 * it. These run the REAL rules extractor (packages/extract) on synthetic fictional captures.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Evidence, Fact, Offer } from '@sd/domain';
import { ConsentReplay, REPLAY_COPY, compareReplay, consentReplayView, shortLabel } from '../src/index.js';
import { bannedIn, registryFor } from './cases.js';
import { compileOffer, rulesClaims } from '../../extract/src/index.js';
import { CTX, capture, checkbox, giftWrap, mealKit, radio } from '../../extract/test/fixtures.js';
import { addOn, caseAOffer, caseAIntro, caseAOneTime, obs, option, usd } from '../../engine/test/fixtures.js';

afterEach(cleanup);

type Cap = ReturnType<typeof mealKit>;
async function extract(c: Cap): Promise<Offer> {
  const claims = rulesClaims(c);
  if (!claims) throw new Error('rules produced no claims');
  return (await compileOffer(claims, c, CTX)).offer;
}
const snips = (c: Cap) => c.snippets.map((s) => ({ id: s.evidenceId.slice(3), role: s.role, text: s.text }));
const noPageClaim = (lines: string[]): void => {
  for (const l of lines) {
    expect(l).not.toContain('the page had');
    expect(l).not.toBe(REPLAY_COPY.same);
  }
};

describe('B1: page selection not observed (real extractor)', () => {
  it('meal kit with both radios unchecked: option "could not be read", never "same" or "the page had …"', async () => {
    const c = capture(snips(mealKit()), [radio('a', 'opt_intro', false), radio('b', 'opt_onetime', false)]);
    const offer = await extract(c);
    expect(offer.unsupported).toContain('selected_option_not_observed');
    for (const o of offer.options) {
      const r = compareReplay(offer, { optionId: o.id, addOnIds: [] });
      expect(r.status).toBe('not_comparable');
      expect(r.same).toBe(false);
      expect(r.page.optionId).toBeNull();
      noPageClaim(r.lines);
      expect(r.lines.join(' ')).toContain('could not be read');
    }
    // Rendered too.
    render(<ConsentReplay offer={offer} />);
    fireEvent.click(screen.getAllByRole('radio')[0]!);
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.confirm }));
    const t = screen.getByTestId('replay-result').textContent ?? '';
    expect(t).not.toContain('the page had');
    expect(t).not.toContain(REPLAY_COPY.same);
    expect(t).toContain('could not be read');
  });

  it('meal kit with both radios checked: same rule', async () => {
    const c = capture(snips(mealKit()), [radio('a', 'opt_intro', true), radio('b', 'opt_onetime', true)]);
    const offer = await extract(c);
    expect(offer.unsupported).toContain('selected_option_not_observed');
    noPageClaim(compareReplay(offer, { optionId: offer.options[0]!.id, addOnIds: [] }).lines);
  });

  it('label-only add-on (no checkbox control): its selection "could not be read"; never "same"', async () => {
    // Rules only propose add-ons next to a checkbox; a label-only add-on reaches the real compiler as
    // a claim (e.g. from a model proposal). Same claims, compiled against the capture without the control.
    const withBox = giftWrap();
    const claims = rulesClaims(withBox);
    if (!claims) throw new Error('rules produced no claims');
    const c = capture(snips(withBox), []);
    const offer = (await compileOffer(claims, c, CTX)).offer;
    expect(offer.addOns).toHaveLength(1);
    const a = offer.addOns[0]!;
    expect(offer.unsupported).toContain(`addon_selection_not_observed:${a.id}`);
    for (const ids of [[], [a.id]]) {
      const r = compareReplay(offer, { optionId: offer.options[0]!.id, addOnIds: ids });
      expect(r.status).toBe('not_comparable');
      expect(r.page.addOnIds).toEqual([{ id: a.id, selected: null }]);
      noPageClaim(r.lines);
      expect(r.lines.some((l) => l.includes('The page’s selection for it could not be read, so it can’t be compared.'))).toBe(true);
    }
  });

  it('control present (real extractor): observed selection compares normally', async () => {
    const offer = await extract(mealKit());
    expect(offer.unsupported).not.toContain('selected_option_not_observed');
    expect(compareReplay(offer, { optionId: offer.selectedOptionId, addOnIds: [] }).status).toBe('same');
    const g = await extract(capture(snips(giftWrap()), [checkbox('gift-wrap', 'wrap', true)]));
    const r = compareReplay(g, { optionId: g.selectedOptionId, addOnIds: [] });
    expect(r.status).toBe('different');
    expect(r.lines.join(' ')).toContain('unticked; the page had it ticked.');
  });

  it('a selectedOptionId that is not among the options is never stated', () => {
    const offer = caseAOffer({ selectedOptionId: 'ghost' });
    const r = compareReplay(offer, { optionId: 'intro', addOnIds: [] });
    expect(r.status).toBe('not_comparable');
    noPageClaim(r.lines);
  });
});

describe('labels: duplicates, length, punctuation', () => {
  it('identical option labels get their position, so a sentence never names the same label twice', () => {
    const offer = caseAOffer({ options: [option('m1', { label: 'Monthly' }), option('m2', { label: 'Monthly.' })], selectedOptionId: 'm1' });
    const r = compareReplay(offer, { optionId: 'm2', addOnIds: [] });
    expect(r.lines).toEqual(['You chose “Monthly” (the second option); the page had “Monthly” (the first option) selected.']);
    const v = consentReplayView(offer);
    expect(v.options.map((o) => o.label)).toEqual(['Monthly (the first option)', 'Monthly. (the second option)']);
    render(<ConsentReplay offer={offer} />);
    expect(screen.getByRole('radio', { name: 'Monthly (the first option)' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Monthly. (the second option)' })).toBeTruthy();
  });

  it('long labels are trimmed of trailing punctuation and shortened at a word boundary', () => {
    expect(shortLabel('One box, one-time $26.99.')).toBe('One box, one-time $26.99');
    const long = 'Intro offer — first box $9.99, then 2 more boxes at $29.99 each, delivered weekly. 3 boxes total. Plan ends after the third delivery.';
    const s = shortLabel(long);
    expect(s.endsWith('…')).toBe(true);
    expect(s.length).toBeLessThanOrEqual(61);
    expect(long.startsWith(s.slice(0, -1))).toBe(true);
    expect(s.slice(0, -1)).not.toMatch(/[\s,.;:]$/);
    const offer = caseAOffer({ options: [option('a', { label: long }), caseAOneTime()], selectedOptionId: 'a' });
    const line = compareReplay(offer, { optionId: 'onetime', addOnIds: [] }).lines[0] ?? '';
    expect(line).toBe(`You chose “onetime”; the page had “${s}” selected.`);
  });
});

describe('required add-ons', () => {
  const offer = (): Offer => caseAOffer({
    options: [caseAIntro(), caseAOneTime()],
    addOns: [addOn('svc', { label: 'Service fee', amount: obs(usd(199), '$1.99 service fee'), optional: obs(false, 'A service fee applies to every order'), initiallySelected: true })],
  });
  it('shows a neutral note with the page’s own words, stays unchecked, and leaving it unticked is never "same"', () => {
    const o = offer();
    render(<ConsentReplay offer={o} registry={registryFor(o)} />);
    const box = screen.getByRole('checkbox', { name: 'Service fee' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    const note = document.getElementById(box.getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toContain(REPLAY_COPY.requiredNote);
    expect(note?.textContent).toContain('“A service fee applies to every order”');
    const r = compareReplay(o, { optionId: 'intro', addOnIds: [] }, registryFor(o));
    expect(r.status).toBe('different');
    expect(r.lines).toContain('You left “Service fee” unticked; the page says it is required.');
    expect(bannedIn(r.lines.join(' '))).toEqual([]);
    expect(compareReplay(o, { optionId: 'intro', addOnIds: ['svc'] }, registryFor(o)).status).toBe('same');
  });
});

/**
 * F14 truthfulness: "required" is presented as the page's words only when it rests on page
 * evidence. A clarification answer is a user report (sourceKind 'user_report', text "You said: …",
 * exactly as PanelController.answer() records it) and is never quoted as the page.
 */
describe('required add-ons: page evidence vs the user’s own answer', () => {
  const USER_TEXT = 'You said: No';
  const userEv = (o: Offer): Map<string, Evidence> => {
    const reg = registryFor(o);
    for (const [id, ev] of reg) if (id === 'ev_user_1') reg.set(id, { ...ev, sourceKind: 'user_report', captureMethod: 'user_report', sanitizedOrigin: 'user', normalizedText: USER_TEXT });
    return reg;
  };
  const withOptional = (optional: Fact<boolean>): Offer => caseAOffer({
    options: [caseAIntro(), caseAOneTime()],
    addOns: [addOn('svc', { label: 'Service fee', amount: obs(usd(199), '$1.99 service fee'), optional, initiallySelected: true })],
  });
  const userRef = { evidenceId: 'ev_user_1', quote: USER_TEXT };
  const pageRef = { evidenceId: 'ev_checkout', quote: 'A service fee applies to every order' };
  const note = (): string => {
    const box = screen.getByRole('checkbox', { name: 'Service fee' });
    return document.getElementById(box.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
  };

  it('page-only evidence: the page’s own words, "the page says it is required"', () => {
    const o = withOptional({ kind: 'observed', value: false, refs: [pageRef] });
    const reg = userEv(o);
    expect(consentReplayView(o, reg).addOns[0]).toMatchObject({ required: true, requiredBy: 'page', requiredQuotes: [pageRef] });
    render(<ConsentReplay offer={o} registry={reg} />);
    expect(note()).toContain(REPLAY_COPY.requiredNote);
    expect(note()).toContain(`“${pageRef.quote}”`);
    expect(compareReplay(o, { optionId: 'intro', addOnIds: [] }, reg).lines).toContain('You left “Service fee” unticked; the page says it is required.');
  });

  it('user-only evidence: "You said this is required", never "The page says" and never the user’s words in quotes', () => {
    const o = withOptional({ kind: 'observed', value: false, refs: [userRef] });
    const reg = userEv(o);
    expect(reg.get('ev_user_1')?.sourceKind).toBe('user_report');
    expect(consentReplayView(o, reg).addOns[0]).toMatchObject({ required: true, requiredBy: 'you', requiredQuotes: [] });
    render(<ConsentReplay offer={o} registry={reg} />);
    expect(note()).toBe(REPLAY_COPY.requiredNoteYou);
    expect(note()).not.toContain('The page says');
    expect(note()).not.toContain(USER_TEXT);
    const r = compareReplay(o, { optionId: 'intro', addOnIds: [] }, reg);
    expect(r.status).toBe('different'); // never "same" with a required add-on left unticked
    expect(r.lines).toContain('You left “Service fee” unticked; you said it is required.');
    expect(r.lines.join(' ')).not.toContain('the page says');
    // Confirmed in the component too (the controls, and so the note, are replaced after confirming).
    const before = note();
    fireEvent.click(screen.getByRole('radio', { name: 'intro' }));
    fireEvent.click(screen.getByRole('button', { name: REPLAY_COPY.confirm }));
    const t = screen.getByTestId('replay-result').textContent ?? '';
    expect(t).toContain('you said it is required');
    expect(t).not.toContain('the page says');
    expect(bannedIn(`${before} ${t}`)).toEqual([]);
  });

  it('mixed evidence: only the page ref is quoted as the page; the user report is left out', () => {
    const o = withOptional({ kind: 'observed', value: false, refs: [pageRef, userRef] });
    const reg = userEv(o);
    const a = consentReplayView(o, reg).addOns[0]!;
    expect(a).toMatchObject({ requiredBy: 'page', requiredQuotes: [pageRef] });
    render(<ConsentReplay offer={o} registry={reg} />);
    expect(note()).toContain(REPLAY_COPY.requiredNote);
    expect(note()).toContain(`“${pageRef.quote}”`);
    expect(note()).not.toContain(USER_TEXT);
  });

  it('no registry (sources cannot be checked): never "the page says", never a quote', () => {
    const o = withOptional({ kind: 'observed', value: false, refs: [pageRef] });
    expect(consentReplayView(o).addOns[0]).toMatchObject({ required: true, requiredBy: 'unknown', requiredQuotes: [] });
    render(<ConsentReplay offer={o} />);
    expect(note()).toBe(REPLAY_COPY.requiredNoteUnknown);
    const r = compareReplay(o, { optionId: 'intro', addOnIds: [] });
    expect(r.status).toBe('different');
    expect(r.lines.join(' ')).not.toContain('the page says');
  });
});
