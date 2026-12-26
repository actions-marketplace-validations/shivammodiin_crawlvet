/**
 * DC-7 — the "usual range" for a metric over its comparable prior periods.
 *
 * Non-negative revenue and traffic series are right-skewed: an additive linear band can project a
 * negative lower bound after a single viral spike. When `values` are non-negative (`min >= 0` with
 * `median > 0`), the spread is computed in log space (`log(x)` when strictly positive, or
 * `log1p(x)` when zeros are present) using `1.4826 * MAD_log` floored to keep `spread >= 5 %` of
 * the median, giving a strictly non-negative multiplicative band `[low, high]`. Zero medians or
 * negative values fall back to additive linear MAD cleanly.
 *
 * With fewer than 4 periods the range is `insufficient` and no band is offered (DC-12).
 */

import type { RangeState } from './data-state.ts';

const MAD_TO_SD = 1.4826;
const SPREAD_FLOOR_FRACTION = 0.05;
const MIN_PERIODS = 4;

export interface UsualRange {
  readonly median: number;
  readonly spread: number;
  readonly low: number | null;
  readonly high: number | null;
  readonly n: number;
  readonly state: RangeState;
}

export interface UsualRangeOptions {
  /** Override the minimum periods before a band is offered (default 4). */
  readonly minPeriods?: number;
}

function median(sorted: readonly number[]): number {
  const n = sorted.length;
  const mid = n >> 1;
  if (n % 2 === 1) return sorted[mid] as number;
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function usualRange(values: readonly number[], opts: UsualRangeOptions = {}): UsualRange {
  const n = values.length;
  const minPeriods = opts.minPeriods ?? MIN_PERIODS;
  const sorted = [...values].sort((a, b) => a - b);
  const med = n === 0 ? 0 : median(sorted);

  if (n < minPeriods) {
    return { median: med, spread: 0, low: null, high: null, n, state: 'insufficient' };
  }

  const minVal = sorted[0] as number;
  const floor = Math.abs(med) * SPREAD_FLOOR_FRACTION;

  if (minVal >= 0 && med > 0) {
    const transform = minVal > 0 ? (x: number) => Math.log(x) : (x: number) => Math.log1p(x);
    const inv = minVal > 0 ? (z: number) => Math.exp(z) : (z: number) => Math.max(0, Math.expm1(z));
    const medZ = transform(med);
    const zDeviations = sorted.map((v) => Math.abs(transform(v) - medZ)).sort((a, b) => a - b);
    const madZ = median(zDeviations);
    const floorZ = transform(med + floor) - medZ;
    const sigmaZ = Math.max(madZ * MAD_TO_SD, floorZ);
    const low = Math.max(0, inv(medZ - sigmaZ));
    const high = inv(medZ + sigmaZ);
    const spread = Math.max(med - low, high - med, floor);
    return { median: med, spread, low, high, n, state: 'ok' };
  }

  const deviations = sorted.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = median(deviations);
  const spread = Math.max(mad * MAD_TO_SD, floor);
  const rawLow = med - spread;
  const low = minVal >= 0 ? Math.max(0, rawLow) : rawLow;
  const high = med + spread;

  return {
    median: med,
    spread: Math.max(spread, med - low, high - med),
    low,
    high,
    n,
    state: 'ok',
  };
}
