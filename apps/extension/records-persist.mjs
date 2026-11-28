/**
 * F33/F11: the records-persistence build flag, in one place (build.mjs stamps it, verify:release
 * gates it). 'off' (default in release and control) | 'opt-in' (TEST build: `panel.html?sdPersistRecords=1`
 * only) | 'on' (owner G4 build flag SD_RECORDS_PERSIST=1 — a release/control build with it FAILS
 * verify:release until the owner's G4 decision changes the gate).
 */
export function recordsPersist(variant, env = process.env) {
  if (env.SD_RECORDS_PERSIST === '1') return 'on';
  return variant === 'test' ? 'opt-in' : 'off';
}
