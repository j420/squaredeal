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
import { SDK_TOKEN_BASELINE, cloudBundleViolations, cloudTokenCounts, disallowedRunArgs, evaluateSecurityReport, isFirebaseAiSdkChunk, listSecurityTests, securitySourceHash, securitySpecFiles, sha256, testKeys } from '../../../scripts/release-gates.mjs';

const HASH = 'a'.repeat(64);
const SRC = 'b'.repeat(64);
const SPECS = ['tests/security/content-egress.spec.ts', 'tests/security/egress.spec.ts'];
/** Two specs per file, like a real security spec file. */
const ALL = SPECS.flatMap((f) => [`${f}#1`, `${f}#2`]);
const KEYS = ALL.map((id) => `security|${id}`).sort();
/** The reviewed manifest for this fixture: every file and test (titles include the describe path). */
const REQUIRED = { files: SPECS, tests: ALL.map((id) => ({ file: id.slice(0, id.indexOf('#')), title: `d › ${id}` })) };
const DIST = { test: { treeHash: 't'.repeat(64), buildSourceHash: SRC }, control: { treeHash: 'c'.repeat(64), buildSourceHash: SRC } };

function report(opts: { expected?: number; unexpected?: number; flaky?: number; skipped?: number; files?: string[]; project?: string; errors?: unknown[]; drop?: string[]; testStatus?: string; resultStatus?: string } = {}): string {
  const files = opts.files ?? SPECS;
  const tests = [{ projectName: opts.project ?? 'security', status: opts.testStatus ?? 'expected', results: [{ status: opts.resultStatus ?? 'passed' }] }];
  const specsFor = (f: string) => [`${f}#1`, `${f}#2`].filter((id) => !(opts.drop ?? []).includes(id)).map((id) => ({ id, title: id, file: f, tests }));
  return JSON.stringify({
    config: {}, errors: opts.errors ?? [],
    stats: { expected: opts.expected ?? 7, unexpected: opts.unexpected ?? 0, flaky: opts.flaky ?? 0, skipped: opts.skipped ?? 0 },
    // Nested like Playwright's JSON reporter: file suite → describe suite → specs.
    suites: files.map((f) => ({ title: f, file: f, specs: [], suites: [{ title: 'd', file: f, specs: specsFor(f) }] })),
  });
}
const stamp = (reportText: string, o: { hash?: string; exitCode?: number; sha?: string; argv?: unknown; dist?: unknown } = {}): string =>
  JSON.stringify({ securitySourceHash: o.hash ?? HASH, reportSha256: o.sha ?? sha256(reportText), exitCode: o.exitCode ?? 0, argv: 'argv' in o ? o.argv : ['--workers=2'], dist: o.dist ?? DIST, finishedAt: '2026-11-27T00:00:00.000Z' });
type GateOpts = { currentHash?: string; specFiles?: string[]; expectedTests?: string[] | null; dist?: typeof DIST; required?: unknown };
const gate = (reportText: string | null, stampText: string | null, o: GateOpts | string = {}) => {
  const g: GateOpts = typeof o === 'string' ? { currentHash: o } : o;
  return evaluateSecurityReport({ reportText, stampText, currentHash: g.currentHash ?? HASH, specFiles: g.specFiles ?? SPECS, expectedTests: g.expectedTests === undefined ? KEYS : g.expectedTests, extensionSourceHash: SRC, dist: g.dist ?? DIST, required: 'required' in g ? g.required : REQUIRED });
};

