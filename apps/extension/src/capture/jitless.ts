/**
 * MUST be the first import of its entry. Zod probes `Function("")` while CONSTRUCTING object
 * schemas (module evaluation of @sd/domain), not only when parsing; ES modules evaluate in import
 * order, so `config({ jitless: true })` has to run in a module evaluated before @sd/domain.
 * Verified in tests/e2e/capture-content.spec.ts (Function-constructor counting proxy).
 */
import { config } from 'zod';

config({ jitless: true });
