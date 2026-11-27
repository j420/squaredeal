/** F19 (WP2): the page-left revision the content script reports on pagehide. */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { RevisionChangedSchema } from '@sd/domain';
import { pageLeftRevision } from '../src/content/page-left.js';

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
