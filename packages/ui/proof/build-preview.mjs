// Dev-only: builds packages/ui/preview with the extension's pinned vite. Usage: node packages/ui/proof/build-preview.mjs <outDir>
import { createRequire } from 'node:module';
const req = createRequire('/home/user/squaredeal/apps/extension/package.json');
const { build } = await import(req.resolve('vite'));
const react = (await import(req.resolve('@vitejs/plugin-react'))).default;
await build({ root: '/home/user/squaredeal/packages/ui/preview', base: './', plugins: [react()], logLevel: 'warn',
  build: { outDir: process.argv[2], emptyOutDir: true, modulePreload: false } });
console.log('built');
