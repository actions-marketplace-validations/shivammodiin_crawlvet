import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const pkgDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(pkgDir, 'dist');
const schemasOutDir = path.join(pkgDir, 'schemas');
const repoSchemasDir = path.resolve(pkgDir, '..', '..', 'schemas');

// Runtime packages stay external so ESM bundles never try to inline CommonJS
// parser internals. They are declared in this package's dependencies and are
// therefore installed for every consumer (npx, global install, or workspace).
const external = ['undici', 'htmlparser2', 'fast-xml-parser', 'ipaddr.js', 'robots-parser'];
const schemaFiles = ['config.v1.schema.json', 'diff.v1.schema.json', 'report.v3.schema.json'];

rmSync(distDir, { recursive: true, force: true });
rmSync(schemasOutDir, { recursive: true, force: true });

await build({
  absWorkingDir: pkgDir,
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

await build({
  absWorkingDir: pkgDir,
  entryPoints: ['src/sdk.ts'],
  outfile: 'dist/sdk.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external,
  legalComments: 'none',
  logLevel: 'info',
});

mkdirSync(schemasOutDir, { recursive: true });
for (const file of schemaFiles) {
  cpSync(path.join(repoSchemasDir, file), path.join(schemasOutDir, file));
}
