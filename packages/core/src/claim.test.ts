import { describe, expect, it } from 'vitest';
import { finding, isAllClear, RETENTION_CLASSES, retentionMaxDays } from './claim.ts';

describe('DC-12 finding shape', () => {
  it('carries evidence, notChecked and alternatives, defaulting to empty arrays', () => {
    const f = finding({
      status: 'WATCH',
      statement: 'Clicks are below the usual range for this section.',
    });
    expect(f.status).toBe('WATCH');
    expect(f.evidence).toEqual([]);
    expect(f.notChecked).toEqual([]);
    expect(f.alternatives).toEqual([]);
  });

  it('preserves supplied evidence, gaps and alternatives', () => {
    const f = finding({
      status: 'ACTION',
      statement: 'The ads.txt line for the detected publisher is missing (re-checked).',
      evidence: [{ source: 'checker', detail: 'ads.txt 200; line absent', date: '2026-09-29' }],
      notChecked: ['ad impression data'],
      alternatives: ['a CDN cache served a stale ads.txt'],
    });
    expect(f.evidence).toHaveLength(1);
    expect(f.notChecked).toEqual(['ad impression data']);
    expect(f.alternatives).toHaveLength(1);
  });

  it('DC-12: never reads as all-clear unless every check ran on fresh data', () => {
    expect(isAllClear({ ran: 8, total: 8, anyStale: false })).toBe(true);
    expect(isAllClear({ ran: 7, total: 8, anyStale: false })).toBe(false);
    expect(isAllClear({ ran: 8, total: 8, anyStale: true })).toBe(false);
  });
});

describe('DC-11 retention classes', () => {
  it('lists the contract classes and their max retention in days', () => {
    expect([...RETENTION_CLASSES]).toEqual([
      'raw_export',
      'forwarded_notice',
      'derived_weekly',
      'working_file',
      'invoice',
      'ordinary_correspondence',
    ]);
    expect(retentionMaxDays('raw_export')).toBe(30);
    expect(retentionMaxDays('forwarded_notice')).toBe(30);
    expect(retentionMaxDays('ordinary_correspondence')).toBe(365);
    // Legal/active-life classes have no fixed cap.
    expect(retentionMaxDays('invoice')).toBeNull();
    expect(retentionMaxDays('derived_weekly')).toBeNull();
  });
});
