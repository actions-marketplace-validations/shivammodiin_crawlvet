/**
 * DC-12 — every finding is descriptive and lists its evidence, what was not
 * checked, and other possible explanations. DC-11 — retention classes for
 * stored artifacts. Both are pure data shapes/helpers.
 */

/** WATCH → ACTION → RESOLVED / DISMISSED lifecycle (DC-12), plus OK for a pass. */
import {
  CHECK_COUNT,
  CHECK_IDS,
  CHECK_SET_VERSION,
  type CheckId,
  checkDefinition,
  LEGACY_CHECK_COUNT,
  LEGACY_CHECK_SET_VERSION,
} from './check-registry.ts';

export const FINDING_STATUSES = ['OK', 'WATCH', 'ACTION', 'RESOLVED', 'DISMISSED'] as const;

export type FindingStatus = (typeof FINDING_STATUSES)[number];

export interface Evidence {
  readonly source: string;
  readonly detail: string;
  readonly date: string;
}

/**
 * DC-12 — a claim/finding. `statement` must be descriptive; this shape only
 * guarantees the gaps and alternatives travel with every claim.
 */
export interface Finding {
  readonly status: FindingStatus;
  readonly statement: string;
  readonly evidence: readonly Evidence[];
  readonly notChecked: readonly string[];
  readonly alternatives: readonly string[];
}

export function finding(input: {
  status: FindingStatus;
  statement: string;
  evidence?: readonly Evidence[];
  notChecked?: readonly string[];
  alternatives?: readonly string[];
}): Finding {
  return {
    status: input.status,
    statement: input.statement,
    evidence: input.evidence ?? [],
    notChecked: input.notChecked ?? [],
    alternatives: input.alternatives ?? [],
  };
}

/**
 * DC-12 — "all checks passed" only when every check ran and none used stale
 * data. Anything less is "incomplete", never a green all-clear.
 */
export function isAllClear(run: { ran: number; total: number; anyStale: boolean }): boolean {
  return run.total > 0 && run.ran === run.total && !run.anyStale;
}

/**
 * DC-11 — retention classes. `raw_export` and `forwarded_notice` are deleted in
 * the first weekly clean-up after they turn 30 days old; `ordinary_
 * correspondence` is kept up to 12 months. `derived_weekly` and `working_file`
 * live while the customer is active; `invoice` is kept as the law requires.
 * `null` = no fixed day cap.
 */
export const RETENTION_CLASSES = [
  'raw_export',
  'forwarded_notice',
  'derived_weekly',
  'working_file',
  'invoice',
  'ordinary_correspondence',
] as const;

export type RetentionClass = (typeof RETENTION_CLASSES)[number];

export function retentionMaxDays(cls: RetentionClass): number | null {
  switch (cls) {
    case 'raw_export':
    case 'forwarded_notice':
      return 30;
    case 'ordinary_correspondence':
      return 365;
    case 'derived_weekly':
    case 'working_file':
    case 'invoice':
      return null;
  }
}

/** A populated list alone is not a receipt: at least one line must carry text. */
export function hasCheckEvidence(evidence: unknown): boolean {
  return (
    Array.isArray(evidence) &&
    evidence.some((line) => typeof line === 'string' && line.trim().length > 0)
  );
}

/** Never display an unsupported affirmative result. Do not erase a warning or failure. */
export function checkVerdict<S extends string>(check: {
  readonly status: S;
  readonly evidence?: unknown;
}): S | 'UNKNOWN' {
  return (check.status === 'PASS' || check.status === 'NOT_APPLICABLE') &&
    !hasCheckEvidence(check.evidence)
    ? 'UNKNOWN'
    : check.status;
}

/**
 * Status counters are not evidence of identity. Count each known ID once, decline ambiguous
 * results and never promote a historical set to a complete current run. NOT_APPLICABLE is a
 * resolved decision, but a report with no actual observations is not affirmative evidence.
 */
export function checkCoverage(
  checks: readonly { readonly id: number; readonly status: string; readonly evidence?: unknown }[],
  checkSetVersion?: unknown,
) {
  const current = checkSetVersion === CHECK_SET_VERSION;
  const legacy =
    checkSetVersion === LEGACY_CHECK_SET_VERSION ||
    (checkSetVersion === undefined &&
      checks.length > 0 &&
      checks.every((row) => row.id <= LEGACY_CHECK_COUNT));
  const version = current ? CHECK_SET_VERSION : legacy ? LEGACY_CHECK_SET_VERSION : 'unverified';
  const seen = new Map<CheckId, string>();
  let invalid = version === 'unverified' && (checks.length > 0 || checkSetVersion !== undefined);
  for (const check of checks) {
    const item = checkDefinition(check.id);
    if (!item || (legacy && check.id > LEGACY_CHECK_COUNT)) {
      invalid = true;
      continue;
    }
    if (
      seen.has(item.id) ||
      !['PASS', 'WARN', 'FAIL', 'UNKNOWN', 'NOT_APPLICABLE'].includes(check.status)
    ) {
      invalid = true;
      seen.set(item.id, 'UNKNOWN');
      continue;
    }
    // A reported row can lack evidence. Retain its identity without crediting a run.
    seen.set(item.id, hasCheckEvidence(check.evidence) ? check.status : 'UNKNOWN');
  }
  const missingIds = CHECK_IDS.filter((id) => !seen.has(id) || seen.get(id) === 'UNKNOWN');
  const ran = CHECK_COUNT - missingIds.length;
  const statuses = [...seen.values()];
  const complete =
    current &&
    !invalid &&
    missingIds.length === 0 &&
    statuses.some((status) => status !== 'NOT_APPLICABLE');
  const allClear =
    complete && statuses.every((status) => status === 'PASS' || status === 'NOT_APPLICABLE');
  const label = invalid
    ? 'Unverified check set'
    : legacy
      ? `Historical ${LEGACY_CHECK_SET_VERSION} (${LEGACY_CHECK_COUNT}-check catalog)`
      : current
        ? `Current ${CHECK_SET_VERSION}`
        : 'No check report';
  return {
    version,
    total: CHECK_COUNT,
    reported: seen.size,
    ran,
    missingIds,
    invalid,
    complete,
    current,
    allClear,
    label,
  };
}

export type CheckCoverage = ReturnType<typeof checkCoverage>;
