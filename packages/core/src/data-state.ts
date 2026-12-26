/**
 * Core contract enumerations, expressed as string-literal unions with `as const`
 * arrays (type-stripping forbids TS `enum`). DC-4, DC-5, DC-9.
 */

/**
 * DC-4 — Missing is never zero. Every metric observation carries one of these
 * states; only `observed`/`observed_zero` are real, known numbers.
 * - `observed`        a real, non-inferred value was reported
 * - `observed_zero`   the source reported an explicit zero
 * - `zero_inferred`   site/day only, after a complete successful report for an
 *                     active account, and labelled (DC-4)
 * - `not_available`   the report did not cover this
 * - `suppressed`      the source hid it (thresholding, "(other)", small page)
 * - `preliminary`     less than 3 days old / not yet stable (DC-2, DC-5)
 * - `acquisition_failed` the fetch/export failed
 * - `not_applicable`  the metric does not apply here
 */
export const DATA_STATES = [
  'observed',
  'observed_zero',
  'zero_inferred',
  'not_available',
  'suppressed',
  'preliminary',
  'acquisition_failed',
  'not_applicable',
] as const;

export type DataState = (typeof DATA_STATES)[number];

/** DC-5 — money is "estimated" until the revenue month is finalized. */
export const FINALITIES = ['preliminary', 'stable', 'finalized'] as const;

export type Finality = (typeof FINALITIES)[number];

/**
 * DC-9 — different measures must never be added or compared as if the same.
 * Search impressions ≠ clicks ≠ sessions ≠ page views ≠ ad impressions ≠ money.
 */
export const MEASURE_KINDS = [
  'clicks',
  'impressions',
  'sessions',
  'page_views',
  'ad_impressions',
  'money',
] as const;

export type MeasureKind = (typeof MEASURE_KINDS)[number];

/** DC-7 — a usual range is either computable (`ok`) or has too few periods. */
export const RANGE_STATES = ['ok', 'insufficient'] as const;

export type RangeState = (typeof RANGE_STATES)[number];

/**
 * DC-12 — a result may only read as a real, "healthy" number when the data was
 * genuinely observed. Everything else must surface its state instead of a number.
 */
export function isHealthyState(state: DataState): boolean {
  return state === 'observed' || state === 'observed_zero';
}
