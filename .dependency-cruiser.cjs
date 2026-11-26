/** Architecture boundaries (ADR-002). Violations fail `pnpm check:boundaries`. */
module.exports = {
  forbidden: [
    { name: 'domain-is-leaf', severity: 'error', from: { path: '^packages/domain/src' },
      to: { path: '^(packages/(?!domain/)|apps/)|node_modules/(firebase|@firebase)' } },
    { name: 'engine-pure', severity: 'error', comment: 'Engine may import only domain + pure libs.',
      from: { path: '^packages/engine/src' },
      to: { path: '^(packages/(?!(domain|engine)/)|apps/)|node_modules/(firebase|@firebase)' } },
    { name: 'local-not-cloud', severity: 'error', from: { path: '^packages/ai-local' }, to: { path: '^packages/ai-cloud' } },
    { name: 'cloud-not-local', severity: 'error', from: { path: '^packages/ai-cloud' }, to: { path: '^packages/ai-local' } },
    { name: 'extension-no-cloud', severity: 'error', from: { path: '^apps/extension' },
      to: { path: '^packages/ai-cloud|node_modules/(@firebase/(app-check|remote-config|analytics|installations|auth|firestore|functions|performance|messaging|storage|database))' } },
    { name: 'testkit-never-shipped', severity: 'error', from: { path: '^(apps/[^/]+/src|packages/[^/]+/src)', pathNot: '^packages/testkit' },
      to: { path: '^packages/testkit' } },
    { name: 'oracle-test-only', severity: 'error', comment: 'Expected answers live only in test dirs.',
      from: { path: '/src/' }, to: { path: '(/test/|/oracle/|\\.oracle\\.)' } },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(/dist/|/test/|\\.test\\.ts$|\\.prop\\.ts$)' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'browser', 'default'] },
  },
};
