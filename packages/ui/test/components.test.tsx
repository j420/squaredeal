// @vitest-environment jsdom
/** Component tests: every component renders REAL engine outputs (cases.ts); no hand-made decisions. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { IntentSchema, calendarDays, type Evidence, type Fact, type Instant, type Intent } from '@sd/domain';
import { evaluate, trueTotal } from '@sd/engine';
import {
  BeforeYouPay, Clarification, CrashTestCard, DecisionFlow, EvidenceQuote, ExitPlan, FormatContext, FutureLab, IntentForm, addCalendarMonthsUTC, parseExactUtc,
  PlainLanguageView, PrivacyMeter, ProvenanceStrip, QuoteList, TrueTotal,
} from '../src/index.js';
import {
  ALL_CASES, B_NOW, ambiguousB, bannedIn, caseBIntent, caseBOffer, caseBPlan, exitC, exitCInfeasible, exitCUnresolved, honestB,
  mealKitA, missingPriceB, obs, registryFor, staleB, unk, unknownPriceA, type Case,
} from './cases.js';
import { alts, intent as fxIntent, offer as fxOffer, option as fxOption, usd as fxUsd } from '../../engine/test/fixtures.js';

afterEach(cleanup);

const withFmt = (n: ReactNode): ReactNode => <FormatContext.Provider value={{ localZone: 'Asia/Kolkata', locale: 'en-GB' }}>{n}</FormatContext.Provider>;

/** All user-visible text including accessible-name attributes. */
function visibleText(root: HTMLElement): string {
  const attrs = [...root.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'placeholder', 'aria-valuetext', 'alt'].map((a) => e.getAttribute(a) ?? ''));
  return `${root.textContent ?? ''} ${attrs.join(' ')}`;
}

function renderAll(c: Case, onShowOnPage = vi.fn()): HTMLElement {
  const registry = registryFor(c.offer);
  const { container } = render(withFmt(
    <div>
      <CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} exitPlan={c.exitPlan} registry={registry} currentRevision="rev1" onShowOnPage={onShowOnPage} />
      <TrueTotal total={c.total} offer={c.offer} />
      {c.exitPlan ? <ExitPlan decision={c.exitPlan} offer={c.offer} /> : null}
      <Clarification decision={c.decision} offer={c.offer} intent={c.intent} onAnswer={vi.fn()} />
      <BeforeYouPay total={c.total} offer={c.offer} decision={c.decision} exitPlan={c.exitPlan} registry={registry} currentRevision="rev1" />
      <PlainLanguageView offer={c.offer} registry={registry} currentRevision="rev1" />
    </div>,
  ));
  return container;
}

describe('banned assurance words and raw enums never render', () => {
  it.each(ALL_CASES.map((f) => [f().name, f] as const))('%s', (_n, f) => {
    const el = renderAll(f());
    expect(bannedIn(visibleText(el))).toEqual([]);
  });
});

describe('CrashTestCard', () => {
  it('ambiguous B: conditional hero, assumption chip, latest request with UTC + local time, quotes inline', () => {
    const show = vi.fn();
    const c = ambiguousB();
    renderAll(c, show);
    const card = screen.getByRole('region', { name: 'Crash test result' });
    const t = card.textContent ?? '';
    expect(t).toContain('If cancelling only counts once the merchant has processed it and processing takes 24 h or longer: modeled total $119.88, including a renewal charge.');
    expect(t).toContain('If cancelling counts when you request it: modeled total $0.00.');
    expect(t).toContain('Latest request that works in every modeled case: 30 Nov 2026, 11:59:59 UTC');
    expect(t).toMatch(/your time: 30 Nov 2026, 17:29:59 (GMT\+5:30|IST)/);
    expect(t).toContain('more than one reading of when cancelling takes effect');
    // status = icon + word (not colour alone)
    expect(within(card).getByText('Depends')).toBeTruthy();
    // aria-live region present for recomputed results
    expect(card.querySelector('[aria-live="polite"]')).not.toBeNull();
    // evidence: quote first, "Show on page" is a callback only
    const btn = within(card).getAllByRole('button', { name: 'Show on page' })[0];
    expect(btn).toBeTruthy();
    if (btn) fireEvent.click(btn);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0]?.[0]).toMatchObject({ evidenceId: 'ev_checkout' });
  });

  it('missing renewal price: shows "unknown", never $0 for the outcome', () => {
    const c = missingPriceB();
    render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} exitPlan={c.exitPlan} />);
    const live = screen.getByRole('region', { name: 'Crash test result' }).querySelector('[aria-live]');
    expect(live?.textContent).toContain('modeled total unknown');
    expect(live?.textContent).not.toContain('$0.00');
  });

  it('STALE: page-changed notice in a status region, no outcomes', () => {
    const c = staleB();
    render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} exitPlan={c.exitPlan} />);
    expect(screen.getByRole('status').textContent).toContain('changed');
    expect(screen.queryByText(/modeled total/)).toBeNull();
    expect(screen.queryByText(/Latest request/)).toBeNull();
  });
});

