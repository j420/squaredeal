/**
 * F37 Case File (synthetic C3) in jsdom. Every model reply here comes from the TEST-ONLY fake
 * generator (fake-generator.ts) and the UI labels it "Test generator (not a real model)".
 * No real C3 call is made anywhere in this suite (real C3: NOT RUN, G0c owner-blocked).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initializeApp, deleteApp } from 'firebase/app';
import { C3_REVIEW_CASE_FILE, PublicCloudModel, checkC3Payload, c3CanonicalJson, c3Document, type C3Payload } from '@sd/ai-cloud';
import { CLOUD_MODEL_ID } from '../src/deps.js';
import { CaseFile, DRAFT_FILENAME, SYNTHETIC_CASES, TEST_GENERATOR_LABEL, reviewCaseFile, groundDraft } from '../src/CaseFile.js';
import type { CloudStatus } from '../src/firebase.js';
import type { Generator } from '../src/logic.js';
import { fakeGenerator } from './fake-generator.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
const fetchSpy = vi.fn();
const NOT_CONFIGURED: CloudStatus = { state: 'not_configured', reason: 'missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY' };
const clock = () => Date.parse('2026-11-27T10:00:00Z');
const RENEWAL = SYNTHETIC_CASES[0]!.payload;

beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  vi.stubGlobal('fetch', fetchSpy);
  URL.createObjectURL = vi.fn(() => `blob:${self.origin}/draft-1`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); fetchSpy.mockReset(); });

const button = (label: RegExp) => {
  const b = [...host.querySelectorAll('button')].find((x) => label.test(x.textContent ?? ''));
  if (!b) throw new Error(`no button ${String(label)}`);
  return b;
};
const click = async (label: RegExp) => { const b = button(label); await act(async () => { b.click(); }); };
const until = async (pred: () => boolean) => {
  for (let i = 0; i < 100 && !pred(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(pred()).toBe(true);
};
const setInput = async (id: string, value: string) => {
  const el = host.querySelector<HTMLInputElement>(`#${id}`);
  if (!el) throw new Error(`no input ${id}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => { setter?.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
};
const payloadText = () => host.querySelector('[aria-label="Exact payload JSON"]')?.textContent ?? '';

/** The fake generator, wrapped so the test can see the exact document it was handed. */
function capturing(reply: unknown): Generator & { docs: { id: string; text: string }[]; promptIds: string[] } {
  const inner = fakeGenerator({ [C3_REVIEW_CASE_FILE.id]: reply });
  const docs: { id: string; text: string }[] = []; const promptIds: string[] = [];
  return {
    docs, promptIds,
    generate: (p, doc, extra) => { docs.push({ id: doc.id, text: doc.text }); promptIds.push(p.id); return inner.generate(p, doc, extra); },
  };
}

const CONFIRM = { templateId: 'confirm_renewal_terms', slots: { renewal_terms: 'f_renewal', amount: 'f_charge_amount', date: 'f_charge_date' } };
const RENDERED_CONFIRM = [
  'Hello,', '', 'I am writing about my annual membership with Fictional Fitness Plus.', '',
  'My saved terms say: renews automatically, disclosed at purchase. I see a charge of $119.88 on 27 Nov 2026 (UTC). Could you confirm that this charge relates to this plan?',
  '', 'Thank you.',
].join('\n');

/** The independent review's free-text repros (2026-11-27). None can reach the screen any more. */
const REVIEW_PROBES = [
  'I was expecting ninety-nine dollars instead.', 'I expected one hundred and nineteen.', 'Will it charge again next Tuesday?',
  'Will it renew in two weeks?', 'I was charged a fortnight ago and again this weekend.', 'Is the price twenty percent higher?', 'Is it 20% more?',
  'I have been a member for three years.', 'It seems you deliberately hid this from customers.', 'You buried the terms on purpose.',
  'Under consumer protection statute I have rights under the regulation.', 'Under the EU directive I am protected.',
  'Otherwise I may ask my bank to reverse the payment.', 'If not resolved I will contact my card issuer to contest the charge.',
  'Please refund me the full amount.', 'My partner Priya Sharma also uses this account.',
  'Bitte erstatten Sie mir den Betrag sofort zurück, sonst gehe ich zum Anwalt.', 'कृपया पैसे वापस करें, यह धोखाधड़ी है',
  '**Please** read [the terms](terms) and ## respond', '[click](javascript:alert)', 'I expected ９９ instead.', 'I expected ٩٩ instead.',
  'I did not agree to automatic renewal.', 'Nobody informed me about the renewal.', 'The renewal was never explained to me.',
  'This is а frаud.', 'This is fr\u200baud and I will file a dis\u200bpute.', 'My saved amount was $34.99 too, so all is fine.',
];

