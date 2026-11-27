/**
 * F21/F23 in the no-install web preview: the SAME synthetic fixture pack the extension's `test`
 * build bundles (apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json, byte for byte),
 * compiled into this page as static text. Nothing is downloaded or cached: the text is part of the
 * page bundle and is re-validated by the shared importer when the page loads (size, strict schema,
 * JCS digest, every quote re-derived from the pack's own public text, validTo by the demo clock).
 *
 * Trust comes from provenance only: the reviewed manifest is empty, so the pack loads as
 * 'bundled-unreviewed' (candidate) — never definite. It is labelled a "synthetic demo pack". It
 * carries candidate tests only: no clause facts and no expected outcomes (no answer key).
 *
 * This page is the public hosted preview, not the extension: the extension's release and control
 * builds still ship no pack (scripts/verify-release.mjs checks those builds).
 */
import type { Instant } from '@sd/domain';
import { BUNDLED_PACK_MANIFEST } from '../../../../packages/extract/src/pack/index.js';
import { loadPack, type LoadedPack } from '../../../extension/src/panel/bundled-pack.js';
import packText from '../../../extension/src/panel/packs/pk_sd-fixture-shop-brightline.json?raw';

export const DEMO_PACK_LABEL = 'Synthetic demo pack';
export const DEMO_PACK_TEXT: string = packText;

/**
 * The fictional store's merchant key. The preview only ever reads its OWN embedded fictional store
 * (the same store app the extension tests at http://shop.sd-fixture.test), so its checkout is keyed
 * like that store wherever this page is hosted. Pack scope is matched per merchant key, as in the
 * extension: every scenario of the fictional store shares it.
 */
export const FICTIONAL_STORE_MERCHANT_KEY = 'shop.sd-fixture.test';
export const previewMerchantKeyFor = (): string => FICTIONAL_STORE_MERCHANT_KEY;

export type DemoPackStatus = { pack: LoadedPack | null; checkedAt: Instant };

/** Validate the bundled demo pack now (null on any failure: no pack tests, fail closed). */
export async function loadDemoPack(now: Instant, text: string = DEMO_PACK_TEXT): Promise<DemoPackStatus> {
  const pack = await loadPack(text, BUNDLED_PACK_MANIFEST, now).catch(() => null);
  return { pack, checkedAt: now };
}
