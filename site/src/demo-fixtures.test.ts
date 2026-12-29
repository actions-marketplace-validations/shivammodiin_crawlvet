import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { expect, it } from 'vitest';
import { parseRobotsTxt } from '../../packages/checker/src/parsers/robots.ts';
import { compareReports } from '../../packages/diff/src/index.ts';
import { DEMO_SCENARIOS, MIGRATION_TRAP_AFTER, MIGRATION_TRAP_BEFORE } from './demo-fixtures.ts';

const ajv = new Ajv2020({ allErrors: true });
formats.default(ajv);
const schema = new URL('../../schemas/report.v3.schema.json', import.meta.url);
const validate = ajv.compile(JSON.parse(readFileSync(schema, 'utf8')));

for (const scenario of DEMO_SCENARIOS) {
  for (const side of ['before', 'after'] as const) {
    it(`${scenario.id} ${side} matches the v3 schema and result counts`, () => {
      const report = scenario[side];
      const valid = validate(report);
      expect(valid, ajv.errorsText(validate.errors)).toBe(true);
      expect(new Set(report.results.map((r) => r.id)).size).toBe(20);
      const count = (status: string) => report.results.filter((r) => r.status === status).length;
      const pass = count('PASS');
      const warn = count('WARN');
      const fail = count('FAIL');
      expect(report.summary).toEqual({
        total: 20,
        observed: pass + warn + fail,
        pass,
        warn,
        fail,
        unknown: count('UNKNOWN'),
        notApplicable: count('NOT_APPLICABLE'),
        attention: warn + fail,
      });
    });
  }
}

it('distinguishes migration warnings from lost analytics coverage', () => {
  const before = MIGRATION_TRAP_BEFORE;
  const after = MIGRATION_TRAP_AFTER;
  expect(before.canonicalization.http).toBe('redirect-to-canonical');
  expect(after.canonicalization.http).toBe('redirect-elsewhere');
  const diff = compareReports(before, after);
  expect(diff.comparable).toBe(true);
  expect(diff.summary).toMatchObject({ regressions: 5, coverageLost: 1, improvements: 0 });
  const regressions = diff.changes.filter((c) => c.classification === 'REGRESSION');
  expect(regressions.map((c) => [c.checkId, c.to])).toEqual(
    [2, 3, 7, 14, 15].map((id) => [id, 'WARN']),
  );
  expect(diff.changes.find((c) => c.checkId === 11)?.classification).toBe('COVERAGE_LOST');
  expect(after.results.find((r) => r.id === 11)?.unknownReason).toBe('js');
});

it('matches the migration wildcard and named exceptions against the live checker parser', () => {
  const policy = parseRobotsTxt(
    'User-agent: *\nDisallow: /\n\nUser-agent: CrawlVet-check\nAllow: /',
  );
  const { robots, pages } = MIGRATION_TRAP_AFTER;
  expect(robots.ourFetchAllowedHome).toBe(policy.isAllowed('/', 'CrawlVet-check'));
  const paths = pages.map((p) => new URL(p.requested).pathname);
  expect(robots.bots).toHaveLength(10);
  expect(robots.traces).toHaveLength(10 * paths.length);
  for (const bot of robots.bots ?? []) {
    expect(Object.keys(bot.allowedPaths ?? {}).sort()).toEqual([...paths].sort());
    for (const path of paths) {
      const allowed = policy.isAllowedFor(bot.bot, path);
      expect(bot.allowedPaths?.[path]).toBe(allowed);
      const trace = robots.traces?.find((t) => t.bot === bot.bot && t.path === path);
      expect(trace?.allowed).toBe(allowed);
      expect(trace?.matchedGroup).toBe(allowed ? null : '*');
      expect(trace?.winningRule?.line).toBe(allowed ? undefined : 2);
    }
  }
});
