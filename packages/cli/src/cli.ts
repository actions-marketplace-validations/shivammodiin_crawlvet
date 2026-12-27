/**
 * `crawlvet` command dispatcher.
 *
 * Strict deterministic exit codes:
 *   0 clean / below --fail-on threshold (UNKNOWN and NOT_APPLICABLE never fail)
 *   1 runtime / unexpected error
 *   2 invalid CLI usage / flags / missing argument / unknown subcommand
 *   3 policy threshold triggered by --fail-on
 */
import {
  access as fsAccess,
  readdir as fsReaddir,
  stat as fsStat,
  writeFile as fsWriteFile,
} from 'node:fs/promises';
import path from 'node:path';
import {
  analyzeAdsTxt,
  analyzeRobotsTxt,
  batchSummaryToCsv,
  type CheckDirectoryOptions,
  type CheckReport,
  type CheckTargetOptions,
  checkDirectory,
  checkTarget,
  isLoopbackHostname,
  summarizeBatch,
} from '@crawlvet/checker';
import {
  CHECK_COUNT,
  type CheckId,
  type CheckReportInput,
  type CrawlVetConfig,
  type EffectivePolicy,
  evaluatePolicy,
  type HtmlReportPolicySummary,
  type PolicyCheckReportInput,
  type PolicyDiffInput,
  type PolicyEvaluation,
  type ReportDiffInput,
  renderCheckHtmlReport,
  renderDiffHtmlReport,
  renderPortfolioHtmlReport,
  resolveEffectivePolicy,
  validateConfig,
} from '@crawlvet/core';
import { compareReports, isValidCheckReport } from '@crawlvet/diff';
import {
  type FixPlaybook,
  formatPlaybookMarkdown,
  getAllPlaybooks,
  getPlaybook,
} from '@crawlvet/playbooks';
import {
  type AdsCommand,
  type BatchCommand,
  type BatchSort,
  type CheckCommand,
  type DiffCommand,
  type InitCommand,
  type ParsedCommand,
  type PlaybookCommand,
  type ProfileArg,
  parseArgs,
  type RenderCommand,
  type RobotsCommand,
} from './args.ts';
import { colorEnabled, createColors } from './color.ts';
import { fetchGuardedText } from './net-guard.ts';
import {
  type CliDiffPolicy,
  normalizeAdsAnalysis,
  normalizeDiff,
  normalizeReport,
  normalizeRobotsAnalysis,
  sanitizeTerminalText,
} from './normalize.ts';
import {
  decodeTextBuffer,
  MAX_ADS_FILE_BYTES,
  MAX_ROBOTS_FILE_BYTES,
  readTextSafe,
  stripLeadingBom,
} from './read-text-safe.ts';
import { renderGithubDiff, renderGithubReport } from './renderers/github.ts';
import {
  renderMarkdownAds,
  renderMarkdownDiff,
  renderMarkdownPlaybooks,
  renderMarkdownReport,
  renderMarkdownRobots,
} from './renderers/markdown.ts';
import {
  renderPrettyAds,
  renderPrettyDiff,
  renderPrettyPlaybook,
  renderPrettyPlaybooks,
  renderPrettyReport,
  renderPrettyRobots,
} from './renderers/pretty.ts';
import { renderSarifString } from './renderers/sarif.ts';
import { CLI_VERSION } from './version.ts';

export interface CliDirEntry {
  name: string;
  isFile: boolean;
}

export type CliPathKind = 'file' | 'directory' | 'other' | 'missing';

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Record<string, string | undefined>;
  isTty: boolean;
  cwd?: string;
  readFile(filePath: string, maxBytes?: number): Promise<string>;
  writeFile(filePath: string, text: string): Promise<void>;
  readDir(dirPath: string): Promise<CliDirEntry[]>;
  fetchText(url: string, allowLocal: boolean): Promise<string>;
  readStdin(): Promise<string>;
  fileExists?(filePath: string): Promise<boolean>;
  statPath?(targetPath: string): Promise<CliPathKind>;
}

export interface CliDeps {
  checkTarget: typeof checkTarget;
  checkDirectory: typeof checkDirectory;
  analyzeRobotsTxt: typeof analyzeRobotsTxt;
  analyzeAdsTxt: typeof analyzeAdsTxt;
  summarizeBatch: typeof summarizeBatch;
  batchSummaryToCsv: typeof batchSummaryToCsv;
  compareReports: typeof compareReports;
  isValidCheckReport: typeof isValidCheckReport;
  getPlaybook: typeof getPlaybook;
  getAllPlaybooks: typeof getAllPlaybooks;
  formatPlaybookMarkdown: typeof formatPlaybookMarkdown;
  fetchRobotsText: typeof fetchGuardedText;
}

export const MAX_STDIN_BYTES = 16 * 1024 * 1024;

async function readProcessStdin(maxBytes: number = MAX_STDIN_BYTES): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      process.stdin.destroy();
      throw new Error(`Stdin exceeds maximum allowed size (> ${maxBytes} bytes).`);
    }
    chunks.push(buf);
  }
  return decodeTextBuffer(Buffer.concat(chunks, total));
}

async function defaultStatPath(targetPath: string): Promise<CliPathKind> {
  try {
    const info = await fsStat(targetPath);
    if (info.isDirectory()) {
      return 'directory';
    }
    if (info.isFile()) {
      return 'file';
    }
    return 'other';
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return 'missing';
    }
    throw error;
  }
}

const defaultIo: CliIo = {
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
  env: process.env,
  isTty: process.stdout.isTTY === true,
  readFile: readTextSafe,
  writeFile: (filePath, text) => fsWriteFile(filePath, text, 'utf8'),
  readDir: async (dirPath) => {
    const entries = await fsReaddir(dirPath, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, isFile: entry.isFile() }));
  },
  fetchText: fetchGuardedText,
  readStdin: readProcessStdin,
  statPath: defaultStatPath,
};

const defaultDeps: CliDeps = {
  checkTarget,
  checkDirectory,
  analyzeRobotsTxt,
  analyzeAdsTxt,
  summarizeBatch,
  batchSummaryToCsv,
  compareReports,
  isValidCheckReport,
  getPlaybook,
  getAllPlaybooks,
  formatPlaybookMarkdown,
  fetchRobotsText: fetchGuardedText,
};

class UsageError extends Error {}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const LOCAL_LOOPBACK_HINT =
  'Hint: Local loopback targets are blocked by default SSRF protection. Re-run with --allow-local to check an authorized local dev server.\n';

