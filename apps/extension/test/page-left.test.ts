/** F19 (WP2): the page-left revision the content script reports on pagehide. */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { RevisionChangedSchema } from '@sd/domain';
import { pageLeftRevision, urlChangedRevision } from '../src/content/page-left.js';

const rev = (s: string): string => `sha256:${createHash('sha256').update(s).digest('hex')}`;

describe('pageLeftRevision', () => {
  it('is a valid sd.revisionChanged revision, deterministic and keyed to the revision it replaces', () => {
    const a = rev('{"snippets":[],"controls":[]}');
    const b = rev('{"snippets":[1],"controls":[]}');
    const left = pageLeftRevision(a);
    expect(RevisionChangedSchema.safeParse({ type: 'sd.revisionChanged', revision: left }).success).toBe(true);
    expect(pageLeftRevision(a)).toBe(left);
    expect(left).not.toBe(a);
    expect(pageLeftRevision(b)).not.toBe(left);
  });

  it('is SHA-256 of a domain-separated string (never a snapshot hash of canonical JSON)', () => {
    const a = rev('{}');
    expect(pageLeftRevision(a)).toBe(`sha256:${createHash('sha256').update(`sd.pageLeft\0${a}`).digest('hex')}`);
  });
});

describe('urlChangedRevision (F19 WP8b)', () => {
  it('is a valid revision, deterministic, domain-separated from snapshot and page-left revisions, and fresh per change', () => {
    const a = rev('{"snippets":[],"controls":[]}');
    const u1 = urlChangedRevision(a, 1);
    expect(RevisionChangedSchema.safeParse({ type: 'sd.revisionChanged', revision: u1 }).success).toBe(true);
    expect(urlChangedRevision(a, 1)).toBe(u1);
    expect(u1).toBe(`sha256:${createHash('sha256').update(`sd.urlChanged\0${a}\0${1}`).digest('hex')}`);
    expect(u1).not.toBe(a);
    expect(u1).not.toBe(pageLeftRevision(a));
    expect(urlChangedRevision(a, 2)).not.toBe(u1);
    expect(urlChangedRevision(rev('{}'), 1)).not.toBe(u1);
  });

  it('carries no address: only the last revision and a counter are hashed; bad counters are refused', () => {
    expect(urlChangedRevision.length).toBe(2);
    for (const n of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => urlChangedRevision(rev('{}'), n)).toThrow(RangeError);
  });
});
