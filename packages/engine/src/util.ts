/** Deterministic helpers: code-unit string order (never locale), canonical refs, gap keys. */
import type { CoverageGap, EvidenceRef, Money, Plan } from '@sd/domain';
import { instantFromEpochSec, minorOf } from '@sd/domain';

export const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const cmpBig = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
export const uniqSorted = (xs: Iterable<string>): string[] => [...new Set(xs)].sort(cmpStr);
export const bigMin = (a: bigint, b: bigint): bigint => (a < b ? a : b);
export const bigMax = (a: bigint, b: bigint): bigint => (a > b ? a : b);
export const bigAbs = (a: bigint): bigint => (a < 0n ? -a : a);
/** Instant string for epoch seconds; the out-of-range sentinel (see caltime.ts) is only ever traced. */
export const at = (s: bigint): string => (s >= 1n << 52n ? 'beyond-representable-range' : instantFromEpochSec(s));

export function canonicalRefs(refs: readonly EvidenceRef[]): EvidenceRef[] {
  // Key over every EvidenceRef field (G1 review SEM-7): refs differing only in `end` are both kept,
  // exact duplicates collapse, and the order does not depend on input order.
  const off = (n: number | undefined): string => (n === undefined ? '-' : String(n).padStart(12, '0'));
  const key = (r: EvidenceRef): string => `${r.evidenceId}\u0000${off(r.start)}\u0000${off(r.end)}\u0000${r.quote}`;
  const seen = new Map<string, EvidenceRef>();
  for (const r of refs) seen.set(key(r), r);
  return [...seen.entries()].sort((a, b) => cmpStr(a[0], b[0])).map(([, r]) => r);
}

export function gapKey(g: CoverageGap): string {
  switch (g.kind) {
    case 'missing_field': case 'non_exhaustive': case 'conflict': return `${g.kind}:${g.field}`;
    case 'cap': return `cap:${g.factor}`;
    case 'options_incomplete': return 'options_incomplete';
    case 'unsupported': return `unsupported:${g.id}`;
  }
}

export function sortGaps(gs: Iterable<CoverageGap>): CoverageGap[] {
  const m = new Map<string, CoverageGap>();
  for (const g of gs) if (!m.has(gapKey(g))) m.set(gapKey(g), g);
  return [...m.entries()].sort((a, b) => cmpStr(a[0], b[0])).map(([, g]) => g);
}

export function planId(p: Plan): string {
  const adds = [...p.addOnIds].sort(cmpStr).join(',');
  return `${p.optionId}+[${adds}]@${p.purchaseAt}>${p.cancelRequestAt ?? 'never'}`;
}

export function normalizePlan(p: Plan): Plan {
  return { optionId: p.optionId, addOnIds: uniqSorted(p.addOnIds), purchaseAt: p.purchaseAt, cancelRequestAt: p.cancelRequestAt };
}

export function choicesKey(c: Readonly<Record<string, string>>): string {
  return Object.keys(c).sort(cmpStr).map((k) => `${k}=${c[k] ?? ''}`).join(';');
}

export function sortedChoices(c: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(c).sort(cmpStr)) out[k] = c[k] ?? '';
  return out;
}

export function cmpMoneyNullable(a: Money | null, b: Money | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (a.currency !== b.currency) return cmpStr(a.currency, b.currency);
  return cmpBig(minorOf(a), minorOf(b));
}
