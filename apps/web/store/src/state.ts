/**
 * Page state and its URL-hash form: #s=<scenario>&t=<YYYY-MM-DDTHH:MMZ>&m=<mutation>.
 * The fragment never leaves the browser. Free-text edits are deliberately NOT put in the URL.
 */
import { currentClockMs, parseClock, toUrlValue } from './clock';
import { DEFAULT_SCENARIO_ID, isMutationId, scenarioById, type MutationId, type ScenarioDef } from './scenarios';

export interface FreeEdit { clauseId: string; text: string }
export interface StoreState {
  scenarioId: string;
  clockMs: number;
  mutationId: MutationId;
  planId: string;
  addOnChecked: boolean;
  freeEdit: FreeEdit | null;
  orderAttempted: boolean;
}

export const FREE_EDIT_MAX = 2000;

function def(id: string): ScenarioDef {
  const s = scenarioById(id) ?? scenarioById(DEFAULT_SCENARIO_ID);
  if (!s) throw new Error('scenario registry is empty');
  return s;
}

/** Fresh state for a scenario: default plan, default add-on state, no edits. */
export function initialState(scenarioId: string, clockMs: number, mutationId: MutationId): StoreState {
  const s = def(scenarioId);
  const m = s.mutations.includes(mutationId) ? mutationId : 'none';
  const page = s.build(m, s.defaultPlanId);
  return { scenarioId: s.id, clockMs, mutationId: m, planId: s.defaultPlanId, addOnChecked: page.addOn.defaultOn, freeEdit: null, orderAttempted: false };
}

export interface HashParse { scenarioId: string; clockMs: number; mutationId: MutationId; problems: string[] }

/** A link without a clock value starts at the current time (nowMs, rounded down to the minute). */
export function parseHash(hash: string, nowMs: number): HashParse {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const problems: string[] = [];
  let scenarioId = DEFAULT_SCENARIO_ID, clockMs = currentClockMs(nowMs), mutationId: MutationId = 'none';
  const s = params.get('s'), t = params.get('t'), m = params.get('m');
  if (s !== null) { if (scenarioById(s)) scenarioId = s; else problems.push('scenario'); }
  if (t !== null) { const ms = parseClock(t); if (ms !== null) clockMs = ms; else problems.push('clock'); }
  if (m !== null) {
    if (isMutationId(m) && def(scenarioId).mutations.includes(m)) mutationId = m; else problems.push('edit preset');
  }
  return { scenarioId, clockMs, mutationId, problems };
}

export function toHash(st: Pick<StoreState, 'scenarioId' | 'clockMs' | 'mutationId'>): string {
  const p = new URLSearchParams({ s: st.scenarioId, t: toUrlValue(st.clockMs), m: st.mutationId });
  return `#${p.toString()}`;
}

export type Action =
  | { type: 'scenario'; id: string }
  | { type: 'clock'; ms: number }
  | { type: 'mutation'; id: MutationId }
  | { type: 'plan'; id: string }
  | { type: 'addOn'; checked: boolean }
  | { type: 'freeEdit'; edit: FreeEdit | null }
  | { type: 'order' }
  | { type: 'reset'; nowMs: number }
  | { type: 'hash'; parsed: HashParse };

export function reducer(st: StoreState, a: Action): StoreState {
  switch (a.type) {
    case 'scenario': return a.id === st.scenarioId ? st : initialState(a.id, st.clockMs, 'none');
    case 'clock': return { ...st, clockMs: a.ms, orderAttempted: false };
    case 'mutation': return def(st.scenarioId).mutations.includes(a.id) ? { ...st, mutationId: a.id, orderAttempted: false } : st;
    case 'plan': return def(st.scenarioId).build(st.mutationId, a.id).plans.some((p) => p.id === a.id) ? { ...st, planId: a.id, orderAttempted: false } : st;
    case 'addOn': return { ...st, addOnChecked: a.checked, orderAttempted: false };
    case 'freeEdit': {
      if (a.edit && a.edit.text.length > FREE_EDIT_MAX) return st;
      return { ...st, freeEdit: a.edit, orderAttempted: false };
    }
    case 'order': return { ...st, orderAttempted: true };
    case 'reset': return initialState(st.scenarioId, currentClockMs(a.nowMs), 'none');
    case 'hash': {
      const p = a.parsed;
      if (p.scenarioId !== st.scenarioId) return initialState(p.scenarioId, p.clockMs, p.mutationId);
      if (p.clockMs === st.clockMs && p.mutationId === st.mutationId) return st;
      return { ...st, clockMs: p.clockMs, mutationId: p.mutationId, orderAttempted: false };
    }
  }
}
