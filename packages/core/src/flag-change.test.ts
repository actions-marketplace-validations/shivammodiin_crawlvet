import { describe, expect, it } from 'vitest';
import { flagChange } from './flag-change.ts';
import { usualRange } from './usual-range.ts';

describe('DC-7 flagChange — OK', () => {
  it('is OK when current is at or above the median', () => {
    const r = flagChange(2100, [2000, 2000, 2000, 2000], { kind: 'clicks' });
    expect(r.status).toBe('OK');
  });

  it('distinguishes a below-band observation from an alert without shifting the boundary', () => {
    const history = [614, 614, 614, 614, 614, 614, 614];
    const band = usualRange(history);
    expect(band.low).toBeCloseTo(584.76, 2);
    expect(band.high).toBeCloseTo(644.7, 2);
    expect(flagChange(575, history, { kind: 'page_views' })).toEqual({
      status: 'OK',
      reasons: ['below the usual range; no alert threshold met'],
      median: 614,
      n: history.length,
    });

    const variable = [470, 520, 560, 614, 668, 705, 746];
    const low = usualRange(variable).low;
    if (low === null) throw new Error('expected a range');
    expect(flagChange(low, variable, { kind: 'page_views' }).reasons).toEqual([
      'within the usual range',
    ]);
  });

  it('reports INSUFFICIENT (never OK) on fewer than 4 prior periods', () => {
    const r = flagChange(500, [2000, 2000], { kind: 'clicks' });
    expect(r.status).toBe('INSUFFICIENT');
    expect(r.reasons.join(' ')).toMatch(/insufficient/i);
  });

  it('describes a spike without turning it into a decline alert', () => {
    const history = [614, 614, 614, 614, 614, 614, 614];
    for (const current of [645, 1100, 100_000]) {
      expect(flagChange(current, history, { kind: 'page_views' })).toEqual({
        status: 'OK',
        reasons: ['above the usual range; no alert threshold met'],
        median: 614,
        n: history.length,
      });
    }
  });

  it('uses inclusive edges on both sides, including when a small drop is under the floor', () => {
    const history = [614, 614, 614, 614, 614, 614, 614];
    const { low, high } = usualRange(history);
    if (low === null || high === null) throw new Error('expected both range limits');
    for (const current of [low, low + 0.001, 614, high - 0.001, high]) {
      const result = flagChange(current, history, { kind: 'page_views' });
      expect(result.status).toBe('OK');
      expect(result.reasons[0]).toMatch(/^within the usual range/);
    }
    const below = flagChange(low - 0.001, history, { kind: 'page_views' });
    expect(below.status).toBe('OK');
    expect(below.reasons).toEqual([
      'below the usual range; drop is under the alert floor for page views',
    ]);
    expect(flagChange(high + 0.001, history, { kind: 'page_views' }).reasons).toEqual([
      'above the usual range; no alert threshold met',
    ]);
  });

  it('keeps zero on the zero-width band, and never offers a band without history', () => {
    const kind = 'sessions';
    expect(flagChange(0, [0, 0, 0, 0], { kind }).reasons).toEqual(['within the usual range']);
    expect(flagChange(1, [0, 0, 0, 0], { kind }).reasons[0]).toMatch(/^above the usual range/);
    expect(flagChange(1, [0, 0, 0], { kind }).status).toBe('INSUFFICIENT');
  });

  it('reports INSUFFICIENT on an empty history', () => {
    const r = flagChange(500, [], { kind: 'clicks' });
    expect(r.status).toBe('INSUFFICIENT');
  });
});

describe('DC-7 flagChange — WATCH', () => {
  it('WATCH when below the lowest prior period AND >=15% under the median', () => {
    const r = flagChange(1600, [2000, 2000, 2000, 2000], { kind: 'clicks' });
    expect(r.status).toBe('WATCH');
    expect(r.reasons.join(' ')).toMatch(/15%|lowest|under/i);
  });

  it('is OK when under the median but not below the lowest prior period', () => {
    const r = flagChange(1600, [1400, 2000, 2200, 2400], { kind: 'clicks' });
    expect(r.status).toBe('OK');
  });

  it('is only WATCH when a single period is >=25% under (not two in a row)', () => {
    const r = flagChange(1400, [2000, 2000, 2000, 2000], { kind: 'clicks' });
    expect(r.status).toBe('WATCH');
  });
});

