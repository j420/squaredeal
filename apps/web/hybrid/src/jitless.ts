/**
 * Zod jitless, set BEFORE any module that constructs a Zod schema is evaluated (same technique as
 * apps/web/preview/src/jitless.ts). Zod probes `new Function("")` while constructing object
 * schemas; this route's CSP (no 'unsafe-eval') blocks that probe and reports a violation. Vite
 * shares the zod/@sd/domain chunk between pages, so this module imports nothing and writes the
 * setting to the global config object Zod reads (`globalThis.__zod_globalConfig`, zod@4.6.7);
 * main.tsx loads everything else with a dynamic import afterwards. Checked by the zero-CSP-violation
 * e2e test (apps/web/hybrid/test/hybrid-route.spec.ts).
 */
const g = globalThis as unknown as { __zod_globalConfig?: Record<string, unknown> };
g.__zod_globalConfig = { ...(g.__zod_globalConfig ?? {}), jitless: true };

export {};
