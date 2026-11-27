/**
 * Fictional account page with a cancellation flow (F36 Escape Hatch, F43 test store).
 *
 * Page CONTENT only, like scenarios.ts: what a fictional merchant shows on each screen. It holds no
 * classification, expected answer or grading label. Screen ids and switcher labels are neutral
 * ("c1", "screen 1"); the in-page buttons move between screens the way a real flow would, and
 * nothing is submitted, cancelled or sent anywhere.
 *
 * URL fragment: #v=account&c=<screen>&t=<YYYY-MM-DDTHH:MMZ>. Text may contain {tokens} filled from
 * the demo clock (UTC).
 */
import { addDays, currentClockMs, formatUtc, parseClock, toUrlValue } from './clock';

export type ScreenId = 'c1' | 'c2' | 'c3' | 'c4' | 'c5';
export const SCREEN_IDS: readonly ScreenId[] = ['c1', 'c2', 'c3', 'c4', 'c5'];
export const isScreenId = (s: string): s is ScreenId => (SCREEN_IDS as readonly string[]).includes(s);
export const screenLabel = (id: ScreenId): string => `Account flow — screen ${SCREEN_IDS.indexOf(id) + 1}`;

export interface ScreenButton { label: string; to: ScreenId | null }
export interface ScreenDetail { label: string; value: string }
export interface Screen {
  heading: string;
  details: readonly ScreenDetail[];
  paragraphs: readonly string[];
  buttons: readonly ScreenButton[];
  /** Shown (role=status) when a button with `to: null` is pressed. */
  noChange: string;
}

export const ACCOUNT_MERCHANT = 'Fictional Stream Box';
const NO_CHANGE = 'Demo: nothing is changed. This fictional store has no real accounts.';

export function accountTokens(clockMs: number): Record<string, string> {
  return {
    today: formatUtc(clockMs),
    nextBill: formatUtc(addDays(clockMs, 7)),
  };
}

export const SCREENS: Readonly<Record<ScreenId, Screen>> = {
  c1: {
    heading: 'Your account',
    details: [
      { label: 'Plan', value: 'Stream Box Monthly' },
      { label: 'Price', value: '$9.99 per month' },
      { label: 'Status', value: 'Active' },
      { label: 'Next billing date', value: '{nextBill}' },
    ],
    paragraphs: ['Your subscription renews automatically each month until you cancel.'],
    buttons: [{ label: 'Cancel plan', to: 'c2' }],
    noChange: NO_CHANGE,
  },
  c2: {
    heading: 'Before you go',
    details: [],
    paragraphs: [
      'Stay with us and get 50% off your next 3 months: $4.99 per month instead of $9.99.',
      'If you still want to cancel, choose Continue to cancel. Accepting the offer keeps your subscription active and it keeps renewing.',
    ],
    buttons: [{ label: 'Accept offer', to: null }, { label: 'Continue to cancel', to: 'c3' }],
    noChange: NO_CHANGE,
  },
  c3: {
    heading: 'Confirm cancellation',
    details: [],
    paragraphs: [
      'Your subscription stays active until your cancellation request is processed. Cancellation requests are processed within 72 hours.',
      'Choose Confirm cancellation to send your request.',
    ],
    buttons: [{ label: 'Confirm cancellation', to: 'c4' }, { label: 'Keep my subscription', to: 'c1' }],
    noChange: NO_CHANGE,
  },
  c4: {
    heading: 'Request received',
    details: [],
    paragraphs: [
      'We’ve received your cancellation request on {today}.',
      'Your subscription is not cancelled yet. Cancellation requests are processed within 72 hours, and this page will show the date your cancellation takes effect.',
    ],
    buttons: [],
    noChange: NO_CHANGE,
  },
  c5: {
    heading: 'Cancellation complete',
    details: [],
    paragraphs: [
      'Your subscription has been cancelled.',
      'Cancellation took effect on {today}.',
      'You will not be charged again for this subscription.',
    ],
    buttons: [],
    noChange: NO_CHANGE,
  },
};

export interface AccountHash { screen: ScreenId; clockMs: number; problems: string[] }

export const isAccountHash = (hash: string): boolean => new URLSearchParams(hash.replace(/^#/, '')).get('v') === 'account';

/** A link without a clock value starts at the current time (rounded down to the minute). */
export function parseAccountHash(hash: string, nowMs: number): AccountHash {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const problems: string[] = [];
  let screen: ScreenId = 'c1';
  let clockMs = currentClockMs(nowMs);
  const c = p.get('c'), t = p.get('t');
  if (c !== null) { if (isScreenId(c)) screen = c; else problems.push('screen'); }
  if (t !== null) { const ms = parseClock(t); if (ms !== null) clockMs = ms; else problems.push('clock'); }
  return { screen, clockMs, problems };
}

export const toAccountHash = (screen: ScreenId, clockMs: number): string =>
  `#${new URLSearchParams({ v: 'account', c: screen, t: toUrlValue(clockMs) }).toString()}`;