function isLoopbackTarget(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed === '') {
    return false;
  }
  if (trimmed.toLowerCase() === '::1') {
    return true;
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const candidate = hasScheme ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    // WHATWG URL may reject trailing-dot IPv4 literals like "127.0.0.1.:3000/".
    const stripped = candidate.replace(/^(https?:\/\/)(127\.0\.0\.1)\.(?=[:/?#]|$)/i, '$1$2');
    if (stripped === candidate) {
      return false;
    }
    try {
      url = new URL(stripped);
    } catch {
      return false;
    }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  return isLoopbackHostname(host);
}

function hasSsrfUnknown(report: CheckReport): boolean {
  if (!Array.isArray(report.results)) {
    return false;
  }
  return report.results.some(
    (result) => result.status === 'UNKNOWN' && result.unknownReason === 'ssrf',
  );
}

const GLOBAL_HELP = `crawlvet ${CLI_VERSION} - SEO, robots.txt AI-bot, llms.txt, ads.txt and regression checker

Usage:
  crawlvet check <url-domain-or-dir> [options]
  crawlvet diff <before> <after> [options]
  crawlvet robots <file-or-url|-> [...] [options]
  crawlvet ads <file|-> [...] [options]
  crawlvet playbook [id|all] [options]
  crawlvet batch --reports <dir> [options]
  crawlvet render <report.json> [options]
  crawlvet init [--profile <p>] [--out <file>] [--force]
  crawlvet help [command] | --help | -h | --version | -v

Stdin examples:
  POSIX:      cat robots.txt | crawlvet robots -
  PowerShell: Get-Content -Raw robots.txt | crawlvet robots -

Exit codes:
  0  clean or below --fail-on (UNKNOWN and NOT_APPLICABLE never fail)
  1  runtime or unexpected error
  2  invalid usage, config, flags, missing argument or unknown subcommand
  3  policy threshold or expectation triggered by --fail-on / --config
`;

const COMMAND_HELP: Record<string, string> = {
  check: `Usage: crawlvet check <url-domain-or-dir> [options]

Options:
  --profile auto|saas|publisher|docs|ci            Check profile (default: auto)
  --format pretty|json|markdown|sarif|github|html  Output format (default: pretty)
  --fail-on warn|fail|never                        Exit 3 on WARN/FAIL, FAIL, or never
  --config <file>                                  Config JSON (auto-detected in cwd)
  --out <file>                                     Write output to file instead of stdout
  --contact <url>                                  Public https URL appended to User-Agent
  --base-url <url>                                 Public base URL for local directory audits
  --title <text> / --notes <text>                  Custom report title (1..160) & notes (1..2000)
  --allow-local                                    Allow loopback (localhost, 127.0.0.1, [::1])
  --explain                                        Inline why, expected signal and rollback
  --quiet | -q                                     Suppress chatter and loopback stderr hint
  --no-color                                       Disable ANSI colors

Exit codes: 0 clean/below threshold · 1 runtime · 2 usage/config · 3 policy triggered
`,
  diff: `Usage: crawlvet diff <before> <after> [options]

Accepts JSON files (crawlvet diff <before.json> <after.json>), build dirs, or http(s):// URLs.

Options:
  --profile auto|saas|publisher|docs|ci       Profile for live URL or dir targets (default: auto)
  --format pretty|json|markdown|github|html   Output format (default: pretty)
  --fail-on regression|any-change|never       Exit 3 on regression/coverage loss, change, or never
  --config <file>                             Config JSON (auto-detected in cwd)
  --label <text>                              Label recorded in the diff
  --allow-target-mapping                      Allow comparing different targets/domains
  --allow-local                               Allow loopback URLs (localhost, 127.0.0.1, [::1])
  --contact <url>                             Public https URL appended to User-Agent
  --base-url <url>                            Public base URL for local directory targets
  --save-before <file> / --save-after <file>  Save captured before/after CheckReport v3 JSON
  --title <text> / --notes <text>             Custom report title (1..160) & notes (1..2000)
  --explain                                   Inline why, expected signal and rollback in pretty mode
  --out <file>                                Write output to file instead of stdout
  --quiet | -q                                Suppress chatter and loopback stderr hint
  --no-color                                  Disable ANSI colors

Exit codes: 0 clean/below threshold · 1 runtime · 2 usage/config · 3 policy triggered
`,
  robots: `Usage: crawlvet robots <file-or-url|-> [...] [options]

Use '-' to read robots.txt from stdin (cannot be combined with other arguments).

Options:
  --paths /,/blog,/docs                        Comma-separated paths to simulate (default: /)
  --format pretty|json|markdown                Output format (default: pretty)
  --fail-on never|issue                        Exit 3 if search/ad bots are blocked or warnings exist
  --explain                                    Show per-bot winning directive, line, and reason
  --allow-local                                Permit loopback http(s) URLs
  --out <file>                                 Write output to a file instead of stdout
  --quiet | -q                                 Show only warnings in pretty mode
  --no-color                                   Disable ANSI colors

Exit codes: 0 ok · 1 runtime/fetch error · 2 usage/empty stdin · 3 --fail-on issue triggered
`,
  ads: `Usage: crawlvet ads <file|-> [...] [options]

Use '-' to read ads.txt from stdin (cannot be combined with other arguments).

Options:
  --format pretty|json|markdown                Output format (default: pretty)
  --fail-on never|issue                        Exit 3 if syntax errors, warnings, or placeholders exist
  --out <file>                                 Write output to a file instead of stdout
  --quiet | -q                                 Show only issues in pretty mode
  --no-color                                   Disable ANSI colors

Exit codes: 0 ok · 1 runtime/read error · 2 usage/empty stdin · 3 --fail-on issue triggered
`,
  playbook: `Usage: crawlvet playbook [id|all] [options]

Options:
  --format pretty|json|markdown                Output format (default: pretty)
  --out <file>                                 Write output to a file instead of stdout
  --quiet | -q                                 Accepted for consistency across commands
  --no-color                                   Disable ANSI colors

Exit codes: 0 ok · 1 runtime · 2 unknown playbook/invalid usage
`,
  batch: `Usage: crawlvet batch --reports <dir> [options]

Options:
  --reports <dir>                              Directory containing v3 CheckReport JSON files (required)
  --format json|csv|html|markdown              Output format (default: json)
  --sort attention|domain|fail|unknown|checked-at
                                               Row order (default: attention for html/md, domain for json/csv)
  --fail-on never|warn|fail                    Exit 3 if any site has FAIL or WARN/FAIL (default: never)
  --title <text> / --notes <text>              Custom portfolio title (1..160) & notes (1..2000)
  --out <file>                                 Write output to a file instead of stdout
  --quiet | -q                                 Accepted for consistency (never alters JSON/CSV stdout)

Exit codes: 0 ok · 1 runtime/unreadable directory · 2 invalid usage · 3 --fail-on threshold triggered
`,
  render: `Usage: crawlvet render <report.json> [options]

Re-renders a saved CheckReport or ReportDiff JSON file without network access.

Options:
  --format pretty|json|markdown|sarif|github|html  Output format (default: pretty)
  --explain                                    Inline why, expected signal and rollback hints
  --title <text> / --notes <text>              Custom report title (1..160) & notes (1..2000)
  --out <file>                                 Write output to a file instead of stdout
  --quiet | -q                                 Suppress passing/chatter output in pretty mode
  --no-color                                   Disable ANSI colors

Exit codes: 0 ok · 1 runtime/parse error · 2 invalid usage/unsupported format
`,
  init: `Usage: crawlvet init [options]

Generates a minimal, validated crawlvet.config.json offline without overwriting existing files.

Options:
  --profile auto|saas|publisher|docs|ci        Profile preset (default: auto)
  --out <file>                                 Output path (default: crawlvet.config.json)
  --force                                      Overwrite an existing config file
  --quiet | -q                                 Suppress confirmation line on stdout
  --no-color                                   Disable ANSI colors

Exit codes: 0 created · 1 runtime · 2 exists without --force / invalid usage
`,
};

export function helpText(command?: string): string {
  if (command !== undefined) {
    const text = COMMAND_HELP[command];
    if (text !== undefined) {
      return text;
    }
  }
  return GLOBAL_HELP;
}

async function emitOutput(io: CliIo, text: string, out: string | undefined): Promise<void> {
  if (out !== undefined) {
    await io.writeFile(out, text.endsWith('\n') || text === '' ? text : `${text}\n`);
    return;
  }
  if (text === '') {
    return;
  }
  io.stdout(text.endsWith('\n') ? text : `${text}\n`);
}

function resolveColor(cmd: { noColor: boolean; out?: string }, io: CliIo): boolean {
  return colorEnabled({
    noColor: cmd.noColor,
    isTty: io.isTty,
    env: io.env,
    outputToFile: cmd.out !== undefined,
  });
}

function parseJsonText(text: string, source: string): unknown {
  try {
    return JSON.parse(stripLeadingBom(text)) as unknown;
  } catch (error) {
    throw new Error(`Cannot parse JSON in ${source}: ${errorMessage(error)}`);
  }
}

function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function isEnoentError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

function parseAndValidateConfig(text: string, configPath: string): CrawlVetConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripLeadingBom(text)) as unknown;
  } catch (error) {
    throw new UsageError(`Invalid JSON in config file '${configPath}': ${errorMessage(error)}`);
  }
  const validation = validateConfig(parsed);
  if (!validation.ok) {
    const details = validation.issues
      .map((issue) => `  - [${issue.code}] ${issue.path}: ${issue.message}`)
      .join('\n');
    throw new UsageError(`Invalid config file '${configPath}':\n${details}`);
  }
  return validation.config;
}

