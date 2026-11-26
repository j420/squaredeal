/**
 * Pure-function checks for the content script (run in Node; no browser): SHA-256 against
 * node:crypto, canonical JSON, and the deterministic PII redactor (positive AND negative cases —
 * prices, dates and plan text must survive redaction).
 */
import { test, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { sha256Hex, canonicalJson } from '../../apps/extension/src/content/digest.js';
import { redact } from '../../apps/extension/src/content/redact.js';

test('sha256Hex matches node:crypto on fixed vectors and 500 random strings (incl. non-BMP, block boundaries)', () => {
  const ref = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
  expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const n of [55, 56, 63, 64, 65, 119, 120, 1000]) expect(sha256Hex('a'.repeat(n))).toBe(ref('a'.repeat(n)));
  for (let i = 0; i < 500; i++) {
    const s = randomBytes(i % 200).toString('base64') + (i % 3 === 0 ? '€😀\u0000ü' : '');
    expect(sha256Hex(s)).toBe(ref(s));
  }
});

test('canonicalJson sorts keys recursively and is order-independent', () => {
  expect(canonicalJson({ b: 1, a: [{ d: 'x', c: null }, true] })).toBe('{"a":[{"c":null,"d":"x"},true],"b":1}');
  expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
});

const cases: [string, string, Partial<Record<'email' | 'card' | 'phone' | 'address' | 'iban', number>>][] = [
  ['Receipt to jane.fictional@example.com today', 'Receipt to [email] today', { email: 1 }],
  ['Visa ending in 4242', 'Visa ending in [card]', { card: 1 }],
  ['card ends with ••4242.', 'card ends with [card].', { card: 1 }],
  ['Card **** **** **** 1234 saved', 'Card [card] saved', { card: 1 }],
  ['PAN 4111 1111 1111 1111 on file', 'PAN [card] on file', { card: 1 }],
  ['PAN 4111-1111-1111-1111', 'PAN [card]', { card: 1 }],
  ['Amex 378282246310005', 'Amex [card]', { card: 1 }],
  ['Call +1 (555) 010-0199 now', 'Call [phone] now', { phone: 1 }],
  ['Call (555) 010-0123 or 555.010.0124', 'Call [phone] or [phone]', { phone: 2 }],
  ['Helpline +91 98765 43210', 'Helpline [phone]', { phone: 1 }],
  ['Ship to 742 Evergreen Terrace, Springfield', 'Ship to [address], Springfield', { address: 1 }],
  ['1600 Fictional Ave Suite 200', '[address]', { address: 1 }],
  ['Springfield, OR 97477', 'Springfield, [address]', { address: 1 }],
  ['London SW1A 1AA', 'London [address]', { address: 1 }],
  // Independent review H3/M1 (26 Nov): full PAN after a brand word, IBANs, more phone formats, +tag emails.
  ['Visa 4242 4242 4242 4242', 'Visa [card]', { card: 1 }],
  ['Mastercard 5555-5555-5555-4444 expires 12/29', 'Mastercard [card] expires 12/29', { card: 1 }],
  ['card number 4111111111111111 on file', 'card number [card] on file', { card: 1 }],
  ['Refunds go to DE89 3704 0044 0532 0130 00.', 'Refunds go to [iban].', { iban: 1 }],
  ['IBAN GB82WEST12345698765432', 'IBAN [iban]', { iban: 1 }],
  ['Write to jane+promo@example.co.uk', 'Write to [email]', { email: 1 }],
  ['Support +44 20 7946 0958', 'Support [phone]', { phone: 1 }],
  ['Tel: (020) 7946 0958', 'Tel: [phone]', { phone: 1 }],
  ['Mobile 07700 900123', 'Mobile [phone]', { phone: 1 }],
];
for (const [input, expected, counts] of cases) {
  test(`redacts: ${input}`, () => {
    const r = redact(input);
    expect(r.text).toBe(expected);
    for (const [k, v] of Object.entries(counts)) expect(r.counts[k as keyof typeof r.counts]).toBe(v);
  });
}

const keep = [
  '$9.99/month after your 7-day free trial',
  'Total due today: $1,299.00',
  'Cancel before 3 Dec 2026 12:00 UTC to avoid being charged.',
  'Renews on 2026-12-03 at 12:00 for $119.88',
  'Order total 30.11.2026 — 12 months minimum term',
  '€24,99 per month, 100 GB storage, 2 TB transfer',
  'Plan ID 12345678 (8 digits)',
  'Call us during business hours',
  '7 Day Trial',
  'Visa ending soon: offer valid for 12 months',
  'Contact us within 30 days for a refund',
  'Plan US 2026 edition',
];
for (const k of keep) test(`does not redact: ${k}`, () => {
  const r = redact(k);
  expect(r.text).toBe(k);
  expect(r.counts).toEqual({ email: 0, card: 0, phone: 0, address: 0, iban: 0 });
});
