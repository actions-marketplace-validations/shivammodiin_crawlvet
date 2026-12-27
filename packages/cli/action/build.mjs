import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const actionDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(actionDir, '..', '..', '..');
const distDir = path.join(actionDir, 'dist');
const outfile = path.join(distDir, 'run.mjs');

const NODE_BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

const result = await build({
  absWorkingDir: repoRoot,
  entryPoints: [path.join(actionDir, 'run.mjs')],
  outfile,
  bundle: true,
  minify: true,
  treeShaking: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: [],
  metafile: true,
  legalComments: 'none',
  banner: {
    js: [
      '#!/usr/bin/env node',
      '// CrawlVet GitHub Action Runner | MIT License | https://github.com/shivammodiin/crawlvet',
      "import { createRequire as __cvCreateRequire } from 'node:module';",
      'const require = __cvCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  logLevel: 'info',
});

// Normalize line endings to strict LF and verify shebang + zero CR bytes.
const raw = readFileSync(outfile, 'utf8');
const normalized = raw.replace(/\r\n/g, '\n');
if (normalized.includes('\r')) {
  throw new Error('Bundled action output contains bare CR (\\r) bytes.');
}
if (!normalized.startsWith('#!/usr/bin/env node\n')) {
  throw new Error('Bundled action output must start with #!/usr/bin/env node\\n.');
}
if (/^#!/m.test(normalized.slice('#!/usr/bin/env node\n'.length))) {
  throw new Error('Bundled action output contains a duplicate shebang.');
}
if (normalized !== raw) {
  writeFileSync(outfile, normalized, 'utf8');
}

// Verify zero external non-node: imports via esbuild metafile.
const outputKey = Object.keys(result.metafile.outputs).find(
  (key) => path.resolve(repoRoot, key) === outfile,
);
if (!outputKey) {
  throw new Error(`Could not locate bundled output in esbuild metafile for ${outfile}.`);
}
const externalImports = result.metafile.outputs[outputKey].imports.filter(
  (entry) => entry.external,
);
const nonNodeImports = externalImports.filter((entry) => !NODE_BUILTINS.has(entry.path));
if (nonNodeImports.length > 0) {
  const names = nonNodeImports.map((entry) => entry.path).join(', ');
  throw new Error(`Bundled action must have 0 non-node: external imports; found: ${names}`);
}

const crCount = readFileSync(outfile).filter((byte) => byte === 0x0d).length;
const sizeBytes = statSync(outfile).size;
console.log(
  `Built ${path.relative(repoRoot, outfile)}: ${sizeBytes} bytes, ${externalImports.length} node: imports, ${nonNodeImports.length} non-node: imports, ${crCount} CR bytes.`,
);