async function loadConfig(
  explicitPath: string | undefined,
  io: CliIo,
): Promise<{ config?: CrawlVetConfig; path?: string }> {
  if (explicitPath !== undefined) {
    let rawText: string;
    try {
      rawText = await io.readFile(explicitPath);
    } catch (error) {
      throw new UsageError(`Cannot read config file '${explicitPath}': ${errorMessage(error)}`);
    }
    return { config: parseAndValidateConfig(rawText, explicitPath), path: explicitPath };
  }

  const defaultPath = path.join(io.cwd ?? process.cwd(), 'crawlvet.config.json');
  if (io.fileExists !== undefined) {
    const exists = await io.fileExists(defaultPath);
    if (!exists) {
      return {};
    }
    let rawText: string;
    try {
      rawText = await io.readFile(defaultPath);
    } catch (error) {
      throw new UsageError(`Cannot read config file '${defaultPath}': ${errorMessage(error)}`);
    }
    return { config: parseAndValidateConfig(rawText, defaultPath), path: defaultPath };
  }

  let rawText: string;
  try {
    rawText = await io.readFile(defaultPath);
  } catch (error) {
    if (isEnoentError(error)) {
      return {};
    }
    throw new UsageError(`Cannot read config file '${defaultPath}': ${errorMessage(error)}`);
  }
  return { config: parseAndValidateConfig(rawText, defaultPath), path: defaultPath };
}

function emitPolicyDiagnostics(
  io: CliIo,
  evaluation: PolicyEvaluation,
  policy: EffectivePolicy,
  hasConfig: boolean,
): void {
  for (const ignored of evaluation.ignoredFindings) {
    io.stderr(
      `crawlvet: ignored check #${ignored.checkId} (${ignored.originalStatus}): ${ignored.reason}\n`,
    );
  }
  for (const note of evaluation.unverifiedExpectations) {
    io.stderr(`crawlvet: unverified expectation: ${note}\n`);
  }
  const failSuppressed = policy.sources.failOn === 'cli' && policy.failOn === 'never';
  for (const violation of evaluation.expectationViolations) {
    if (failSuppressed) {
      io.stderr(
        `crawlvet: expectation violation suppressed by --fail-on never: ${violation.message}\n`,
      );
    } else {
      io.stderr(`crawlvet: expectation violation: ${violation.message}\n`);
    }
  }
  if (hasConfig) {
    for (const warning of evaluation.coverageLossWarnings) {
      io.stderr(`crawlvet: warning: ${warning}\n`);
    }
  }
}

function looksLikeLocalPath(target: string): boolean {
  return (
    target === '.' ||
    target === '..' ||
    target.startsWith('./') ||
    target.startsWith('../') ||
    target.startsWith('.\\') ||
    target.startsWith('..\\') ||
    target.startsWith('/') ||
    target.startsWith('\\') ||
    /^[A-Za-z]:[\\/]/.test(target)
  );
}

function resolveCliPath(target: string, io: CliIo): string {
  return io.cwd !== undefined && !path.isAbsolute(target) ? path.resolve(io.cwd, target) : target;
}

async function statPathSafe(targetPath: string, io: CliIo): Promise<CliPathKind> {
  const fn = io.statPath ?? defaultStatPath;
  return fn(targetPath);
}

