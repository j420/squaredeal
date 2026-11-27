/** Synthetic, fictional captures for the F36 cancel-step tests (test-only). */
import { CaptureResultSchema, type CaptureResult, type Snippet } from '@sd/domain';
import { classifyCancelStep } from '../src/index.js';

export const CAPTURED_AT = '2026-12-05T00:00:00Z';
export type Sn = { id?: string; role?: Snippet['role']; text: string; vis?: 'visible' | 'suspicious' };
export function cap(snips: Sn[], coverage: Partial<CaptureResult['coverage']> = {}, capturedAt = CAPTURED_AT): CaptureResult {
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://account.example.test/manage', revision: `sha256:${'cd'.repeat(32)}`,
    capturedAt, language: 'en', title: 'Fictional account',
    snippets: snips.map((s, i): Snippet => ({ evidenceId: `ev_${s.id ?? String(i)}`, role: s.role ?? 'other', text: s.text, visibility: s.vis ?? 'visible', order: i })),
    controls: [], coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0, ...coverage },
  });
}
export const BANNER: Sn = { id: 'banner', role: 'notice', text: 'Fictional demo store — no real payments, no real accounts. Every company, product and price on this page is made up for testing Square Deal.' };
export const MERCHANT: Sn = { id: 'merchant', text: 'Fictional Stream Box' };
export const screen = (snips: Sn[]) => classifyCancelStep(cap([BANNER, MERCHANT, ...snips]));
export const kindOf = (snips: Sn[]) => screen(snips).kind;
/** One block per text. */
export const kinds = (...texts: string[]) => classifyCancelStep(cap(texts.map((text) => ({ text })))).kind;
