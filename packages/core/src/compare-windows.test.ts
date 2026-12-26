import { describe, expect, it } from 'vitest';
import { compareWindows } from './compare-windows.ts';
import { observation, type SourceRecord } from './source-record.ts';

const src: SourceRecord = {
  source: 'search_console',
  property: 'sc-domain:example.com',
  report: 'performance_by_date',
  range: { start: '2026-08-01', end: '2026-09-28' },
  timeZone: 'UTC',
  currency: null,
  retrievedAt: '2026-09-29',
  access: 'restricted',
};

function daily(date: string, value: number | null, state: 'observed' | 'suppressed') {
  return observation({ value, state, kind: 'clicks', source: src, date });
}

describe('DC-2/DC-3 compareWindows', () => {
  it('splits the last N days into current and prior windows anchored on the latest date', () => {
    const days = [
      daily('2026-09-21', 100, 'observed'),
      daily('2026-09-22', 100, 'observed'),
      daily('2026-09-23', 100, 'observed'),
      daily('2026-09-24', 100, 'observed'),
      daily('2026-09-25', 90, 'observed'),
      daily('2026-09-26', 90, 'observed'),
      daily('2026-09-27', 90, 'observed'),
      daily('2026-09-28', 90, 'observed'),
    ];
    const r = compareWindows(days, 4);
    expect(r.current.range).toEqual({ start: '2026-09-25', end: '2026-09-28' });
    expect(r.prior.range).toEqual({ start: '2026-09-21', end: '2026-09-24' });
    expect(r.current.total).toBe(360);
    expect(r.prior.total).toBe(400);
    expect(r.current.coverage.observed).toBe(4);
  });

  it('counts coverage per DataState and never zero-fills a suppressed day', () => {
    const days = [
      daily('2026-09-25', 100, 'observed'),
      daily('2026-09-26', null, 'suppressed'),
      daily('2026-09-27', 100, 'observed'),
      daily('2026-09-28', 100, 'observed'),
    ];
    const r = compareWindows(days, 4);
    expect(r.current.coverage.observed).toBe(3);
    expect(r.current.coverage.suppressed).toBe(1);
    expect(r.current.total).toBe(300);
    expect(r.current.observedDays).toBe(3);
  });

  it('returns unavailable totals for empty input rather than zero', () => {
    const r = compareWindows([], 28);
    expect(r.current.total).toBeNull();
    expect(r.prior.total).toBeNull();
    expect(r.current.observedDays).toBe(0);
    expect(r.current.range).toEqual({ start: '', end: '' });
  });

  it('returns an unavailable total for a window with no observed day', () => {
    const r = compareWindows([daily('2026-09-28', null, 'suppressed')], 1);
    expect(r.current.total).toBeNull();
    expect(r.current.coverage.suppressed).toBe(1);
  });

  it('rejects duplicate dates instead of silently choosing one', () => {
    expect(() =>
      compareWindows([daily('2026-09-28', 1, 'observed'), daily('2026-09-28', 2, 'observed')], 1),
    ).toThrow(/unique dates/i);
  });

  it('rejects a series that mixes measure kinds', () => {
    const money = observation({
      value: 10,
      state: 'observed',
      kind: 'money',
      source: { ...src, currency: 'USD' },
      date: '2026-09-28',
    });
    expect(() => compareWindows([daily('2026-09-27', 1, 'observed'), money], 2)).toThrow(
      /one source\/metric identity/i,
    );
  });

  it('rejects a series that mixes source properties or time zones', () => {
    const other = observation({
      value: 1,
      state: 'observed',
      kind: 'clicks',
      source: { ...src, property: 'sc-domain:other.example' },
      date: '2026-09-28',
    });
    expect(() => compareWindows([daily('2026-09-27', 1, 'observed'), other], 2)).toThrow(
      /one source\/metric identity/i,
    );
  });

  it('rejects a non-calendar date and an unreasonably long window', () => {
    expect(() => compareWindows([daily('2026-02-30', 1, 'observed')], 1)).toThrow(
      /real YYYY-MM-DD/,
    );
    expect(() => compareWindows([daily('2026-09-28', 1, 'observed')], 367)).toThrow(/<= 366/);
  });

  it('rejects a non-positive window size', () => {
    expect(() => compareWindows([daily('2026-09-28', 1, 'observed')], 0)).toThrow(/days/);
  });

  it('rejects an observation with no date', () => {
    const noDate = observation({ value: 1, state: 'observed', kind: 'clicks', source: src });
    expect(() => compareWindows([noDate], 7)).toThrow(/dated/);
  });

  it('anchors on the latest date even when observations arrive out of order', () => {
    const days = [
      daily('2026-09-28', 90, 'observed'),
      daily('2026-09-25', 100, 'observed'),
      daily('2026-09-26', 100, 'observed'),
      daily('2026-09-27', 100, 'observed'),
    ];
    const r = compareWindows(days, 4);
    expect(r.current.range).toEqual({ start: '2026-09-25', end: '2026-09-28' });
    expect(r.current.observedDays).toBe(4);
  });
});
