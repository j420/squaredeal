/**
 * Pack importer (F23). Order matters: size limit BEFORE decoding/parsing; prototype-polluting
 * keys rejected during parse; strict schema; digest recomputed; every quote and value
 * re-verified against the pack's own source documents; scope sanity. Trust comes ONLY from the
 * bundled manifest (provenance); an imported pack is 'imported-candidate' whatever it claims.
 */
import { MAX_PACK_BYTES, PolicyPackSchema, type Instant, type PackTrust, type PolicyPack } from '@sd/domain';
import type { BundledPackEntry } from './bundledPacks.js';
import { packDigest } from './build.js';
import { verifyPackContent } from './verify.js';

/**
 * F26: what is kept of a pack whose ONLY rejection reason is 'scope:stale' (every other check
 * passed): its identity and scope, so the panel can say which pack is out of date. It carries no
 * clause facts and no scenario candidates, so none of its tests can be applied (fail closed).
 */
export type ExpiredPackIdentity = {
  packId: string; version: string; trust: PackTrust; digest: string;
  scope: PolicyPack['scope'];
  provider: PolicyPack['createdWith']['provider'];
  tooling?: string;
};

export type ImportResult =
  | { ok: true; pack: PolicyPack; trust: PackTrust; digest: string }
  | { ok: false; reasons: string[]; expired?: ExpiredPackIdentity };

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** JSON.parse with a reviver that flags dangerous keys (they would be own props, but we refuse them outright). */
export function safeJsonParse(text: string): { ok: true; value: unknown } | { ok: false; reason: string } {
  let bad: string | null = null;
  try {
    const value: unknown = JSON.parse(text, function (this: unknown, key: string, v: unknown) {
      if (FORBIDDEN_KEYS.has(key)) bad = key;
      return v;
    });
    if (bad !== null) return { ok: false, reason: `forbidden_key:${String(bad)}` };
    return { ok: true, value };
  } catch {
    return { ok: false, reason: 'json_parse' };
  }
}

/**
 * `source: 'bundled'` only for bytes compiled into the build by the caller (never for user files):
 * an unlisted bundled pack is then 'bundled-unreviewed' (still a candidate) instead of 'imported-candidate'.
 */
export type ImportOptions = { now: Instant; source?: 'bundled' | 'import' };

export async function importPack(bytes: Uint8Array, bundledManifest: readonly BundledPackEntry[], opts: ImportOptions): Promise<ImportResult> {
  // Realm-independent check (instanceof fails for bytes created in another realm, e.g. a worker or jsdom).
  if (!ArrayBuffer.isView(bytes) || Object.prototype.toString.call(bytes) !== '[object Uint8Array]') return { ok: false, reasons: ['not_bytes'] };
  if (bytes.byteLength > MAX_PACK_BYTES) return { ok: false, reasons: ['oversize'] };
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes); } catch { return { ok: false, reasons: ['invalid_utf8'] }; }
  const parsed = safeJsonParse(text);
  if (!parsed.ok) return { ok: false, reasons: [parsed.reason] };
  const raw = parsed.value as { schemaVersion?: unknown } | null;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reasons: ['not_an_object'] };
  if (raw.schemaVersion !== 1) return { ok: false, reasons: ['unknown_schema_version'] };
  const s = PolicyPackSchema.safeParse(raw);
  if (!s.success) return { ok: false, reasons: s.error.issues.slice(0, 10).map((i) => `schema:${i.path.join('.')}`) };
  const pack = s.data;
  let digest: string;
  let issues: string[];
  try {
    digest = await packDigest(pack);
    if (digest !== pack.digest) return { ok: false, reasons: ['digest_mismatch'] };
    issues = await verifyPackContent(pack, opts.now);
  } catch {
    // e.g. lone surrogates or -0, which have no canonical form we implement: fail closed.
    return { ok: false, reasons: ['non_canonical_value'] };
  }
  const reviewed = bundledManifest.some((m) => m.digest === digest && m.packId === pack.packId && m.version === pack.version);
  const trust: PackTrust = reviewed ? 'bundled-reviewed' : opts.source === 'bundled' ? 'bundled-unreviewed' : 'imported-candidate';
  if (issues.length === 1 && issues[0] === 'scope:stale') {
    const cw = pack.createdWith;
    return {
      ok: false, reasons: issues,
      expired: { packId: pack.packId, version: pack.version, trust, digest, scope: pack.scope, provider: cw.provider, ...(cw.provider === 'developer-authored' ? { tooling: cw.tooling } : {}) },
    };
  }
  if (issues.length > 0) return { ok: false, reasons: issues };
  return { ok: true, pack, trust, digest };
}

/**
 * Result of a USER import (a file the user picked). Trust is ALWAYS 'imported-candidate': the
 * reviewed manifest is not consulted, so not even a byte-identical copy of a reviewed pack becomes
 * 'bundled-reviewed' through a file pick (provenance, ADR-0007). `ignoredReviewState` echoes a
 * self-declared reviewState other than 'candidate' (e.g. a forged 'reviewed'), which is ignored.
 */
export type CandidateImportResult =
  | { ok: true; pack: PolicyPack; trust: 'imported-candidate'; digest: string; bytes: number; ignoredReviewState: Exclude<PolicyPack['reviewState'], 'candidate'> | null }
  | { ok: false; reasons: string[] };

/**
 * F21/F23 user import: the same checks as importPack (size limit before decoding, UTF-8, safe
 * parse, schemaVersion, strict schema, recomputed JCS digest, every quote/value re-derived from the
 * pack's own source text, scope incl. validTo) — and an expired pack is simply rejected. Pure: no
 * network, no storage, no clock other than `now`.
 */
export async function importCandidatePack(bytes: Uint8Array, opts: { now: Instant }): Promise<CandidateImportResult> {
  const r = await importPack(bytes, [], { now: opts.now, source: 'import' });
  if (!r.ok) return { ok: false, reasons: r.reasons };
  // Defence in depth: with an empty manifest and source 'import' the importer can only say candidate.
  if (r.trust !== 'imported-candidate') return { ok: false, reasons: ['trust_not_candidate'] };
  const rs = r.pack.reviewState;
  return { ok: true, pack: r.pack, trust: 'imported-candidate', digest: r.digest, bytes: bytes.byteLength, ignoredReviewState: rs === 'candidate' ? null : rs };
}
