import { describe, expect, it } from 'vitest';
import {
  CHECK_COUNT,
  CHECK_DOMAINS,
  CHECK_IDS,
  CHECK_REGISTRY,
  CHECK_SET_VERSION,
  checkCoverage,
  checkDefinition,
  checkDomainLabel,
  checkVerdict,
  LEGACY_CHECK_COUNT,
  LEGACY_CHECK_SET_VERSION,
} from './index.ts';

const passing = CHECK_IDS.map((id) => ({
  id,
  status: 'PASS',
  evidence: [`Synthetic observation #${id}`],
}));
const legacy = passing.slice(0, LEGACY_CHECK_COUNT);

describe('versioned check registry and evidence', () => {
  it('is version v3 with 20 stable IDs 1..20 and unique keys across four domains', () => {
    expect(CHECK_SET_VERSION).toBe('v3');
    expect(LEGACY_CHECK_SET_VERSION).toBe('v2');
    expect(CHECK_COUNT).toBe(20);
    expect(CHECK_IDS).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(new Set(CHECK_REGISTRY.map((item) => item.key)).size).toBe(CHECK_COUNT);
    expect(new Set(CHECK_REGISTRY.map((item) => item.domain))).toEqual(
      new Set(Object.keys(CHECK_DOMAINS)),
    );
    for (const item of CHECK_REGISTRY) {
      expect(checkDefinition(item.id)).toBe(item);
      expect(checkDomainLabel(item.id)).toBe(CHECK_DOMAINS[item.domain]);
      expect(Object.isFrozen(item)).toBe(true);
    }
    expect(checkDefinition(99)).toBeUndefined();
    expect(checkDomainLabel(99)).toBe('Unrecognized');
  });

  it('carries the v3 titles for checks 3 and 18', () => {
    expect(checkDefinition(3)?.title).toBe('robots.txt reachable; search & ad bots allowed');
    expect(checkDefinition(18)?.title).toBe('Server TTFB & payload');
  });

  it('distinguishes completion from a clean result', () => {
    expect(checkCoverage(passing, CHECK_SET_VERSION)).toMatchObject({
      complete: true,
      allClear: true,
      ran: CHECK_COUNT,
    });
    const warning = passing.map((row) => (row.id === 19 ? { ...row, status: 'WARN' } : row));
    expect(checkCoverage(warning, CHECK_SET_VERSION)).toMatchObject({
      complete: true,
      allClear: false,
    });
  });

  it('retains old and untagged historical evidence without promoting it', () => {
    for (const version of [undefined, LEGACY_CHECK_SET_VERSION]) {
      expect(checkCoverage(legacy, version)).toMatchObject({
        version: LEGACY_CHECK_SET_VERSION,
        ran: LEGACY_CHECK_COUNT,
        total: CHECK_COUNT,
        complete: false,
        allClear: false,
      });
    }
  });

  it('requires a nonblank observation for each affirmative result, including applicability', () => {
    for (const evidence of [undefined, null, [], [''], [' ', '\t'], [false], 'status 200']) {
      for (const status of ['PASS', 'NOT_APPLICABLE']) {
        const row = { id: 1, status, evidence };
        expect(checkVerdict(row)).toBe('UNKNOWN');
        expect(checkCoverage([row, ...passing.slice(1)], CHECK_SET_VERSION)).toMatchObject({
          current: true,
          reported: CHECK_COUNT,
          ran: CHECK_COUNT - 1,
          missingIds: [1],
          invalid: false,
          complete: false,
          allClear: false,
        });
      }
    }
    expect(
      checkCoverage(
        CHECK_IDS.map((id) => ({ id, status: 'PASS' })),
        CHECK_SET_VERSION,
      ),
    ).toMatchObject({ ran: 0, reported: CHECK_COUNT, allClear: false });
  });

  it('keeps evidence-free adverse results and historical rows readable without credit', () => {
    for (const status of ['FAIL', 'WARN', 'UNKNOWN'] as const) {
      const row = { id: 1, status, evidence: [] };
      expect(checkVerdict(row)).toBe(status);
      expect(checkCoverage([row, ...passing.slice(1)], CHECK_SET_VERSION)).toMatchObject({
        reported: CHECK_COUNT,
        missingIds: [1],
        complete: false,
        allClear: false,
      });
    }
    const old = legacy.map(({ id, status }) => ({ id, status }));
    expect(checkCoverage(old)).toMatchObject({
      version: LEGACY_CHECK_SET_VERSION,
      reported: LEGACY_CHECK_COUNT,
      ran: 0,
      invalid: false,
      current: false,
      complete: false,
      allClear: false,
    });
  });

  it('rejects ambiguous evidence even if counters appear complete', () => {
    for (const rows of [
      [...passing, { id: 1, status: 'PASS' }],
      [...passing.slice(1), { id: 99, status: 'PASS' }],
      [...passing.slice(1), { id: 1, status: 'UNKNOWN' }],
      [...passing.slice(1), { id: 1, status: 'UNSUPPORTED' }],
      passing.map((row) => ({ ...row, status: 'NOT_APPLICABLE' })),
    ])
      expect(checkCoverage(rows, CHECK_SET_VERSION).allClear).toBe(false);
    for (const marker of [undefined, null, 'future', LEGACY_CHECK_SET_VERSION]) {
      expect(checkCoverage(passing, marker).allClear).toBe(false);
    }
  });
});
