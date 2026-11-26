/** Evidenced merchant zone wording (lead integration with lane D's store sentence). */
import { describe, expect, it } from 'vitest';
import { deriveZone } from '../src/derive.js';

describe('deriveZone', () => {
  it.each([
    'All dates and times on this page are in UTC.',
    'All times and dates are in UTC.',
    'All times are UTC',
    'Times shown in UTC',
    'All dates and times are in UTC.',
  ])('accepts explicit whole-page UTC wording: %s', (q) => {
    expect(deriveZone(q)).toMatchObject({ ok: true, value: 'UTC' });
  });
  it.each([
    'Dates on this page are not in UTC.',
    'All dates and times are in UTC except the renewal date.',
    'All times are UTC unless stated otherwise.',
    'The renewal time is 12:00 UTC.',
    'All times are in EST.',
    'Times are shown in your local time.',
  ])('rejects negated, partial or non-UTC wording: %s', (q) => {
    expect(deriveZone(q).ok).toBe(false);
  });
});
