/**
 * DC-7 — turn a current period against its comparable history into
 * OK | WATCH | ACTION with reasons. Same-source, same-measure comparison only
 * (DC-6, DC-9); the caller supplies the baseline periods, missing periods
 * already excluded (DC-4).
 *
 * `history` is ordered oldest → newest and holds the periods *before*
 * `current`. Only the last `maxPeriods` of them (default 8) form the baseline
 * window; the median and the "lowest prior period" come from that window, and
 * the immediately-prior period is its last element.
 *
 * Rules:
 * - WATCH: current is below the lowest prior period AND ≥15 % under the median.
 * - ACTION: current AND the immediately-prior period are each ≥25 % under the
 *   median (two periods in a row).
 * - Floors: ignore a drop smaller than the metric's floor. The absolute floors
 *   are stated per week and scale by `periodDays / 7`.
 *     money  → max(15 currency units/week, 5 % of the median)
 *     clicks → max(100 clicks/week,        5 % of the median)
 *     others (sessions, impressions, page_views, ad_impressions) → 5 % of the median
 * - Insufficient history (< 4 prior periods) never escalates AND never reads as
 *   OK: it returns the explicit `INSUFFICIENT` status with an "insufficient
 *   history" reason (DC-12).
 */

import type { MeasureKind } from './data-state.ts';
import { usualRange } from './usual-range.ts';

const WATCH_FRACTION = 0.15;
const ACTION_FRACTION = 0.25;
const PCT_FLOOR = 0.05;
const CLICKS_ABS_FLOOR = 100;
const MONEY_ABS_FLOOR = 15;
const MIN_PERIODS = 4;
const MAX_PERIODS = 8;
const FLOOR_PERIOD_DAYS = 7;

export type Flag = 'OK' | 'WATCH' | 'ACTION' | 'INSUFFICIENT';

export interface FlagResult {
  readonly status: Flag;
  readonly reasons: readonly string[];
  readonly median: number;
  readonly n: number;
}

export interface FlagOptions {
  readonly kind: MeasureKind;
  /** Required when kind is 'money' (DC-10); documents the floor's currency. */
  readonly currency?: string;
  readonly maxPeriods?: number;
  readonly periodDays?: number;
}

function absoluteFloor(kind: MeasureKind, median: number, periodDays: number): number {
  const pct = Math.abs(median) * PCT_FLOOR;
  const scale = periodDays / FLOOR_PERIOD_DAYS;
  if (kind === 'money') return Math.max(MONEY_ABS_FLOOR * scale, pct);
  if (kind === 'clicks') return Math.max(CLICKS_ABS_FLOOR * scale, pct);
  return pct;
}

export function flagChange(
  current: number,
  history: readonly number[],
  opts: FlagOptions,
): FlagResult {
  const cap = opts.maxPeriods ?? MAX_PERIODS;
  const baseline = cap > 0 && history.length > cap ? history.slice(history.length - cap) : history;

  const range = usualRange(baseline, { minPeriods: MIN_PERIODS });
  const median = range.median;
  const n = baseline.length;

  if (range.state === 'insufficient') {
    return {
      status: 'INSUFFICIENT',
      reasons: ['insufficient history (< 4 prior periods)'],
      median,
      n,
    };
  }

  const drop = median - current;

  if (drop <= 0) {
    const reason =
      range.high !== null && current > range.high
        ? 'above the usual range; no alert threshold met'
        : 'within the usual range';
    return { status: 'OK', reasons: [reason], median, n };
  }

  const floor = absoluteFloor(opts.kind, median, opts.periodDays ?? FLOOR_PERIOD_DAYS);
  if (drop < floor) {
    const position =
      range.low !== null && current < range.low
        ? 'below the usual range'
        : 'within the usual range';
    return {
      status: 'OK',
      reasons: [`${position}; drop is under the alert floor for ${opts.kind.replaceAll('_', ' ')}`],
      median,
      n,
    };
  }

  const underFraction = median === 0 ? 0 : drop / Math.abs(median);
  const lowestPrior = Math.min(...baseline);
  const prev = baseline[baseline.length - 1] as number;
  const prevUnder = median === 0 ? 0 : (median - prev) / Math.abs(median);

  if (underFraction >= ACTION_FRACTION && prevUnder >= ACTION_FRACTION) {
    return {
      status: 'ACTION',
      reasons: [
        `≥25% under the median for two periods in a row (current ${(underFraction * 100).toFixed(0)}%, prior ${(prevUnder * 100).toFixed(0)}%)`,
      ],
      median,
      n,
    };
  }

  if (current < lowestPrior && underFraction >= WATCH_FRACTION) {
    return {
      status: 'WATCH',
      reasons: [
        `below the lowest prior period (${lowestPrior}) and ${(underFraction * 100).toFixed(0)}% under the median`,
      ],
      median,
      n,
    };
  }

  // Slow-bleed detector: one-sided downward CUSUM across the trailing consecutive below-median
  // run ending at `current`.
  const series = [...baseline, current];
  let streakStart = series.length - 1;
  while (streakStart > 0 && (series[streakStart - 1] as number) < median) {
    streakStart -= 1;
  }
  const streakLength = series.length - streakStart;
  if (streakLength >= 3) {
    const lowerSpread =
      range.low !== null && range.low < median
        ? median - range.low
        : Math.max(Math.abs(median) * PCT_FLOOR, floor);
    const sigma = Math.max(lowerSpread, floor);
    const slack = 0.5 * sigma;
    const threshold = 2.5 * sigma;
    let cusum = 0;
    for (let index = streakStart; index < series.length; index += 1) {
      cusum = Math.max(0, cusum + (median - (series[index] as number) - slack));
    }
    if (cusum >= threshold) {
      return {
        status: 'WATCH',
        reasons: [
          `sustained downward drift across ${streakLength} consecutive periods below the median (${(underFraction * 100).toFixed(0)}% under in the latest period)`,
        ],
        median,
        n,
      };
    }
  }

  const reason =
    range.low !== null && current < range.low
      ? 'below the usual range; no alert threshold met'
      : 'within the usual range';
  return { status: 'OK', reasons: [reason], median, n };
}
