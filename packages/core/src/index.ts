/**
 * `@crawlvet/core` — the pure data-contract library.
 * No `fs`, `net`, `http(s)`, `dns`, `child_process`, `process.env`, clock reads
 * or randomness anywhere under `src/`. A purity test enforces this.
 */

export {
  CHECK_COUNT,
  CHECK_DOMAINS,
  CHECK_IDS,
  CHECK_REGISTRY,
  CHECK_SET_VERSION,
  type CheckDefinition,
  type CheckId,
  type CheckStatus,
  checkDefinition,
  checkDomainLabel,
  LEGACY_CHECK_COUNT,
  LEGACY_CHECK_SET_VERSION,
} from './check-registry.ts';
export {
  type CheckCoverage,
  checkCoverage,
  checkVerdict,
  type Evidence,
  FINDING_STATUSES,
  type Finding,
  type FindingStatus,
  finding,
  hasCheckEvidence,
  isAllClear,
  RETENTION_CLASSES,
  type RetentionClass,
  retentionMaxDays,
} from './claim.ts';
export {
  type Coverage,
  compareWindows,
  type Window,
  type WindowComparison,
} from './compare-windows.ts';
export {
  DATA_STATES,
  type DataState,
  FINALITIES,
  type Finality,
  isHealthyState,
  MEASURE_KINDS,
  type MeasureKind,
  RANGE_STATES,
  type RangeState,
} from './data-state.ts';
export {
  addDays,
  type CalendarDate,
  compareDates,
  daysBetween,
  isValidDate,
  parseDate,
} from './dates.ts';
export { finalityFor } from './finality.ts';
export { type Flag, type FlagOptions, type FlagResult, flagChange } from './flag-change.ts';
export { type IndexedSeries, indexSeries } from './index-series.ts';
export {
  ACCESS_LEVELS,
  type Access,
  type DateRange,
  type Money,
  money,
  type Observation,
  observation,
  observedValue,
  SOURCES,
  type Source,
  type SourceRecord,
  sameCurrency,
} from './source-record.ts';
export {
  type JoinResult,
  joinByUrl,
  type Matched,
  type NormalizeOptions,
  normalizeUrl,
} from './url-join.ts';
export { type UsualRange, type UsualRangeOptions, usualRange } from './usual-range.ts';
