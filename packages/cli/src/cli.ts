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
  readdir as fsReaddir,
  readFile as fsReadFile,
  writeFile as fsWriteFile,
} from 'node:fs/promises';
import path from 'node:path';
import {
  analyzeAdsTxt,
  analyzeRobotsTxt,
  batchSummaryToCsv,
  type CheckReport,
  type CheckTargetOptions,
  checkTarget,
  summarizeBatch,
} from '@crawlvet/checker';
import { CHECK_COUNT } from '@crawlvet/core';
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
  type CheckCommand,
  type DiffCommand,
  type ParsedCommand,
  type PlaybookCommand,
  parseArgs,
  type RenderCommand,
  type RobotsCommand,
} from './args.ts';
import { colorEnabled, createColors } from './color.ts';
import { fetchGuardedText } from './net-guard.ts';
import {
  diffHasAnyChange,
  diffHasRegression,
  normalizeAdsAnalysis,
  normalizeDiff,
  normalizeReport,
  normalizeRobotsAnalysis,
  normalizeStatus,
} from './normalize.ts';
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

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Record<string, string | undefined>;
  isTty: boolean;
  readFile(filePath: string): Promise<string>;
  writeFile(filePath: string, text: string): Promise<void>;
  readDir(dirPath: string): Promise<CliDirEntry[]>;
  fetchText(url: string, allowLocal: boolean): Promise<string>;
}

export interface CliDeps {
  checkTarget: typeof checkTarget;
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

const defaultIo: CliIo = {
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
  env: process.env,
  isTty: process.stdout.isTTY === true,
  readFile: (filePath) => fsReadFile(filePath, 'utf8'),
  writeFile: (filePath, text) => fsWriteFile(filePath, text, 'utf8'),
  readDir: async (dirPath) => {
    const entries = await fsReaddir(dirPath, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, isFile: entry.isFile() }));
  },
  fetchText: fetchGuardedText,
};

const defaultDeps: CliDeps = {
  checkTarget,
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

const GLOBAL_HELP = `crawlvet ${CLI_VERSION} - technical SEO, robots.txt AI-bot, llms.txt, ads.txt and regression checker

Usage:
  crawlvet check <url-or-domain> [options]
  crawlvet diff <before.json> <after.json> [options]
  crawlvet robots <file-or-url> [options]
  crawlvet ads <file> [options]
  crawlvet playbook [id|all] [options]
  crawlvet batch --reports <dir> [options]
  crawlvet render <report.json> [options]
  crawlvet help [command]
  crawlvet --help | -h
  crawlvet --version | -v

Exit codes:
  0  clean, or below the --fail-on threshold (UNKNOWN and NOT_APPLICABLE never fail)
  1  runtime or unexpected error
  2  invalid CLI usage, bad flags, missing argument or unknown subcommand
  3  policy threshold triggered by --fail-on

Run 'crawlvet help <command>' for command options.
`;

const COMMAND_HELP: Record<string, string> = {
  check: `Usage: crawlvet check <url-or-domain> [options]

Options:
  --profile auto|saas|publisher|docs|ci   Check profile (default: auto)
  --format pretty|json|markdown|sarif|github   Output format (default: pretty)
  --fail-on warn|fail                     Exit 3 when WARN/FAIL (warn) or FAIL (fail) is present
  --out <file>                            Write output to a file instead of stdout
  --contact <url>                         Public https contact URL appended to the user agent
  --allow-local                           Permit loopback targets (localhost, 127.0.0.1, [::1])
  --explain                               Inline why, expected signal and rollback hints
  --no-color                              Disable ANSI colors
`,
  diff: `Usage: crawlvet diff <before.json> <after.json> [options]

Options:
  --format pretty|json|markdown|github    Output format (default: pretty)
  --fail-on regression|any-change         Exit 3 on REGRESSION/COVERAGE_LOST or on any change
  --label <text>                          Label recorded in the diff
  --out <file>                            Write output to a file instead of stdout
  --no-color                              Disable ANSI colors
`,
  robots: `Usage: crawlvet robots <file-or-url> [options]

Options:
  --paths /,/blog,/docs                   Comma-separated paths to simulate (default: /)
  --format pretty|json|markdown           Output format (default: pretty)
  --allow-local                           Permit loopback http(s) URLs
  --out <file>                            Write output to a file instead of stdout
  --no-color                              Disable ANSI colors
`,
  ads: `Usage: crawlvet ads <file> [options]

Options:
  --format pretty|json|markdown           Output format (default: pretty)
  --out <file>                            Write output to a file instead of stdout
  --no-color                              Disable ANSI colors
`,
  playbook: `Usage: crawlvet playbook [id|all] [options]

Options:
  --format pretty|json|markdown           Output format (default: pretty)
  --out <file>                            Write output to a file instead of stdout
  --no-color                              Disable ANSI colors
`,
  batch: `Usage: crawlvet batch --reports <dir> [options]

Options:
  --reports <dir>                         Directory containing v3 CheckReport JSON files (required)
  --format json|csv                       Output format (default: json)
  --out <file>                            Write output to a file instead of stdout
`,
  render: `Usage: crawlvet render <report.json> [options]

Re-renders a saved CheckReport or ReportDiff JSON file without network access.

Options:
  --format pretty|json|markdown|sarif|github   Output format (default: pretty)
  --explain                               Inline why, expected signal and rollback hints
  --out <file>                            Write output to a file instead of stdout
  --no-color                              Disable ANSI colors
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
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`Cannot parse JSON in ${source}: ${errorMessage(error)}`);
  }
}

function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function runCheck(cmd: CheckCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const options: CheckTargetOptions = { profile: cmd.profile };
  if (cmd.contact !== undefined) {
    options.contactUrl = cmd.contact;
  }
  if (cmd.allowLocal) {
    options.allowLocal = true;
  }
  const rawReport: CheckReport = await deps.checkTarget(cmd.target, options);
  const report = normalizeReport(rawReport);
  const colors = createColors(resolveColor(cmd, io));

  let output: string;
  switch (cmd.format) {
    case 'json':
      output = formatJson(rawReport);
      break;
    case 'markdown':
      output = renderMarkdownReport(report, { explain: cmd.explain });
      break;
    case 'sarif':
      output = renderSarifString(report);
      break;
    case 'github':
      output = renderGithubReport(report);
      break;
    case 'pretty':
    default:
      output = renderPrettyReport(report, { colors, explain: cmd.explain });
      break;
  }
  await emitOutput(io, output, cmd.out);

  if (cmd.failOn === undefined) {
    return 0;
  }
  const statuses = report.results.map((result) => normalizeStatus(result.status));
  if (cmd.failOn === 'warn') {
    return statuses.some((status) => status === 'WARN' || status === 'FAIL') ? 3 : 0;
  }
  return statuses.some((status) => status === 'FAIL') ? 3 : 0;
}

async function runDiff(cmd: DiffCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const beforeText = await io.readFile(cmd.before);
  const afterText = await io.readFile(cmd.after);
  const before = parseJsonText(beforeText, cmd.before);
  const after = parseJsonText(afterText, cmd.after);
  const rawDiff = deps.compareReports(
    before,
    after,
    cmd.label !== undefined ? { label: cmd.label } : undefined,
  );
  const diff = normalizeDiff(rawDiff);
  const colors = createColors(resolveColor(cmd, io));

  let output: string;
  switch (cmd.format) {
    case 'json':
      output = formatJson(rawDiff);
      break;
    case 'markdown':
      output = `${renderMarkdownDiff(diff)}`;
      break;
    case 'github':
      output = renderGithubDiff(diff);
      break;
    case 'pretty':
    default:
      output = renderPrettyDiff(diff, { colors });
      break;
  }
  await emitOutput(io, output, cmd.out);

  if (cmd.failOn === 'regression') {
    return diffHasRegression(diff) ? 3 : 0;
  }
  if (cmd.failOn === 'any-change') {
    return diffHasAnyChange(diff) ? 3 : 0;
  }
  return 0;
}

function hasUrlScheme(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

async function runRobots(cmd: RobotsCommand, io: CliIo, deps: CliDeps): Promise<number> {
  let text: string;
  if (hasUrlScheme(cmd.source)) {
    const lowered = cmd.source.toLowerCase();
    if (!lowered.startsWith('http://') && !lowered.startsWith('https://')) {
      throw new UsageError(
        `Unsupported URL scheme in '${cmd.source}' (expected http:// or https://)`,
      );
    }
    text = await io.fetchText(cmd.source, cmd.allowLocal);
  } else {
    text = await io.readFile(cmd.source);
  }
  const rawAnalysis = deps.analyzeRobotsTxt(text, cmd.paths);
  const analysis = normalizeRobotsAnalysis(rawAnalysis, cmd.paths);
  if (!analysis.ok) {
    throw new Error(analysis.reason ?? 'robots.txt could not be analyzed');
  }
  const colors = createColors(resolveColor(cmd, io));

  let output: string;
  switch (cmd.format) {
    case 'json':
      output = formatJson(rawAnalysis);
      break;
    case 'markdown':
      output = `${renderMarkdownRobots(analysis)}\n`;
      break;
    case 'pretty':
    default:
      output = renderPrettyRobots(analysis, { colors });
      break;
  }
  await emitOutput(io, output, cmd.out);
  return 0;
}

