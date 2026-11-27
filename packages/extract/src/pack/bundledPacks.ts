/**
 * Build-time manifest of REVIEWED packs (ADR-0007). Trust is provenance: a pack is
 * 'bundled-reviewed' only if its recomputed JCS digest appears here with the same packId and
 * version. Nothing inside a pack file (including reviewState) can grant trust.
 *
 * How the integration lead adds a reviewed pack (no script needed):
 *   1. Open the studio, run C1/C2 on an allowlisted synthetic document, export the pack JSON.
 *      The studio shows `digest` (sha256:…) — the importer recomputes it, so a typo fails closed.
 *   2. Review every clause fact / candidate against the source text in the JSON.
 *   3. Commit the pack JSON (the extension's is apps/extension/src/panel/packs/) and append ONE entry
 *      below: { packId, version, digest, reviewedBy, reviewedAt, note }. Code review of that
 *      diff is the review record.
 *   4. `pnpm test:unit` re-checks manifest well-formedness and that each entry matches a committed
 *      pack file by recomputed digest, id and version (packages/extract/test/pack-manifest.test.ts).
 */
export type BundledPackEntry = {
  readonly packId: string;
  readonly version: string;
  readonly digest: string; // sha256:<64 hex>
  readonly reviewedBy: string; // role/handle, not personal data
  readonly reviewedAt: string; // ISO instant
  readonly note: string;
};

// EMPTY on purpose: no pack has a human (owner) review yet. The extension's bundled test pack
// (apps/extension/src/panel/packs/) therefore loads as 'bundled-unreviewed' (candidate only).
// Owner sign-off steps: docs/owner-runbook-g0c.md § "Bundled policy packs".
export const BUNDLED_PACK_MANIFEST: readonly BundledPackEntry[] = [];