describe('F27 security-report release gate', () => {
  it('fresh, complete, passing report bound to the current hash → OK', () => {
    const r = report();
    const g = gate(r, stamp(r));
    expect(g).toEqual({ ok: true, problems: [], summary: expect.stringContaining('7 passed in 2 spec file(s)') });
    expect(testKeys(JSON.parse(r))).toEqual(KEYS);
  });

  it('missing report or stamp → FAIL', () => {
    const r = report();
    expect(gate(null, stamp(r)).ok).toBe(false);
    expect(gate(r, null).ok).toBe(false);
    expect(gate(null, null).summary).toMatch(/security report missing/);
  });

  it('stale: sources changed after the run → FAIL', () => {
    const r = report();
    const g = gate(r, stamp(r), 'd'.repeat(64));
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
    expect(gate(r, stamp(r)).problems).toEqual([
      'security report is partial: no results for tests/security/content-egress.spec.ts',
      'required security spec file(s) missing from the report: tests/security/content-egress.spec.ts',
      '2 required security test(s) missing from the report (e.g. tests/security/content-egress.spec.ts|d › tests/security/content-egress.spec.ts#1)',
      'security report is partial: 2 listed test(s) did not run',
    ]);
  });

  it('a report from another project, or one altered after stamping → FAIL', () => {
    const e2e = report({ project: 'e2e' });
    expect(gate(e2e, stamp(e2e)).problems.join('\n')).toMatch(/other projects/);
    const r = report();
    const doctored = r.replace('"unexpected":0', '"unexpected":0 ');
    expect(gate(doctored, stamp(r)).problems.join('\n')).toMatch(/does not match its stamp/);
  });

  it('BLOCKING review fix: a --grep-invert run that drops ONE test (its file still has results) → FAIL', () => {
    const r = report({ drop: ['tests/security/egress.spec.ts#2'] });
    expect(gate(r, stamp(r, { argv: ['--workers=2'] })).problems).toEqual([
      '1 required security test(s) missing from the report (e.g. tests/security/egress.spec.ts|d › tests/security/egress.spec.ts#2)',
      'security report is partial: 1 listed test(s) did not run',
    ]);
    // And the run's own argv is refused too.
    const full = report();
    expect(gate(full, stamp(full, { argv: ['--grep-invert', 'CSP'] })).problems.join('\n')).toMatch(/filtered or altered \(--grep-invert CSP\)/);
  });

  it('every filtering argument is refused; only --workers is allowed', () => {
    for (const a of [['--grep', 'x'], ['-g', 'x'], ['--grep-invert=x'], ['--shard=1/2'], ['--last-failed'], ['--only-changed'], ['--repeat-each=2'], ['tests/security/egress.spec.ts'], ['egress.spec.ts:117'], ['--project', 'e2e'], ['--config', 'x.ts'], ['3']]) {
      expect(disallowedRunArgs(a).length, a.join(' ')).toBeGreaterThan(0);
    }
    for (const a of [[], ['--workers=2'], ['--workers', '2'], ['-j2'], ['-j', '4']]) expect(disallowedRunArgs(a), a.join(' ')).toEqual([]);
    expect(disallowedRunArgs(undefined)).toEqual(['(argv missing)']);
    const r = report();
    expect(gate(r, stamp(r, { argv: undefined })).ok).toBe(false); // an old stamp without argv
  });

  it('a test that is listed now but not in the report, or one in the report but no longer listed → FAIL; listing failure fails closed', () => {
    const r = report();
    expect(gate(r, stamp(r), { expectedTests: [...KEYS, 'security|new-test'] }).problems).toEqual(['security report is partial: 1 listed test(s) did not run']);
    expect(gate(r, stamp(r), { expectedTests: KEYS.slice(1) }).problems).toEqual(['security report has 1 test(s) that are not in the current listing']);
    expect(gate(r, stamp(r), { expectedTests: null }).problems).toEqual(['could not list the security project to compare against (fail closed)']);
  });

  it('a test with no passing result (skipped/failed status hidden from stats) → FAIL', () => {
    const r = report({ resultStatus: 'skipped' });
    expect(gate(r, stamp(r)).problems.join('\n')).toMatch(/without a passing result/);
  });

  it('non-blocking review fix: bound to the BUILT dist — missing, stale or changed builds → FAIL', () => {
    const r = report();
    expect(gate(r, stamp(r), { dist: { ...DIST, test: { treeHash: null as unknown as string, buildSourceHash: SRC } } }).problems).toEqual(['test build missing: run pnpm build, then pnpm test:security']);
    expect(gate(r, stamp(r), { dist: { ...DIST, control: { treeHash: 'c'.repeat(64), buildSourceHash: 'e'.repeat(64) } } }).problems).toEqual(['control build is stale (built from other sources): run pnpm build, then pnpm test:security']);
    expect(gate(r, stamp(r), { dist: { ...DIST, test: { treeHash: 'x'.repeat(64), buildSourceHash: SRC } } }).problems).toEqual(['security report was not produced against the current test build (dist changed or rebuilt since the run)']);
    expect(gate(r, stamp(r, { dist: {} })).problems).toHaveLength(2); // an old stamp without dist hashes
  });

  it('follow-up #1: a DELETED security spec (listing and report both shrink) still fails against the reviewed manifest', () => {
    // listener-audit-like deletion: the file is gone from disk, from the listing and from the report.
    const kept = ['tests/security/content-egress.spec.ts'];
    const r = report({ files: kept });
    const listed = KEYS.filter((k) => k.includes('content-egress'));
    const g = gate(r, stamp(r), { specFiles: kept, expectedTests: listed });
    expect(g.ok).toBe(false);
    expect(g.problems).toEqual([
      'required security spec file(s) missing from the report: tests/security/egress.spec.ts',
      '2 required security test(s) missing from the report (e.g. tests/security/egress.spec.ts|d › tests/security/egress.spec.ts#1)',
    ]);
  });

  it('follow-up #1: a renamed required test, a required test that did not pass, or a missing/malformed manifest → FAIL', () => {
    const r = report();
    const renamed = { ...REQUIRED, tests: [...REQUIRED.tests.slice(1), { file: SPECS[0], title: 'd › a test that was renamed away' }] };
    expect(gate(r, stamp(r), { required: renamed }).problems).toEqual(['1 required security test(s) missing from the report (e.g. tests/security/content-egress.spec.ts|d › a test that was renamed away)']);
    const failed = report({ resultStatus: 'failed' });
    expect(gate(failed, stamp(failed)).problems.join('\n')).toMatch(/4 required security test\(s\) did not pass/);
    for (const bad of [null, {}, { files: [], tests: [] }, { files: SPECS }]) expect(gate(r, stamp(r), { required: bad }).problems).toContain('required-tests manifest missing or malformed (fail closed)');
  });

  it('the checked-in manifest matches the real security project exactly (no stale or missing entry)', () => {
    const manifest = JSON.parse(readFileSync('scripts/security-required.json', 'utf8')) as { files: string[]; tests: { file: string; title: string }[] };
    expect([...manifest.files].sort()).toEqual(securitySpecFiles());
    expect(manifest.tests.length).toBe(listSecurityTests()?.length);
    expect(new Set(manifest.tests.map((t) => `${t.file}|${t.title}`)).size).toBe(manifest.tests.length);
  }, 30_000); // spawns `playwright --list`: slow under a loaded machine (environmental)

  it('the real listing is the full security project', () => {
    const keys = listSecurityTests();
    expect(keys?.length).toBeGreaterThanOrEqual(20);
    expect(keys?.every((k) => k.startsWith('security|'))).toBe(true);
  }, 30_000); // spawns `playwright --list`: slow under a loaded machine (environmental)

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
/** The stand-in's own token counts play the role of the measured SDK baseline. */
const SDK = { aiVersion: '3.1.0', baseline: { aiVersion: '3.1.0', counts: cloudTokenCounts(SDK_CHUNK) } };
const scan = (files: { rel: string; text: string }[]) => cloudBundleViolations(files, SDK);

describe('F21 private-bundle cloud separation scan', () => {
  it('a clean private bundle (SDK chunk + panel code) passes', () => {
    expect(isFirebaseAiSdkChunk(SDK_CHUNK)).toBe(true);
    expect(scan([{ rel: 'assets/src.js', text: SDK_CHUNK }, { rel: 'assets/panel.js', text: PANEL }])).toEqual([]);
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
    ['SDK endpoint outside the SDK chunk', 'const u=`firebasevertexai.googleapis.com`', /assets\/panel\.js: cloud\/hybrid token\(s\) outside the pinned SDK chunk \(firebasevertexai\.googleapis\.com×1\)/],
    ['our own cloud model id', 'const m=`gemini-2.5-flash`', /token "model id" occurs 2×/],
    // Review #3: a conditional or otherwise indirect mode choice in a real minified build.
    ['minified conditional hybrid mode', 'getGenerativeModel(a,{mode:globalThis.sdHybrid?L.PREFER_ON_DEVICE:L.ONLY_ON_DEVICE})', /token "PREFER_ON_DEVICE" occurs 2×/],
    ['mode via a variable', 'const q=L.PREFER_IN_CLOUD;getGenerativeModel(a,{mode:q})', /token "PREFER_IN_CLOUD" occurs 1×/],
    ['mode via bracket access', 'getGenerativeModel(a,{mode:L["ONLY_IN_CLOUD"]})', /token "ONLY_IN_CLOUD" occurs 3×/],
    ['mode via its string value in a ternary', 'getGenerativeModel(a,{mode:z?`prefer_on_device`:`only_on_device`})', /token "prefer_on_device" occurs 2×/],
    ['cloud params as a quoted key', 'getGenerativeModel(a,{"inCloudParams":{}})', /token "inCloudParams" occurs 2×/],
  ])('planted %s → flagged', (_name, planted, why) => {
    const v = scan([{ rel: 'assets/src.js', text: SDK_CHUNK }, { rel: 'assets/panel.js', text: `${PANEL};${planted}` }]);
    expect(v.join('\n')).toMatch(why);
  });

  it('a second model id inside the SDK chunk (a cloud model choice compiled next to it) → flagged', () => {
    expect(scan([{ rel: 'assets/src.js', text: `${SDK_CHUNK};x=\`gemini-2.5-pro\`` }]).join('\n')).toMatch(/token "model id" occurs 2×/);
  });

  it('follow-up #2: a SWAP (one SDK occurrence removed, a hybrid mode added in our own chunk) is flagged', () => {
    const sdkMinusOne = SDK_CHUNK.replace('if(this.mode===L.ONLY_IN_CLOUD){}', 'if(0){}'); // total ONLY_IN_CLOUD back to baseline below
    const ours = `${PANEL};getGenerativeModel(a,{mode:h?L.ONLY_IN_CLOUD:L.ONLY_ON_DEVICE})`;
    const v = scan([{ rel: 'assets/src.js', text: sdkMinusOne }, { rel: 'assets/panel.js', text: ours }]);
    expect(cloudTokenCounts(sdkMinusOne + ours).ONLY_IN_CLOUD).toBe(SDK.baseline.counts.ONLY_IN_CLOUD); // the total alone looks clean
    expect(v).toContain('assets/panel.js: cloud/hybrid token(s) outside the pinned SDK chunk (ONLY_IN_CLOUD×1)');
  });

  it('follow-up #2: a count BELOW the baseline (SDK chunk differs from the reviewed one) is flagged', () => {
    const v = scan([{ rel: 'assets/src.js', text: SDK_CHUNK.replace(',`inCloudParams`', '') }]);
    expect(v.join('\n')).toMatch(/token "inCloudParams" occurs 0× in this private bundle; the pinned SDK accounts for exactly 1 \(missing; found in no file\)/);
    expect(scan([]).join('\n')).toMatch(/missing/); // no SDK chunk at all is not "clean"
  });

  it('the SDK file is not exempt: an extra token planted INSIDE the SDK chunk is flagged', () => {
    expect(scan([{ rel: 'assets/src.js', text: `${SDK_CHUNK};if(h)m=L.ONLY_IN_CLOUD` }]).join('\n')).toMatch(/token "ONLY_IN_CLOUD" occurs 3×/);
  });

  it('a different pinned SDK version fails closed until the baseline is re-measured', () => {
    expect(cloudBundleViolations([{ rel: 'a.js', text: SDK_CHUNK }], { aiVersion: '3.2.0', baseline: SDK.baseline }).join('\n')).toMatch(/re-measure SDK_TOKEN_BASELINE/);
    expect(cloudBundleViolations([{ rel: 'a.js', text: SDK_CHUNK }], { aiVersion: null, baseline: SDK.baseline }).join('\n')).toMatch(/fail closed/);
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
        // The baseline is exact, not loose: a clean build has exactly the measured counts.
        expect(cloudTokenCounts(files.map((f) => f.text).join('\n'))).toEqual(SDK_TOKEN_BASELINE.counts);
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
