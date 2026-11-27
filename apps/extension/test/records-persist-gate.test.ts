/**
 * F33/F11 release gate for records persistence: the build flag (records-persist.mjs, used by
 * build.mjs) and the verify:release check (release-gates.mjs persistenceViolations).
 */
import { describe, expect, it } from 'vitest';
import { recordsPersist } from '../records-persist.mjs';
import { persistenceViolations } from '../../../scripts/release-gates.mjs';

describe('records persistence build flag', () => {
  it('release and control are off, test is opt-in when SD_RECORDS_PERSIST is unset', () => {
    expect(recordsPersist('release', {})).toBe('off');
    expect(recordsPersist('control', {})).toBe('off');
    expect(recordsPersist('test', {})).toBe('opt-in');
    expect(recordsPersist('release', { SD_RECORDS_PERSIST: '0' })).toBe('off');
  });
  it('SD_RECORDS_PERSIST=1 turns it on for any variant (owner G4 flag)', () => {
    for (const v of ['release', 'control', 'test']) expect(recordsPersist(v, { SD_RECORDS_PERSIST: '1' })).toBe('on');
  });
});

describe('verify:release persistence gate', () => {
  const clean = [{ rel: 'assets/panel.js', text: 'openDB("sd-private")' }];
  it('passes a default release/control build', () => {
    for (const v of ['release', 'control']) expect(persistenceViolations(v, { buildInfo: { recordsPersist: recordsPersist(v, {}) }, bundleTexts: clean })).toEqual([]);
  });
  it('a release (or control) build with SD_RECORDS_PERSIST=1 fails the gate', () => {
    for (const v of ['release', 'control']) {
      const p = persistenceViolations(v, { buildInfo: { recordsPersist: recordsPersist(v, { SD_RECORDS_PERSIST: '1' }) }, bundleTexts: clean });
      expect(p).toEqual([`${v}: recordsPersist is "on", must be "off" until the owner G4 decision`]);
    }
    expect(persistenceViolations('release', { buildInfo: { recordsPersist: 'opt-in' }, bundleTexts: clean })).toHaveLength(1);
  });
  it('missing stamp or the saved-requirements store code in the bundle fails; the test build is not gated', () => {
    expect(persistenceViolations('release', { buildInfo: null, bundleTexts: clean })).toEqual(['release: build-info.json missing or unreadable']);
    expect(persistenceViolations('control', { buildInfo: { recordsPersist: 'off' }, bundleTexts: [{ rel: 'assets/x.js', text: 'openDB("sd-profile",1)' }] }))
      .toEqual(['control: assets/x.js carries the saved-requirements database code (sd-profile)']);
    expect(persistenceViolations('test', { buildInfo: { recordsPersist: 'opt-in' }, bundleTexts: [{ rel: 'a.js', text: 'sd-profile' }] })).toEqual([]);
  });
});
