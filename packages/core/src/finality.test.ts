import { describe, expect, it } from 'vitest';
import { finalityFor } from './finality.ts';

describe('DC-5 finalityFor — age-based preliminary/stable', () => {
  it('is preliminary for days less than 3 days old (any source)', () => {
    expect(finalityFor('search_console', '2026-09-29', '2026-09-29')).toBe('preliminary');
    expect(finalityFor('search_console', '2026-09-28', '2026-09-29')).toBe('preliminary');
    expect(finalityFor('search_console', '2026-09-27', '2026-09-29')).toBe('preliminary');
  });

  it('is stable once a non-money day is at least 3 days old', () => {
    expect(finalityFor('search_console', '2026-09-26', '2026-09-29')).toBe('stable');
    expect(finalityFor('ga4', '2026-01-01', '2026-09-29')).toBe('stable');
  });

  it('never marks a non-money source finalized', () => {
    expect(finalityFor('ga4', '2020-01-01', '2026-09-29')).toBe('stable');
  });

  it('treats a future date defensively as preliminary', () => {
    expect(finalityFor('search_console', '2026-10-01', '2026-09-29')).toBe('preliminary');
  });
});

describe('DC-5 finalityFor — ads money finalization (≥3 days old AND asOf ≥ 4th of next month)', () => {
  it('stays estimated within the same month', () => {
    expect(finalityFor('adsense', '2026-09-01', '2026-09-29')).toBe('stable');
    expect(finalityFor('adsense', '2026-09-28', '2026-09-29')).toBe('preliminary');
  });

  it('(09-30, 10-01) is preliminary — 1 day old', () => {
    expect(finalityFor('adsense', '2026-09-30', '2026-10-01')).toBe('preliminary');
  });

  it('(09-30, 10-03) is stable — ≥3 days old but asOf before the 4th', () => {
    expect(finalityFor('adsense', '2026-09-30', '2026-10-03')).toBe('stable');
  });

  it('(09-30, 10-04) is finalized — ≥3 days old and asOf on the 4th of the next month', () => {
    expect(finalityFor('adsense', '2026-09-30', '2026-10-04')).toBe('finalized');
  });

  it('(08-10, 09-29) is finalized — a full month later, well past the 4th', () => {
    expect(finalityFor('adsense', '2026-08-10', '2026-09-29')).toBe('finalized');
  });

  it('is finalized two or more months later regardless of the day of month', () => {
    expect(finalityFor('adsense', '2026-07-15', '2026-09-02')).toBe('finalized');
  });

  it('(12-31, 01-04 next year) is finalized across the year rollover', () => {
    expect(finalityFor('adsense', '2026-12-31', '2027-01-04')).toBe('finalized');
  });
});
