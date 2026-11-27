/**
 * Test-only helpers for the store → panel pipeline measurement (store-pipeline.spec.ts).
 * Reads ONLY what the panel renders (the controller is not exposed to tests); nothing here touches
 * product code. All data is the fictional store's synthetic content.
 */
import type { Page } from '@playwright/test';

export type Figure = { label: string; value: string };
export type Observation = {
  key: string;
  scenario: string;
  mutation: string;
  storeUrl: string;
  storeClock: string;
  /** Text the store itself rendered for the trial/plan summary (to cross-check dates). */
  storeSummary: string;
  capture: string;
  provenance: string;
  crash: {
    present: boolean; pill: string; headline: string; cases: string[]; conflicts: string[]; possibleConflicts: string[];
    unknowns: string; latestText: string; latestAt: string | null; chips: string[]; breakpoint: string; expectations: string[];
  };
  total: { present: boolean; figures: Figure[]; horizon: string; unknowns: string; notice: string };
  exit: { present: boolean; pill: string; headline: string; plan: string; reasons: string[]; latestText: string; latestAt: string | null; candidates: string[] };
  /** F35 "Before you pay" card: numbered statements, cost line, unknowns line, stale/unavailable notice, evidence quotes count. */
  before: { present: boolean; statements: string[]; cost: string; unknowns: string; notice: string; quotes: number; hasForm: boolean };
  notStated: string[];
  plain: { topic: string; paraphrase: string; doubt: string }[];
  errors: string[];
  consoleErrors: string[];
  panelText: string;
};

/** Collects the rendered panel state. textContent is used so closed <details> are included. */
export async function collect(panel: Page): Promise<Omit<Observation, 'key' | 'scenario' | 'mutation' | 'storeUrl' | 'storeClock' | 'storeSummary' | 'consoleErrors'>> {
  return panel.evaluate(() => {
    const t = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const all = (root: ParentNode | null, sel: string): string[] => (root ? [...root.querySelectorAll(sel)].map((x) => t(x)) : []);
    const step1 = document.querySelector('.sd-flow > li:nth-child(1)');
    const captureEl = step1 ? [...step1.querySelectorAll('p')].find((p) => /^Read:|Couldn|Reading the visible|Nothing read yet/.test(t(p)) || p.closest('[role=status]')) : null;
    const crash = document.querySelector('.sd-crash');
    const latestOf = (root: Element | null): { text: string; at: string | null } => {
      const l = root?.querySelector(':scope > .sd-latest') ?? null;
      return { text: t(l), at: l?.querySelector('time')?.getAttribute('datetime') ?? null };
    };
    const subList = (root: Element | null, heading: RegExp): string[] => {
      if (!root) return [];
      const h = [...root.querySelectorAll('h4.sd-subhead')].find((x) => heading.test(t(x)));
      const ul = h?.nextElementSibling;
      // The line's own sentence only: F25's nested "See the wording" (details.sd-wording) is read separately.
      const lineText = (li: Element): string => { const c = li.cloneNode(true) as Element; for (const d of c.querySelectorAll('details.sd-wording')) d.remove(); return t(c); };
      return ul ? [...ul.querySelectorAll(':scope > li')].map(lineText) : [];
    };
    const total = document.querySelector('.sd-total');
    const exit = document.querySelector('.sd-exit');
    const before = document.querySelector('.sd-before');
    const cl = latestOf(crash);
    const el = latestOf(exit);
    const plainItems = [...document.querySelectorAll('.sd-plain__item')].map((li) => {
      const ps = [...li.querySelectorAll('p')].map((p) => t(p));
      return {
        topic: t(li.querySelector('h4')),
        paraphrase: ps.find((p) => p.startsWith('In plain words:')) ?? '',
        doubt: t(li.querySelector('p.sd-muted')),
      };
    });
    return {
      capture: t(captureEl),
      provenance: all(document, '.sd-provenance .sd-lane').join(' || '),
      crash: {
        present: crash !== null,
        pill: t(crash?.querySelector('.sd-card__head .sd-pill__word')),
        headline: t(crash?.querySelector('.sd-headline')),
        cases: all(crash, '.sd-scenario'),
        conflicts: subList(crash, /^What conflicts$/),
        possibleConflicts: subList(crash, /^May conflict/),
        unknowns: t(crash?.querySelector(':scope > .sd-unknowns')),
        latestText: cl.text, latestAt: cl.at,
        chips: all(crash, '.sd-chip'),
        breakpoint: t(crash?.querySelector('.sd-breakpoint')),
        expectations: all(crash, '.sd-expectation > .sd-expectation__line'), // the row's own line (its quotes sit in a details below)
      },
      total: {
        present: total !== null,
        figures: total ? [...total.querySelectorAll('.sd-figure')].map((f) => ({ label: t(f.querySelector('dt')), value: t(f.querySelector('dd')) })) : [],
        horizon: t(total?.querySelector(':scope > p.sd-muted')),
        unknowns: t(total?.querySelector('.sd-unknowns')),
        notice: t(total?.querySelector('.sd-notice')),
      },
      exit: {
        present: exit !== null,
        pill: t(exit?.querySelector('.sd-card__head .sd-pill__word')),
        headline: t(exit?.querySelector('.sd-headline')),
        plan: t(exit?.querySelector('.sd-plan')),
        reasons: exit ? [...exit.querySelectorAll('[aria-live] .sd-list > li')].map((x) => t(x)) : [],
        latestText: el.text, latestAt: el.at,
        candidates: exit ? [...exit.querySelectorAll('.sd-table tbody tr')].map((tr) => [...tr.children].map((c) => t(c)).join(' → ')) : [],
      },
      before: {
        present: before !== null,
        statements: all(before, '.sd-statements > li'),
        cost: t(before?.querySelector('.sd-cost')),
        unknowns: t(before?.querySelector('.sd-unknowns')),
        notice: t(before?.querySelector('[role=status]')),
        quotes: before ? before.querySelectorAll('details .sd-quotes > li').length : 0,
        hasForm: before?.querySelector('form') != null,
      },
      notStated: plainItems.filter((i) => i.doubt === 'Not stated on the page.').map((i) => i.topic),
      plain: plainItems,
      errors: [...all(document, '[role=alert]'), ...all(document, '.sd-notice--warning')],
      panelText: t(document.getElementById('root')),
    };
  });
}

