import { build } from 'esbuild';

// Runtime packages stay external so the ESM bundle never inlines CommonJS
// parser internals. They are declared in dependencies and installed for every
// consumer (npx, global install, or workspace).
const external = ['undici', 'htmlparser2', 'fast-xml-parser', 'ipaddr.js', 'robots-parser'];

await build({
  entryPoints: ['src/bin.ts'],
  outfile: 'dist/bin.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: '#!/usr/bin/env node' },
  external,
  legalComments: 'none',
  logLevel: 'info',
});
