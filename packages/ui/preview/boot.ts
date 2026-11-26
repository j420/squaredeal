// Mirrors apps/extension/src/panel/boot.ts: Zod jitless, so its `new Function("")` probe never
// trips the strict Trusted Types CSP. Must be imported before anything that loads zod.
import { config } from 'zod';
config({ jitless: true });
