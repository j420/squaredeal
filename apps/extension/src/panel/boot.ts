/**
 * Must be the first import of every extension page. Zod v4 otherwise probes `Function("")` to
 * decide whether to JIT-compile validators; under our CSP (no eval, Trusted Types 'none') that
 * probe is blocked and logged. jitless mode uses the interpreter path only.
 */
import { config } from 'zod';
config({ jitless: true });