async function runCheck(cmd: CheckCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const loaded = await loadConfig(cmd.config, io);
  const cliProfile = cmd.profileExplicit ? cmd.profile : undefined;
  const policy = resolveEffectivePolicy(
    {
      ...(cliProfile !== undefined ? { profile: cliProfile } : {}),
      ...(cmd.failOn !== undefined ? { failOn: cmd.failOn } : {}),
    },
    loaded.config,
    cmd.profile,
  );

  let rawReport: CheckReport;
  let isDirectoryCheck = false;
  if (!hasUrlScheme(cmd.target)) {
    const candidatePath = resolveCliPath(cmd.target, io);
    const kind = await statPathSafe(candidatePath, io);
    if (kind === 'directory') {
      isDirectoryCheck = true;
      const dirOptions: CheckDirectoryOptions = { profile: policy.profile };
      if (cmd.baseUrl !== undefined) {
        dirOptions.baseUrl = cmd.baseUrl;
      }
      if (policy.criticalPaths.length > 0) {
        dirOptions.criticalPaths = policy.criticalPaths;
      }
      rawReport = await deps.checkDirectory(candidatePath, dirOptions);
    } else if (looksLikeLocalPath(cmd.target)) {
      if (kind === 'missing') {
        throw new UsageError(
          `Local directory '${cmd.target}' does not exist. Pass an existing static build directory or an http(s):// URL.`,
        );
      }
      throw new UsageError(
        `Local path '${cmd.target}' is not a directory. Pass a static build directory to 'crawlvet check' or use 'crawlvet render' for saved JSON reports.`,
      );
    } else {
      const options: CheckTargetOptions = { profile: policy.profile };
      if (cmd.contact !== undefined) {
        options.contactUrl = cmd.contact;
      }
      if (cmd.allowLocal) {
        options.allowLocal = true;
      }
      if (policy.criticalPaths.length > 0) {
        options.criticalPaths = policy.criticalPaths;
      }
      rawReport = await deps.checkTarget(cmd.target, options);
    }
  } else {
    const options: CheckTargetOptions = { profile: policy.profile };
    if (cmd.contact !== undefined) {
      options.contactUrl = cmd.contact;
    }
    if (cmd.allowLocal) {
      options.allowLocal = true;
    }
    if (policy.criticalPaths.length > 0) {
      options.criticalPaths = policy.criticalPaths;
    }
    rawReport = await deps.checkTarget(cmd.target, options);
  }

  const report = normalizeReport(rawReport);
  const hasConfig = loaded.config !== undefined;
  const evaluation = evaluatePolicy(rawReport as unknown as PolicyCheckReportInput, policy);
  const policySummary: HtmlReportPolicySummary | undefined =
    evaluation.ignoredFindings.length > 0 ||
    evaluation.expectationViolations.length > 0 ||
    evaluation.unverifiedExpectations.length > 0 ||
    (hasConfig && evaluation.coverageLossWarnings.length > 0)
      ? {
          ignoredFindings: evaluation.ignoredFindings,
          expectationViolations: evaluation.expectationViolations,
          unverifiedExpectations: evaluation.unverifiedExpectations,
          ...(hasConfig ? { coverageLossWarnings: evaluation.coverageLossWarnings } : {}),
        }
      : undefined;

  let output: string;
  switch (cmd.format) {
    case 'json':
      output = formatJson(rawReport);
      break;
    case 'markdown':
      output = renderMarkdownReport(report, {
        explain: cmd.explain,
        ...(cmd.title !== undefined ? { title: cmd.title } : {}),
        ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
      });
      break;
    case 'sarif':
      output = renderSarifString(report);
      break;
    case 'github':
      output = renderGithubReport(report);
      break;
    case 'html':
      output = renderCheckHtmlReport(rawReport as CheckReportInput, {
        playbooks: deps.getAllPlaybooks(),
        ...(policySummary !== undefined ? { policy: policySummary } : {}),
        ...(cmd.title !== undefined ? { title: cmd.title } : {}),
        ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
      });
      break;
    case 'pretty':
    default: {
      const colors = createColors(resolveColor(cmd, io));
      output = renderPrettyReport(report, {
        colors,
        explain: cmd.explain,
        quiet: cmd.quiet,
      });
      break;
    }
  }
  await emitOutput(io, output, cmd.out);

  emitPolicyDiagnostics(io, evaluation, policy, hasConfig);
  if (
    !isDirectoryCheck &&
    !cmd.allowLocal &&
    !cmd.quiet &&
    isLoopbackTarget(cmd.target) &&
    hasSsrfUnknown(rawReport)
  ) {
    io.stderr(LOCAL_LOOPBACK_HINT);
  }
  return evaluation.exitCode;
}

function rawReportEvidenceForCheck(report: unknown, checkId: number): readonly string[] {
  if (typeof report !== 'object' || report === null || Array.isArray(report)) {
    return [];
  }
  const results = (report as { results?: unknown }).results;
  if (!Array.isArray(results)) {
    return [];
  }
  for (const item of results) {
    if (typeof item === 'object' && item !== null && (item as { id?: unknown }).id === checkId) {
      const evidence = (item as { evidence?: unknown }).evidence;
      if (Array.isArray(evidence)) {
        return evidence.filter((line): line is string => typeof line === 'string');
      }
    }
  }
  return [];
}

function buildDiffPolicyView(
  evaluation: PolicyEvaluation,
  hasConfig: boolean,
  before: unknown,
  after: unknown,
  isValid: typeof isValidCheckReport,
): CliDiffPolicy | undefined {
  const beforeValid = isValid(before);
  const afterValid = isValid(after);
  const enrichedIgnored = evaluation.ignoredFindings.map((item) => {
    const lines = [...item.evidence];
    if (beforeValid) {
      for (const line of rawReportEvidenceForCheck(before, item.checkId)) {
        lines.push(`before: ${line}`);
      }
    }
    if (afterValid) {
      for (const line of rawReportEvidenceForCheck(after, item.checkId)) {
        lines.push(`after: ${line}`);
      }
    }
    return {
      checkId: item.checkId,
      originalStatus: item.originalStatus,
      reason: item.reason,
      evidence: lines,
    };
  });
  const coverageLossWarnings = hasConfig ? [...evaluation.coverageLossWarnings] : [];
  const expectationViolations = evaluation.expectationViolations.map((v) => ({ ...v }));
  const unverifiedExpectations = [...evaluation.unverifiedExpectations];

  if (
    enrichedIgnored.length === 0 &&
    coverageLossWarnings.length === 0 &&
    expectationViolations.length === 0 &&
    unverifiedExpectations.length === 0
  ) {
    return undefined;
  }
  return {
    ignoredFindings: enrichedIgnored,
    coverageLossWarnings,
    expectationViolations,
    unverifiedExpectations,
  };
}

type DiffInputSource =
  | { kind: 'url'; target: string }
  | { kind: 'directory'; path: string }
  | { kind: 'file'; path: string; label: string }
  | { kind: 'stdin' };

const DIFF_INPUT_HINT =
  'Pass an existing CheckReport v3 JSON file, a local build directory, or an http(s):// URL.';

async function classifyDiffSource(input: string, io: CliIo): Promise<DiffInputSource> {
  if (/^https?:\/\//i.test(input)) {
    return { kind: 'url', target: input };
  }
  if (input === '-') {
    return { kind: 'stdin' };
  }
  if (hasUrlScheme(input)) {
    throw new UsageError(`Unsupported URL scheme in '${input}'. ${DIFF_INPUT_HINT}`);
  }
  const resolved = resolveCliPath(input, io);
  const kind = await statPathSafe(resolved, io);
  if (kind === 'directory') {
    return { kind: 'directory', path: resolved };
  }
  if (kind === 'file') {
    return { kind: 'file', path: resolved, label: input };
  }
  throw new UsageError(`Cannot resolve diff input '${input}'. ${DIFF_INPUT_HINT}`);
}

