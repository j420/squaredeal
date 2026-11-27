/** F19 × F08 (WP2): page-left notices interrupt only a check in flight; real changes always pass. */
import { describe, expect, it } from 'vitest';
import { forwardRevisionNotice, revisionNoticeAction } from '../src/panel/page-left-filter.js';
import { pageLeftRevision, urlChangedRevision } from '../src/content/page-left.js';

const A = `sha256:${'a'.repeat(64)}`;
const B = `sha256:${'b'.repeat(64)}`;

describe('forwardRevisionNotice', () => {
  it('a page-left notice for the accepted revision is forwarded only while capturing/extracting', () => {
    const left = pageLeftRevision(A);
    expect(forwardRevisionNotice(left, A, 'capturing')).toBe(true);
    expect(forwardRevisionNotice(left, A, 'extracting')).toBe(true);
    for (const phase of ['idle', 'ready', 'stale', 'error', 'interrupted'] as const) expect(forwardRevisionNotice(left, A, phase)).toBe(false);
  });

  it('a real content change is always forwarded, in every phase', () => {
    for (const phase of ['idle', 'capturing', 'extracting', 'ready', 'stale', 'error', 'interrupted'] as const) expect(forwardRevisionNotice(B, A, phase)).toBe(true);
  });

  it('a page-left notice for a DIFFERENT revision is treated as a change (forwarded), so it can never keep a result alive', () => {
    expect(forwardRevisionNotice(pageLeftRevision(B), A, 'ready')).toBe(true);
    expect(forwardRevisionNotice(pageLeftRevision(A), null, 'ready')).toBe(true);
  });
});

describe('revisionNoticeAction (F19 WP8b)', () => {
  it('a page-left notice for the accepted revision after a FINISHED check marks the kept result unobserved (never silently current)', () => {
    const left = pageLeftRevision(A);
    expect(revisionNoticeAction(left, A, 'ready')).toBe('mark_unobserved');
    expect(revisionNoticeAction(left, A, 'stale')).toBe('mark_unobserved');
    expect(revisionNoticeAction(left, A, 'capturing')).toBe('forward');
    expect(revisionNoticeAction(left, A, 'extracting')).toBe('forward');
    for (const phase of ['idle', 'error', 'interrupted'] as const) expect(revisionNoticeAction(left, A, phase)).toBe('drop');
  });

  it('an address-change notice is a change: forwarded in every phase (the result goes STALE)', () => {
    for (const phase of ['idle', 'capturing', 'extracting', 'ready', 'stale', 'error', 'interrupted'] as const) {
      expect(revisionNoticeAction(urlChangedRevision(A, 1), A, phase)).toBe('forward');
    }
  });
});
