/**
 * DC-2 / DC-3 — split a single source's daily observations into a current
 * window (the most recent `days`) and the prior window (`days` before it),
 * reporting coverage counts per {@link DataState} and a total that sums only
 * genuinely observed days.
 *
 * The windows are anchored on the latest date present, walking the source-local
 * calendar backwards (DC-2: no time-zone conversion). Observations from more
 * than one source must not be mixed here; callers pass one source's series.
 * Missing days are simply absent — nothing is zero-filled (DC-4).
 */

import { DATA_STATES, type DataState } from './data-state.ts';
import { addDays, compareDates, isValidDate } from './dates.ts';
import { type Observation, observedValue } from './source-record.ts';

export type Coverage = Record<DataState, number>;

export interface Window {
  readonly range: { start: string; end: string };
  /** `null` when the window has no observed day; an unavailable total is never zero. */
  readonly total: number | null;
  readonly observedDays: number;
  readonly coverage: Coverage;
}

export interface WindowComparison {
  readonly days: number;
  readonly current: Window;
  readonly prior: Window;
}

function emptyCoverage(): Coverage {
  const c = {} as Record<DataState, number>;
  for (const s of DATA_STATES) c[s] = 0;
  return c;
}

function buildWindow(byDate: Map<string, Observation>, start: string, end: string): Window {
  const coverage = emptyCoverage();
  let total = 0;
  let observedDays = 0;
  for (let d = start; compareDates(d, end) <= 0; d = addDays(d, 1)) {
    const obs = byDate.get(d);
    if (!obs) continue; // missing day: absent, not zero (DC-4)
    coverage[obs.state] += 1;
    const v = observedValue(obs);
    if (v !== null) {
      total += v;
      observedDays += 1;
    }
  }
  return {
    range: { start, end },
    total: observedDays === 0 ? null : total,
    observedDays,
    coverage,
  };
}

/** The identity a comparable daily series must share; prevents joining clicks and money. */
function observationIdentity(obs: Observation): string {
  const record = obs.source;
  return [
    record.source,
    record.property,
    record.report,
    record.timeZone,
    record.currency ?? '',
    obs.kind,
  ].join('\u0000');
}

export function compareWindows(daily: readonly Observation[], days = 28): WindowComparison {
  if (days < 1) throw new RangeError(`days must be >= 1, got ${days}`);
  if (days > 366) throw new RangeError(`days must be <= 366, got ${days}`);

  const byDate = new Map<string, Observation>();
  let latest: string | null = null;
  let identity: string | null = null;
  for (const obs of daily) {
    if (obs.date === undefined) throw new RangeError('compareWindows requires dated observations');
    if (!isValidDate(obs.date)) {
      throw new RangeError(`compareWindows requires a real YYYY-MM-DD date, got ${obs.date}`);
    }
    if (byDate.has(obs.date)) {
      throw new RangeError(`compareWindows requires unique dates, got duplicate ${obs.date}`);
    }
    const key = observationIdentity(obs);
    if (identity === null) identity = key;
    else if (identity !== key) {
      throw new RangeError('compareWindows requires one source/metric identity per series');
    }
    byDate.set(obs.date, obs);
    if (latest === null || compareDates(obs.date, latest) > 0) latest = obs.date;
  }

  // Empty input: return zero-coverage windows anchored nowhere meaningful.
  if (latest === null) {
    const empty: Window = {
      range: { start: '', end: '' },
      total: null,
      observedDays: 0,
      coverage: emptyCoverage(),
    };
    return { days, current: empty, prior: empty };
  }

  const currentEnd = latest;
  const currentStart = addDays(currentEnd, -(days - 1));
  const priorEnd = addDays(currentStart, -1);
  const priorStart = addDays(priorEnd, -(days - 1));

  return {
    days,
    current: buildWindow(byDate, currentStart, currentEnd),
    prior: buildWindow(byDate, priorStart, priorEnd),
  };
}
