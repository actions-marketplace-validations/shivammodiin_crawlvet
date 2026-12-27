import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const pkgDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(pkgDir, 'dist');

// Runtime packages stay external so the ESM bundle never inlines CommonJS
// parser internals. They are declared in dependencies and installed for every
// consumer (npx, global install, or workspace).
const external = ['undici', 'htmlparser2', 'fast-xml-parser', 'ipaddr.js', 'robots-parser'];

export function normalizeLf(text) {
  return text.replace(/\r\n?/g, '\n');
}

export function normalizeFileToLf(filePath) {
  const normalized = normalizeLf(readFileSync(filePath, 'utf8'));
  if (normalized.includes('\r')) {
    throw new Error(`CR byte remained after LF normalization: ${filePath}`);
  }
  writeFileSync(filePath, normalized, 'utf8');
  return normalized;
}

export function assertBinShebang(filePath, content) {
  const text = content ?? readFileSync(filePath, 'utf8');
  if (!text.startsWith('#!/usr/bin/env node\n')) {
    throw new Error(`MCP binary must start with '#!/usr/bin/env node\\n': ${filePath}`);
  }
  if (text.includes('\r')) {
    throw new Error(`MCP binary contains CR bytes: ${filePath}`);
  }
}

export async function runBuild() {
  rmSync(distDir, { recursive: true, force: true });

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
    entryPoints: ['src/index.ts'],
    outfile: 'dist/index.js',
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external,
    legalComments: 'none',
    logLevel: 'info',
  });

  const binPath = path.join(distDir, 'bin.js');
  const binText = normalizeFileToLf(binPath);
  assertBinShebang(binPath, binText);
  normalizeFileToLf(path.join(distDir, 'index.js'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runBuild();
}