async function resolveDiffSource(
  source: DiffInputSource,
  cmd: DiffCommand,
  policy: EffectivePolicy,
  io: CliIo,
  deps: CliDeps,
): Promise<{ report: unknown; loopbackHint: boolean }> {
  switch (source.kind) {
    case 'url': {
      const checkOptions: CheckTargetOptions = { profile: policy.profile };
      if (cmd.contact !== undefined) {
        checkOptions.contactUrl = cmd.contact;
      }
      if (cmd.allowLocal) {
        checkOptions.allowLocal = true;
      }
      if (policy.criticalPaths.length > 0) {
        checkOptions.criticalPaths = policy.criticalPaths;
      }
      const report = await deps.checkTarget(source.target, checkOptions);
      const loopbackHint =
        !cmd.allowLocal && !cmd.quiet && isLoopbackTarget(source.target) && hasSsrfUnknown(report);
      return { report, loopbackHint };
    }
    case 'directory': {
      const dirOptions: CheckDirectoryOptions = { profile: policy.profile };
      if (cmd.baseUrl !== undefined) {
        dirOptions.baseUrl = cmd.baseUrl;
      }
      if (policy.criticalPaths.length > 0) {
        dirOptions.criticalPaths = policy.criticalPaths;
      }
      const report = await deps.checkDirectory(source.path, dirOptions);
      return { report, loopbackHint: false };
    }
    case 'stdin': {
      const text = stripLeadingBom(await io.readStdin());
      if (text.trim() === '') {
        throw new UsageError(
          "Stdin is empty. Pipe a CheckReport v3 JSON file into 'crawlvet diff'.",
        );
      }
      return { report: parseJsonText(text, 'stdin'), loopbackHint: false };
    }
    case 'file': {
      const text = await io.readFile(source.path);
      return { report: parseJsonText(text, source.label), loopbackHint: false };
    }
  }
}

async function runDiff(cmd: DiffCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const loaded = await loadConfig(cmd.config, io);
  const cliProfile = cmd.profileExplicit ? cmd.profile : undefined;
  const policy = resolveEffectivePolicy(
    {
      ...(cliProfile !== undefined ? { profile: cliProfile } : {}),
      ...(cmd.failOn !== undefined ? { failOn: cmd.failOn } : {}),
    },
    loaded.config,
    cmd.profile,
  );

  // Classify both inputs before performing any network requests.
  const beforeSource = await classifyDiffSource(cmd.before, io);
  const afterSource = await classifyDiffSource(cmd.after, io);

  // Resolve sequentially so live URL checks strictly respect polite per-host pacing.
  const beforeResolved = await resolveDiffSource(beforeSource, cmd, policy, io, deps);
  const afterResolved = await resolveDiffSource(afterSource, cmd, policy, io, deps);
  const before = beforeResolved.report;
  const after = afterResolved.report;

  if (cmd.saveBefore !== undefined) {
    await io.writeFile(resolveCliPath(cmd.saveBefore, io), formatJson(before));
  }
  if (cmd.saveAfter !== undefined) {
    await io.writeFile(resolveCliPath(cmd.saveAfter, io), formatJson(after));
  }

  const compareOptions: { label?: string; allowTargetMapping?: boolean } = {};
  if (cmd.label !== undefined) {
    compareOptions.label = cmd.label;
  }
  if (cmd.allowTargetMapping) {
    compareOptions.allowTargetMapping = true;
  }
  const rawDiff = deps.compareReports(
    before,
    after,
    Object.keys(compareOptions).length > 0 ? compareOptions : undefined,
  );
  const hasConfig = loaded.config !== undefined;
  const evaluation = evaluatePolicy(rawDiff as unknown as PolicyDiffInput, policy);
  const policyView = buildDiffPolicyView(
    evaluation,
    hasConfig,
    before,
    after,
    deps.isValidCheckReport,
  );

  const diff = normalizeDiff(rawDiff);
  if (policyView !== undefined) {
    diff.policy = policyView;
  }

  let output: string;
  switch (cmd.format) {
    case 'json':
      // Keep JSON output strictly compliant with schemas/diff.v1.schema.json (additionalProperties: false).
      output = formatJson(rawDiff);
      break;
    case 'markdown':
      output = `${renderMarkdownDiff(diff, {
        ...(cmd.title !== undefined ? { title: cmd.title } : {}),
        ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
      })}`;
      break;
    case 'github':
      output = renderGithubDiff(diff);
      break;
    case 'html': {
      const htmlOptions: NonNullable<Parameters<typeof renderDiffHtmlReport>[1]> = {
        playbooks: deps.getAllPlaybooks(),
        ...(deps.isValidCheckReport(before) ? { beforeReport: before as CheckReportInput } : {}),
        ...(deps.isValidCheckReport(after) ? { afterReport: after as CheckReportInput } : {}),
        ...(cmd.title !== undefined ? { title: cmd.title } : {}),
        ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
        ...(policyView !== undefined
          ? {
              policy: {
                ignoredFindings: policyView.ignoredFindings.map((item) => ({
                  ...item,
                  checkId: item.checkId as CheckId,
                  originalStatus:
                    item.originalStatus as PolicyCheckReportInput['results'][number]['status'],
                })),
                coverageLossWarnings: policyView.coverageLossWarnings,
                expectationViolations: evaluation.expectationViolations,
                unverifiedExpectations: policyView.unverifiedExpectations,
              },
            }
          : {}),
      };
      output = renderDiffHtmlReport(rawDiff as ReportDiffInput, htmlOptions);
      break;
    }
    case 'pretty':
    default: {
      const colors = createColors(resolveColor(cmd, io));
      output = renderPrettyDiff(diff, { colors, quiet: cmd.quiet, explain: cmd.explain });
      break;
    }
  }
  await emitOutput(io, output, cmd.out);
  emitPolicyDiagnostics(io, evaluation, policy, hasConfig);
  if (beforeResolved.loopbackHint || afterResolved.loopbackHint) {
    io.stderr(LOCAL_LOOPBACK_HINT);
  }
  const failSuppressed = policy.sources.failOn === 'cli' && policy.failOn === 'never';
  if (
    !failSuppressed &&
    !rawDiff.comparable &&
    rawDiff.reason === 'OBSERVATION_MODE_MISMATCH' &&
    (policy.failOn === 'regression' || policy.failOn === 'any-change')
  ) {
    io.stderr(
      'crawlvet: diff is not comparable (OBSERVATION_MODE_MISMATCH): cannot compare reports across different observation modes (public, local, local-files).\n',
    );
    return 3;
  }
  return evaluation.exitCode;
}