async function runAds(cmd: AdsCommand, io: CliIo, deps: CliDeps): Promise<number> {
  const text = await io.readFile(cmd.file);
  const rawAnalysis = deps.analyzeAdsTxt(text);
  const analysis = normalizeAdsAnalysis(rawAnalysis);
  if (!analysis.ok) {
    throw new Error(analysis.reason ?? 'ads.txt could not be analyzed');
  }
  const colors = createColors(resolveColor(cmd, io));

  let output: string;
  switch (cmd.format) {
    case 'json':
      output = formatJson(rawAnalysis);
      break;
    case 'markdown':
      output = `${renderMarkdownAds(analysis)}\n`;
      break;
    case 'pretty':
    default:
      output = renderPrettyAds(analysis, { colors });
      break;
  }
  await emitOutput(io, output, cmd.out);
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
      parsed = JSON.parse(text) as unknown;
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

  const summary = deps.summarizeBatch(valid);
  let output: string;
  if (cmd.format === 'csv') {
    const csv = deps.batchSummaryToCsv(summary);
    output = csv.endsWith('\n') ? csv : `${csv}\n`;
  } else {
    output = formatJson(summary);
  }
  await emitOutput(io, output, cmd.out);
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
  const colors = createColors(resolveColor(cmd, io));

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
        output = renderMarkdownDiff(diff);
        break;
      case 'github':
        output = renderGithubDiff(diff);
        break;
      case 'pretty':
      default:
        output = renderPrettyDiff(diff, { colors });
        break;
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
      output = renderMarkdownReport(report, { explain: cmd.explain });
      break;
    case 'sarif':
      output = renderSarifString(report);
      break;
    case 'github':
      output = renderGithubReport(report);
      break;
    case 'pretty':
    default:
      output = renderPrettyReport(report, { colors, explain: cmd.explain });
      break;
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
      default:
        io.stderr('crawlvet: unknown command\n');
        return 2;
    }
  } catch (error) {
    io.stderr(`crawlvet: ${errorMessage(error)}\n`);
    return error instanceof UsageError ? 2 : 1;
  }
}
