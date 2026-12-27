/**
 * Minimal typed TypeScript SDK for CrawlVet.
 * Shares the exact checker, diff, policy, HTML report, and playbook engines used by the CLI.
 */
import {
  type CheckDirectoryOptions,
  type CheckProfile,
  type CheckReport,
  type CheckResult,
  type CheckTargetOptions,
  checkDirectory as checkerCheckDirectory,
  checkTarget,
  type HreflangSummary,
  type ObservationMode,
  type RedirectHop,
  type RobotsDecisionReason,
  type RobotsDecisionTrace,
  type RobotsDirectiveConflict,
} from '@crawlvet/checker';
import {
  type BotMatrixVisualInput,
  type BotTraceSummary,
  type CanonicalRobotsToken,
  type CheckReportInput,
  type CheckStatus,
  type CliPolicyFlags,
  type ConfigValidationIssue,
  type ConfigValidationResult,
  type CoverageLossPolicy,
  type CoverageMeterChartInput,
  type CrawlVetConfig,
  evaluatePolicy as coreEvaluatePolicy,
  renderCheckHtmlReport as coreRenderCheckHtmlReport,
  renderDiffHtmlReport as coreRenderDiffHtmlReport,
  renderHtmlReport as coreRenderHtmlReport,
  renderPortfolioHtmlReport as coreRenderPortfolioHtmlReport,
  renderReportCharts as coreRenderReportCharts,
  resolveEffectivePolicy as coreResolveEffectivePolicy,
  validateConfig as coreValidateConfig,
  type DiffDeltaBadges,
  type EffectiveFailOn,
  type EffectivePolicy,
  type ExpectationViolation,
  type HtmlReportOptions,
  type HtmlReportPolicySummary,
  type IgnoredFinding,
  type IgnoreRule,
  type LatencyBreakdownChartInput,
  type PolicyCheckReportInput,
  type PolicyDiffInput,
  type PolicyEvaluation,
  type PolicyEvaluationInput,
  type PolicyFailOn,
  type PolicyProfile,
  type PortfolioHealthChartInput,
  type PortfolioHealthChartRow,
  type PortfolioHtmlReportOptions,
  type PortfolioSummaryInput,
  type PortfolioSummaryRowInput,
  type ReportChartsBundle,
  type ReportDiffInput,
  type ReportObservationMode,
  type ReportRobotsTraceInput,
  type ReportRobotsWinningRuleInput,
  type ReportViewModel,
  type RobotsExpectation,
  type StatusDistribution,
  type VerdictShiftChartInput,
  type ViewModelOptions,
} from '@crawlvet/core';
import {
  type CheckDiffEntry,
  type DiffClass,
  compareReports as diffCompareReports,
  type PageDiffEntry,
  type ReportDiff,
} from '@crawlvet/diff';
import {
  type FixPlaybook,
  type FixStep,
  getAllPlaybooks as playbooksGetAll,
  getPlaybook as playbooksGetOne,
} from '@crawlvet/playbooks';
import { CLI_VERSION } from './version.ts';

/**
 * Options for {@link checkUrl}.
 */
export type CheckUrlOptions = Omit<CheckTargetOptions, 'allowLocal'> & {
  /**
   * Permit checks against loopback targets (`localhost`, `127.0.0.1`, `[::1]`).
   * Defaults strictly to `false`; private, link-local, metadata, and reserved
   * IP ranges remain SSRF-blocked regardless of this setting.
   */
  allowLocal?: boolean;
};

/**
 * Run a polite, SSRF-guarded CrawlVet check against a URL or domain.
 * Defaults strictly to `allowLocal: false`.
 *
 * @param target Public `http://` or `https://` URL or domain (or loopback URL when `allowLocal: true`).
 * @param options Optional checker configuration (profile, contact URL, critical paths, loopback opt-in).
 * @returns A `CheckReport` v3 object containing the 20 check results, bot matrix, and timings.
 * @example
 * ```ts
 * import { checkUrl } from 'crawlvet';
 * const report = await checkUrl('https://example.com', { profile: 'saas' });
 * ```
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

/**
 * Audit a local static build directory (for example `./dist` or `./out`) offline with zero network calls.
 * Produces a `CheckReport` v3 with `observationMode: 'local-files'`.
 *
 * @param dirPath Path to the local static build output directory.
 * @param options Optional directory audit settings (`profile`, `baseUrl`, `criticalPaths`, `maxPages`, `now`).
 * @returns A `CheckReport` v3 object covering static HTML, `robots.txt`, `sitemap.xml`, `ads.txt`, and `llms.txt`.
 * @example
 * ```ts
 * import { checkDirectory } from 'crawlvet';
 * const report = await checkDirectory('./dist', { baseUrl: 'https://example.com' });
 * ```
 */
export async function checkDirectory(
  dirPath: string,
  options?: CheckDirectoryOptions,
): Promise<CheckReport> {
  return checkerCheckDirectory(dirPath, options);
}

