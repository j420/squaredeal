/**
 * A9: THIRD_PARTY_NOTICES generator. Licence text must come verbatim from the installed package
 * (or, for Apache-2.0 packages that ship no licence file, from this repository's LICENSE); anything
 * it cannot attribute or cite fails instead of producing an incomplete notice.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTICES_FILE, NOTICES_HEADER, NOTICES_INPUTS_FILE, REQUIRED_NOTICE_PACKAGES, checkNotices, noticesArtifacts, packageRootOf, packagesFor, renderNotices } from '../../../scripts/third-party-notices.mjs';
import { isMainModule } from '../../../scripts/node-bin.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..');
const req = createRequire(join(here, '..', 'package.json'));
const reactRoot = dirname(req.resolve('react/package.json'));
const fbReq = createRequire(req.resolve('firebase/package.json'));
const fbAppRoot = dirname(fbReq.resolve('@firebase/app/package.json'));

describe('third-party notices', () => {
  it('copies an installed licence file verbatim and lists the package once', () => {
    const ids = [join(reactRoot, 'index.js'), join(reactRoot, 'cjs/react.production.js'), join(repo, 'packages/ui/src/index.ts')];
    const text = renderNotices(ids, { output: 'a test build' });
    expect(text.startsWith(NOTICES_HEADER)).toBe(true);
    const version = (JSON.parse(readFileSync(join(reactRoot, 'package.json'), 'utf8')) as { version: string }).version;
    expect(text.match(new RegExp(`^ {2}- react ${version.replace(/\./g, '\\.')} \\(MIT\\)$`, 'gm'))).toHaveLength(1);
    expect(text).toContain(readFileSync(join(reactRoot, 'LICENSE'), 'utf8').trimEnd());
    // Workspace code is ours, not third-party.
    expect(packagesFor(ids).map((p) => p.name)).toEqual(['react']);
  });

  it('cites copyright lines and the repository Apache-2.0 text for a package without a licence file', () => {
    const text = renderNotices([join(fbAppRoot, 'dist/esm/index.esm.js')]);
    expect(text).toContain('@firebase/app');
    expect(text).toContain('The installed package contains no licence file.');
    expect(text).toMatch(/^ {2}Copyright \d{4} Google LLC$/m);
    expect(text).toContain(readFileSync(join(repo, 'LICENSE'), 'utf8').trimEnd());
  });

  it('is deterministic and order-independent', () => {
    const ids = [join(reactRoot, 'index.js'), join(fbAppRoot, 'dist/esm/index.esm.js')];
    expect(renderNotices(ids)).toBe(renderNotices([...ids].reverse()));
  });

  it('fails for a non-Apache package with no licence file, and for unknown bundler modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-notices-'));
    try {
      const pkg = join(dir, 'node_modules', 'no-licence-pkg');
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'no-licence-pkg', version: '1.0.0', license: 'MIT' }));
      writeFileSync(join(pkg, 'index.js'), 'export const x = 1;\n');
      expect(() => renderNotices([join(pkg, 'index.js')])).toThrow(/no licence file/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(() => renderNotices(['\0some-other-plugin/helper.js'])).toThrow(/cannot attribute/);
  });

  describe('packageRootOf (Windows and POSIX module ids)', () => {
    it('finds the package root whatever the separator: Vite ids are forward-slash even on Windows', () => {
      expect(packageRootOf('E:/squaredeal/node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/index.js')).toBe('E:/squaredeal/node_modules/.pnpm/zod@4.6.7/node_modules/zod');
      expect(packageRootOf('E:\\squaredeal\\node_modules\\.pnpm\\x\\node_modules\\@firebase\\ai\\dist\\esm\\index.js')).toBe('E:/squaredeal/node_modules/.pnpm/x/node_modules/@firebase/ai');
      expect(packageRootOf('/repo/node_modules/react/index.js?commonjs-exports')).toBe('/repo/node_modules/react');
      expect(packageRootOf('/repo/packages/engine/src/index.ts')).toBeNull();
      expect(packageRootOf('/repo/node_modules/')).toBeNull();
    });
  });

  describe('checkNotices (verify:release)', () => {
    const fbRoot = dirname(req.resolve('firebase/package.json'));
    const zodRoot = dirname(req.resolve('zod/package.json'));
    const ids = [join(reactRoot, 'index.js'), join(fbAppRoot, 'dist/esm/index.esm.js'), join(fbRoot, 'package.json'), join(zodRoot, 'package.json')];
    function outputDir(from: string[] = ids): string {
      const dir = mkdtempSync(join(tmpdir(), 'sd-notices-out-'));
      const { text, inputs } = noticesArtifacts(from, { output: 'a test build' });
      writeFileSync(join(dir, NOTICES_FILE), text);
      writeFileSync(join(dir, NOTICES_INPUTS_FILE), inputs);
      return dir;
    }

    it('accepts the files exactly as generated, with repo-relative inputs', () => {
      const dir = outputDir();
      try {
        expect(checkNotices(dir)).toEqual([]);
        const rec = JSON.parse(readFileSync(join(dir, NOTICES_INPUTS_FILE), 'utf8')) as { modules: string[] };
        expect(rec.modules.every((m) => m.startsWith('node_modules/'))).toBe(true);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('fails closed when a package every output bundles is missing, even if the record matches', () => {
      expect(REQUIRED_NOTICE_PACKAGES).toEqual(['firebase', 'react', 'zod']);
      const dir = outputDir(ids.filter((id) => !id.startsWith(zodRoot)));
      try {
        expect(checkNotices(dir)).toEqual([expect.stringMatching(/does not list zod \(package detection failed/)]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('isMainModule is false for an imported module (the CLI guard does not fire on import)', () => {
      expect(isMainModule(import.meta.url)).toBe(false);
    });

    it('fails a file truncated to the header plus one package', () => {
      const dir = outputDir();
      try {
        const text = readFileSync(join(dir, NOTICES_FILE), 'utf8');
        const firstPkg = text.split('\n').findIndex((l) => l.startsWith('  - '));
        writeFileSync(join(dir, NOTICES_FILE), text.split('\n').slice(0, firstPkg + 1).join('\n') + '\n');
        expect(checkNotices(dir, 'out').join('\n')).toMatch(/out: THIRD_PARTY_NOTICES\.txt (sha256 differs|differs from the regenerated text)/);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('fails a one-character edit even when the recorded sha256 is updated to match', () => {
      const dir = outputDir();
      try {
        const edited = readFileSync(join(dir, NOTICES_FILE), 'utf8').replace('MIT License', 'MlT License');
        writeFileSync(join(dir, NOTICES_FILE), edited);
        const rec = JSON.parse(readFileSync(join(dir, NOTICES_INPUTS_FILE), 'utf8')) as Record<string, unknown>;
        rec.sha256 = createHash('sha256').update(edited).digest('hex');
        writeFileSync(join(dir, NOTICES_INPUTS_FILE), JSON.stringify(rec));
        expect(checkNotices(dir)).toEqual([expect.stringMatching(/differs from the regenerated text/)]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('fails when either file is missing or the inputs are malformed', () => {
      const dir = outputDir();
      try {
        rmSync(join(dir, NOTICES_INPUTS_FILE));
        expect(checkNotices(dir)[0]).toMatch(/inputs\.json missing/);
        writeFileSync(join(dir, NOTICES_INPUTS_FILE), JSON.stringify({ format: 1, sha256: 'x', modules: ['/etc/passwd'] }));
        expect(checkNotices(dir)[0]).toMatch(/unexpected shape/);
        rmSync(join(dir, NOTICES_FILE));
        expect(checkNotices(dir)[0]).toMatch(/THIRD_PARTY_NOTICES\.txt missing/);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  });
});