/** "YYYY-MM-DDTHH:MM" for <input type=datetime-local> / the store's t= (without Z), UTC. */
export function utcMinute(ms: number): string { return new Date(ms).toISOString().slice(0, 16); }
/** Instant string as the engine renders it (second precision). */
export function instant(ms: number): string { return `${new Date(ms).toISOString().slice(0, 19)}Z`; }
export function addUtcMonths(ms: number, n: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
}
export const fig = (o: Observation, label: RegExp): string => o.total.figures.find((f) => label.test(f.label))?.value ?? '';

export function toMarkdown(rows: Observation[], meta: Record<string, string>): string {
  const esc = (s: string): string => s.replace(/\|/g, '\\|');
  const lines: string[] = ['# Store → panel pipeline (rules-only, real Chromium)', ''];
  for (const [k, v] of Object.entries(meta)) lines.push(`- **${k}**: ${v}`);
  lines.push('', '| case | capture | crash pill / headline | due now | minimum | projection | exit headline | exit latest | not stated | errors |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const o of rows) {
    lines.push(`| ${esc(o.key)} | ${esc(o.capture)} | ${esc(`${o.crash.pill} — ${o.crash.headline}`)} | ${esc(fig(o, /^Due now/))} | ${esc(fig(o, /^Minimum/))} | ${esc(o.total.figures[2] ? `${o.total.figures[2].label}: ${o.total.figures[2].value}` : '')} | ${esc(o.exit.headline)} | ${esc(o.exit.latestAt ?? o.exit.latestText)} | ${esc(o.notStated.join('; '))} | ${esc([...o.errors, ...o.consoleErrors].join('; '))} |`);
  }
  lines.push('', '## Details per case', '');
  for (const o of rows) {
    lines.push(`### ${o.key}`, '', `- store: \`${o.storeUrl}\``, `- store summary: ${o.storeSummary}`, `- provenance: ${o.provenance}`,
      `- crash cases: ${o.crash.cases.join(' / ') || '—'}`, `- conflicts: ${o.crash.conflicts.join(' / ') || '—'}`,
      `- may conflict: ${o.crash.possibleConflicts.join(' / ') || '—'}`, `- crash unknowns: ${o.crash.unknowns || '—'}`,
      `- crash latest: ${o.crash.latestText || '—'}`, `- expectations: ${o.crash.expectations.join(' / ') || '—'}`,
      `- breakpoint: ${o.crash.breakpoint || '—'}`, `- chips: ${o.crash.chips.join(' / ') || '—'}`,
      `- total: ${o.total.figures.map((f) => `${f.label}=${f.value}`).join('; ')}; ${o.total.horizon}; ${o.total.unknowns || 'no unknowns'}`,
      `- exit: [${o.exit.pill}] ${o.exit.headline} ${o.exit.plan} ${o.exit.reasons.join(' / ')} | latest: ${o.exit.latestText || '—'}`,
      `- exit candidates: ${o.exit.candidates.join(' / ') || '—'}`,
      `- plain-language: ${o.plain.map((p) => `${p.topic}: ${p.paraphrase || p.doubt}`).join(' / ')}`, '');
  }
  return lines.join('\n');
}