/**
 * Compare two CrawlVet `CheckReport` v3 reports offline with coverage-aware classification.
 * `COVERAGE_LOST` is never treated as a recovery, and `OBSERVATION_MODE_MISMATCH` refuses cross-mode diffs.
 *
 * @param before Baseline `CheckReport` v3 object.
 * @param after Candidate `CheckReport` v3 object.
 * @param options Optional diff label and cross-domain target mapping opt-in (`allowTargetMapping`).
 * @returns A `ReportDiff` v1 object detailing regressions, improvements, and coverage changes.
 * @example
 * ```ts
 * import { compareReports } from 'crawlvet';
 * const diff = compareReports(beforeReport, afterReport, { label: 'pr-42' });
 * ```
 */
export function compareReports(
  before: unknown,
  after: unknown,
  options?: { readonly label?: string; readonly allowTargetMapping?: boolean },
): ReportDiff {
  return diffCompareReports(before, after, options);
}

/**
 * Validate a parsed `crawlvet.config.json` document against `config.v1` rules.
 * Rejects unknown properties and security-weakening keys such as `allowLocal`.
 *
 * @param input Untrusted parsed JSON configuration object.
 * @returns Validation result containing either the normalized `CrawlVetConfig` or structured issues.
 * @example
 * ```ts
 * import { validateConfig } from 'crawlvet';
 * const res = validateConfig({ version: 1, profile: 'ci', policy: { failOn: 'fail' } });
 * ```
 */
export function validateConfig(input: unknown): ConfigValidationResult {
  return coreValidateConfig(input);
}

/**
 * Resolve the effective policy using strict precedence: `CLI > config > profile`.
 *
 * @param cliFlags Optional explicit CLI flag overrides (`profile`, `failOn`, `coverageLoss`).
 * @param config Optional validated `CrawlVetConfig`.
 * @param fallbackProfile Profile preset used when neither CLI nor config specifies one (default `'auto'`).
 * @returns The resolved `EffectivePolicy` with provenance metadata.
 * @example
 * ```ts
 * import { resolveEffectivePolicy } from 'crawlvet';
 * const policy = resolveEffectivePolicy({ failOn: 'fail' }, undefined, 'saas');
 * ```
 */
export function resolveEffectivePolicy(
  cliFlags?: CliPolicyFlags,
  config?: CrawlVetConfig,
  fallbackProfile?: PolicyProfile,
): EffectivePolicy {
  return coreResolveEffectivePolicy(cliFlags, config, fallbackProfile);
}

/**
 * Evaluate a resolved `EffectivePolicy` against a `CheckReport` or `ReportDiff`.
 * Raw statuses and evidence are never mutated; `UNKNOWN` and `NOT_APPLICABLE` never trigger check failures.
 *
 * @param input Check report or diff report to evaluate.
 * @param policy Effective policy produced by {@link resolveEffectivePolicy}.
 * @returns Deterministic policy verdict including `shouldFail`, `exitCode` (`0 | 3`), and audit diagnostics.
 * @example
 * ```ts
 * import { evaluatePolicy, resolveEffectivePolicy } from 'crawlvet';
 * const verdict = evaluatePolicy(report, resolveEffectivePolicy({ failOn: 'fail' }));
 * ```
 */
export function evaluatePolicy(
  input: PolicyEvaluationInput,
  policy: EffectivePolicy,
): PolicyEvaluation {
  return coreEvaluatePolicy(input, policy);
}

/**
 * Render a `CheckReportInput`, `ReportDiffInput`, or prebuilt `ReportViewModel`
 * as a self-contained, zero-JavaScript, offline-safe HTML5 document.
 *
 * @param input Check report, diff report, or prebuilt report view model.
 * @param options Optional playbooks, policy summary, before/after reports, `title`, and `notes`.
 * @returns Complete HTML5 document string with strict Content-Security-Policy and zero `<script>` tags.
 * @example
 * ```ts
 * import { getAllPlaybooks, renderHtmlReport } from 'crawlvet';
 * const html = renderHtmlReport(report, { playbooks: getAllPlaybooks(), title: 'Release Audit' });
 * ```
 */
export function renderHtmlReport(viewModel: ReportViewModel, options?: HtmlReportOptions): string;
export function renderHtmlReport(report: CheckReportInput, options?: HtmlReportOptions): string;
export function renderHtmlReport(diff: ReportDiffInput, options?: HtmlReportOptions): string;
export function renderHtmlReport(
  input: CheckReportInput | ReportDiffInput | ReportViewModel,
  options?: HtmlReportOptions,
): string {
  return coreRenderHtmlReport(input as CheckReportInput, options);
}

/**
 * Render a `CheckReportInput` as a self-contained, zero-JavaScript HTML5 report.
 *
 * @param report CrawlVet `CheckReport` v3 input.
 * @param options Optional playbooks, policy summary, `title`, and `notes`.
 * @returns Complete portable HTML5 check report string.
 * @example
 * ```ts
 * import { getAllPlaybooks, renderCheckHtmlReport } from 'crawlvet';
 * const html = renderCheckHtmlReport(report, { playbooks: getAllPlaybooks() });
 * ```
 */
export function renderCheckHtmlReport(
  report: CheckReportInput,
  options?: HtmlReportOptions,
): string {
  return coreRenderCheckHtmlReport(report, options);
}

