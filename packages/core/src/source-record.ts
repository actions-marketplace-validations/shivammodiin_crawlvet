/**
 * DC-1 source record, DC-4 observation, DC-9 measure kind, DC-10 currency-safe
 * money. Every number that flows through the library is an {@link Observation}
 * that carries where it came from and whether it was actually observed.
 */

import { type DataState, isHealthyState, type MeasureKind } from './data-state.ts';

/**
 * Known data sources. Extend deliberately; each has its own finality rules.
 * The `google_*` names are live API sources, distinct from export uploads.
 */
export const SOURCES = [
  'search_console',
  'ga4',
  'adsense',
  'ad_network',
  'checker',
  'google_gsc',
  'google_ga4',
  'google_adsense',
  'google_sheets',
] as const;

export type Source = (typeof SOURCES)[number];

/** Read-only access levels we hold (DC-11). */
export const ACCESS_LEVELS = ['restricted', 'viewer', 'standard', 'public'] as const;

export type Access = (typeof ACCESS_LEVELS)[number];

/** A source-local date range, both ends inclusive `YYYY-MM-DD` strings (DC-2). */
export interface DateRange {
  readonly start: string;
  readonly end: string;
}

/**
 * DC-1 — every number in a brief must be traceable. Currency is `null` for
 * non-money reports (clicks, sessions …) and an ISO 4217 code for money.
 */
export interface SourceRecord {
  readonly source: Source;
  readonly property: string;
  readonly report: string;
  readonly range: DateRange;
  readonly timeZone: string;
  readonly currency: string | null;
  readonly retrievedAt: string;
  readonly access: Access;
}

/**
 * DC-4 / DC-9 — one metric fact. `value` is `null` unless the state is a real
 * observed number; `kind` prevents mixing measures (DC-9); `date` is the
 * source-local day for daily facts (DC-2), omitted for window aggregates.
 */
export interface Observation {
  readonly value: number | null;
  readonly state: DataState;
  readonly kind: MeasureKind;
  readonly source: SourceRecord;
  readonly date?: string;
}

/** Build an observation, forcing `null` whenever the state is not observed. */
export function observation(o: {
  value: number | null;
  state: DataState;
  kind: MeasureKind;
  source: SourceRecord;
  date?: string;
}): Observation {
  const value = isHealthyState(o.state) ? o.value : null;
  return { value, state: o.state, kind: o.kind, source: o.source, date: o.date };
}

/**
 * DC-4 — the only sanctioned way to read a number out of an observation.
 * Returns `null` for every non-observed state so missing can never become 0.
 */
export function observedValue(o: Observation): number | null {
  return isHealthyState(o.state) ? o.value : null;
}

/** DC-10 — a money amount always travels with its currency. */
export interface Money {
  readonly amount: number;
  readonly currency: string;
}

export function money(amount: number, currency: string): Money {
  return { amount, currency };
}

/** DC-10 — guard before any money arithmetic; never convert across currencies. */
export function sameCurrency(a: Money, b: Money): boolean {
  return a.currency === b.currency;
}
