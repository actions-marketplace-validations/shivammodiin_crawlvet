import { describe, expect, it } from 'vitest';
import { indexSeries } from './index-series.ts';

describe('indexSeries (indexed figures)', () => {
  it('maps the first observed value to the base and scales the rest', () => {
    const r = indexSeries([200, 300, 100], 100);
    expect(r.base).toBe(200);
    expect(r.indexed).toEqual([100, 150, 50]);
  });

  it('skips leading missing periods to find the base, keeping nulls null', () => {
    const r = indexSeries([null, 50, 100], 100);
    expect(r.base).toBe(50);
    expect(r.indexed).toEqual([null, 100, 200]);
  });

  it('refuses a zero or missing base explicitly (never Infinity or NaN)', () => {
    const zero = indexSeries([0, 5, 10], 100);
    expect(zero.base).toBeNull();
    expect(zero.indexed).toEqual([null, null, null]);

    const allMissing = indexSeries([null, null], 100);
    expect(allMissing.base).toBeNull();
    expect(allMissing.indexed).toEqual([null, null]);
  });

  it('honours a custom base and never emits NaN/Infinity', () => {
    const r = indexSeries([10, 20], 1000);
    expect(r.indexed).toEqual([1000, 2000]);
    for (const v of r.indexed) {
      expect(v === null || Number.isFinite(v)).toBe(true);
    }
  });
});