describe('TrueTotal', () => {
  it('meal kit: $9.99 now, $69.97 minimum and projected, horizon labelled, live region', () => {
    const c = mealKitA();
    render(<TrueTotal total={c.total} offer={c.offer} />);
    const r = screen.getByRole('region', { name: 'True total' });
    expect(r.textContent).toContain('Due now$9.99');
    expect(r.textContent).toContain('Minimum you commit to$69.97');
    expect(r.textContent).toContain('If you don’t cancel, up to 1 Jan 2027, 00:00 UTC$69.97');
    expect(r.querySelector('[aria-live="polite"]')).not.toBeNull();
  });
  it('unknown shipping: "unknown", never $0, and says unknown is not zero', () => {
    const c = unknownPriceA();
    render(<TrueTotal total={c.total} offer={c.offer} />);
    const r = screen.getByRole('region', { name: 'True total' });
    expect(r.textContent).toContain('Due nowunknown');
    expect(r.textContent).not.toMatch(/Due now\$0\.00/);
    expect(r.textContent).toContain('Unknown amounts are not counted as zero.');
  });
});

/** Host that re-runs the real engine whenever FutureLab asks (no model call). */
function FutureHost({ onRun }: { onRun?: (d: ReturnType<typeof evaluate>) => void }): ReactNode {
  const offer = caseBOffer({ effectiveOn: obs('request') });
  const intent = caseBIntent();
  const [at, setAt] = useState<Instant | null>('2026-12-02T12:00:00Z');
  const decision = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan(at)] });
  onRun?.(decision);
  return <FutureLab purchaseAt={B_NOW} horizonEnd={intent.horizonEnd} value={at} onChange={setAt} result={decision} offer={offer} intent={intent} />;
}

