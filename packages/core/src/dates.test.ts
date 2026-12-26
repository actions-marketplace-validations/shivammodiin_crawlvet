import { describe, expect, it } from 'vitest';
import { addDays, compareDates, daysBetween, isValidDate, parseDate } from './dates.ts';

describe('DC-2 source-local date strings', () => {
  it('validates YYYY-MM-DD and rejects anything else', () => {
    expect(isValidDate('2026-09-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2024-02-29')).toBe(true);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('2026-09-31')).toBe(false);
    expect(isValidDate('2026-9-9')).toBe(false);
    expect(isValidDate('not-a-date')).toBe(false);
  });

  it('parses into calendar parts without any time zone', () => {
    expect(parseDate('2026-09-29')).toEqual({ year: 2026, month: 9, day: 29 });
  });

  it('adds days across month and year boundaries on the string calendar', () => {
    expect(addDays('2026-09-29', 1)).toBe('2026-09-30');
    expect(addDays('2026-09-30', 1)).toBe('2026-10-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });

  it('counts inclusive-exclusive day gaps and orders dates', () => {
    expect(daysBetween('2026-09-01', '2026-09-29')).toBe(28);
    expect(daysBetween('2026-09-29', '2026-09-01')).toBe(-28);
    expect(compareDates('2026-09-01', '2026-09-29')).toBeLessThan(0);
    expect(compareDates('2026-09-29', '2026-09-29')).toBe(0);
  });

  it('throws on an invalid date rather than silently coercing', () => {
    expect(() => parseDate('2026-02-30')).toThrow(/invalid source-local date/);
    expect(() => addDays('nope', 1)).toThrow(/invalid source-local date/);
  });
});