/**
 * Render a `ReportDiffInput` as a self-contained, zero-JavaScript before/after HTML5 diff report.
 *
 * @param diff CrawlVet `ReportDiff` v1 input.
 * @param options Optional `beforeReport`, `afterReport`, playbooks, policy summary, `title`, and `notes`.
 * @returns Complete portable HTML5 diff report string.
 * @example
 * ```ts
 * import { getAllPlaybooks, renderDiffHtmlReport } from 'crawlvet';
 * const html = renderDiffHtmlReport(diff, { beforeReport, afterReport, playbooks: getAllPlaybooks() });
 * ```
 */
export function renderDiffHtmlReport(diff: ReportDiffInput, options?: HtmlReportOptions): string {
  return coreRenderDiffHtmlReport(diff, options);
}

/**
 * Render all 4 pure, zero-JavaScript inline SVG executive charts (Verdict Shift,
 * Honest Evidence Coverage Meter, Staged Latency Breakdown, and Grouped 10-Bot Access Matrix)
 * from a prebuilt {@link ReportViewModel}.
 *
 * @param viewModel Prebuilt check or diff report view model.
 * @param options Optional deterministic SVG `idPrefix` for embedding multiple chart bundles on one page.
 * @returns Bundle of 4 polyglot XML/HTML5 inline `<svg>` strings.
 * @example
 * ```ts
 * import { renderReportCharts } from 'crawlvet/sdk';
 * const charts = renderReportCharts(viewModel);
 * ```
 */
export function renderReportCharts(
  viewModel: ReportViewModel,
  options?: { readonly idPrefix?: string },
): ReportChartsBundle {
  return coreRenderReportCharts(viewModel, options);
}

/**
 * Render a self-contained, zero-JavaScript HTML5 multi-site agency portfolio rollup
 * dashboard from a CrawlVet batch summary.
 *
 * @param summary Aggregated portfolio summary (`summarizeBatch` output).
 * @param options Optional custom `title`, executive `notes`, and raw v3 `reports` for drill-down cards.
 * @returns Complete portable HTML5 portfolio document string with strict CSP and zero `<script>` tags.
 * @example
 * ```ts
 * import { renderPortfolioHtmlReport } from 'crawlvet/sdk';
 * const html = renderPortfolioHtmlReport(summary, { title: 'Monthly Client Rollup' });
 * ```
 */
export function renderPortfolioHtmlReport(
  summary: PortfolioSummaryInput,
  options?: PortfolioHtmlReportOptions,
): string {
  return coreRenderPortfolioHtmlReport(summary, options);
}

/**
 * Look up the remediation playbook for a CrawlVet check ID (`1`–`20`).
 *
 * @param checkId Integer check ID between `1` and `20`.
 * @returns Matching `FixPlaybook` with WordPress, Cloudflare, and generic steps, or `undefined` if out of range.
 * @example
 * ```ts
 * import { getPlaybook } from 'crawlvet';
 * const playbook = getPlaybook(3);
 * ```
 */
export function getPlaybook(checkId: number): FixPlaybook | undefined {
  return playbooksGetOne(checkId);
}

/**
 * Return all 20 built-in CrawlVet remediation playbooks in canonical check-ID order (`1`–`20`).
 *
 * @returns Readonly array of all 20 `FixPlaybook` entries.
 * @example
 * ```ts
 * import { getAllPlaybooks } from 'crawlvet';
 * const playbooks = getAllPlaybooks();
 * ```
 */
export function getAllPlaybooks(): readonly FixPlaybook[] {
  return playbooksGetAll();
}

export type {
  BotMatrixVisualInput,
  BotTraceSummary,
  CanonicalRobotsToken,
  CheckDiffEntry,
  CheckDirectoryOptions,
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
  CoverageMeterChartInput,
  CrawlVetConfig,
  DiffClass,
  DiffDeltaBadges,
  EffectiveFailOn,
  EffectivePolicy,
  ExpectationViolation,
  FixPlaybook,
  FixStep,
  HreflangSummary,
  HtmlReportOptions,
  HtmlReportPolicySummary,
  IgnoredFinding,
  IgnoreRule,
  LatencyBreakdownChartInput,
  ObservationMode,
  PageDiffEntry,
  PolicyCheckReportInput,
  PolicyDiffInput,
  PolicyEvaluation,
  PolicyEvaluationInput,
  PolicyFailOn,
  PolicyProfile,
  PortfolioHealthChartInput,
  PortfolioHealthChartRow,
  PortfolioHtmlReportOptions,
  PortfolioSummaryInput,
  PortfolioSummaryRowInput,
  RedirectHop,
  ReportChartsBundle,
  ReportDiff,
  ReportDiffInput,
  ReportObservationMode,
  ReportRobotsTraceInput,
  ReportRobotsWinningRuleInput,
  ReportViewModel,
  RobotsDecisionReason,
  RobotsDecisionTrace,
  RobotsDirectiveConflict,
  RobotsExpectation,
  StatusDistribution,
  VerdictShiftChartInput,
  ViewModelOptions,
};
export { CLI_VERSION };