describe('FutureLab (F02)', () => {
  it('moving the request across the cutoff recomputes the exact total via the engine', () => {
    render(<FutureHost />);
    const live = (): string => screen.getByRole('region', { name: 'Try a different cancellation time' }).querySelector('[aria-live="polite"]')?.textContent ?? '';
    expect(live()).toContain('modeled total $0.00');
    const exact = screen.getByLabelText('Exact time (UTC)');
    fireEvent.change(exact, { target: { value: '2026-12-03T12:00:01Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
    expect(live()).toContain('modeled total $119.88');
    expect(live()).toContain('Conflicts');
    fireEvent.change(exact, { target: { value: '2026-12-03T11:59:59Z' } });
    fireEvent.keyDown(exact, { key: 'Enter' });
    expect(live()).toContain('modeled total $0.00');
  });

  it('±1 h / ±1 day buttons, slider and paired number input all emit exact instants', () => {
    const onChange = vi.fn();
    render(<FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value="2026-12-02T12:00:00Z" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '1 h later' }));
    fireEvent.click(screen.getByRole('button', { name: '1 day earlier' }));
    fireEvent.change(screen.getByLabelText('Hours after purchase'), { target: { value: '48' } });
    fireEvent.change(screen.getByLabelText('Cancellation request, hours after purchase (slider)'), { target: { value: '0' } });
    expect(onChange.mock.calls.map((c) => c[0])).toEqual(['2026-12-02T13:00:00Z', '2026-12-01T12:00:00Z', '2026-11-28T00:00:00Z', '2026-11-26T00:00:00Z']);
  });

  it('invalid and out-of-horizon dates are rejected inline, without calling onChange', () => {
    const onChange = vi.fn();
    render(<FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value="2026-12-02T12:00:00Z" onChange={onChange} />);
    const exact = screen.getByLabelText('Exact time (UTC)');
    fireEvent.change(exact, { target: { value: '2026-02-30T00:00:00Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
    expect(screen.getByRole('alert').textContent).toContain('like 2026-12-02T12:00:00Z');
    expect(exact.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(exact, { target: { value: '2027-12-01T00:00:00Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
    expect(screen.getByRole('alert').textContent).toContain('after the end of the period');
    fireEvent.change(exact, { target: { value: '2026-11-25T23:59:59Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
    expect(screen.getByRole('alert').textContent).toContain('before the purchase time');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('"Don\'t cancel" emits null and disables the time controls', () => {
    const onChange = vi.fn();
    const { rerender } = render(<FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value="2026-12-02T12:00:00Z" onChange={onChange} />);
    fireEvent.click(screen.getByLabelText('Don’t cancel'));
    expect(onChange).toHaveBeenLastCalledWith(null);
    rerender(<FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value={null} onChange={onChange} />);
    expect((screen.getByRole('button', { name: '1 h later' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('No cancellation request.')).toBeTruthy();
  });

  it('the exact-time box stays in sync with the hour/day buttons, slider and hours field (judge walkthrough)', () => {
    function Host(): ReactNode {
      const [at, setAt] = useState<Instant | null>('2026-12-02T12:00:00Z');
      return <FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value={at} onChange={setAt} />;
    }
    render(<Host />);
    const exact = screen.getByLabelText('Exact time (UTC)') as HTMLInputElement;
    expect(exact.value).toBe('2026-12-02T12:00:00Z');
    fireEvent.click(screen.getByRole('button', { name: '1 h later' }));
    expect(exact.value).toBe('2026-12-02T13:00:00Z');
    fireEvent.click(screen.getByRole('button', { name: '1 day earlier' }));
    expect(exact.value).toBe('2026-12-01T13:00:00Z');
    fireEvent.change(screen.getByLabelText('Hours after purchase'), { target: { value: '48' } });
    expect(exact.value).toBe('2026-11-28T00:00:00Z');
    // Typing is kept until applied; applying the typed value keeps box and result line equal.
    fireEvent.change(exact, { target: { value: '2 Dec 2026, 13:00:01 UTC' } });
    expect(exact.value).toBe('2 Dec 2026, 13:00:01 UTC');
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
    expect(exact.value).toBe('2026-12-02T13:00:01Z');
    expect(document.querySelector('.sd-text-equivalent time')?.getAttribute('datetime')).toBe('2026-12-02T13:00:01Z');
    fireEvent.click(screen.getByLabelText('Don’t cancel'));
    expect(exact.value).toBe('');
  });

  it('a ":60" second in the box shows the format error and leaves the modeled time unchanged', () => {
    const onChange = vi.fn();
    render(<FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value="2026-12-02T12:00:00Z" onChange={onChange} />);
    const exact = screen.getByLabelText('Exact time (UTC)');
    for (const v of ['2026-12-02T12:00:60Z', '2026-12-02 12:00:60 UTC', '2 Dec 2026, 12:00:60 UTC']) {
      fireEvent.change(exact, { target: { value: v } });
      fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
      expect(screen.getByRole('alert').textContent).toContain('Enter a date and time in UTC like');
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('parseExactUtc: ISO (with or without Z) and the "2 Dec 2026, 12:00 UTC" form shown in the result line; no other zone', () => {
    expect(parseExactUtc('2026-12-02T12:00:00Z')).toBe('2026-12-02T12:00:00Z');
    expect(parseExactUtc('2026-12-02T12:00')).toBe('2026-12-02T12:00:00Z');
    expect(parseExactUtc(' 2026-12-02 12:00:05 UTC ')).toBe('2026-12-02T12:00:05Z');
    expect(parseExactUtc('2 Dec 2026, 12:00 UTC')).toBe('2026-12-02T12:00:00Z');
    expect(parseExactUtc('2 dec 2026, 13:00:01 UTC')).toBe('2026-12-02T13:00:01Z');
    expect(parseExactUtc('30 Feb 2026, 12:00 UTC')).toBeNull();
    expect(parseExactUtc('2026-02-30T00:00:00Z')).toBeNull();
    expect(parseExactUtc('2 Dec 2026, 12:00')).toBe('2026-12-02T12:00:00Z'); // the field is labelled UTC: never read as local time
    expect(parseExactUtc('2026-12-02T12:00:00+05:30')).toBeNull();
    expect(parseExactUtc('tomorrow')).toBeNull();
    // Seconds must be 00–59 in every accepted form: a ":60" is refused, never shifted to another time.
    expect(parseExactUtc('2026-12-02T12:00:60Z')).toBeNull();
    expect(parseExactUtc('2026-12-02 12:00:60 UTC')).toBeNull();
    expect(parseExactUtc('2 Dec 2026, 12:00:60 UTC')).toBeNull();
    expect(parseExactUtc('2026-12-02T12:59:59Z')).toBe('2026-12-02T12:59:59Z');
    expect(parseExactUtc('2026-12-02T24:00:00Z')).toBeNull();
    expect(parseExactUtc('2026-12-02T12:60:00Z')).toBeNull();
  });
});

describe('ExitPlan (F07/F09)', () => {
  it('feasible: plan, tie and latest request', () => {
    const c = exitC();
    if (!c.exitPlan) throw new Error('fixture');
    render(<ExitPlan decision={c.exitPlan} offer={c.offer} />);
    const r = screen.getByRole('region', { name: 'Exit plan' });
    expect(r.textContent).toContain('Buy the option shown and request cancellation right after buying (1 Dec 2026, 00:00 UTC).');
    expect(r.textContent).toContain('Plans that work equally well');
    expect(r.textContent).toContain('4 Dec 2026, 23:59:59 UTC');
    expect(r.textContent).toContain('never cancels, buys or changes anything for you');
  });
  it('infeasible: no plan, reason, never suggests raising the budget', () => {
    const c = exitCInfeasible();
    if (!c.exitPlan) throw new Error('fixture');
    render(<ExitPlan decision={c.exitPlan} offer={c.offer} />);
    const r = screen.getByRole('region', { name: 'Exit plan' });
    expect(r.textContent).toContain('No plan we checked works');
    expect(r.textContent).toContain('Each plan we checked conflicts with at least one of your requirements');
    expect(r.textContent).not.toMatch(/raise|increase|higher budget|spend more/i);
  });
});

describe('Clarification (F06)', () => {
  it('shows the top question, why it matters, and answer buttons that only call back', () => {
    const c = exitCUnresolved();
    if (!c.exitPlan) throw new Error('fixture');
    const onAnswer = vi.fn();
    render(<Clarification decision={c.exitPlan} offer={c.offer} intent={c.intent} onAnswer={onAnswer} />);
    expect(screen.getByText(/does access end immediately/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Access lasts until the end of the period you are in' }));
    expect(onAnswer).toHaveBeenCalledWith('cancellation.accessEnd', 'at_period_end');
  });
  it('renders nothing when there is no open question', () => {
    const c = honestB();
    const { container } = render(<Clarification decision={c.decision} offer={c.offer} />);
    expect(container.textContent).toBe('');
  });
});

describe('EvidenceQuote (F25)', () => {
  const c = ambiguousB();
  const ref = { evidenceId: 'ev_checkout', quote: 'then $119.88/year', fieldLabel: 'the renewal price and schedule' };
  it('current revision: quote first, source kind, Show on page callback', () => {
    const show = vi.fn();
    const { container } = render(<EvidenceQuote quote={ref} registry={registryFor(c.offer)} currentRevision="rev1" onShowOnPage={show} />);
    expect(container.querySelector('blockquote')?.textContent).toBe('“then $119.88/year”');
    expect(container.textContent).toContain('Checkout page');
    fireEvent.click(screen.getByRole('button', { name: 'Show on page' }));
    expect(show).toHaveBeenCalledWith({ evidenceId: 'ev_checkout', quote: 'then $119.88/year' });
  });
  it('changed revision: saved excerpt + page-changed badge, no Show on page', () => {
    render(<EvidenceQuote quote={ref} registry={registryFor(c.offer)} currentRevision="rev2" onShowOnPage={vi.fn()} />);
    expect(screen.getByText(/Page changed — saved excerpt/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show on page' })).toBeNull();
  });
  it('hidden (suspicious) evidence is flagged and never offered as a page highlight', () => {
    const reg = registryFor(c.offer);
    const ev = reg.get('ev_checkout');
    if (ev) reg.set('ev_checkout', { ...ev, visibility: 'suspicious' });
    render(<EvidenceQuote quote={ref} registry={reg} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    expect(screen.getByText(/Hidden on the page/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show on page' })).toBeNull();
  });
  it('unknown evidence id: says so, no button', () => {
    render(<EvidenceQuote quote={{ evidenceId: 'ev_nope', quote: 'x' }} registry={registryFor(c.offer)} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    expect(screen.getByText('Source not found in this capture')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('ProvenanceStrip / PrivacyMeter', () => {
  it('two lanes driven by the actual source; cloud never shows the device label', () => {
    const { rerender, container } = render(<ProvenanceStrip local={{ kind: 'inference', outcome: { ok: true, source: 'on_device', durationMs: 640 } }} pack={{ packId: 'pk_fictional-trial', version: '1.0.0', trust: 'bundled-reviewed', digest: `sha256:${'cd'.repeat(32)}` }} />);
    expect(container.textContent).toContain('On this device');
    expect(container.textContent).toContain('Gemini Nano on this device');
    expect(container.textContent).toContain('Public pack');
    expect(container.textContent).toContain('Bundled and reviewed');
    // Raw id and an 8-character fingerprint only behind the Details disclosure, never the full digest.
    const det = container.querySelector('.sd-lane__details');
    expect(det?.querySelector('summary')?.textContent).toBe('Details');
    expect(det?.textContent).toContain('pk_fictional-trial v1.0.0');
    expect(det?.textContent).toContain('Fingerprint cdcdcdcd identifies this pack version');
    expect(container.textContent).not.toContain('cd'.repeat(32));
    expect(container.querySelector('.sd-lane__label')?.textContent).not.toContain('pk_fictional-trial');
    rerender(<ProvenanceStrip local={{ kind: 'inference', outcome: { ok: true, source: 'in_cloud' } }} pack={null} />);
    expect(container.textContent).not.toContain('Gemini Nano on this device');
    expect(container.textContent).toContain('Cloud — not expected here');
  });
  it('privacy meter: counts + scoped copy, no "0 bytes"', () => {
    const { container } = render(<PrivacyMeter events={[{ type: 'run', promptId: 'n1', source: 'on_device', ok: true, durationMs: 512, inputChars: 900, at: 1 }]} />);
    expect(container.textContent).toContain('1 AI check ran on this device');
    expect(container.textContent).toContain('0 checks stopped before any AI ran');
    expect(container.textContent).not.toMatch(/0 bytes/i);
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
  });
});

describe('IntentForm (F11/F12)', () => {
  const clock = (): Instant => '2026-11-26T00:00:00Z';
  const fill = (): void => {
    fireEvent.change(screen.getByLabelText('Most you want to pay in total (US dollars, optional)'), { target: { value: '0.00' } });
    fireEvent.change(screen.getByLabelText('Check charges up to (UTC)'), { target: { value: '2027-12-01T00:00' } });
  };

  it('cannot emit an unconfirmed intent: review alone never calls onConfirm; editing after review cancels it', () => {
    const onConfirm = vi.fn();
    render(<IntentForm onConfirm={onConfirm} clock={clock} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm requirements' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Most you want to pay in total (US dollars, optional)'), { target: { value: '5.00' } });
    expect(screen.queryByRole('button', { name: 'Confirm requirements' })).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('review + confirm emits a schema-valid, explicitly confirmed intent that the engine accepts', () => {
    const onConfirm = vi.fn<(i: Intent) => void>();
    render(<IntentForm onConfirm={onConfirm} clock={clock} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const i = onConfirm.mock.calls[0]?.[0];
    expect(IntentSchema.safeParse(i).success).toBe(true);
    expect(i).toMatchObject({ explicitlyConfirmed: true, currency: 'USD', maxTotal: { currency: 'USD', minor: '0' }, horizonEnd: '2027-12-01T00:00:00Z', recurrencePolicy: 'no_renewal_charge', confirmedAt: '2026-11-26T00:00:00Z', revision: 'r1' });
    if (!i) throw new Error('no intent');
    // F11: two manually entered profiles give different results on the same offer.
    const offer = caseBOffer({ effectiveOn: obs('completion') });
    const strict = evaluate({ offer, intent: i, now: B_NOW, plans: [caseBPlan()] });
    const relaxed = evaluate({ offer, intent: { ...i, maxTotal: undefined, recurrencePolicy: 'recurring_ok' } as Intent, now: B_NOW, plans: [caseBPlan()] });
    expect(strict.state).toBe('VIOLATION_FOUND');
    expect(relaxed.state).toBe('SUPPORTED_IN_MODEL');
  });

  it('invalid amounts and missing horizon are rejected inline', () => {
    const onConfirm = vi.fn();
    render(<IntentForm onConfirm={onConfirm} clock={clock} />);
    fireEvent.change(screen.getByLabelText('Most you want to pay in total (US dollars, optional)'), { target: { value: '1,299' } });
    fireEvent.change(screen.getByLabelText('Check charges up to (UTC)'), { target: { value: '' } }); // clear the suggested date
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    const alerts = screen.getAllByRole('alert').map((a) => a.textContent);
    expect(alerts).toContain('Enter an amount like 25.00 or $1,299.00.');
    expect(alerts).toContain('Choose a date and time.');
    expect(screen.queryByRole('button', { name: 'Confirm requirements' })).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('explains the three renewal readings in plain words', () => {
    render(<IntentForm onConfirm={vi.fn()} clock={clock} />);
    const g = screen.getByRole('group', { name: 'Renewals' });
    expect(within(g).getAllByRole('radio')).toHaveLength(3);
    expect(g.textContent).toContain('never charged a renewal inside the period you check');
    expect(g.textContent).toContain('even if you could cancel before being charged');
    expect(g.textContent).toContain('happy to keep paying on a schedule');
  });
});

describe('BeforeYouPay (F35) / PlainLanguageView (F30)', () => {
  it('three statements, cost and unknowns; no form element', () => {
    const c = missingPriceB();
    const { container } = render(<BeforeYouPay total={c.total} offer={c.offer} decision={c.decision} exitPlan={c.exitPlan} />);
    expect(container.querySelectorAll('.sd-statements > li')).toHaveLength(3);
    expect(container.textContent).toContain('Unknown — some charges aren’t stated clearly.');
    expect(container.textContent).toContain('Unknown: the renewal price and schedule.');
    expect(container.querySelector('form')).toBeNull();
  });
  it('stale: warning only — no statements or totals from the old page', () => {
    const c = missingPriceB();
    const { container } = render(<BeforeYouPay total={c.total} offer={c.offer} decision={c.decision} exitPlan={c.exitPlan} stale />);
    expect(screen.getByRole('status').textContent).toContain('Check the page again before paying');
    expect(container.querySelectorAll('.sd-statements > li')).toHaveLength(0);
    expect(container.querySelector('.sd-cost')).toBeNull();
  });
  it('plain-language view shows the original quote unchanged before the restatement', () => {
    const c = ambiguousB();
    const { container } = render(<PlainLanguageView offer={c.offer} />);
    const item = [...container.querySelectorAll('.sd-plain__item')].find((li) => li.textContent?.includes('The renewal price and schedule'));
    const html = item?.textContent ?? '';
    expect(html.indexOf('“then $119.88/year”')).toBeGreaterThan(-1);
    expect(html.indexOf('“then $119.88/year”')).toBeLessThan(html.indexOf('In plain words: Recurring charge: $119.88 every year.'));
  });
});

describe('DecisionFlow', () => {
  it('renders the 4-step flow in order with keyboard-focusable controls', () => {
    const c = ambiguousB();
    render(<DecisionFlow capture={{ kind: 'captured', title: 'Fictional streaming trial', capturedAt: '2026-11-26T00:00:00Z' }} offer={c.offer} intent={c.intent}
      decision={c.decision} exitPlan={c.exitPlan} total={c.total} registry={registryFor(c.offer)} currentRevision="rev1"
      local={{ kind: 'rules' }} pack={null} privacyEvents={[]} clock={() => '2026-11-26T00:00:00Z'}
      cancelAt="2026-12-02T12:00:00Z" onCancelAtChange={vi.fn()} onCheckPage={vi.fn()} onShowOnPage={vi.fn()} onAnswer={vi.fn()} onSaveRecord={vi.fn()} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent?.replace(/^\d\s*/, '').trim())).toEqual(['Check page', 'Crash test', 'Fill the gap', 'Keep a record']);
    const controls = [...document.querySelectorAll<HTMLElement>('button, input, select, summary')];
    expect(controls.length).toBeGreaterThan(10);
    for (const el of controls) {
      if ((el as HTMLButtonElement).disabled) continue;
      expect(el.tabIndex, el.outerHTML.slice(0, 80)).toBeGreaterThanOrEqual(0);
      el.focus();
      expect(document.activeElement).toBe(el);
    }
  });

  it('a page change marks the crash test as changed and hides the exit plan', () => {
    const c = ambiguousB();
    render(<DecisionFlow capture={{ kind: 'changed', title: 'Fictional streaming trial', capturedAt: '2026-11-26T00:00:00Z' }} offer={c.offer} intent={c.intent}
      decision={c.decision} exitPlan={c.exitPlan} total={c.total} local={{ kind: 'rules' }} pack={null} privacyEvents={[]} clock={() => '2026-11-26T00:00:00Z'} onSaveRecord={vi.fn()} />);
    expect(screen.getByRole('region', { name: 'Crash test result' }).textContent).toContain('Page changed — check again');
    expect(screen.queryByRole('region', { name: 'Exit plan' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Save a record on this device' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// ── WP3: F02 horizon/due now/equality, F04 nonmonotone, F07 no-auto-action copy, F06/F15 user note, F15 rows ──

/** Host over the real engine for trial B with request-effective cancellation and a configurable inclusivity fact. */
function EqualityHost({ inclusivity, start }: { inclusivity: Fact<'before' | 'at_or_before'>; start: Instant }): ReactNode {
  const offer = caseBOffer({ effectiveOn: obs('request'), inclusivity });
  const intent = caseBIntent();
  const [at, setAt] = useState<Instant | null>(start);
  const decision = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan(at)] });
  const total = trueTotal({ offer, intent, now: B_NOW, plans: [caseBPlan(at)] });
  return <FutureLab purchaseAt={B_NOW} horizonEnd={intent.horizonEnd} value={at} onChange={setAt} result={decision} offer={offer} intent={intent} total={total} />;
}
const labRegion = (): HTMLElement => screen.getByRole('region', { name: 'Try a different cancellation time' });
const labLive = (): string => labRegion().querySelector('[aria-live="polite"]')?.textContent ?? '';

describe('FutureLab (F02) — horizon, due now, equality', () => {
  it('always shows the explicit half-open UTC horizon, without an error', () => {
    render(<FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value="2026-12-02T12:00:00Z" onChange={vi.fn()} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(labRegion().textContent).toContain('Period checked: From 26 Nov 2026, 00:00 UTC up to 1 Dec 2027, 00:00 UTC (that moment not included). Times are UTC. Nothing is modeled beyond it.');
  });

  it('shows due now next to the modeled total for the chosen time, and both stay correct as the time moves', () => {
    render(<EqualityHost inclusivity={obs('before')} start="2026-12-02T12:00:00Z" />);
    expect(labRegion().textContent).toContain('Due now$0.00');
    expect(labLive()).toContain('Modeled total if you request cancellation at 2 Dec 2026, 12:00 UTC, up to 1 Dec 2027, 00:00 UTC$0.00');
    fireEvent.change(screen.getByLabelText('Exact time (UTC)'), { target: { value: '2026-12-03T12:00:00Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
    // Strict "before" cutoff: a request exactly at the deadline is too late.
    expect(labLive()).toContain('Modeled total if you request cancellation at 3 Dec 2026, 12:00 UTC, up to 1 Dec 2027, 00:00 UTC$119.88');
    expect(labRegion().textContent).toContain('Due now$0.00');
  });

  it('equality instant 12:00:00Z with unknown inclusivity: live region says Depends / unknown, never $0', () => {
    render(<EqualityHost inclusivity={unk<'before' | 'at_or_before'>()} start="2026-12-03T11:59:59Z" />);
    expect(labLive()).toContain('$0.00'); // control: one second earlier the total is exact
    fireEvent.change(screen.getByLabelText('Exact time (UTC)'), { target: { value: '2026-12-03T12:00:00Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }));
    const live = labLive();
    expect(live).toContain('Depends on something the page doesn’t say');
    expect(live).toMatch(/unknown/);
    expect(live).not.toMatch(/\$0(\.00)?\b/);
    expect(live).toContain('whether cancelling exactly at the deadline counts');
  });
});

describe('CrashTestCard (F04) — nonmonotone outcome', () => {
  it('renders the "no single turning point" sentence from the real engine output', () => {
    const now = '2026-11-26T00:00:00Z';
    const o = fxOffer({
      options: [fxOption('daily', {
        recurring: obs({ amount: fxUsd(1000), period: calendarDays(1), first: { kind: 'after_purchase', offset: calendarDays(1) } }),
        minimumTermPeriods: obs(2), exitFee: obs({ kind: 'fixed' as const, amount: fxUsd(1500) }),
      })],
      cancellation: {
        effectiveOn: obs<'request' | 'completion'>('completion'), processing: obs({ maxSec: '259200', maxClosed: true }),
        cutoff: obs({ kind: 'after_purchase', offset: calendarDays(1) }), inclusivity: obs<'before' | 'at_or_before'>('before'),
        accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end'),
      },
    });
    const i = fxIntent({ recurrencePolicy: 'recurring_ok', maxTotal: fxUsd(2200) });
    const d = evaluate({ offer: o, intent: i, now, plans: [{ optionId: 'daily', addOnIds: [], purchaseAt: now, cancelRequestAt: '2026-11-26T12:00:00Z' }] });
    expect(d.nonMonotone.length).toBeGreaterThan(0);
    const { container } = render(<CrashTestCard decision={d} offer={o} intent={i} />);
    expect(container.querySelector('.sd-breakpoint')?.textContent).toBe('The outcome changes more than once as processing time grows, so no single turning point is claimed.');
    expect(container.textContent).not.toMatch(/Turning point[ :(]|global minimum/);
  });
});

describe('CrashTestCard (F05) — each reading shows its own source', () => {
  const groupsOf = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('.sd-group')];
  it('ambiguous B: $0 and $119.88 readings each show only their own quote, resolved through the registry', () => {
    const c = ambiguousB();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={registryFor(c.offer)} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    const gs = groupsOf(container);
    const req = gs.find((g) => g.querySelector('h4')?.textContent === 'If cancelling counts when you request it');
    const comp = gs.find((g) => g.querySelector('h4')?.textContent === 'If cancelling only counts once the merchant has processed it');
    if (!req || !comp) throw new Error('groups missing');
    const q = (g: HTMLElement): string[] => [...g.querySelectorAll('.sd-group__source blockquote')].map((b) => b.textContent ?? '');
    expect(req.textContent).toContain('$0.00');
    expect(comp.textContent).toContain('$119.88');
    expect(q(req)).toEqual(['“wording request”']);
    expect(q(comp)).toEqual(['“wording completion”']);
    // Registry-resolved source label and an exact-match highlight offer.
    expect(req.querySelector('.sd-group__source')?.textContent).toContain('Checkout page');
    expect(within(req).getByRole('button', { name: 'Show on page' })).toBeTruthy();
  });
  it('a hypothesis reading has no quote and no source wording', () => {
    const offer = caseBOffer({ effectiveOn: alts<'request' | 'completion'>([['request', 'request', 'wording'], ['completion', 'completion', 'hypothesis']]) });
    const intent = caseBIntent();
    const d = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] });
    const { container } = render(<CrashTestCard decision={d} offer={offer} intent={intent} registry={registryFor(offer)} currentRevision="rev1" />);
    const hyp = groupsOf(container).find((g) => g.querySelector('h4')?.textContent === 'If cancelling only counts once the merchant has processed it');
    if (!hyp) throw new Error('group missing');
    expect(hyp.querySelector('.sd-group__source, blockquote')).toBeNull();
    expect(hyp.textContent).not.toMatch(/comes from|Checkout page|From the page/);
  });
});

const AUTO_ACTION =/we('ll| will) cancel|cancelled for you|auto-?cancel/i;

describe('ExitPlan (F07) — never an automatic action', () => {
  it('control: the pattern catches automatic-action copy', () => {
    for (const s of ['We will cancel it', 'we’ll cancel', 'cancelled for you', 'Auto-cancel on', 'autocancel']) expect(s.replace(/’/g, "'")).toMatch(AUTO_ACTION);
  });
  it.each([['feasible', exitC], ['infeasible', exitCInfeasible], ['unresolved', exitCUnresolved]] as const)('%s: no automatic-action copy, no button or form', (_n, f) => {
    const c = f();
    if (!c.exitPlan) throw new Error('fixture');
    const { container } = render(<ExitPlan decision={c.exitPlan} offer={c.offer} />);
    const r = screen.getByRole('region', { name: 'Exit plan' });
    expect(visibleText(r).replace(/’/g, "'")).not.toMatch(AUTO_ACTION);
    expect(container.querySelector('button, form, input, select, textarea, [role="button"], a[href]')).toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
  it('the three fixtures really are three different states', () => {
    const words = [exitC, exitCInfeasible, exitCUnresolved].map((f) => {
      const c = f();
      if (!c.exitPlan) throw new Error('fixture');
      const { container, unmount } = render(<ExitPlan decision={c.exitPlan} offer={c.offer} />);
      const w = container.querySelector('.sd-pill__word')?.textContent;
      unmount();
      return w;
    });
    expect(words).toEqual(['Matches', 'No plan works', 'Depends']);
  });
});

describe('QuoteList keys (F25)', () => {
  it('repeated identical quotes render without a duplicate-key warning', () => {
    const c = ambiguousB();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const q = { evidenceId: 'ev_checkout', quote: 'then $119.88/year', fieldLabel: 'the renewal price and schedule' };
    const { container } = render(<QuoteList quotes={[q, { ...q, fieldLabel: 'the renewal charge' }]} registry={registryFor(c.offer)} currentRevision="rev1" />);
    expect(container.querySelectorAll('li').length).toBe(2);
    expect(err.mock.calls.flat().map(String).join(' ')).not.toMatch(/same key/i);
    err.mockRestore();
  });
});

/** Same real engine decision; the registry says the cited evidence is the user's own note. */
function userReportRegistry(c: Case): Map<string, Evidence> {
  const reg = registryFor(c.offer);
  for (const [k, e] of reg) reg.set(k, { ...e, sourceKind: 'user_report', captureMethod: 'user_report' });
  return reg;
}

describe('CrashTestCard (F06/F15) — result resting on the user’s own note', () => {
  it('shows the chip and the neutral "Matches what you told us" instead of the plain "Matches"', () => {
    const c = honestB();
    render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={userReportRegistry(c)} currentRevision="rev1" />);
    const card = screen.getByRole('region', { name: 'Crash test result' });
    expect(card.querySelector('.sd-card__head .sd-pill__word')?.textContent).toBe('Matches what you told us');
    expect(card.querySelector('.sd-headline')?.textContent).toBe('Matches what you told us — within what we could check');
    expect(within(card).getByText('Based on your note, not the merchant’s page')).toBeTruthy();
    expect(card.textContent).not.toMatch(/Matches what you asked for/);
  });
  it('control: the same decision with merchant-page evidence keeps the plain wording and no chip', () => {
    const c = honestB();
    render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={registryFor(c.offer)} currentRevision="rev1" />);
    const card = screen.getByRole('region', { name: 'Crash test result' });
    expect(card.querySelector('.sd-card__head .sd-pill__word')?.textContent).toBe('Matches');
    expect(card.textContent).not.toContain('Based on your note');
  });
  it('ExitPlan: a feasible plan resting on the user’s note uses the neutral word in pill and headline, with the chip', () => {
    const c = exitC();
    if (!c.exitPlan) throw new Error('fixture');
    expect(c.exitPlan.state).toBe('SUPPORTED_IN_MODEL');
    render(<ExitPlan decision={c.exitPlan} offer={c.offer} registry={userReportRegistry(c)} />);
    const r = screen.getByRole('region', { name: 'Exit plan' });
    expect(r.querySelector('.sd-card__head .sd-pill__word')?.textContent).toBe('Matches what you told us');
    expect(r.querySelector('.sd-headline')?.textContent).toBe('Matches what you told us — a plan that works in every modeled case');
    expect(within(r).getByText('Based on your note, not the merchant’s page')).toBeTruthy();
    expect([...r.querySelectorAll('.sd-pill__word')].map((e) => e.textContent)).not.toContain('Matches');
    expect(c.exitPlan.state).toBe('SUPPORTED_IN_MODEL'); // engine state unchanged
  });
  it('ExitPlan control: merchant-page evidence (or no registry) keeps the plain wording and no chip', () => {
    const c = exitC();
    if (!c.exitPlan) throw new Error('fixture');
    for (const reg of [registryFor(c.offer), undefined]) {
      const { unmount } = render(<ExitPlan decision={c.exitPlan} offer={c.offer} registry={reg} />);
      const r = screen.getByRole('region', { name: 'Exit plan' });
      expect(r.querySelector('.sd-card__head .sd-pill__word')?.textContent).toBe('Matches');
      expect(r.querySelector('.sd-headline')?.textContent).toBe('A plan that works in every modeled case');
      expect(r.textContent).not.toContain('Based on your note');
      unmount();
    }
  });
  it('ExitPlan: a non-matching plan resting on the user’s note keeps its own word and shows the chip', () => {
    const c = exitCInfeasible();
    if (!c.exitPlan) throw new Error('fixture');
    render(<ExitPlan decision={c.exitPlan} offer={c.offer} registry={userReportRegistry(c)} />);
    const r = screen.getByRole('region', { name: 'Exit plan' });
    expect(r.querySelector('.sd-card__head .sd-pill__word')?.textContent).toBe('No plan works');
    expect(r.textContent).toContain('Based on your note, not the merchant’s page');
  });
  it('FutureLab shows the same neutral wording when given the registry', () => {
    const c = honestB();
    render(<FutureLab purchaseAt={B_NOW} horizonEnd={c.intent.horizonEnd} value="2026-12-02T12:00:00Z" onChange={vi.fn()} result={c.decision} offer={c.offer} intent={c.intent} registry={userReportRegistry(c)} />);
    expect(labLive()).toContain('Matches what you told us');
    expect(labLive()).toContain('Based on your note, not the merchant’s page');
  });
});

const INTENT_WORDS = /\b(misled|mislead\w*|hid|hidden|hide|trick\w*|deceptive|deceiv\w*|scam\w*)\b/i;
const expectationRows = (el: HTMLElement): string[] => [...el.querySelectorAll('.sd-expectation')].map((e) => e.textContent ?? '');

describe('CrashTestCard (F15) — expectation rows', () => {
  it('renewal row renders "Unclear" when the recurrence is unknown', () => {
    const offer = caseBOffer({ effectiveOn: obs('completion') }, { recurring: unk('renewal terms') });
    const intent = caseBIntent();
    const d = evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] });
    const { container } = render(<CrashTestCard decision={d} offer={offer} intent={intent} />);
    const row = expectationRows(container).find((t) => t.includes('Your renewal preference:'));
    expect(row).toBeDefined();
    expect(row).toContain('Unclear');
    expect(row).not.toMatch(/Consistent|Mismatch/);
  });
  it.each(ALL_CASES.map((f) => [f().name, f] as const))('%s: rows never attribute intent', (_n, f) => {
    const c = f();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} />);
    for (const t of expectationRows(container)) expect(t).not.toMatch(INTENT_WORDS);
  });
  it('control: the intent-word pattern catches each listed word', () => {
    for (const w of ['misled', 'hid', 'hidden', 'trick', 'deceptive', 'scam']) expect(`they ${w} it`).toMatch(INTENT_WORDS);
  });
});

describe('IntentForm: suggested horizon (proactive default)', () => {
  const at = (iso: string) => () => iso as Instant;
  it('addCalendarMonthsUTC clamps to month end and keeps UTC time to the minute', () => {
    expect(addCalendarMonthsUTC('2026-01-31T10:15:42Z' as Instant, 1)).toBe('2026-02-28T10:15:00Z');
    expect(addCalendarMonthsUTC('2028-01-31T00:00:00Z' as Instant, 1)).toBe('2028-02-29T00:00:00Z');
    expect(addCalendarMonthsUTC('2028-02-29T23:59:00Z' as Instant, 12)).toBe('2029-02-28T23:59:00Z');
    expect(addCalendarMonthsUTC('2026-11-30T08:00:00Z' as Instant, 3)).toBe('2027-02-28T08:00:00Z');
    expect(addCalendarMonthsUTC('2026-12-15T00:00:00Z' as Instant, 1)).toBe('2027-01-15T00:00:00Z');
  });

  it('pre-fills one year ahead, says it is a suggestion, and flags it at review until changed', () => {
    const onConfirm = vi.fn();
    render(<IntentForm onConfirm={onConfirm} clock={at('2026-11-29T09:30:12Z')} />);
    const h = screen.getByLabelText('Check charges up to (UTC)') as HTMLInputElement;
    expect(h.value).toBe('2027-11-29T09:30');
    expect(screen.getByText(/Suggested: one year from now\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(screen.getByTestId('horizon-suggested').textContent).toMatch(/suggested one year from now/);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ horizonEnd: '2027-11-29T09:30:00Z' }));
  });

  it('quick picks set calendar periods and clear the "suggested" flag', () => {
    render(<IntentForm onConfirm={vi.fn()} clock={at('2026-11-30T08:00:00Z')} />);
    fireEvent.click(screen.getByRole('button', { name: '3 months' }));
    expect((screen.getByLabelText('Check charges up to (UTC)') as HTMLInputElement).value).toBe('2027-02-28T08:00');
    expect(screen.queryByText(/Suggested: one year from now\./)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(screen.queryByTestId('horizon-suggested')).toBeNull();
  });

  it('a pre-filled saved horizon is kept as is and is not called a suggestion', () => {
    render(<IntentForm onConfirm={vi.fn()} clock={at('2026-11-29T00:00:00Z')} initial={{ horizonEnd: '2027-03-01T00:00' }} />);
    expect((screen.getByLabelText('Check charges up to (UTC)') as HTMLInputElement).value).toBe('2027-03-01T00:00');
    expect(screen.queryByText(/Suggested: one year from now\./)).toBeNull();
  });
});