function hasUrlScheme(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

function formatSourceHeadingMarkdown(source: string): string {
  const cleaned = sanitizeTerminalText(source)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '&#96;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `## Source: \`${cleaned}\``;
}

async function readRobotsSource(source: string, allowLocal: boolean, io: CliIo): Promise<string> {
  if (source === '-') {
    const text = stripLeadingBom(await io.readStdin());
    if (text.trim() === '') {
      throw new UsageError(
        'Stdin is empty. Pipe robots.txt content, e.g.: cat robots.txt | crawlvet robots -',
      );
    }
    return text;
  }
  if (hasUrlScheme(source)) {
    const lowered = source.toLowerCase();
    if (!lowered.startsWith('http://') && !lowered.startsWith('https://')) {
      throw new UsageError(`Unsupported URL scheme in '${source}' (expected http:// or https://)`);
    }
    return stripLeadingBom(await io.fetchText(source, allowLocal));
  }
  return stripLeadingBom(await io.readFile(source, MAX_ROBOTS_FILE_BYTES));
}

async function runRobots(cmd: RobotsCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const sources = cmd.sources.length > 0 ? cmd.sources : [cmd.source];
  const entries: {
    source: string;
    raw: ReturnType<CliDeps['analyzeRobotsTxt']>;
    analysis: ReturnType<typeof normalizeRobotsAnalysis>;
  }[] = [];

  for (const source of sources) {
    const text = await readRobotsSource(source, cmd.allowLocal, io);
    const rawAnalysis = deps.analyzeRobotsTxt(text, cmd.paths);
    const analysis = normalizeRobotsAnalysis(rawAnalysis, cmd.paths);
    if (!analysis.ok) {
      const prefix = sources.length > 1 ? `${source}: ` : '';
      throw new Error(`${prefix}${analysis.reason ?? 'robots.txt could not be analyzed'}`);
    }
    entries.push({ source, raw: rawAnalysis, analysis });
  }

  let output: string;
  if (entries.length === 1 && entries[0] !== undefined) {
    const single = entries[0];
    switch (cmd.format) {
      case 'json':
        output = formatJson(single.raw);
        break;
      case 'markdown':
        output = `${renderMarkdownRobots(single.analysis, { explain: cmd.explain })}\n`;
        break;
      case 'pretty':
      default: {
        const colors = createColors(resolveColor(cmd, io));
        output = renderPrettyRobots(single.analysis, {
          colors,
          quiet: cmd.quiet,
          explain: cmd.explain,
        });
        break;
      }
    }
  } else {
    switch (cmd.format) {
      case 'json':
        output = formatJson(
          entries.map((entry) => ({ source: entry.source, analysis: entry.raw })),
        );
        break;
      case 'markdown':
        output = `${entries
          .map(
            (entry) =>
              `${formatSourceHeadingMarkdown(entry.source)}\n\n${renderMarkdownRobots(entry.analysis, { explain: cmd.explain })}`,
          )
          .join('\n\n---\n\n')}\n`;
        break;
      case 'pretty':
      default: {
        const colors = createColors(resolveColor(cmd, io));
        const sections: string[] = [];
        for (const entry of entries) {
          const body = renderPrettyRobots(entry.analysis, {
            colors,
            quiet: cmd.quiet,
            explain: cmd.explain,
          });
          if (cmd.quiet && body === '') {
            continue;
          }
          sections.push(
            `${colors.bold(`=== ${sanitizeTerminalText(entry.source)} ===`)}\n${body.trimEnd()}`,
          );
        }
        output = sections.length === 0 ? '' : `${sections.join('\n\n')}\n`;
        break;
      }
    }
  }
  await emitOutput(io, output, cmd.out);
  if (cmd.failOn === 'issue') {
    const coreBots = new Set(['googlebot', 'adsbot-google', 'mediapartners-google']);
    const hasIssue = entries.some(({ analysis }) => {
      if (analysis.warnings.length > 0) return true;
      return analysis.bots.some((bot) => {
        if (!coreBots.has(bot.bot.trim().toLowerCase())) return false;
        if (bot.decision === 'block') return true;
        if (bot.pathDecisions !== undefined) {
          return Object.values(bot.pathDecisions).some((decision) => decision === 'block');
        }
        return false;
      });
    });
    if (hasIssue) {
      return 3;
    }
  }
  return 0;
}

async function readAdsSource(file: string, io: CliIo): Promise<string> {
  if (file === '-') {
    const text = stripLeadingBom(await io.readStdin());
    if (text.trim() === '') {
      throw new UsageError(
        'Stdin is empty. Pipe ads.txt content, e.g.: cat ads.txt | crawlvet ads -',
      );
    }
    return text;
  }
  return stripLeadingBom(await io.readFile(file, MAX_ADS_FILE_BYTES));
}

async function runAds(cmd: AdsCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const files = cmd.files.length > 0 ? cmd.files : [cmd.file];
  const entries: {
    source: string;
    raw: ReturnType<CliDeps['analyzeAdsTxt']>;
    analysis: ReturnType<typeof normalizeAdsAnalysis>;
  }[] = [];

  for (const file of files) {
    const text = await readAdsSource(file, io);
    const rawAnalysis = deps.analyzeAdsTxt(text);
    const analysis = normalizeAdsAnalysis(rawAnalysis);
    if (!analysis.ok) {
      const prefix = files.length > 1 ? `${file}: ` : '';
      throw new Error(`${prefix}${analysis.reason ?? 'ads.txt could not be analyzed'}`);
    }
    entries.push({ source: file, raw: rawAnalysis, analysis });
  }

  let output: string;
  if (entries.length === 1 && entries[0] !== undefined) {
    const single = entries[0];
    switch (cmd.format) {
      case 'json':
        output = formatJson(single.raw);
        break;
      case 'markdown':
        output = `${renderMarkdownAds(single.analysis)}\n`;
        break;
      case 'pretty':
      default: {
        const colors = createColors(resolveColor(cmd, io));
        output = renderPrettyAds(single.analysis, { colors, quiet: cmd.quiet });
        break;
      }
    }
  } else {
    switch (cmd.format) {
      case 'json':
        output = formatJson(
          entries.map((entry) => ({ source: entry.source, analysis: entry.raw })),
        );
        break;
      case 'markdown':
        output = `${entries
          .map(
            (entry) =>
              `${formatSourceHeadingMarkdown(entry.source)}\n\n${renderMarkdownAds(entry.analysis)}`,
          )
          .join('\n\n---\n\n')}\n`;
        break;
      case 'pretty':
      default: {
        const colors = createColors(resolveColor(cmd, io));
        const sections: string[] = [];
        for (const entry of entries) {
          const body = renderPrettyAds(entry.analysis, { colors, quiet: cmd.quiet });
          if (cmd.quiet && body === '') {
            continue;
          }
          sections.push(
            `${colors.bold(`=== ${sanitizeTerminalText(entry.source)} ===`)}\n${body.trimEnd()}`,
          );
        }
        output = sections.length === 0 ? '' : `${sections.join('\n\n')}\n`;
        break;
      }
    }
  }
  await emitOutput(io, output, cmd.out);
  if (cmd.failOn === 'issue') {
    const hasIssue = entries.some(
      ({ analysis }) =>
        analysis.issues.length > 0 ||
        (analysis.invalidLines !== undefined && analysis.invalidLines > 0) ||
        (analysis.problems !== undefined && analysis.problems > 0),
    );
    if (hasIssue) {
      return 3;
    }
  }
  return 0;
}

async function runPlaybook(cmd: PlaybookCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const colors = createColors(resolveColor(cmd, io));
  const selector = cmd.id.trim();
  let selection: readonly FixPlaybook[];

  if (selector === 'all' || selector === '') {
    selection = deps.getAllPlaybooks();
  } else if (/^\d+$/.test(selector)) {
    const id = Number(selector);
    if (!Number.isInteger(id) || id < 1 || id > CHECK_COUNT) {
      throw new UsageError(
        `Unknown playbook id '${selector}' (expected 1-${CHECK_COUNT} or 'all')`,
      );
    }
    const playbook = deps.getPlaybook(id);
    if (playbook === undefined) {
      throw new UsageError(`No playbook found for check ${id}`);
    }
    selection = [playbook];
  } else {
    const match = deps.getAllPlaybooks().filter((item) => item.key === selector);
    if (match.length === 0) {
      throw new UsageError(
        `Unknown playbook '${selector}' (expected an id 1-${CHECK_COUNT}, a check key, or 'all')`,
      );
    }
    selection = match;
  }

  const single = selector !== 'all' && selector !== '' && selection.length === 1;
  let output: string;
  switch (cmd.format) {
    case 'json':
      output = formatJson(single ? selection[0] : selection);
      break;
    case 'markdown':
      if (single && selection[0] !== undefined) {
        output = `${deps.formatPlaybookMarkdown(selection[0])}\n`;
      } else {
        output = renderMarkdownPlaybooks(selection);
      }
      break;
    case 'pretty':
    default:
      if (single && selection[0] !== undefined) {
        output = renderPrettyPlaybook(selection[0], { colors });
      } else {
        output = renderPrettyPlaybooks(selection, { colors });
      }
      break;
  }
  await emitOutput(io, output, cmd.out);
  return 0;
}

function sortBatchRows<
  T extends {
    domain: string;
    target: string;
    fail: number;
    warn: number;
    unknown: number;
    checkedAt: string;
  },
>(rows: readonly T[], sort: BatchSort): T[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    switch (sort) {
      case 'attention':
        return (
          b.fail - a.fail ||
          b.unknown - a.unknown ||
          b.warn - a.warn ||
          a.domain.localeCompare(b.domain) ||
          a.target.localeCompare(b.target)
        );
      case 'fail':
        return b.fail - a.fail || b.warn - a.warn || a.domain.localeCompare(b.domain);
      case 'unknown':
        return b.unknown - a.unknown || b.fail - a.fail || a.domain.localeCompare(b.domain);
      case 'checked-at':
        return b.checkedAt.localeCompare(a.checkedAt) || a.domain.localeCompare(b.domain);
      case 'domain':
      default:
        return a.domain.localeCompare(b.domain) || a.target.localeCompare(b.target);
    }
  });
  return copy;
}

