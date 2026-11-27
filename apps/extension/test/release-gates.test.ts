/**
 * WP2 release gates (scripts/release-gates.mjs, used by verify:release).
 *  - F27: the security-report gate accepts only a fresh, complete, clean `--project security` report
 *    bound to the current source hash (fresh / stale / failing / missing / flaky / skipped /
 *    partial / altered / foreign-project / empty / malformed cases).
 *  - F21: the private-bundle scan flags the public cloud adapter and any cloud mode, params,
 *    endpoint or model id outside the pinned @firebase/ai SDK chunk (planted cases), and passes the
 *    real built private bundles; the real hosted studio bundle (the actual cloud build) is flagged.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cloudBundleViolations, evaluateSecurityReport, isFirebaseAiSdkChunk, securitySourceHash, securitySpecFiles, sha256 } from '../../../scripts/release-gates.mjs';

const HASH = 'a'.repeat(64);
const SPECS = ['tests/security/content-egress.spec.ts', 'tests/security/egress.spec.ts'];

type T = { projectName: string; status: string };
function report(opts: { expected?: number; unexpected?: number; flaky?: number; skipped?: number; files?: string[]; project?: string; errors?: unknown[] } = {}): string {
  const files = opts.files ?? SPECS;
  const tests: T[] = [{ projectName: opts.project ?? 'security', status: 'expected' }];
  return JSON.stringify({
    config: {}, errors: opts.errors ?? [],
    stats: { expected: opts.expected ?? 7, unexpected: opts.unexpected ?? 0, flaky: opts.flaky ?? 0, skipped: opts.skipped ?? 0 },
    // Nested like Playwright's JSON reporter: file suite → describe suite → specs.
    suites: files.map((f) => ({ title: f, file: f, specs: [], suites: [{ title: 'd', file: f, specs: [{ title: 't', file: f, tests }] }] })),
  });
}
const stamp = (reportText: string, o: { hash?: string; exitCode?: number; sha?: string } = {}): string =>
  JSON.stringify({ securitySourceHash: o.hash ?? HASH, reportSha256: o.sha ?? sha256(reportText), exitCode: o.exitCode ?? 0, finishedAt: '2026-11-27T00:00:00.000Z' });
const gate = (reportText: string | null, stampText: string | null, currentHash = HASH, specFiles = SPECS) => evaluateSecurityReport({ reportText, stampText, currentHash, specFiles });

describe('F27 security-report release gate', () => {
  it('fresh, complete, passing report bound to the current hash → OK', () => {
    const r = report();
    const g = gate(r, stamp(r));
    expect(g).toEqual({ ok: true, problems: [], summary: expect.stringContaining('7 passed in 2 spec file(s)') });
  });

  it('missing report or stamp → FAIL', () => {
    const r = report();
    expect(gate(null, stamp(r)).ok).toBe(false);
    expect(gate(r, null).ok).toBe(false);
    expect(gate(null, null).summary).toMatch(/security report missing/);
  });

  it('stale: sources changed after the run → FAIL', () => {
    const r = report();
    const g = gate(r, stamp(r), 'b'.repeat(64));
    expect(g.ok).toBe(false);
    expect(g.problems).toEqual([expect.stringMatching(/stale/)]);
  });

  it('failing: an unexpected result or a non-zero exit → FAIL', () => {
    const r = report({ unexpected: 1 });
    expect(gate(r, stamp(r)).problems).toContain('security report has 1 failing test(s)');
    const ok = report();
    expect(gate(ok, stamp(ok, { exitCode: 1 })).problems).toContain('security run exited with code 1');
  });

  it('flaky, skipped, empty or top-level errors are not a clean pass → FAIL', () => {
    for (const [r, why] of [[report({ flaky: 1 }), /flaky/], [report({ skipped: 2 }), /skipped/], [report({ expected: 0 }), /ran no tests/], [report({ errors: [{ message: 'x' }] }), /top-level error/]] as const) {
      const g = gate(r, stamp(r));
      expect(g.ok).toBe(false);
      expect(g.problems.join('\n')).toMatch(why);
    }
  });

  it('partial (a filtered run that skipped a spec file) → FAIL', () => {
    const r = report({ files: ['tests/security/egress.spec.ts'] });
    expect(gate(r, stamp(r)).problems).toEqual(['security report is partial: no results for tests/security/content-egress.spec.ts']);
  });

  it('a report from another project, or one altered after stamping → FAIL', () => {
    const e2e = report({ project: 'e2e' });
    expect(gate(e2e, stamp(e2e)).problems.join('\n')).toMatch(/other projects/);
    const r = report();
    const doctored = r.replace('"unexpected":0', '"unexpected":0 ');
    expect(gate(doctored, stamp(r)).problems.join('\n')).toMatch(/does not match its stamp/);
  });

  it('malformed stamp or report → FAIL, never an exception', () => {
    const r = report();
    expect(gate('{', stamp(r)).ok).toBe(false);
    expect(gate(r, '{').ok).toBe(false);
    expect(gate(r, '{"securitySourceHash":1}').summary).toBe('security stamp malformed');
    expect(gate('{}', stamp('{}')).problems.join('\n')).toMatch(/no usable stats/);
  });

  it('the real hash is deterministic and the real spec list is the security project files', () => {
    expect(securitySourceHash()).toMatch(/^[0-9a-f]{64}$/);
    expect(securitySourceHash()).toBe(securitySourceHash());
    const files = securitySpecFiles();
    expect(files).toContain('tests/security/content-egress.spec.ts');
    expect(files).toContain('tests/security/egress.spec.ts');
    expect(files.every((f) => f.endsWith('.spec.ts'))).toBe(true);
  });
});

/** A minimal stand-in for the pinned SDK chunk: its endpoint constant, component name and default model. */
const SDK_CHUNK = 'var Wt=`@firebase/ai`,Kt=`firebasevertexai.googleapis.com`,Zt=`gemini-3.5-flash-lite`,L={PREFER_ON_DEVICE:`prefer_on_device`,ONLY_ON_DEVICE:`only_on_device`,ONLY_IN_CLOUD:`only_in_cloud`};if(this.mode===L.ONLY_IN_CLOUD){}var lr=[`mode`,`onDeviceParams`,`inCloudParams`];getGenerativeModel(e,{mode:L.ONLY_ON_DEVICE});';
const PANEL = 'function f(o){switch(o.source){case`in_cloud`:return{label:`Cloud — not expected here`}}}';

