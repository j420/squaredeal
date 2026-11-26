/**
 * Zod jitless, set BEFORE any module that constructs a Zod schema is evaluated. Zod probes
 * `new Function("")` while constructing object schemas; the page's CSP (script-src 'self', no
 * 'unsafe-eval', Trusted Types) blocks that probe and reports a violation.
 *
 * The extension panel calls `config({ jitless: true })` from 'zod' in its first import. That does not
 * work here: Vite puts zod and @sd/domain in one chunk shared with the studio page, and that chunk is
 * evaluated (building every schema) before any code of this entry runs. So this module imports
 * nothing and writes the same setting to the global config object Zod itself reads
 * (`globalThis.__zod_globalConfig`, zod@4.6.7 v4/core/core.js), and main.tsx loads everything else
 * with a dynamic import afterwards. Verified by the zero-CSP-violation e2e test (tests/e2e/preview-*).
 */
const g = globalThis as unknown as { __zod_globalConfig?: Record<string, unknown> };
g.__zod_globalConfig = { ...(g.__zod_globalConfig ?? {}), jitless: true };

export {};
