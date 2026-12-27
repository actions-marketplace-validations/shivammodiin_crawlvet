/**
 * Example automated preview / static-build regression test using `crawlvet/sdk`.
 * Compatible with Vitest or `node:test` — zero headless browser, zero network calls for `./dist`.
 */
import { readFile } from 'node:fs/promises';
import {
  checkDirectory,
  compareReports,
  evaluatePolicy,
  resolveEffectivePolicy,
} from 'crawlvet/sdk';
import { describe, expect, it } from 'vitest';

describe('static build crawlability & indexing gate', () => {
  it('introduces zero regressions and zero coverage loss compared to the baseline snapshot', async () => {
    const baseline = JSON.parse(await readFile('./crawlvet-baseline.json', 'utf8')) as unknown;

    const current = await checkDirectory('./dist', {
      baseUrl: 'https://example.com',
      profile: 'saas',
    });

    const diff = compareReports(baseline, current, {
      label: 'ci-preview-test',
      allowTargetMapping: true,
    });

    expect(diff.comparable).toBe(true);
    expect(diff.summary.regressions).toBe(0);
    expect(diff.summary.coverageLost).toBe(0);

    const policy = resolveEffectivePolicy({ failOn: 'regression' }, undefined, 'saas');
    const verdict = evaluatePolicy(diff, policy);
    expect(verdict.shouldFail).toBe(false);
    expect(verdict.exitCode).toBe(0);
  });
});