describe('F21 private-bundle cloud separation scan', () => {
  it('a clean private bundle (SDK chunk + panel code) passes', () => {
    expect(isFirebaseAiSdkChunk(SDK_CHUNK)).toBe(true);
    expect(cloudBundleViolations([{ rel: 'assets/src.js', text: SDK_CHUNK }, { rel: 'assets/panel.js', text: PANEL }])).toEqual([]);
  });

  it.each([
    ['cloud adapter prompt id', 'const p={id:`C2_generateTestCandidates`}', /public cloud adapter/],
    ['cloud adapter corpus', 'x=`Fictional Meal Box — intro offer terms (synthetic)`', /public cloud adapter/],
    ['ai-cloud package path', '//# sourceURL=packages/ai-cloud/src/index.ts', /public cloud adapter/],
    ['cloud mode by enum', 'getGenerativeModel(a,{mode:L.ONLY_IN_CLOUD})', /cloud\/hybrid inference mode selected/],
    ['hybrid mode by enum', 'getGenerativeModel(a,{mode: L.PREFER_ON_DEVICE})', /cloud\/hybrid inference mode selected/],
    ['cloud mode by string', 'getGenerativeModel(a,{mode:"prefer_in_cloud"})', /cloud\/hybrid inference mode selected/],
    ['cloud params', 'getGenerativeModel(a,{inCloudParams:{model:m}})', /inCloudParams/],
    ['cloud endpoint', 'fetch(`https://generativelanguage.googleapis.com/v1beta`)', /cloud AI endpoint named/],
    ['SDK endpoint outside the SDK chunk', 'const u=`firebasevertexai.googleapis.com`', /outside the pinned SDK chunk/],
    ['our own cloud model id', 'const m=`gemini-2.5-flash`', /cloud model id/],
  ])('planted %s → flagged', (_name, planted, why) => {
    const v = cloudBundleViolations([{ rel: 'assets/src.js', text: SDK_CHUNK }, { rel: 'assets/panel.js', text: `${PANEL};${planted}` }]);
    expect(v.join('\n')).toMatch(why);
  });

  it('a second model id inside the SDK chunk (a cloud model choice compiled next to it) → flagged', () => {
    expect(cloudBundleViolations([{ rel: 'assets/src.js', text: `${SDK_CHUNK};x=\`gemini-2.5-pro\`` }]).join('\n')).toMatch(/cloud model id/);
  });

  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const read = (root: string) => walk(root).filter((f) => /\.(js|html|css|json)$/.test(f)).map((f) => ({ rel: f.slice(root.length + 1), text: readFileSync(f, 'utf8') }));

  for (const variant of ['test', 'control', 'release']) {
    const root = `apps/extension/dist/${variant}`;
    describe.skipIf(!existsSync(join(root, 'manifest.json')))(`built ${variant} bundle (run \`pnpm build\` first)`, () => {
      it('is clean, and its SDK chunk is recognised', () => {
        const files = read(root);
        expect(cloudBundleViolations(files)).toEqual([]);
        expect(files.filter((f) => isFirebaseAiSdkChunk(f.text))).toHaveLength(1);
      });
    });
  }

  describe.skipIf(!existsSync('apps/web/dist/studio/index.html'))('built hosted studio bundle (the real public cloud build; run `pnpm build` first)', () => {
    it('is flagged: the scanner recognises real cloud adapter code', () => {
      const v = cloudBundleViolations(read('apps/web/dist'));
      expect(v.join('\n')).toMatch(/public cloud adapter code in a private bundle \(C1_interpretPublicPolicy\)/);
    });
  });
});
