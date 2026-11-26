/**
 * Deterministic PII redactor (ADR-006). Pure: no DOM, no I/O. Applied to every string the
 * content script emits (snippet text, control state, title, URL path) BEFORE hashing or sending.
 *
 * It errs toward over-redaction (an order number that looks like a card is redacted). It is a
 * heuristic second line of defence: the first line is never reading input values, editable
 * text or hidden nodes at all. Placeholders are typed so downstream code can tell what was there.
 */
export type RedactionCounts = { email: number; card: number; phone: number; address: number };
export type Redacted = { text: string; counts: RedactionCounts };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** "ending in 1234", "ends with ••4242", "card no. ****1234". Keeps the lead-in, replaces digits. */
const LAST4 = /\b((?:ending|ends)\s+(?:in|with)|(?:card|visa|mastercard|amex|account)\s+(?:no\.?|number|#)?)\s*[:#]?\s*(?:[*•·xX]+[\s-]?)*\d{4}\b/gi;
/** Masked PAN groups: "**** **** **** 1234", "xxxx-1234", "•••• 4242". */
const MASKED = /(?:[*•·xX]{2,}[\s-]?){1,4}\d{4}\b/g;
/** 13–19 digits with optional single space/hyphen separators (card-number-like). */
const CARDLIKE = /\b\d(?:[ -]?\d){12,18}\b/g;
const PHONE_INTL = /\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,5}){2,4}\b/g;
const PHONE_NANP = /(?:\(\d{3}\)\s?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;
const PHONE_5_5 = /\b\d{5}[\s-]\d{5}\b/g;
const PHONE_10 = /\b\d{10,12}\b/g;
const STREET = /\b\d{1,6}\s+(?:[A-Z][A-Za-z'-]*\.?\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl|Terrace|Parkway|Pkwy|Highway|Hwy|Square|Sq|Crescent|Close)\b\.?(?:,?\s*(?:Apt|Apartment|Suite|Ste|Unit|Flat|#)\.?\s*[A-Za-z0-9-]+)?/g;
const US_STATE_ZIP = /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/g;
const UK_POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s+\d[A-Z]{2}\b/g;

export function redact(input: string): Redacted {
  const counts: RedactionCounts = { email: 0, card: 0, phone: 0, address: 0 };
  let t = input;
  const sub = (re: RegExp, kind: keyof RedactionCounts, fn: (m: string, ...g: string[]) => string = () => `[${kind}]`) => {
    t = t.replace(re, (m: string, ...g: unknown[]) => { counts[kind] += 1; return fn(m, ...(g.filter((x): x is string => typeof x === 'string'))); });
  };
  sub(EMAIL, 'email');
  sub(LAST4, 'card', (_m, lead) => `${(lead ?? '').trimEnd()} [card]`);
  sub(MASKED, 'card');
  sub(CARDLIKE, 'card', (m) => {
    const digits = m.replace(/\D/g, '').length;
    if (digits < 13 || digits > 19) { counts.card -= 1; return m; }
    return '[card]';
  });
  sub(PHONE_INTL, 'phone');
  sub(PHONE_NANP, 'phone');
  sub(PHONE_5_5, 'phone');
  sub(PHONE_10, 'phone');
  sub(STREET, 'address');
  sub(US_STATE_ZIP, 'address');
  sub(UK_POSTCODE, 'address');
  return { text: t, counts };
}

export function addCounts(a: RedactionCounts, b: RedactionCounts): RedactionCounts {
  return { email: a.email + b.email, card: a.card + b.card, phone: a.phone + b.phone, address: a.address + b.address };
}
export const zeroCounts = (): RedactionCounts => ({ email: 0, card: 0, phone: 0, address: 0 });
