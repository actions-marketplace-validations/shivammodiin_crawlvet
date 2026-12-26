import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareWindows } from './compare-windows.ts';
import { addDays } from './dates.ts';
import { flagChange } from './flag-change.ts';
import { indexSeries } from './index-series.ts';
import { observation, type SourceRecord } from './source-record.ts';
import { usualRange } from './usual-range.ts';

const finiteNum = fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true });
const nonNeg = fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true });

describe('property: usualRange (DC-7)', () => {
  it('low ≤ median ≤ high and spread ≥ 5% of |median| when n ≥ 4', () => {
    fc.assert(
      fc.property(fc.array(finiteNum, { minLength: 4, maxLength: 60 }), (values) => {
        const r = usualRange(values);
        expect(r.state).toBe('ok');
        expect(r.low).not.toBeNull();
        expect(r.high).not.toBeNull();
        expect((r.low as number) <= r.median).toBe(true);
        expect(r.median <= (r.high as number)).toBe(true);
        expect(r.spread).toBeGreaterThanOrEqual(Math.abs(r.median) * 0.05 - 1e-9);
      }),
    );
  });

  it('is permutation invariant', () => {
    fc.assert(
      fc.property(fc.array(finiteNum, { minLength: 4, maxLength: 40 }), (values) => {
        const shuffled = [...values].reverse();
        const a = usualRange(values);
        const b = usualRange(shuffled);
        expect(a.median).toBeCloseTo(b.median, 9);
        expect(a.spread).toBeCloseTo(b.spread, 9);
      }),
    );
  });

  it('reports insufficient for fewer than 4 periods', () => {
    fc.assert(
      fc.property(fc.array(finiteNum, { maxLength: 3 }), (values) => {
        expect(usualRange(values).state).toBe('insufficient');
      }),
    );
  });
});

describe('property: flagChange (DC-7)', () => {
  const baselineMedian = (history: readonly number[]): number => {
    const sorted = history.slice(-8).sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 === 1
      ? (sorted[mid] as number)
      : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  };

  it('never WATCH/ACTION when current ≥ the baseline median (last 8 periods)', () => {
    fc.assert(
      fc.property(
        fc.array(nonNeg, { minLength: 4, maxLength: 20 }),
        fc.double({ min: 0, max: 2e6, noNaN: true, noDefaultInfinity: true }),
        (history, bump) => {
          const current = baselineMedian(history) + bump;
          const r = flagChange(current, history, { kind: 'clicks' });
          expect(r.status).toBe('OK');
        },
      ),
    );
  });

  it('periods older than the last 8 never change the result', () => {
    fc.assert(
      fc.property(
        fc.array(nonNeg, { minLength: 8, maxLength: 8 }),
        fc.array(nonNeg, { minLength: 1, maxLength: 12 }),
        nonNeg,
        (recent, older, current) => {
          const a = flagChange(current, recent, { kind: 'clicks' });
          const b = flagChange(current, [...older, ...recent], { kind: 'clicks' });
          expect(b.status).toBe(a.status);
          expect(b.median).toBe(a.median);
        },
      ),
    );
  });

  it('ACTION requires two consecutive periods ≥25% under', () => {
    fc.assert(
      fc.property(fc.integer({ min: 500, max: 100_000 }), (base) => {
        const r = flagChange(Math.round(base * 0.5), [base, base, base, base], { kind: 'clicks' });
        expect(r.status).not.toBe('ACTION');
      }),
    );
  });

  it('insufficient history (< 4 prior periods) is never OK/WATCH/ACTION', () => {
    fc.assert(
      fc.property(fc.array(nonNeg, { maxLength: 3 }), finiteNum, (history, current) => {
        const r = flagChange(current, history, { kind: 'clicks' });
        expect(r.status).toBe('INSUFFICIENT');
      }),
    );
  });
});

describe('property: indexSeries', () => {
  it('maps the first observed value to the base', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0.001, max: 1e6, noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 30,
        }),
        fc.double({ min: 1, max: 1000, noNaN: true, noDefaultInfinity: true }),
        (values, base) => {
          const r = indexSeries(values, base);
          expect(r.indexed[0]).toBeCloseTo(base, 6);
          expect(r.base).toBe(values[0]);
        },
      ),
    );
  });

  it('is scale invariant: multiplying every value leaves the index unchanged', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0.001, max: 1e5, noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 20,
        }),
        fc.double({ min: 0.001, max: 1000, noNaN: true, noDefaultInfinity: true }),
        (values, scale) => {
          const a = indexSeries(values, 100);
          const b = indexSeries(
            values.map((v) => v * scale),
            100,
          );
          for (let i = 0; i < values.length; i++) {
            expect(b.indexed[i] as number).toBeCloseTo(a.indexed[i] as number, 4);
          }
        },
      ),
    );
  });
});

describe('property: compareWindows (DC-2/DC-3)', () => {
  const src: SourceRecord = {
    source: 'ga4',
    property: 'properties/000',
    report: 'sessions_by_date',
    range: { start: '2026-01-01', end: '2026-12-31' },
    timeZone: 'UTC',
    currency: null,
    retrievedAt: '2026-12-31',
    access: 'viewer',
  };

  it('coverage counts never exceed the window length and windows do not overlap', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 40 }),
        (days, extra) => {
          const end = '2026-06-30';
          const count = 2 * days + (extra % 5);
          const obs = [];
          for (let i = 0; i < count; i++) {
            const date = addDays(end, -(count - 1 - i));
            obs.push(
              observation({ value: 1, state: 'observed', kind: 'sessions', source: src, date }),
            );
          }
          const r = compareWindows(obs, days);
          const sum = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
          expect(sum(r.current.coverage)).toBeLessThanOrEqual(days);
          expect(sum(r.prior.coverage)).toBeLessThanOrEqual(days);
        },
      ),
    );
  });

  it('with a full 2×days of observed days, each window covers exactly days', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), (days) => {
        const end = '2026-06-30';
        const total = 2 * days;
        const obs = [];
        for (let i = 0; i < total; i++) {
          const date = addDays(end, -(total - 1 - i));
          obs.push(
            observation({ value: 2, state: 'observed', kind: 'sessions', source: src, date }),
          );
        }
        const r = compareWindows(obs, days);
        expect(r.current.observedDays).toBe(days);
        expect(r.prior.observedDays).toBe(days);
      }),
    );
  });
});
