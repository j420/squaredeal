/**
 * WP3 round 8 (integrator blocking review of a413157): template SLOTS take labels and add-on names only
 * from closed reviewed lists (absence-allowlist.ts PLAN_LABELS / ADDON_NAMES); the cancellation/fees
 * context is sticky and role-independent; text with an unknown controlId is checked as page-level text.
 * Real extension capture of the fictional store (wp3-round5-real.ts) and synthetic text only.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { isRestatement, type AcceptedValues } from '../src/compile.js';
import { CTX } from './fixtures.js';
import { realStoreCapture } from './wp3-round5-real.js';

async function keeps(c: CaptureResult): Promise<boolean> {
  const o = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, { ...CTX, now: c.capturedAt })).offer;
  return o.options.some((x) => x.minimumTermPeriods.kind === 'not_applicable' && x.exitFee.kind === 'not_applicable');
}
const real = () => realStoreCapture('stream-monthly-b');
const replaceAll = (c: CaptureResult, from: string, to: string): CaptureResult => {
  if (!c.snippets.some((s) => s.text.includes(from))) throw new Error(`no "${from}"`);
  return { ...c, snippets: c.snippets.map((s) => ({ ...s, text: s.text.split(from).join(to) })) };
};
const insertAt = (c: CaptureResult, order: number, role: CaptureResult['snippets'][number]['role'], text: string, controlId?: string): CaptureResult =>
  ({ ...c, snippets: [...c.snippets, { evidenceId: `ev_r8_${order}_${role}`, role, text, visibility: 'visible', order, ...(controlId ? { controlId } : {}) }] });
const minOrder = (c: CaptureResult) => Math.min(...c.snippets.map((s) => s.order));

describe('round 8 B1: page-supplied labels and add-on names are not open vocabulary', () => {
  it('control: the real stream-monthly-b capture keeps both absences', async () => expect(await keeps(real())).toBe(true));
  for (const label of ['Contract', 'Committed', 'Lockin', 'Noncancellable', 'Mindestlaufzeit', 'Kündigungsgebühr']) {
    // Renames the plan label wherever it names the plan (label, renewal "your Basic plan", price list,
    // summary), but not inside the reviewed product name "Fictional Stream Box Basic".
    it(`plan label "Basic" renamed "${label}" → not kept`, async () => {
      const c = real();
      const renamed = { ...c, snippets: c.snippets.map((s) => ({ ...s, text: s.text.replace(/(?<!Box )\bBasic\b/g, label) })) };
      expect(renamed.snippets.some((s) => s.text.includes(label))).toBe(true);
      expect(await keeps(renamed)).toBe(false);
    });
  }
  for (const name of ['Early exit fee', 'Minimum term', 'Cancellation charge', 'Foo']) {
    it(`add-on "Offline downloads" renamed "${name}" everywhere → not kept`, async () => expect(await keeps(replaceAll(real(), 'Offline downloads', name))).toBe(false));
  }
});

describe('round 8 B2: the cancellation / fees context is sticky and role-independent', () => {
  for (const role of ['other', 'terms', 'notice'] as const) {
    for (const title of ['Cancellation', 'Charges and fees']) {
      it(`"${title}" as role ${role} before the price lines → money templates refused → not kept`, async () => {
        const c = real();
        expect(await keeps(insertAt(c, minOrder(c) - 1, role, title))).toBe(false);
      });
    }
  }
  it('nested: "Cancellation" heading, then a "Terms" heading, then the prices → still refused → not kept', async () => {
    const c = real();
    const m = minOrder(c);
    expect(await keeps(insertAt(insertAt(c, m - 2, 'heading', 'Cancellation'), m - 1, 'heading', 'Terms'))).toBe(false);
  });
  it('control: an "Order summary" heading before the prices does not refuse them', async () => {
    const c = real();
    expect(await keeps(insertAt(c, minOrder(c) - 1, 'heading', 'Order summary'))).toBe(true);
  });
});

describe('round 8: text with an unknown controlId is checked as page-level text', () => {
  it('"Leaving before 12 months costs $15.00." with controlId ctl_ghost → not kept', async () => {
    expect(await keeps(insertAt(real(), 999, 'terms', 'Leaving before 12 months costs $15.00.', 'ctl_ghost'))).toBe(false);
  });
  it('control: an exact benign sentence with controlId ctl_ghost → still kept', async () => {
    expect(await keeps(insertAt(real(), 999, 'terms', 'All times are UTC.', 'ctl_ghost'))).toBe(true);
  });
});

describe('round 8: one negative per binding (each fails if that binding is removed)', () => {
  const acc: AcceptedValues = {
    plans: [{ label: 'Monthly', minor: '9900', unit: 'month' }, { label: 'Nonrefundable', minor: '9900', unit: 'month' }], processingHours: new Set(), dueNow: new Set(),
    addOnsAll: [{ label: 'Add Foo — $3.00/month', minor: '300' }, { label: 'Add Offline downloads — $1.99/month', minor: '199' }],
    addOns: [], trialDays: new Set([7]), instantsMin: new Set(), instantsDay: new Set(), labels: ['Monthly', 'Nonrefundable'],
  };
  it('M7 a single-word label that is not a reviewed plan label ("Nonrefundable") → refused; "Monthly" → accepted', () => {
    expect(isRestatement('Nonrefundable', acc)).toBe(false);
    expect(isRestatement('Monthly', acc)).toBe(true);
  });
  it('M8 an add-on label whose name is not reviewed ("Add Foo — $3.00/month") → refused; a reviewed name → accepted', () => {
    expect(isRestatement('Add Foo — $3.00/month', acc)).toBe(false);
    expect(isRestatement('Add Offline downloads — $1.99/month', acc)).toBe(true);
  });
  it('M9 "7-day free trial, then $99.00/month" with a wrong trial length or price → refused', () => {
    expect(isRestatement('7-day free trial, then $99.00/month', acc)).toBe(true);
    expect(isRestatement('14-day free trial, then $99.00/month', acc)).toBe(false);
    expect(isRestatement('7-day free trial, then $98.00/month', acc)).toBe(false);
  });
  it('M5 the add-on hint without an accepted recurring add-on → refused', () => {
    expect(isRestatement('Billed today and every month until removed.', acc)).toBe(false);
    expect(isRestatement('Billed today and every month until removed.', { ...acc, addOns: [{ label: 'Add Offline downloads — $1.99/month', minor: '199' }] })).toBe(true);
  });
  it('M11 "Order date: 31 Feb 2026" (no such day) → refused; a real day → accepted', () => {
    expect(isRestatement('Order date: 31 Feb 2026', acc)).toBe(false);
    expect(isRestatement('Order date: 28 Feb 2026', acc)).toBe(true);
  });
});

describe('integrator (review wlt46ksg1): text under a control that is not a scoped option is still checked', () => {
  const RIDER = 'Leaving before 12 months costs $15.00.';
  it('a radio whose label evidence is missing: its rider text → not kept', async () => {
    const c = real();
    const c2: CaptureResult = { ...c, controls: [...c.controls, { controlId: 'ctl_nx', kind: 'radio', labelEvidenceId: 'ev_zznonexistentaaaaaaa', state: 'unchecked', disabled: false, group: 'other' } as CaptureResult['controls'][number]] };
    expect(await keeps(c2)).toBe(true); // the extra radio alone changes nothing
    expect(await keeps(insertAt(c2, 999, 'terms', RIDER, 'ctl_nx'))).toBe(false);
  });
  it('a radio that repeats another radio\'s label: its rider text → not kept', async () => {
    const c = real();
    const basic = c.controls.find((x) => x.kind === 'radio')!;
    const c2: CaptureResult = { ...c, controls: [...c.controls, { ...basic, controlId: 'ctl_dup', state: 'unchecked' }] };
    expect(await keeps(insertAt(c2, 999, 'terms', RIDER, 'ctl_dup'))).toBe(false);
  });
  it('a select control\'s label snippet carrying the rider → not kept (independently of the select gap)', async () => {
    const c = real();
    const c2: CaptureResult = {
      ...insertAt(c, 500, 'other', RIDER),
      controls: [...c.controls, { controlId: 'ctl_sel2', kind: 'select', labelEvidenceId: 'ev_r8_500_other', state: 'x', disabled: false, group: null } as CaptureResult['controls'][number]],
    };
    expect(await keeps(c2)).toBe(false);
  });
});
