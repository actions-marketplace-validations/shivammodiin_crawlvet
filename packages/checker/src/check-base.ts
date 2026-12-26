import { type CheckId, type CheckStatus, checkDefinition } from '@crawlvet/core';
import type { CheckResult, UnknownReason } from './report.ts';

/** Registry-derived identity for a check (never a free-standing title or key). */
export function checkBase(id: CheckId): { id: CheckId; key: string; title: string } {
  const definition = checkDefinition(id);
  if (!definition) throw new Error(`unregistered check ${id}`);
  return { id, key: definition.key, title: definition.title };
}

export type ResultExtras = {
  unknownReason?: UnknownReason;
  whitelistCandidate?: boolean;
};

export function makeResult(
  id: CheckId,
  status: CheckStatus,
  evidence: string[],
  extras: ResultExtras = {},
): CheckResult {
  const result: CheckResult = { ...checkBase(id), status, evidence };
  if (extras.unknownReason !== undefined) result.unknownReason = extras.unknownReason;
  if (extras.whitelistCandidate === true) result.whitelistCandidate = true;
  return result;
}
