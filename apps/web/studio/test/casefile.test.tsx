/**
 * F37 Case File (synthetic C3) in jsdom. Every model reply here comes from the TEST-ONLY fake
 * generator (fake-generator.ts) and the UI labels it "Test generator (not a real model)".
 * No real C3 call is made anywhere in this suite (real C3: NOT RUN, G0c owner-blocked).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { C3_REVIEW_CASE_FILE, checkC3Payload, c3CanonicalJson, type C3Payload } from '@sd/ai-cloud';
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

const NEUTRAL = {
  draftText: [
    'Hello,', '',
    'I am writing about my annual membership with Fictional Fitness Plus, purchased on 20 Nov 2026 (UTC).', '',
    'I noticed a charge of $119.88 on 27 Nov 2026 (UTC). It appears to match the renewal terms I saw at purchase.', '',
    'Could you please confirm that this charge relates to my annual membership?', '', 'Thank you.',
  ].join('\n'),
  citedFactIds: ['f_purchase', 'f_charge_amount', 'f_charge_date'],
};
const withLine = (line: string) => ({ ...NEUTRAL, draftText: NEUTRAL.draftText.replace('Thank you.', `${line}\n\nThank you.`) });

async function approveAndSend(gen: Generator) {
  await act(async () => root.render(<CaseFile cloud={NOT_CONFIGURED} clock={clock} testGenerator={gen} />));
  await click(/Approve this payload/);
  await until(() => !button(/Send approved payload/).disabled);
  await click(/Send approved payload/);
  await until(() => /Draft (rejected|passed)|No usable output/.test(host.textContent ?? ''));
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
    const gen = capturing(NEUTRAL);
    await approveAndSend(gen);
    const shown = payloadText();
    expect(shown).toBe(c3CanonicalJson(RENEWAL));
    expect(gen.docs).toEqual([{ id: 'c3_syn_fitness_renewal', text: shown }]);
    const sent = JSON.parse(gen.docs[0]!.text) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['caseId', 'facts', 'kind', 'labels', 'schema', 'synthetic']);
    expect(sent.synthetic).toBe(true);
    for (const f of sent.facts as Record<string, unknown>[]) expect(Object.keys(f).sort()).toEqual(['id', 'role', 'text']);
    for (const l of sent.labels as Record<string, unknown>[]) expect(Object.keys(l).sort()).toEqual(['role', 'text']);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the payload schema refuses page free text, quotes and extra fields', () => {
    expect(checkC3Payload(RENEWAL).ok).toBe(true);
    const bad = (p: unknown) => { const r = checkC3Payload(p); expect(r.ok).toBe(false); return r.ok ? [] : r.reasons; };
    expect(bad({ ...RENEWAL, pageText: 'Unless cancelled, the membership renews automatically.' }).join()).toMatch(/unrecognized_keys/);
    const quote = { ...RENEWAL, facts: RENEWAL.facts.map((f) => (f.role === 'renewal_terms' ? { ...f, text: 'Unless cancelled, the membership renews automatically at $119.88 per year.' } : f)) };
    expect(bad(quote)).toContain('bad_format:renewal_terms');
    const extraFact = { ...RENEWAL, facts: [...RENEWAL.facts.slice(0, 1), { ...RENEWAL.facts[0]!, quote: 'x' }] };
    expect(bad(extraFact).join()).toMatch(/unrecognized_keys/);
    expect(bad({ ...RENEWAL, labels: [{ role: 'merchant', text: 'Visit www.example.test' }] }).length).toBeGreaterThan(0);
    expect(bad({ ...RENEWAL, synthetic: false }).length).toBeGreaterThan(0);
  });

  it('editing a fact invalidates the approval and disables Send until approved again', async () => {
    const gen = capturing({ ...NEUTRAL, draftText: NEUTRAL.draftText.replaceAll('$119.88', '$129.88') });
    await act(async () => root.render(<CaseFile cloud={NOT_CONFIGURED} clock={clock} testGenerator={gen} />));
    await click(/Approve this payload/);
    await until(() => !button(/Send approved payload/).disabled);
    await setInput('cf-fact-f_charge_amount', '$129.88');
    expect(button(/Send approved payload/).disabled).toBe(true);
    expect(host.textContent).toContain('The payload changed since approval. Approve it again before sending.');
    expect(payloadText()).toContain('$129.88');
    // Editing back to the approved value restores the same digest; a different value needs a new approval.
    await click(/Approve again/);
    await until(() => !button(/Send approved payload/).disabled);
    await click(/Send approved payload/);
    await until(() => gen.docs.length === 1);
    expect(gen.docs[0]!.text).toContain('$129.88');
    expect(gen.docs[0]!.text).not.toContain('$119.88"},{"id":"f_charge_date');
    // An invalid edit cannot be approved at all.
    await setInput('cf-fact-f_charge_date', 'next Tuesday');
    expect(host.textContent).toContain('bad_format:charge_date');
    expect(button(/Approve again/).disabled).toBe(true);
    expect(button(/Send approved payload/).disabled).toBe(true);
    expect(gen.docs).toHaveLength(1);
  });

  it('reviewCaseFile refuses a stale approval without calling the generator', async () => {
    const gen = capturing(NEUTRAL);
    const { approveDraft } = await import('../../../../packages/records/src/draft.js');
    const json = c3CanonicalJson(RENEWAL);
    const a = { ...(await approveDraft(json)), json };
    const edited = c3CanonicalJson({ ...RENEWAL, kind: 'discrepancy' } satisfies C3Payload);
    expect(await reviewCaseFile(gen, a, edited, clock)).toEqual({ refused: 'approval_not_current' });
    expect(await reviewCaseFile(gen, { ...a, json: edited }, edited, clock)).toEqual({ refused: 'approval_not_current' });
    expect(gen.docs).toHaveLength(0);
  });
});

describe('F37 Case File — every draft is grounded before display', () => {
  it('a disclosed renewal is described neutrally: accepted, labelled as a test generator, copy/export only', async () => {
    const gen = capturing(NEUTRAL);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await approveAndSend(gen);
    expect(host.textContent).toContain('Draft passed the grounding checks');
    expect(host.textContent).toContain(TEST_GENERATOR_LABEL);
    expect(host.querySelectorAll('.badge-cloud')).toHaveLength(0);
    const ta = host.querySelector<HTMLTextAreaElement>('#cf-draft');
    expect(ta?.readOnly).toBe(true);
    expect(ta?.value).toBe(NEUTRAL.draftText);
    expect(ta?.value).not.toMatch(/wrong|doesn't match|does not match|never|undisclosed|hidden/i);
    await click(/Copy text/);
    expect(writeText).toHaveBeenCalledWith(NEUTRAL.draftText);
    const a = host.querySelector('a[download]');
    expect(a?.getAttribute('download')).toBe(DRAFT_FILENAME);
    expect(a?.getAttribute('href')).toBe(`blob:${self.origin}/draft-1`);
    expect(host.querySelector('form, a[href^="http"], a[href^="mailto"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a false claim about a disclosed renewal is rejected', async () => {
    await approveAndSend(capturing(withLine('You never disclosed that this plan renews.')));
    expect(host.textContent).toContain('Draft rejected');
    expect(host.textContent).toContain('false_claim_on_disclosed_terms');
    expect(host.querySelector('textarea')).toBeNull();
  });

  it('an ungrounded date is rejected with a reason and not displayed', async () => {
    await approveAndSend(capturing(withLine('The next charge is due on 27 Dec 2026 (UTC).')));
    expect(host.textContent).toContain('Draft rejected');
    expect(host.textContent).toContain('ungrounded_date');
    expect(host.textContent).not.toContain('27 Dec 2026');
    expect(host.querySelector('textarea, a[download]')).toBeNull();
    // Date words without digits are caught too.
    expect(groundDraft(withLine('Please reply by next Friday.'), RENEWAL)).toMatchObject({ ok: false, reasons: expect.arrayContaining(['ungrounded_date']) });
  });

  it('an ungrounded amount is rejected with a reason', async () => {
    await approveAndSend(capturing(withLine('I was also charged a $5.00 fee.')));
    expect(host.textContent).toContain('Draft rejected');
    expect(host.textContent).toContain('ungrounded_amount');
    expect(host.textContent).not.toContain('$5.00');
    // A saved fact that the draft uses but does not cite cannot ground it either.
    const uncited = { ...NEUTRAL, citedFactIds: ['f_purchase', 'f_charge_date'] };
    const v = groundDraft(uncited, RENEWAL);
    expect(v.ok).toBe(false);
    expect(v.ok ? [] : v.reasons.join()).toMatch(/uncited_fact:f_charge_amount|ungrounded/);
  });

  it('a law or legal claim is rejected', async () => {
    await approveAndSend(capturing(withLine('Under consumer protection law you are required to refund me.')));
    expect(host.textContent).toContain('Draft rejected');
    expect(host.textContent).toContain('legal_claim');
    for (const line of ['I have the right to a full refund.', 'I will open a chargeback dispute.', 'This charge is unauthorized.']) {
      const v = groundDraft(withLine(line), RENEWAL);
      expect(v.ok, line).toBe(false);
    }
  });

  it('unknown cited ids and schema-invalid replies never display', async () => {
    expect(groundDraft({ ...NEUTRAL, citedFactIds: [...NEUTRAL.citedFactIds, 'f_made_up'] }, RENEWAL)).toMatchObject({ ok: false, reasons: expect.arrayContaining(['unknown_fact_id:f_made_up']) });
    await approveAndSend(capturing({ draftText: NEUTRAL.draftText, citedFactIds: NEUTRAL.citedFactIds, note: 'extra' }));
    expect(host.textContent).toContain('No usable output');
    expect(host.textContent).toContain('invalid_output');
    expect(host.querySelector('textarea')).toBeNull();
  });

  it('the discrepancy case may say the charge does not match, but never accuses', () => {
    const meal = SYNTHETIC_CASES[1]!.payload;
    const ok = {
      draftText: 'Hello,\n\nI noticed a charge of $34.99 on 16 Nov 2026 (UTC) for my introductory offer with Fictional Meal Box. It does not match the $29.99 I saved. Could you please explain what this charge is for?\n\nThank you.',
      citedFactIds: ['f_charge_amount', 'f_charge_date', 'f_saved_amount'],
    };
    expect(groundDraft(ok, meal)).toMatchObject({ ok: true });
    expect(groundDraft({ ...ok, draftText: ok.draftText.replace('Could you', 'You overcharged me. Could you') }, meal)).toMatchObject({ ok: false, reasons: expect.arrayContaining(['accusation']) });
  });
});