describe('DC-7 flagChange — ACTION', () => {
  it('ACTION when >=25% under the median for two periods in a row', () => {
    const r = flagChange(1400, [2000, 2000, 2000, 1400], { kind: 'clicks' });
    expect(r.status).toBe('ACTION');
    expect(r.reasons.join(' ')).toMatch(/25%|two|row/i);
  });
});

describe('DC-7 flagChange — floors', () => {
  it('ignores click drops under 100 clicks/week', () => {
    const r = flagChange(20, [90, 90, 90, 90], { kind: 'clicks' });
    expect(r.status).toBe('OK');
    expect(r.reasons.join(' ')).toMatch(/floor/i);
  });

  it('ignores money drops under max(15 currency units/week, 5%)', () => {
    const r = flagChange(88, [100, 100, 100, 100], { kind: 'money', currency: 'USD' });
    expect(r.status).toBe('OK');
  });

  it('flags money drops once they clear the 15 and 5% floors', () => {
    const r = flagChange(800, [1000, 1000, 1000, 1000], { kind: 'money', currency: 'USD' });
    expect(r.status).toBe('WATCH');
  });

  it('uses a 5%-only floor for sessions/impressions (no absolute floor)', () => {
    expect(flagChange(850, [1000, 1000, 1000, 1000], { kind: 'sessions' }).status).toBe('WATCH');
    expect(flagChange(970, [1000, 1000, 1000, 1000], { kind: 'sessions' }).status).toBe('OK');
  });
});

describe('DC-7 flagChange — per-week floors scale by periodDays/7', () => {
  it('scales the click floor for a 28-day window (400 clicks)', () => {
    const r = flagChange(4650, [5000, 5000, 5000, 5000], { kind: 'clicks', periodDays: 28 });
    expect(r.status).toBe('OK');
    expect(r.reasons.join(' ')).toMatch(/floor/i);
  });

  it('flags a 28-day click drop once it clears the scaled 400-click floor', () => {
    const r = flagChange(4000, [5000, 5000, 5000, 5000], { kind: 'clicks', periodDays: 28 });
    expect(r.status).toBe('WATCH');
  });

  it('scales the money floor for a 28-day window (60 units)', () => {
    const r = flagChange(950, [1000, 1000, 1000, 1000], {
      kind: 'money',
      currency: 'USD',
      periodDays: 28,
    });
    expect(r.status).toBe('OK');
  });
});

describe('DC-7 flagChange — defensive guards and baseline window', () => {
  it('never divides by a zero median', () => {
    const r = flagChange(-50, [0, 0, 0, 0], { kind: 'sessions' });
    expect(r.status).toBe('OK');
    expect(Number.isFinite(r.median)).toBe(true);
  });

  it('ignores prior periods older than the last 8 by default', () => {
    const history = [100000, 100000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000];
    const r = flagChange(1000, history, { kind: 'clicks' });
    expect(r.median).toBe(1000);
    expect(r.n).toBe(8);
  });

  it('decides WATCH against the capped window, not the full history', () => {
    const history = [500, 3000, 2000, 2000, 2000, 2000, 2000, 2000, 2000];
    const r = flagChange(1600, history, { kind: 'clicks' });
    expect(r.status).toBe('WATCH');
    expect(r.n).toBe(8);
  });

  it('honours an explicit maxPeriods option', () => {
    const history = [5000, 5000, 5000, 1000, 1000, 1000, 1000];
    const r = flagChange(1000, history, { kind: 'clicks', maxPeriods: 4 });
    expect(r.median).toBe(1000);
    expect(r.n).toBe(4);
  });

  it('uses the whole history when it is at most 8 periods long', () => {
    const r = flagChange(2100, [2000, 2000, 2000, 2000, 2000], { kind: 'clicks' });
    expect(r.n).toBe(5);
  });

  it('flags sustained multi-week slow-bleed erosion via CUSUM before hitting -15%', () => {
    const r = flagChange(860, [1000, 1000, 1000, 1000, 910, 890, 870], { kind: 'clicks' });
    expect(r.status).toBe('WATCH');
    expect(r.reasons.join(' ')).toMatch(/sustained downward drift/i);
  });
});
