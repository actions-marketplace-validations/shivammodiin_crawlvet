/**
 * DC-5 — finality of a metric for a given source and date, evaluated against an
 * explicit `asOf` reference date (never the clock).
 *
 * - Any source: a day less than 3 days old is `preliminary`; from 3 days old it
 *   is `stable`.
 * - AdSense money `finalized` only when BOTH hold:
 *     (a) the revenue day is ≥3 days old, and
 *     (b) `asOf` is on or after the 4th of the calendar month AFTER the revenue
 *         date's month (the 3rd is the usual finalization day; one extra day
 *         covers the billing-zone to source-local gap).
 *   Non-money sources never reach `finalized`.
 * - Defensive: a `date` after `asOf` (a caller error) is treated as
 *   `preliminary`, never stable or finalized.
 */

import { daysBetween, parseDate } from './dates.ts';
import type { Source } from './source-record.ts';

/** Day (of the month) on or after which the previous month's earnings are
 * treated as finalized on a source-local calendar (the 3rd + 1). */
const ADSENSE_FINALIZE_DAY = 4;

function monthOrdinal(date: string): number {
  const { year, month } = parseDate(date);
  return year * 12 + (month - 1);
}

export function finalityFor(
  source: Source,
  date: string,
  asOf: string,
): 'preliminary' | 'stable' | 'finalized' {
  const age = daysBetween(date, asOf); // asOf − date, in whole days
  if (age < 0) return 'preliminary'; // date is in the future relative to asOf

  if ((source === 'adsense' || source === 'google_adsense') && age >= 3) {
    const monthsAhead = monthOrdinal(asOf) - monthOrdinal(date);
    if (monthsAhead > 1) return 'finalized';
    if (monthsAhead === 1 && parseDate(asOf).day >= ADSENSE_FINALIZE_DAY) return 'finalized';
  }

  return age < 3 ? 'preliminary' : 'stable';
}
