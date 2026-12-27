/**
 * Minimal typed TypeScript SDK for CrawlVet.
 * Shares the exact checker, diff, policy, HTML report, and playbook engines used by the CLI.
 */
import {
  type CheckProfile,
  type CheckReport,
  type CheckResult,
  type CheckTargetOptions,
  checkTarget,
} from '@crawlvet/checker';
import {
  type CanonicalRobotsToken,
  type CheckReportInput,
  type CheckStatus,
  type CliPolicyFlags,
  type ConfigValidationIssue,
  type ConfigValidationResult,
  type CoverageLossPolicy,
  type CrawlVetConfig,
  type EffectiveFailOn,
  type EffectivePolicy,
  type ExpectationViolation,
  evaluatePolicy,
  type HtmlReportOptions,
  type HtmlReportPolicySummary,
  type IgnoredFinding,
  type IgnoreRule,
  type PolicyCheckReportInput,
  type PolicyDiffInput,
  type PolicyEvaluation,
  type PolicyEvaluationInput,
  type PolicyFailOn,
  type PolicyProfile,
  type ReportDiffInput,
  type ReportViewModel,
  type RobotsExpectation,
  renderCheckHtmlReport,
  renderDiffHtmlReport,
  renderHtmlReport,
  resolveEffectivePolicy,
  type ViewModelOptions,
  validateConfig,
} from '@crawlvet/core';
import {
  type CheckDiffEntry,
  compareReports,
  type DiffClass,
  type PageDiffEntry,
  type ReportDiff,
} from '@crawlvet/diff';
import { type FixPlaybook, type FixStep, getAllPlaybooks, getPlaybook } from '@crawlvet/playbooks';
import { CLI_VERSION } from './version.ts';

export type CheckUrlOptions = Omit<CheckTargetOptions, 'allowLocal'> & {
  allowLocal?: boolean;
};

/**
 * Run a polite, SSRF-guarded CrawlVet check against a URL or domain.
 * Defaults strictly to `allowLocal: false`.
 */
export async function checkUrl(
  target: string,
  options: CheckUrlOptions = {},
): Promise<CheckReport> {
  return checkTarget(target, {
    ...options,
    allowLocal: options.allowLocal ?? false,
  });
}

export type {
  CanonicalRobotsToken,
  CheckDiffEntry,
  CheckProfile,
  CheckReport,
  CheckReportInput,
  CheckResult,
  CheckStatus,
  CheckTargetOptions,
  CliPolicyFlags,
  ConfigValidationIssue,
  ConfigValidationResult,
  CoverageLossPolicy,
  CrawlVetConfig,
  DiffClass,
  EffectiveFailOn,
  EffectivePolicy,
  ExpectationViolation,
  FixPlaybook,
  FixStep,
  HtmlReportOptions,
  HtmlReportPolicySummary,
  IgnoredFinding,
  IgnoreRule,
  PageDiffEntry,
  PolicyCheckReportInput,
  PolicyDiffInput,
  PolicyEvaluation,
  PolicyEvaluationInput,
  PolicyFailOn,
  PolicyProfile,
  ReportDiff,
  ReportDiffInput,
  ReportViewModel,
  RobotsExpectation,
  ViewModelOptions,
};
export {
  CLI_VERSION,
  compareReports,
  evaluatePolicy,
  getAllPlaybooks,
  getPlaybook,
  renderCheckHtmlReport,
  renderDiffHtmlReport,
  renderHtmlReport,
  resolveEffectivePolicy,
  validateConfig,
};