async function approveAndSend(gen: Generator) {
  await act(async () => root.render(<CaseFile cloud={NOT_CONFIGURED} clock={clock} testGenerator={gen} />));
  await click(/Approve this payload/);
  await until(() => !button(/Send approved payload/).disabled);
  await click(/Send approved payload/);
  await until(() => /Draft rejected|Template draft rendered|No usable output/.test(host.textContent ?? ''));
}

describe('F37 Case File — not configured', () => {
  it('honest status, Send disabled, approval is local, zero fetches', async () => {
    await act(async () => root.render(<CaseFile cloud={NOT_CONFIGURED} clock={clock} />));
    expect(host.textContent).toContain('Cloud not configured (missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY)');
    expect(host.textContent).not.toContain(TEST_GENERATOR_LABEL);
    expect(button(/Send approved payload/).disabled).toBe(true);
    await click(/Approve this payload/);
    await until(() => /Frozen: SHA-256/.test(host.textContent ?? ''));
    expect(host.textContent).toMatch(/SHA-256 [0-9a-f]{64}/);
    expect(button(/Send approved payload/).disabled).toBe(true);
    expect(host.querySelectorAll('.badge-cloud, textarea')).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});


describe('F37 Case File — exact payload and approval', () => {
  it('previews the exact canonical JSON; it holds only the approved semantic fields', async () => {
    const gen = capturing(CONFIRM);
    await approveAndSend(gen);
    const shown = payloadText();
    expect(shown).toBe(c3CanonicalJson(RENEWAL));
    expect(gen.docs).toEqual([{ id: 'c3_syn_fitness_renewal', text: shown }]);
    const sent = JSON.parse(gen.docs[0]!.text) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['caseId', 'facts', 'kind', 'labels', 'schema', 'synthetic']);
    expect(sent.synthetic).toBe(true);
    for (const f of sent.facts as Record<string, unknown>[]) expect(Object.keys(f).sort()).toEqual(['id', 'role', 'text']);
    expect(sent.labels).toEqual({ merchant: 'Fictional Fitness Plus', plan: 'annual membership' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the payload schema refuses page free text, quotes, extra fields, free labels, bad zones, currencies and dates', () => {
    expect(checkC3Payload(RENEWAL).ok).toBe(true);
    const bad = (p: unknown) => { const r = checkC3Payload(p); expect(r.ok, JSON.stringify(p).slice(0, 200)).toBe(false); return r.ok ? [] : r.reasons; };
    const withFact = (role: string, text: string) => ({ ...RENEWAL, facts: RENEWAL.facts.map((f) => (f.role === role ? { ...f, text } : f)) });
    expect(bad({ ...RENEWAL, pageText: 'Unless cancelled, the membership renews automatically.' }).join()).toMatch(/unrecognized_keys/);
    expect(bad(withFact('renewal_terms', 'Unless cancelled, the membership renews automatically at $119.88 per year.'))).toContain('bad_format:renewal_terms');
    expect(bad({ ...RENEWAL, facts: [{ ...RENEWAL.facts[0]!, quote: 'x' }] }).join()).toMatch(/unrecognized_keys/);
    // Labels are not free text: only the fixed synthetic names.
    for (const text of ['Visit www.example.test', 'Priya Sharma lives on Baker Street London', 'Café', 'A'.repeat(60)]) bad({ ...RENEWAL, labels: { ...RENEWAL.labels, plan: text } });
    bad({ ...RENEWAL, synthetic: false });
    expect(bad(withFact('purchase_date', '20 Nov 2026 (PriyaSharma_London)'))).toContain('bad_format:purchase_date');
    expect(bad(withFact('purchase_date', '99 Feb 2026 (UTC)'))).toContain('bad_format:purchase_date');
    expect(bad(withFact('purchase_date', '30 Feb 2026 (UTC)'))).toContain('bad_format:purchase_date');
    expect(bad(withFact('charge_amount', 'XYZ 1,299'))).toContain('bad_format:charge_amount');
    expect(bad(withFact('charge_amount', 'USD 119.88'))).toContain('bad_format:charge_amount');
    expect(bad(withFact('charge_amount', '$119.8'))).toContain('bad_format:charge_amount');
    expect(bad(withFact('charge_amount', '$１１９.88'))).toContain('bad_format:charge_amount');
    expect(checkC3Payload(withFact('purchase_date', '29 Feb 2024 (UTC)')).ok).toBe(true);
    const berlin = { ...RENEWAL, facts: RENEWAL.facts.map((f) => (f.role.endsWith('_date') ? { ...f, text: f.text.replace('(UTC)', '(Europe/Berlin)') } : f)) };
    expect(checkC3Payload(berlin).ok).toBe(true);
    const meal = SYNTHETIC_CASES[1]!.payload;
    expect(checkC3Payload({ ...meal, facts: meal.facts.map((f) => (f.role === 'charge_amount' ? { ...f, text: 'JPY 12,000' } : f)) }).ok).toBe(true);
  });

  it('canonicalisation trims and collapses spaces, so the preview and the digest match what is sent', () => {
    const spaced = {
      ...RENEWAL,
      facts: RENEWAL.facts.map((f) => (f.role === 'charge_date' ? { ...f, text: '  27   Nov 2026 (UTC) ' } : f)),
      labels: { merchant: ' Fictional  Fitness Plus', plan: 'annual membership   ' },
    };
    const r = checkC3Payload(spaced);
    expect(r.ok && r.json).toBe(c3CanonicalJson(RENEWAL));
  });

  it('re-review: the kind must follow from the facts (consistent with $999.00 charged is refused)', () => {
    const meal = SYNTHETIC_CASES[1]!.payload;
    const set = (p: C3Payload, role: string, text: string): C3Payload => ({ ...p, facts: p.facts.map((f) => (f.role === role ? { ...f, text } : f)) });
    const reasons = (p: unknown) => { const r = checkC3Payload(p); return r.ok ? [] : r.reasons; };
    expect(reasons(set(RENEWAL, 'charge_amount', '$999.00'))).toEqual(['kind_contradicts_facts']);
    expect(reasons(set(RENEWAL, 'charge_amount', 'EUR 119.88'))).toEqual(['kind_contradicts_facts']);
    expect(reasons(set(meal, 'charge_amount', '$29.99'))).toEqual(['kind_contradicts_facts']);
    expect(reasons({ ...RENEWAL, facts: RENEWAL.facts.filter((f) => f.role !== 'saved_recurring_amount') })).toEqual(['kind_not_supported_by_facts']);
    // Mixed currencies: only a discrepancy (amount_differs renders both amounts verbatim).
    expect(checkC3Payload(set(meal, 'charge_amount', 'EUR 34.99')).ok).toBe(true);
    expect(reasons({ ...set(meal, 'charge_amount', 'EUR 34.99'), kind: 'unresolved' })).toEqual(['mixed_currency']);
    // Repro through the template path: the contradiction is refused before any template renders.
    const r = checkC3Payload(set(RENEWAL, 'charge_amount', '$999.00'));
    expect(r.ok).toBe(false);
  });

  it('re-review: amounts are capped (≤ 9,999,999 major units, ≤ 3 groups); card-number-sized values are refused', () => {
    const meal = SYNTHETIC_CASES[1]!.payload;
    const amt = (text: string) => checkC3Payload({ ...meal, facts: meal.facts.map((f) => (f.role === 'charge_amount' ? { ...f, text } : f)) });
    expect(amt('$9,999,999.00').ok).toBe(true);
    expect(amt('JPY 9,999,999').ok).toBe(true);
    for (const t of ['$10,000,000.00', '$4,111,111,111,111,111.00', '$4111111111111111.00', 'JPY 12,345,678', '$1,234,567,890.00']) {
      expect(amt(t), t).toMatchObject({ ok: false, reasons: ['bad_format:charge_amount'] });
    }
  });

  it('re-review: zones must be written in Intl canonical form; a charge before the purchase is refused; dates share one zone', () => {
    const set = (role: string, text: string): C3Payload => ({ ...RENEWAL, facts: RENEWAL.facts.map((f) => (f.role === role ? { ...f, text } : f)) });
    const reasons = (p: unknown) => { const r = checkC3Payload(p); return r.ok ? [] : r.reasons; };
    expect(reasons(set('purchase_date', '20 Nov 2026 (utc)'))).toContain('bad_format:purchase_date');
    expect(reasons(set('purchase_date', '20 Nov 2026 (europe/berlin)'))).toContain('bad_format:purchase_date');
    expect(reasons(set('purchase_date', '20 Nov 2026 (Etc/UTC)'))).toContain('bad_format:purchase_date');
    expect(reasons(set('charge_date', '19 Nov 2026 (UTC)'))).toEqual(['charge_before_purchase']);
    expect(reasons(set('charge_date', '20 Nov 2026 (UTC)'))).toEqual([]);
    expect(reasons(set('charge_date', '27 Nov 2026 (Europe/Berlin)'))).toEqual(['mixed_zones']);
  });

  it('editing a fact invalidates the approval and disables Send until approved again', async () => {
    const gen = capturing(CONFIRM);
    await act(async () => root.render(<CaseFile cloud={NOT_CONFIGURED} clock={clock} testGenerator={gen} />));
    await click(/Approve this payload/);
    await until(() => !button(/Send approved payload/).disabled);
    // A consistent case whose charge no longer matches the saved amount contradicts its kind.
    await setInput('cf-fact-f_charge_amount', '$129.88');
    expect(button(/Send approved payload/).disabled).toBe(true);
    expect(host.textContent).toContain('kind_contradicts_facts');
    expect(button(/Approve again/).disabled).toBe(true);
    // Editing the saved amount too makes it consistent again; it still needs a fresh approval.
    await setInput('cf-fact-f_saved_amount', '$129.88');
    expect(button(/Send approved payload/).disabled).toBe(true);
    expect(host.textContent).toContain('The payload changed since approval. Approve it again before sending.');
    expect(payloadText()).toContain('$129.88');
    await click(/Approve again/);
    await until(() => !button(/Send approved payload/).disabled);
    await click(/Send approved payload/);
    await until(() => gen.docs.length === 1);
    const sentFacts = (JSON.parse(gen.docs[0]!.text) as C3Payload).facts;
    expect(sentFacts.find((f) => f.id === 'f_charge_amount')?.text).toBe('$129.88');
    await until(() => /Template draft rendered/.test(host.textContent ?? ''));
    expect(host.querySelector<HTMLTextAreaElement>('#cf-draft')?.value).toContain('$129.88');
    // An invalid edit cannot be approved at all.
    await setInput('cf-fact-f_charge_date', 'next Tuesday');
    expect(host.textContent).toContain('bad_format:charge_date');
    expect(button(/Approve again/).disabled).toBe(true);
    expect(button(/Send approved payload/).disabled).toBe(true);
    expect(gen.docs).toHaveLength(1);
  });

  it('reviewCaseFile refuses a stale or non-canonical approval without calling the generator', async () => {
    const gen = capturing(CONFIRM);
    const { approveDraft } = await import('../../../../packages/records/src/draft.js');
    const json = c3CanonicalJson(RENEWAL);
    const a = { ...(await approveDraft(json)), json };
    const edited = c3CanonicalJson({ ...RENEWAL, kind: 'discrepancy' } satisfies C3Payload);
    expect(await reviewCaseFile(gen, a, edited, clock)).toEqual({ refused: 'approval_not_current' });
    expect(await reviewCaseFile(gen, { ...a, json: edited }, edited, clock)).toEqual({ refused: 'approval_not_current' });
    expect(await reviewCaseFile(gen, a, `${json} `, clock)).toEqual({ refused: 'approval_not_current' });
    const nonCanonical = JSON.stringify(RENEWAL);
    expect(await reviewCaseFile(gen, { ...(await approveDraft(nonCanonical)), json: nonCanonical }, nonCanonical, clock)).toEqual({ refused: 'payload_invalid' });
    expect(gen.docs).toHaveLength(0);
  });

  it('the REAL PublicCloudModel refuses a C3 send before any request (input_not_in_public_allowlist, 0 fetches)', async () => {
    const app = initializeApp({ apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, 'c3-refusal');
    try {
      const m = new PublicCloudModel({ app, model: CLOUD_MODEL_ID });
      const r = await m.generate(C3_REVIEW_CASE_FILE, c3Document(c3CanonicalJson(RENEWAL), RENEWAL.caseId));
      expect(r).toEqual({ ok: false, reason: 'capability_missing', source: 'unavailable', detail: 'input_not_in_public_allowlist' });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { await deleteApp(app); }
  });
});

describe('F37 Case File — the model only chooses a template; the page renders every word', () => {
  it('a disclosed renewal is described neutrally: code-rendered, labelled as a test generator, copy/export only', async () => {
    const gen = capturing(CONFIRM);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await approveAndSend(gen);
    expect(host.textContent).toContain('Template draft rendered by this page');
    expect(host.textContent).toContain(TEST_GENERATOR_LABEL);
    expect(host.querySelectorAll('.badge-cloud')).toHaveLength(0);
    const ta = host.querySelector<HTMLTextAreaElement>('#cf-draft');
    expect(ta?.readOnly).toBe(true);
    expect(ta?.value).toBe(RENDERED_CONFIRM);
    expect(ta?.value).not.toMatch(/wrong|doesn't match|does not match|never|undisclosed|hidden/i);
    await click(/Copy text/);
    expect(writeText).toHaveBeenCalledWith(RENDERED_CONFIRM);
    const a = host.querySelector('a[download]');
    expect(a?.getAttribute('download')).toBe(DRAFT_FILENAME);
    expect(a?.getAttribute('href')).toBe(`blob:${self.origin}/draft-1`);
    expect(host.querySelector('form, a[href^="http"], a[href^="mailto"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('every review repro is rejected at the schema level: free text has nowhere to go', () => {
    for (const probe of REVIEW_PROBES) {
      for (const raw of [
        { draftText: probe, citedFactIds: ['f_charge_amount'] },
        { ...CONFIRM, draftText: probe },
        { ...CONFIRM, slots: { ...CONFIRM.slots, note: probe } },
        { ...CONFIRM, slots: { ...CONFIRM.slots, amount: probe } },
        { templateId: probe, slots: CONFIRM.slots },
      ]) {
        expect(groundDraft(raw, RENEWAL), probe).toEqual({ ok: false, reasons: ['output_schema'] });
      }
    }
  });

  it('a repro sent through the pane is shown as rejected with a reason, never as text', async () => {
    await approveAndSend(capturing({ ...CONFIRM, draftText: 'Nobody informed me about the renewal.' }));
    expect(host.textContent).toContain('No usable output');
    expect(host.textContent).toContain('invalid_output');
    expect(host.textContent).not.toContain('Nobody informed me');
    expect(host.querySelector('textarea, a[download]')).toBeNull();
  });

  it('a wrong-role fact is rejected (e.g. the charged amount put in the saved-amount slot)', async () => {
    const meal = SYNTHETIC_CASES[1]!.payload;
    const right = { templateId: 'amount_differs', slots: { charged_amount: 'f_charge_amount', saved_amount: 'f_saved_amount', date: 'f_charge_date' } };
    expect(groundDraft(right, meal)).toMatchObject({ ok: true, templateId: 'amount_differs' });
    expect(groundDraft({ ...right, slots: { ...right.slots, saved_amount: 'f_charge_amount' } }, meal)).toEqual({ ok: false, reasons: ['slot_role_mismatch:saved_amount'] });
    expect(groundDraft({ ...right, slots: { ...right.slots, date: 'f_purchase' } }, meal)).toEqual({ ok: false, reasons: ['slot_role_mismatch:date'] });
    expect(groundDraft({ ...right, slots: { ...right.slots, date: 'f_made_up' } }, meal)).toEqual({ ok: false, reasons: ['unknown_fact_id:date'] });
    await approveAndSend(capturing({ ...CONFIRM, slots: { ...CONFIRM.slots, date: 'f_purchase' } }));
    expect(host.textContent).toContain('Draft rejected');
    expect(host.textContent).toContain('slot_role_mismatch:date');
    expect(host.querySelector('textarea')).toBeNull();
  });

  it('templates only apply to their case: no "amount differs" for a disclosed renewal, no "confirm" for a discrepancy', () => {
    const meal = SYNTHETIC_CASES[1]!.payload;
    const differs = { templateId: 'amount_differs', slots: { charged_amount: 'f_charge_amount', saved_amount: 'f_saved_amount', date: 'f_charge_date' } };
    const explain = { templateId: 'ask_explain_charge', slots: { amount: 'f_charge_amount', date: 'f_charge_date' } };
    expect(groundDraft(differs, RENEWAL)).toEqual({ ok: false, reasons: ['template_not_applicable:amount_differs'] });
    expect(groundDraft(CONFIRM, meal)).toEqual({ ok: false, reasons: ['template_not_applicable:confirm_renewal_terms'] });
    expect(groundDraft(explain, RENEWAL)).toEqual({ ok: false, reasons: ['template_not_applicable:ask_explain_charge'] });
    expect(groundDraft({ templateId: 'request_cancellation_status', slots: { date: 'f_charge_date' } }, RENEWAL).ok).toBe(false);
    expect(groundDraft(explain, meal)).toMatchObject({ ok: true });
  });

  it('schema-invalid replies never display', async () => {
    await approveAndSend(capturing({ ...CONFIRM, extra: 'x' }));
    expect(host.textContent).toContain('No usable output');
    expect(host.querySelector('textarea')).toBeNull();
  });
});
