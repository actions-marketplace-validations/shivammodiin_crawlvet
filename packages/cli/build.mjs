import { build } from 'esbuild';

// Runtime packages stay external so ESM bundles never try to inline CommonJS
// parser internals. They are declared in this package's dependencies and are
// therefore installed for every consumer (npx, global install, or workspace).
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
