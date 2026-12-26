import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Purity gate: nothing under packages/core/src may import node built-ins or read
 * the filesystem, network, DNS, subprocesses, environment, the clock, or randomness.
 * This test is allowed those imports because it is a *.test.ts file (excluded from
 * the scan), not shipped code.
 */

const here = dirname(fileURLToPath(import.meta.url));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

// Each rule: a label and a regex that must NOT match any non-test source line.
const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['any node: import', /from\s+['"]node:[^'"]+['"]|require\(\s*['"]node:[^'"]+['"]\s*\)/],
  ['node:fs / require fs', /\bfrom\s+['"]node:fs['"]|require\(\s*['"]fs['"]\s*\)/],
  ['node:net', /['"]node:net['"]/],
  ['node:http(s)', /['"]node:https?['"]/],
  ['node:dns', /['"]node:dns['"]/],
  ['node:child_process', /['"]node:child_process['"]/],
  ['process.env', /process\.env\b/],
  ['Date.now()', /\bDate\.now\s*\(/],
  // argument-less new Date() reads the clock; new Date(arg) is a pure converter.
  ['argument-less new Date()', /\bnew\s+Date\s*\(\s*\)/],
  ['Math.random()', /\bMath\.random\s*\(/],
  ['performance.now()', /\bperformance\.now\s*\(/],
  ['fetch(', /\bfetch\s*\(/],
];

/**
 * Strip block and line comments so prose that names a forbidden API does not
 * trip the scanner. Good enough for our own source.
 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

describe('packages/core purity', () => {
  const files = sourceFiles(here);

  it('scans a non-empty set of source files', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const [label, re] of FORBIDDEN) {
    it(`no source uses ${label}`, () => {
      const offenders: string[] = [];
      for (const file of files) {
        const text = stripComments(readFileSync(file, 'utf8'));
        text.split('\n').forEach((line, i) => {
          if (re.test(line)) offenders.push(`${file}:${i + 1} → ${line.trim()}`);
        });
      }
      expect(offenders, offenders.join('\n')).toEqual([]);
    });
  }
});