function escapeBatchMdCell(value: string | number): string {
  return sanitizeTerminalText(String(value)).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function renderBatchMarkdown(
  summary: ReturnType<CliDeps['summarizeBatch']>,
  options: { title?: string; notes?: string },
): string {
  const heading = options.title
    ? sanitizeTerminalText(options.title)
    : 'CrawlVet Portfolio Summary';
  const lines: string[] = [
    `# ${heading}`,
    '',
    `- **Sites audited:** ${summary.reportCount}`,
    `- **Portfolio coverage:** \`${summary.coverage}\` (UNKNOWN is never PASS)`,
    `- **Totals:** ${summary.totals.fail} fail · ${summary.totals.warn} warn · ${summary.totals.unknown} unknown · ${summary.totals.pass} pass · ${summary.totals.notApplicable} N/A · ${summary.totals.requestsUsed} requests`,
  ];
  if (options.notes) {
    lines.push('', sanitizeTerminalText(options.notes));
  }
  lines.push('');
  if (summary.rows.length === 0) {
    lines.push('_No valid CrawlVet v3 reports found._');
  } else {
    lines.push(
      '| Domain | Profile | Coverage | Fail | Warn | Unknown | Pass | N/A | Req | Checked At |',
      '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    );
    for (const row of summary.rows) {
      lines.push(
        `| ${escapeBatchMdCell(row.domain)} | ${escapeBatchMdCell(row.effectiveProfile)} | ${escapeBatchMdCell(row.coverage)} | ${row.fail} | ${row.warn} | ${row.unknown} | ${row.pass} | ${row.notApplicable} | ${row.requestsUsed} | ${escapeBatchMdCell(row.checkedAt)} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

async function runBatch(cmd: BatchCommand, io: CliIo, deps: CliDeps): Promise<number> {
  let entries: CliDirEntry[];
  try {
    entries = await io.readDir(cmd.reportsDir);
  } catch (error) {
    throw new Error(`Cannot read reports directory '${cmd.reportsDir}': ${errorMessage(error)}`);
  }
  const files = entries
    .filter((entry) => entry.isFile && entry.name.toLowerCase().endsWith('.json'))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const valid: CheckReport[] = [];
  let skipped = 0;
  for (const name of files) {
    const fullPath = path.join(cmd.reportsDir, name);
    let text: string;
    try {
      text = await io.readFile(fullPath);
    } catch {
      skipped += 1;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripLeadingBom(text)) as unknown;
    } catch {
      skipped += 1;
      continue;
    }
    if (deps.isValidCheckReport(parsed)) {
      valid.push(parsed as unknown as CheckReport);
    } else {
      skipped += 1;
    }
  }
  if (skipped > 0) {
    io.stderr(`crawlvet: skipped ${skipped} invalid report file(s) in ${cmd.reportsDir}\n`);
  }

  const rawSummary = deps.summarizeBatch(valid);
  const effectiveSort: BatchSort =
    cmd.sort ?? (cmd.format === 'html' || cmd.format === 'markdown' ? 'attention' : 'domain');
  const summary = Array.isArray(rawSummary.rows)
    ? {
        ...rawSummary,
        rows: sortBatchRows(rawSummary.rows, effectiveSort),
      }
    : rawSummary;

  let output: string;
  if (cmd.format === 'csv') {
    const csv = deps.batchSummaryToCsv(summary);
    output = csv.endsWith('\n') ? csv : `${csv}\n`;
  } else if (cmd.format === 'html') {
    output = renderPortfolioHtmlReport(summary, {
      reports: valid as unknown as readonly CheckReportInput[],
      ...(cmd.title !== undefined ? { title: cmd.title } : {}),
      ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
    });
  } else if (cmd.format === 'markdown') {
    output = renderBatchMarkdown(summary, {
      ...(cmd.title !== undefined ? { title: cmd.title } : {}),
      ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
    });
  } else {
    output = formatJson(summary);
  }
  await emitOutput(io, output, cmd.out);
  const totalFail = summary.totals?.fail ?? 0;
  const totalWarn = summary.totals?.warn ?? 0;
  if (cmd.failOn === 'fail' && totalFail > 0) {
    return 3;
  }
  if (cmd.failOn === 'warn' && (totalFail > 0 || totalWarn > 0)) {
    return 3;
  }
  return 0;
}

function looksLikeDiff(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (Array.isArray(record['changes']) && typeof record['comparable'] === 'boolean') {
    return true;
  }
  const summary = record['summary'];
  return (
    typeof summary === 'object' &&
    summary !== null &&
    !Array.isArray(summary) &&
    typeof (summary as Record<string, unknown>)['regressions'] === 'number'
  );
}

async function runRender(cmd: RenderCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const text = await io.readFile(cmd.file);
  const raw = parseJsonText(text, cmd.file);

  if (looksLikeDiff(raw)) {
    if (cmd.format === 'sarif') {
      throw new UsageError('SARIF output is not available for diff files');
    }
    const diff = normalizeDiff(raw);
    let output: string;
    switch (cmd.format) {
      case 'json':
        output = formatJson(raw);
        break;
      case 'markdown':
        output = renderMarkdownDiff(diff, {
          ...(cmd.title !== undefined ? { title: cmd.title } : {}),
          ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
        });
        break;
      case 'github':
        output = renderGithubDiff(diff);
        break;
      case 'html':
        output = renderDiffHtmlReport(raw as ReportDiffInput, {
          playbooks: deps.getAllPlaybooks(),
          ...(cmd.title !== undefined ? { title: cmd.title } : {}),
          ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
        });
        break;
      case 'pretty':
      default: {
        const colors = createColors(resolveColor(cmd, io));
        output = renderPrettyDiff(diff, { colors, quiet: cmd.quiet });
        break;
      }
    }
    await emitOutput(io, output, cmd.out);
    return 0;
  }

  if (!deps.isValidCheckReport(raw) && !looksLikeCheckReport(raw)) {
    throw new Error(`Unrecognized report JSON in ${cmd.file}`);
  }
  const report = normalizeReport(raw);
  let output: string;
  switch (cmd.format) {
    case 'json':
      output = formatJson(raw);
      break;
    case 'markdown':
      output = renderMarkdownReport(report, {
        explain: cmd.explain,
        ...(cmd.title !== undefined ? { title: cmd.title } : {}),
        ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
      });
      break;
    case 'sarif':
      output = renderSarifString(report);
      break;
    case 'github':
      output = renderGithubReport(report);
      break;
    case 'html':
      output = renderCheckHtmlReport(raw as CheckReportInput, {
        playbooks: deps.getAllPlaybooks(),
        ...(cmd.title !== undefined ? { title: cmd.title } : {}),
        ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
      });
      break;
    case 'pretty':
    default: {
      const colors = createColors(resolveColor(cmd, io));
      output = renderPrettyReport(report, {
        colors,
        explain: cmd.explain,
        quiet: cmd.quiet,
      });
      break;
    }
  }
  await emitOutput(io, output, cmd.out);
  return 0;
}

function looksLikeCheckReport(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return Array.isArray(record['results']);
}

function buildInitConfig(profile: ProfileArg): Record<string, unknown> {
  const base: Record<string, unknown> = {
    $schema: './node_modules/crawlvet/schemas/config.v1.schema.json',
    version: 1,
    profile,
  };
  switch (profile) {
    case 'saas':
      return {
        ...base,
        criticalPaths: ['/', '/pricing', '/docs'],
        expect: {
          robots: {
            Googlebot: 'allow',
            'AdsBot-Google': 'allow',
            'OAI-SearchBot': 'allow',
            'Google-Extended': 'observe',
            GPTBot: 'observe',
            ClaudeBot: 'observe',
          },
        },
        policy: { failOn: 'fail', coverageLoss: 'warn' },
      };
    case 'publisher':
      return {
        ...base,
        criticalPaths: ['/'],
        expect: {
          robots: {
            Googlebot: 'allow',
            'AdsBot-Google': 'allow',
            'Mediapartners-Google': 'allow',
            'OAI-SearchBot': 'observe',
            'Google-Extended': 'observe',
            GPTBot: 'observe',
            ClaudeBot: 'observe',
          },
        },
        policy: { failOn: 'fail', coverageLoss: 'warn' },
      };
    case 'docs':
      return {
        ...base,
        criticalPaths: ['/', '/docs'],
        expect: {
          robots: {
            Googlebot: 'allow',
            'OAI-SearchBot': 'allow',
            'ChatGPT-User': 'allow',
            PerplexityBot: 'allow',
          },
        },
        policy: { failOn: 'fail', coverageLoss: 'warn' },
      };
    case 'ci':
      return {
        ...base,
        criticalPaths: ['/'],
        expect: {
          robots: {
            Googlebot: 'allow',
            'AdsBot-Google': 'allow',
            'Mediapartners-Google': 'allow',
          },
        },
        policy: { failOn: 'fail', coverageLoss: 'warn' },
      };
    case 'auto':
    default:
      return {
        ...base,
        criticalPaths: ['/'],
        expect: {
          robots: {
            Googlebot: 'allow',
            'AdsBot-Google': 'allow',
            'Mediapartners-Google': 'allow',
            'OAI-SearchBot': 'observe',
            'Google-Extended': 'observe',
            GPTBot: 'observe',
            ClaudeBot: 'observe',
          },
        },
        policy: { failOn: 'never', coverageLoss: 'warn' },
      };
  }
}

async function pathExists(filePath: string, io: CliIo): Promise<boolean> {
  if (io.fileExists !== undefined) {
    return io.fileExists(filePath);
  }
  try {
    await fsAccess(filePath);
    return true;
  } catch (error) {
    if (isEnoentError(error)) {
      return false;
    }
    throw error;
  }
}

async function runInit(cmd: InitCommand, io: CliIo): Promise<number> {
  const targetPath = path.resolve(io.cwd ?? process.cwd(), cmd.out);
  if (!cmd.force && (await pathExists(targetPath, io))) {
    throw new UsageError(
      `Config file '${cmd.out}' already exists. Re-run with --force to overwrite.`,
    );
  }
  const draft = buildInitConfig(cmd.profile);
  const validation = validateConfig(draft);
  if (!validation.ok) {
    const details = validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ');
    throw new Error(`Generated config failed validation: ${details}`);
  }
  await io.writeFile(targetPath, formatJson(draft));
  if (!cmd.quiet) {
    io.stdout(`Created ${cmd.out} (profile=${cmd.profile}).\n`);
  }
  return 0;
}

export interface RunCliOptions {
  io?: Partial<CliIo>;
  deps?: Partial<CliDeps>;
}

export async function runCli(
  argv: readonly string[],
  options: RunCliOptions = {},
): Promise<number> {
  const io: CliIo = { ...defaultIo, ...options.io };
  const deps: CliDeps = { ...defaultDeps, ...options.deps };
  const parsed = parseArgs(argv);

  if (!parsed.ok) {
    io.stderr(`crawlvet: ${parsed.error}\n`);
    io.stderr("Run 'crawlvet --help' for usage.\n");
    return 2;
  }

  const command: ParsedCommand = parsed.command;
  try {
    switch (command.kind) {
      case 'help':
        io.stdout(helpText(command.command));
        return 0;
      case 'version':
        io.stdout(`crawlvet ${CLI_VERSION}\n`);
        return 0;
      case 'check':
        return await runCheck(command, io, deps);
      case 'diff':
        return await runDiff(command, io, deps);
      case 'robots':
        return await runRobots(command, io, deps);
      case 'ads':
        return await runAds(command, io, deps);
      case 'playbook':
        return await runPlaybook(command, io, deps);
      case 'batch':
        return await runBatch(command, io, deps);
      case 'render':
        return await runRender(command, io, deps);
      case 'init':
        return await runInit(command, io);
      default:
        io.stderr('crawlvet: unknown command\n');
        return 2;
    }
  } catch (error) {
    io.stderr(`crawlvet: ${errorMessage(error)}\n`);
    return error instanceof UsageError ? 2 : 1;
  }
}
