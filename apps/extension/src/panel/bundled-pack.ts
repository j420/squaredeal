/**
 * F01/F23: the ONE policy pack bundled in the extension build (static JSON, no network). It is
 * re-validated at panel load with the shared importer (size, strict schema, JCS digest, every
 * quote/value re-derived from the pack's own public text, scope/staleness). Trust comes only from
 * provenance: the importer matches the recomputed digest against BUNDLED_PACK_MANIFEST. Nothing
 * inside the file (including its self-declared reviewState) can make it 'bundled-reviewed'.
 * Until the owner signs it off (docs/owner-runbook-g0c.md § "Bundled policy packs") the manifest
 * has no entry, so it loads as 'bundled-unreviewed': candidate only, never definite.
 *
 * The pack is a synthetic FIXTURE for the fictional test shop, developer-authored with an AI
 * coding assistant (createdWith.provider 'developer-authored'; not runtime-model output; ADR-0007).
 * It holds candidate tests only (no clause facts, no expected outcomes). It is compiled ONLY into
 * the `test` build variant (build.mjs defines __SD_BUNDLE_TEST_PACKS__); release and control
 * builds ship no pack (scripts/verify-release.mjs checks). Pack code lives in packages/extract
 * (pure); no cloud adapter is imported here.
 */
import type { Instant, PackTrust, PolicyPack } from '@sd/domain';
import { BUNDLED_PACK_MANIFEST, importPack, type BundledPackEntry, type ExpiredPackIdentity } from '../../../../packages/extract/src/pack/index.js';
import packText from './packs/pk_sd-fixture-shop-brightline.json?raw';

/** Build-time constant (build.mjs): true only for the `test` variant. Undefined outside a Vite build. */
declare const __SD_BUNDLE_TEST_PACKS__: boolean;
/** The fixture pack text in a `test` build; null elsewhere (the import is then dropped as unused). */
export const BUNDLED_PACK_TEXT: string | null = typeof __SD_BUNDLE_TEST_PACKS__ !== 'undefined' && __SD_BUNDLE_TEST_PACKS__ ? packText : null;

export type LoadedPack = { pack: PolicyPack; trust: PackTrust; digest: string };

/**
 * Validate bundled pack bytes with the shared importer; null (with no pack applied) on any
 * failure. Only for text compiled into this build (source 'bundled').
 */
export async function loadPack(text: string, manifest: readonly BundledPackEntry[], now: Instant): Promise<LoadedPack | null> {
  const r = await importPack(new TextEncoder().encode(text), manifest, { now, source: 'bundled' });
  return r.ok ? { pack: r.pack, trust: r.trust, digest: r.digest } : null;
}

/** The build's bundled pack, validated now; null when this build bundles none or it fails. */
export async function loadBundledPack(now: Instant, text: string | null = BUNDLED_PACK_TEXT): Promise<LoadedPack | null> {
  return text === null ? null : loadPack(text, BUNDLED_PACK_MANIFEST, now);
}

/**
 * F26: a bundled pack that passed EVERY check except that its validTo has passed. Only its identity
 * and scope are kept (no clause facts, no scenario candidates), so the panel can say which pack is
 * out of date while applying none of its tests.
 */
export type ExpiredPack = ExpiredPackIdentity;
export type BundledPackStatus = { pack: LoadedPack | null; expired: ExpiredPack | null };

/** Like loadBundledPack, but keeps an expired pack's identity (and only that) when staleness is the sole rejection. */
export async function loadBundledPackStatus(now: Instant, text: string | null = BUNDLED_PACK_TEXT): Promise<BundledPackStatus> {
  if (text === null) return { pack: null, expired: null };
  const r = await importPack(new TextEncoder().encode(text), BUNDLED_PACK_MANIFEST, { now, source: 'bundled' });
  if (r.ok) return { pack: { pack: r.pack, trust: r.trust, digest: r.digest }, expired: null };
  return { pack: null, expired: r.expired ?? null };
}
