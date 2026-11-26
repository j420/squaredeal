/** Synthetic, fictional F08 selection results for unit tests (test-only; never shipped). */
import { SelectionResultSchema, type SelectionResult } from '@sd/domain';

const NOW = '2026-11-26T00:00:00Z';
const SEL_REV = `sha256:${'b'.repeat(64)}`;

export function selection(text: string, opts: { heading?: string | null; context?: string | null; contextCut?: boolean; outline?: string[]; after?: string | null; unreadable?: boolean; url?: string; language?: string; id?: string; revision?: string } = {}): SelectionResult & { status: 'ok' } {
  return SelectionResultSchema.parse({
    type: 'sd.selectionResult', requestId: 'req_test0002', status: 'ok', sanitizedUrl: opts.url ?? 'https://shop.fictional.test/help/cancel',
    revision: opts.revision ?? SEL_REV, capturedAt: NOW, language: opts.language ?? 'en', demoStore: false,
    selection: { evidenceId: opts.id ?? 'ev_sel_0001', text, heading: opts.heading ?? null, context: opts.context ?? null, contextCut: opts.contextCut ?? false, outline: opts.outline ?? [], after: opts.after ?? null, unreadable: opts.unreadable ?? false, visibility: 'visible', redactions: 0 },
  }) as SelectionResult & { status: 'ok' };
}
