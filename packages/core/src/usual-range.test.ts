import { describe, expect, it } from 'vitest';
import { usualRange } from './usual-range.ts';

describe('DC-7 usualRange', () => {
  it('reports insufficient (with no band) when fewer than 4 periods', () => {
    const r = usualRange([10, 12, 11]);
    expect(r.state).toBe('insufficient');
    expect(r.n).toBe(3);
    expect(r.low).toBeNull();
    expect(r.high).toBeNull();
  });

  it('computes the median and multiplicative log-space spread for positive 4+ periods', () => {
    const r = usualRange([5, 3, 1, 4, 2]);
    expect(r.state).toBe('ok');
    expect(r.n).toBe(5);
    expect(r.median).toBe(3);
    const expectedSigma = 1.4826 * Math.log(3 / 2);
    expect(r.low).toBeCloseTo(3 * Math.exp(-expectedSigma), 4);
    expect(r.high).toBeCloseTo(3 * Math.exp(expectedSigma), 4);
    expect(r.spread).toBeCloseTo(3 * Math.exp(expectedSigma) - 3, 4);
  });

  it('keeps non-negative skewed spikes bounded at >= 0 in log space', () => {
    const r = usualRange([10, 12, 80, 120]);
    expect(r.state).toBe('ok');
    expect(r.low).not.toBeNull();
    expect((r.low as number) > 0).toBe(true);
    expect((r.high as number) > r.median).toBe(true);
  });

  it('floors the spread at 5% of the median when the data barely moves', () => {
    const r = usualRange([200, 200, 200, 200]);
    expect(r.median).toBe(200);
    expect(r.spread).toBeCloseTo(10, 6);
    expect(r.low).toBeCloseTo(200 / 1.05, 4);
    expect(r.high).toBeCloseTo(210, 6);
  });

  it('uses the absolute median for the 5% floor and never returns NaN', () => {
    const r = usualRange([0, 0, 0, 0]);
    expect(r.median).toBe(0);
    expect(r.spread).toBe(0);
    expect(Number.isNaN(r.low ?? Number.NaN)).toBe(false);
  });

  it('is unaffected by input order (median of even n averages the middle two)', () => {
    const r = usualRange([10, 20, 30, 40]);
    expect(r.median).toBe(25);
  });
});
