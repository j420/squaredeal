/**
 * Public Firebase web-app config, injected at build time (build.mjs). It enables NO cloud path in
 * this extension: only firebase/app + firebase/ai ONLY_ON_DEVICE behind the guard, under a CSP
 * with connect-src 'none'. Not a secret (Firebase web config is public by design).
 */
import type { FirebaseOptions } from 'firebase/app';
declare const __SD_FIREBASE_CONFIG__: FirebaseOptions;
export const FIREBASE_CONFIG: FirebaseOptions = __SD_FIREBASE_CONFIG__;
